const assert = require('node:assert/strict');
const { randomUUID, randomInt } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const root = path.resolve(__dirname, '../../..');
const desktop = path.join(process.env.LOCALAPPDATA || '', 'Programs/DockerDesktop/resources/bin/docker.exe');
const executable = process.env.DOCKER_BIN || (process.platform === 'win32' && existsSync(desktop) ? desktop : 'docker');

async function poll(check, timeout = 60000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await sleep(500);
  } while (Date.now() < end);
  throw new Error('Hết thời gian chờ điều kiện kiểm thử');
}

function expectStatus(result, status) {
  assert.equal(result.status, status, result.body?.error?.code || 'Unexpected HTTP status');
  return result.body;
}

async function withLab(name, work, overrides = {}) {
  const project = 'healthhub-' + name + '-' + randomUUID().slice(0, 8);
  const dir = mkdtempSync(path.join(os.tmpdir(), project));
  const file = path.join(dir, 'compose.yml');
  writeFileSync(file, `services:
  appointment-service:
    image: ${project}-appointment
  appointment-worker:
    image: ${project}-appointment
  rabbitmq:
    ports: !reset []
  api-gateway:
    ports: !override ["127.0.0.1::8000"]
  scheduling-service:
    ports: ["127.0.0.1::3003"]
`);
  const args = ['compose', '--progress', 'quiet', '-p', project, '-f', path.join(root, 'docker-compose.yml'), '-f', file];
  const env = {
    ...process.env, RESILIENCE: 'on', HOLD_MODE: 'atomic', FAULT_INJECTION: 'true',
    RATE_LIMIT_PER_MIN: '1000000', GATEWAY_TIMEOUT_MS: '10000', HTTP_TIMEOUT_MS: '2000',
    HTTP_RETRIES: '1', HOLD_DEADLINE_MS: '8000', RECONCILE_BASE_MS: '10000',
    BUS_RETRY_DELAY_MS: '5000', BUS_MAX_ATTEMPTS: '3', ...overrides
  };
  function docker(values, input) {
    const result = spawnSync(executable, [...args, ...values], {
      cwd: root, env, input, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024
    });
    if (result.error) throw result.error;
    if (result.status) throw new Error('Docker Compose thất bại: ' + values.join(' ') + '\n' + result.stderr);
    return result.stdout.trim();
  }
  try {
    console.log('Docker Compose cô lập:', project);
    docker(['up', '-d', '--build', '--wait', '--wait-timeout', '120', 'api-gateway', 'appointment-worker']);
    const gateway = 'http://' + docker(['port', 'api-gateway', '8000']);
    const scheduling = 'http://' + docker(['port', 'scheduling-service', '3003']);
    async function request(method, route, { token, body, headers, base = gateway } = {}) {
      const start = performance.now();
      const response = await fetch(base + route, {
        method, signal: AbortSignal.timeout(25000),
        headers: { ...headers, ...(token && { authorization: 'Bearer ' + token }),
          ...(body !== undefined && { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const raw = await response.text();
      let result;
      try { result = JSON.parse(raw); } catch { result = raw; }
      return { status: response.status, body: result, ms: performance.now() - start };
    }
    const runNode = (service, script) => docker(['exec', '-T', service, 'node', '-'], script);
    await work({ docker, gateway, scheduling, request, runNode });
  } finally {
    try {
      docker(['down', '--volumes', '--remove-orphans']);
    } finally {
      unlinkSync(file);
      rmdirSync(dir);
    }
  }
}

async function fixtures(lab, count) {
  const { request } = lab;
  const admin = expectStatus(await request('POST', '/api/auth/login', { body: {
    email: 'admin@healthhub.vn', password: 'Admin1234'
  } }), 200).accessToken;
  const tag = randomUUID().slice(0, 8);
  const specialty = expectStatus(await request('POST', '/api/specialties', { token: admin, body: { name: 'Lab ' + tag } }), 201);
  const doctor = expectStatus(await request('POST', '/api/doctors', {
    token: admin, body: { name: 'BS Lab ' + tag, specialtyId: specialty.id }
  }), 201);
  const patient = expectStatus(await request('POST', '/api/auth/register', { body: {
    email: 'lab-' + tag + '@example.test', password: 'Lab12345', fullName: 'Bệnh nhân thử nghiệm',
    phone: '0' + randomInt(1e8, 1e9)
  } }), 201);
  const slots = [];
  const dates = [];
  for (let day = 0; slots.length < count; day++) {
    const date = new Date(Date.now() + 7 * 3600000 + (3 + day) * 86400000).toISOString().slice(0, 10);
    dates.push(date);
    expectStatus(await request('POST', '/api/doctors/' + doctor.id + '/schedules', {
      token: admin, body: { date, startTime: '00:00', endTime: '20:00' }
    }), 201);
    const daySlots = expectStatus(await request('GET', '/api/doctors/' + doctor.id + '/slots?date=' + date, { token: admin }), 200);
    assert.ok(daySlots.length, 'Scheduling did not create slots');
    slots.push(...daySlots);
  }
  return { admin, patient: patient.accessToken, patientId: patient.account.subjectId, doctorId: doctor.id, slots, dates };
}

function book(lab, fixture, slotId) {
  return lab.request('POST', '/api/appointments', { token: fixture.patient,
    headers: { 'Idempotency-Key': randomUUID() }, body: { slotId }
  });
}

module.exports = { withLab, poll, expectStatus, fixtures, book };
