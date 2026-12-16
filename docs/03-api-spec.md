# 03. Đặc tả API

Client gọi qua Gateway với tiền tố `/api` (ví dụ `POST /api/appointments`). Bảng dưới ghi đường dẫn **tại service** (không có `/api`). ★ = lỗi nghiệp vụ.

## 1. Quy ước chung

- JSON; tài nguyên đặt tên bằng danh từ số nhiều.
- Hành động chuyển trạng thái không biểu diễn được bằng CRUD thì làm tài nguyên con: `POST /appointments/{id}/cancel`.
- Mọi service có `GET /health` trả `{"status":"UP","db":"UP"}`, hoặc 503 khi mất kết nối DB.
- Mọi service phục vụ `/docs` (Swagger UI) và `/openapi.json`.

### Mã trạng thái HTTP

| Mã | Ý nghĩa | Dùng khi |
|---|---|---|
| 200 / 204 | Thành công | Đọc, cập nhật, chuyển trạng thái; 204 khi không có nội dung |
| 201 | Đã tạo | Tạo tài nguyên mới, kèm header `Location` |
| 202 | Đã nhận, chưa xong | Luồng nhiều bước chưa biết kết quả (PENDING, CANCELLING, PENDING_PROFILE) |
| 400 | Sai định dạng | Thiếu trường bắt buộc, JSON hỏng, thiếu `Idempotency-Key` |
| 401 / 403 | Chưa xác thực / không có quyền | 401: token thiếu, sai, hết hạn. 403: sai vai trò hoặc không phải chủ dữ liệu |
| 404 | Không tìm thấy | Tài nguyên không tồn tại |
| 409 | Xung đột trạng thái | Giờ đã có người giữ, chuyển trạng thái sai thứ tự, hồ sơ đã chốt, trùng giá trị duy nhất |
| 422 | Vi phạm quy tắc | Dữ liệu đúng định dạng nhưng vi phạm nghiệp vụ: giờ quá khứ, quá hạn hủy, thiếu lý do, bệnh nhân bị khóa |
| 429 | Quá giới hạn | Gateway áp rate limit |
| 503 | Phụ thuộc không sẵn sàng | Không kết nối được service phụ thuộc hoặc breaker đang mở; kèm `Retry-After: 10` |
| 504 | Hết thời gian chờ | Service phụ thuộc không phản hồi kịp sau các lần thử |

**Quy ước quan trọng nhất:** 409 và 422 là lỗi nghiệp vụ (gửi lại y nguyên vẫn bị từ chối, HTTP client **không** retry, breaker **không** tính). 503 và 504 là lỗi hạ tầng (có thể thành công nếu thử lại, mới được retry).

### Định dạng lỗi

```json
{
  "error": {
    "code": "SLOT_UNAVAILABLE",
    "message": "Khung giờ không còn trống",
    "details": { "upstream": "scheduling-service" },
    "correlationId": "0b8a3f52-6c1e-4d0a-9f3e-5c2b7a91d4e8"
  }
}
```

### Header dùng chung

| Header | Ai gửi | Ý nghĩa |
|---|---|---|
| `Authorization: Bearer <token>` | Client | Chỉ Gateway kiểm tra |
| `Idempotency-Key` | Client (đặt lịch, bắt buộc); Identity (tạo hồ sơ bệnh nhân) | Gửi lại cùng khóa nhận lại kết quả cũ, kèm `idempotent-replay: true` |
| `X-Correlation-Id` | Gateway sinh nếu client không gửi | Truyền qua mọi lời gọi nội bộ, ghi vào mọi dòng log |
| `X-User-Id`, `X-User-Role`, `X-Subject-Id` | Gateway gắn từ JWT | Để service kiểm quyền sở hữu |
| `Location` | Service | Đi kèm 201 |
| `Retry-After` | Service | Đi kèm 503 |

### Quy ước dữ liệu

