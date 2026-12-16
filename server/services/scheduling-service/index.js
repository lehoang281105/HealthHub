'use strict';

const path = require('node:path');
const crypto = require('node:crypto');

const { createDb, ObjectId, idFilter } = require('../../shared/db');
const { createApp, E, h, requireAuth, requireRole } = require('../../shared/app');
const { cleanView, todayVN, isValidDateString } = require('../../shared/errors');
const { startOutbox } = require('./outbox');

const SLOT_MINUTES = Number(process.env.SLOT_MINUTES) || 30;
// 'naive' chỉ dùng cho TN3 "trước" (đọc rồi ghi); mặc định là cập nhật nguyên tử.
const HOLD_MODE = process.env.HOLD_MODE === 'naive' ? 'naive' : 'atomic';

function assertValidId(id) {
  if (!/^[0-9a-fA-F]{24}$/.test(String(id))) {
    throw E.badRequest('INVALID_ID', 'ID không hợp lệ');
  }
}

function validateName(raw) {
  const name = String(raw ?? '').trim();
  if (name.length < 1 || name.length > 100) {
    throw E.badRequest('INVALID_NAME', 'Tên phải dài từ 1 đến 100 ký tự');
  }
  return name;
}

function toSpecialtyView(doc) {
  return cleanView({ id: String(doc._id), name: doc.name });
}

function toDoctorView(doc) {
  return cleanView({ id: String(doc._id), name: doc.name, specialtyId: String(doc.specialtyId) });
}

function parseSchedulePayload(body) {
  const { date, startTime, endTime } = body || {};
  if (!date || !startTime || !endTime) {
    throw E.validation('date/startTime/endTime', 'Bắt buộc có date, startTime, endTime');
  }
  if (!isValidDateString(date)) throw E.badRequest('INVALID_DATE', 'Ngày không hợp lệ (YYYY-MM-DD)');
  if (date < todayVN()) throw E.badRequest('INVALID_DATE', 'Ngày không được là ngày trong quá khứ');
  if (!/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
    throw E.badRequest('INVALID_TIME', 'Giờ phải có định dạng HH:MM');
  }
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (endMin <= startMin) throw E.unprocessable('INVALID_TIME_RANGE', 'endTime phải sau startTime');
  if ((endMin - startMin) % SLOT_MINUTES !== 0) {
    throw E.unprocessable('INVALID_TIME_RANGE', `Khoảng thời gian phải chia hết cho ${SLOT_MINUTES} phút`);
  }
  return { date, startTime, endTime, startMin, endMin };
}

function toLeaveView(doc) {
  return cleanView({
    id: String(doc._id),
    doctorId: doc.doctorId,
    from: doc.from,
    to: doc.to,
    reason: doc.reason,
    affectedCount: doc.affectedCount,
    createdAt: doc.createdAt,
  });
}

function parseLeaveBody(body) {
  const { from, to, reason } = body || {};
  if (!from || !to || typeof from !== 'string' || typeof to !== 'string' ||
      Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
    throw E.badRequest('INVALID_TIME', 'from/to phải là thời điểm ISO 8601 hợp lệ');
  }
  const fromDate = new Date(from);
  const toDate = new Date(to);
  if (toDate <= fromDate) throw E.unprocessable('INVALID_TIME_RANGE', 'to phải sau from');
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw E.unprocessable('REASON_REQUIRED', 'Lịch nghỉ phải có lý do');
  }
  return { from: fromDate, to: toDate, reason: reason.trim() };
}

function toHeldSlotView(doc) {
  return cleanView({
    id: String(doc._id),
    doctorId: doc.doctorId,
    startAt: doc.startAt,
    endAt: doc.endAt,
    status: doc.status,
    appointmentId: doc.appointmentId,
    heldAt: doc.heldAt,
  });
}

function toSlotView(doc) {
  return cleanView({
    id: String(doc._id),
    doctorId: doc.doctorId,
    startAt: doc.startAt,
    endAt: doc.endAt,
    status: doc.status,
  });
}

function parseHoldBody(body) {
  const { appointmentId, deadline } = body || {};
  if (!appointmentId || typeof appointmentId !== 'string') {
    throw E.validation('appointmentId', 'appointmentId là bắt buộc');
  }
  if (deadline !== undefined && Number.isNaN(Date.parse(deadline))) {
    throw E.badRequest('INVALID_DEADLINE', 'deadline phải là thời điểm ISO 8601 hợp lệ');
  }
  return { appointmentId, deadline: deadline ? Date.parse(deadline) : null };
}

