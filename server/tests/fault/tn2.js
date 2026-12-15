'use strict';

/**
 * TN2 — Patient Service ngừng hoạt động hoặc treo khi đang có tải đặt lịch (Mục 5.5, Bảng 5.4 trong báo cáo).
 *
 * Gửi đều RPS yêu cầu đặt lịch/giây trong DURATION_S giây qua API Gateway.
 * Từ FAULT_START_S đến FAULT_END_S, Patient Service gặp sự cố theo 2 biến thể:
 *   1. stop (Dừng hẳn): tiến trình bị dừng rồi khởi động lại (từ chối kết nối ECONNREFUSED)
 *   2. hang (Treo): vẫn nhận kết nối nhưng giữ HANG_DELAY_MS (15s) mới phản hồi (qua POST /__fault)
 *
 * Chế độ chạy:
 *   - Độc lập trên máy (mặc định): tự khởi tạo Gateway + Identity + Patient thật (FAULT_INJECTION=true) + HTTP client/circuit breaker thật.
 *     node server/tests/fault/tn2.js
 *   - Nhanh để kiểm tra khói (smoke test):
 *     node server/tests/fault/tn2.js --quick
 *   - Chỉ chạy 1 biến thể:
 *     node server/tests/fault/tn2.js --variant=hang
 *     node server/tests/fault/tn2.js --variant=stop
 */

const net = require('node:net');
const { once } = require('node:events');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const { newId } = require('../../shared/db');
const { createApp, DependencyError, E, h, requireRole } = require('../../shared/app');
const httpClient = require('../../shared/http');
const { createIdentityApp, ensureIndexesAndBootstrapAdmin } = require('../../services/identity-service');
const { createPatientApp, ensurePatientIndexes } = require('../../services/patient-service');
const { createGatewayApp, createJwksManager } = require('../../gateway');

function createMemoryDb() {
  const collections = new Map();

  function matchCondition(val, cond) {
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof RegExp)) {
      if ('$in' in cond) return cond.$in.some((item) => String(item) === String(val));
      if ('$gt' in cond) return val > cond.$gt;
      if ('$lte' in cond) return val <= cond.$lte;
      if ('$type' in cond && cond.$type === 'string') return typeof val === 'string';
    }
    return val === cond;
  }

  function matches(doc, filter = {}) {
    return Object.entries(filter).every(([k, v]) =>
      k === '$or' ? v.some((sub) => matches(doc, sub)) : matchCondition(doc[k], v)
    );
  }

  function getCol(name) {
    if (!collections.has(name)) {
      const docs = [];
      const indexes = [];

      function checkUnique(candidate, ignoreDoc = null) {
        for (const idx of indexes) {
          if (!idx.options.unique) continue;
          if (idx.options.partialFilterExpression && !matches(candidate, idx.options.partialFilterExpression)) continue;
          const fields = Object.keys(idx.spec);
          for (const existing of docs) {
            if (existing === ignoreDoc) continue;
            if (idx.options.partialFilterExpression && !matches(existing, idx.options.partialFilterExpression)) continue;
            if (fields.every((f) => existing[f] === candidate[f])) {
              const err = new Error(`E11000 duplicate key: ${name}`);
              err.code = 11000;
              err.keyPattern = idx.spec;
              throw err;
            }
          }
        }
      }

      collections.set(name, {
        async createIndex(spec, options = {}) {
          indexes.push({ spec, options });
        },
        async findOne(filter = {}) {
          const found = docs.find((d) => matches(d, filter));
          return found ? structuredClone(found) : null;
        },
        find(filter = {}) {
          let res = docs.filter((d) => matches(d, filter)).map((d) => structuredClone(d));
          const cursor = {
            sort() {
              return cursor;
            },
            limit(n) {
              res = res.slice(0, n);
              return cursor;
            },
            async toArray() {
              return res;
            },
          };
          return cursor;
        },
        async insertOne(doc) {
          const copy = structuredClone(doc);
          if (!copy._id) copy._id = newId();
          checkUnique(copy);
          docs.push(copy);
          return { insertedId: copy._id };
        },
        async deleteOne(filter = {}) {
          const idx = docs.findIndex((d) => matches(d, filter));
          if (idx === -1) return { deletedCount: 0 };
          docs.splice(idx, 1);
          return { deletedCount: 1 };
        },
        async updateOne(filter, update) {
          const target = docs.find((d) => matches(d, filter));
          if (!target) return { matchedCount: 0 };
          const next = structuredClone(target);
          if (update.$set) Object.assign(next, structuredClone(update.$set));
          if (update.$unset) for (const k of Object.keys(update.$unset)) delete next[k];
          checkUnique(next, target);
          for (const k of Object.keys(target)) delete target[k];
          Object.assign(target, next);
          return { matchedCount: 1 };
        },
        async updateMany(filter, update) {
          let count = 0;
          for (const target of docs) {
            if (!matches(target, filter)) continue;
            if (update.$set) Object.assign(target, structuredClone(update.$set));
            count += 1;
          }
          return { matchedCount: count };
        },
        async findOneAndUpdate(filter, update, options = {}) {
          const target = docs.find((d) => matches(d, filter));
          if (!target) return null;
          const before = structuredClone(target);
          const next = structuredClone(target);
          if (update.$set) Object.assign(next, structuredClone(update.$set));
          if (update.$unset) for (const k of Object.keys(update.$unset)) delete next[k];
          checkUnique(next, target);
          for (const k of Object.keys(target)) delete target[k];
          Object.assign(target, next);
          return options.returnDocument === 'after' ? structuredClone(target) : before;
        },
      });
    }
    return collections.get(name);
  }

  return {
    collection: getCol,
    ping: async () => true,
    close: async () => {},
  };
}

