'use strict';

/**
 * TN3 — Thử nghiệm đặt trùng khung giờ dưới tải đồng thời cao (BR03)
 *
 * Kịch bản (docs/07-testing.md):
 *   - 50 yêu cầu đặt đồng thời vào CÙNG một khung giờ, lặp 5 lần.
 *   - Chạy lần lượt ở 2 chế độ của Scheduling Service:
 *       1. TRƯỚC: HOLD_MODE=naive  (đọc status === AVAILABLE rồi mới updateOne -> race condition)
 *       2. SAU:   HOLD_MODE=atomic (findOneAndUpdate có điều kiện status: 'AVAILABLE' -> nguyên tử)
 *   - Thu thập và in bảng so sánh:
 *       + Phân bố mã HTTP trả về (201 / 409 / khác)
 *       + Số lịch ở trạng thái CONFIRMED trên cùng khung giờ (ở atomic PHẢI đúng bằng 1 ở cả 5 vòng)
 *
 * Cách chạy:
 *   node server/tests/fault/tn3.js                 # Full E2E qua API Gateway (cần Q3 saga đặt lịch)
 *   node server/tests/fault/tn3.js --direct-hold   # Bắn trực tiếp vào /internal/slots/:id/hold trong container
 *                                                  # (dùng được ngay cả khi Appointment chưa merge Q3)
 */

const crypto = require('node:crypto');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const GATEWAY_URL = (
  process.env.GATEWAY_URL || `http://localhost:${process.env.GATEWAY_PORT || 8000}`
).replace(/\/$/, '');

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@healthhub.vn').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin1234';

const CONCURRENCY = Number(process.env.TN3_CONCURRENCY) || 50;
const ROUNDS = Number(process.env.TN3_ROUNDS) || 5;
const DIRECT_HOLD = process.argv.includes('--direct-hold');
const SKIP_DOCKER = process.argv.includes('--no-docker');

function futureDateVN(daysAhead) {
  const vnNowMs = Date.now() + 7 * 3600 * 1000 + daysAhead * 86400 * 1000;
  return new Date(vnNowMs).toISOString().slice(0, 10);
}

