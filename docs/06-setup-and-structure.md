# 06. Cấu trúc dự án, cấu hình và thứ tự thực hiện

## 1. Cấu trúc thư mục

```
HealthHub/
├── docker-compose.yml        # ở GỐC repo: dựng cả server và client bằng một lệnh (14 container)
├── .env.example              # cổng, URL service, tham số timeout/retry/breaker
├── package.json              # chỉ chứa script ủy quyền vào server/ (seed, test:postman...)
├── README.md
├── docs/                     # 7 file thiết kế + yêu cầu đề bài (không vào image)
│
├── server/                   # TOÀN BỘ PHÍA SERVER
│   ├── package.json          # workspaces: shared, gateway, services/*; devDeps: newman, autocannon, @redocly/cli
│   ├── package-lock.json
│   ├── shared/               # hạ tầng dùng chung (KHÔNG có nghiệp vụ)
│   │   ├── app.js            # createApp(): correlation-id, /health, /docs, /__fault, xử lý lỗi
│   │   ├── http.js           # HTTP client: timeout, retry + backoff, circuit breaker
│   │   ├── bus.js            # RabbitMQ (và Redis cho chế độ lab); retry, DLQ
│   │   ├── db.js             # MongoDB (và kho trong bộ nhớ cùng giao diện cho chế độ lab)
│   │   └── errors.js, logger.js  # AppError / DependencyError; pino che dữ liệu nhạy cảm
│   ├── gateway/              # index.js, routes.config.js, Dockerfile
│   ├── services/
│   │   ├── identity-service/     # index.js, openapi.yaml, Dockerfile
│   │   ├── patient-service/
│   │   ├── scheduling-service/   # API + outbox publisher
│   │   ├── appointment-service/  # index.js (API), saga.js, worker.js
│   │   └── medical-record-service/
│   ├── postman/              # collection + environment
│   ├── tests/
│   │   ├── fault/            # kịch bản TN1–TN4
│   │   └── perf/             # đo nền autocannon
│   └── tools/                # seed.js, make-openapi.js, lab.js, run-all.sh
│
└── client/                   # GIAO DIỆN — React + Vite
    ├── package.json          # deps React riêng, cài độc lập với server
    ├── vite.config.js        # cổng 3000; proxy /api → api-gateway:8000 khi dev
    ├── index.html
    ├── Dockerfile            # build → nginx:alpine phát dist tĩnh
    └── src/
        ├── main.jsx
        ├── api.js            # điểm gọi Gateway duy nhất: gắn Bearer, tự refresh khi 401,
        │                     #   sinh Idempotency-Key, hiện error.code
        ├── auth/             # AuthContext, trang login/register, bảo vệ route theo vai trò
        ├── pages/            # appointments, slots, records, notifications, admin
        └── components/       # bảng, form, toast, thẻ trạng thái
```

Quy tắc:

- Mỗi service có `index.js`, `openapi.yaml`, `Dockerfile` riêng và **không import mã của service khác**.
- `shared/` chỉ chứa hạ tầng. Khi đóng gói, Dockerfile của từng service chỉ sao chép `shared/` và thư mục của chính service đó. Build context của mọi image đặt tại **gốc repo** (`context: .`, `dockerfile: server/services/<svc>/Dockerfile`), nên bên trong image giữ nguyên bố cục `server/shared`, `server/services/...` và `require` relative vẫn chạy đúng cả local lẫn container.
- Appointment tách hai container dùng chung một image và một DB: `appointment-service` (`ROLE=api`) và `appointment-worker` (`ROLE=worker`).
- `client/` **không** được import mã của `server/`; chỉ gọi qua Gateway. Cả hai cài package độc lập (`npm ci` trong `server/` và trong `client/`).
- `lab.js` và các nhánh Redis/bộ nhớ là tùy chọn, chỉ cần nếu muốn chạy không Docker. Nên ưu tiên chạy thật bằng Docker Compose.

## 2. Khung service dùng chung (`createApp`)

Mọi service khởi tạo bằng `createApp(tên, { db, openapiPath })`. Hàm này gắn sẵn, theo đúng thứ tự:

1. Đọc hoặc sinh `X-Correlation-Id`, tạo logger con mang `correlationId`, ghi một dòng log cho mỗi yêu cầu kèm thời gian xử lý.
2. Đọc `X-User-Id`, `X-User-Role`, `X-Subject-Id` do Gateway gắn vào `req.user`.
3. `GET /health` kiểm tra kết nối DB; `/docs` và `/openapi.json` phục vụ tài liệu.
4. `POST /__fault` (chỉ khi `FAULT_INJECTION=true`) để giả lập chậm hoặc lỗi.
5. Bộ xử lý lỗi cuối: `AppError` → JSON chuẩn, `11000` → 409, lỗi lạ → 500 + log, thêm `Retry-After` cho 503.

