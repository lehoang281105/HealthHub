const path = require('node:path');
const { createApp, AppError, h, requireRole } = require('../../shared/app');
const { createDb, idFilter, isValidId } = require('../../shared/db');
const { isValidDateString } = require('../../shared/errors');
const { createTransition, edges } = require('./saga');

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
  const pendingSaga = () => { throw new AppError(501, 'SAGA_NOT_IMPLEMENTED', 'Saga đặt/hủy lịch chưa được triển khai'); };
  app.post('/appointments', allow('PATIENT', 'RECEPTIONIST'), (req, res) => {
    if (!req.get('Idempotency-Key')) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Thiếu Idempotency-Key');
    pendingSaga();
  });
  app.post('/appointments/:id/cancel', allow('PATIENT', 'RECEPTIONIST'), pendingSaga);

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

async function main() {
  const db = createDb();
  await db.connect();
  for (const [name, key] of [['appointments', 'idempotencyKey'], ['notifications', 'key'], ['processed_events', 'eventId']]) {
    await db.collection(name).createIndex({ [key]: 1 }, { unique: true });
  }
  const server = createAppointmentApp(db).listen(process.env.PORT || 3004);
  const stop = () => server.close(() => db.close());
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });
module.exports = { createAppointmentApp };
