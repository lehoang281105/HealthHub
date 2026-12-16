const assert = require('node:assert/strict');
const { withLab, poll, expectStatus, fixtures, book } = require('../support/compose-lab');
const { setTimeout: sleep } = require('node:timers/promises');

const delays = (process.env.TN1_DELAYS_MS || '3000,12000').split(',').map(Number);
const concurrency = Number(process.env.TN1_CONCURRENCY) || 10;

async function scenario(lab, mode, delayMs) {
  const fixture = await fixtures(lab, concurrency);
  const { request, scheduling } = lab;
  expectStatus(await request('POST', '/__fault', {
    base: scheduling, body: { match: '/hold$', delayMs }
  }), 200);
  const started = Date.now();
  const replies = await Promise.all(fixture.slots.slice(0, concurrency).map(slot => book(lab, fixture, slot.id)));
  const statuses = {};
  for (const r of replies) statuses[r.status] = (statuses[r.status] || 0) + 1;
  const appts = await poll(async () => {
    const all = expectStatus(await request('GET', '/api/appointments', { token: fixture.patient }), 200);
    return all.length === concurrency && all.every(row => ['CONFIRMED', 'FAILED'].includes(row.status)) && all;
  });
  const convergenceMs = Date.now() - started;
  // Check for holds that might arrive after the worker has already closed a saga.
  await sleep(Math.max(0, delayMs + 3500 - convergenceMs));
  const holds = await Promise.all(appts.map(row => request('GET', '/internal/slots/holds/' + row.id, { base: scheduling })));
  const orphanHolds = holds.filter((hold, i) => hold.status === 200 && appts[i].status !== 'CONFIRMED').length;
  const confirmedWithoutHold = holds.filter((hold, i) => hold.status !== 200 && appts[i].status === 'CONFIRMED').length;
  const unseenConfirmed = appts.length - appts.filter(row => row.status === 'FAILED' ||
    replies.some(reply => reply.body?.id === row.id)).length;
  expectStatus(await request('POST', '/__fault', { base: scheduling, body: { clear: true } }), 200);
  if (mode === 'on') {
    assert.equal(orphanHolds + confirmedWithoutHold + unseenConfirmed, 0);
    assert.ok(replies.every(r => [201, 202].includes(r.status) ||
      (r.status === 503 && r.body?.error?.code === 'DEPENDENCY_UNAVAILABLE')), JSON.stringify(statuses));
    if (delayMs > 2000) assert.ok(statuses[202] > 0, 'Mất phản hồi giữ giờ phải có lịch PENDING');
    const confirmed = appts.find(row => row.status === 'CONFIRMED');
    if (confirmed) {
      expectStatus(await request('POST', '/__fault', {
        base: scheduling, body: { match: '/release$', status: 503 }
      }), 200);
      const cancelled = expectStatus(await request('POST', '/api/appointments/' + confirmed.id + '/cancel', {
        token: fixture.patient
      }), 202);
      assert.equal(cancelled.status, 'CANCELLING');
      expectStatus(await request('POST', '/__fault', { base: scheduling, body: { clear: true } }), 200);
      await poll(async () => expectStatus(await request('GET', '/api/appointments/' + confirmed.id, {
        token: fixture.patient
      }), 200).status === 'CANCELLED');
      expectStatus(await request('GET', '/internal/slots/holds/' + confirmed.id, { base: scheduling }), 404);
    }
  }
  return {
    resilience: mode, delayMs, responses: JSON.stringify(statuses),
    avgClientMs: Math.round(replies.reduce((sum, item) => sum + item.ms, 0) / replies.length),
    convergenceMs, unseenConfirmed, orphanHolds, confirmedWithoutHold
  };
}

async function main() {
  assert.ok(Number.isInteger(concurrency) && concurrency > 0 && concurrency <= 100, 'TN1_CONCURRENCY phải từ 1 tới 100');
  const results = [];
  for (const mode of ['off', 'on']) {
    await withLab('tn1-' + mode, async lab => {
      for (const delay of delays) results.push(await scenario(lab, mode, delay));
    }, { RESILIENCE: mode });
  }
  console.table(results);
}
main().catch(err => { console.error(err); process.exitCode = 1; });
