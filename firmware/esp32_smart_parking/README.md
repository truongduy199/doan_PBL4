# Firmware ESP32-S3 N16R8 OV5640 — Bãi Đỗ Xe Thông Minh PBL4

> Cấu hình và trình tự tích hợp hiện hành: [Hướng dẫn tích hợp hệ thống](../../docs/setup/system-integration.md). Firmware thật dùng HTTP/MQTT; Serial i/o chỉ bật trong môi trường Wokwi. Các đoạn hướng dẫn DevKit/Serial/ba camera phía dưới là mô tả cũ, không dùng để đấu nối hoặc triển khai bản hai S3.

Firmware chuẩn theo kiến trúc phần cứng đã chốt tại **Mục IV & Mục VIII Báo cáo PBL4**:
- **Chỉ sử dụng 2 bo ESP32-S3 N16R8 gắn camera OV5640** (đã loại bỏ hoàn toàn bo ESP32 DevKit V1, 2 LED xanh/đỏ ngoài và 2 điện trở 220 ohm):
  1. **Bo S3 Biển số kiêm Điều khiển (`BOARD_ROLE = BOARD_ROLE_PLATE_CTRL`)**:
     - Thu ảnh biển số IN/OUT qua camera OV5640 và gửi JPEG lên laptop qua `HTTP POST /api/device/images`.
     - Đọc và lọc nhiễu không chặn (non-blocking) **6 cảm biến IR**: 2 IR cổng (`IN`, `OUT`) và 4 IR ô đỗ (`A1`, `A2`, `B1`, `B2`).
     - Điều khiển **2 Servo Barie**, màn hình **OLED SSD1306 128x64 I2C** (`0x3C`).
     - Giao tiếp sự kiện, snapshot, lệnh mở cổng và ACK qua **MQTT over Wi-Fi**.
  2. **Bo S3 Khuôn mặt độc lập (`BOARD_ROLE = BOARD_ROLE_FACE_CAM`)**:
     - Nhận yêu cầu chụp từ topic `parking/cameras/face/capture` và gửi JPEG khuôn mặt đúng lượt (`event_id`, `gate_id`, `roi`) qua `HTTP POST /api/device/images`.

---

Chiều ảnh được chỉnh tại cảm biến bằng `CAMERA_FLIP_VERTICAL=1`, `CAMERA_FLIP_HORIZONTAL=0`, tương đối với chiều khởi tạo của driver OV5640. Ảnh thực tế cần đảo dọc; bản sửa xoay cả hai trục trước đó làm chữ biển số bị phản chiếu ngang. Cả ảnh AI và stream đều dùng cùng chiều đã chỉnh. Khi đổi cách lắp bo, có thể `#undef`/`#define` hai tùy chọn này trong `config.local.h` rồi nạp lại; không xoay thêm ở dashboard. Dùng một dòng chữ/biển số đã biết để kiểm tra cả chiều đứng và chiều trái/phải.

Khi có PSRAM, ảnh AI dùng UXGA 1600×1200 và JPEG quality 12; hình xem trực tiếp dùng VGA 640×480 và JPEG quality 24 để giảm lưu lượng. Ảnh AI được chụp tuần tự, có frame ID riêng; sau chụp cảm biến trở về chế độ xem. ROI AI dùng tọa độ 1600×1200. Camera/HTTP chạy trong cameraTask riêng; MQTT/lệnh cổng chạy trong networkTask để upload ảnh không trực tiếp chặn xử lý lệnh.

## 1. Bảng Chân Phần Cứng (S3 Biển Số Kiêm Điều Khiển — Mục IV.2)

| Tín hiệu | GPIO trên ESP32-S3 | Ghi chú kỹ thuật |
| :--- | :--- | :--- |
| **IR Cổng IN & OUT** | `GPIO1` (IN), `GPIO2` (OUT) | Mức `LOW` = có xe/vật cản; lọc nhiễu `IR_FILTER_MS = 50 ms`. |
| **4 IR Ô đỗ (`A1`..`B2`)** | `A1: GPIO14`, `A2: GPIO21`, `B1: GPIO41`, `B2: GPIO42` | Khởi động ở trạng thái `Unknown` cho tới khi đủ cửa sổ ổn định. |
| **2 Servo Barie** | `GPIO38` (IN), `GPIO39` (OUT) | PWM 50 Hz, **LEDC Timer 1, Kênh 2 & 3, 14-bit** (tách khỏi Timer 0 của Camera). |
| **OLED SSD1306 128x64** | `SDA: GPIO40`, `SCL: GPIO47` | Giao tiếp I2C, địa chỉ `0x3C`. |
| **Camera OV5640 & PSRAM** | `GPIO4..13`, `15..18`, PSRAM `GPIO35..37` | Giữ nguyên PSRAM cho frame buffer JPEG; không gắn microSD, để trống USB-OTG. |

