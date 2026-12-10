# 05. Độ tin cậy và các luồng nhiều bước

Đây là phần quan trọng nhất của đề tài. Đọc kỹ trước khi viết `shared/http.js`, saga và worker.

## 1. Nguyên tắc cốt lõi

1. **Lỗi nghiệp vụ (4xx) ≠ lỗi hạ tầng (5xx, timeout, mất kết nối).** 4xx không retry, không tính vào breaker, trả tiếp cho client đúng ý nghĩa. Chỉ lỗi hạ tầng mới retry.
2. **Phân biệt "chắc chắn chưa gửi" và "đã gửi nhưng không có phản hồi".**
   - Chắc chắn chưa gửi (kết nối bị từ chối, breaker mở): không thể có tác dụng phụ, kết luận thất bại ngay (FAILED, trả 503).
   - Đã gửi, không có phản hồi (timeout): **không biết** kết quả, giữ trạng thái trung gian (PENDING, CANCELLING, PENDING_PROFILE), trả 202 và để worker đối soát.
3. **Mọi bước có thể bị lặp phải idempotent** (giữ/trả giờ, tạo hồ sơ bệnh nhân, xử lý sự kiện, đặt lịch).
4. **Lưu trước, gọi sau:** Appointment lưu lịch ở PENDING trước khi gọi service khác, để nếu tiến trình chết thì worker vẫn biết lịch đang ở bước nào.

## 2. Biểu diễn lỗi

```js
class AppError extends Error {            // lỗi nghiệp vụ
  constructor(status, code, message, details) { /* ... */ }
}

class DependencyError extends AppError {  // lỗi hạ tầng khi gọi service khác
  // kind: 'unavailable' (không kết nối được / breaker mở) | 'timeout' (đã gửi, không có phản hồi)
  constructor(service, kind, sent, cause) {
    super(kind === 'timeout' ? 504 : 503,
          kind === 'timeout' ? 'DEPENDENCY_TIMEOUT' : 'DEPENDENCY_UNAVAILABLE',
          `${service} ${kind === 'timeout' ? 'không phản hồi kịp' : 'không sẵn sàng'}`,
          { service });
    this.kind = kind; this.sent = sent; this.cause = cause;
  }
}
```

Bộ xử lý lỗi cuối của `createApp`: `AppError` → JSON chuẩn; lỗi trùng khóa `11000` → 409; lỗi không lường trước → 500 kèm log; thêm `Retry-After` cho 503.

## 3. HTTP client dùng chung (`shared/http.js`)

Mọi lời gọi ra ngoài đều đi qua một hàm, ví dụ:

```js
await http.call(SCHED_URL, `/internal/slots/${slotId}/hold`, {
  service: 'scheduling-service',
  breaker: 'scheduling:hold',     // một breaker cho mỗi nhóm thao tác
  method: 'POST',
  timeoutMs: 2000,
  retries: 1,
  body: { appointmentId, deadline },
});
```

Luồng xử lý một lời gọi:

1. Nếu breaker của nhóm đang **mở** → ném `DependencyError(unavailable, sent=false)` ngay (fail fast).
2. Gửi bằng `fetch` + `AbortController` với `timeoutMs`.
3. Nhận 2xx → trả kết quả. Nhận 4xx → ném `AppError` giữ nguyên mã và `code` của bên kia (không retry, không tính breaker).
4. Nhận 5xx / timeout / lỗi kết nối → tính vào breaker; nếu còn lượt thì đợi backoff rồi thử lại; hết lượt thì ném `DependencyError`.
   - `sent = false` nếu lỗi là kết nối bị từ chối hoặc breaker mở.
   - `sent = true` nếu đã gửi mà không có phản hồi (timeout).
5. Backoff: `200 ms × 2^n` cộng ngẫu nhiên tới 50 ms.

### Bảng timeout và retry

