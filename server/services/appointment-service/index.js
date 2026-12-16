const path = require('node:path');
const { createApp, AppError, h, requireRole } = require('../../shared/app');
const { createDb, idFilter, isValidId } = require('../../shared/db');
const { E, isValidDateString } = require('../../shared/errors');
const { createTransition, createSaga, edges } = require('./saga');

const roles = ['PATIENT', 'RECEPTIONIST', 'DOCTOR', 'ADMIN'];
const statuses = new Set([...Object.keys(edges), ...Object.values(edges).flat()]);
const fields = ['patientId', 'doctorId', 'slotId', 'startAt', 'endAt', 'status', 'reason',
  'needsAction', 'failureReason', 'createdAt', 'updatedAt'];

function view(doc, keys) {
  const result = { id: String(doc._id) };
  for (const key of keys) if (doc[key] != null) result[key] = doc[key];
  return result;
}

function appointmentIdFilter(value) {
  if (!isValidId(value)) throw new AppError(400, 'INVALID_ID', 'ID không hợp lệ');
  return idFilter(value);
}

function scope(actor) {
  if (actor.role === 'PATIENT') return { patientId: actor.subjectId };
  if (actor.role === 'DOCTOR') return { doctorId: actor.subjectId };
  return {};
}

function listFilter(query, actor) {
  const filter = scope(actor);
  if (query.status !== undefined) {
    if (!statuses.has(query.status)) throw new AppError(422, 'INVALID_STATUS', 'Trạng thái không hợp lệ');
    filter.status = query.status;
  }
  if (query.needsAction !== undefined) {
    if (!['true', 'false'].includes(query.needsAction)) throw new AppError(400, 'VALIDATION_ERROR', 'needsAction không hợp lệ');
    filter.needsAction = query.needsAction === 'true';
  }
  if (query.date !== undefined) {
    if (!isValidDateString(query.date))
      throw new AppError(400, 'INVALID_DATE', 'Ngày không hợp lệ');
    const start = Date.parse(query.date + 'T00:00:00+07:00');
    filter.startAt = { $gte: new Date(start), $lt: new Date(start + 86400000) };
  }
  return filter;
}

function allow(...allowed) {
  return [requireRole(...allowed), (req, _res, next) => {
    if (['PATIENT', 'DOCTOR'].includes(req.user.role) && !req.user.subjectId)
      return next(new AppError(403, 'FORBIDDEN', 'Không có quyền'));
    return next();
  }];
}

function createAppointmentApp(db) {
  const app = createApp('appointment-service', { db, openapiPath: path.join(__dirname, 'openapi.yaml') });
  const appointments = db.collection('appointments');
  const notifications = db.collection('notifications');
  const transition = createTransition(appointments);
  const saga = createSaga(db, app.logger);

  async function find(value, actor) {
    const doc = await appointments.findOne(appointmentIdFilter(value));
    if (!doc) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'Không tìm thấy lịch');
    if (actor && Object.entries(scope(actor)).some(([key, owner]) => String(doc[key]) !== owner))
      throw new AppError(403, actor.role === 'DOCTOR' ? 'NOT_ASSIGNED_DOCTOR' : 'NOT_OWNER', 'Không có quyền với lịch này');
    return doc;
  }
  app.get('/internal/appointments/:id', h(async (req, res) => {
    res.json(view(await find(req.params.id), ['status', 'doctorId', 'patientId', 'startAt']));
  }));
  app.get('/appointments', allow(...roles), h(async (req, res) => {
    const docs = await appointments.find(listFilter(req.query, req.user)).sort({ startAt: 1 }).limit(100).toArray();
    res.json(docs.map(doc => view(doc, fields)));
  }));
  app.get('/appointments/:id', allow(...roles), h(async (req, res) => {
    res.json(view(await find(req.params.id, req.user), [...fields, 'history']));
  }));
  function action(route, role, from, to) {
    app.post('/appointments/:id/' + route, allow(role), h(async (req, res) => {
      const doc = await find(req.params.id, req.user);
      res.json(view(await transition(doc._id, from, to, req.user), [...fields, 'history']));
    }));
  }
  action('check-in', 'RECEPTIONIST', 'CONFIRMED', 'CHECKED_IN');
  action('start', 'DOCTOR', 'CHECKED_IN', 'IN_PROGRESS');
  action('complete', 'DOCTOR', 'IN_PROGRESS', 'COMPLETED');
  app.post('/appointments', allow('PATIENT', 'RECEPTIONIST'), h(async (req, res) => {
    const key = req.get('Idempotency-Key')?.trim();
    if (!key) throw E.badRequest('IDEMPOTENCY_KEY_REQUIRED', 'Thiếu Idempotency-Key');
    if (key.length > 128) throw E.validation('Idempotency-Key', 'Idempotency-Key quá dài');
    const patientId = req.user.role === 'PATIENT' ? req.user.subjectId : req.body?.patientId;
    const slotId = req.body?.slotId;
    if (!isValidId(patientId)) throw E.validation('patientId', 'patientId không hợp lệ');
    if (!isValidId(slotId)) throw E.validation('slotId', 'slotId không hợp lệ');
    const input = { key, slotId, patientId, reason: readReason(req.body?.reason) };
    let result;
    try {
      result = await saga.book(input, req.user, req.correlationId);
    } catch (err) {
      if (err.idempotentReplay) res.setHeader('idempotent-replay', 'true');
      throw err;
    }
    if (result.replay) res.setHeader('idempotent-replay', 'true');
    res.location('/appointments/' + result.appointment._id).status(result.status).json(view(result.appointment, fields));
  }));
  app.post('/appointments/:id/cancel', allow('PATIENT', 'RECEPTIONIST'), h(async (req, res) => {
    const appointment = await find(req.params.id, req.user);
    const result = await saga.cancel(appointment, req.user, readReason(req.body?.reason), req.correlationId);
    res.status(result.status).json(view(result.appointment, fields));
  }));

  app.get('/notifications', allow('PATIENT'), h(async (req, res) => {
    const docs = await notifications.find(scope(req.user)).sort({ createdAt: -1 }).limit(100).toArray();
    res.json(docs.map(doc => view(doc, ['patientId', 'appointmentId', 'message', 'read', 'type', 'createdAt'])));
  }));
  app.patch('/notifications/:id/read', allow('PATIENT'), h(async (req, res) => {
    const result = await notifications.updateOne({
      ...scope(req.user), ...appointmentIdFilter(req.params.id)
    }, { $set: { read: true } });
    if (!result.matchedCount) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo');
    res.sendStatus(204);
  }));
  return app;
}

function readReason(raw) {
  if (raw === undefined) return '';
  if (typeof raw !== 'string' || raw.trim().length > 500) throw E.validation('reason', 'Lý do tối đa 500 ký tự');
  return raw.trim();
}

async function ensureAppointmentIndexes(db) {
  for (const [name, key] of [['appointments', 'idempotencyKey'], ['notifications', 'key'], ['processed_events', 'eventId']]) {
    await db.collection(name).createIndex({ [key]: 1 }, { unique: true });
  }
  await db.collection('appointments').createIndex({ status: 1, reconcileAt: 1 });
  await db.collection('appointments').createIndex({ doctorId: 1, startAt: 1 });
  await db.collection('processed_events').createIndex({ doctorId: 1, from: 1, to: 1 });
}

async function main() {
  const db = createDb();
  await db.connect();
  await ensureAppointmentIndexes(db);
  const server = createAppointmentApp(db).listen(process.env.PORT || 3004);
  const stop = () => server.close(() => db.close());
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });
module.exports = { createAppointmentApp, ensureAppointmentIndexes };
