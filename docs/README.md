# Hệ thống đặt lịch khám và quản lý hồ sơ y tế (Microservices)

Bộ tài liệu này tổng hợp từ báo cáo giữa kỳ và cuối kỳ của nhóm 15, dùng làm **tài liệu tham chiếu khi viết code**. Khi có mâu thuẫn, ưu tiên báo cáo cuối kỳ.

## Tóm tắt hệ thống

Phòng khám cho phép bệnh nhân đặt lịch theo khung giờ của bác sĩ, lễ tân tiếp nhận, bác sĩ khám và lập hồ sơ, quản trị viên quản lý tài khoản. Trọng tâm của đề tài là **hành vi của hệ thống khi một service chết hoặc chậm**: timeout, retry, circuit breaker, saga có trạng thái PENDING và đối soát, outbox, consumer idempotent, DLQ.

| Thành phần | Cổng | Dữ liệu | Vai trò |
|---|---|---|---|
| API Gateway | 8000 | không có | Điểm vào duy nhất: định tuyến, JWT, kiểm vai trò, rate limit |
| Identity Service | 3001 | `accounts`, `refresh_tokens` | Đăng ký, đăng nhập, cấp JWT |
| Patient Service | 3002 | `patients` | Hồ sơ hành chính bệnh nhân |
| Scheduling Service | 3003 | `specialties`, `doctors`, `work_schedules`, `leaves`, `slots` | Lịch làm việc, khung giờ, giữ/trả giờ, lịch nghỉ |
| Appointment Service (+ worker) | 3004 | `appointments`, `notifications`, `processed_events` | Vòng đời lịch hẹn, saga đặt/hủy lịch |
| Medical Record Service | 3005 | `records`, `addenda`, `access_logs` | Hồ sơ khám, chốt, đính chính |
| RabbitMQ | 5672 / 15672 | hàng đợi | Sự kiện bác sĩ nghỉ đột xuất |
| Web | 3000 | không có | Giao diện HTML/JS tối giản |

## Danh sách tài liệu

| File | Nội dung | Đọc khi |
|---|---|---|
| [01-tech-stack.md](01-tech-stack.md) | Công nghệ, thư viện, kỹ thuật và pattern cần dùng | Trước khi cài đặt |
| [02-architecture.md](02-architecture.md) | Kiến trúc, trách nhiệm service, giao tiếp, Gateway, bảo mật | Trước khi chia việc |
| [03-api-spec.md](03-api-spec.md) | Quy ước REST, mã lỗi, toàn bộ endpoint | Khi viết route và OpenAPI |
| [04-data-model.md](04-data-model.md) | Collection, chỉ mục duy nhất, máy trạng thái | Khi viết tầng dữ liệu |
| [05-reliability-and-flows.md](05-reliability-and-flows.md) | Timeout, retry, circuit breaker, saga, outbox, consumer | Khi viết `shared/http.js`, saga, worker |
| [06-setup-and-structure.md](06-setup-and-structure.md) | Cấu trúc thư mục, biến môi trường, Docker, thứ tự làm, phân công | Ngay khi bắt đầu |
| [07-testing.md](07-testing.md) | Postman, thử nghiệm lỗi TN1–TN4, đo nền, checklist demo | Khi kiểm thử và chuẩn bị bảo vệ |

## Checklist theo đề bài (8 yêu cầu bắt buộc)

- [ ] 1. Nghiệp vụ: 10 quy tắc BR01–BR10 (xem `02-architecture.md`, `03-api-spec.md`)
- [ ] 2. Phân rã service: 5 service, mỗi service một MongoDB riêng (yêu cầu tối thiểu với nhóm 3 người: 3)
- [ ] 3. REST + OpenAPI: mỗi service ≥ 4 endpoint, có 4xx nghiệp vụ, có `openapi.yaml`
- [ ] 4. API Gateway: chỉ định tuyến và áp chính sách, không chứa luật nghiệp vụ
- [ ] 5. Giao tiếp tin cậy: timeout + retry cho mọi lời gọi, phân biệt 4xx và 503/504, URL từ biến môi trường, `GET /health`
- [ ] 6. Luồng nhiều bước: saga đặt lịch (PENDING), hủy lịch (CANCELLING), đăng ký (PENDING_PROFILE)
- [ ] 7. Container: Dockerfile từng service + `docker compose up`
- [ ] 8. Postman ≥ 10 request (cả thành công và lỗi nghiệp vụ) + ≥ 2 kịch bản lỗi có số liệu trước/sau

Điểm cộng: RabbitMQ + consumer idempotent + DLQ (+0,5), JWT tại Gateway (+0,25), Circuit breaker (+0,25), CI hoặc log tập trung (+0,25, chưa làm).

## Nhắc việc ngoài code

- Khai báo việc dùng công cụ AI (nếu có) trong báo cáo, theo mục 6 của đề.
- Xuất báo cáo sang PDF (≥ 30 trang), slide tối đa 10 slide, mã nguồn trên Git.
- Hệ thống phải chạy được trên máy của nhóm khi bảo vệ, demo trực tiếp là bắt buộc.
- Mọi thành viên phải giải thích được phần mình phụ trách và các phần mã khác của nhóm.