Mỗi service chỉ còn khai báo route nghiệp vụ.

## 3. Biến môi trường (`.env.example`)

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `*_SERVICE_URL`, `RABBITMQ_URL`, `MONGO_URL` | tên service trong mạng Docker | Địa chỉ các service, hàng đợi, DB. **Không viết cứng trong mã** |
| `ACCESS_TOKEN_TTL` | `15m` | Thời hạn access token |
| `RESILIENCE` | `on` | `off` tắt timeout/retry/breaker/đối soát (chỉ để đo "trước") |
| `GATEWAY_TIMEOUT_MS` | `10000` | Timeout của Gateway |
| `HOLD_DEADLINE_MS` | `8000` | Hạn chót yêu cầu giữ giờ |
| `HTTP_TIMEOUT_MS`, `HTTP_RETRIES` | theo từng lời gọi (bảng ở file 05) | Có thể cấu hình mặc định, ghi đè cho từng lời gọi |
| `CB_ERROR_PCT`, `CB_VOLUME`, `CB_RESET_MS` | `50`, `5`, `10000` | Ngưỡng mở, số yêu cầu tối thiểu, thời gian mở của breaker |
| `RECONCILE_BASE_MS` | `10000` | Khoảng kiểm tra lại đầu tiên khi đối soát gặp lỗi (nhân đôi mỗi lần, tối đa 5 phút) |
| `BUS_MAX_ATTEMPTS`, `BUS_RETRY_DELAY_MS` | `3`, `5000` | Số lần xử lý sự kiện trước khi vào DLQ, khoảng cách giữa các lần |
| `RATE_LIMIT_PER_MIN`, `LOGIN_RATE_LIMIT` | `100`, `10` | Giới hạn yêu cầu mỗi phút mỗi IP |
| `FAULT_INJECTION` | `false` | Bật `POST /__fault` |
| `HOLD_MODE` | `atomic` | `naive` chỉ dùng cho TN3 "trước" |
| `ROLE` | `api` | Appointment: `api` hoặc `worker` |

Khóa RS256 của Identity (riêng/công khai) cũng cần cấu hình: sinh một lần và mount vào container Identity, hoặc tạo khi khởi động. Chốt cách làm trong nhóm.

## 4. Docker Compose

| Container | Cổng ngoài | Phụ thuộc (`service_healthy`) | Healthcheck |
|---|---|---|---|
| `identity-db`, `patient-db`, `scheduling-db`, `appointment-db`, `medical-record-db` | không | không | `mongosh ping` |
| `rabbitmq` (3.13, có trang quản trị) | 15672 | không | `rabbitmq-diagnostics ping` |
| `identity-service` | không | identity-db | `GET /health` |
| `patient-service` | không | patient-db | `GET /health` |
| `scheduling-service` | không | scheduling-db, rabbitmq | `GET /health` |
| `appointment-service` (`ROLE=api`) | không | appointment-db, rabbitmq | `GET /health` |
| `appointment-worker` (`ROLE=worker`) | không | appointment-db, rabbitmq | cùng image |
| `medical-record-service` | không | medical-record-db | `GET /health` |
| `api-gateway` | **8000** | cả năm service healthy | `GET /health` |
| `web` | **3000** | api-gateway | không |

- Mạng `clinic-net`; mỗi MongoDB một volume riêng.
- Gateway chỉ khởi động khi cả năm service healthy.
- Dockerfile mỗi service: `node:22-alpine`, `npm ci --omit=dev`, chạy bằng user không phải root, có `HEALTHCHECK` gọi `/health`.
- Kiểm tra cấu hình: `docker compose config`.

Mẫu cấu hình Appointment (build context ở gốc repo, dockerfile trỏ vào `server/`):

```yaml
appointment-service:
  build:
    context: .
    dockerfile: server/services/appointment-service/Dockerfile
  environment:
    MONGO_URL: mongodb://appointment-db:27017/appointment
    PATIENT_SERVICE_URL: http://patient-service:3002
    SCHEDULING_SERVICE_URL: http://scheduling-service:3003
    RABBITMQ_URL: amqp://rabbitmq:5672
    HTTP_TIMEOUT_MS: 2000
    HTTP_RETRIES: 1
  depends_on:
    appointment-db: { condition: service_healthy }
    rabbitmq: { condition: service_healthy }
  healthcheck:
    test: ["CMD", "wget", "-qO-", "http://localhost:3004/health"]
```

