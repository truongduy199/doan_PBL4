import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API_BASE_URL, ApiClient, ApiError } from "../../services/api.client";
import { ParkingService } from "../../services/parking.service";
import { ReviewService } from "../../services/review.service";
import { SessionService, GatewayStatus, AuditLogDTO } from "../../services/session.service";
import {
  BookingDTO,
  DeviceSensorHealth,
  ManualReviewItem,
  ParkingSlotView,
  RealtimeEnvelope,
  SessionDTO,
  UserProfile,
} from "../../shared/types";
import {
  AlertBanner,
  AppShell,
  EmptyState,
  LiveToastItem,
  Notice,
  ParkingFloorPlan,
  SimilarityMeter,
  StatusBadge,
  SummaryStat,
  ToastStack,
  eventTypeLabel,
  reasonLabel,
  statusLabel,
} from "../../shared/components/ui";

interface AdminDashboardPageProps {
  user: UserProfile;
  onLogout: () => void;
}

interface CameraSnapshot {
  camera_id: string;
  image_base64: string | null;
  has_image?: boolean;
  captured_at?: string;
  expires_at?: string;
  event_id?: string;
  resolution?: number[];
  reason_code?: string;
  decision?: string;
  guidance?: { ok: boolean; reason_code: string; message: string; captured_at?: string; updated_at?: string };
  scan_state?: string;
  capture_round?: number;
  gate_id?: string;
  stream_id?: string;
  frame_sequence?: number;
  recognition?: {
    ok: boolean;
    reason_code: string;
    message: string;
    plate_number?: string;
    display_plate?: string;
    raw_text?: string;
    liveness_status?: string;
    liveness_score?: number | null;
    template_saved?: boolean;
    session_id?: string | null;
    similarity_score?: number | null;
  };
}

interface CameraStreamStatus {
  active: boolean;
  stream_id?: string | null;
  expires_at?: string | null;
  preview?: boolean;
  frames_received?: Record<string, number>;
}

const PARKING_QUICK_REASONS = [
  "Xe đã di chuyển về đúng ô được cấp",
  "Đã kiểm tra trực tiếp tại bãi, xác nhận hợp lệ",
  "Đang liên hệ tài xế di chuyển xe về đúng vị trí",
];

const GATE_QUICK_REASONS = [
  "Đã đối chiếu trực tiếp đúng tài xế và biển số",
  "Biển số mờ, đã xác nhận thủ công hợp lệ",
  "Từ chối: không khớp tài xế hoặc thông tin xe",
];

function formatAdminVnDateTime(isoStr: string | null | undefined): string {
  if (!isoStr) return "—";
  try {
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return isoStr;
    return dt.toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour12: false,
    });
  } catch {
    return isoStr;
  }
}