/**
 * Harness đặt lịch dùng đúng shared/http.js (timeout 1s, retry 1, breaker 'patient:get')
 * để đo chính xác tương tác Gateway -> Appointment -> Patient Service trong TN2.
 */
function createBookingHarnessApp({ db, patientServiceUrl }) {
  const app = createApp('appointment-service', { db });
  const appts = db.collection('appointments');

  app.post(
    '/appointments',
    requireRole('PATIENT', 'RECEPTIONIST'),
    h(async (req, res) => {
      const idemKey = req.header('idempotency-key');
      if (!idemKey) throw E.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Thiếu Idempotency-Key');

      const patientId = req.user.role === 'PATIENT' ? req.user.subjectId : req.body.patientId;
      const slotId = req.body.slotId;
      const apptId = newId();
      const nowIso = new Date().toISOString();

      await appts.insertOne({
        _id: apptId,
        idempotencyKey: `${req.user.id}:${idemKey}`,
        patientId,
        slotId,
        status: 'PENDING',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      try {
        // Bước 1 của Saga đặt lịch (Bảng 5.1): gọi Patient Service kiểm tra BR01 (timeout 1s, retry 1)
        const patient = await httpClient.call(patientServiceUrl, `/internal/patients/${patientId}`, {
          service: 'patient-service',
          breaker: 'patient:get',
          method: 'GET',
          timeoutMs: 1000,
          retries: 1,
        });

        if (patient.status !== 'ACTIVE') {
          await appts.updateOne({ _id: apptId }, { $set: { status: 'FAILED', failureReason: 'PATIENT_INACTIVE' } });
          throw E.unprocessable('PATIENT_INACTIVE', 'Bệnh nhân không ở trạng thái ACTIVE');
        }

        await appts.updateOne({ _id: apptId }, { $set: { status: 'CONFIRMED', updatedAt: new Date().toISOString() } });
        return res.status(201).json({ id: apptId, slotId, patientId, status: 'CONFIRMED' });
      } catch (err) {
        if (err instanceof DependencyError || err.status) {
          await appts.updateOne(
            { _id: apptId },
            { $set: { status: 'FAILED', failureReason: err.code || 'UPSTREAM_ERROR' } }
          );
        }
        throw err;
      }
    })
  );

  return app;
}

function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(sortedValues.length - 1, Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1));
  return sortedValues[idx];
}

