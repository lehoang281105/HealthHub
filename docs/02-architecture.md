# 02. Kiến trúc hệ thống

## 1. Sơ đồ tổng quan

```mermaid
flowchart LR
    Client[Web :3000 / Postman] --> GW[API Gateway :8000]
    GW --> ID[Identity :3001]
    GW --> PT[Patient :3002]
    GW --> SC[Scheduling :3003]
    GW --> AP[Appointment :3004]
    GW --> MR[Medical Record :3005]
    ID -- POST /internal/patients --> PT
    AP -- GET /internal/patients/id --> PT
    AP -- hold / release --> SC
    MR -- GET /internal/appointments/id --> AP
    WK[Appointment Worker] -- lookup hold --> SC
    SC -- sự kiện doctor-leave --> MQ[(RabbitMQ)]
    MQ --> WK
    ID --- IDDB[(identity-db)]
    PT --- PTDB[(patient-db)]
    SC --- SCDB[(scheduling-db)]
    AP --- APDB[(appointment-db)]
    WK --- APDB
    MR --- MRDB[(medical-record-db)]
    GW -. nạp khóa công khai .-> ID
```

Tất cả chạy trong mạng Docker `clinic-net`. Chỉ ba cổng mở ra ngoài: Gateway `8000`, web `3000`, trang quản trị RabbitMQ `15672`.

## 2. Service, dữ liệu, trách nhiệm

| Service | Dữ liệu sở hữu | Trách nhiệm |
|---|---|---|
| Identity (hỗ trợ) | `accounts`, `refresh_tokens` | Đăng ký, đăng nhập, cấp và làm mới JWT (xoay vòng refresh token), đổi mật khẩu, cấp tài khoản nhân viên, khóa/mở tài khoản. Điều phối luồng đăng ký, đối soát tài khoản `PENDING_PROFILE` |
| Patient | `patients` | Thông tin hành chính và trạng thái bệnh nhân (ACTIVE, LOCKED, INACTIVE). Trả lời "bệnh nhân này có được đặt lịch không" |
| Scheduling | `specialties`, `doctors`, `work_schedules`, `leaves`, `slots` | Lịch làm việc, lịch nghỉ, sinh khung giờ, giữ/trả giờ (BR02, BR03), phát sự kiện lịch nghỉ qua outbox |
| Appointment | `appointments`, `notifications`, `processed_events` | Máy trạng thái lịch hẹn, saga đặt/hủy lịch, thông báo. Worker: đối soát PENDING, hoàn tất CANCELLING, đánh dấu NO_SHOW, tiêu thụ sự kiện lịch nghỉ |
| Medical Record | `records`, `addenda`, `access_logs` | Hồ sơ khám, đơn thuốc, chốt hồ sơ, bản đính chính, nhật ký truy cập (BR07, BR08) |
| API Gateway | không có | Định tuyến, xác thực JWT, kiểm vai trò theo đường dẫn, rate limit, correlation-id, timeout |

### Vì sao chia như vậy (dùng khi vấn đáp)

1. **Dữ liệu có chủ sở hữu duy nhất:** mỗi loại dữ liệu chỉ một service ghi. Appointment muốn giữ giờ phải gọi Scheduling, nên BR03 chỉ thực thi ở một nơi.
2. **Vòng đời khác nhau:** khung giờ lặp theo lịch làm việc; lịch hẹn là quy trình nhiều trạng thái; hồ sơ khám bất biến sau khi chốt.
3. **Mức nhạy cảm khác nhau:** hồ sơ khám nhạy cảm nhất nên tách riêng để phân quyền chặt và ghi nhật ký truy cập.
4. **Tải khác nhau:** tra giờ trống đọc nhiều hơn ghi hồ sơ, nên Scheduling cần mở rộng riêng.

Phương án đã loại: gộp Scheduling với Appointment (quá lớn, mất luồng saga tự nhiên); gộp Patient vào Identity (nhân viên có tài khoản nhưng không có hồ sơ bệnh nhân, lễ tân tạo hồ sơ cho người chưa có tài khoản); tách Notification thành service riêng (chưa có email/SMS thật); saga choreography (luồng đặt lịch cần trả kết quả ngay và dễ đối soát hơn khi orchestration).