| Lời gọi | Timeout / lần | Retry | Khi hết lượt |
|---|---|---|---|
| Appointment → Patient `GET /internal/patients/{id}` | 1 s | 1 | 503/504; lịch FAILED (chưa giữ giờ nên không cần bù trừ) |
| Appointment → Scheduling `POST .../hold` | 2 s | 1 (cùng `appointmentId`) | Đã gửi mà không phản hồi: PENDING, trả 202. Chắc chắn chưa gửi: FAILED, trả 503 |
| Appointment → Scheduling `POST .../release` | 2 s | 1 | Giữ CANCELLING, trả 202; worker thử lại mỗi giây |
| Worker → Scheduling `GET .../holds/{id}` | 2 s | 0 | Giữ PENDING; kiểm tra lại giãn dần 10 s, 20 s, 40 s... tối đa 5 phút |
| Medical Record → Appointment `GET /internal/appointments/{id}` | 1 s | 1 | 503/504; không tạo hồ sơ |
| Identity → Patient `POST /internal/patients` | 1 s | 1 (cùng `accountId`) | Tài khoản PENDING_PROFILE, trả 202; đối soát định kỳ |
| Gateway → service | 10 s | 0 | 504 `GATEWAY_TIMEOUT` |

**Ngân sách thời gian:** tổng thời gian chờ các lời gọi bên trong phải nhỏ hơn timeout của tầng ngoài. Xấu nhất khi đặt lịch ≈ (1 s × 2 + 0,2 s) + (2 s × 2 + 0,2 s) ≈ 6,4 s < 10 s của Gateway, nên Appointment luôn kịp trả 202 hoặc 503 có ý nghĩa thay vì để Gateway cắt bằng 504. Nếu đổi timeout nào thì tính lại.

### Circuit breaker (`opossum`)

- Một breaker cho **mỗi nhóm thao tác** (giữ giờ, trả giờ, tra cứu), không dùng một breaker chung cho cả service. Breaker chung từng làm worker đối soát chậm thêm 8 s trong lần đo đầu của TN1.
- Mở khi tỉ lệ lỗi hạ tầng ≥ 50% trong cửa sổ 10 s và có ≥ 5 yêu cầu.
- Sau 10 s chuyển nửa mở, cho một yêu cầu thử; thành công thì đóng.
- Tham số lấy từ biến môi trường `CB_ERROR_PCT`, `CB_VOLUME`, `CB_RESET_MS`.
- Lỗi 4xx **không** được tính là lỗi của breaker.
- Trạng thái breaker nằm trong bộ nhớ từng tiến trình (mỗi service chạy một bản).

## 4. Saga đặt lịch (Appointment điều phối)

```mermaid
sequenceDiagram
    participant C as Client
    participant GW as Gateway
    participant AP as Appointment
    participant PT as Patient
    participant SC as Scheduling
    C->>GW: POST /api/appointments (Idempotency-Key)
    GW->>AP: chuyển tiếp
    AP->>AP: lưu lịch PENDING (idempotencyKey là chỉ mục duy nhất)
    AP->>PT: GET /internal/patients/{id}
    PT-->>AP: ACTIVE (hoặc 404 / 422)
    AP->>SC: POST /internal/slots/{id}/hold (deadline = now + 8 s)
    SC-->>AP: 200 (hoặc 409 / 422)
    AP->>AP: transition PENDING → CONFIRMED
    AP-->>C: 201
```

Xử lý lỗi của bước giữ giờ (bước ghi duy nhất của saga):

```js
try {
  const r = await http.call(SCHED_URL, `/internal/slots/${appt.slotId}/hold`, {
    service: 'scheduling-service', breaker: 'scheduling:hold', method: 'POST',
    timeoutMs: 2000, retries: 1, body: { appointmentId: appt._id, deadline } });
  const done = await transition(appt._id, 'PENDING', 'CONFIRMED', actor, slotInfo(r));
  return { http: 201, appt: done };
} catch (err) {
  if (err instanceof DependencyError && err.sent) {
    return { http: 202, appt };          // đã gửi, không biết kết quả → giữ PENDING
  }
  await transition(appt._id, 'PENDING', 'FAILED', actor, { failureReason: err.code });
  throw err;                             // 409/422: lỗi nghiệp vụ · chưa gửi được: 503
}
```

| Tình huống | Kết quả |
|---|---|
| Patient 404 / 422 (bệnh nhân không tồn tại hoặc bị khóa) | FAILED, trả đúng mã. Chưa giữ giờ nên không cần bù trừ |
| Patient không phản hồi | FAILED, trả 503/504 |
| Scheduling 409 `SLOT_UNAVAILABLE` / 422 `SLOT_IN_PAST` | FAILED, trả nguyên mã |
| Scheduling chắc chắn chưa nhận (từ chối kết nối, breaker mở) | FAILED, trả 503 |
| Scheduling đã nhận nhưng không phản hồi (timeout) | **PENDING**, trả 202, worker đối soát |