async function getFreePort() {
  const s = net.createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

async function runWorkerTrial({ variant, config }) {
  const identityDb = createMemoryDb();
  const patientDb = createMemoryDb();
  const appointmentDb = createMemoryDb();
  await ensurePatientIndexes(patientDb);
  await appointmentDb.collection('appointments').createIndex({ idempotencyKey: 1 }, { unique: true });

  const patientPort = await getFreePort();
  const patientUrl = `http://127.0.0.1:${patientPort}`;

  let patientApp = createPatientApp({ db: patientDb });
  let ptServer = patientApp.listen(patientPort, '127.0.0.1');
  await once(ptServer, 'listening');

  const identityApp = createIdentityApp({ db: identityDb, patientServiceUrl: patientUrl });
  await ensureIndexesAndBootstrapAdmin(identityDb, identityApp.logger);
  const idServer = identityApp.listen(0, '127.0.0.1');
  await once(idServer, 'listening');
  const idUrl = `http://127.0.0.1:${idServer.address().port}`;

  const apptApp = createBookingHarnessApp({ db: appointmentDb, patientServiceUrl: patientUrl });
  const apptServer = apptApp.listen(0, '127.0.0.1');
  await once(apptServer, 'listening');
  const apptUrl = `http://127.0.0.1:${apptServer.address().port}`;

  const jwksManager = createJwksManager(idUrl);
  await jwksManager.fetchJwksOnce();

  const gatewayApp = createGatewayApp({
    jwksManager,
    gatewayTimeoutMs: config.gatewayTimeoutMs,
    rateLimitPerMin: 100000,
    loginRateLimit: 1000,
    serviceUrls: {
      identity: idUrl,
      patient: patientUrl,
      scheduling: 'http://127.0.0.1:59993',
      appointment: apptUrl,
      medicalRecord: 'http://127.0.0.1:59995',
    },
  });
  const gwServer = gatewayApp.listen(0, '127.0.0.1');
  await once(gwServer, 'listening');
  const gwUrl = `http://127.0.0.1:${gwServer.address().port}`;

  try {
    // Đăng ký 1 bệnh nhân thật qua Gateway để lấy JWT đặt lịch
    const regRes = await fetch(`${gwUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'tn2.patient@healthhub.vn',
        password: 'Password123',
        fullName: 'Bệnh Nhân Đo Tải TN2',
        phone: '0944556677',
      }),
    });
    const regBody = await regRes.json();
    const accessToken = regBody.accessToken;

    const totalRequests = config.rps * config.durationSec;
    const intervalMs = 1000 / config.rps;
    const records = [];
    let inFlight = 0;
    let maxInFlightDuringOutage = 0;

    const benchStart = performance.now();

    // Hẹn giờ gây sự cố ở FAULT_START_S và khôi phục ở FAULT_END_S
    const faultStartTimer = setTimeout(async () => {
      if (variant === 'hang') {
        await fetch(`${patientUrl}/__fault`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            delayMs: config.hangDelayMs,
            match: '^/internal/patients',
          }),
        });
      } else if (variant === 'stop' && ptServer) {
        ptServer.closeAllConnections();
        await new Promise((r) => ptServer.close(r));
        ptServer = null;
      }
    }, config.faultStartSec * 1000);

    let faultEndedAtMs = null;
    const faultEndTimer = setTimeout(async () => {
      if (variant === 'hang') {
        await fetch(`${patientUrl}/__fault`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ clear: true }),
        });
      } else if (variant === 'stop' && !ptServer) {
        patientApp = createPatientApp({ db: patientDb });
        ptServer = patientApp.listen(patientPort, '127.0.0.1');
        await once(ptServer, 'listening');
      }
      faultEndedAtMs = performance.now();
    }, config.faultEndSec * 1000);

    const inflightPromises = [];
    for (let i = 0; i < totalRequests; i += 1) {
      const targetSendMs = i * intervalMs;
      const elapsed = performance.now() - benchStart;
      if (targetSendMs > elapsed) {
        await new Promise((r) => setTimeout(r, targetSendMs - elapsed));
      }

      const sentAtMs = performance.now();
      const sentSec = (sentAtMs - benchStart) / 1000;
      const slotId = newId();
      const idempotencyKey = crypto.randomUUID();

      inFlight += 1;
      if (sentSec >= config.faultStartSec + 0.5 && sentSec <= config.faultEndSec) {
        if (inFlight > maxInFlightDuringOutage) maxInFlightDuringOutage = inFlight;
      }

      const p = fetch(`${gwUrl}/api/appointments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Idempotency-Key': idempotencyKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ slotId }),
      })
        .then((res) => ({ status: res.status }))
        .catch(() => ({ status: 599 }))
        .then(({ status }) => {
          const doneAtMs = performance.now();
          inFlight -= 1;
          records.push({
            slotId,
            sentAtMs,
            sentSec,
            latencyMs: doneAtMs - sentAtMs,
            status,
          });
        });

      inflightPromises.push(p);
    }

    await Promise.all(inflightPromises);
    clearTimeout(faultStartTimer);
    clearTimeout(faultEndTimer);

    // Chờ thêm một nhịp để các lời gọi bị treo hoàn tất ghi DB (phát hiện lịch "ma" nếu có)
    if (variant === 'hang') {
      await new Promise((r) => setTimeout(r, Math.min(config.hangDelayMs + 500, 6000)));
    }

    const allConfirmedInDb = await appointmentDb
      .collection('appointments')
      .find({ status: 'CONFIRMED' })
      .limit(10000)
      .toArray();
    const confirmedSlots = new Set(allConfirmedInDb.map((d) => d.slotId));

    const succeeded = records.filter((r) => r.status === 201).length;
    const count503 = records.filter((r) => r.status === 503).length;
    const count504 = records.filter((r) => r.status === 504).length;

    // Lịch "ma": client nhận lỗi (503/504) nhưng lịch hẹn cho slot đó cuối cùng vẫn thành CONFIRMED trong DB
    const ghostCount = records.filter((r) => r.status >= 500 && confirmedSlots.has(r.slotId)).length;

    const outageLatencies = records
      .filter((r) => r.sentSec >= config.faultStartSec + 1 && r.sentSec <= config.faultEndSec)
      .map((r) => r.latencyMs)
      .sort((a, b) => a - b);

    const p50Ms = percentile(outageLatencies, 50);
    const p95Ms = percentile(outageLatencies, 95);

    let recoverySec = 0;
    if (faultEndedAtMs !== null) {
      const firstRecovered = records
        .filter((r) => r.sentAtMs >= faultEndedAtMs && r.status === 201)
        .sort((a, b) => a.sentAtMs - b.sentAtMs)[0];
      recoverySec = firstRecovered ? Math.max(0, (firstRecovered.sentAtMs - faultEndedAtMs) / 1000) : config.durationSec - config.faultEndSec;
    }

    const errParts = [];
    if (count503 > 0) errParts.push(`${count503} x 503`);
    if (count504 > 0) errParts.push(`${count504} x 504`);

    return {
      totalAndSuccess: `${records.length} / ${succeeded}`,
      errors: errParts.join(', ') || '0',
      p50: `${p50Ms.toFixed(1)} ms`,
      p95: `${p95Ms.toFixed(1)} ms`,
      maxInFlight: String(maxInFlightDuringOutage),
      ghostAppointments: String(ghostCount),
      recoveryTime: `${recoverySec.toFixed(1)} s`,
    };
  } finally {
    jwksManager.stop();
    gatewayApp.closeAgents();
    if (ptServer) {
      ptServer.closeAllConnections();
      await new Promise((r) => ptServer.close(r));
    }
    gwServer.closeAllConnections();
    apptServer.closeAllConnections();
    idServer.closeAllConnections();
    await new Promise((r) => gwServer.close(r));
    await new Promise((r) => apptServer.close(r));
    await new Promise((r) => idServer.close(r));
  }
}

