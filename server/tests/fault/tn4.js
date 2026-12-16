const assert = require('node:assert/strict');
const { withLab, poll, expectStatus, fixtures, book } = require('../support/compose-lab');

function rabbit(lab, task) {
  return JSON.parse(lab.runNode('appointment-service', `
    const bus = require('./shared/bus');
    (async () => {
      const conn = await bus.connect();
      try {
        const channel = await conn.createChannel();
        console.log(JSON.stringify(await (async () => { ${task} })()));
      } finally { await conn.close(); }
    })().catch(err => { console.error(err.message); process.exitCode = 1; });
  `));
}

async function before(lab) {
  // Run a simple consumer that handles every delivery independently, as a control.
  const duplicateNotifications = rabbit(lab, `
    const queue = 'tn4.naive';
    await channel.assertQueue(queue, { durable: true });
    const event = { eventId: 'same-event' };
    await bus.publish(conn, queue, event);
    await bus.publish(conn, queue, event);
    const handled = [];
    for (let i = 0; i < 2; i++) {
      const message = await channel.get(queue, { noAck: true });
      handled.push(JSON.parse(message.content.toString()).eventId);
    }
    await channel.deleteQueue(queue);
    return handled.length - new Set(handled).size;
  `);
  lab.docker(['stop', 'rabbitmq']);
  let lost = 0;
  try {
    rabbit(lab, `await bus.publish(conn, 'tn4.direct', { eventId: 'not-persisted' }); return true;`);
  } catch {
    lost = 1;
  } finally {
    lab.docker(['up', '-d', '--wait', 'rabbitmq']);
  }
  return { mode: 'Trước (đối chứng)', duplicateNotifications, deadLetters: 0, lostEvents: lost };
}

async function storeLeave(lab, fixture, slot) {
  return expectStatus(await lab.request('POST', '/api/doctors/' + fixture.doctorId + '/leaves', {
    token: fixture.admin, body: { from: slot.startAt, to: slot.endAt, reason: 'TN4' }
  }), 201);
}

async function after(lab) {
  const fixture = await fixtures(lab, 2);
  const [first, second] = fixture.slots;
  const booked = await Promise.all([first, second].map(async slot => expectStatus(await book(lab, fixture, slot.id), 201)));
  const leave = await storeLeave(lab, fixture, first);
  assert.equal(leave.affectedCount, 1);
  function notifications(id) {
    return lab.request('GET', '/api/notifications', { token: fixture.patient })
      .then(r => expectStatus(r, 200).filter(n => n.appointmentId === id && n.type === 'DOCTOR_LEAVE'));
  }
  await poll(async () => (await notifications(booked[0].id)).length > 0);
  const raw = lab.runNode('scheduling-service', `
    const db = require('./shared/db');
    (async () => {
      await db.connect();
      try {
        const leave = await db.collection('leaves').findOne({ _id: ${JSON.stringify(leave.id)} });
        console.log(JSON.stringify(leave.event));
      } finally { await db.close(); }
    })().catch(err => { console.error(err); process.exitCode = 1; });
  `);
  rabbit(lab, `
    const event = ${JSON.stringify(JSON.parse(raw))};
    await bus.publish(conn, 'appointment.doctor-leave', event);
    await bus.publish(conn, 'appointment.doctor-leave', event);
    await bus.publish(conn, 'appointment.doctor-leave', { type: 'DOCTOR_LEAVE', eventId: 'invalid-event' });
    return true;
  `);
  const attempts = await poll(() => rabbit(lab, `
    const msg = await channel.get('appointment.doctor-leave.dlq', { noAck: true });
    return msg ? msg.properties.headers['x-healthhub-attempt'] : null;
  `));
  assert.equal(attempts, 3);
  const duplicateNotifications = (await notifications(booked[0].id)).length - 1;
  assert.equal(duplicateNotifications, 0);

  lab.docker(['stop', 'rabbitmq']);
  try {
    assert.equal((await storeLeave(lab, fixture, second)).affectedCount, 1);
    assert.equal((await notifications(booked[1].id)).length, 0);
  } finally {
    lab.docker(['up', '-d', '--wait', 'rabbitmq']);
  }
  await poll(async () => (await notifications(booked[1].id)).length === 1);
  const marked = expectStatus(await lab.request('GET', '/api/appointments/' + booked[1].id, { token: fixture.patient }), 200);
  assert.equal(marked.needsAction, true);
  return { mode: 'Sau', duplicateNotifications, deadLetters: 1, lostEvents: 0 };
}

async function main() {
  const results = [];
  await withLab('tn4', async lab => {
    results.push(await before(lab), await after(lab));
  }, { BUS_RETRY_DELAY_MS: process.env.TN4_RETRY_MS || '5000' });
  console.table(results);
}
main().catch(err => { console.error(err); process.exitCode = 1; });