- **ID:** mọi định danh tài nguyên là chuỗi 24 ký tự hex (ObjectId MongoDB). Riêng `Idempotency-Key` là UUID do client tự sinh.
- **Thời điểm:** ISO 8601 UTC, ví dụ `2026-12-10T01:30:00.000Z`. Giao diện web tự đổi sang giờ Việt Nam khi hiển thị.
- **Ngày:** `YYYY-MM-DD`, hiểu theo giờ Việt Nam (dùng cho `?date=`, `date` của lịch làm việc, `dateOfBirth`). Mọi lọc theo ngày đều tính theo giờ Việt Nam.
- **Giờ trong ngày:** `HH:MM` giờ Việt Nam (`startTime`, `endTime` của lịch làm việc).
- **Tên trường:** camelCase. Trường tùy chọn không có giá trị thì **bỏ hẳn** khỏi JSON, không trả `null`.
- **Danh sách:** mảng JSON thuần, không envelope, không phân trang. Giới hạn cứng: patients ≤ 50; appointments ≤ 100 (sort `startAt` tăng dần); notifications, records ≤ 100 (sort `createdAt` giảm dần).
- **Không bao giờ trả qua API:** `passwordHash`, `tokenHash`, `idempotencyKey`, `sagaStep`, `holdDeadline`, `event`/`published` của outbox.

### Kiểm tra dữ liệu (validate)

Sai định dạng → 400 kèm `code` riêng; vi phạm quy tắc nghiệp vụ → 422. Thiếu trường bắt buộc → 400 `VALIDATION_ERROR` kèm `details.field`.

| Trường | Quy tắc | Lỗi khi vi phạm |
|---|---|---|
| `email` | chuẩn hóa chữ thường; khớp `^[^\s@]+@[^\s@]+\.[^\s@]+$` | 400 `INVALID_EMAIL` |
| `password`, `newPassword` | ≥ 8 ký tự, có ít nhất một chữ cái và một chữ số | 422 `WEAK_PASSWORD` |
| `phone` | đúng 10 chữ số, bắt đầu bằng `0` | 400 `INVALID_PHONE` |
| `fullName` | sau trim dài 1–100 ký tự | 400 `INVALID_NAME` |
| `reason` | sau trim không rỗng, ≤ 500 ký tự | 422 `REASON_REQUIRED` |
| `dateOfBirth` | `YYYY-MM-DD`, trong quá khứ | 400 `INVALID_DATE` |
| `date` (lịch làm việc) | `YYYY-MM-DD`, không trước ngày hiện tại (giờ VN) | 400 `INVALID_DATE` |
| `startTime` / `endTime` | `HH:MM`; `endTime > startTime`; khoảng cách chia hết cho `SLOT_MINUTES` (env, mặc định 30) | 422 `INVALID_TIME_RANGE` |
| `gender` | `MALE` \| `FEMALE` \| `OTHER`, tùy chọn | 400 `INVALID_GENDER` |
| `role` | `PATIENT` \| `RECEPTIONIST` \| `DOCTOR` \| `ADMIN` | 422 `INVALID_ROLE` |
| `status` | đúng tập giá trị của từng loại tài nguyên (file 04) | 422 `INVALID_STATUS` |

### View đối tượng

Mỗi bảng service dưới đây tham chiếu các view sau. View là dạng dữ liệu trả về qua API, không phải document lưu trong DB.

