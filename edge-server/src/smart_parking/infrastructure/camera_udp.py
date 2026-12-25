"""Authenticated, bounded, lossy JPEG preview transport. Gate stills remain HTTP."""
from __future__ import annotations
import asyncio
import hashlib
import hmac
import logging
import math
import re
import struct
import time

HEADER = struct.Struct("!4s20sIHHI")
CHUNK_SIZE = 1000
MAX_JPEG = 128000
TAG_SIZE = 32


class LiveJpegAssembler:
    def __init__(self, key: str, metadata_lookup):
        self.key = key.encode("utf-8")
        self.lookup = metadata_lookup
        self.frames = {}
        self.completed_stream = None
        self.last_completed = 0

    def expire(self, now: float | None = None):
        now = time.monotonic() if now is None else now
        for k, item in list(self.frames.items()):
            if now - item["started"] > 1:
                del self.frames[k]

    def feed(self, data: bytes, now: float | None = None):
        now = time.monotonic() if now is None else now
        self.expire(now)
        if not self.key or not HEADER.size + TAG_SIZE < len(data) <= HEADER.size + CHUNK_SIZE + TAG_SIZE:
            return None
        magic, stream, seq, index, count, total = HEADER.unpack_from(data)
        if magic != b"SPJ1" or not re.fullmatch(b"[0-9a-f]{20}", stream) or not seq:
            return None
        if not 64 <= total <= MAX_JPEG or count != math.ceil(total / CHUNK_SIZE) or index >= count:
            return None
        payload = data[HEADER.size:-TAG_SIZE]
        if len(payload) != min(CHUNK_SIZE, total - index * CHUNK_SIZE):
            return None
        if not hmac.compare_digest(hmac.digest(self.key, data[:-TAG_SIZE], hashlib.sha256), data[-TAG_SIZE:]):
            return None
        stream_id = stream.decode("ascii")
        metadata = self.lookup(stream_id)
        if metadata is None:
            return None
        if stream_id == self.completed_stream and seq <= self.last_completed:
            return None
        for k in list(self.frames):
            if k[0] != stream_id:
                del self.frames[k]
        key = (stream_id, seq)
        frame = self.frames.get(key)
        if frame is None:
            if len(self.frames) >= 2:
                del self.frames[min(self.frames, key=lambda k: self.frames[k]["started"])]
            frame = {"started": now, "data": bytearray(total), "seen": set(), "count": count, "total": total}
            self.frames[key] = frame
        if frame["total"] != total or frame["count"] != count:
            del self.frames[key]
            return None
        if index in frame["seen"]:
            return None
        start = index * CHUNK_SIZE
        frame["data"][start:start + len(payload)] = payload
        frame["seen"].add(index)
        if len(frame["seen"]) != count:
            return None
        jpeg = bytes(frame["data"])
        del self.frames[key]
        if not jpeg.startswith(b"\xff\xd8") or not jpeg.endswith(b"\xff\xd9"):
            return None
        self.completed_stream, self.last_completed = stream_id, seq
        for k in list(self.frames):
            if k[0] == stream_id and k[1] <= seq:
                del self.frames[k]
        return {**metadata, "frame_id": f"live-{stream_id}-plate-{seq}", "image_bytes": jpeg}


class CameraUdpProtocol(asyncio.DatagramProtocol):
    def __init__(self, service, key: str):
        self.service = service
        self.assembler = LiveJpegAssembler(key, service.stream_udp_metadata)
        self.pending = None
        self.task = None
        self.closed = False
        self.expiry_timer = None
        self.pending_at = 0.0

    def connection_made(self, transport):
        self._tick()

    def _tick(self):
        if self.closed:
            return
        self.assembler.expire()
        if self.pending is not None and time.monotonic() - self.pending_at > 3:
            self.pending = None
        self.expiry_timer = asyncio.get_running_loop().call_later(1, self._tick)

    def datagram_received(self, data, addr):
        if self.closed:
            return
        frame = self.assembler.feed(data)
        if frame is None:
            return
        self.pending_at = time.monotonic()
        self.pending = frame  # One newest completed frame, never an unbounded inference queue.
        if self.task is None:
            self.task = asyncio.create_task(self._drain())

    async def _drain(self):
        try:
            while not self.closed and self.pending is not None:
                frame, self.pending = self.pending, None
                try:
                    await asyncio.to_thread(self.service.ingest_stream_image, **frame)
                except Exception:
                    # Expired/changed streams and older frames are expected during STOP/START.
                    logging.getLogger(__name__).debug("Discarded stale UDP camera frame", exc_info=True)
        finally:
            self.task = None

    async def close(self):
        self.closed = True
        if self.expiry_timer:
            self.expiry_timer.cancel()
        self.pending = None
        self.assembler.frames.clear()
        if self.task:
            await self.task
