# 07. Kiểm thử, thử nghiệm lỗi và chuẩn bị bảo vệ

## 1. Yêu cầu của đề

- Postman collection **≥ 10 request**, gồm cả thành công và lỗi nghiệp vụ.
- Thử và ghi lại **≥ 2 tình huống lỗi** (tắt hoặc làm chậm một service) kèm **số liệu trước và sau** khi xử lý.
- Báo cáo nhóm đã làm 47 request / 82 assertion và 5 thử nghiệm lỗi. Có thể làm ít hơn khi code, nhưng nên bám danh sách dưới đây.

## 2. Postman / Newman

Chạy: `npm run test:postman` (Newman). Collection chạy tuần tự, biến (token, id lịch, id khung giờ) lưu bằng script sau mỗi request. Environment sinh từ `tools/seed.js`.

Danh sách request theo thứ tự chạy (mã mong đợi):

| # | Request | Mã |
|---|---|---|
| 1 | Đăng nhập ADMIN | 200 |
| 2 | Đăng nhập lễ tân | 200 |
| 3 | Đăng nhập bác sĩ | 200 |
| 4 | Đăng ký bệnh nhân mới (saga Identity → Patient) | 201 |
| 5 | Đăng ký trùng email | 409 |
| 6 | Đăng ký trùng SĐT (bù trừ: xóa tài khoản) | 409 |
| 7 | Tài khoản bị bù trừ không đăng nhập được | 401 |
| 8 | Đăng nhập sai mật khẩu | 401 |
| 9 | Đăng nhập bệnh nhân | 200 |
| 10 | Làm mới token (xoay vòng refresh token) | 200 |
| 11 | Xem hồ sơ của chính mình | 200 |
| 12 | Không có token | 401 |
| 13 | Giả mạo `X-User-Role` bị bỏ qua | 403 |
| 14 | Đường dẫn `/internal` bị chặn | 404 |
| 15 | Lễ tân tìm bệnh nhân | 200 |
| 16 | Danh sách bác sĩ | 200 |
| 17 | Khung giờ trống ngày mai | 200 |
| 18 | Lịch nghỉ thiếu lý do | 422 |
| 19 | Bệnh nhân tạo lịch làm việc | 403 |
| 20 | Lịch làm việc trùng giờ | 409 |
| 21 | Đặt lịch (saga) | 201 |
| 22 | Gửi lại cùng `Idempotency-Key` → cùng lịch | 201 |
| 23 | Đặt trùng khung giờ | 409 |
| 24 | Thiếu `Idempotency-Key` | 400 |
| 25 | Bác sĩ bắt đầu khám khi chưa tiếp nhận | 409 |
| 26 | Lễ tân tiếp nhận → CHECKED_IN | 200 |
| 27 | Bác sĩ bắt đầu khám → IN_PROGRESS | 200 |
| 28 | Lễ tân xem hồ sơ (BR09, chặn ở Gateway) | 403 |
| 29 | Tạo hồ sơ nháp | 201 |
| 30 | Tạo hồ sơ lần 2 | 409 |
| 31 | Chốt khi chưa có chẩn đoán | 422 |
| 32 | Bổ sung chẩn đoán, đơn thuốc | 200 |
| 33 | Chốt hồ sơ | 200 |
| 34 | Sửa hồ sơ đã chốt | 409 |
| 35 | Lập bản đính chính | 201 |
| 36 | Bác sĩ hoàn tất khám → COMPLETED | 200 |
| 37 | Bệnh nhân xem hồ sơ của mình | 200 |
| 38 | ADMIN xem nhật ký truy cập | 200 |
| 39 | Đặt lịch thứ hai | 201 |
| 40 | Lễ tân hủy thiếu lý do | 422 |
| 41 | Bệnh nhân hủy lịch (bù trừ trả giờ) → CANCELLED | 200 |
| 42 | Khung giờ đã được trả lại | 200 |
| 43 | Hủy lần hai | 409 |
| 44 | Đặt lịch thứ ba (sẽ bị ảnh hưởng bởi lịch nghỉ) | 201 |
| 45 | Bác sĩ khai báo nghỉ đột xuất (phát sự kiện) | 201 |
| 46 | Bệnh nhân nhận thông báo (consumer RabbitMQ) | 200 |
| 47 | Lịch bị gắn cờ `needsAction` | 200 |