function spawnTrial(variant, resilienceValue, isQuick) {
  const out = execFileSync(
    process.execPath,
    [__filename, `--worker=${variant}`, ...(isQuick ? ['--quick'] : [])],
    {
      env: {
        ...process.env,
        RESILIENCE: resilienceValue,
        FAULT_INJECTION: 'true',
        LOG_LEVEL: process.env.VERBOSE ? 'info' : 'silent',
        ...(isQuick ? { CB_RESET_MS: '3000' } : {}),
      },
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    }
  );
  const markerLine = out
    .trim()
    .split('\n')
    .find((line) => line.startsWith('__TN2_JSON__:'));
  if (!markerLine) {
    throw new Error(`Worker output missing JSON result:\n${out}`);
  }
  return JSON.parse(markerLine.slice('__TN2_JSON__:'.length));
}

async function main() {
  const isQuick = process.argv.includes('--quick');
  const config = isQuick
    ? {
        rps: Number(process.env.RPS) || 10,
        durationSec: Number(process.env.DURATION_S) || 12,
        faultStartSec: Number(process.env.FAULT_START_S) || 2,
        faultEndSec: Number(process.env.FAULT_END_S) || 7,
        hangDelayMs: Number(process.env.HANG_DELAY_MS) || 4500,
        gatewayTimeoutMs: Number(process.env.GATEWAY_TIMEOUT_MS) || 3000,
      }
    : {
        rps: Number(process.env.RPS) || 20,
        durationSec: Number(process.env.DURATION_S) || 40,
        faultStartSec: Number(process.env.FAULT_START_S) || 5,
        faultEndSec: Number(process.env.FAULT_END_S) || 25,
        hangDelayMs: Number(process.env.HANG_DELAY_MS) || 15000,
        gatewayTimeoutMs: Number(process.env.GATEWAY_TIMEOUT_MS) || 10000,
      };

  const workerArg = process.argv.find((a) => a.startsWith('--worker='));
  if (workerArg) {
    const variant = workerArg.split('=')[1];
    const result = await runWorkerTrial({ variant, config });
    process.stdout.write(`__TN2_JSON__:${JSON.stringify(result)}\n`);
    return;
  }

  const variantArg = process.argv.find((a) => a.startsWith('--variant='));
  const selectedVariant = variantArg ? variantArg.split('=')[1] : 'both';

  console.log(
    `=== ĐANG CHẠY THỬ NGHIỆM TN2 (${isQuick ? 'CHẾ ĐỘ NHANH --quick' : 'CHUẨN BÁO CÁO 40s @ 20 req/s'}) ===\n`
  );

  const results = {};
  if (selectedVariant === 'both' || selectedVariant === 'stop') {
    console.log('-> Đang đo biến thể DỪNG HẲN (Trước: RESILIENCE=off)...');
    results.stopBefore = spawnTrial('stop', 'off', isQuick);
    console.log('-> Đang đo biến thể DỪNG HẲN (Sau: RESILIENCE=on)...');
    results.stopAfter = spawnTrial('stop', 'on', isQuick);
  }
  if (selectedVariant === 'both' || selectedVariant === 'hang') {
    console.log('-> Đang đo biến thể TREO (Trước: RESILIENCE=off)...');
    results.hangBefore = spawnTrial('hang', 'off', isQuick);
    console.log('-> Đang đo biến thể TREO (Sau: RESILIENCE=on)...');
    results.hangAfter = spawnTrial('hang', 'on', isQuick);
  }

  console.log('\n=== KẾT QUẢ THỬ NGHIỆM TN2 (Đối chiếu Bảng 5.4) ===\n');
  const metrics = [
    ['Tổng yêu cầu / thành công', 'totalAndSuccess'],
    ['Lỗi trả về', 'errors'],
    ['Độ trễ trung vị (p50) khi sự cố', 'p50'],
    ['Độ trễ p95 khi sự cố', 'p95'],
    ['Yêu cầu đang chờ tối đa', 'maxInFlight'],
    ['Lịch "ma"', 'ghostAppointments'],
    ['Thời gian phục hồi sau khi Patient trở lại', 'recoveryTime'],
  ];

  if (selectedVariant === 'both') {
    console.log('| Chỉ số | Dừng – trước | Dừng – sau | Treo – trước | Treo – sau |');
    console.log('| --- | --- | --- | --- | --- |');
    for (const [label, key] of metrics) {
      console.log(
        `| ${label} | ${results.stopBefore[key]} | ${results.stopAfter[key]} | ${results.hangBefore[key]} | ${results.hangAfter[key]} |`
      );
    }
  } else {
    const b = selectedVariant === 'stop' ? results.stopBefore : results.hangBefore;
    const a = selectedVariant === 'stop' ? results.stopAfter : results.hangAfter;
    console.log(`| Chỉ số | ${selectedVariant} – trước | ${selectedVariant} – sau |`);
    console.log('| --- | --- | --- |');
    for (const [label, key] of metrics) {
      console.log(`| ${label} | ${b[key]} | ${a[key]} |`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