Lệnh chạy:

```bash
cp .env.example .env
docker compose up --build -d     # từ GỐC repo: dựng và chạy 14 container
docker compose ps                # chờ tất cả healthy
npm ci && npm run seed           # seed.js nằm ở server/tools, script gốc ủy quyền vào server/
npm run test:postman             # chạy Newman
```

Phát triển client riêng (không cần chạy cả compose): `cd client && npm ci && npm run dev` — Vite dev server chạy ở 3000 và proxy `/api` sang `localhost:8000`.

## 5. Dữ liệu mẫu (`tools/seed.js`)

Gọi **API thật qua Gateway** (không ghi thẳng DB) để tạo: 3 chuyên khoa, 3 bác sĩ kèm tài khoản, 1 tài khoản lễ tân, lịch làm việc 08:00–12:00 trong 3 ngày tới cho mỗi bác sĩ (72 khung giờ 30 phút), 2 bệnh nhân đăng ký qua luồng saga. Đồng thời ghi file environment cho Postman (địa chỉ Gateway, mã bác sĩ). Chạy seed thành công cũng là smoke test cho cả hệ thống.

## 6. Quy ước khi viết code

- Khung giờ tính theo **giờ Việt Nam** khi lọc theo ngày.
- Mọi lỗi nghiệp vụ ném `AppError(status, code, message)`; mọi lỗi gọi service khác là `DependencyError`. Không tự `res.status(...).json(...)` rải rác.
- Mọi lời gọi liên service đi qua `shared/http.js`. Cấm gọi `fetch` trực tiếp.
- Mọi thay đổi trạng thái lịch đi qua `transition()`; mọi cập nhật có điều kiện trạng thái nằm trong câu lệnh update, không "đọc rồi ghi".
- Service chỉ tin header `X-User-*` do Gateway gắn; không đọc/verify token.
- Không log mật khẩu, token, chẩn đoán, triệu chứng, đơn thuốc.
- Đặt tên `code` lỗi bằng chữ hoa gạch dưới, thống nhất với bảng trong file 03.
- Mỗi service có tối thiểu 2 endpoint trả 4xx nghiệp vụ và có `GET /health`.

## 7. Thứ tự thực hiện gợi ý

Theo kế hoạch 8 tuần trong báo cáo giữa kỳ:

| Giai đoạn | Việc | Kiểm chứng |
|---|---|---|
| 1 | Khung 5 service + Gateway + Docker Compose, `/health`, `shared/app.js`, tệp OpenAPI, seed | `docker compose up` chạy toàn hệ thống |
| 2 | Luồng đặt lịch, hủy lịch, máy trạng thái; `shared/http.js` (timeout, retry); worker đối soát | Postman các request về đặt/hủy lịch |
| 3 | Hồ sơ khám, đính chính; RabbitMQ (outbox, consumer idempotent, DLQ); circuit breaker; JWT tại Gateway | Request hồ sơ, lịch nghỉ; DLQ hoạt động |
| 4 | Thử nghiệm lỗi TN1–TN4, đo số liệu; hoàn thiện báo cáo, slide; tập demo | Bảng số liệu trước/sau |

Gợi ý thứ tự trong từng giai đoạn: `shared/` trước, rồi Identity + Gateway (để có JWT), Patient, Scheduling, Appointment, Medical Record, cuối cùng worker và outbox.

## 8. Phân công (theo báo cáo)

| Thành viên | Phụ trách chính | Phụ trách cùng |
|---|---|---|
| Bùi Văn Hiệp | Appointment Service và hạ tầng tích hợp: máy trạng thái, saga đặt/hủy lịch, worker đối soát, consumer; Docker Compose; `shared/http.js` (timeout, retry, breaker) | TN1, TN4; tổng hợp và rà soát báo cáo |
| Thiều Minh Duy | Scheduling Service và Medical Record Service: lịch làm việc, sinh khung giờ, giữ/trả giờ, hạn chót, outbox; hồ sơ, đơn thuốc, chốt, đính chính, nhật ký truy cập | TN3; Postman collection và Newman |
| Lê Huy Hoàng | Identity, Patient, API Gateway: JWT RS256, đăng ký có bù trừ, hồ sơ hành chính; middleware Gateway; giao diện web | TN2, TN2b; slide và kịch bản demo |

Chú ý phụ thuộc giữa các phần: `shared/` do Hiệp và Hoàng dùng chung nên cần chốt giao diện (`createApp`, `http.call`, `bus`) sớm; Duy cần Identity/Gateway của Hoàng mới test được phân quyền.