Mỗi request nên có assertion cho mã trạng thái và (với lỗi) cho `error.code`. Riêng #46 và #47 cần chờ vài giây vì sự kiện đi qua hàng đợi (dùng delay trong pre-request script hoặc thử lại).

## 3. Thử nghiệm lỗi (trước / sau)

Mỗi thử nghiệm chạy **hai lần** trên cùng mã nguồn: "trước" với công tắc đối chứng, "sau" với cấu hình mặc định. Tải tạo bằng `autocannon` hoặc script gửi song song. Lỗi tạo bằng `POST /__fault` (với `FAULT_INJECTION=true`) hoặc `docker compose stop <service>`.

| TN | Tình huống | Trước | Sau | Số liệu cần thu |
|---|---|---|---|---|
| TN1 | Scheduling chậm hoặc treo ở bước giữ giờ (báo cáo dùng 3 s và 12 s); 10 lịch đặt đồng thời | `RESILIENCE=off` | Timeout 2 s, retry 1, PENDING + worker đối soát, hạn chót giữ giờ | Số lịch "ma", số khung giờ mồ côi (phải bằng 0), thời gian client chờ, mã trả về (202 so với 504), thời gian hội tụ |
| TN2 | Patient dừng hẳn hoặc treo giữa chừng (báo cáo: giây 5–25); tải đều 20 yêu cầu đặt lịch/giây trong 40 s | `RESILIENCE=off` | Timeout 1 s, retry 1, circuit breaker | Độ trễ trung vị, số yêu cầu chờ tối đa, số lịch "ma", tỉ lệ 503, thời gian phục hồi khi bật lại (nửa mở → đóng) |
| TN2b | Đăng ký tài khoản khi Patient đang dừng | Tạo tài khoản ACTIVE ngay, không bù trừ, không đối soát | PENDING_PROFILE, bù trừ, đối soát | Số tài khoản mồ côi, thời gian tự hoàn tất sau khi Patient hồi phục |
| TN3 | 50 yêu cầu đặt đồng thời cùng một khung giờ, lặp 5 lần | `HOLD_MODE=naive` (đọc rồi ghi) | Cập nhật nguyên tử có điều kiện | Số lịch CONFIRMED trên cùng khung giờ (phải đúng 1), phân bố mã 201/409 |
| TN4 | Sự kiện giao lặp; consumer luôn lỗi; hàng đợi ngừng khi khai báo lịch nghỉ | Consumer không idempotent; phát sự kiện trực tiếp, không outbox | Consumer idempotent, retry 3 lần + DLQ, outbox | Số thông báo trùng, số thông điệp vào DLQ, số sự kiện mất khi hàng đợi ngừng |

Kết quả mong đợi (để tự kiểm tra, không phải cam kết): sau khi xử lý thì lịch "ma" = 0, khung giờ mồ côi = 0, đặt trùng = 0, sự kiện mất = 0, thông báo không bị nhân đôi, và 503/202 trả về trong thời gian biết trước thay vì treo.

Mỗi kịch bản nên **tự động hóa hoàn toàn** (script tự khởi động hệ thống ở đúng chế độ, tạo dữ liệu, gây lỗi, gửi tải, chờ hội tụ, đọc trạng thái cuối của lịch hẹn và khung giờ, in số liệu), để chạy lại được trước buổi bảo vệ. Đặt trong `tests/fault/`.

### Hai đánh đổi cần ghi nhận trung thực

- Khi service chỉ hơi chậm, phản hồi có thể chậm hơn so với không có cơ chế bảo vệ.
- Sau khi service khởi động lại, thời gian phục hồi dài hơn vì breaker ở trạng thái mở rồi nửa mở.

## 4. Đo nền (autocannon)

Các lệnh sau dùng một Docker Compose riêng cho mỗi phép chạy và dọn dữ liệu thử khi kết thúc. Chạy từ thư mục gốc repo sau khi cài dependency bằng `npm ci --prefix server` và mở Docker Desktop.

