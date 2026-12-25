import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import asyncio
import hashlib
import hmac
import math
from unittest.mock import Mock
from types import SimpleNamespace
from smart_parking.infrastructure.camera_udp import LiveJpegAssembler, CameraUdpProtocol, HEADER, CHUNK_SIZE, MAX_JPEG

KEY = "test-device-key"
SID = "0123456789abcdef0123"
JPEG = b"\xff\xd8" + b"x" * 2500 + b"\xff\xd9"
META = {"event_id": "view-test", "camera_id": "cam_plate", "device_id": "s3_plate_ctrl", "gate_id": "IN", "roi": "ROI_IN"}


def packets(seq=1, jpeg=JPEG, sid=SID, key=KEY):
    count = math.ceil(len(jpeg) / CHUNK_SIZE)
    result = []
    for i in range(count):
        data = HEADER.pack(b"SPJ1", sid.encode(), seq, i, count, len(jpeg)) + jpeg[i*CHUNK_SIZE:(i+1)*CHUNK_SIZE]
        result.append(data + hmac.digest(key.encode(), data, hashlib.sha256))
    return result


def test_authentication_and_size_limits_before_allocation():
    lookup = Mock(return_value=META)
    a = LiveJpegAssembler(KEY, lookup)
    bad = packets(key="wrong")[0]
    assert a.feed(bad, 0) is None and not a.frames
    lookup.assert_not_called()
    for data in [b"", b"x" * 65507, packets()[0][:-1], HEADER.pack(b"SPJ1", SID.encode(), 1, 0, 1, MAX_JPEG+1)+b"x"*64]:
        assert a.feed(data, 0) is None
    assert not a.frames


def test_out_of_order_duplicate_chunks_and_replay():
    a = LiveJpegAssembler(KEY, lambda s: META if s == SID else None)
    p = packets()
    assert a.feed(p[2], 0) is None
    assert a.feed(p[2], .1) is None
    assert a.feed(p[0], .2) is None
    frame = a.feed(p[1], .3)
    assert frame["image_bytes"] == JPEG
    assert frame["frame_id"] == f"live-{SID}-plate-1"
    assert frame["event_id"] == "view-test"
    assert not a.frames
    for packet in p:
        assert a.feed(packet, .4) is None
    assert not a.frames


def test_unknown_stream_and_expired_partial_frame():
    a = LiveJpegAssembler(KEY, lambda s: None)
    assert a.feed(packets()[0], 0) is None and not a.frames
    a.lookup = lambda s: META
    p = packets()
    assert a.feed(p[0], 0) is None
    assert a.feed(p[1], 1.1) is None
    assert a.feed(p[2], 1.2) is None
    assert len(next(iter(a.frames.values()))["seen"]) == 2


def test_two_frames_maximum_and_inconsistent_lengths():
    a = LiveJpegAssembler(KEY, lambda s: META)
    for seq in range(1,20):
        a.feed(packets(seq)[0], seq / 100)
        assert len(a.frames) <= 2
    # A different total for the same authenticated frame is rejected.
    a.feed(packets(19, jpeg=JPEG+b"x")[1], .3)
    assert (SID,19) not in a.frames


def test_old_frame_cannot_replace_newer_completed_frame():
    a = LiveJpegAssembler(KEY, lambda s: META)
    a.feed(packets(1)[0], 0)
    frame = None
    for packet in packets(2):
        frame = a.feed(packet, .1)
    assert frame["frame_id"].endswith("-2")
    for packet in packets(1):
        assert a.feed(packet, .2) is None
    assert not a.frames


def test_receiver_only_ingests_preview_and_cleans_up():
    async def run():
        service = SimpleNamespace(stream_udp_metadata=lambda s: META if s == SID else None, ingest_stream_image=Mock())
        protocol = CameraUdpProtocol(service, KEY)
        for packet in packets():
            protocol.datagram_received(packet, ("127.0.0.1",12345))
        await protocol.task
        service.ingest_stream_image.assert_called_once()
        assert service.ingest_stream_image.call_args.kwargs["image_bytes"] == JPEG
        await protocol.close()
        for packet in packets(2):protocol.datagram_received(packet, ("127.0.0.1",12345))
        assert service.ingest_stream_image.call_count == 1
        assert not protocol.assembler.frames
    asyncio.run(run())


def test_idle_cleanup_timer_erases_partial_images():
    async def run():
        service = SimpleNamespace(stream_udp_metadata=lambda s: META, ingest_stream_image=Mock())
        protocol = CameraUdpProtocol(service, KEY)
        protocol.assembler.feed(packets()[0], now=0)
        assert protocol.assembler.frames
        protocol.connection_made(None)
        assert not protocol.assembler.frames
        assert protocol.expiry_timer is not None
        await protocol.close()
        assert protocol.expiry_timer.cancelled()
    asyncio.run(run())


def test_busy_receiver_keeps_only_latest_complete_frame():
    async def run():
        service = SimpleNamespace(stream_udp_metadata=lambda s: META, ingest_stream_image=Mock())
        protocol = CameraUdpProtocol(service, KEY)
        for seq in (1,2,3):
            for packet in packets(seq):protocol.datagram_received(packet, ("127.0.0.1",12345))
        await protocol.task
        service.ingest_stream_image.assert_called_once()
        assert service.ingest_stream_image.call_args.kwargs["frame_id"].endswith("-3")
        await protocol.close()
    asyncio.run(run())
