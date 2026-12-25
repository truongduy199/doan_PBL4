import React from "react";
import { PARKING_SLOT_ORDER, ParkingSlotView, SlotId, UserProfile } from "../types";

export function ParkingBrand() {
  return <span className="parking-brand"><span className="parking-brand-mark" aria-hidden="true">P</span><span>Bãi đỗ <strong>PBL4</strong></span></span>;
}

export function AppShell({ user, onLogout, children, navigation }: {
  user: UserProfile; onLogout: () => void; children: React.ReactNode; navigation?: React.ReactNode;
}) {
  return <div className="app-shell">
    <header className="app-header"><div className="app-header-inner"><a href={user.role === "admin" ? "/admin" : "/user"} className="brand-link" aria-label="Trang chủ"><ParkingBrand /></a>
      <div className="account-menu"><span className="role-label">{user.role === "admin" ? "Quản trị" : "Người gửi xe"}</span><span className="account-name">{user.display_name || user.username}</span><button className="button button-quiet" onClick={onLogout}>Đăng xuất</button></div>
    </div>{navigation && <nav className="app-navigation" aria-label="Điều hướng">{navigation}</nav>}</header>
    <main className="app-main">{children}</main>
    <footer className="app-footer"><span>Bãi đỗ PBL4</span><span>Sa bàn 4 ô · Đại học Bách khoa Đà Nẵng</span></footer>
  </div>;
}

