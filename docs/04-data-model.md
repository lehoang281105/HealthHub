# 04. Mô hình dữ liệu và máy trạng thái

Mỗi service có một container MongoDB riêng; chỉ service đó có thông tin kết nối. **Không có khóa ngoại hay truy vấn chéo.** Các trường như `patientId`, `doctorId` chỉ là tham chiếu logic.

> Ghi chú: các **collection**, **chỉ mục duy nhất** và **trạng thái** dưới đây lấy từ báo cáo. Danh sách **trường** là gợi ý tối thiểu suy ra từ báo cáo; khi code, bạn được thêm bớt miễn là giữ đúng các trường được đánh dấu (bắt buộc).

## 1. Collection theo service

### Identity (`identity-db`)

| Collection | Trường chính | Ghi chú |
|---|---|---|
| `accounts` | `_id`, `email` (duy nhất), `passwordHash` (bcrypt), `role`, `status`, `subjectId` | `status`: `PENDING_PROFILE`, `ACTIVE`, `LOCKED`. `subjectId` = `patientId` hoặc `doctorId` |
| `refresh_tokens` | `tokenHash` (SHA-256), `accountId`, `expiresAt`, `revoked` | Chỉ lưu bản băm; thu hồi khi dùng (xoay vòng) |

Vai trò (`role`): `PATIENT`, `RECEPTIONIST`, `DOCTOR`, `ADMIN`. Tài khoản `DOCTOR` bắt buộc có `doctorId` (lỗi 422 `DOCTOR_ID_REQUIRED`).

### Patient (`patient-db`)

| Collection | Trường chính | Ghi chú |
|---|---|---|
| `patients` | `_id`, `accountId` (duy nhất, có thể rỗng với bệnh nhân lễ tân tạo), `phone` (duy nhất), `fullName`, thông tin hành chính, `status` | `status`: `ACTIVE`, `LOCKED`, `INACTIVE` |

### Scheduling (`scheduling-db`)

| Collection | Trường chính | Ghi chú |
|---|---|---|
| `specialties` | `_id`, `name` | |
| `doctors` | `_id`, `name`, `specialtyId` | |
| `work_schedules` | `_id`, `doctorId`, `date`, `startTime`, `endTime` | Lịch theo từng ngày, nhiều ca trong ngày; hai ca của một bác sĩ không được chồng lấn (409 `SCHEDULE_OVERLAP`) |
| `leaves` | `_id`, `doctorId`, `from`, `to`, `reason` (bắt buộc), `affectedCount`, `event`, `published` | **Outbox:** `event` là sự kiện cần phát, `published: false` cho tới khi gửi lên hàng đợi thành công |
| `slots` | `_id`, `doctorId`, `startAt`, `endAt`, `status`, `appointmentId`, `heldAt` | `status`: `AVAILABLE`, `HELD`, `BLOCKED` |

### Appointment (`appointment-db`)

| Collection | Trường chính | Ghi chú |
|---|---|---|
| `appointments` | `_id`, `idempotencyKey` (duy nhất, dạng `userId:Idempotency-Key`), `patientId`, `doctorId`, `slotId`, `startAt`, `status`, `sagaStep`, `holdDeadline`, `failureReason`, `needsAction`, `history[]` | `history[]`: `{from, to, by, role, at, note}` (BR10). `startAt` và `doctorId` được sao chép từ Scheduling để tự kiểm BR04 và quyền bác sĩ |
| `notifications` | `_id`, `key` (duy nhất), `patientId`, `type`, `appointmentId`, `read`, `createdAt` | `key` dạng `eventId:appointmentId` cho thông báo từ sự kiện; chống trùng |
| `processed_events` | `eventId` (duy nhất), `processedAt` | Consumer idempotent |

### Medical Record (`medical-record-db`)