## 3. Giao tiếp giữa các service

Mọi lời gọi đồng bộ đều đi qua cùng một HTTP client (`shared/http.js`). Địa chỉ service luôn đọc từ biến môi trường.

| Bên gọi → bên nhận | Endpoint | Kiểu | Mục đích |
|---|---|---|---|
| Identity → Patient | `POST /internal/patients` | REST | Tạo hồ sơ khi đăng ký (idempotent theo `accountId`) |
| Appointment → Patient | `GET /internal/patients/{id}` | REST | Xác minh bệnh nhân ACTIVE (BR01) |
| Appointment → Scheduling | `POST /internal/slots/{id}/hold` | REST | Giữ khung giờ (BR02, BR03) |
| Appointment → Scheduling | `POST /internal/slots/{id}/release` | REST | Trả khung giờ khi hủy (bù trừ) |
| Worker → Scheduling | `GET /internal/slots/holds/{apptId}` | REST | Đối soát lịch PENDING |
| Medical Record → Appointment | `GET /internal/appointments/{id}` | REST | Kiểm tra trạng thái và bác sĩ phụ trách (BR07, BR08) |
| Gateway → Identity | `GET /.well-known/jwks.json` | REST | Nạp khóa công khai một lần khi khởi động (thử lại mỗi giây) |
| Scheduling → Appointment | hàng đợi `appointment.doctor-leave` | Sự kiện | Bác sĩ nghỉ đột xuất (BR05) |

Luồng lịch nghỉ dùng hàng đợi có chủ đích: nếu Scheduling gọi REST sang Appointment để tìm lịch bị ảnh hưởng thì hai service phụ thuộc vòng (Appointment đã gọi Scheduling để giữ giờ).

## 4. Quy tắc nghiệp vụ

| Mã | Quy tắc | Service thực thi | Phản hồi khi vi phạm |
|---|---|---|---|
| BR01 | Bệnh nhân phải tồn tại và ACTIVE mới được đặt lịch | Appointment (hỏi Patient) | 404 `PATIENT_NOT_FOUND`, 422 `PATIENT_INACTIVE` |
| BR02 | Chỉ đặt giờ trong tương lai, thuộc lịch làm việc, ngoài thời gian nghỉ | Scheduling | 422 `SLOT_IN_PAST`, 409 `SLOT_UNAVAILABLE` |
| BR03 | Khung giờ không chồng lấn; mỗi khung giờ chỉ một lịch hẹn hiệu lực | Scheduling | 409 `SLOT_UNAVAILABLE`, 409 `SCHEDULE_OVERLAP` |
| BR04 | Bệnh nhân tự hủy lịch đã xác nhận khi còn ≥ 2 giờ; lễ tân hủy thay phải ghi lý do | Appointment | 422 `CANCEL_WINDOW_CLOSED`, 422 `REASON_REQUIRED` |
| BR05 | Lịch nghỉ đột xuất phải có lý do; lịch bị ảnh hưởng phải được đánh dấu và thông báo | Scheduling → Appointment (sự kiện) | 422 `REASON_REQUIRED`, 409 `LEAVE_OVERLAP` |
| BR06 | Chỉ tiếp nhận lịch CONFIRMED; chỉ bắt đầu khám khi CHECKED_IN; chỉ hoàn tất khi IN_PROGRESS | Appointment | 409 `INVALID_STATE_TRANSITION` |
| BR07 | Chỉ tạo hồ sơ khi lịch IN_PROGRESS hoặc COMPLETED; mỗi lịch tối đa một hồ sơ | Medical Record (hỏi Appointment) | 422 `APPOINTMENT_NOT_IN_PROGRESS`, 409 `RECORD_EXISTS` |
| BR08 | Chỉ bác sĩ phụ trách được ghi, chốt, đính chính; hồ sơ đã chốt không sửa đè; chốt phải có chẩn đoán | Medical Record | 403 `NOT_ASSIGNED_DOCTOR`, 409 `RECORD_FINALIZED`, 422 `DIAGNOSIS_REQUIRED` |
| BR09 | Bệnh nhân chỉ xem lịch, hồ sơ, thông báo của mình; lễ tân không xem nội dung chuyên môn | Appointment, Medical Record (sở hữu); Gateway (vai trò) | 403 `FORBIDDEN` / `NOT_OWNER` |
| BR10 | Mọi thay đổi trạng thái lịch và mọi thao tác trên hồ sơ đều ghi người thực hiện, vai trò, thời điểm | Appointment, Medical Record | không trả lỗi; ghi nhật ký |