| View | Trường | Ghi chú |
|---|---|---|
| `AccountView` | `id, email, role, status, subjectId?, createdAt` | Không có `passwordHash`; `subjectId` chỉ có khi đã gắn |
| `TokenPair` | `tokenType: 'Bearer'`, `accessToken`, `expiresIn: 900`, `refreshToken`, `account: AccountView` | `expiresIn` theo `ACCESS_TOKEN_TTL` (giây) |
| `PatientView` | `id, accountId?, fullName, phone, address?, dateOfBirth?, gender?, status, createdAt, updatedAt` | |
| `SpecialtyView` | `id, name` | |
| `DoctorView` | `id, name, specialtyId` | |
| `ScheduleView` | `id, doctorId, date, startTime, endTime` | |
| `SlotView` | `id, doctorId, startAt, endAt, status` | API công khai chỉ trả `status: AVAILABLE` |
| `HeldSlotView` | `id, doctorId, startAt, endAt, status: 'HELD'`, `appointmentId, heldAt` | Chỉ endpoint `/internal/*` trả |
| `LeaveView` | `id, doctorId, from, to, reason, affectedCount, createdAt` | |
| `AppointmentView` | `id, patientId, doctorId, slotId, startAt, endAt, status, reason?, needsAction, createdAt, updatedAt` | Dạng chi tiết kèm `history[]`, mỗi dòng `{ from, to, by, role, at, note? }`; ẩn `idempotencyKey`, `sagaStep`, `holdDeadline` |
| `NotificationView` | `id, patientId, type, appointmentId, message, read, createdAt` | `type`: `APPOINTMENT_CONFIRMED` \| `APPOINTMENT_CANCELLED` \| `APPOINTMENT_FAILED` \| `DOCTOR_LEAVE` |
| `RecordView` | `id, appointmentId, patientId, doctorId, status, symptoms, diagnosis?, prescriptions[], finalizedAt?, createdAt, updatedAt` | Mục `prescriptions[]`: `{ name, dosage, instructions }` |
| `AddendumView` | `id, recordId, reason, content, by, at` | |
| `AccessLogView` | `id, recordId, actorId, role, action, at, correlationId` | |

## 2. Identity Service (:3001)

| Method | Đường dẫn | Vai trò | Mô tả và mã trả về | Request → Response |
|---|---|---|---|---|
| POST | `/auth/register` | Công khai | Đăng ký bệnh nhân, điều phối tạo hồ sơ ở Patient. 201, 202 (PENDING_PROFILE), 400, ★409 `EMAIL_EXISTS`, ★409 `PHONE_EXISTS`, ★422 `WEAK_PASSWORD` | `{email, password, fullName, phone, address?, dateOfBirth?, gender?}` → 201: `TokenPair` + `Location: /patients/{id}`; 202: `{account: AccountView (PENDING_PROFILE)}` |
| POST | `/auth/login` | Công khai | Trả access token (15 phút) và refresh token. 200, 401, ★403 `ACCOUNT_LOCKED`, ★403 `ACCOUNT_NOT_READY`, 429 | `{email, password}` → 200: `TokenPair`; tài khoản `PENDING_PROFILE` → 403 `ACCOUNT_NOT_READY`, `LOCKED` → 403 `ACCOUNT_LOCKED` |
| POST | `/auth/refresh` | Công khai | Đổi refresh token lấy cặp mới; token cũ bị thu hồi. 200, 401 | `{refreshToken}` → 200: `TokenPair` mới (refresh token cũ bị thu hồi) |
| POST | `/auth/logout` | Đã đăng nhập | Thu hồi refresh token. 204 | `{refreshToken}` → 204 |
| PATCH | `/auth/password` | Đã đăng nhập | Đổi mật khẩu. 204, 401, ★422 `WEAK_PASSWORD` | `{currentPassword, newPassword}` → 204; thu hồi mọi refresh token của tài khoản |
| POST | `/accounts` | ADMIN | Cấp tài khoản bác sĩ, lễ tân, quản trị. 201, ★409 `EMAIL_EXISTS`, ★422 `INVALID_ROLE`, ★422 `DOCTOR_ID_REQUIRED` | `{email, password, role, fullName, phone?, doctorId?}` → 201: `AccountView` + `Location`; `doctorId` bắt buộc khi `role: DOCTOR` |
| PATCH | `/accounts/{id}/status` | ADMIN | Khóa/mở tài khoản. 200, 404, ★422 `INVALID_STATUS` | `{status: 'ACTIVE' \| 'LOCKED'}` → 200: `AccountView`; khóa thì thu hồi mọi refresh token |
| GET | `/.well-known/jwks.json` | Nội bộ | Khóa công khai dạng JWK cho Gateway. 200 | → `{keys: [JWK]}` |

## 3. Patient Service (:3002)