```sh
node server/tests/fault/tn1.js
node server/tests/fault/tn4.js
npm run test:perf
```

TN1 so sánh hai chế độ của Appointment với Scheduling trễ 3 s và 12 s. TN4 dùng một consumer đối chứng xử lý lặp và một lần phát trực tiếp khi RabbitMQ dừng, sau đó kiểm tra consumer, DLQ và outbox trong hệ thống.

Đo khi không có sự cố để có mốc so sánh:

| Phép đo | Cách đo |
|---|---|
| Xem giờ trống, gọi thẳng Scheduling | 10 kết nối, 15 s |
| Xem giờ trống qua Gateway (JWT + định tuyến) | cùng cấu hình, so sánh chi phí Gateway |
| Đặt lịch qua Gateway (saga 3 service) | 5 kết nối, 1.000 lịch; ghi yêu cầu/s, p50, p97,5, p99, số lỗi |

Ghi rõ môi trường đo (Docker Compose hay tiến trình, DB thật hay giả lập): số tuyệt đối chỉ có ý nghĩa so sánh trong cùng môi trường.

## 5. Kiểm tra OpenAPI

```bash
npx @redocly/cli lint services/*/openapi.yaml   # không được có lỗi
```

## 6. Checklist trước khi bảo vệ

**Chạy hệ thống**
- [ ] Máy bảo vệ có Docker, đã kéo sẵn image (MongoDB 7, RabbitMQ 3.13, node:22-alpine); đã thử `docker compose up --build -d` từ đầu
- [ ] `docker compose ps` thấy tất cả healthy
- [ ] `npm run seed` chạy được; `npm run test:postman` đạt toàn bộ
- [ ] Web (3000), Swagger (`/docs`), RabbitMQ UI (15672) mở được

**Demo luồng chính**
- [ ] Bệnh nhân đăng ký, đăng nhập, chọn bác sĩ, đặt lịch → 201 CONFIRMED
- [ ] Đặt trùng khung giờ → 409
- [ ] Lễ tân tiếp nhận, bác sĩ khám, tạo và chốt hồ sơ, đính chính, hoàn tất
- [ ] Hủy lịch (khung giờ được trả lại)
- [ ] Bác sĩ nghỉ đột xuất → lịch bị gắn cờ, bệnh nhân nhận thông báo

**Demo lỗi (2,0 điểm)**
- [ ] Dừng Scheduling hoặc Patient (`docker compose stop ...`) khi đặt lịch → trả 503 rõ nghĩa, không treo
- [ ] Làm chậm Scheduling qua `/__fault` → 202 PENDING, bật lại thì tự thành CONFIRMED
- [ ] Bật lại service → hệ thống tự hội tụ, giải thích được vì sao phục hồi chậm hơn (breaker)
- [ ] Dừng RabbitMQ khi khai báo nghỉ → sự kiện không mất, phát lại khi hàng đợi chạy

**Vấn đáp (mỗi thành viên giải thích được cả các phần của người khác)**
- [ ] Vì sao chia 5 service như vậy; vì sao dùng orchestration thay vì choreography
- [ ] Vì sao có PENDING; "không biết kết quả" khác "thất bại" thế nào; cờ `sent`
- [ ] Hạn chót giữ giờ giải quyết khe hở gì
- [ ] Vì sao 409/422 không retry; vì sao breaker theo nhóm thao tác
- [ ] Outbox giải quyết gì; vì sao consumer phải idempotent; DLQ hoạt động ra sao
- [ ] Vì sao Gateway không chứa nghiệp vụ; phân quyền hai tầng
- [ ] Hạn chế của hệ thống (một node DB, một bản mỗi service, `/internal/*` không xác thực, chưa có CI, môi trường đo)
- [ ] Công cụ AI đã dùng ở đâu (đã khai báo trong báo cáo)

**Sản phẩm nộp**
- [ ] Báo cáo PDF ≥ 30 trang; mã nguồn trên Git; OpenAPI; Postman collection; slide ≤ 10 slide