**Nguyên tắc:** Gateway không thực thi quy tắc nghiệp vụ nào; mỗi quy tắc nằm ở đúng một service sở hữu dữ liệu.

## 5. Vai trò người dùng

| Vai trò | Việc chính |
|---|---|
| PATIENT | Đăng ký, đặt/hủy/xem lịch của mình, xem hồ sơ đã chốt của mình, đọc thông báo |
| RECEPTIONIST | Tìm/tạo bệnh nhân, đặt hộ, hủy thay (có lý do), tiếp nhận, quản lý lịch làm việc; không xem hồ sơ chuyên môn |
| DOCTOR | Xem lịch được phân công, bắt đầu/hoàn tất khám, tạo/sửa/chốt hồ sơ, lập bản đính chính, khai báo lịch nghỉ |
| ADMIN | Quản lý chuyên khoa, bác sĩ, tài khoản; khóa/mở tài khoản; xem nhật ký truy cập hồ sơ |

## 6. API Gateway

Chuỗi xử lý mỗi yêu cầu: sinh/đọc correlation-id → rate limit → (đường dẫn công khai thì bỏ qua) kiểm JWT → so vai trò với bảng route → xóa `X-User-*` → gắn lại từ token → proxy (timeout 10 s). Gateway đọc bảng định tuyến từ `routes.config.js` (tiền tố, service đích, vai trò đọc, vai trò ghi).

| Tiền tố đường dẫn | Service đích | Vai trò được phép (mức route) |
|---|---|---|
| `/api/auth/register`, `/login`, `/refresh` | identity:3001 | Công khai (login có rate limit riêng) |
| `/api/auth/*` | identity:3001 | Mọi người dùng đã đăng nhập |
| `/api/accounts/*` | identity:3001 | ADMIN |
| `/api/patients/*` | patient:3002 | PATIENT, RECEPTIONIST, ADMIN |
| `/api/specialties/*` | scheduling:3003 | Đọc: mọi vai trò; ghi: ADMIN |
| `/api/doctors/*` | scheduling:3003 | Đọc: mọi vai trò; ghi: DOCTOR, RECEPTIONIST, ADMIN |
| `/api/slots/*` | scheduling:3003 | Đọc: mọi vai trò; ghi: RECEPTIONIST, ADMIN |
| `/api/appointments/*` | appointment:3004 | PATIENT, RECEPTIONIST, DOCTOR, ADMIN |
| `/api/notifications/*` | appointment:3004 | PATIENT |
| `/api/records/*` | medical-record:3005 | DOCTOR, PATIENT, ADMIN (RECEPTIONIST bị chặn, BR09) |
| `/internal/*` | không định tuyến | trả 404 |

Gateway bỏ tiền tố `/api` khi chuyển tiếp. Lỗi: không kết nối được thì 503 `SERVICE_UNAVAILABLE`, quá thời gian thì 504 `GATEWAY_TIMEOUT`. `GET /health` của Gateway tổng hợp trạng thái năm service và chỉ trả UP sau khi đã nạp được khóa công khai của Identity.

## 7. Bảo mật: hai tầng phân quyền

- **Gateway (vai trò):** kiểm chữ ký JWT (RS256), issuer `clinic-identity`, thời hạn; so vai trò với bảng route. Không gọi Identity cho mỗi yêu cầu.
- **Service (quyền sở hữu):** chỉ service sở hữu dữ liệu mới biết bản ghi thuộc về ai. Appointment kiểm chủ lịch và bác sĩ phụ trách; Medical Record kiểm bác sĩ phụ trách và chỉ cho bệnh nhân xem hồ sơ đã chốt của chính mình; Patient kiểm `subjectId`.
- **Header do Gateway gắn:** `X-User-Id`, `X-User-Role`, `X-Subject-Id` (là `patientId` hoặc `doctorId` tùy vai trò), `X-Correlation-Id`. Service chỉ tin các header này, không đọc token.
