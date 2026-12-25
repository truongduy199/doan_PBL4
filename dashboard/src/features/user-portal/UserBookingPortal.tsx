import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiClient, ApiError } from "../../services/api.client";
import { ParkingService } from "../../services/parking.service";
import {
  BookingDTO,
  ParkingSlotView,
  SessionDTO,
  SlotId,
  UserProfile,
} from "../../shared/types";
import {
  AlertBanner,
  AppShell,
  ConfirmDialog,
  EmptyState,
  Notice,
  ParkingFloorPlan,
  StatusBadge,
  statusLabel,
} from "../../shared/components/ui";
import { FirstPersonDriverModal } from "./FirstPersonDriverModal";

interface UserBookingPortalProps {
  user: UserProfile;
  onLogout: () => void;
}

function formatCountdownMMSS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatUserVnDateTime(isoStr: string | null | undefined): string {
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

function formatUserDurationMinutes(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  nowMs?: number
): string {
  if (!startIso) return "—";
  const startMs = Date.parse(startIso);
  const targetEndMs = endIso ? Date.parse(endIso) : nowMs;
  if (Number.isNaN(startMs) || targetEndMs === undefined || Number.isNaN(targetEndMs)) {
    return "—";
  }
  const diffMs = targetEndMs - startMs;
  if (diffMs < 0) return "—";
  const mins = Math.max(1, Math.round(diffMs / 60000));
  if (mins < 60) return `${mins} phút`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h} giờ ${m} phút`;
}

export const UserBookingPortal: React.FC<UserBookingPortalProps> = ({
  user,
  onLogout,
}) => {
  const [slots, setSlots] = useState<ParkingSlotView[]>([]);
  const [availableCount, setAvailableCount] = useState<number>(0);
  const [selectedSlotId, setSelectedSlotId] = useState<SlotId | null>(null);
  const [currentBooking, setCurrentBooking] = useState<BookingDTO | null>(null);
  const [historyBookings, setHistoryBookings] = useState<BookingDTO[]>([]);
  const [historySessions, setHistorySessions] = useState<SessionDTO[]>([]);
  const [historyStatusFilter, setHistoryStatusFilter] = useState<string>("");
  const [activeHistoryTab, setActiveHistoryTab] = useState<"bookings" | "sessions">("bookings");

  const activeVehicles = useMemo(() => {
    const active = user.vehicles.filter((v) => v.status === "Active");
    return active.length > 0 ? active : user.vehicles;
  }, [user.vehicles]);

  const [selectedVehicleId, setSelectedVehicleId] = useState<number | null>(
    activeVehicles[0]?.vehicle_id ?? null
  );

  useEffect(() => {
    if (
      selectedVehicleId === null ||
      !activeVehicles.some((v) => v.vehicle_id === selectedVehicleId)
    ) {
      setSelectedVehicleId(activeVehicles[0]?.vehicle_id ?? null);
    }
  }, [activeVehicles, selectedVehicleId]);

  const primaryVehicle = useMemo(
    () =>
      activeVehicles.find((v) => v.vehicle_id === selectedVehicleId) ||
      activeVehicles[0] ||
      null,
    [activeVehicles, selectedVehicleId]
  );

  // Server time offset: serverTimeMs - Date.now()
  const serverOffsetMsRef = useRef<number>(0);
  const bookingAttemptKeyRef = useRef<{ slotId: SlotId; vehicleId: number; key: string } | null>(null);
  const expiryRefreshRef = useRef<string | null>(null);

  const [lastUpdatedVn, setLastUpdatedVn] = useState<string>("—");
  const [countdownSeconds, setCountdownSeconds] = useState<number>(0);
  const [parkedElapsedSeconds, setParkedElapsedSeconds] = useState<number>(0);

  // Loading, Error, Confirmation Modal & Driver Simulation states
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isBookingSubmitting, setIsBookingSubmitting] = useState<boolean>(false);
  const [isCancelSubmitting, setIsCancelSubmitting] = useState<boolean>(false);
  const [isCancelConfirmOpen, setIsCancelConfirmOpen] = useState<boolean>(false);
  const [isDriverModalOpen, setIsDriverModalOpen] = useState<boolean>(false);

  const [apiErrorBanner, setApiErrorBanner] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const [realtimeConnected, setRealtimeConnected] = useState<boolean>(false);

  const syncServerTimeOffset = (serverTimeIso?: string) => {
    if (!serverTimeIso) return;
    const parsed = Date.parse(serverTimeIso);
    if (!Number.isNaN(parsed)) {
      serverOffsetMsRef.current = parsed - Date.now();
      setLastUpdatedVn(formatUserVnDateTime(serverTimeIso));
    }
  };

  const refreshAllData = useCallback(
    async (manual = false) => {
      if (manual) setIsRefreshing(true);
      try {
        const [slotsRes, currentRes, historyRes] = await Promise.all([
          ParkingService.getSlots(),
          ParkingService.getCurrentBooking(),
          ParkingService.getMyHistory({
            bookingStatus: historyStatusFilter || undefined,
            limit: 50,
          }),
        ]);

        syncServerTimeOffset(slotsRes.server_time || currentRes.server_time);
        setSlots(slotsRes.slots);
        setAvailableCount(slotsRes.available_count);
        setCurrentBooking(currentRes.booking);
        setHistoryBookings(historyRes.bookings);
        setHistorySessions(historyRes.sessions);
        setApiErrorBanner(null);

        setSelectedSlotId((prev) => {
          if (
            prev &&
            slotsRes.slots.some((s) => s.slot_id === prev && s.is_bookable)
          ) {
            return prev;
          }
          const firstBookable = slotsRes.slots.find((s) => s.is_bookable);
          return firstBookable ? firstBookable.slot_id : null;
        });
      } catch (err) {
        if (err instanceof ApiError) {
          setApiErrorBanner(err.message);
        } else {
          setApiErrorBanner("Không thể kết nối máy chủ để cập nhật chỗ đỗ.");
        }
      } finally {
        setIsInitialLoading(false);
        if (manual) setIsRefreshing(false);
      }
    },
    [historyStatusFilter]
  );

  useEffect(() => {
    refreshAllData();
    const poll = window.setInterval(() => refreshAllData(), 10000);
    return () => window.clearInterval(poll);
  }, [refreshAllData]);

  // Realtime WebSocket / SSE listener
  useEffect(() => {
    const unsub = ApiClient.subscribeRealtime(
      () => {
        refreshAllData();
      },
      (connected) => setRealtimeConnected(connected)
    );
    return () => unsub();
  }, [refreshAllData]);

  // Detect live walk-in session when user entered without a pre-booking
  const activeWalkInSession = useMemo(() => {
    if (currentBooking) return null;
    return (
      historySessions.find(
        (s) =>
          s.status === "Entry_pending" ||
          s.status === "Active" ||
          s.status === "Exit_pending"
      ) || null
    );
  }, [currentBooking, historySessions]);

  // Cross-reference linked session for pre-booked active session
  const linkedBookingSession = useMemo(() => {
    if (!currentBooking?.session_id) return null;
    return historySessions.find((s) => s.session_id === currentBooking.session_id) || null;
  }, [currentBooking, historySessions]);

  // Unified live session attributes (pre-booked or walk-in)
  const liveSlotId: SlotId | null =
    currentBooking?.slot_id || activeWalkInSession?.assigned_slot_id || null;
  const liveParkingStatus =
    currentBooking?.parking_status ||
    linkedBookingSession?.parking_status ||
    activeWalkInSession?.parking_status ||
    null;
  const liveSessionStatus =
    currentBooking?.session_status ||
    linkedBookingSession?.status ||
    activeWalkInSession?.status ||
    null;
  const liveEntryTime =
    currentBooking?.entry_time ||
    linkedBookingSession?.entry_time ||
    activeWalkInSession?.entry_time ||
    null;
  const livePlateDisplay =
    currentBooking?.plate_display ||
    currentBooking?.plate_number ||
    activeWalkInSession?.plate_display ||
    activeWalkInSession?.plate_number ||
    primaryVehicle?.plate_display ||
    "";
  const liveDriverReferenceId =
    currentBooking?.booking_id || activeWalkInSession?.session_id || "";

  const isInLot =
    currentBooking?.status === "Checked_in" ||
    activeWalkInSession?.status === "Active" ||
    activeWalkInSession?.status === "Exit_pending";

  const hasWrongSlotAlert = liveParkingStatus === "Parking_review_required";
  const hasParkingTimeoutAlert = liveParkingStatus === "Parking_timeout";

  // Accurate 1-second server-synchronized countdown timer for Reserved booking
  useEffect(() => {
    if (!currentBooking || currentBooking.status !== "Reserved") {
      setCountdownSeconds(0);
      return;
    }

    const expiresMs = Date.parse(currentBooking.expires_at);
    if (Number.isNaN(expiresMs)) {
      setCountdownSeconds(currentBooking.remaining_seconds || 0);
      return;
    }

    const computeRemaining = () => {
      const nowServerMs = Date.now() + serverOffsetMsRef.current;
      const diffSec = Math.max(0, Math.floor((expiresMs - nowServerMs) / 1000));
      setCountdownSeconds(diffSec);
      if (diffSec === 0 && expiryRefreshRef.current !== currentBooking.booking_id) {
        expiryRefreshRef.current = currentBooking.booking_id;
        refreshAllData();
      }
    };

    computeRemaining();
    const timer = window.setInterval(computeRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [currentBooking, refreshAllData]);

  // Live elapsed timer once the car has entered the parking lot (pre-booked or walk-in)
  useEffect(() => {
    if (!isInLot || !liveEntryTime) {
      setParkedElapsedSeconds(0);
      return;
    }

    const entryMs = Date.parse(liveEntryTime);
    if (Number.isNaN(entryMs)) {
      setParkedElapsedSeconds(0);
      return;
    }

    const updateElapsed = () => {
      const nowServerMs = Date.now() + serverOffsetMsRef.current;
      setParkedElapsedSeconds(Math.max(0, Math.floor((nowServerMs - entryMs) / 1000)));
    };
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [isInLot, liveEntryTime]);

  const handleBookSlot = async () => {
    if (isBookingSubmitting || !selectedSlotId) return;
    if (!primaryVehicle) {
      setFeedbackBanner({
        type: "error",
        text: "Tài khoản chưa có phương tiện định danh hoạt động để đặt chỗ.",
      });
      return;
    }

    setIsBookingSubmitting(true);
    setFeedbackBanner(null);

    if (
      !bookingAttemptKeyRef.current ||
      bookingAttemptKeyRef.current.slotId !== selectedSlotId ||
      bookingAttemptKeyRef.current.vehicleId !== primaryVehicle.vehicle_id
    ) {
      bookingAttemptKeyRef.current = {
        slotId: selectedSlotId,
        vehicleId: primaryVehicle.vehicle_id,
        key: `book-${user.user_id}-${primaryVehicle.vehicle_id}-${selectedSlotId}-${Date.now()}`,
      };
    }
    const idempotencyKey = bookingAttemptKeyRef.current.key;

    try {
      const created = await ParkingService.createBooking(
        primaryVehicle.vehicle_id,
        selectedSlotId,
        idempotencyKey
      );
      bookingAttemptKeyRef.current = null;
      syncServerTimeOffset(created.server_time);
      setCurrentBooking(created);
      setFeedbackBanner({
        type: "success",
        text: `Đã giữ ô ${created.slot_id}. Bạn có thể xem đường đi hoặc hủy trước khi làm thủ tục vào bãi.`,
      });
      await refreshAllData();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status >= 400 && err.status < 500) {
          bookingAttemptKeyRef.current = null;
        }
        setFeedbackBanner({
          type: err.status === 409 ? "warning" : "error",
          text: err.message,
        });
      } else {
        setFeedbackBanner({
          type: "error",
          text: "Chưa xác nhận được đặt chỗ do mất kết nối. Kiểm tra lượt đặt hiện tại trước khi thử lại.",
        });
      }
      await refreshAllData();
    } finally {
      setIsBookingSubmitting(false);
    }
  };

  const handleConfirmCancelBooking = async () => {
    if (!currentBooking || isCancelSubmitting) return;
    setIsCancelSubmitting(true);
    setFeedbackBanner(null);
    try {
      const cancelled = await ParkingService.cancelBooking(currentBooking.booking_id);
      setIsCancelConfirmOpen(false);
      syncServerTimeOffset(cancelled.server_time);
      setFeedbackBanner({
        type: "warning",
        text: `Đã hủy đặt chỗ ô ${cancelled.slot_id}.`,
      });
      await refreshAllData();
    } catch (err) {
      setIsCancelConfirmOpen(false);
      if (err instanceof ApiError) {
        setFeedbackBanner({
          type: "error",
          text: err.message,
        });
      } else {
        setFeedbackBanner({
          type: "error",
          text: "Lỗi kết nối mạng khi hủy đặt chỗ.",
        });
      }
      await refreshAllData();
    } finally {
      setIsCancelSubmitting(false);
    }
  };

  // 4-step progress tracker
  const bookingStepIndex = useMemo(() => {
    if (currentBooking) {
      if (currentBooking.status === "Reserved") return 0;
      if (currentBooking.status === "Checkin_pending") return 1;
      if (currentBooking.status === "Checked_in") {
        if (liveSessionStatus === "Exit_pending") return 3;
        if (liveParkingStatus === "Parked_confirmed") return 2;
        return 1;
      }
      return 3;
    }
    if (activeWalkInSession) {
      if (activeWalkInSession.status === "Entry_pending") return 1;
      if (activeWalkInSession.status === "Exit_pending") return 3;
      if (activeWalkInSession.parking_status === "Parked_confirmed") return 2;
      return 1;
    }
    return -1;
  }, [currentBooking, activeWalkInSession, liveSessionStatus, liveParkingStatus]);

  const hasActiveEngagement = Boolean(currentBooking || activeWalkInSession);
  const selectedForMap = liveSlotId || selectedSlotId;
  const bookingUnavailable =
    isBookingSubmitting ||
    isInitialLoading ||
    !!apiErrorBanner ||
    !selectedSlotId ||
    !primaryVehicle ||
    hasActiveEngagement;

  const elapsedHours = Math.floor(parkedElapsedSeconds / 3600);
  const elapsedMinutes = Math.floor((parkedElapsedSeconds % 3600) / 60);
  const elapsedLabel = `${elapsedHours} giờ ${elapsedMinutes} phút`;

  const parkingStatusNoticeTone =
    liveParkingStatus === "Parking_review_required"
      ? "error"
      : liveParkingStatus === "Parking_timeout"
      ? "warning"
      : liveParkingStatus === "Parked_confirmed"
      ? "success"
      : "info";

  return (
    <AppShell user={user} onLogout={onLogout}>
      <div className="page-heading">
        <div>
          <span className="eyebrow">Người gửi xe</span>
          <h1>Chỗ đỗ của bạn</h1>
          <div className="profile-strip">
            {primaryVehicle ? (
              <span className="live-pill">
                Phương tiện: <strong className="mono">{primaryVehicle.plate_display}</strong>
              </span>
            ) : (
              <span className="small muted">Tài khoản chưa có phương tiện được liên kết.</span>
            )}
            <StatusBadge
              status={user.face_template.has_active_template ? "READY" : "NOT_INITIALIZED"}
              label={
                user.face_template.has_active_template
                  ? "Khuôn mặt: Đã đăng ký"
                  : "Khuôn mặt: Chưa đăng ký"
              }
            />
          </div>
        </div>
        <div className="row">
          <span className="live-pill" title="Trạng thái cập nhật thời gian thực">
            <span className={`live-dot ${realtimeConnected ? "is-online" : ""}`} />
            {realtimeConnected ? "Đang đồng bộ" : "Cập nhật định kỳ"} · {lastUpdatedVn}
          </span>
          <button
            className="button"
            disabled={isRefreshing}
            onClick={() => refreshAllData(true)}
          >
            {isRefreshing ? "Đang tải…" : "Làm mới"}
          </button>
        </div>
      </div>

      {hasWrongSlotAlert && liveSlotId && (
        <AlertBanner
          tone="error"
          title={`Cảnh báo: Xe của bạn đang đỗ sai vị trí (được cấp ô ${liveSlotId})`}
          detail={`Hệ thống ghi nhận có xe vào sai ô so với ô ${liveSlotId} đã cấp. Vui lòng di chuyển xe về đúng ô ${liveSlotId} hoặc liên hệ quản trị viên tại cổng.`}
          actionLabel={`Xem đường đến ô ${liveSlotId}`}
          onAction={() => setIsDriverModalOpen(true)}
        />
      )}

      {hasParkingTimeoutAlert && liveSlotId && (
        <AlertBanner
          tone="warning"
          title={`Quá thời gian vào ô ${liveSlotId}`}
          detail={`Xe đã qua cổng nhưng hệ thống chưa ghi nhận xe đỗ vào ô ${liveSlotId}. Vui lòng kiểm tra lại vị trí đỗ hoặc liên hệ quản trị viên.`}
          actionLabel={`Xem đường đến ô ${liveSlotId}`}
          onAction={() => setIsDriverModalOpen(true)}
        />
      )}

      {apiErrorBanner && (
        <Notice tone="error">
          {apiErrorBanner} Dữ liệu hiển thị có thể chưa cập nhật; tạm ngừng đặt chỗ.
        </Notice>
      )}
      {feedbackBanner && (
        <Notice tone={feedbackBanner.type} onClose={() => setFeedbackBanner(null)}>
          {feedbackBanner.text}
        </Notice>
      )}
      {isInitialLoading && <Notice>Đang tải trạng thái chỗ đỗ…</Notice>}

      <div className="booking-layout" id="booking">
        <section className="panel" aria-labelledby="floor-plan-title">
          <div className="panel-header">
            <div>
              <h2 id="floor-plan-title">Sơ đồ bãi đỗ</h2>
              <p>
                {hasActiveEngagement && liveSlotId
                  ? `Xe của bạn đang được gán ô ${liveSlotId}.`
                  : "Chọn một ô còn trống để đặt giữ chỗ."}
              </p>
            </div>
            <span className="small muted">
              {isInitialLoading || apiErrorBanner ? "—" : availableCount}/4 ô có thể đặt
            </span>
          </div>
          <ParkingFloorPlan
            slots={slots}
            selectedId={selectedForMap}
            onSelect={setSelectedSlotId}
            disabled={hasActiveEngagement || !!apiErrorBanner || isInitialLoading}
          />
        </section>

        <aside className="panel" aria-labelledby="booking-title">
          <div className="panel-header">
            <h2 id="booking-title">
              {currentBooking
                ? "Lượt gửi xe hiện tại"
                : activeWalkInSession
                ? "Phiên gửi xe vãng lai"
                : "Giữ chỗ"}
            </h2>
            {currentBooking ? (
              <StatusBadge status={currentBooking.status} />
            ) : activeWalkInSession ? (
              <StatusBadge status={activeWalkInSession.status} />
            ) : null}
          </div>

          <div className="panel-body stack">
            {currentBooking ? (
              <>
                <div className="row spread">
                  <div>
                    <span className="eyebrow">Ô đỗ của bạn</span>
                    <strong className="booking-slot-number">{currentBooking.slot_id}</strong>
                  </div>
                  {currentBooking.status === "Reserved" && (
                    <div style={{ textAlign: "right" }}>
                      <span className="small muted">Thời gian giữ chỗ còn lại</span>
                      <div
                        className="booking-timer"
                        style={{
                          color: countdownSeconds <= 300 ? "var(--danger)" : "var(--accent)",
                        }}
                      >
                        {formatCountdownMMSS(countdownSeconds)}
                      </div>
                    </div>
                  )}
                </div>

                <ol className="flow-steps" aria-label="Tiến trình gửi xe">
                  {["Giữ chỗ", "Qua cổng vào", "Đỗ đúng ô", "Rời bãi"].map((step, index) => (
                    <li
                      className={bookingStepIndex >= index ? "is-current" : ""}
                      key={step}
                    >
                      {step}
                    </li>
                  ))}
                </ol>

                {currentBooking.status === "Checked_in" && (
                  <Notice tone={parkingStatusNoticeTone}>
                    {statusLabel(liveParkingStatus)}
                    {liveEntryTime ? ` · Đã gửi ${elapsedLabel}` : ""}
                  </Notice>
                )}

                <dl className="detail-list">
                  <dt>Biển số</dt>
                  <dd className="mono">{livePlateDisplay}</dd>
                  <dt>Đặt lúc</dt>
                  <dd>{formatUserVnDateTime(currentBooking.created_at)}</dd>
                  {currentBooking.status === "Reserved" && (
                    <>
                      <dt>Giữ đến</dt>
                      <dd>{formatUserVnDateTime(currentBooking.expires_at)}</dd>
                    </>
                  )}
                  {liveEntryTime && (
                    <>
                      <dt>Vào bãi lúc</dt>
                      <dd>{formatUserVnDateTime(liveEntryTime)}</dd>
                    </>
                  )}
                  {liveParkingStatus && currentBooking.status === "Checked_in" && (
                    <>
                      <dt>Trạng thái vị trí</dt>
                      <dd>
                        <StatusBadge status={liveParkingStatus} />
                      </dd>
                    </>
                  )}
                </dl>

                <button
                  className="button button-primary button-full"
                  onClick={() => setIsDriverModalOpen(true)}
                >
                  Xem đường đến ô {currentBooking.slot_id}
                </button>
                {currentBooking.can_cancel && (
                  <button
                    className="button button-quiet button-full"
                    onClick={() => setIsCancelConfirmOpen(true)}
                  >
                    Hủy đặt chỗ
                  </button>
                )}
                {!currentBooking.can_cancel && (
                  <p className="small muted">
                    Đặt chỗ không thể hủy khi xe đã bắt đầu làm thủ tục vào bãi.
                  </p>
                )}
              </>
            ) : activeWalkInSession ? (
              <>
                <div className="row spread">
                  <div>
                    <span className="eyebrow">Ô đỗ được cấp</span>
                    <strong className="booking-slot-number">
                      {activeWalkInSession.assigned_slot_id}
                    </strong>
                  </div>
                  <StatusBadge status={activeWalkInSession.parking_status} />
                </div>

                <ol className="flow-steps" aria-label="Tiến trình gửi xe">
                  {["Cổng vào", "Vào ô đỗ", "Đã đỗ", "Rời bãi"].map((step, index) => (
                    <li
                      className={bookingStepIndex >= index ? "is-current" : ""}
                      key={step}
                    >
                      {step}
                    </li>
                  ))}
                </ol>

                <Notice tone={parkingStatusNoticeTone}>
                  {statusLabel(activeWalkInSession.parking_status)}
                  {activeWalkInSession.entry_time ? ` · Đã gửi ${elapsedLabel}` : ""}
                </Notice>

                <dl className="detail-list">
                  <dt>Biển số</dt>
                  <dd className="mono">{livePlateDisplay}</dd>
                  <dt>Hình thức</dt>
                  <dd>Vào bãi trực tiếp</dd>
                  <dt>Vào bãi lúc</dt>
                  <dd>{formatUserVnDateTime(activeWalkInSession.entry_time)}</dd>
                </dl>

                <button
                  className="button button-primary button-full"
                  onClick={() => setIsDriverModalOpen(true)}
                >
                  Xem đường đến ô {activeWalkInSession.assigned_slot_id}
                </button>
              </>
            ) : (
              <>
                {selectedSlotId ? (
                  <div className="row spread">
                    <div>
                      <span className="eyebrow">Ô đang chọn</span>
                      <strong className="booking-slot-number">{selectedSlotId}</strong>
                    </div>
                    <span className="status-badge status-green">Giữ chỗ 60 phút</span>
                  </div>
                ) : (
                  <EmptyState>
                    {isInitialLoading
                      ? "Đang tải chỗ đỗ…"
                      : "Hiện chưa có ô đủ điều kiện đặt chỗ."}
                  </EmptyState>
                )}

                {activeVehicles.length > 1 && (
                  <div className="field">
                    <label htmlFor="user-vehicle-select">Chọn phương tiện</label>
                    <select
                      id="user-vehicle-select"
                      className="select"
                      value={selectedVehicleId ?? ""}
                      onChange={(e) => setSelectedVehicleId(Number(e.target.value))}
                    >
                      {activeVehicles.map((vehicle) => (
                        <option key={vehicle.vehicle_id} value={vehicle.vehicle_id}>
                          {vehicle.plate_display}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <dl className="detail-list">
                  <dt>Phương tiện</dt>
                  <dd className="mono">
                    {primaryVehicle?.plate_display || "Chưa có phương tiện"}
                  </dd>
                  <dt>Thời gian giữ</dt>
                  <dd>60 phút</dd>
                </dl>
                <p className="small muted">
                  Chỗ được giữ trong 60 phút. Hãy đến bãi trước khi đặt chỗ hết hạn.
                </p>
                <button
                  className="button button-primary button-full"
                  disabled={bookingUnavailable}
                  onClick={handleBookSlot}
                >
                  {isBookingSubmitting
                    ? "Đang giữ chỗ…"
                    : selectedSlotId
                    ? `Giữ chỗ ô ${selectedSlotId}`
                    : "Chưa có chỗ đỗ"}
                </button>
              </>
            )}
          </div>
        </aside>
      </div>

      <section className="panel" id="history" aria-labelledby="history-title">
        <div className="panel-header">
          <div>
            <h2 id="history-title">Lịch sử của bạn</h2>
            <p>Các lần đặt chỗ và lượt gửi xe đã ghi nhận.</p>
          </div>
          <div className="row">
            <button
              className={`button button-small ${
                activeHistoryTab === "bookings" ? "button-primary" : ""
              }`}
              onClick={() => setActiveHistoryTab("bookings")}
            >
              Đặt chỗ
            </button>
            <button
              className={`button button-small ${
                activeHistoryTab === "sessions" ? "button-primary" : ""
              }`}
              onClick={() => setActiveHistoryTab("sessions")}
            >
              Lượt gửi xe
            </button>
            {activeHistoryTab === "bookings" && (
              <select
                className="select small"
                aria-label="Lọc trạng thái đặt chỗ"
                style={{ width: "auto", maxWidth: "100%" }}
                value={historyStatusFilter}
                onChange={(event) => setHistoryStatusFilter(event.target.value)}
              >
                <option value="">Tất cả trạng thái</option>
                {[
                  "Reserved",
                  "Checkin_pending",
                  "Checked_in",
                  "Completed",
                  "Expired",
                  "Cancelled",
                ].map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {activeHistoryTab === "bookings" ? (
          historyBookings.length === 0 ? (
            <EmptyState>Chưa có đặt chỗ phù hợp.</EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ô đỗ</th>
                    <th>Biển số</th>
                    <th>Trạng thái</th>
                    <th>Thời gian đặt</th>
                    <th>Hết hạn / Kết thúc</th>
                  </tr>
                </thead>
                <tbody>
                  {historyBookings.map((booking) => (
                    <tr key={booking.booking_id}>
                      <td>
                        <strong>{booking.slot_id}</strong>
                      </td>
                      <td className="mono">
                        {booking.plate_display || booking.plate_number}
                      </td>
                      <td>
                        <StatusBadge status={booking.status} />
                      </td>
                      <td>{formatUserVnDateTime(booking.created_at)}</td>
                      <td>
                        {formatUserVnDateTime(
                          booking.cancelled_at ||
                            booking.completed_at ||
                            booking.expires_at
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : historySessions.length === 0 ? (
          <EmptyState>Chưa có lượt gửi xe được ghi nhận.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ô đỗ</th>
                  <th>Biển số</th>
                  <th>Trạng thái</th>
                  <th>Vị trí</th>
                  <th>Vào / Ra</th>
                  <th>Thời lượng</th>
                </tr>
              </thead>
              <tbody>
                {historySessions.map((session) => (
                  <tr key={session.session_id}>
                    <td>
                      <strong>{session.assigned_slot_id}</strong>
                    </td>
                    <td className="mono">
                      {session.plate_display || session.plate_number}
                    </td>
                    <td>
                      <StatusBadge status={session.status} />
                    </td>
                    <td>
                      <StatusBadge status={session.parking_status} />
                    </td>
                    <td>
                      <div>{formatUserVnDateTime(session.entry_time)}</div>
                      <span className="muted">
                        {formatUserVnDateTime(session.exit_time)}
                      </span>
                    </td>
                    <td>
                      {session.exit_time
                        ? formatUserDurationMinutes(session.entry_time, session.exit_time)
                        : session.entry_time
                        ? `${formatUserDurationMinutes(
                            session.entry_time,
                            null,
                            Date.now() + serverOffsetMsRef.current
                          )} (đang gửi)`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {isCancelConfirmOpen && currentBooking && (
        <ConfirmDialog
          title={`Hủy đặt chỗ ô ${currentBooking.slot_id}?`}
          pending={isCancelSubmitting}
          onClose={() => setIsCancelConfirmOpen(false)}
          onConfirm={handleConfirmCancelBooking}
        >
          Bạn sẽ không còn giữ ô này. Lịch sử đặt chỗ vẫn được lưu trong tài khoản.
        </ConfirmDialog>
      )}

      {liveSlotId && (
        <FirstPersonDriverModal
          isOpen={isDriverModalOpen}
          onClose={() => setIsDriverModalOpen(false)}
          slotId={liveSlotId}
          plateDisplay={livePlateDisplay}
          bookingId={liveDriverReferenceId}
        />
      )}
    </AppShell>
  );
};