| Method | Đường dẫn | Vai trò | Mô tả và mã trả về | Request → Response |
|---|---|---|---|---|
| GET | `/patients/me` | PATIENT | Hồ sơ hành chính của chính mình. 200, 404 | → `PatientView` |
| GET | `/patients?keyword=` | RECEPTIONIST, ADMIN | Tìm theo tên hoặc SĐT (tối đa 50). 200 | `?keyword=` → `PatientView[]` |
| POST | `/patients` | RECEPTIONIST | Tạo hồ sơ cho bệnh nhân chưa có tài khoản. 201, 400, ★409 `PHONE_EXISTS` | `{fullName, phone, address?, dateOfBirth?, gender?}` → 201: `PatientView` + `Location` |
| GET | `/patients/{id}` | PATIENT (chính mình), nhân viên | Chi tiết. 200, ★403 `NOT_OWNER`, 404 | → `PatientView` |
| PATCH | `/patients/{id}` | PATIENT (chính mình), RECEPTIONIST | Cập nhật thông tin hành chính. 200, ★403 `NOT_OWNER`, ★409 `PHONE_EXISTS` | `{fullName?, phone?, address?, dateOfBirth?, gender?}` (bản vá từng phần) → 200: `PatientView` |
| PATCH | `/patients/{id}/status` | ADMIN | Khóa/mở bệnh nhân. 200, ★409 `INVALID_STATUS_TRANSITION`, ★422 `INVALID_STATUS` | `{status: 'ACTIVE' \| 'LOCKED'}` → 200: `PatientView` |
| POST | `/internal/patients` | Nội bộ (Identity) | Tạo hồ sơ khi đăng ký, idempotent theo `accountId`. 201, 200 (đã có), ★409 `PHONE_EXISTS` | Header `Idempotency-Key: accountId`; `{accountId, fullName, phone, address?, dateOfBirth?, gender?}` → 201: `PatientView` mới; 200: `PatientView` đã có kèm `idempotent-replay: true` |
| GET | `/internal/patients/{id}` | Nội bộ (Appointment) | Trạng thái bệnh nhân. 200, 404 | → `{id, status, fullName, phone}` — Appointment chỉ cần `status` để kiểm BR01 |

## 4. Scheduling Service (:3003)

| Method | Đường dẫn | Vai trò | Mô tả và mã trả về | Request → Response |
|---|---|---|---|---|
| GET / POST | `/specialties` | Đọc: đã đăng nhập; ghi: ADMIN | Danh sách, thêm chuyên khoa. 200, 201 | GET → `SpecialtyView[]`; POST `{name}` → 201: `SpecialtyView` + `Location` |
| GET / POST | `/doctors?specialtyId=` | Đọc: đã đăng nhập; ghi: ADMIN | Danh sách bác sĩ theo chuyên khoa; thêm bác sĩ. 200, 201, 404 | GET `?specialtyId=` → `DoctorView[]`; POST `{name, specialtyId}` → 201: `DoctorView` + `Location` |
| GET | `/doctors/{id}/slots?date=` | Đã đăng nhập | Khung giờ trống, trong tương lai, theo ngày (giờ Việt Nam). 200, 404 | `?date=YYYY-MM-DD` (bắt buộc) → `SlotView[]` sort `startAt` tăng |
| POST | `/doctors/{id}/schedules` | RECEPTIONIST, ADMIN | Tạo lịch làm việc và sinh khung giờ. 201, ★409 `SCHEDULE_OVERLAP`, ★422 `INVALID_TIME_RANGE` | `{date, startTime, endTime}` → 201: `{schedule: ScheduleView, slotsCreated}` |
| POST | `/doctors/{id}/leaves` | DOCTOR (chính mình), ADMIN | Khai báo lịch nghỉ, khóa giờ trống, ghi sự kiện vào outbox. 201, ★403 `NOT_OWNER`, ★409 `LEAVE_OVERLAP`, ★422 `REASON_REQUIRED` | `{from, to, reason}` (`from`/`to` là thời điểm ISO; `to` > `from`) → 201: `LeaveView` + `Location` |
| DELETE | `/slots/{id}` | RECEPTIONIST, ADMIN | Xóa khung giờ chưa có lịch. 204, 404, ★409 `SLOT_HAS_APPOINTMENT` | → 204 |
| POST | `/internal/slots/{id}/hold` | Nội bộ (Appointment) | Giữ giờ nguyên tử, idempotent theo `appointmentId`, có hạn chót. 200, ★409 `SLOT_UNAVAILABLE`, ★409 `HOLD_EXPIRED`, ★422 `SLOT_IN_PAST` | `{appointmentId, deadline}` → 200: `HeldSlotView` (gửi lại cùng `appointmentId` cũng 200) |
| POST | `/internal/slots/{id}/release` | Nội bộ (Appointment) | Trả giờ (bù trừ), idempotent. 200, ★409 `HOLD_MISMATCH` | `{appointmentId}` → 200: `SlotView` (`status: AVAILABLE`); trả lần hai vẫn 200 |
| GET | `/internal/slots/holds/{appointmentId}` | Nội bộ (Worker) | Tra cứu kết quả giữ giờ. 200, 404 | → `HeldSlotView` nếu slot đang `HELD` cho lịch này; 404 nếu không |

