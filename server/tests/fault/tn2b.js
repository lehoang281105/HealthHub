'use strict';

/**
 * TN2b — Đăng ký tài khoản khi Patient Service đang dừng (Mục 5.5, Bảng 5.5 trong báo cáo).
 *
 * Chạy tự động cả 2 cấu hình trên cùng mã nguồn (mỗi pha một tiến trình con độc lập để cô lập biến môi trường & breaker):
 *   - Trước: RESILIENCE=off (tạo tài khoản ACTIVE ngay, không bù trừ, không đối soát -> sinh tài khoản mồ côi)
 *   - Sau:   RESILIENCE=on  (tạo tài khoản PENDING_PROFILE -> trả 202 -> chặn login 403 -> tự đối soát khi Patient sống lại)
 *
 * Cách chạy:
 *   node server/tests/fault/tn2b.js
 */

const net = require('node:net');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const { createDb, newId } = require('../../shared/db');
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

async function resolveDbs(tag) {
  const mongoBase = process.env.MONGO_BASE_URL;
  if (mongoBase) {
    const suffix = `${tag}_${Date.now()}`;
    const identityDb = createDb(`${mongoBase}/tn2b_id_${suffix}`);
    const patientDb = createDb(`${mongoBase}/tn2b_pt_${suffix}`);
    await identityDb.connect();
    await patientDb.connect();
    return {
      identityDb,
      patientDb,
      cleanup: async () => {
        await identityDb.getDb().dropDatabase();
        await patientDb.getDb().dropDatabase();
        await identityDb.close();
        await patientDb.close();
      },
    };
  }
  return {
    identityDb: createMemoryDb(),
    patientDb: createMemoryDb(),
    cleanup: async () => {},
  };
}

