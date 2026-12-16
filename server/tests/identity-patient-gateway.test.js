'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { once } = require('node:events');

const { newId } = require('../shared/db');
const { createIdentityApp, ensureIndexesAndBootstrapAdmin } = require('../services/identity-service');
const { createPatientApp, ensurePatientIndexes } = require('../services/patient-service');
const { createGatewayApp, createJwksManager } = require('../gateway');

function createMemoryDb() {
  const collections = new Map();

  function matchCondition(val, cond) {
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof RegExp)) {
      if ('$in' in cond) return cond.$in.some((item) => String(item) === String(val));
      if ('$gt' in cond) return val > cond.$gt;
      if ('$lte' in cond) return val <= cond.$lte;
      if ('$regex' in cond) {
        const re = new RegExp(cond.$regex, cond.$options || '');
        return typeof val === 'string' && re.test(val);
      }
      if ('$type' in cond) {
        if (cond.$type === 'string') return typeof val === 'string';
      }
    }
    if (cond instanceof Date && val instanceof Date) return val.getTime() === cond.getTime();
    return val === cond;
  }

  function matches(doc, filter = {}) {
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$or') {
        if (!v.some((sub) => matches(doc, sub))) return false;
        continue;
      }
      if (!matchCondition(doc[k], v)) return false;
    }
    return true;
  }

  function getCol(name) {
    if (!collections.has(name)) {
      const docs = [];
      const indexes = [];

      function checkUnique(candidate, ignoreDoc = null) {
        for (const idx of indexes) {
          if (!idx.options.unique) continue;
          if (idx.options.partialFilterExpression && !matches(candidate, idx.options.partialFilterExpression)) {
            continue;
          }
          const fields = Object.keys(idx.spec);
          for (const existing of docs) {
            if (existing === ignoreDoc) continue;
            if (idx.options.partialFilterExpression && !matches(existing, idx.options.partialFilterExpression)) {
              continue;
            }
            if (fields.every((f) => existing[f] === candidate[f])) {
              const err = new Error(`E11000 duplicate key error collection: ${name}`);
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
          let result = docs.filter((d) => matches(d, filter)).map((d) => structuredClone(d));
          const cursor = {
            sort(spec) {
              const [[field, dir]] = Object.entries(spec);
              result.sort((a, b) => (a[field] < b[field] ? -1 * dir : a[field] > b[field] ? 1 * dir : 0));
              return cursor;
            },
            limit(n) {
              result = result.slice(0, n);
              return cursor;
            },
            async toArray() {
              return result;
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
          if (!target) return { matchedCount: 0, modifiedCount: 0 };
          const next = structuredClone(target);
          if (update.$set) Object.assign(next, structuredClone(update.$set));
          if (update.$unset) {
            for (const k of Object.keys(update.$unset)) delete next[k];
          }
          checkUnique(next, target);
          for (const k of Object.keys(target)) delete target[k];
          Object.assign(target, next);
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async updateMany(filter, update) {
          let count = 0;
          for (const target of docs) {
            if (!matches(target, filter)) continue;
            if (update.$set) Object.assign(target, structuredClone(update.$set));
            if (update.$unset) {
              for (const k of Object.keys(update.$unset)) delete target[k];
            }
            count += 1;
          }
          return { matchedCount: count, modifiedCount: count };
        },
        async findOneAndUpdate(filter, update, options = {}) {
          const target = docs.find((d) => matches(d, filter));
          if (!target) return null;
          const before = structuredClone(target);
          const next = structuredClone(target);
          if (update.$set) Object.assign(next, structuredClone(update.$set));
          if (update.$unset) {
            for (const k of Object.keys(update.$unset)) delete next[k];
          }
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
    close: async () => { },
  };
}

async function listenServer(t, appOrServer, port = 0) {
  const server = typeof appOrServer.listen === 'function' ? appOrServer.listen(port, '127.0.0.1') : appOrServer;
  await once(server, 'listening');
  t.after(() => {
    if (appOrServer.stopReconciler) appOrServer.stopReconciler();
    if (appOrServer.closeAgents) appOrServer.closeAgents();
    if (server.closeAllConnections) server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { server, url: `http://127.0.0.1:${server.address().port}`, port: server.address().port };
}

async function getFreePort() {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function callApi(url, opts = {}) {
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body ? { 'content-type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    body: text ? JSON.parse(text) : null,
  };
}

test('registration saga creates patient profile, compensates on 409 PHONE_EXISTS, and enforces Gateway security', async (t) => {
  const identityDb = createMemoryDb();
  const patientDb = createMemoryDb();
  await ensurePatientIndexes(patientDb);

  const patientApp = createPatientApp({ db: patientDb });
  const pt = await listenServer(t, patientApp);

  const identityApp = createIdentityApp({ db: identityDb, patientServiceUrl: pt.url });
  await ensureIndexesAndBootstrapAdmin(identityDb, identityApp.logger);
  const id = await listenServer(t, identityApp);

  const slowUpstream = http.createServer((_req, res) => {
    const timer = setTimeout(() => res.end('{}'), 400);
    timer.unref();
  });
  const slow = await listenServer(t, slowUpstream.listen(0, '127.0.0.1'));

  const jwksManager = createJwksManager(id.url);
  await jwksManager.fetchJwksOnce();
  t.after(() => jwksManager.stop());

  const gatewayApp = createGatewayApp({
    jwksManager,
    gatewayTimeoutMs: 500,
    loginRateLimit: 100,
    serviceUrls: {
      identity: id.url,
      patient: pt.url,
      scheduling: 'http://127.0.0.1:59991',
      appointment: slow.url,
      medicalRecord: 'http://127.0.0.1:59995',
    },
  });
  const gw = await listenServer(t, gatewayApp);

  // 1. Happy-path registration saga -> 201 + TokenPair + Location + immediate /api/patients/me
  const reg1 = await callApi(`${gw.url}/api/auth/register`, {
    method: 'POST',
    body: {
      email: 'bn1@healthhub.vn',
      password: 'Password123',
      fullName: 'Trần Thị Hoa',
      phone: '0901112233',
      gender: 'FEMALE',
      dateOfBirth: '1997-08-12',
    },
  });
  assert.equal(reg1.status, 201);
  assert.equal(reg1.body.account.role, 'PATIENT');
  assert.equal(reg1.body.account.status, 'ACTIVE');
  assert.ok(reg1.body.account.subjectId);
  assert.equal(reg1.headers.get('location'), `/patients/${reg1.body.account.subjectId}`);

  const meRes = await callApi(`${gw.url}/api/patients/me`, {
    headers: { Authorization: `Bearer ${reg1.body.accessToken}` },
  });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.fullName, 'Trần Thị Hoa');
  assert.equal(meRes.body.phone, '0901112233');

  // 2. Duplicate email -> 409 EMAIL_EXISTS
  const dupEmail = await callApi(`${gw.url}/api/auth/register`, {
    method: 'POST',
    body: {
      email: 'BN1@healthhub.vn',
      password: 'Password123',
      fullName: 'Người Thứ Hai',
      phone: '0909998877',
    },
  });
  assert.equal(dupEmail.status, 409);
  assert.equal(dupEmail.body.error.code, 'EMAIL_EXISTS');

  // 3. Duplicate phone -> 409 PHONE_EXISTS + Compensation deletes the created account
  const dupPhone = await callApi(`${gw.url}/api/auth/register`, {
    method: 'POST',
    body: {
      email: 'bn2@healthhub.vn',
      password: 'Password123',
      fullName: 'Lê Văn Bình',
      phone: '0901112233', // trùng với bn1
    },
  });
  assert.equal(dupPhone.status, 409);
  assert.equal(dupPhone.body.error.code, 'PHONE_EXISTS');

  // Compensated account must NOT exist (login -> 401, re-register with another phone -> 201)
  const loginAfterCompensate = await callApi(`${gw.url}/api/auth/login`, {
    method: 'POST',
    body: { email: 'bn2@healthhub.vn', password: 'Password123' },
  });
  assert.equal(loginAfterCompensate.status, 401);

  const retryWithNewPhone = await callApi(`${gw.url}/api/auth/register`, {
    method: 'POST',
    body: {
      email: 'bn2@healthhub.vn',
      password: 'Password123',
      fullName: 'Lê Văn Bình',
      phone: '0902223344',
    },
  });
  assert.equal(retryWithNewPhone.status, 201);

  // 4. Gateway policies: header spoofing (403), /internal (404), 503 Retry-After, 504 GATEWAY_TIMEOUT
  const spoof = await callApi(`${gw.url}/api/accounts`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${reg1.body.accessToken}`,
      'X-User-Role': 'ADMIN',
    },
    body: { email: 'staff@healthhub.vn', password: 'Password123', role: 'RECEPTIONIST' },
  });
  assert.equal(spoof.status, 403);

  const internalBlocked = await callApi(`${gw.url}/internal/patients`, { method: 'POST', body: {} });
  assert.equal(internalBlocked.status, 404);

  const offlineSvc = await callApi(`${gw.url}/api/specialties`, {
    headers: { Authorization: `Bearer ${reg1.body.accessToken}` },
  });
  assert.equal(offlineSvc.status, 503);
  assert.equal(offlineSvc.headers.get('retry-after'), '10');

  const timeoutSvc = await callApi(`${gw.url}/api/appointments`, {
    headers: { Authorization: `Bearer ${reg1.body.accessToken}` },
  });
  assert.equal(timeoutSvc.status, 504);
  assert.equal(timeoutSvc.body.error.code, 'GATEWAY_TIMEOUT');
});

test('registration during Patient outage returns 202 PENDING_PROFILE and reconciles when Patient recovers (vs RESILIENCE=off orphan)', async (t) => {
  const identityDb = createMemoryDb();
  const patientDb = createMemoryDb();
  await ensurePatientIndexes(patientDb);

  // Reserve a port where Patient Service is NOT running yet
  const reservedPatientPort = await getFreePort();
  const futurePatientUrl = `http://127.0.0.1:${reservedPatientPort}`;

  const identityApp = createIdentityApp({ db: identityDb, patientServiceUrl: futurePatientUrl });
  await ensureIndexesAndBootstrapAdmin(identityDb, identityApp.logger);
  const id = await listenServer(t, identityApp);

  // 1. RESILIENCE=on (default): returns 202 PENDING_PROFILE, blocks login with 403 ACCOUNT_NOT_READY
  const pendingReg = await callApi(`${id.url}/auth/register`, {
    method: 'POST',
    body: {
      email: 'pending@healthhub.vn',
      password: 'Password123',
      fullName: 'Phạm Minh Tuấn',
      phone: '0911223344',
    },
  });
  assert.equal(pendingReg.status, 202);
  assert.equal(pendingReg.body.account.status, 'PENDING_PROFILE');
  assert.equal(pendingReg.body.account.subjectId, undefined);
  assert.equal(pendingReg.body.account.pendingProfile, undefined);

  const earlyLogin = await callApi(`${id.url}/auth/login`, {
    method: 'POST',
    body: { email: 'pending@healthhub.vn', password: 'Password123' },
  });
  assert.equal(earlyLogin.status, 403);
  assert.equal(earlyLogin.body.error.code, 'ACCOUNT_NOT_READY');

  // 2. RESILIENCE=off baseline: returns 503 and leaves an orphan ACTIVE account without subjectId
  const prevResilience = process.env.RESILIENCE;
  process.env.RESILIENCE = 'off';
  try {
    const orphanReg = await callApi(`${id.url}/auth/register`, {
      method: 'POST',
      body: {
        email: 'orphan@healthhub.vn',
        password: 'Password123',
        fullName: 'Tài Khoản Mồ Côi',
        phone: '0911223355',
      },
    });
    assert.equal(orphanReg.status, 503);
    assert.equal(orphanReg.body.error.code, 'DEPENDENCY_UNAVAILABLE');

    const orphanLogin = await callApi(`${id.url}/auth/login`, {
      method: 'POST',
      body: { email: 'orphan@healthhub.vn', password: 'Password123' },
    });
    assert.equal(orphanLogin.status, 200);
    assert.equal(orphanLogin.body.account.subjectId, undefined);
  } finally {
    if (prevResilience === undefined) delete process.env.RESILIENCE;
    else process.env.RESILIENCE = prevResilience;
  }

  // 3. Bring Patient Service online on reservedPatientPort and trigger reconciliation
  const patientApp = createPatientApp({ db: patientDb });
  const pt = await listenServer(t, patientApp, reservedPatientPort);

  // Advance past initial 1s nextReconcileAt window
  await new Promise((r) => setTimeout(r, 1100));
  const recResult = await identityApp.reconcilePendingProfilesOnce();
  assert.equal(recResult.processed, 1);

  const readyLogin = await callApi(`${id.url}/auth/login`, {
    method: 'POST',
    body: { email: 'pending@healthhub.vn', password: 'Password123' },
  });
  assert.equal(readyLogin.status, 200);
  assert.equal(readyLogin.body.account.status, 'ACTIVE');
  assert.ok(readyLogin.body.account.subjectId);

  const createdPatient = await callApi(`${pt.url}/internal/patients/${readyLogin.body.account.subjectId}`);
  assert.equal(createdPatient.status, 200);
  assert.equal(createdPatient.body.phone, '0911223344');
});
