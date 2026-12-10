# 01. Công nghệ và kỹ thuật sử dụng

## 1. Công nghệ

| Thành phần | Công nghệ | Dùng để làm gì |
|---|---|---|
| Runtime, framework | Node.js 22 LTS, Express 4 | Viết service và Gateway |
| Cơ sở dữ liệu | MongoDB 7, driver `mongodb` 6 (không dùng Mongoose) | Mỗi service một container MongoDB riêng; cần `findOneAndUpdate` có điều kiện và chỉ mục duy nhất |
| Hàng đợi | RabbitMQ 3.13, `amqplib` | Sự kiện bác sĩ nghỉ đột xuất; publisher confirm, ack thủ công |
| Xác thực | `jsonwebtoken` (RS256), `bcryptjs` | Cấp và kiểm tra JWT; băm mật khẩu (cost 10) |
| Gateway | `http-proxy-middleware`, `helmet`, `cors`, `express-rate-limit` | Proxy, header bảo mật, CORS, giới hạn tần suất |
| Gọi liên service | `fetch` + `AbortController`, `opossum` | Timeout từng lần gọi, retry, circuit breaker |
| Log | `pino` (JSON) | Log có `correlationId`, che dữ liệu nhạy cảm |
| Tài liệu API | OpenAPI 3.0.3, `swagger-ui-express` | `openapi.yaml` mỗi service, Swagger UI tại `/docs` |
| Đóng gói | Docker, Docker Compose v2, image `node:22-alpine` | Chạy cả hệ thống bằng một lệnh |
| Kiểm thử API | Postman, Newman | Collection chạy tự động |
| Đo tải | `autocannon` | Đo nền và tải trong thử nghiệm lỗi |
| Kiểm tra OpenAPI | Redocly CLI (`redocly lint`) | Kiểm tra tệp OpenAPI không lỗi |
| Giao diện | React 18 + Vite, `react-router-dom` | Trình diễn các luồng chính, gọi qua Gateway; bản build là tĩnh, nginx phát |

Gói `npm` theo từng phần (tất cả nằm dưới `server/`, client cài riêng):