| Collection | Trường chính | Ghi chú |
|---|---|---|
| `records` | `_id`, `appointmentId` (duy nhất), `patientId`, `doctorId`, `status`, `symptoms`, `diagnosis`, `prescriptions`, `finalizedAt` | `status`: `DRAFT`, `FINALIZED`. Sửa bằng điều kiện `status: DRAFT` |
| `addenda` | `_id`, `recordId`, `reason`, `content`, `by`, `at` | Bản đính chính; bản gốc đã chốt giữ nguyên |
| `access_logs` | `_id`, `recordId`, `actorId`, `role`, `action`, `at`, `correlationId` | Mỗi lần tạo, xem, sửa, chốt, đính chính ghi một dòng |

## 2. Chỉ mục duy nhất (thực thi quy tắc ở tầng dữ liệu)

| Chỉ mục | Mục đích |
|---|---|
| `slots(doctorId, startAt)` | Chống trùng khung giờ (BR03) |
| `records(appointmentId)` | Mỗi lịch tối đa một hồ sơ (BR07) |
| `appointments(idempotencyKey)` | Gửi lại yêu cầu đặt lịch không tạo lịch thứ hai |
| `processed_events(eventId)` | Consumer xử lý mỗi sự kiện một lần |
| `notifications(key)` | Không tạo thông báo trùng |
| `patients(phone)`, `patients(accountId)` | Chống trùng số điện thoại và hồ sơ |
| `accounts(email)` | Chống trùng email |

Lỗi trùng khóa của MongoDB (`code: 11000`) được khung `shared/app.js` chuyển thành 409.

## 3. Máy trạng thái

### 3.1. Lịch hẹn

```mermaid
stateDiagram-v2
    [*] --> PENDING: tạo lịch (saga)
    PENDING --> CONFIRMED: giữ giờ thành công
    PENDING --> FAILED: lỗi nghiệp vụ / chắc chắn chưa gửi / đối soát không có giờ
    CONFIRMED --> CHECKED_IN: lễ tân tiếp nhận
    CHECKED_IN --> IN_PROGRESS: bác sĩ bắt đầu khám
    IN_PROGRESS --> COMPLETED: bác sĩ hoàn tất
    CONFIRMED --> CANCELLING: hủy lịch
    CANCELLING --> CANCELLED: trả giờ xong
    CONFIRMED --> NO_SHOW: worker đánh dấu
```

- Mọi lần chuyển trạng thái đi qua **một hàm duy nhất** `transition(id, from, to, actor, extra, note)`: lệnh update chỉ khớp khi lịch vẫn ở trạng thái nguồn và đồng thời `$push` một dòng vào `history[]`. Không khớp thì endpoint trả 409 `INVALID_STATE_TRANSITION`.
- Khi `to` là `CONFIRMED` hoặc `CANCELLED`, tạo thông báo cho bệnh nhân.
- Bác sĩ nghỉ đột xuất **không** đổi trạng thái lịch, chỉ gắn `needsAction: true`; lễ tân lọc bằng `GET /appointments?needsAction=true`.
- Điều kiện chuyển sang `NO_SHOW` (quá giờ khám mà chưa tiếp nhận) và việc hủy lịch từ `PENDING` không được mô tả chi tiết trong văn bản báo cáo; xem Hình 4.1 trong báo cáo cuối kỳ rồi chốt trong nhóm.
- Ý nghĩa `COMPLETED`: kết thúc buổi khám, độc lập với việc chốt hồ sơ.

### 3.2. Khung giờ

`AVAILABLE → HELD` (giữ giờ, nguyên tử) → `AVAILABLE` (trả giờ khi hủy/FAILED). `AVAILABLE → BLOCKED` khi bác sĩ khai báo nghỉ. Điều kiện giữ: `status: AVAILABLE` và `startAt` còn ở tương lai.

### 3.3. Tài khoản

`PENDING_PROFILE` (chưa đăng nhập được) → `ACTIVE` khi Patient tạo hồ sơ xong; `ACTIVE ⇄ LOCKED` do ADMIN. Nếu Patient trả lỗi nghiệp vụ khi đăng ký thì **xóa** tài khoản vừa tạo (bù trừ).

### 3.4. Hồ sơ khám

`DRAFT` (sửa tự do) → `FINALIZED` (chốt; phải có chẩn đoán). Sau khi chốt không sửa đè, mọi điều chỉnh là bản đính chính ở `addenda` (có lý do, thời gian, người lập).
