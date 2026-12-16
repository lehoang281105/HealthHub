const http = require('node:http');
const { createDb } = require('../../shared/db');
const { createLogger } = require('../../shared/logger');
const bus = require('../../shared/bus');
const { createSaga, resilienceEnabled } = require('./saga');
const { QUEUE, createDoctorLeaveHandler } = require('./doctor-leave');
const { ensureAppointmentIndexes } = require('./index');

function startReconciliation(db, logger) {
  const appointments = db.collection('appointments');
  const saga = createSaga(db, logger);
  const leaves = createDoctorLeaveHandler(db);
  let running;
  async function tick() {
    const due = appointments.find({
      status: { $in: ['PENDING', 'CANCELLING'] }, reconcileAt: { $lte: new Date() }
    }).sort({ reconcileAt: 1 }).limit(100);
    const batch = await due.toArray();
    await Promise.all(batch.map(async appointment => {
      try {
        await saga.reconcile(appointment);
      } catch (err) {
        if (err.code === 'INVALID_STATE_TRANSITION') return;
        const attempts = appointment.reconcileAttempts || 0;
        const base = Number(process.env.RECONCILE_BASE_MS) || 10000;
        const delay = appointment.status === 'CANCELLING' ? 1000 : Math.min(300000, base * 2 ** attempts);
        await appointments.updateOne({ _id: appointment._id, status: appointment.status }, {
          $inc: { reconcileAttempts: 1 }, $set: { reconcileAt: new Date(Date.now() + delay) }
        });
        logger.warn({ appointmentId: String(appointment._id), code: err.code }, 'Appointment reconciliation scheduled again');
      }
    }));
    const repairs = appointments.find({
      $or: [{ 'pendingNotifications.0': { $exists: true } }, { leaveCheckPending: true }]
    }).limit(100);
    for await (const appointment of repairs) {
      try {
        await saga.flushNotifications(appointment);
        if (appointment.leaveCheckPending) await leaves.checkConfirmed(appointment);
      } catch (err) {
        logger.error({ err }, 'Appointment notification repair failed');
      }
    }
  }
  const timer = setInterval(() => {
    if (!running) running = tick().catch(err => logger.error({ err }, 'Appointment reconciliation failed'))
      .finally(() => { running = undefined; });
  }, 1000);
  return async () => { clearInterval(timer); await running; };
}

async function main() {
  const logger = createLogger('appointment-worker');
  const db = createDb();
  await db.connect();
  await ensureAppointmentIndexes(db);
  const { handle } = createDoctorLeaveHandler(db);
  const stopWorker = resilienceEnabled() ? startReconciliation(db, logger) : async () => {};
  let broker;
  let connecting;
  let stopping = false;

  async function connectConsumer() {
    let connection;
    try {
      connection = await bus.connect(undefined, { timeout: 3000 });
      const consumer = await bus.consume(connection, QUEUE, handle);
      if (stopping) {
        await connection.close();
        return;
      }
      broker = connection;
      const disconnect = () => { if (broker === connection) broker = undefined; };
      connection.once('close', disconnect);
      consumer.once('close', () => {
        disconnect();
        connection.close().catch(() => {});
      });
    } catch (err) {
      if (connection) await connection.close().catch(() => {});
      logger.warn({ code: err.code }, 'RabbitMQ consumer will reconnect');
    }
  }
  function keepConnected() {
    if (!stopping && !broker && !connecting) {
      connecting = connectConsumer().finally(() => { connecting = undefined; });
    }
  }
  const reconnectTimer = setInterval(keepConnected, 1000);
  keepConnected();

  const server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' || req.url !== '/health') return res.writeHead(404).end();
    const dbReady = await db.ping();
    const ready = !stopping && dbReady && Boolean(broker);
    res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: ready ? 'UP' : 'DOWN', db: dbReady ? 'UP' : 'DOWN', rabbitmq: broker ? 'UP' : 'DOWN' }));
  }).listen(process.env.PORT || 3004);

  async function stop() {
    if (stopping) return;
    stopping = true;
    clearInterval(reconnectTimer);
    server.close();
    await Promise.allSettled([connecting, broker?.close(), stopWorker()]);
    await db.close();
  }
  function shutdown() {
    stop().catch(err => { logger.error({ err }, 'Worker shutdown failed'); process.exitCode = 1; });
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });
