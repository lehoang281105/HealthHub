const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { ObjectId } = require('mongodb');
const { call } = require('../shared/http');
const { createAppointmentApp } = require('../services/appointment-service');

async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  return 'http://127.0.0.1:' + server.address().port;
}

test('HTTP retries infrastructure errors, preserves 409, and skips resilience when off', async t => {
  let count = 0;
  const url = await listen(t, http.createServer((req, res) => {
    count++;
    if (req.url === '/slow') return setTimeout(() => res.end('{}'), 80);
    if (req.url === '/business') return res.writeHead(409).end('{"error":{"code":"SLOT_UNAVAILABLE"}}');
    if (count === 1) return res.writeHead(503).end();
    res.end(JSON.stringify({ trace: req.headers['x-correlation-id'] }));
  }));
  assert.deepEqual(await call(url, '/', { correlationId: 'abc' }), { trace: 'abc' });
  assert.equal(count, 2);
  await assert.rejects(call(url, '/business'), { code: 'SLOT_UNAVAILABLE', status: 409 });
  assert.equal(count, 3);
  await assert.rejects(call(url, '/slow', { timeoutMs: 15, retries: 0 }), { status: 504, sent: true });
  const old = process.env.RESILIENCE;
  t.after(() => { if (old === undefined) delete process.env.RESILIENCE; else process.env.RESILIENCE = old; });
  process.env.RESILIENCE = 'off';
  assert.deepEqual(await call(url, '/slow', { timeoutMs: 1 }), {});
});

test('opening one operation breaker leaves independent lookups available', async t => {
  let count = 0;
  const url = await listen(t, http.createServer((req, res) => {
    count++;
    if (req.url === '/hold') res.writeHead(503);
    res.end('{}');
  }));
  for (let n = 0; n < 5; n++)
    await assert.rejects(call(url, '/hold', { breaker: 'hold', retries: 0 }), { status: 503, sent: true });
  await assert.rejects(call(url, '/hold', { breaker: 'hold' }), { status: 503, sent: false });
  assert.equal(count, 5);
  assert.deepEqual(await call(url, '/lookup', { breaker: 'lookup' }), {});
});

test('an uncertain send followed by a refused retry preserves the uncertain outcome', async t => {
  let n = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++n === 1) throw new Error('Connection reset after dispatch');
    throw new TypeError('Connection refused', { cause: { code: 'ECONNREFUSED' } });
  });
  await assert.rejects(call('http://scheduling', '/', { breaker: 'mixed' }), { sent: true, status: 503 });
  assert.equal(n, 2);
});

test('appointment HTTP routes check ownership, update conditionally, and report DB health', async t => {
  const doc = { _id: new ObjectId(), doctorId: 'doctor', patientId: 'patient', status: 'CHECKED_IN', history: [], sagaStep: 'private' };
  let healthy = true;
  const db = {
    ping: async () => healthy,
    collection: () => ({
      findOne: async filter => filter._id.$in.some(value => doc._id.equals(value)) ? { ...doc } : null,
      findOneAndUpdate: async (filter, update) => {
        if (filter.status !== doc.status || filter.doctorId !== doc.doctorId) return null;
        Object.assign(doc, update.$set);
        doc.history.push(update.$push.history);
        return { ...doc };
      }
    })
  };
  const url = await listen(t, createAppointmentApp(db));
  const headers = { 'x-user-id': 'account', 'x-user-role': 'DOCTOR', 'x-subject-id': 'other' };
  const start = () => fetch(url + '/appointments/' + doc._id + '/start', { method: 'POST', headers });
  assert.equal((await start()).status, 403);
  headers['x-subject-id'] = 'doctor';
  const responses = await Promise.all([start(), start()]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
  const updated = await responses.find(r => r.ok).json();
  assert.equal(updated.status, 'IN_PROGRESS');
  assert.equal(updated.history[0].by, 'account');
  assert.equal(updated.sagaStep, undefined);
  assert.equal((await fetch(url + '/health')).status, 200);
  healthy = false;
  assert.equal((await fetch(url + '/health')).status, 503);
});
