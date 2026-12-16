'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const GATEWAY_URL = (
  process.env.GATEWAY_URL || `http://localhost:${process.env.GATEWAY_PORT || 8000}`
).replace(/\/$/, '');

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@healthhub.vn').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin1234';
const STRICT = process.env.SEED_STRICT === 'true';

const SPECIALTY_NAMES = ['Nội tổng quát', 'Tim mạch', 'Nhi khoa'];

const DOCTORS_SEED = [
  { name: 'BS. Nguyễn Văn An', email: 'doctor1@healthhub.vn', password: 'Doctor1234', phone: '0902000001', specialtyIndex: 0 },
  { name: 'BS. Trần Thị Bình', email: 'doctor2@healthhub.vn', password: 'Doctor1234', phone: '0902000002', specialtyIndex: 1 },
  { name: 'BS. Lê Hoàng Cường', email: 'doctor3@healthhub.vn', password: 'Doctor1234', phone: '0902000003', specialtyIndex: 2 },
];

const RECEPTIONIST_SEED = {
  email: 'receptionist@healthhub.vn',
  password: 'Recep1234',
  role: 'RECEPTIONIST',
  fullName: 'Lễ tân Phạm Thu Hà',
  phone: '0901000001',
};

const PATIENTS_SEED = [
  {
    email: 'patient1@healthhub.vn',
    password: 'Patient1234',
    fullName: 'Hoàng Minh Tuấn',
    phone: '0912000001',
    address: 'Quận Cầu Giấy, Hà Nội',
    dateOfBirth: '1995-05-15',
    gender: 'MALE',
  },
  {
    email: 'patient2@healthhub.vn',
    password: 'Patient1234',
    fullName: 'Đặng Thu Trang',
    phone: '0912000002',
    address: 'Quận Đống Đa, Hà Nội',
    dateOfBirth: '1998-08-20',
    gender: 'FEMALE',
  },
];

function futureDateVN(daysAhead) {
  const vnNowMs = Date.now() + 7 * 3600 * 1000 + daysAhead * 86400 * 1000;
  return new Date(vnNowMs).toISOString().slice(0, 10);
}