- **server/shared/**: `express`, `mongodb`, `amqplib`, `opossum`, `pino`, `swagger-ui-express`, `yaml` (đọc `openapi.yaml`)
- **server/gateway/**: `express`, `http-proxy-middleware`, `jsonwebtoken`, `helmet`, `cors`, `express-rate-limit`
- **server/services/identity-service/**: thêm `jsonwebtoken`, `bcryptjs`
- **server/ (workspaces, devDependencies)**: `newman`, `autocannon`, `@redocly/cli`
- **client/**: `react`, `react-dom`, `react-router-dom`, `vite` — cài độc lập, không nằm trong workspaces của server

## 2. Kỹ thuật và pattern cần hiện thực

### 2.1. Kiến trúc

| Kỹ thuật | Áp dụng ở đâu |
|---|---|
| Database per service | Mỗi service một MongoDB; không truy vấn chéo, không khóa ngoại. `patientId`, `doctorId` chỉ là tham chiếu logic |
| API Gateway | Một cổng 8000; định tuyến theo bảng `routes.config.js`; `/internal/*` không được định tuyến (trả 404) |
| Đồng bộ + bất đồng bộ | REST khi cần câu trả lời ngay; RabbitMQ khi bên phát không cần chờ (lịch nghỉ) |
| Saga dạng orchestration | Appointment điều phối đặt/hủy lịch; Identity điều phối đăng ký |
| Sao chép dữ liệu có chủ đích | Lịch hẹn lưu sẵn `startAt`, `doctorId` để tự kiểm tra BR04 và quyền bác sĩ |
| Shared library không chứa nghiệp vụ | `shared/` chỉ có hạ tầng: khung Express, HTTP client, bus, db, lỗi, log |

### 2.2. Độ tin cậy (trọng tâm đề tài)

| Kỹ thuật | Mô tả ngắn |
|---|---|
| Timeout từng lần gọi | `fetch` + `AbortController`; 1 s hoặc 2 s tùy lời gọi; Gateway 10 s |
| Retry có backoff + jitter | `200 ms × 2^n` cộng ngẫu nhiên tới 50 ms; chỉ retry lỗi hạ tầng, không retry 4xx |
| Ngân sách thời gian | Tổng thời gian chờ các lời gọi bên trong phải nhỏ hơn timeout của tầng ngoài (xấu nhất khi đặt lịch ≈ 6,4 s < 10 s) |
| Circuit breaker theo nhóm thao tác | Một breaker cho mỗi nhóm (`scheduling:hold`, `scheduling:release`, `scheduling:lookup`...), không dùng một breaker chung cho cả service |
| Fail fast | Breaker mở thì trả 503 ngay, không chờ timeout |
| Phân biệt lỗi nghiệp vụ và hạ tầng | 4xx (409, 422...) không retry và không tính vào breaker; 5xx, timeout, mất kết nối mới retry |
| Cờ `sent` trong `DependencyError` | Cho biết yêu cầu có thể đã tới đích chưa; quyết định FAILED hay PENDING |
| Trạng thái trung gian + đối soát | PENDING, CANCELLING, PENDING_PROFILE; worker/vòng lặp kiểm tra lại cho tới khi hội tụ |
| Hạn chót giữ giờ (hold deadline) | Gửi kèm `deadline`; Scheduling từ chối yêu cầu đến muộn bằng 409 `HOLD_EXPIRED`, loại bỏ khung giờ "mồ côi" |
| Bù trừ (compensation) | Hủy lịch trả giờ; đăng ký thất bại xóa tài khoản vừa tạo |
| Health check | `GET /health` kiểm tra kết nối DB; Docker `HEALTHCHECK` và `depends_on: service_healthy` |

### 2.3. Tính nhất quán và idempotency

| Kỹ thuật | Áp dụng |
|---|---|
| Cập nhật nguyên tử có điều kiện | `findOneAndUpdate({_id, status: 'AVAILABLE'}, ...)` để giữ giờ; chống đặt trùng (BR03) |
| Chỉ mục duy nhất thực thi quy tắc | `slots(doctorId, startAt)`, `records(appointmentId)`, `appointments(idempotencyKey)`, `accounts(email)`, `patients(phone)`... Lỗi trùng khóa `11000` map sang 409 |
| Idempotency-Key | Đặt lịch (bắt buộc), Identity gọi Patient (`accountId`); gửi lại nhận kết quả cũ kèm `idempotent-replay: true` |
| Máy trạng thái một hàm duy nhất | `transition(id, from, to, actor)`; điều kiện trạng thái nguồn nằm ngay trong câu lệnh update |
| Thao tác idempotent | Giữ/trả giờ theo `appointmentId`, tạo hồ sơ bệnh nhân theo `accountId`, xử lý sự kiện theo `eventId` |
| Transactional outbox (mức document) | Sự kiện lịch nghỉ nằm trong document `leaves` (`published: false`), vòng phát mỗi giây gửi lên hàng đợi rồi mới đặt `published: true` |
| Consumer idempotent | Bảng `processed_events(eventId)`; thông báo có khóa duy nhất `eventId:appointmentId` |
| Retry + DLQ ở tầng ứng dụng | Đếm `attempts` trong thông điệp; 3 lần cách nhau 5 s rồi chuyển vào `appointment.doctor-leave.dlq` |

### 2.4. Bảo mật

| Kỹ thuật | Áp dụng |
|---|---|
| JWT RS256 + JWKS | Identity ký bằng khóa riêng, Gateway nạp khóa công khai từ `/.well-known/jwks.json` khi khởi động, kiểm tra chữ ký, issuer, thời hạn |
| Phân quyền hai tầng | Gateway kiểm vai trò theo đường dẫn; service kiểm quyền sở hữu dữ liệu (chủ lịch, bác sĩ phụ trách, chủ hồ sơ) |
| Chống giả mạo header | Gateway xóa `X-User-*` do client gửi rồi gắn lại từ token |
| Refresh token xoay vòng | Token ngẫu nhiên 256 bit, chỉ lưu SHA-256, thu hồi ngay khi dùng |
| Băm mật khẩu | bcrypt cost 10 |
| Rate limit | 100 yêu cầu/phút/IP; đăng nhập 10 lần/phút/IP |
| Header bảo mật, CORS | `helmet`; CORS chỉ cho nguồn của giao diện web |
| Che dữ liệu nhạy cảm trong log | Che mật khẩu, token, chẩn đoán, triệu chứng, đơn thuốc |
| Nhật ký truy cập hồ sơ | `access_logs`: ai, vai trò gì, làm gì, khi nào, `correlationId` |

### 2.5. Quan sát và kiểm thử lỗi

| Kỹ thuật | Áp dụng |
|---|---|
| Correlation ID | Gateway sinh `X-Correlation-Id`, truyền qua mọi lời gọi nội bộ, ghi vào mọi dòng log và phản hồi lỗi |
| Log JSON | `pino`, mỗi yêu cầu một dòng kèm thời gian xử lý |
| Fault injection | `POST /__fault` (chỉ khi `FAULT_INJECTION=true`): làm chậm, trả lỗi theo biểu thức đường dẫn, hoặc dừng tiến trình |
| Công tắc đối chứng | `RESILIENCE=off` tắt timeout/retry/breaker/đối soát; `HOLD_MODE=naive` là kiểu đọc rồi ghi. Chỉ dùng để đo số liệu "trước" |

## 3. Tùy chọn (không bắt buộc)

- **CI (+0,25 điểm cộng, chưa làm):** GitHub Actions chạy `docker compose up -d`, `npm run seed`, `newman run`, `redocly lint`.
- **Log tập trung:** thu log JSON của các container vào một nơi (ví dụ Loki/ELK); nếu làm thì cập nhật mục hạn chế trong báo cáo.
- **Unit test** cho `transition()` và saga (báo cáo ghi đây là hạn chế hiện tại).