### Giữ giờ nguyên tử (Scheduling)

```js
app.post('/internal/slots/:id/hold', h(async (req, res) => {
  const { appointmentId, deadline } = req.body; const now = new Date().toISOString();
  // yêu cầu đến sau hạn chót (bị kẹt trên đường đi) không được giữ giờ nữa
  if (deadline && Date.now() > new Date(deadline).getTime()
      && !(await slots.findOne({ _id: req.params.id, appointmentId })))
    throw E.conflict('HOLD_EXPIRED', 'Yêu cầu giữ giờ đã quá hạn');
  const s = await slots.findOneAndUpdate(
    { _id: req.params.id, status: 'AVAILABLE', startAt: { $gt: now } },   // điều kiện
    { $set: { status: 'HELD', appointmentId, heldAt: new Date() } },      // cập nhật
    { returnDocument: 'after' });
  if (s) return res.json(view(s));
  const cur = await slots.findOne({ _id: req.params.id });
  if (!cur) throw E.notFound('SLOT_NOT_FOUND');
  if (cur.status === 'HELD' && cur.appointmentId === appointmentId)
    return res.json(view(cur));                                           // gửi lại → 200
  if (cur.startAt <= now) throw E.unprocessable('SLOT_IN_PAST');
  throw E.conflict('SLOT_UNAVAILABLE', 'Khung giờ không còn trống');
}));
```

Không dùng cách "đọc rồi ghi": hai yêu cầu đồng thời có thể cùng vượt qua bước đọc. (Chế độ `HOLD_MODE=naive` chỉ tồn tại để đo số liệu "trước" của TN3.)

### Hạn chót giữ giờ (hold deadline)

Appointment gửi kèm `deadline = thời điểm gửi + 8 s` (`HOLD_DEADLINE_MS`). Worker chỉ đối soát sau `deadline + 1 s`. Nhờ vậy khi worker kết luận "không có giờ nào được giữ" và chuyển FAILED, mọi yêu cầu giữ giờ còn kẹt trên đường đi chắc chắn bị Scheduling từ chối (409 `HOLD_EXPIRED`) khi tới nơi. Không còn khung giờ "mồ côi".

### Worker đối soát lịch PENDING

Chạy mỗi giây. Chọn lịch PENDING đã qua `holdDeadline + 1 s`, hỏi `GET /internal/slots/holds/{appointmentId}`:

- Có giờ đang giữ → CONFIRMED.
- Không có → gọi trả giờ (idempotent, phòng hờ) rồi FAILED.
- Scheduling vẫn lỗi → để nguyên PENDING, hẹn kiểm tra lại giãn dần (10 s, 20 s, 40 s... tối đa 5 phút, `RECONCILE_BASE_MS`).
- Bệnh nhân nhận thông báo ở cả hai trường hợp kết thúc.

`transition()` có điều kiện trạng thái nguồn nên worker và yêu cầu gốc không thể ghi đè nhau.

## 5. Hủy lịch và bù trừ

1. Appointment kiểm quy tắc: chủ lịch, BR04 (≥ 2 giờ với bệnh nhân), lý do bắt buộc với lễ tân.
2. `CONFIRMED → CANCELLING`.
3. Gọi Scheduling `release` (timeout 2 s, retry 1).
4. Thành công → `CANCELLING → CANCELLED`, trả 200. Scheduling không phản hồi → giữ CANCELLING, trả 202, worker thử trả giờ lại mỗi giây.
5. `release` idempotent: trả lần hai cho cùng `appointmentId` vẫn 200. Nếu slot đã thuộc lịch khác thì 409 `HOLD_MISMATCH` (không "cướp" giờ của người khác).

## 6. Đăng ký tài khoản bệnh nhân (Identity điều phối)

1. Identity tạo tài khoản `PENDING_PROFILE` (chưa đăng nhập được).
2. Gọi Patient `POST /internal/patients` với `Idempotency-Key = accountId` (Patient kiểm theo `accountId` nên gửi lại không tạo hồ sơ thứ hai).
3. Kết quả:
   - Patient tạo thành công → tài khoản `ACTIVE`, gắn `subjectId = patientId`, trả 201.
   - Patient từ chối nghiệp vụ (409 `PHONE_EXISTS`) → **bù trừ**: xóa tài khoản vừa tạo, trả nguyên lỗi (người dùng đăng ký lại không bị vướng "email đã tồn tại").
   - Patient không phản hồi → giữ `PENDING_PROFILE`, trả 202. Một vòng đối soát trong Identity định kỳ gửi lại yêu cầu tạo hồ sơ; Patient sống lại thì tài khoản được kích hoạt sau vài giây.