## 5. Appointment Service (:3004)

| Method | Đường dẫn | Vai trò | Mô tả và mã trả về | Request → Response |
|---|---|---|---|---|
| POST | `/appointments` | PATIENT, RECEPTIONIST | Đặt lịch (saga). Header `Idempotency-Key` bắt buộc; body `{slotId, patientId?, reason?}`. 201, 202, 400, 404, ★409 `SLOT_UNAVAILABLE`, ★422 `PATIENT_INACTIVE`, ★422 `SLOT_IN_PAST`, 503, 504 | `{slotId, patientId?, reason?}` (PATIENT bỏ qua `patientId` — lấy từ `X-Subject-Id`) → 201: `AppointmentView` (CONFIRMED); 202: `AppointmentView` (PENDING/FAILED với `failureReason`) |
| GET | `/appointments?status=&date=&needsAction=` | Theo vai trò | Bệnh nhân thấy lịch của mình, bác sĩ thấy lịch được phân công, nhân viên thấy tất cả. 200 | `?status=&date=YYYY-MM-DD&needsAction=true` → `AppointmentView[]` (không `history`), sort `startAt` tăng, ≤ 100 |
| GET | `/appointments/{id}` | Chủ lịch, bác sĩ phụ trách, nhân viên | Chi tiết, trạng thái, lịch sử chuyển trạng thái. 200, 403, 404 | → `AppointmentView` đầy đủ kèm `history[]` |
| POST | `/appointments/{id}/cancel` | PATIENT, RECEPTIONIST | Hủy lịch, bù trừ trả giờ. 200, 202, ★409 `INVALID_STATE_TRANSITION`, ★422 `CANCEL_WINDOW_CLOSED`, ★422 `REASON_REQUIRED` | `{reason?}` (lễ tân bắt buộc) → 200: `AppointmentView` (CANCELLED); 202: `AppointmentView` (CANCELLING) |
| POST | `/appointments/{id}/check-in` | RECEPTIONIST | CONFIRMED → CHECKED_IN. 200, ★409 | `{}` → 200: `AppointmentView` |
| POST | `/appointments/{id}/start` | DOCTOR (phụ trách) | CHECKED_IN → IN_PROGRESS. 200, ★403 `NOT_ASSIGNED_DOCTOR`, ★409 | `{}` → 200: `AppointmentView` |
| POST | `/appointments/{id}/complete` | DOCTOR (phụ trách) | IN_PROGRESS → COMPLETED. 200, ★403, ★409 | `{}` → 200: `AppointmentView` |
| GET | `/notifications` | PATIENT | Thông báo của chính mình. 200 | → `NotificationView[]` sort `createdAt` giảm, ≤ 100 |
| PATCH | `/notifications/{id}/read` | PATIENT | Đánh dấu đã đọc. 204, 404 | → 204 |
| GET | `/internal/appointments/{id}` | Nội bộ (Medical Record) | Trạng thái, bác sĩ phụ trách, bệnh nhân. 200, 404 | → `{id, status, doctorId, patientId, startAt}` — Medical Record dùng kiểm BR07/BR08 |

