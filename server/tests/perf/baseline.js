const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const autocannon = require('autocannon');
const { withLab, fixtures } = require('../support/compose-lab');

const duration = Number(process.env.BASELINE_READ_SECONDS) || 15;
const amount = Number(process.env.BASELINE_BOOKINGS) || 1000;

function measure(label, options) {
  return new Promise((resolve, reject) => {
    autocannon({ timeout: 12, pipelining: 1, ...options }, (error, result) => {
      if (error) return reject(error);
      return resolve({
        test: label, requests: result.requests.total, requestsPerSecond: result.requests.average,
        p50Ms: result.latency.p50, p97_5Ms: result.latency.p97_5, p99Ms: result.latency.p99,
        errors: result.errors + result.timeouts + result.non2xx
      });
    });
  });
}

async function main() {
  await withLab('baseline', async lab => {
    const fixture = await fixtures(lab, amount);
    const route = '/doctors/' + fixture.doctorId + '/slots?date=' + fixture.dates[0];
    const read = { duration, connections: 10 };
    const direct = await measure('Khung giờ trực tiếp', {
      ...read, url: lab.scheduling + route, headers: { 'x-user-id': 'autocannon', 'x-user-role': 'PATIENT' }
    });
    const headers = { authorization: 'Bearer ' + fixture.patient };
    const viaGateway = await measure('Khung giờ qua Gateway', {
      ...read, url: lab.gateway + '/api' + route, headers
    });
    const bookings = fixture.slots.map(slot => ({
      key: randomUUID(), body: JSON.stringify({ slotId: slot.id })
    }));
    let next = 0;
    let confirmed = 0;
    const booking = await measure('Đặt lịch qua Gateway', {
      url: lab.gateway, amount, connections: 5,
      requests: [{
        method: 'POST', path: '/api/appointments',
        setupRequest(request) {
          const entry = bookings[next++];
          assert.ok(entry, 'Không đủ khung giờ riêng cho từng request');
          return { ...request, headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': entry.key },
            body: entry.body };
        },
        onResponse(status) {
          if (status === 201) confirmed++;
        }
      }]
    });
    console.table([direct, viaGateway, { ...booking, confirmed }]);
    assert.equal(direct.errors + viaGateway.errors + booking.errors, 0, 'Có lỗi trong lúc đo nền');
    assert.equal(confirmed, amount, 'Số lịch xác nhận khác số yêu cầu');
  });
}
main().catch(err => { console.error(err); process.exitCode = 1; });