async function api(method, apiPath, { token, body, headers: extraHeaders } = {}) {
  const headers = { accept: 'application/json', ...extraHeaders };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const res = await fetch(`${GATEWAY_URL}${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

async function waitForGatewayReady(maxWaitMs = 30000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const r = await api('GET', '/health');
      if (
        r.status === 200 &&
        r.body?.jwks === 'UP' &&
        r.body?.services?.scheduling === 'UP' &&
        (DIRECT_HOLD || r.body?.services?.appointment === 'UP')
      ) {
        return;
      }
    } catch {
      // Đang chờ container khởi động lại
    }
    await sleep(800);
  }
  throw new Error('Hệ thống chưa sẵn sàng (kiểm tra `docker compose ps`)');
}

function switchHoldMode(mode) {
  if (SKIP_DOCKER) {
    console.log(`[tn3] --no-docker: bỏ qua khởi động lại container (giả định HOLD_MODE=${mode})`);
    return;
  }
  console.log(`\n[tn3] Đang khởi động lại scheduling-service với HOLD_MODE=${mode}...`);
  execFileSync('docker', ['compose', 'up', '-d', '--force-recreate', 'scheduling-service'], {
    cwd: REPO_ROOT,
    env: { ...process.env, HOLD_MODE: mode },
    stdio: 'inherit',
  });
}

async function prepareActorsAndSlots(modeLabel) {
  const loginAdmin = await api('POST', '/api/auth/login', {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  if (loginAdmin.status !== 200) {
    throw new Error(`Đăng nhập ADMIN thất bại (${loginAdmin.status}): ${JSON.stringify(loginAdmin.body)}`);
  }
  const adminToken = loginAdmin.body.accessToken;

  // Chuyên khoa + bác sĩ riêng cho đợt đo này để không đụng lịch cũ
  const tag = `${modeLabel}-${Date.now().toString().slice(-6)}`;
  const specRes = await api('POST', '/api/specialties', {
    token: adminToken,
    body: { name: `TN3 ${tag}` },
  });
  if (specRes.status !== 201) {
    throw new Error(`Tạo chuyên khoa TN3 thất bại (${specRes.status}): ${JSON.stringify(specRes.body)}`);
  }

  const docRes = await api('POST', '/api/doctors', {
    token: adminToken,
    body: { name: `BS TN3 ${tag}`, specialtyId: specRes.body.id },
  });
  if (docRes.status !== 201) {
    throw new Error(`Tạo bác sĩ TN3 thất bại (${docRes.status}): ${JSON.stringify(docRes.body)}`);
  }
  const doctorId = docRes.body.id;

  // Sinh ít nhất ROUNDS khung giờ (08:00 -> 13:00 = 10 khung 30 phút)
  const date = futureDateVN(5);
  const schRes = await api('POST', `/api/doctors/${doctorId}/schedules`, {
    token: adminToken,
    body: { date, startTime: '08:00', endTime: '13:00' },
  });
  if (schRes.status !== 201) {
    throw new Error(`Tạo lịch làm việc TN3 thất bại (${schRes.status}): ${JSON.stringify(schRes.body)}`);
  }

  const slotsRes = await api('GET', `/api/doctors/${doctorId}/slots?date=${date}`, { token: adminToken });
  if (slotsRes.status !== 200 || !Array.isArray(slotsRes.body) || slotsRes.body.length < ROUNDS) {
    throw new Error(`Không đủ khung giờ trống cho ${ROUNDS} vòng thử nghiệm`);
  }

  if (DIRECT_HOLD) {
    return { adminToken, doctorId, date, slots: slotsRes.body.slice(0, ROUNDS) };
  }

  // Chuẩn bị lễ tân + 1 bệnh nhân ACTIVE để bắn 50 yêu cầu đặt lịch đồng thời
  const recepEmail = `tn3.recep.${Date.now()}@healthhub.vn`;
  const recepPassword = 'Recep1234';
  await api('POST', '/api/accounts', {
    token: adminToken,
    body: { email: recepEmail, password: recepPassword, role: 'RECEPTIONIST', fullName: 'Lễ tân TN3' },
  });
  const recepLogin = await api('POST', '/api/auth/login', {
    body: { email: recepEmail, password: recepPassword },
  });
  if (recepLogin.status !== 200) {
    throw new Error(`Đăng nhập lễ tân TN3 thất bại (${recepLogin.status})`);
  }
  const bookingToken = recepLogin.body.accessToken;

  const phone = `09${String(Math.floor(10000000 + Math.random() * 89999999))}`;
  const patRes = await api('POST', '/api/patients', {
    token: bookingToken,
    body: { fullName: 'Bệnh nhân TN3', phone },
  });
  if (patRes.status !== 201) {
    throw new Error(`Tạo bệnh nhân TN3 thất bại (${patRes.status}): ${JSON.stringify(patRes.body)}`);
  }

  return {
    adminToken,
    bookingToken,
    patientId: patRes.body.id,
    doctorId,
    date,
    slots: slotsRes.body.slice(0, ROUNDS),
  };
}

function runDirectHoldInContainer(slotId, concurrency) {
  const inlineScript = `
    (async () => {
      const slotId = ${JSON.stringify(slotId)};
      const n = ${Number(concurrency)};
      const deadline = new Date(Date.now() + 8000).toISOString();
      const tasks = Array.from({ length: n }, (_, i) =>
        fetch('http://127.0.0.1:3003/internal/slots/' + slotId + '/hold', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ appointmentId: 'tn3-appt-' + i + '-' + Date.now(), deadline })
        }).then(r => r.status).catch(() => 0)
      );
      const codes = await Promise.all(tasks);
      console.log(JSON.stringify({ codes }));
    })();
  `;
  const out = execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'scheduling-service', 'node', '-e', inlineScript],
    { cwd: REPO_ROOT, encoding: 'utf8' }
  );
  return JSON.parse(out.trim());
}

async function runGatewayBookingRound(slotId, bookingToken, patientId, adminToken) {
  const tasks = Array.from({ length: CONCURRENCY }, () =>
    api('POST', '/api/appointments', {
      token: bookingToken,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { slotId, patientId, reason: 'Thử nghiệm đồng thời TN3' },
    }).catch(() => ({ status: 0, body: null }))
  );

  const responses = await Promise.all(tasks);
  if (responses.some(r => r.status === 501)) {
    throw new Error(
      'POST /api/appointments trả 501 SAGA_NOT_IMPLEMENTED (chưa merge Q3). ' +
        'Bạn có thể chạy `node server/tests/fault/tn3.js --direct-hold` để kiểm chứng HOLD_MODE ngay trên Scheduling Service.'
    );
  }

  // Nếu có yêu cầu rơi vào 202 PENDING, chờ worker đối soát hội tụ
  if (responses.some(r => r.status === 202)) {
    await sleep(3000);
  }

  const listRes = await api('GET', '/api/appointments?status=CONFIRMED', { token: adminToken });
  const confirmedForSlot = Array.isArray(listRes.body)
    ? listRes.body.filter(a => a.slotId === slotId && a.status === 'CONFIRMED').length
    : 0;

  return {
    codes: responses.map(r => r.status),
    confirmedCount: confirmedForSlot,
  };
}

function summarizeCodes(codes, successCode) {
  const dist = { ok201: 0, conflict409: 0, other: 0 };
  for (const c of codes) {
    if (c === successCode) dist.ok201++;
    else if (c === 409) dist.conflict409++;
    else dist.other++;
  }
  return dist;
}

async function runMode(mode) {
  switchHoldMode(mode);
  await waitForGatewayReady();

  const ctx = await prepareActorsAndSlots(mode);
  const roundResults = [];

  console.log(`\n=== KẾT QUẢ CHẾ ĐỘ HOLD_MODE=${mode} (${ROUNDS} vòng × ${CONCURRENCY} request đồng thời) ===`);
  for (let i = 0; i < ROUNDS; i++) {
    const slot = ctx.slots[i];
    let dist;
    let confirmedCount;

    if (DIRECT_HOLD) {
      const { codes } = runDirectHoldInContainer(slot.id, CONCURRENCY);
      dist = summarizeCodes(codes, 200);
      confirmedCount = dist.ok201; // Mỗi hold 200 thành công tương ứng 1 lịch chiếm được slot
    } else {
      const res = await runGatewayBookingRound(slot.id, ctx.bookingToken, ctx.patientId, ctx.adminToken);
      dist = summarizeCodes(res.codes, 201);
      confirmedCount = res.confirmedCount;
    }

    roundResults.push({ round: i + 1, slotId: slot.id, ...dist, confirmedCount });
    const codeLabel = DIRECT_HOLD ? '200(hold)' : '201';
    console.log(
      `  Vòng ${i + 1} [slot=${slot.id}]: ${codeLabel}=${dist.ok201}, 409=${dist.conflict409}, khác=${dist.other} -> CONFIRMED=${confirmedCount}`
    );
  }

  return roundResults;
}

function printSummaryTable(naiveRounds, atomicRounds) {
  const agg = rounds => ({
    rounds: rounds.length,
    totalReqs: rounds.length * CONCURRENCY,
    total201: rounds.reduce((s, r) => s + r.ok201, 0),
    total409: rounds.reduce((s, r) => s + r.conflict409, 0),
    totalOther: rounds.reduce((s, r) => s + r.other, 0),
    maxConfirmedPerSlot: Math.max(...rounds.map(r => r.confirmedCount)),
    minConfirmedPerSlot: Math.min(...rounds.map(r => r.confirmedCount)),
    duplicateRounds: rounds.filter(r => r.confirmedCount > 1).length,
  });

  const n = agg(naiveRounds);
  const a = agg(atomicRounds);
  const okHeader = DIRECT_HOLD ? 'Tổng 200 (hold)' : 'Tổng 201';

  console.log('\n================ BẢNG TỔNG HỢP TN3 (TRƯỚC vs SAU) ================');
  console.table([
    {
      'Chế độ': 'TRƯỚC (HOLD_MODE=naive)',
      'Số vòng': n.rounds,
      'Tổng request': n.totalReqs,
      [okHeader]: n.total201,
      'Tổng 409': n.total409,
      'Khác': n.totalOther,
      'CONFIRMED / slot (min..max)': `${n.minConfirmedPerSlot}..${n.maxConfirmedPerSlot}`,
      'Số vòng bị đặt trùng (>1)': n.duplicateRounds,
    },
    {
      'Chế độ': 'SAU (HOLD_MODE=atomic)',
      'Số vòng': a.rounds,
      'Tổng request': a.totalReqs,
      [okHeader]: a.total201,
      'Tổng 409': a.total409,
      'Khác': a.totalOther,
      'CONFIRMED / slot (min..max)': `${a.minConfirmedPerSlot}..${a.maxConfirmedPerSlot}`,
      'Số vòng bị đặt trùng (>1)': a.duplicateRounds,
    },
  ]);
}

async function main() {
  console.log(
    `[tn3] Bắt đầu TN3 (${CONCURRENCY} đồng thời × ${ROUNDS} vòng, chế độ gọi: ${
      DIRECT_HOLD ? 'DIRECT /internal/slots/:id/hold' : 'E2E POST /api/appointments'
    })`
  );

  let naiveRounds;
  let atomicRounds;
  try {
    naiveRounds = await runMode('naive');
    atomicRounds = await runMode('atomic');
  } finally {
    // Luôn đảm bảo hệ thống quay về HOLD_MODE=atomic an toàn sau thử nghiệm
    if (!SKIP_DOCKER) {
      try {
        switchHoldMode('atomic');
      } catch {
        // Bỏ qua lỗi dọn dẹp
      }
    }
  }

  printSummaryTable(naiveRounds, atomicRounds);

  const atomicViolations = atomicRounds.filter(
    r => r.confirmedCount !== 1 || r.ok201 !== 1 || r.conflict409 !== CONCURRENCY - 1
  );
  if (atomicViolations.length > 0) {
    console.error('[tn3] THẤT BẠI: HOLD_MODE=atomic không đảm bảo đúng 1 lịch CONFIRMED / slot!', atomicViolations);
    process.exit(1);
  }
  console.log('[tn3] ĐẠT: HOLD_MODE=atomic đảm bảo đúng 1 CONFIRMED và 49 mã 409 ở tất cả các vòng.');
}

if (require.main === module) {
  main().catch(err => {
    console.error('[tn3] LỖI:', err.message);
    process.exit(1);
  });
}