async function api(method, apiPath, { token, body } = {}) {
  const headers = { accept: 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const res = await fetch(`${GATEWAY_URL}${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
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

async function waitForGateway(maxWaitMs = 25000) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const r = await api('GET', '/health');
      if (r.status === 200 && r.body?.jwks === 'UP') return r.body;
    } catch {
      // Gateway đang khởi động
    }
    await sleep(1000);
  }
  throw new Error(`API Gateway tại ${GATEWAY_URL}/health chưa sẵn sàng sau ${maxWaitMs}ms`);
}

function buildPostmanEnvironment(vars) {
  return {
    id: 'healthhub-local-env',
    name: 'HealthHub Local Environment',
    values: Object.entries(vars).map(([key, value]) => ({
      key,
      value: value == null ? '' : String(value),
      type: key.toLowerCase().includes('password') || key.toLowerCase().includes('token') ? 'secret' : 'default',
      enabled: true,
    })),
    _postman_variable_scope: 'environment',
  };
}

async function main() {
  console.log(`[seed] Đang kiểm tra Gateway tại ${GATEWAY_URL}...`);
  const health = await waitForGateway();
  console.log('[seed] Gateway sẵn sàng:', JSON.stringify(health.services));

  // 1. Đăng nhập ADMIN mặc định
  const adminLogin = await api('POST', '/api/auth/login', {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  if (adminLogin.status !== 200) {
    throw new Error(`Đăng nhập ADMIN thất bại (${adminLogin.status}): ${JSON.stringify(adminLogin.body)}`);
  }
  const adminToken = adminLogin.body.accessToken;
  console.log(`[seed] Đăng nhập ADMIN thành công (${ADMIN_EMAIL})`);

  // 2. Tạo 3 chuyên khoa (idempotent khi chạy lại)
  const existingSpecsRes = await api('GET', '/api/specialties', { token: adminToken });
  if (existingSpecsRes.status !== 200) {
    throw new Error(`Không đọc được chuyên khoa (${existingSpecsRes.status})`);
  }
  const specByName = new Map(existingSpecsRes.body.map(s => [s.name, s]));
  const specialties = [];

  for (const name of SPECIALTY_NAMES) {
    if (specByName.has(name)) {
      specialties.push(specByName.get(name));
      continue;
    }
    const created = await api('POST', '/api/specialties', { token: adminToken, body: { name } });
    if (created.status !== 201) {
      throw new Error(`Tạo chuyên khoa "${name}" thất bại (${created.status}): ${JSON.stringify(created.body)}`);
    }
    specialties.push(created.body);
  }
  console.log(`[seed] Chuyên khoa (${specialties.length}): ${specialties.map(s => s.name).join(', ')}`);

  // 3. Tạo 3 bác sĩ + cấp tài khoản DOCTOR tương ứng
  const existingDocsRes = await api('GET', '/api/doctors', { token: adminToken });
  if (existingDocsRes.status !== 200) {
    throw new Error(`Không đọc được danh sách bác sĩ (${existingDocsRes.status})`);
  }
  const docByName = new Map(existingDocsRes.body.map(d => [d.name, d]));
  const doctors = [];

  for (const d of DOCTORS_SEED) {
    const specialtyId = specialties[d.specialtyIndex].id;
    let doctor = docByName.get(d.name);
    if (!doctor) {
      const createdDoc = await api('POST', '/api/doctors', {
        token: adminToken,
        body: { name: d.name, specialtyId },
      });
      if (createdDoc.status !== 201) {
        throw new Error(`Tạo bác sĩ "${d.name}" thất bại (${createdDoc.status}): ${JSON.stringify(createdDoc.body)}`);
      }
      doctor = createdDoc.body;
    }
    doctors.push(doctor);

    const acc = await api('POST', '/api/accounts', {
      token: adminToken,
      body: {
        email: d.email,
        password: d.password,
        role: 'DOCTOR',
        fullName: d.name,
        phone: d.phone,
        doctorId: doctor.id,
      },
    });
    if (acc.status !== 201 && !(acc.status === 409 && acc.body?.error?.code === 'EMAIL_EXISTS')) {
      throw new Error(`Cấp tài khoản bác sĩ "${d.email}" thất bại (${acc.status}): ${JSON.stringify(acc.body)}`);
    }
  }
  console.log(`[seed] Bác sĩ + tài khoản (${doctors.length}): ${doctors.map(d => `${d.name} [${d.id}]`).join(', ')}`);

  // 4. Cấp 1 tài khoản lễ tân
  const recepAcc = await api('POST', '/api/accounts', {
    token: adminToken,
    body: RECEPTIONIST_SEED,
  });
  if (recepAcc.status !== 201 && !(recepAcc.status === 409 && recepAcc.body?.error?.code === 'EMAIL_EXISTS')) {
    throw new Error(`Cấp tài khoản lễ tân thất bại (${recepAcc.status}): ${JSON.stringify(recepAcc.body)}`);
  }
  console.log(`[seed] Tài khoản lễ tân: ${RECEPTIONIST_SEED.email}`);

  // 5. Lịch làm việc 08:00–12:00 trong 3 ngày tới cho mỗi bác sĩ (3 × 3 × 8 = 72 khung giờ 30 phút)
  const dates = [futureDateVN(1), futureDateVN(2), futureDateVN(3)];
  let totalSlotsCreated = 0;
  for (const doctor of doctors) {
    for (const date of dates) {
      const sch = await api('POST', `/api/doctors/${doctor.id}/schedules`, {
        token: adminToken,
        body: { date, startTime: '08:00', endTime: '12:00' },
      });
      if (sch.status === 201) {
        totalSlotsCreated += Number(sch.body?.slotsCreated || 0);
      } else if (!(sch.status === 409 && sch.body?.error?.code === 'SCHEDULE_OVERLAP')) {
        throw new Error(
          `Tạo lịch làm việc ${doctor.name} ngày ${date} thất bại (${sch.status}): ${JSON.stringify(sch.body)}`
        );
      }
    }
  }
  console.log(`[seed] Lịch làm việc 3 ngày (${dates.join(', ')}): mới sinh ${totalSlotsCreated} khung giờ`);

  // 6. Đăng ký 2 bệnh nhân qua luồng saga Identity -> Patient
  const seededPatients = [];
  for (const p of PATIENTS_SEED) {
    const reg = await api('POST', '/api/auth/register', { body: p });
    if (reg.status === 201) {
      seededPatients.push({ email: p.email, id: reg.body?.account?.subjectId || '' });
    } else if (reg.status === 409) {
      seededPatients.push({ email: p.email, id: '' });
    } else if (reg.status === 404 && !STRICT) {
      console.warn(
        `[seed] Cảnh báo: POST /api/auth/register trả 404 (Identity chưa merge luồng đăng ký). Bỏ qua tạo "${p.email}".`
      );
    } else {
      throw new Error(`Đăng ký bệnh nhân "${p.email}" thất bại (${reg.status}): ${JSON.stringify(reg.body)}`);
    }
  }
  if (seededPatients.length > 0) {
    console.log(`[seed] Bệnh nhân mẫu (${seededPatients.length}): ${seededPatients.map(p => p.email).join(', ')}`);
  }

  // 7. Xuất server/postman/environment.json
  const envObj = buildPostmanEnvironment({
    baseUrl: GATEWAY_URL,
    adminEmail: ADMIN_EMAIL,
    adminPassword: ADMIN_PASSWORD,
    receptionistEmail: RECEPTIONIST_SEED.email,
    receptionistPassword: RECEPTIONIST_SEED.password,
    doctorEmail: DOCTORS_SEED[0].email,
    doctorPassword: DOCTORS_SEED[0].password,
    doctor2Email: DOCTORS_SEED[1].email,
    doctor2Password: DOCTORS_SEED[1].password,
    seededPatientEmail: PATIENTS_SEED[0].email,
    seededPatientPassword: PATIENTS_SEED[0].password,
    specialtyId: specialties[0].id,
    doctorId: doctors[0].id,
    doctor2Id: doctors[1].id,
    doctor3Id: doctors[2].id,
    tomorrowDate: dates[0],
    day2Date: dates[1],
    day3Date: dates[2],
    adminToken: '',
    receptionistToken: '',
    doctorToken: '',
    patientToken: '',
    patientRefreshToken: '',
    patientId: '',
    slotId1: '',
    slotId2: '',
    slotId3: '',
    appointmentId1: '',
    appointmentId2: '',
    appointmentId3: '',
    recordId: '',
  });

  const envPath = path.join(__dirname, '..', 'postman', 'environment.json');
  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  fs.writeFileSync(envPath, `${JSON.stringify(envObj, null, 2)}\n`, 'utf8');
  console.log(`[seed] Đã ghi Postman environment: ${envPath}`);
}

if (require.main === module) {
  main().catch(err => {
    console.error('[seed] LỖI:', err.message);
    process.exit(1);
  });
}

module.exports = { main, buildPostmanEnvironment };