Ba endpoint `check-in`, `start`, `complete` dùng chung một hàm sinh route, khác nhau ở trạng thái nguồn, trạng thái đích và điều kiện "phải là bác sĩ phụ trách".

## 6. Medical Record Service (:3005)

| Method | Đường dẫn | Vai trò | Mô tả và mã trả về | Request → Response |
|---|---|---|---|---|
| POST | `/records` | DOCTOR (phụ trách) | Tạo hồ sơ DRAFT sau khi hỏi Appointment. 201, 404, ★403 `NOT_ASSIGNED_DOCTOR`, ★409 `RECORD_EXISTS`, ★422 `APPOINTMENT_NOT_IN_PROGRESS`, 503 | `{appointmentId, symptoms}` → 201: `RecordView` + `Location` |
| GET | `/records?patientId=` | DOCTOR, PATIENT (của mình) | Lịch sử khám; bệnh nhân chỉ thấy hồ sơ đã chốt. 200, ★403 `NOT_OWNER` | `?patientId=` (bắt buộc) → `RecordView[]`; PATIENT gọi với `patientId` khác của mình → 403 |
| GET | `/records/{id}` | DOCTOR, PATIENT (chủ hồ sơ) | Chi tiết kèm bản đính chính. 200, ★403, 404 | → `RecordView` kèm `addenda: AddendumView[]` |
| PATCH | `/records/{id}` | DOCTOR (phụ trách) | Sửa bản nháp. 200, ★403, ★409 `RECORD_FINALIZED` | `{symptoms?, diagnosis?, prescriptions[]?}` (bản vá từng phần) → 200: `RecordView` |
| POST | `/records/{id}/finalize` | DOCTOR (phụ trách) | Chốt hồ sơ. 200, ★409 `ALREADY_FINALIZED`, ★422 `DIAGNOSIS_REQUIRED` | → 200: `RecordView` (FINALIZED, có `finalizedAt`) |
| POST | `/records/{id}/addenda` | DOCTOR (phụ trách) | Lập bản đính chính. 201, ★409 `RECORD_NOT_FINALIZED`, ★422 `REASON_REQUIRED` | `{reason, content}` → 201: `AddendumView` + `Location` |
| GET | `/records/{id}/access-logs` | ADMIN | Nhật ký truy cập hồ sơ. 200 | → `AccessLogView[]` sort `at` giảm |

## 7. Tổ chức OpenAPI

- Mỗi service có `openapi.yaml` (OpenAPI 3.0.3) trong thư mục của mình, nạp khi khởi động để phục vụ `/docs` và `/openapi.json`.
- Cả năm tệp dùng chung: lược đồ `ErrorResponse`, `bearerAuth`, quy ước `operationId` (ví dụ `postAppointments`).
- Báo cáo mô tả API trong một bảng gọn ở `tools/make-openapi.js` rồi sinh ra năm tệp để giữ thống nhất. Có thể làm tay nếu muốn, miễn là thống nhất.
- Kiểm tra bằng `npx @redocly/cli lint services/*/openapi.yaml`: không được có lỗi (cảnh báo khuyến nghị thì chấp nhận được).
- Mẫu cho endpoint đặt lịch:

```yaml
/appointments:
  post:
    summary: Đặt lịch khám (xác minh bệnh nhân → giữ giờ)
    operationId: postAppointments
    security: [ { bearerAuth: [] } ]
    parameters:
      - { name: Idempotency-Key, in: header, required: true, schema: { type: string, format: uuid } }
    requestBody:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [slotId]
            properties: { slotId: {type: string}, patientId: {type: string}, reason: {type: string} }
    responses:
      '201': { description: CONFIRMED }
      '202': { description: Chưa biết kết quả giữ giờ – PENDING, worker đối soát }
      '409': { description: SLOT_UNAVAILABLE }
      '422': { description: PATIENT_INACTIVE / SLOT_IN_PAST }
      '503': { description: DEPENDENCY_UNAVAILABLE (lịch FAILED) }
      '504': { description: DEPENDENCY_TIMEOUT khi xác minh bệnh nhân }
```