## 7. Bác sĩ nghỉ đột xuất: outbox, consumer idempotent, DLQ

**Phía Scheduling (producer):**

1. `POST /doctors/{id}/leaves`: kiểm lý do, kiểm chồng lấn lịch nghỉ.
2. Khóa các khung giờ còn trống trong khoảng nghỉ (`BLOCKED`), đếm số khung giờ đang có lịch.
3. Ghi document `leaves` kèm sự kiện (`published: false`).
4. Một vòng phát chạy mỗi giây: đọc các `leaves` chưa phát, gửi lên hàng đợi `appointment.doctor-leave` (RabbitMQ dùng publisher confirm), **chỉ sau khi gửi thành công** mới đặt `published: true`.
5. Hàng đợi ngừng thì sự kiện nằm chờ trong DB và được phát khi hàng đợi hoạt động lại. Không mất sự kiện.

**Phía Appointment worker (consumer):** hàng đợi chỉ bảo đảm giao "ít nhất một lần" nên consumer phải xử lý lặp lại an toàn.

```js
async function onDoctorLeave(evt) {
  if (await processed.findOne({ eventId: evt.eventId })) return;           // đã xử lý → bỏ qua
  const { doctorId, from, to, reason } = evt.payload;
  const affected = await appts.find({ doctorId, status: { $in: ['CONFIRMED', 'PENDING'] },
                                      startAt: { $gte: from, $lt: to } }).toArray();
  for (const a of affected) {
    await appts.updateOne({ _id: a._id }, { $set: { needsAction: true }, $push: { history: /* ... */ } });
    try { await notes.insertOne({ key: `${evt.eventId}:${a._id}`, type: 'DOCTOR_LEAVE', /* ... */ }); }
    catch (e) { if (e.code !== 11000) throw e; }                           // đã tạo ở lần giao trước
  }
  await processed.insertOne({ eventId: evt.eventId, processedAt: new Date() }); // ghi SAU CÙNG
}
```

**Retry và DLQ** (làm ở tầng ứng dụng trong `shared/bus.js`, chạy giống nhau trên RabbitMQ và Redis):

- Xử lý ném lỗi → ack thông điệp cũ, gửi lại một bản với `attempts + 1` sau 5 s (`BUS_RETRY_DELAY_MS`).
- `attempts` đạt 3 (`BUS_MAX_ATTEMPTS`) → chuyển vào `appointment.doctor-leave.dlq` kèm nội dung lỗi cuối để kiểm tra thủ công.
- Thông điệp lỗi vì thế không làm tắc hàng đợi chính.

## 8. Hồ sơ khám

- Medical Record gọi Appointment (timeout 1 s, retry 1) để kiểm trạng thái lịch và bác sĩ phụ trách **trước** khi tạo hồ sơ.
- Appointment không phản hồi → trả 503 và **không** tạo hồ sơ (tạo sai khó sửa hơn nhiều so với yêu cầu thử lại sau vài giây).
- Sửa hồ sơ dùng cập nhật có điều kiện `status: DRAFT`; chốt cần chẩn đoán; sau khi chốt chỉ lập bản đính chính.
- Mỗi thao tác ghi một dòng `access_logs`.

## 9. Công tắc phục vụ đo số liệu

| Biến | Giá trị | Tác dụng |
|---|---|---|
| `RESILIENCE` | `on` (mặc định) / `off` | `off` tắt timeout, retry, breaker, đối soát: chỉ dùng để đo "trước" |
| `HOLD_MODE` | `atomic` (mặc định) / `naive` | `naive` đọc rồi ghi: chỉ dùng cho TN3 "trước" |
| `FAULT_INJECTION` | `false` (mặc định) / `true` | Bật `POST /__fault` để làm chậm, trả lỗi, hoặc dừng tiến trình |

Phải đảm bảo các công tắc này **mặc định ở chế độ an toàn** và không bật được từ bên ngoài Gateway (`/__fault` không được định tuyến qua Gateway).