function formatAdminDuration(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  nowMs: number
): string {
  if (!startIso) return "—";
  const start = Date.parse(startIso);
  if (Number.isNaN(start)) return "—";
  const end = endIso ? Date.parse(endIso) : nowMs;
  if (Number.isNaN(end) || end < start) return "—";
  const totalMinutes = Math.max(0, Math.floor((end - start) / 60000));
  if (totalMinutes < 1) return "< 1 phút";
  if (totalMinutes < 60) return `${totalMinutes} phút`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${hours} giờ ${mins} phút`;
}

function playAdminAlertBeep(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(740, ctx.currentTime);
    osc.frequency.setValueAtTime(580, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Ignore autoplay / audio context restrictions
  }
}

function summarizeAdminLogDetails(details: Record<string, unknown> | null | undefined): string {
  if (!details) return "";
  const parts: string[] = [];
  if (details.plate_number) parts.push(`Biển số ${String(details.plate_number)}`);
  if (details.slot_id) parts.push(`Ô ${String(details.slot_id)}`);
  if (details.assigned_slot_id) parts.push(`Ô ${String(details.assigned_slot_id)}`);
  if (typeof details.similarity_score === "number") {
    parts.push(`Điểm khớp ${details.similarity_score.toFixed(3)}`);
  }
  if (details.review_reason) parts.push(`Lý do: ${String(details.review_reason)}`);
  else if (details.reason) parts.push(`Lý do: ${String(details.reason)}`);
  if (Array.isArray(details.session_transitions) && details.session_transitions.length > 0) {
    const transitions = details.session_transitions
      .map((item) => {
        const rec = item as Record<string, unknown>;
        const unexpected = Array.isArray(rec.unexpected_occupied_slots)
          ? ` (chiếm ô ${rec.unexpected_occupied_slots.join(", ")})`
          : "";
        return `Ô ${String(rec.assigned_slot_id || "?")} → ${statusLabel(String(rec.new_parking_status || ""))}${unexpected}`;
      })
      .join("; ");
    parts.push(transitions);
  }
  return parts.join(" · ");
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({
  user,
  onLogout,
}) => {
  const [activeTab, setActiveTab] = useState<
    "overview" | "sessions" | "bookings" | "reviews" | "devices" | "logs" | "cameras"
  >("overview");

  const [slots, setSlots] = useState<ParkingSlotView[]>([]);
  const [availableCount, setAvailableCount] = useState<number>(0);
  const [sessions, setSessions] = useState<SessionDTO[]>([]);
  const [bookings, setBookings] = useState<BookingDTO[]>([]);
  const [reviews, setReviews] = useState<ManualReviewItem[]>([]);
  const [includeResolvedReviews, setIncludeResolvedReviews] = useState<boolean>(false);
  const [sensors, setSensors] = useState<DeviceSensorHealth[]>([]);
  const [overallDeviceStatus, setOverallDeviceStatus] = useState<string>("UNKNOWN");
  const [gateway, setGateway] = useState<GatewayStatus | null>(null);
  const [mqttConnected, setMqttConnected] = useState(false);
  const [logs, setLogs] = useState<AuditLogDTO[]>([]);
  const [showIrSnapshotLogs, setShowIrSnapshotLogs] = useState<boolean>(false);
  const [pendingReview, setPendingReview] = useState<string | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [clockMs, setClockMs] = useState(Date.now());
  const [cameras, setCameras] = useState<CameraSnapshot[]>([]);
  const [cameraStream, setCameraStream] = useState<CameraStreamStatus>({ active: false });
  const [cameraIssue, setCameraIssue] = useState<string | null>(null);
  const [captureUntil, setCaptureUntil] = useState(0);
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});

  // Filters & search
  const [sessionSearch, setSessionSearch] = useState<string>("");
  const [sessionStatusFilter, setSessionStatusFilter] = useState<string>("");
  const [bookingSearch, setBookingSearch] = useState<string>("");
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>("");
  const [logSearch, setLogSearch] = useState<string>("");
  const [logTypeFilter, setLogTypeFilter] = useState<string>("");

  // Live alerts, sound & auto-open camera toggles
  const [soundAlertEnabled, setSoundAlertEnabled] = useState<boolean>(true);
  const [autoOpenCameraEnabled, setAutoOpenCameraEnabled] = useState<boolean>(true);
  const [toasts, setToasts] = useState<LiveToastItem[]>([]);
  const seenAnomalyKeysRef = useRef<Set<string>>(new Set());
  const hasHydratedAlertsRef = useRef<boolean>(false);
  const autoOpenedStreamIdRef = useRef<string | null>(null);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [actionIssue, setActionIssue] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [realtimeOnline, setRealtimeOnline] = useState<boolean>(false);

  const pushToast = useCallback((tone: LiveToastItem["tone"], title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [{ id, tone, title, detail }, ...prev].slice(0, 4));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 6500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const loadCameras = useCallback(async () => {
    try {
      const result = await ApiClient.get<{ cameras: CameraSnapshot[]; stream: CameraStreamStatus; server_time: string }>("/api/admin/cameras?images=0");
      setCameras(result.cameras);
      setCameraStream(result.stream || { active: false });
      setServerOffsetMs(Date.parse(result.server_time) - Date.now());
      setCameraIssue(null);
    } catch (error) {
      setCameras([]);
      setCameraStream({ active: false });
      setCameraIssue(error instanceof Error ? error.message : "Chưa tải được ảnh camera.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    let loading = false;
    const refresh = async () => {
      if (!active || loading) return;
      loading = true;
      try { await loadCameras(); } finally { loading = false; }
    };
    refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, [loadCameras]);

  // Auto-open Camera tab whenever IR IN/OUT triggers a live gate camera stream
  useEffect(() => {
    if (!cameraStream.active) {
      autoOpenedStreamIdRef.current = null;
      return;
    }
    if (cameraStream.preview || !cameraStream.stream_id) {
      return;
    }
    if (autoOpenedStreamIdRef.current === cameraStream.stream_id) {
      return;
    }
    autoOpenedStreamIdRef.current = cameraStream.stream_id;
    if (autoOpenCameraEnabled && activeTab !== "cameras") {
      setActiveTab("cameras");
      pushToast(
        "info",
        "Phát hiện xe tại cổng — Đã mở tab Camera",
        "Đang nhận luồng camera trực tiếp từ cổng vào/ra."
      );
    }
  }, [cameraStream, autoOpenCameraEnabled, activeTab, pushToast]);

  useEffect(() => {
    setCameras((previous) =>
      previous.some((camera) => camera.has_image && Date.parse(camera.expires_at || "") <= clockMs + serverOffsetMs)
        ? previous.map((camera) =>
            Date.parse(camera.expires_at || "") <= clockMs + serverOffsetMs
              ? { ...camera, has_image: false, image_base64: null }
              : camera
          )
        : previous
    );
  }, [clockMs, serverOffsetMs]);

  const captureCameras = async () => {
    setCaptureUntil(Date.now() + 6000);
    try {
      await ApiClient.post("/api/admin/cameras/capture");
      setActionFeedback("Đã yêu cầu hai camera chụp kiểm tra. Ảnh sẽ tự cập nhật; thao tác này không mở cổng.");
    } catch (error) {
      setCaptureUntil(0);
      setCameraIssue(error instanceof Error ? error.message : "Chưa gửi được yêu cầu chụp.");
    }
  };

  const controlCameraStream = async (action: "START" | "STOP") => {
    try {
      await ApiClient.post("/api/admin/cameras/stream", { action });
      setActionFeedback(
        action === "START"
          ? "Đã yêu cầu phát hình kiểm tra trong 30 giây. Thao tác này không mở cổng."
          : "Đã yêu cầu dừng phát hình."
      );
      await loadCameras();
    } catch (error) {
      setCameraIssue(error instanceof Error ? error.message : "Chưa điều khiển được camera.");
    }
  };

  const loadAdminData = useCallback(async () => {
    try {
      const [slotsRes, sessRes, bookRes, revRes, devRes, logRes] = await Promise.all([
        ParkingService.getSlots(),
        SessionService.listAdminSessions(),
        SessionService.listAdminBookings(),
        ReviewService.listAdminReviews(includeResolvedReviews),
        SessionService.getAdminDevices(),
        SessionService.listAdminLogs({
          limit: 80,
          excludeEventType: showIrSnapshotLogs ? undefined : "SLOT_UPDATE",
        }),
      ]);
      setSlots(slotsRes.slots);
      setAvailableCount(slotsRes.available_count);
      setSessions(sessRes.sessions);
      setBookings(bookRes.bookings);
      setReviews(revRes.reviews);
      setSensors(devRes.sensors);
      setOverallDeviceStatus(devRes.overall_status);
      setGateway(devRes.gateway || null);
      setMqttConnected(devRes.mqtt?.connected === true);
      setLogs(logRes.logs);
      setServerOffsetMs(Date.parse(bookRes.server_time) - Date.now());
      setApiError(null);
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError("Không thể kết nối máy chủ để cập nhật bãi đỗ.");
      }
    } finally {
      setIsLoading(false);
    }
  }, [includeResolvedReviews, showIrSnapshotLogs]);

  useEffect(() => {
    loadAdminData();
    const poll = window.setInterval(loadAdminData, 5000);
    const tick = window.setInterval(() => setClockMs(Date.now()), 1000);
    return () => { window.clearInterval(poll); window.clearInterval(tick); };
  }, [loadAdminData]);

  useEffect(() => {
    const unsub = ApiClient.subscribeRealtime(
      (envelope: RealtimeEnvelope) => {
        if (envelope.event_type === "MANUAL_REVIEW_REQUIRED") {
          pushToast("warning", "Phát sinh trường hợp cần kiểm tra", "Kiểm tra mục Cần kiểm tra để xử lý.");
          if (soundAlertEnabled) playAdminAlertBeep();
        } else if (envelope.event_type === "GATE_IN_APPROVED" || envelope.event_type === "GATE_IN_WALKIN_APPROVED") {
          pushToast("success", "Cổng vào đã duyệt mở barie", "Đang chờ cảm biến xác nhận xe đi qua cổng.");
        } else if (envelope.event_type === "GATE_IN_PASSAGE_CONFIRMED") {
          pushToast("info", "Xe vừa đi qua cổng vào", "Hệ thống đang theo dõi cảm biến 4 ô để xác nhận đỗ đúng ô.");
        } else if (envelope.event_type === "GATE_OUT_APPROVED") {
          pushToast("success", "Cổng ra đối chiếu đạt", "Đã gửi lệnh mở barie cổng ra.");
        } else if (envelope.event_type === "GATE_OUT_PASSAGE_CONFIRMED") {
          pushToast("success", "Xe đã rời bãi hoàn tất", "Ô đỗ và phiên gửi xe đã được giải phóng.");
        } else if (envelope.event_type === "BOOKING_CREATED") {
          pushToast("info", "Có đặt chỗ mới", "Người dùng vừa đặt giữ một ô đỗ trong 60 phút.");
        }
        loadAdminData();
      },
      (connected) => setRealtimeOnline(connected)
    );
    return () => unsub();
  }, [loadAdminData, pushToast, soundAlertEnabled]);

  const nowServerMs = clockMs + serverOffsetMs;

  // Derive live operational anomalies for immediate alerts across all tabs
  const pendingReviews = useMemo(
    () => reviews.filter((r) => r.decision === "Review_required" || r.decision === "Pending"),
    [reviews]
  );

  const wrongSlotSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          ["Entry_pending", "Active", "Exit_pending"].includes(s.status) &&
          s.parking_status === "Parking_review_required"
      ),
    [sessions]
  );

  const timeoutParkingSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          ["Entry_pending", "Active", "Exit_pending"].includes(s.status) &&
          s.parking_status === "Parking_timeout"
      ),
    [sessions]
  );

  const unassignedOccupiedSlots = useMemo(
    () =>
      slots.filter(
        (slot) =>
          slot.physical_status === "Occupied" &&
          slot.sensor_fresh &&
          !slot.reserved_session_id
      ),
    [slots]
  );

  const pendingGateReviews = useMemo(
    () => pendingReviews.filter((r) => r.review_type === "GATE_EVENT"),
    [pendingReviews]
  );

  // Trigger toast + beep whenever a NEW wrong-slot or timeout anomaly appears
  useEffect(() => {
    if (isLoading) return;
    const currentKeys = new Set<string>();
    wrongSlotSessions.forEach((s) => currentKeys.add(`wrong:${s.session_id}`));
    timeoutParkingSessions.forEach((s) => currentKeys.add(`timeout:${s.session_id}`));
    unassignedOccupiedSlots.forEach((slot) => currentKeys.add(`unassigned:${slot.slot_id}`));

    if (hasHydratedAlertsRef.current) {
      let triggeredBeep = false;
      wrongSlotSessions.forEach((s) => {
        const key = `wrong:${s.session_id}`;
        if (!seenAnomalyKeysRef.current.has(key)) {
          const unexpectedIds = unassignedOccupiedSlots.map((slot) => slot.slot_id).join(", ");
          pushToast(
            "error",
            `Cảnh báo: Xe ${s.plate_display || s.plate_number} đỗ sai vị trí`,
            unexpectedIds
              ? `Được cấp ô ${s.assigned_slot_id}, phát hiện chiếm ô ${unexpectedIds}.`
              : `Xe được cấp ô ${s.assigned_slot_id} nhưng cảm biến phát hiện đỗ sai ô.`
          );
          triggeredBeep = true;
        }
      });
      timeoutParkingSessions.forEach((s) => {
        const key = `timeout:${s.session_id}`;
        if (!seenAnomalyKeysRef.current.has(key)) {
          pushToast(
            "warning",
            `Xe ${s.plate_display || s.plate_number} quá giờ chưa vào ô ${s.assigned_slot_id}`,
            "Vui lòng kiểm tra tình trạng xe bên trong bãi."
          );
          triggeredBeep = true;
        }
      });
      unassignedOccupiedSlots.forEach((slot) => {
        const key = `unassigned:${slot.slot_id}`;
        if (!seenAnomalyKeysRef.current.has(key) && wrongSlotSessions.length === 0) {
          pushToast(
            "error",
            `Phát hiện xe chiếm ô ${slot.slot_id} không có phiên`,
            "Cảm biến IR báo có xe nhưng ô này không được cấp phép."
          );
          triggeredBeep = true;
        }
      });
      if (triggeredBeep && soundAlertEnabled) {
        playAdminAlertBeep();
      }
    } else {
      hasHydratedAlertsRef.current = true;
    }

    seenAnomalyKeysRef.current = currentKeys;
  }, [isLoading, wrongSlotSessions, timeoutParkingSessions, unassignedOccupiedSlots, pushToast, soundAlertEnabled]);

  const infraIssues = useMemo(() => {
    if (isLoading || apiError) return [];
    const list: string[] = [];
    if (!mqttConnected) list.push("MQTT chưa kết nối");
    const offlineBoards = (gateway?.devices || []).filter((d) => !d.online);
    if (offlineBoards.length > 0) {
      list.push(
        `Thiết bị ngoại tuyến: ${offlineBoards
          .map((d) => (d.device_id === "s3_plate_ctrl" ? "Bo biển số/điều khiển" : "Bo camera khuôn mặt"))
          .join(", ")}`
      );
    }
    if (gateway?.ai_status && gateway.ai_status !== "READY") {
      list.push(`AI: ${statusLabel(gateway.ai_status)}`);
    }
    if (overallDeviceStatus !== "HEALTHY" && sensors.length > 0) {
      const badSensors = sensors.filter((s) => !s.is_fresh || s.is_fault).map((s) => s.slot_id);
      if (badSensors.length > 0) {
        list.push(`Cảm biến IR cần kiểm tra: ${badSensors.join(", ")}`);
      }
    }
    return list;
  }, [isLoading, apiError, mqttConnected, gateway, overallDeviceStatus, sensors]);

  const handleReviewDecision = async (
    eventId: string,
    action: "APPROVE" | "DENY",
    reviewType: ManualReviewItem["review_type"]
  ) => {
    const reason = (reviewReasons[eventId] || "").trim();
    if (!reason || pendingReview) return;
    setPendingReview(eventId);
    setActionFeedback(null);
    setActionIssue(null);
    setApiError(null);
    try {
      const decision = await ReviewService.submitDecision(eventId, action, reason);
      if (decision.command_status === "PUBLISH_FAILED") {
        setActionIssue("Đã lưu quyết định nhưng chưa gửi được lệnh tới thiết bị. Kiểm tra kết nối và tình trạng cổng trước khi thao tác tiếp.");
        return;
      }
      if (reviewType === "PARKING_ANOMALY") {
        setActionFeedback(
          action === "APPROVE"
            ? "Đã xác nhận vị trí đỗ hợp lệ (Parked_confirmed) và xóa cảnh báo."
            : "Đã ghi nhận ghi chú xử lý vào nhật ký. Cảnh báo vị trí tiếp tục được giữ để theo dõi."
        );
      } else {
        setActionFeedback(
          action === "APPROVE"
            ? "Đã lưu quyết định cho phép mở cổng. Theo dõi phản hồi thiết bị tại mục Thiết bị."
            : "Đã ghi nhận quyết định từ chối mở cổng."
        );
      }
      setReviewReasons((prev) => ({ ...prev, [eventId]: "" }));
      await loadAdminData();
    } catch (err) {
      if (err instanceof ApiError) {
        setApiError(err.message);
      } else {
        setApiError("Chưa xác nhận được quyết định. Tải lại dữ liệu để kiểm tra trước khi thử tiếp.");
      }
    } finally {
      setPendingReview(null);
    }
  };

  const activeSessionsCount = sessions.filter((s) =>
    ["Entry_pending", "Active", "Exit_pending"].includes(s.status)
  ).length;
  const activeBookingsCount = bookings.filter((b) =>
    ["Reserved", "Checkin_pending"].includes(b.status)
  ).length;

  const filteredSessions = useMemo(() => {
    const query = sessionSearch.trim().toLowerCase();
    return sessions.filter((s) => {
      if (sessionStatusFilter === "LIVE" && !["Entry_pending", "Active", "Exit_pending"].includes(s.status)) return false;
      if (sessionStatusFilter === "ANOMALY" && !["Parking_review_required", "Parking_timeout"].includes(s.parking_status)) return false;
      if (sessionStatusFilter && !["LIVE", "ANOMALY"].includes(sessionStatusFilter) && s.status !== sessionStatusFilter) return false;
      if (query) {
        const hay = `${s.plate_number} ${s.plate_display || ""} ${s.assigned_slot_id} ${s.username || ""} ${s.display_name || ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [sessions, sessionSearch, sessionStatusFilter]);

  const filteredBookings = useMemo(() => {
    const query = bookingSearch.trim().toLowerCase();
    return bookings.filter((b) => {
      if (bookingStatusFilter && b.status !== bookingStatusFilter) return false;
      if (query) {
        const hay = `${b.plate_number || ""} ${b.plate_display || ""} ${b.slot_id} ${b.username || ""} ${b.display_name || ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [bookings, bookingSearch, bookingStatusFilter]);

  const filteredLogs = useMemo(() => {
    const query = logSearch.trim().toLowerCase();
    return logs.filter((log) => {
      if (logTypeFilter && log.event_type !== logTypeFilter) return false;
      if (query) {
        const summary = summarizeAdminLogDetails(log.details);
        const hay = `${log.event_type} ${eventTypeLabel(log.event_type)} ${log.reason_code || ""} ${reasonLabel(log.reason_code)} ${log.event_id || ""} ${summary}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [logs, logSearch, logTypeFilter]);

  const visibleSessions = activeTab === "overview"
    ? sessions.filter((session) => ["Entry_pending", "Active", "Exit_pending"].includes(session.status)).slice(0, 8)
    : filteredSessions;

  const navigation = <>{[
    { id: "overview", label: "Tổng quan" },
    { id: "sessions", label: "Lượt gửi xe" },
    { id: "bookings", label: "Đặt chỗ" },
    { id: "reviews", label: "Cần kiểm tra" },
    { id: "cameras", label: "Camera" },
    { id: "devices", label: "Thiết bị" },
    { id: "logs", label: "Nhật ký" },
  ].map((tab) => (
    <button
      key={tab.id}
      className={`nav-tab ${activeTab === tab.id ? "is-active" : ""}`}
      aria-current={activeTab === tab.id ? "page" : undefined}
      onClick={() => setActiveTab(tab.id as typeof activeTab)}
    >
      {tab.label}
      {tab.id === "reviews" && pendingReviews.length > 0 && (
        <span className="tab-count tab-count-alert">{pendingReviews.length}</span>
      )}
    </button>
  ))}</>;

  const tabTitles: Record<string, string> = {
    overview: "Tình hình bãi đỗ",
    sessions: "Lượt gửi xe",
    bookings: "Đặt chỗ",
    reviews: "Các trường hợp cần kiểm tra",
    devices: "Thiết bị và kết nối",
    logs: "Nhật ký vận hành",
    cameras: "Camera tại cổng",
  };

  const renderCameraPanel = () => (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>Camera tại cổng</h2>
          <p>IR phát hiện xe sẽ tự bật hai camera và dừng khi kết thúc lượt. Xem trực tiếp MJPEG (~5 khung/giây mỗi bo).</p>
        </div>
        <div className="row">
          <button
            className="button"
            disabled={!mqttConnected || clockMs < captureUntil || cameraStream.active}
            onClick={captureCameras}
          >
            {clockMs < captureUntil ? "Đang chờ ảnh…" : "Chụp một ảnh"}
          </button>
          {cameraStream.active ? (
            <button className="button" onClick={() => controlCameraStream("STOP")}>Dừng phát hình</button>
          ) : (
            <button className="button button-primary" disabled={!mqttConnected} onClick={() => controlCameraStream("START")}>
              Xem trực tiếp 30 giây
            </button>
          )}
        </div>
      </div>
      <div className="panel-body small muted" style={{ paddingBottom: 0 }}>
        {cameraStream.active
          ? (cameraStream.preview ? "Đang phát hình kiểm tra (không mở cổng)" : "Đang phát hình theo lượt xe tại cổng")
          : "Đã dừng phát hình. Ảnh gần nhất tự hết hạn sau 30 giây."}
      </div>
      {cameraIssue && <div className="panel-body" style={{ paddingBottom: 0 }}><Notice tone="error">{cameraIssue}</Notice></div>}
      <div className="panel-body device-grid">
        {["cam_plate", "cam_face"].map((id) => {
          const camera = cameras.find((item) => item.camera_id === id);
          const visible = Boolean(camera?.has_image && Date.parse(camera.expires_at || "") > nowServerMs);
          const live = Boolean(cameraStream.active && cameraStream.stream_id);
          const cameraUrl = live
            ? `${API_BASE_URL}/api/admin/cameras/${id}/mjpeg?stream_id=${encodeURIComponent(cameraStream.stream_id!)}`
            : `${API_BASE_URL}/api/admin/cameras/${id}/image?t=${encodeURIComponent(camera?.captured_at || "")}`;
          const fresh = Boolean(
            cameraStream.active &&
            camera?.stream_id === cameraStream.stream_id &&
            nowServerMs - Date.parse(camera?.captured_at || "") < 3000
          );
          const showGuidance = Boolean(
            id === "cam_face" &&
            cameraStream.active &&
            nowServerMs < Date.parse(cameraStream.expires_at || "") &&
            camera?.guidance &&
            (!camera.guidance.captured_at || nowServerMs - Date.parse(camera.guidance.captured_at) < 3000)
          );
          return (
            <article className="device-card stack" key={id}>
              <div className="row spread">
                <h3>{id === "cam_plate" ? "Camera biển số" : "Camera khuôn mặt"}</h3>
                <span className="small muted">{cameraStream.active ? (fresh ? "Đang nhận hình" : "Chờ khung hình") : "Ảnh gần nhất"}</span>
              </div>
              {live || visible ? (
                <img
                  key={cameraUrl}
                  alt={id === "cam_plate" ? "Ảnh biển số gần nhất tại cổng" : "Ảnh khuôn mặt gần nhất tại cổng"}
                  src={cameraUrl}
                  style={{ width: "100%", maxHeight: 320, objectFit: "contain", background: "#17211c", borderRadius: 6 }}
                />
              ) : (
                <EmptyState>Chưa có ảnh mới. Đưa xe tới IR cổng hoặc bấm Chụp một ảnh.</EmptyState>
              )}
              {showGuidance && camera?.guidance && (
                <div
                  role="status"
                  className="small"
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    border: `1px solid ${camera.guidance.ok ? "#b8d8c2" : "#e7d9a6"}`,
                    background: camera.guidance.ok ? "#edf6ef" : "#fcf7e9",
                    color: "#24322c",
                  }}
                >
                  <strong>{camera.guidance.message}</strong>
                  <div className="muted">Hướng dẫn tư thế trực tiếp; kết quả duyệt lượt xe hiển thị riêng bên dưới.</div>
                </div>
              )}
              {camera?.decision === "Scanning" && (
                <Notice tone="warning">
                  Đang tự quét lại — vòng {camera?.capture_round || 1}. Giữ biển số và khuôn mặt rõ trong khung hình.
                </Notice>
              )}
              {visible && camera && (
                <>
                  <span className="small muted">
                    {formatAdminVnDateTime(camera.captured_at)}
                    {camera.resolution?.length === 2 ? ` · ${camera.resolution.join(" × ")}` : ""}
                    {cameraStream.active ? ` · Đã nhận ${cameraStream.frames_received?.[id] || 0} khung` : ""}
                  </span>
                  {camera.reason_code && camera.decision !== "Scanning" && (
                    <span className="small">
                      Kết quả lượt xe: <strong>{reasonLabel(camera.reason_code)}</strong>
                    </span>
                  )}
                </>
              )}
              {visible && camera?.recognition && (
                <div className="stack small" style={{ gap: 8 }} aria-label="Kết quả nhận diện AI">
                  <strong>
                    {id === "cam_plate"
                      ? (camera.recognition.ok
                          ? `Biển số đọc được: ${camera.recognition.display_plate || camera.recognition.plate_number}`
                          : `OCR chưa đạt${camera.recognition.raw_text ? ` (${camera.recognition.raw_text})` : ""}`)
                      : (camera.recognition.ok ? "Đã trích xuất đặc trưng khuôn mặt" : "Ảnh khuôn mặt chưa đạt")}
                  </strong>
                  <span className="muted">{camera.recognition.message}</span>
                  {camera.recognition.liveness_status && (
                    <div className="row" style={{ gap: 8 }}>
                      <span>Kiểm tra người thật:</span>
                      <StatusBadge status={camera.recognition.liveness_status} />
                      {typeof camera.recognition.liveness_score === "number" && (
                        <span className="mono muted">({camera.recognition.liveness_score.toFixed(2)})</span>
                      )}
                    </div>
                  )}
                  {camera.recognition.template_saved && (
                    <span>Đã lưu mẫu khuôn mặt vào phiên <span className="mono">{camera.recognition.session_id?.slice(0, 8)}…</span></span>
                  )}
                  {typeof camera.recognition.similarity_score === "number" && (
                    <SimilarityMeter
                      score={camera.recognition.similarity_score}
                      approved={camera.decision === "Approved"}
                    />
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );

  return <AppShell user={user} onLogout={onLogout} navigation={navigation}>
    <div className="page-heading">
      <div>
        <span className="eyebrow">Quản lý bãi đỗ</span>
        <h1>{tabTitles[activeTab]}</h1>
        <p>Theo dõi 4 ô đỗ, cảnh báo đỗ sai vị trí và xử lý các lượt xe trong bãi.</p>
      </div>
      <div className="row">
        <span className="live-pill">
          <span className={`live-dot ${realtimeOnline ? "is-online" : ""}`} aria-hidden="true" />
          {realtimeOnline ? "Đồng bộ trực tiếp" : "Cập nhật mỗi 5 giây"}
        </span>
        <button
          type="button"
          className="button button-small"
          onClick={() => setAutoOpenCameraEnabled((v) => !v)}
          aria-pressed={autoOpenCameraEnabled}
          title="Tự động chuyển sang tab Camera khi IR cổng phát hiện xe"
        >
          {autoOpenCameraEnabled ? "Tự mở Camera: Bật" : "Tự mở Camera: Tắt"}
        </button>
        <button
          type="button"
          className="button button-small"
          onClick={() => setSoundAlertEnabled((v) => !v)}
          aria-pressed={soundAlertEnabled}
        >
          {soundAlertEnabled ? "Âm báo: Bật" : "Âm báo: Tắt"}
        </button>
        <button type="button" className="button" onClick={loadAdminData}>Làm mới</button>
      </div>
    </div>

    {apiError && <Notice tone="error">{apiError} Dữ liệu hiển thị có thể chưa cập nhật.</Notice>}
    {actionFeedback && <Notice tone="success" onClose={() => setActionFeedback(null)}>{actionFeedback}</Notice>}
    {actionIssue && <Notice tone="error" onClose={() => setActionIssue(null)}>{actionIssue}</Notice>}
    {isLoading && <Notice>Đang tải dữ liệu bãi đỗ…</Notice>}

    {/* Global Operational Alert Banners — visible across all Admin tabs */}
    {!isLoading && (wrongSlotSessions.length > 0 || unassignedOccupiedSlots.length > 0 || timeoutParkingSessions.length > 0 || pendingGateReviews.length > 0 || infraIssues.length > 0) && (
      <div className="alert-stack" aria-label="Cảnh báo vận hành">
        {(wrongSlotSessions.length > 0 || unassignedOccupiedSlots.length > 0) && (
          <AlertBanner
            tone="error"
            title={
              wrongSlotSessions.length > 0
                ? `Cảnh báo: Phát hiện ${wrongSlotSessions.length} xe đỗ sai vị trí`
                : `Cảnh báo: Phát hiện ${unassignedOccupiedSlots.length} ô có xe nhưng không có phiên hợp lệ`
            }
            detail={
              wrongSlotSessions.length > 0
                ? wrongSlotSessions
                    .map((s) => {
                      const extra = unassignedOccupiedSlots.length > 0
                        ? ` (cảm biến báo chiếm ô ${unassignedOccupiedSlots.map((slot) => slot.slot_id).join(", ")})`
                        : "";
                      return `Xe ${s.plate_display || s.plate_number} được cấp ô ${s.assigned_slot_id}${extra}`;
                    })
                    .join(" · ")
                : `Cảm biến IR ghi nhận có xe tại ô ${unassignedOccupiedSlots.map((slot) => slot.slot_id).join(", ")} nhưng ô chưa được cấp phiên.`
            }
            actionLabel={activeTab === "reviews" ? undefined : "Xử lý ngay"}
            onAction={activeTab === "reviews" ? undefined : () => setActiveTab("reviews")}
          />
        )}

        {timeoutParkingSessions.length > 0 && (
          <AlertBanner
            tone="warning"
            title={`Cảnh báo: ${timeoutParkingSessions.length} xe quá thời gian chưa đỗ vào đúng ô`}
            detail={timeoutParkingSessions
              .map((s) => `Xe ${s.plate_display || s.plate_number} · ô được cấp ${s.assigned_slot_id} (vào lúc ${formatAdminVnDateTime(s.entry_time)})`)
              .join(" · ")}
            actionLabel={activeTab === "reviews" ? undefined : "Kiểm tra"}
            onAction={activeTab === "reviews" ? undefined : () => setActiveTab("reviews")}
          />
        )}

        {pendingGateReviews.length > 0 && (
          <AlertBanner
            tone="warning"
            title={`Có ${pendingGateReviews.length} trường hợp tại cổng đang chờ quản trị viên duyệt`}
            detail={pendingGateReviews
              .slice(0, 2)
              .map((r) => `Cổng ${r.gate_id === "IN" ? "vào" : "ra"} · ${r.plate_display || r.plate_number || "Chưa rõ biển số"}: ${reasonLabel(r.reason_code)}`)
              .join(" | ")}
            actionLabel={activeTab === "reviews" ? undefined : "Mở Cần kiểm tra"}
            onAction={activeTab === "reviews" ? undefined : () => setActiveTab("reviews")}
          />
        )}

        {infraIssues.length > 0 && (
          <AlertBanner
            tone="warning"
            title="Cảnh báo trạng thái thiết bị / kết nối"
            detail={infraIssues.join(" · ")}
            actionLabel={activeTab === "devices" ? undefined : "Xem thiết bị"}
            onAction={activeTab === "devices" ? undefined : () => setActiveTab("devices")}
          />
        )}
      </div>
    )}

    {activeTab !== "cameras" && (
      <div className="summary-grid">
        <SummaryStat
          label="Ô có thể nhận xe"
          value={isLoading || apiError ? "—" : `${availableCount}/4`}
          detail="Theo trạng thái IR và quyền giữ ô"
          onClick={() => setActiveTab("overview")}
        />
        <SummaryStat
          label="Xe đang trong lượt gửi"
          value={isLoading ? "—" : activeSessionsCount}
          detail={wrongSlotSessions.length > 0 ? `${wrongSlotSessions.length} xe đỗ sai vị trí` : "Gồm lượt đang qua cổng"}
          alert={wrongSlotSessions.length > 0}
          onClick={() => setActiveTab("sessions")}
        />
        <SummaryStat
          label="Đặt chỗ đang giữ"
          value={isLoading ? "—" : activeBookingsCount}
          detail="Đang giữ 60 phút hoặc đang đối soát"
          onClick={() => setActiveTab("bookings")}
        />
        <SummaryStat
          label="Cần kiểm tra"
          value={isLoading ? "—" : pendingReviews.length}
          detail="Cổng vào, cổng ra và vị trí đỗ"
          alert={pendingReviews.length > 0}
          onClick={() => setActiveTab("reviews")}
        />
      </div>
    )}

    {/* Overview Tab: Floor Plan & Operational Health FIRST; Camera auto-expands when stream active */}
    {activeTab === "overview" && (
      <>
        <div className="booking-layout">
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Sơ đồ bãi đỗ trực tiếp</h2>
                <p>Ô viền đỏ là phát hiện có xe đỗ không có phiên; ô viền vàng là xe được cấp chưa đỗ đúng chỗ.</p>
              </div>
              <span className="small muted">A1 · A2 · B1 · B2</span>
            </div>
            <ParkingFloorPlan slots={slots} admin clockMs={clockMs} serverOffsetMs={serverOffsetMs} />
          </section>

          <aside className="panel">
            <div className="panel-header"><h2>Tình trạng vận hành</h2></div>
            <div className="panel-body stack">
              <div className="row spread">
                <span>Cảm biến 4 ô đỗ</span>
                <StatusBadge
                  status={overallDeviceStatus === "HEALTHY" ? "AVAILABLE" : "UNKNOWN_OR_FAULT"}
                  label={overallDeviceStatus === "HEALTHY" ? "Dữ liệu hợp lệ" : "Cần kiểm tra"}
                />
              </div>
              <div className="row spread">
                <span>Kết nối MQTT</span>
                <StatusBadge
                  status={mqttConnected ? "AVAILABLE" : "UNKNOWN_OR_FAULT"}
                  label={mqttConnected ? "Đã kết nối" : "Chưa kết nối"}
                />
              </div>
              <div className="row spread">
                <span>Hệ thống AI</span>
                <StatusBadge status={gateway?.ai_status || "NOT_INITIALIZED"} />
              </div>
              <div className="row spread">
                <span>Camera tại cổng</span>
                <StatusBadge
                  status={cameraStream.active ? "Active" : "AVAILABLE"}
                  label={cameraStream.active ? "Đang phát hình" : "Chờ xe tại IR"}
                />
              </div>
              <div className="section-rule" style={{ margin: 0 }} />
              <p className="small muted">
                {pendingReviews.length > 0
                  ? `Có ${pendingReviews.length} trường hợp cần quản trị viên kiểm tra trước khi xử lý tiếp.`
                  : "Chưa có trường hợp cần kiểm tra trong dữ liệu hiện tại."}
              </p>
              <button
                className={`button button-full ${pendingReviews.length > 0 ? "button-danger" : ""}`}
                onClick={() => setActiveTab("reviews")}
              >
                {pendingReviews.length > 0
                  ? `Xử lý ${pendingReviews.length} trường hợp cần kiểm tra`
                  : "Xem mục Cần kiểm tra"}
              </button>
              <div className="row">
                <button className="button button-small" style={{ flex: 1 }} onClick={() => setActiveTab("cameras")}>
                  Mở Camera
                </button>
                <button className="button button-small" style={{ flex: 1 }} onClick={() => setActiveTab("devices")}>
                  Chi tiết thiết bị
                </button>
              </div>
            </div>
          </aside>
        </div>

        {cameraStream.active && renderCameraPanel()}
      </>
    )}

    {activeTab === "cameras" && renderCameraPanel()}

    {(activeTab === "overview" || activeTab === "sessions") && (
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>{activeTab === "overview" ? "Lượt xe đang xử lý" : "Lượt gửi xe và lịch sử"}</h2>
            {activeTab === "overview" && <p>Các xe đang qua cổng hoặc đang đỗ trong bãi.</p>}
          </div>
          <span className="small muted">{visibleSessions.length} lượt</span>
        </div>

        {activeTab === "sessions" && (
          <div className="filter-bar">
            <input
              className="input"
              type="search"
              placeholder="Tìm theo biển số, ô đỗ hoặc tài khoản…"
              value={sessionSearch}
              onChange={(e) => setSessionSearch(e.target.value)}
            />
            <select
              className="select"
              aria-label="Lọc trạng thái lượt gửi xe"
              value={sessionStatusFilter}
              onChange={(e) => setSessionStatusFilter(e.target.value)}
            >
              <option value="">Tất cả trạng thái</option>
              <option value="LIVE">Đang hoạt động trong bãi</option>
              <option value="ANOMALY">Có cảnh báo vị trí đỗ</option>
              <option value="Entry_pending">Chờ qua cổng vào</option>
              <option value="Active">Đang gửi xe</option>
              <option value="Exit_pending">Chờ qua cổng ra</option>
              <option value="Closed">Đã rời bãi</option>
              <option value="Cancelled">Đã hủy</option>
            </select>
            {(sessionSearch || sessionStatusFilter) && (
              <button
                type="button"
                className="button button-small button-quiet"
                onClick={() => { setSessionSearch(""); setSessionStatusFilter(""); }}
              >
                Xóa lọc
              </button>
            )}
          </div>
        )}

        {visibleSessions.length === 0 ? (
          <EmptyState>Chưa có lượt gửi xe phù hợp.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Biển số</th>
                  <th>Ô được cấp</th>
                  <th>Trạng thái phiên</th>
                  <th>Vị trí đỗ (IR)</th>
                  <th>Vào bãi</th>
                  <th>Rời bãi</th>
                  <th>Thời lượng</th>
                </tr>
              </thead>
              <tbody>
                {visibleSessions.map((session) => (
                  <tr key={session.session_id}>
                    <td>
                      <strong className="mono">{session.plate_display || session.plate_number}</strong>
                      {session.display_name && <div className="small muted">{session.display_name}</div>}
                    </td>
                    <td><strong>{session.assigned_slot_id}</strong></td>
                    <td><StatusBadge status={session.status} /></td>
                    <td><StatusBadge status={session.parking_status} /></td>
                    <td>{formatAdminVnDateTime(session.entry_time)}</td>
                    <td>{formatAdminVnDateTime(session.exit_time)}</td>
                    <td>{formatAdminDuration(session.entry_time, session.exit_time, nowServerMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    )}

    {activeTab === "bookings" && (
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Các lần đặt chỗ</h2>
            <p>Theo dõi hiệu lực 60 phút và lịch sử đặt giữ ô.</p>
          </div>
          <span className="small muted">{filteredBookings.length} bản ghi</span>
        </div>
        <div className="filter-bar">
          <input
            className="input"
            type="search"
            placeholder="Tìm theo biển số, ô đỗ hoặc người đặt…"
            value={bookingSearch}
            onChange={(e) => setBookingSearch(e.target.value)}
          />
          <select
            className="select"
            aria-label="Lọc trạng thái đặt chỗ"
            value={bookingStatusFilter}
            onChange={(e) => setBookingStatusFilter(e.target.value)}
          >
            <option value="">Tất cả trạng thái</option>
            {["Reserved", "Checkin_pending", "Checked_in", "Completed", "Expired", "Cancelled"].map((st) => (
              <option key={st} value={st}>{statusLabel(st)}</option>
            ))}
          </select>
          {(bookingSearch || bookingStatusFilter) && (
            <button
              type="button"
              className="button button-small button-quiet"
              onClick={() => { setBookingSearch(""); setBookingStatusFilter(""); }}
            >
              Xóa lọc
            </button>
          )}
        </div>
        {filteredBookings.length === 0 ? (
          <EmptyState>Chưa có đặt chỗ phù hợp.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Người đặt</th>
                  <th>Biển số</th>
                  <th>Ô đỗ</th>
                  <th>Trạng thái</th>
                  <th>Thời gian đặt</th>
                  <th>Giữ đến</th>
                </tr>
              </thead>
              <tbody>
                {filteredBookings.map((booking) => (
                  <tr key={booking.booking_id}>
                    <td>{booking.display_name || booking.username || `Tài khoản ${booking.user_id}`}</td>
                    <td className="mono">{booking.plate_display || booking.plate_number}</td>
                    <td><strong>{booking.slot_id}</strong></td>
                    <td><StatusBadge status={booking.status} /></td>
                    <td>{formatAdminVnDateTime(booking.created_at)}</td>
                    <td>
                      <div>{formatAdminVnDateTime(booking.expires_at)}</div>
                      {booking.status === "Reserved" && (
                        <span className="small muted">
                          Còn {Math.max(0, Math.ceil((Date.parse(booking.expires_at) - nowServerMs) / 60000))} phút
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    )}

    {activeTab === "reviews" && (
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>{includeResolvedReviews ? "Danh sách kiểm tra (gồm đã xử lý)" : "Trường hợp chờ quyết định"}</h2>
            <p>Kiểm tra tình huống thực tế và ghi rõ lý do trước khi xác nhận.</p>
          </div>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={includeResolvedReviews}
              onChange={(e) => setIncludeResolvedReviews(e.target.checked)}
            />
            Hiện cả mục đã xử lý
          </label>
        </div>

        {reviews.length === 0 ? (
          <EmptyState>Không có trường hợp nào cần kiểm tra.</EmptyState>
        ) : (
          <div className="review-list">
            {reviews.map((review) => {
              const isResolved = review.decision === "Approved" || review.decision === "Denied";
              const isParkingAnomaly = review.review_type === "PARKING_ANOMALY";
              const quickChips = isParkingAnomaly ? PARKING_QUICK_REASONS : GATE_QUICK_REASONS;
              const unexpectedIds = unassignedOccupiedSlots
                .map((slot) => slot.slot_id)
                .filter((id) => id !== review.slot_id);

              return (
                <article className="review-item" key={review.event_id}>
                  <div className="stack" style={{ gap: 8, minWidth: 0, flex: 1 }}>
                    <div className="row">
                      <h3>
                        {isParkingAnomaly
                          ? (review.reason_code === "Parking_timeout"
                              ? "Cảnh báo: Quá thời gian chưa vào ô"
                              : "Cảnh báo: Xe đỗ sai vị trí")
                          : `Kiểm tra tại cổng ${review.gate_id === "IN" ? "vào" : "ra"}`}
                      </h3>
                      <StatusBadge status={isParkingAnomaly && !isResolved ? (review.reason_code || "Parking_review_required") : review.decision} />
                    </div>

                    <p>
                      <strong className="mono">{review.plate_display || review.plate_number || "Chưa xác định biển số"}</strong>
                      {review.slot_id ? ` · Ô được cấp: ${review.slot_id}` : ""}
                      {isParkingAnomaly && unexpectedIds.length > 0 && (
                        <> · <strong style={{ color: "var(--danger)" }}>Phát hiện xe tại ô {unexpectedIds.join(", ")}</strong></>
                      )}
                    </p>

                    <span className="small">
                      <strong>Nguyên nhân:</strong> {reasonLabel(review.reason_code)}
                    </span>

                    <div className="row small muted" style={{ gap: 12 }}>
                      <span>Thời điểm: {formatAdminVnDateTime(review.created_at)}</span>
                      {review.liveness_status && (
                        <span>
                          Người thật: <strong>{statusLabel(review.liveness_status)}</strong>
                          {typeof review.liveness_score === "number" ? ` (${review.liveness_score.toFixed(2)})` : ""}
                        </span>
                      )}
                    </div>

                    <span className="small mono muted" style={{ overflowWrap: "anywhere" }}>
                      Mã sự kiện: {review.event_id}
                    </span>

                    {isResolved && (
                      <div className="notice notice-info" style={{ marginTop: 4 }}>
                        <span>
                          Đã xử lý bởi <strong>{review.reviewer_username || `Admin #${review.reviewer_id}`}</strong>
                          {review.decided_at ? ` lúc ${formatAdminVnDateTime(review.decided_at)}` : ""}
                          {review.review_reason ? ` · Lý do: ${review.review_reason}` : ""}
                        </span>
                      </div>
                    )}
                  </div>

                  {!isResolved && (
                    <div className="review-actions">
                      <label className="small" htmlFor={`reason-${review.event_id}`}>Lý do xử lý (bắt buộc)</label>
                      <input
                        className="input"
                        id={`reason-${review.event_id}`}
                        placeholder="Nhập kết quả kiểm tra thực tế…"
                        value={reviewReasons[review.event_id] || ""}
                        onChange={(event) =>
                          setReviewReasons((previous) => ({ ...previous, [review.event_id]: event.target.value }))
                        }
                      />
                      <div className="quick-reasons" aria-label="Gợi ý lý do nhanh">
                        {quickChips.map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            className="chip-button"
                            onClick={() =>
                              setReviewReasons((previous) => ({ ...previous, [review.event_id]: chip }))
                            }
                          >
                            {chip}
                          </button>
                        ))}
                      </div>
                      <div className="row">
                        <button
                          className="button button-primary"
                          style={{ flex: 1 }}
                          disabled={pendingReview !== null || !!apiError || !(reviewReasons[review.event_id] || "").trim()}
                          onClick={() => handleReviewDecision(review.event_id, "APPROVE", review.review_type)}
                        >
                          {pendingReview === review.event_id
                            ? "Đang xử lý…"
                            : isParkingAnomaly
                            ? "Xác nhận đúng ô"
                            : "Cho phép mở cổng"}
                        </button>
                        <button
                          className="button"
                          disabled={pendingReview !== null || !!apiError || !(reviewReasons[review.event_id] || "").trim()}
                          onClick={() => handleReviewDecision(review.event_id, "DENY", review.review_type)}
                        >
                          {isParkingAnomaly ? "Giữ theo dõi" : "Từ chối"}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    )}

    {activeTab === "devices" && <>
      <section className="panel">
        <div className="panel-header">
          <h2>Kết nối bo ESP32-S3 và hệ thống AI</h2>
          <StatusBadge
            status={mqttConnected ? "AVAILABLE" : "UNKNOWN_OR_FAULT"}
            label={mqttConnected ? "MQTT đã kết nối" : "MQTT chưa kết nối"}
          />
        </div>
        <div className="panel-body stack">
          <div className="device-grid">
            {gateway?.devices.map((device) => (
              <div className="device-card stack" key={device.device_id} style={{ gap: 10 }}>
                <div className="row spread">
                  <h3>{device.device_id === "s3_plate_ctrl" ? "Camera biển số / Điều khiển" : "Camera khuôn mặt"}</h3>
                  <StatusBadge
                    status={device.online ? "AVAILABLE" : "UNKNOWN_OR_FAULT"}
                    label={device.online ? "Trực tuyến" : "Chưa có kết nối"}
                  />
                </div>
                <span className="small muted mono">{device.device_id}</span>
                <dl className="detail-list">
                  <dt>Camera</dt>
                  <dd>{device.camera_ready ? "Sẵn sàng" : "Chưa sẵn sàng"}</dd>
                  <dt>Nhận tín hiệu gần nhất</dt>
                  <dd>{device.age_seconds === null ? "Chưa có" : `${device.age_seconds} giây trước`}</dd>
                  {device.device_id === "s3_plate_ctrl" && (
                    <>
                      <dt>Cổng vào / Cổng ra</dt>
                      <dd>{device.gate_in_state || "—"} / {device.gate_out_state || "—"}</dd>
                    </>
                  )}
                </dl>
              </div>
            ))}
          </div>
          <dl className="detail-list">
            <dt>Model AI</dt>
            <dd><StatusBadge status={gateway?.ai_status || "NOT_INITIALIZED"} /></dd>
            <dt>Lượt nhận diện hiện tại</dt>
            <dd className="mono">{gateway?.active_event_id || "Không có"}</dd>
            <dt>Số lượt đang chờ trong hàng đợi</dt>
            <dd>{gateway?.queue_length ?? "—"}</dd>
          </dl>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header"><h2>Cảm biến IR bốn ô đỗ</h2></div>
        {sensors.length === 0 ? (
          <EmptyState>Chưa có dữ liệu cảm biến.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ô đỗ</th>
                  <th>Cảm biến</th>
                  <th>Trạng thái vật lý</th>
                  <th>Độ mới dữ liệu</th>
                  <th>Nhận lần cuối</th>
                </tr>
              </thead>
              <tbody>
                {sensors.map((sensor) => (
                  <tr key={sensor.slot_id}>
                    <td><strong>{sensor.slot_id}</strong></td>
                    <td className="mono">{sensor.sensor_id}</td>
                    <td>{statusLabel(sensor.physical_status)}</td>
                    <td>
                      <StatusBadge
                        status={sensor.is_fresh && !sensor.is_fault ? "AVAILABLE" : "UNKNOWN_OR_FAULT"}
                        label={sensor.is_fresh && !sensor.is_fault ? `Hợp lệ · ${sensor.age_seconds ?? 0}s` : "Quá hạn / Chưa rõ"}
                      />
                    </td>
                    <td>{formatAdminVnDateTime(sensor.last_seen_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Phản hồi lệnh điều khiển barie</h2>
            <p>Thiết bị xác nhận nhận lệnh (ACK) chưa đồng nghĩa xe đã đi qua cổng.</p>
          </div>
        </div>
        {!gateway?.commands.length ? (
          <EmptyState>Chưa có lệnh điều khiển.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Lượt cổng</th>
                  <th>Lệnh</th>
                  <th>Phản hồi thiết bị</th>
                  <th>Ghi chú từ mạch</th>
                </tr>
              </thead>
              <tbody>
                {gateway.commands.slice(-10).reverse().map((command) => (
                  <tr key={command.command_id}>
                    <td className="mono small">{command.event_id}</td>
                    <td>{command.action === "OPEN" ? "Cho phép mở" : command.action === "DENY" ? "Từ chối" : "Giữ để kiểm tra"}</td>
                    <td><StatusBadge status={command.delivery_status} /></td>
                    <td className="small muted">{command.ack_reason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>}

    {activeTab === "logs" && (
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Nhật ký vận hành</h2>
            <p>Mặc định ẩn bớt gói cập nhật cảm biến IR định kỳ để dễ theo dõi sự kiện xe vào/ra và kiểm tra.</p>
          </div>
          <span className="small muted">{filteredLogs.length} bản ghi</span>
        </div>
        <div className="filter-bar">
          <input
            className="input"
            type="search"
            placeholder="Tìm theo biển số, mã sự kiện hoặc lý do…"
            value={logSearch}
            onChange={(e) => setLogSearch(e.target.value)}
          />
          <select
            className="select"
            aria-label="Lọc loại hoạt động"
            value={logTypeFilter}
            onChange={(e) => setLogTypeFilter(e.target.value)}
          >
            <option value="">Tất cả hoạt động</option>
            <option value="GATE_IN">Cổng vào</option>
            <option value="GATE_OUT">Cổng ra</option>
            <option value="MANUAL_REVIEW">Kiểm tra thủ công</option>
            <option value="BOOKING_CREATED">Tạo đặt chỗ</option>
            <option value="BOOKING_CANCELLED">Hủy đặt chỗ</option>
            <option value="BOOKING_EXPIRED">Hết hạn đặt chỗ</option>
            {showIrSnapshotLogs && <option value="SLOT_UPDATE">Cảm biến ô đỗ</option>}
          </select>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={showIrSnapshotLogs}
              onChange={(e) => {
                setShowIrSnapshotLogs(e.target.checked);
                if (!e.target.checked && logTypeFilter === "SLOT_UPDATE") {
                  setLogTypeFilter("");
                }
              }}
            />
            Hiện log cảm biến IR định kỳ
          </label>
        </div>

        {filteredLogs.length === 0 ? (
          <EmptyState>Chưa có hoạt động phù hợp.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Hoạt động</th>
                  <th>Nội dung & Chi tiết</th>
                  <th>Người thực hiện</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => {
                  const detailText = summarizeAdminLogDetails(log.details);
                  return (
                    <tr key={log.log_id}>
                      <td style={{ whiteSpace: "nowrap" }}>{formatAdminVnDateTime(log.created_at)}</td>
                      <td>
                        <StatusBadge
                          status={log.event_type === "MANUAL_REVIEW" ? "Review_required" : log.event_type === "GATE_IN" || log.event_type === "GATE_OUT" ? "Active" : "AVAILABLE"}
                          label={eventTypeLabel(log.event_type)}
                        />
                      </td>
                      <td className="small">
                        <div><strong>{reasonLabel(log.reason_code)}</strong></div>
                        {detailText && <div className="muted">{detailText}</div>}
                        {log.event_id && <div className="muted mono">{log.event_id}</div>}
                      </td>
                      <td>{log.actor_user_id ? `Tài khoản #${log.actor_user_id}` : "Hệ thống"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    )}

    <ToastStack toasts={toasts} onDismiss={dismissToast} />
  </AppShell>;
};