async function getFreePort() {
  const s = net.createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

async function callJson(url, opts = {}) {
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body ? { 'content-type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function runSingleTrial(mode) {
  const { identityDb, patientDb, cleanup } = await resolveDbs(mode);
  await ensurePatientIndexes(patientDb);

  // Patient Service bắt đầu ở trạng thái DỪNG (chưa lắng nghe trên cổng này)
  const patientPort = await getFreePort();
  const patientUrl = `http://127.0.0.1:${patientPort}`;

  const identityApp = createIdentityApp({ db: identityDb, patientServiceUrl: patientUrl });
  await ensureIndexesAndBootstrapAdmin(identityDb, identityApp.logger);
  identityApp.startReconciler(500);
  const idServer = identityApp.listen(0, '127.0.0.1');
  await once(idServer, 'listening');
  const idUrl = `http://127.0.0.1:${idServer.address().port}`;

  const jwksManager = createJwksManager(idUrl);
  await jwksManager.fetchJwksOnce();
  const gatewayApp = createGatewayApp({
    jwksManager,
    loginRateLimit: 200,
    rateLimitPerMin: 500,
    serviceUrls: {
      identity: idUrl,
      patient: patientUrl,
      scheduling: 'http://127.0.0.1:59993',
      appointment: 'http://127.0.0.1:59994',
      medicalRecord: 'http://127.0.0.1:59995',
    },
  });
  const gwServer = gatewayApp.listen(0, '127.0.0.1');
  await once(gwServer, 'listening');
  const gwUrl = `http://127.0.0.1:${gwServer.address().port}`;

  let ptServer = null;
  try {
    const email = `tn2b.${mode}@healthhub.vn`;
    const payload = {
      email,
      password: 'Password123',
      fullName: 'Nguyễn Minh Hoàng',
      phone: '0933445566',
    };

    // 1. Đăng ký qua Gateway khi Patient Service đang dừng
    const reg = await callJson(`${gwUrl}/api/auth/register`, { method: 'POST', body: payload });
    const registerResult =
      reg.status === 202
        ? `202 ${reg.body.account.status}`
        : `${reg.status} ${reg.body?.error?.code || ''}`.trim();

    // 2. Thử đăng nhập ngay khi Patient vẫn còn đang dừng
    const loginDuringOutage = await callJson(`${gwUrl}/api/auth/login`, {
      method: 'POST',
      body: { email, password: 'Password123' },
    });
    let loginOutageSummary;
    if (loginDuringOutage.status === 200) {
      const hasProfile = Boolean(loginDuringOutage.body.account.subjectId);
      loginOutageSummary = hasProfile ? '200 (có hồ sơ)' : '200 (đăng nhập được dù chưa có hồ sơ BN)';
    } else {
      loginOutageSummary = `${loginDuringOutage.status} ${loginDuringOutage.body?.error?.code || ''}`.trim();
    }

    // 3. Khởi động lại Patient Service và đo thời gian hội tụ
    const patientApp = createPatientApp({ db: patientDb });
    ptServer = patientApp.listen(patientPort, '127.0.0.1');
    await once(ptServer, 'listening');
    const recoveredAt = performance.now();

    let convergedSec = null;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const checkLogin = await callJson(`${gwUrl}/api/auth/login`, {
        method: 'POST',
        body: { email, password: 'Password123' },
      });
      if (checkLogin.status === 200 && checkLogin.body.account.subjectId) {
        const me = await callJson(`${gwUrl}/api/patients/me`, {
          headers: { Authorization: `Bearer ${checkLogin.body.accessToken}` },
        });
        if (me.status === 200) {
          convergedSec = ((performance.now() - recoveredAt) / 1000).toFixed(2);
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    const profileAfterRecovery = convergedSec
      ? `Có, sau ${convergedSec} s`
      : 'Không bao giờ (tài khoản mồ côi)';

    // 4. Thử đăng ký lại bằng cùng email
    const reregister = await callJson(`${gwUrl}/api/auth/register`, { method: 'POST', body: payload });
    const reregisterCode = `${reregister.status} ${reregister.body?.error?.code || ''}`.trim();
    const reregisterSummary = convergedSec
      ? `${reregisterCode} (đúng: tài khoản đã hoạt động)`
      : `${reregisterCode} (bị kẹt tài khoản mồ côi)`;

    return {
      registerResult,
      loginOutageSummary,
      profileAfterRecovery,
      reregisterSummary,
    };
  } finally {
    identityApp.stopReconciler();
    jwksManager.stop();
    gatewayApp.closeAgents();
    if (ptServer) {
      ptServer.closeAllConnections();
      await new Promise((r) => ptServer.close(r));
    }
    gwServer.closeAllConnections();
    idServer.closeAllConnections();
    await new Promise((r) => gwServer.close(r));
    await new Promise((r) => idServer.close(r));
    await cleanup();
  }
}

function spawnTrial(resilienceValue) {
  const out = execFileSync(process.execPath, [__filename, `--worker=${resilienceValue}`], {
    env: {
      ...process.env,
      RESILIENCE: resilienceValue,
      LOG_LEVEL: process.env.VERBOSE ? 'info' : 'silent',
      IDENTITY_RECONCILE_BASE_MS: process.env.IDENTITY_RECONCILE_BASE_MS || '1500',
    },
    encoding: 'utf8',
  });
  const markerLine = out
    .trim()
    .split('\n')
    .find((line) => line.startsWith('__TN2B_JSON__:'));
  if (!markerLine) {
    throw new Error(`Worker output missing JSON result:\n${out}`);
  }
  return JSON.parse(markerLine.slice('__TN2B_JSON__:'.length));
}

async function main() {
  const workerArg = process.argv.find((a) => a.startsWith('--worker='));
  if (workerArg) {
    const mode = workerArg.split('=')[1];
    const result = await runSingleTrial(mode);
    process.stdout.write(`__TN2B_JSON__:${JSON.stringify(result)}\n`);
    return;
  }

  console.log('=== ĐANG CHẠY THỬ NGHIỆM TN2b: ĐĂNG KÝ TÀI KHOẢN KHI PATIENT SERVICE DỪNG ===\n');
  const before = spawnTrial('off');
  const after = spawnTrial('on');

  const rows = [
    ['Phản hồi khi đăng ký', before.registerResult, after.registerResult],
    ['Đăng nhập khi Patient còn dừng', before.loginOutageSummary, after.loginOutageSummary],
    ['Có hồ sơ sau khi Patient chạy lại', before.profileAfterRecovery, after.profileAfterRecovery],
    ['Người dùng đăng ký lại', before.reregisterSummary, after.reregisterSummary],
  ];

  console.log('| Chỉ số | Trước (RESILIENCE=off) | Sau (PENDING_PROFILE + đối soát) |');
  console.log('| --- | --- | --- |');
  for (const [metric, colBefore, colAfter] of rows) {
    console.log(`| ${metric} | ${colBefore} | ${colAfter} |`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