function createSchedulingApp({ db }) {
  const app = createApp('scheduling-service', { db, openapiPath: path.join(__dirname, 'openapi.yaml') });

  const specialties = db.collection('specialties');
  const doctors = db.collection('doctors');
  const schedules = db.collection('work_schedules');
  const slots = db.collection('slots');
  const leaves = db.collection('leaves');

  // ===== Chuyên khoa =====
  app.get('/specialties', requireAuth, h(async (_req, res) => {
    const docs = await specialties.find().sort({ name: 1 }).toArray();
    res.json(docs.map(toSpecialtyView));
  }));

  app.post('/specialties', requireRole('ADMIN'), h(async (req, res) => {
    const name = validateName(req.body?.name);
    let doc;
    try {
      doc = await specialties.insertOne({ name });
    } catch (err) {
      if (err.code === 11000) throw E.conflict('SPECIALTY_EXISTS', 'Chuyên khoa đã tồn tại');
      throw err;
    }
    res.status(201).json(toSpecialtyView(await specialties.findOne({ _id: doc.insertedId })));
  }));

  // ===== Bác sĩ =====
  app.get('/doctors', requireAuth, h(async (req, res) => {
    const filter = {};
    if (req.query.specialtyId) {
      assertValidId(req.query.specialtyId);
      filter.specialtyId = req.query.specialtyId;
    }
    const docs = await doctors.find(filter).sort({ name: 1 }).toArray();
    res.json(docs.map(toDoctorView));
  }));

  app.post('/doctors', requireRole('ADMIN'), h(async (req, res) => {
    const name = validateName(req.body?.name);
    const specialtyId = req.body?.specialtyId;
    if (!specialtyId) throw E.validation('specialtyId', 'Chuyên khoa (specialtyId) là bắt buộc');
    assertValidId(specialtyId);
    const specialty = await specialties.findOne(idFilter(specialtyId));
    if (!specialty) throw E.notFound('SPECIALTY_NOT_FOUND', 'Không tìm thấy chuyên khoa');
    const { insertedId } = await doctors.insertOne({ name, specialtyId });
    res.status(201).json(toDoctorView(await doctors.findOne({ _id: insertedId })));
  }));

  // ===== Lịch làm việc → sinh khung giờ =====
  app.post('/doctors/:id/schedules', requireRole('RECEPTIONIST', 'ADMIN'), h(async (req, res) => {
    assertValidId(req.params.id);
    const doctor = await doctors.findOne(idFilter(req.params.id));
    if (!doctor) throw E.notFound('DOCTOR_NOT_FOUND', 'Không tìm thấy bác sĩ');

    const payload = parseSchedulePayload(req.body);
    const { date, startTime, endTime, startMin, endMin } = payload;

    // Kiểm tra trùng lịch (chồng lấn) — cùng bác sĩ, cùng ngày
    const overlap = await schedules.findOne({
      doctorId: req.params.id,
      date,
      startTime: { $lt: endTime },
      endTime: { $gt: startTime },
    });
    if (overlap) throw E.conflict('SCHEDULE_OVERLAP', 'Lịch làm việc chồng lấn với lịch đã có');

    const { insertedId } = await schedules.insertOne({ doctorId: req.params.id, date, startTime, endTime });

    // Sinh khung giờ
    const docs = [];
    for (let m = startMin; m < endMin; m += SLOT_MINUTES) {
      const hh = String(Math.floor(m / 60)).padStart(2, '0');
      const mm = String(m % 60).padStart(2, '0');
      const startAt = new Date(`${date}T${hh}:${mm}:00+07:00`);
      const endAt = new Date(startAt.getTime() + SLOT_MINUTES * 60 * 1000);
      docs.push({ doctorId: req.params.id, startAt, endAt, status: 'AVAILABLE' });
    }
    let insertedSlots = 0;
    try {
      const r = await slots.insertMany(docs, { ordered: false });
      insertedSlots = r.insertedCount;
    } catch (err) {
      // 11000 = trùng khung giờ (unique doctorId+startAt) → bỏ qua, vẫn trả lịch
      if (err.code !== 11000) throw err;
    }

    res.status(201).json({
      schedule: cleanView({ id: String(insertedId), doctorId: req.params.id, date, startTime, endTime }),
      slotsCreated: insertedSlots,
    });
  }));

  // ===== Lịch nghỉ đột xuất (+ outbox) =====
  app.post('/doctors/:id/leaves', requireRole('DOCTOR', 'ADMIN'), h(async (req, res) => {
    assertValidId(req.params.id);
    if (req.user.role === 'DOCTOR' && req.user.subjectId !== req.params.id) {
      throw E.forbidden('NOT_OWNER', 'Bác sĩ chỉ được khai báo lịch nghỉ của chính mình');
    }
    const doctor = await doctors.findOne(idFilter(req.params.id));
    if (!doctor) throw E.notFound('DOCTOR_NOT_FOUND', 'Không tìm thấy bác sĩ');

    const { from, to, reason } = parseLeaveBody(req.body);

    const overlap = await leaves.findOne({ doctorId: req.params.id, from: { $lt: to }, to: { $gt: from } });
    if (overlap) throw E.conflict('LEAVE_OVERLAP', 'Lịch nghỉ chồng lấn với lịch nghỉ đã có');

    // Khóa slot trống trong khoảng nghỉ: AVAILABLE -> BLOCKED (slot HELD giữ nguyên, do Appointment xử lý)
    const range = { doctorId: req.params.id, startAt: { $gte: from, $lt: to } };
    await slots.updateMany({ ...range, status: 'AVAILABLE' }, { $set: { status: 'BLOCKED' } });
    const affectedCount = await slots.countDocuments({ ...range, status: 'HELD' });

    const _id = new ObjectId().toHexString();
    const createdAt = new Date();
    const event = {
      eventId: crypto.randomUUID(),
      type: 'DOCTOR_LEAVE',
      occurredAt: createdAt.toISOString(),
      payload: {
        leaveId: _id,
        doctorId: req.params.id,
        from: from.toISOString(),
        to: to.toISOString(),
        reason,
      },
    };
    // Outbox mức document: sự kiện nằm cùng document, published: false cho tới khi phát xong
    await leaves.insertOne({
      _id, doctorId: req.params.id, from, to, reason, affectedCount, createdAt, event, published: false,
    });

    res.status(201).location(`/doctors/${req.params.id}/leaves/${_id}`)
      .json(toLeaveView({ _id, doctorId: req.params.id, from, to, reason, affectedCount, createdAt }));
  }));

  // ===== Khung giờ trống theo ngày =====
  app.get('/doctors/:id/slots', requireAuth, h(async (req, res) => {
    assertValidId(req.params.id);
    const doctor = await doctors.findOne(idFilter(req.params.id));
    if (!doctor) throw E.notFound('DOCTOR_NOT_FOUND', 'Không tìm thấy bác sĩ');

    const { date } = req.query;
    if (!isValidDateString(date)) throw E.badRequest('INVALID_DATE', 'Thiếu hoặc sai tham số date (YYYY-MM-DD)');

    const start = Date.parse(`${date}T00:00:00+07:00`);
    const docs = await slots.find({
      doctorId: req.params.id,
      status: 'AVAILABLE',
      startAt: { $gte: new Date(start), $lt: new Date(start + 86400000), $gt: new Date() },
    }).sort({ startAt: 1 }).toArray();

    res.json(docs.map(doc => cleanView({
      id: String(doc._id),
      doctorId: doc.doctorId,
      startAt: doc.startAt,
      endAt: doc.endAt,
      status: doc.status,
    })));
  }));

  // ===== Xóa khung giờ chưa có lịch =====
  app.delete('/slots/:id', requireRole('RECEPTIONIST', 'ADMIN'), h(async (req, res) => {
    assertValidId(req.params.id);
    const deleted = await slots.findOneAndDelete({
      ...idFilter(req.params.id),
      status: { $in: ['AVAILABLE', 'BLOCKED'] },
    });
    if (deleted) return res.status(204).end();

    const cur = await slots.findOne(idFilter(req.params.id));
    if (!cur) throw E.notFound('SLOT_NOT_FOUND', 'Không tìm thấy khung giờ');
    throw E.conflict('SLOT_HAS_APPOINTMENT', 'Khung giờ đang có lịch hẹn, không thể xóa');
  }));

  // ===== Nội bộ: giữ / trả giờ (Appointment và worker gọi) =====
  app.post('/internal/slots/:id/hold', h(async (req, res) => {
    assertValidId(req.params.id);
    const { appointmentId, deadline } = parseHoldBody(req.body);
    const now = new Date();

    // Yêu cầu tới sau hạn chót (bị kẹt trên đường) không được giữ giờ nữa,
    // trừ khi chính lịch này đã giữ được giờ từ trước (gửi lại → idempotent).
    if (deadline !== null && Date.now() > deadline) {
      const existing = await slots.findOne({ ...idFilter(req.params.id), appointmentId });
      if (!existing) throw E.conflict('HOLD_EXPIRED', 'Yêu cầu giữ giờ đã quá hạn');
    }

    let held = null;
    if (HOLD_MODE === 'atomic') {
      // Cập nhật nguyên tử có điều kiện: hai yêu cầu đồng thời không thể cùng thắng.
      held = await slots.findOneAndUpdate(
        { ...idFilter(req.params.id), status: 'AVAILABLE', startAt: { $gt: now } },
        { $set: { status: 'HELD', appointmentId, heldAt: new Date() } },
        { returnDocument: 'after' }
      );
    } else {
      // Chế độ "trước" cho TN3: đọc rồi ghi (có khe hở giữa đọc và ghi).
      const current = await slots.findOne(idFilter(req.params.id));
      if (current && current.status === 'AVAILABLE' && current.startAt > now) {
        await slots.updateOne(
          idFilter(req.params.id),
          { $set: { status: 'HELD', appointmentId, heldAt: new Date() } }
        );
        held = await slots.findOne(idFilter(req.params.id));
      }
    }

    if (held) return res.json(toHeldSlotView(held));

    const cur = await slots.findOne(idFilter(req.params.id));
    if (!cur) throw E.notFound('SLOT_NOT_FOUND', 'Không tìm thấy khung giờ');
    if (cur.status === 'HELD' && cur.appointmentId === appointmentId) {
      return res.json(toHeldSlotView(cur)); // gửi lại → 200
    }
    if (cur.status === 'BLOCKED') throw E.conflict('SLOT_UNAVAILABLE', 'Khung giờ đã bị khóa do lịch nghỉ');
    if (cur.startAt <= now) throw E.unprocessable('SLOT_IN_PAST', 'Khung giờ đã qua');
    throw E.conflict('SLOT_UNAVAILABLE', 'Khung giờ không còn trống');
  }));

  app.post('/internal/slots/:id/release', h(async (req, res) => {
    assertValidId(req.params.id);
    const { appointmentId } = req.body || {};
    if (!appointmentId) throw E.validation('appointmentId', 'appointmentId là bắt buộc');

    // Trả giờ nguyên tử: chỉ trả khi chính lịch này đang giữ khung giờ.
    const released = await slots.findOneAndUpdate(
      { ...idFilter(req.params.id), status: 'HELD', appointmentId },
      { $set: { status: 'AVAILABLE' }, $unset: { appointmentId: '', heldAt: '' } },
      { returnDocument: 'after' }
    );
    if (released) return res.json(toSlotView(released));

    // Idempotent: trả lần hai (slot đã AVAILABLE, không còn chủ) vẫn 200.
    const cur = await slots.findOne(idFilter(req.params.id));
    if (!cur) throw E.notFound('SLOT_NOT_FOUND', 'Không tìm thấy khung giờ');
    if (cur.status === 'AVAILABLE') return res.json(toSlotView(cur));
    if (cur.status === 'HELD' && cur.appointmentId !== appointmentId) {
      throw E.conflict('HOLD_MISMATCH', 'Khung giờ đang được giữ bởi lịch khác');
    }
    throw E.conflict('HOLD_MISMATCH', 'Khung giờ không thuộc lịch này');
  }));

  app.get('/internal/slots/holds/:appointmentId', h(async (req, res) => {
    const doc = await slots.findOne({ appointmentId: req.params.appointmentId, status: 'HELD' });
    if (!doc) throw E.notFound('HOLD_NOT_FOUND', 'Không có khung giờ nào đang giữ cho lịch này');
    res.json(toHeldSlotView(doc));
  }));

  return app;
}

async function main() {
  const db = createDb();
  await db.connect();

  await db.collection('specialties').createIndex({ name: 1 }, { unique: true });
  await db.collection('doctors').createIndex({ specialtyId: 1 });
  await db.collection('work_schedules').createIndex({ doctorId: 1, date: 1, startTime: 1 });
  await db.collection('slots').createIndex({ doctorId: 1, startAt: 1 }, { unique: true });
  await db.collection('slots').createIndex({ status: 1, startAt: 1 });
  await db.collection('slots').createIndex({ appointmentId: 1 });
  await db.collection('leaves').createIndex({ doctorId: 1, from: 1, to: 1 });
  await db.collection('leaves').createIndex({ published: 1, _id: 1 });

  const server = createSchedulingApp({ db }).listen(process.env.PORT || 3003);
  const outbox = startOutbox({ db });
  const stop = () => { outbox.stop().finally(() => server.close(() => db.close())); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });

module.exports = { createSchedulingApp };