export function Notice({ children, tone = "info", onClose }: { children: React.ReactNode; tone?: "info" | "success" | "warning" | "error"; onClose?: () => void }) {
  return <div className={`notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}><span>{children}</span>{onClose && <button className="notice-close" aria-label="Đóng thông báo" onClick={onClose}>×</button>}</div>;
}

export function AlertBanner({
  tone = "warning",
  title,
  detail,
  actionLabel,
  onAction,
}: {
  tone?: "error" | "warning" | "info";
  title: string;
  detail: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className={`alert-banner alert-banner-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <div className="alert-banner-body">
        <span className="alert-banner-title">{title}</span>
        <span className="alert-banner-detail">{detail}</span>
      </div>
      {actionLabel && onAction && (
        <div className="alert-banner-actions">
          <button
            type="button"
            className={`button button-small ${tone === "error" ? "button-danger" : ""}`}
            onClick={onAction}
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export interface LiveToastItem {
  id: string;
  tone: "info" | "success" | "warning" | "error";
  title: string;
  detail?: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: LiveToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (!toasts.length) return null;
  return (
    <div className="toast-stack" aria-live="polite" aria-label="Thông báo thời gian thực">
      {toasts.map((item) => (
        <div key={item.id} className={`toast-item toast-${item.tone}`} role={item.tone === "error" ? "alert" : "status"}>
          <div className="stack" style={{ gap: 2 }}>
            <strong>{item.title}</strong>
            {item.detail && <span className="small muted">{item.detail}</span>}
          </div>
          <button type="button" className="notice-close" aria-label="Đóng thông báo" onClick={() => onDismiss(item.id)}>×</button>
        </div>
      ))}
    </div>
  );
}

const statusLabels: Record<string, string> = {
  NOT_INITIALIZED: "Chưa khởi tạo",
  FACE_MODEL_MISSING: "Thiếu model khuôn mặt",
  FACE_MODEL_UNAVAILABLE: "Không tải được model khuôn mặt",
  PLATE_MODEL_UNAVAILABLE: "Không tải được model biển số",
  LIVENESS_MISSING: "Thiếu model chống giả mạo",
  READY: "AI sẵn sàng",
  AVAILABLE: "Có thể đặt",
  RESERVED: "Đã giữ chỗ",
  ASSIGNED_PENDING: "Chờ xe vào ô",
  OCCUPIED: "Đang có xe",
  UNKNOWN_OR_FAULT: "Chưa rõ trạng thái",
  WRONG_SLOT: "Đỗ sai vị trí",
  Reserved: "Đang giữ chỗ",
  Checkin_pending: "Đang đối soát",
  Checked_in: "Đã vào bãi",
  Completed: "Hoàn tất",
  Expired: "Hết hạn",
  Cancelled: "Đã hủy",
  Entry_pending: "Chờ qua cổng vào",
  Active: "Đang gửi xe",
  Exit_pending: "Chờ qua cổng ra",
  Closed: "Đã rời bãi",
  Not_arrived: "Chưa đến ô",
  Parking_pending: "Chờ đỗ vào ô",
  Parked_confirmed: "Đã đỗ đúng ô",
  Parking_review_required: "Đỗ sai vị trí",
  Parking_timeout: "Quá thời gian đỗ",
  Pending: "Chờ xử lý",
  Approved: "Đã cho phép",
  Denied: "Đã từ chối",
  Review_required: "Cần kiểm tra",
  Scanning: "Đang quét lại",
  Free: "Trống",
  Occupied: "Có xe",
  Unknown: "Chưa có dữ liệu",
  Fault: "Lỗi cảm biến",
  ACK_ACCEPTED: "Thiết bị đã nhận",
  ACK_REJECTED: "Thiết bị từ chối",
  PENDING_ACK: "Chờ thiết bị phản hồi",
  ACK_TIMEOUT: "Quá hạn phản hồi",
  PUBLISH_FAILED: "Chưa gửi được lệnh",
  Passed: "Đạt",
  Failed: "Không đạt",
  Error: "Lỗi kiểm tra",
  Unavailable: "Không khả dụng",
  Not_used: "Không áp dụng",
};

const reasonLabels: Record<string, string> = {
  Parking_review_required: "Phát hiện xe đỗ vào ô không đúng với ô được cấp",
  Parking_timeout: "Xe đã qua cổng vào nhưng quá thời gian quy định chưa vào đúng ô",
  FACE_MISMATCH: "Khuôn mặt không khớp với mẫu lúc vào (dưới ngưỡng từ chối)",
  FACE_REVIEW_REQUIRED: "Độ tương đồng khuôn mặt ở vùng bất định, cần quản trị viên đối chiếu",
  FACE_TEMPLATE_MISSING: "Thiếu mẫu khuôn mặt phiên để đối chiếu",
  MODEL_MISMATCH: "Phiên bản model khuôn mặt không trùng khớp",
  LIVENESS_FAILED: "Không vượt qua kiểm tra người thật (nghi ảnh chụp/màn hình)",
  LIVENESS_UNAVAILABLE: "Chưa có kết quả kiểm tra người thật",
  LIVENESS_INPUT_REJECTED: "Khuôn mặt không nằm trọn trong khung kiểm tra người thật",
  LIVENESS_ERROR: "Lỗi xử lý kiểm tra người thật",
  NO_FACE: "Không phát hiện khuôn mặt trong khung hình",
  MULTIPLE_FACES: "Phát hiện nhiều hơn một khuôn mặt trước camera",
  FACE_QUALITY_FAILED: "Ảnh khuôn mặt chưa đạt chất lượng (mờ, cắt mép hoặc quay nghiêng)",
  FACE_SAMPLES_INCONSISTENT: "Các khung hình khuôn mặt không nhất quán",
  FACE_INFERENCE_ERROR: "Lỗi suy luận nhận diện khuôn mặt",
  AI_MODEL_UNAVAILABLE: "Model AI chưa sẵn sàng",
  NO_PLATE_DETECTED: "Không phát hiện được biển số trong khung hình",
  OCR_EMPTY_TEXT: "Thấy khung biển số nhưng không đọc được ký tự",
  INVALID_PLATE_FORMAT: "Chuỗi đọc được không khớp định dạng biển số Việt Nam",
  MULTIPLE_PLATES_IN_ROI: "Phát hiện nhiều biển số trong cùng khung hình",
  PLATE_VOTING_CONFLICT: "Các khung hình đọc ra biển số mâu thuẫn nhau",
  PLATE_INSUFFICIENT_CONSENSUS: "Chưa đủ số ảnh thống nhất cùng một biển số",
  PLATE_UNREADABLE: "Không thể đọc biển số xe",
  PLATE_INFERENCE_ERROR: "Lỗi suy luận nhận diện biển số",
  INVALID_PLATE_IMAGE: "Ảnh biển số không hợp lệ",
  ERR_PARKING_FULL: "Bãi đỗ hiện đã hết ô trống khả dụng",
  DUPLICATE_LIVE_PLATE_SESSION: "Biển số này đang có lượt gửi xe chưa kết thúc",
  SESSION_NOT_FOUND: "Không tìm thấy lượt gửi xe đang hoạt động cho biển số này",
  SESSION_FACE_TEMPLATE_MISSING: "Phiên gửi xe thiếu mẫu khuôn mặt lúc vào",
  CAPTURE_TIMEOUT: "Quá thời gian chờ camera gửi đủ ảnh",
  GATE_TURN_TIMEOUT: "Quá thời gian xử lý lượt xe tại cổng",
  CONTROLLER_PRESENCE_LOST: "Mất tín hiệu hiện diện từ mạch điều khiển cổng",
  AI_WORKFLOW_ERROR: "Lỗi hệ thống trong quá trình xử lý lượt xe",
  BOOKING_ENTRY_APPROVED: "Duyệt xe đặt trước vào bãi",
  WALKIN_ENTRY_APPROVED: "Duyệt xe vãng lai vào bãi",
  GATE_IN_PASSAGE_CONFIRMED: "Xác nhận xe đã qua cổng vào",
  EXIT_FACE_MATCH_APPROVED: "Đối chiếu khuôn mặt cổng ra đạt, duyệt mở barie",
  GATE_OUT_PASSAGE_CONFIRMED: "Xác nhận xe đã rời bãi qua cổng ra",
  MANUAL_REVIEW_APPROVED: "Quản trị viên phê duyệt thủ công",
  MANUAL_REVIEW_DENIED: "Quản trị viên từ chối thủ công",
  USER_BOOKED_SLOT_60M: "Người dùng đặt giữ ô 60 phút",
  USER_CANCELLED_BOOKING: "Người dùng hủy đặt chỗ",
  ADMIN_CANCELLED_BOOKING: "Quản trị viên hủy đặt chỗ",
  BOOKING_TTL_60M_EXPIRED: "Đặt chỗ hết hạn 60 phút và tự động giải phóng ô",
  IR_SNAPSHOT_APPLIED: "Cập nhật trạng thái cảm biến IR 4 ô đỗ",
  EXPIRED_SESSION_FACE_TEMPLATES_PURGED: "Đã xóa mẫu khuôn mặt phiên hết hạn lưu trữ",
  USER_FACE_TEMPLATE_REPLACED: "Cập nhật mẫu khuôn mặt tài khoản",
  ERR_GATE_TIMEOUT: "Hủy phiên do xe không đi qua cổng trong thời gian quy định",
};

const eventTypeLabels: Record<string, string> = {
  GATE_IN: "Cổng vào",
  GATE_OUT: "Cổng ra",
  BOOKING_CREATED: "Tạo đặt chỗ",
  BOOKING_CANCELLED: "Hủy đặt chỗ",
  BOOKING_EXPIRED: "Hết hạn đặt chỗ",
  MANUAL_REVIEW: "Kiểm tra thủ công",
  SLOT_UPDATE: "Cảm biến ô đỗ",
  FACE_TEMPLATE_UPDATED: "Cập nhật mẫu mặt",
  RETENTION_PURGE: "Dọn mẫu hết hạn",
};

export function statusLabel(status: string | null | undefined): string {
  return status ? statusLabels[status] || status : "Chưa có dữ liệu";
}

export function reasonLabel(code: string | null | undefined): string {
  if (!code) return "Chưa rõ nguyên nhân";
  return reasonLabels[code] || statusLabels[code] || code;
}

export function eventTypeLabel(eventType: string | null | undefined): string {
  if (!eventType) return "Hệ thống";
  return eventTypeLabels[eventType] || eventType;
}

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const tone = ["AVAILABLE", "Completed", "Parked_confirmed", "ACK_ACCEPTED", "Passed", "READY", "Approved"].includes(status)
    ? "green"
    : ["UNKNOWN_OR_FAULT", "WRONG_SLOT", "Fault", "Parking_timeout", "Parking_review_required", "PUBLISH_FAILED", "ACK_REJECTED", "ACK_TIMEOUT", "Denied", "Failed", "Error", "FACE_MODEL_MISSING", "PLATE_MODEL_UNAVAILABLE", "LIVENESS_MISSING"].includes(status)
    ? "red"
    : ["RESERVED", "Reserved", "Checkin_pending", "Pending", "Review_required", "PENDING_ACK", "Scanning"].includes(status)
    ? "amber"
    : ["OCCUPIED", "Active", "Checked_in", "ASSIGNED_PENDING", "Entry_pending", "Exit_pending", "Parking_pending"].includes(status)
    ? "blue"
    : "neutral";
  return <span className={`status-badge status-${tone}`}><span className="status-dot" aria-hidden="true" />{label || statusLabel(status)}</span>;
}

export function SimilarityMeter({
  score,
  approved,
  tReject = 0.45,
  tAccept = 0.65,
}: {
  score: number;
  approved?: boolean;
  tReject?: number;
  tAccept?: number;
}) {
  const clamped = Math.max(0, Math.min(1, score));
  const pct = (clamped * 100).toFixed(1);
  const verdict = approved
    ? "Đạt ngưỡng khớp"
    : clamped < tReject
    ? "Không khớp"
    : "Vùng bất định (cần kiểm tra)";
  return (
    <div className="sim-meter">
      <div className="row spread small">
        <span>Đối chiếu khuôn mặt: <strong>{verdict}</strong></span>
        <span className="mono"><strong>{score.toFixed(3)}</strong> / 1.000</span>
      </div>
      <div className="sim-bar" role="img" aria-label={`Điểm tương đồng ${score.toFixed(3)} trên thang 1.0`}>
        <div className="sim-zone-reject" />
        <div className="sim-zone-review" />
        <div className="sim-zone-accept" />
        <div className="sim-marker" style={{ left: `${pct}%` }} />
      </div>
      <div className="sim-scale mono">
        <span>0.00</span>
        <span>Từ chối &lt; {tReject.toFixed(2)}</span>
        <span>Duyệt ≥ {tAccept.toFixed(2)}</span>
        <span>1.00</span>
      </div>
    </div>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <div className="empty-state">{children}</div>;
}

export function SummaryStat({
  label,
  value,
  detail,
  alert = false,
  onClick,
}: {
  label: string;
  value: React.ReactNode;
  detail?: string;
  alert?: boolean;
  onClick?: () => void;
}) {
  const cls = `summary-stat ${alert ? "is-alert" : ""} ${onClick ? "is-clickable" : ""}`;
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick}>
        <span className="summary-label">{label}</span>
        <strong className="summary-value">{value}</strong>
        {detail && <span className="muted small">{detail}</span>}
      </button>
    );
  }
  return <div className={cls}><span className="summary-label">{label}</span><strong className="summary-value">{value}</strong>{detail && <span className="muted small">{detail}</span>}</div>;
}

export function ConfirmDialog({ title, children, pending, onClose, onConfirm }: {
  title: string; children: React.ReactNode; pending: boolean; onClose: () => void; onConfirm: () => void;
}) {
  const dialogRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = dialogRef.current?.querySelector<HTMLButtonElement>("button");
    first?.focus();
    return () => previous?.focus();
  }, []);
  return <div className="modal-backdrop" onClick={(event) => { if (event.target === event.currentTarget && !pending) onClose(); }}>
    <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" ref={dialogRef} tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !pending) onClose();
        if (event.key === "Tab") {
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
          if (!buttons.length) { event.preventDefault(); event.currentTarget.focus(); return; }
          const first = buttons[0], last = buttons[buttons.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <h2 id="confirm-dialog-title">{title}</h2><p>{children}</p>
      <div className="row" style={{ justifyContent: "flex-end" }}><button className="button" onClick={onClose} disabled={pending}>Giữ đặt chỗ</button><button className="button button-danger" onClick={onConfirm} disabled={pending}>{pending ? "Đang hủy…" : "Xác nhận hủy"}</button></div>
    </div>
  </div>;
}

export function ParkingFloorPlan({
  slots,
  selectedId,
  onSelect,
  disabled = false,
  admin = false,
  clockMs,
  serverOffsetMs = 0,
}: {
  slots: ParkingSlotView[];
  selectedId?: SlotId | null;
  onSelect?: (id: SlotId) => void;
  disabled?: boolean;
  admin?: boolean;
  clockMs?: number;
  serverOffsetMs?: number;
}) {
  const nowServerMs = (clockMs ?? Date.now()) + serverOffsetMs;
  return <div className="floor-plan">
    <div className="parking-layout">
      <div className="parking-bays" role="group" aria-label="Các ô bên trái theo thứ tự từ cổng vào">{PARKING_SLOT_ORDER.map((id) => {
        const slot = slots.find((item) => item.slot_id === id);
        const state = slot?.display_status || "UNKNOWN_OR_FAULT";
        const canSelect = !!slot?.is_bookable && !disabled && !!onSelect;
        const selected = selectedId === id;
        const mine = slot?.is_my_booking || slot?.is_my_session;

        // Detect admin-visible parking anomalies directly on the floor plan
        const isUnassignedOccupied = Boolean(
          admin &&
          slot &&
          slot.physical_status === "Occupied" &&
          slot.sensor_fresh &&
          !slot.reserved_session_id
        );
        const hasSessionAnomaly = Boolean(
          admin &&
          slot &&
          slot.reserved_session_id &&
          (slot.parking_status === "Parking_review_required" || slot.parking_status === "Parking_timeout")
        );

        const bayStateClass = isUnassignedOccupied
          ? "bay-anomaly"
          : hasSessionAnomaly
          ? "bay-warning"
          : `bay-${state.toLowerCase()}`;

        const badgeStatus = isUnassignedOccupied
          ? "WRONG_SLOT"
          : hasSessionAnomaly
          ? (slot?.parking_status || "Parking_review_required")
          : state;

        const badgeLabel = isUnassignedOccupied
          ? "Đỗ sai ô / Không có phiên"
          : hasSessionAnomaly
          ? (slot?.parking_status === "Parking_timeout" ? "Quá giờ chưa vào ô" : "Xe đỗ sai vị trí")
          : undefined;

        let remainingMins: number | null = null;
        if (admin && slot?.expires_at && state === "RESERVED") {
          const expMs = Date.parse(slot.expires_at);
          if (!Number.isNaN(expMs)) {
            remainingMins = Math.max(0, Math.ceil((expMs - nowServerMs) / 60000));
          }
        }

        const captionText = isUnassignedOccupied
          ? (slot?.active_booking_id
              ? `Ô đang giữ chỗ (${slot.plate_display || "đã đặt"}) nhưng cảm biến báo có xe chưa check-in`
              : "Cảm biến phát hiện có xe nhưng ô này không được cấp phiên")
          : hasSessionAnomaly
          ? `${slot?.plate_display || "Xe đã cấp ô này"} chưa đỗ vào đúng ô ${id}`
          : slot && (admin || mine) && slot.plate_display
          ? `${slot.plate_display}${remainingMins !== null ? ` · còn ${remainingMins} phút` : ""}`
          : state === "AVAILABLE"
          ? (admin ? "Ô trống · Sẵn sàng nhận xe" : canSelect ? "Chọn để giữ chỗ 60 phút" : "Ô trống")
          : state === "UNKNOWN_OR_FAULT"
          ? "Chờ dữ liệu cảm biến"
          : statusLabel(state);

        return <button key={id} type="button" className={`parking-bay ${bayStateClass} ${selected ? "is-selected" : ""}`}
          disabled={!canSelect} aria-pressed={selected} aria-label={`Ô ${id} · ${badgeLabel || statusLabel(state)}`}
          onClick={() => canSelect && onSelect?.(id)}>
          <span className="bay-top">
            <strong className="bay-number">{id}</strong>
            {mine ? <span className="bay-selected">Của bạn</span> : selected ? <span className="bay-selected">Đang chọn</span> : null}
          </span>
          <StatusBadge status={badgeStatus} label={badgeLabel} />
          <span className={isUnassignedOccupied || hasSessionAnomaly ? "bay-alert-note" : "bay-caption"}>{captionText}</span>
        </button>;
      })}</div>
      <div className="parking-aisle">
        <span>Lối ra</span>
        <span className="parking-aisle-direction"><span aria-hidden="true">↑</span> Hướng xe chạy</span>
        <span>Cổng vào</span>
      </div>
    </div>
    <div className="floor-plan-legend">
      <StatusBadge status="AVAILABLE" />
      <StatusBadge status="RESERVED" />
      <StatusBadge status="OCCUPIED" />
      {admin && <StatusBadge status="ASSIGNED_PENDING" />}
      {admin && <StatusBadge status="WRONG_SLOT" label="Cảnh báo vị trí" />}
      <StatusBadge status="UNKNOWN_OR_FAULT" label="Chưa rõ" />
    </div>
  </div>;
}