---

## 2. Hợp Đồng Giao Tiếp HTTP & MQTT (Mục VIII.2)

- **Gửi sự kiện cổng (`S3 -> Backend`)**: `parking/gates/IN/detected`, `parking/gates/OUT/detected` (`event_id`, `gate_id`, `device_id`, `boot_id`, `sequence`, trạng thái IR ổn định và xác nhận `PASSAGE_CONFIRMED` sau 3 giây trống liên tục).
- **Gửi snapshot 4 ô đỗ (`S3 -> Backend`)**: `parking/slots/snapshot` (`device_id`, `boot_id`, `sequence`, `slots: {A1..B2}`, `sensors: [...]`).
- **Nhận yêu cầu chụp ảnh (`Backend -> 2 S3`)**: `parking/cameras/plate/capture`, `parking/cameras/face/capture` → S3 chụp frame mới và gửi `HTTP POST /api/device/images` kèm headers `X-Event-Id`, `X-Camera-Id`, `X-Gate-Id`, `X-ROI`, `X-Frame-Id`.
- **Xem trực tiếp trên dashboard**: START/STOP và lease qua MQTT giữ nguyên; mục tiêu 5 FPS. Mặc định bo biển số gửi JPEG chia gói UDP xác thực HMAC-SHA256 tới cổng HTTP + 1 (mặc định UDP 8001), báo `stream_transport=udp-jpeg`. Backend chỉ ghép frame đủ gói của stream đang hoạt động, bỏ frame thiếu/quá hạn và giữ frame mới nhất trong RAM. Bo mặt vẫn upload MJPEG qua HTTP `/api/device/mjpeg`; trình duyệt vẫn xem MJPEG qua backend cho cả hai camera. Ảnh nhận diện vẫn dùng HTTP `/api/device/images`, không dùng UDP để tạo phiên hay quyết định cổng. STOP phải khớp lượt/stream; lease tối đa 30 giây, backend gia hạn theo hiện diện xe. Khi lỗi gửi, bo thử lại trong lease thay vì dừng vĩnh viễn sau 3 lỗi. Bộ đếm bo là số frame gửi cục bộ, bộ đếm backend mới là số frame nhận hợp lệ. Cần backend hỗ trợ UDP và cho phép UDP 8001 vào laptop; có thể tắt `CAMERA_UDP_PREVIEW` trong config.local.h để quay về uplink MJPEG khi cần tương thích backend cũ.
- **Nhận lệnh mở cổng (`Backend -> S3 điều khiển`)**: `parking/gates/IN/command`, `parking/gates/OUT/command` (kiểm tra khớp `event_id`, chống lặp `command_id`, kiểm tra hạn lệnh và xe còn hiện diện trước khi nâng servo).
- **Phản hồi ACK & Heartbeat (`S3 -> Backend`)**: `parking/devices/{device_id}/ack` (tách riêng `ack_received`, `servo_command_issued` với sự kiện xe qua cổng) và `parking/devices/{device_id}/status`.

---

## 3. Chế Độ Mô Phỏng Trên Wokwi (Mục VIII.3)

Mạch mô phỏng Wokwi: `https://wokwi.com/projects/481261560534933505`
- Đặt `#define ENABLE_OV5640_CAMERA 0` trong `config.example.h` khi chạy trên Wokwi.
- Khi IR cổng phát hiện xe (`Waiting_backend`), gõ phím **`i`** (cho cổng IN) hoặc **`o`** (cho cổng OUT) trong Serial Monitor để giả lập quyết định cấp phép từ Backend. Khi IR cổng trống liên tục đủ **3 giây**, barie tự động đóng và hoàn tất lượt.
