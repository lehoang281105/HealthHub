'use strict';

const path = require('node:path');

const { createDb, newId, isValidId, idFilter } = require('../../shared/db');
const { createApp, E, h, requireRole } = require('../../shared/app');
const { cleanView, DependencyError } = require('../../shared/errors');
const { call } = require('../../shared/http');

const READABLE_APPOINTMENT_STATUSES = ['IN_PROGRESS', 'COMPLETED'];

function str(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function parsePrescriptions(raw) {
  if (!Array.isArray(raw)) throw E.validation('prescriptions', 'prescriptions phải là mảng');
  return raw.map((item, i) => {
    const name = str(item?.name);
    if (!name) throw E.validation(`prescriptions[${i}].name`, `Thuốc thứ ${i + 1} thiếu tên`);
    for (const key of ['dosage', 'instructions']) {
      if (item[key] !== undefined && typeof item[key] !== 'string') {
        throw E.validation(`prescriptions[${i}].${key}`, `prescriptions[${i}].${key} phải là chuỗi`);
      }
    }
    return { name, dosage: str(item.dosage), instructions: str(item.instructions) };
  });
}

// Chỉ nhận các trường được phép; trường nào vắng mặt thì không động tới (bản vá từng phần).
function parseRecordFields(body) {
  const out = {};
  if (body?.symptoms !== undefined) {
    if (typeof body.symptoms !== 'string') throw E.validation('symptoms', 'symptoms phải là chuỗi');
    out.symptoms = body.symptoms.trim();
  }
  if (body?.diagnosis !== undefined) {
    if (typeof body.diagnosis !== 'string') throw E.validation('diagnosis', 'diagnosis phải là chuỗi');
    out.diagnosis = body.diagnosis.trim();
  }
  if (body?.prescriptions !== undefined) out.prescriptions = parsePrescriptions(body.prescriptions);
  return out;
}

function toRecordView(doc) {
  return cleanView({
    id: String(doc._id),
    appointmentId: doc.appointmentId,
    patientId: doc.patientId,
    doctorId: doc.doctorId,
    status: doc.status,
    symptoms: doc.symptoms,
    diagnosis: doc.diagnosis || undefined,
    prescriptions: doc.prescriptions || [],
    finalizedAt: doc.finalizedAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  });
}

function toAddendumView(doc) {
  return cleanView({
    id: String(doc._id), recordId: doc.recordId, reason: doc.reason, content: doc.content, by: doc.by, at: doc.at,
  });
}

function toAccessLogView(doc) {
  return cleanView({
    id: String(doc._id), recordId: doc.recordId, actorId: doc.actorId, role: doc.role,
    action: doc.action, at: doc.at, correlationId: doc.correlationId,
  });
}

function createMedicalRecordApp({ db, appointmentUrl = process.env.APPOINTMENT_SERVICE_URL } = {}) {
  const app = createApp('medical-record-service', { db, openapiPath: path.join(__dirname, 'openapi.yaml') });

  const records = db.collection('records');
  const addenda = db.collection('addenda');
  const accessLogs = db.collection('access_logs');

  async function logAccess(req, recordIds, action) {
    const ids = [].concat(recordIds);
    if (ids.length === 0) return;
    const at = new Date();
    await accessLogs.insertMany(ids.map(recordId => ({
      _id: newId(), recordId: String(recordId), actorId: req.user.id, role: req.user.role,
      action, at, correlationId: req.correlationId,
    })));
  }

  function assertId(id) {
    if (!isValidId(id)) throw E.badRequest('INVALID_ID', 'ID không hợp lệ');
  }

  async function findRecord(id) {
    assertId(id);
    const doc = await records.findOne(idFilter(id));
    if (!doc) throw E.notFound('RECORD_NOT_FOUND', 'Không tìm thấy hồ sơ khám');
    return doc;
  }

  function assertAssignedDoctor(req, record) {
    if (record.doctorId !== req.user.subjectId) {
      throw E.forbidden('NOT_ASSIGNED_DOCTOR', 'Chỉ bác sĩ phụ trách mới được thao tác trên hồ sơ này');
    }
  }

  // Bệnh nhân chỉ thấy hồ sơ ĐÃ CHỐT của chính mình.
  function assertPatientMayView(req, record) {
    if (req.user.role !== 'PATIENT') return;
    if (record.patientId !== req.user.subjectId) throw E.forbidden('NOT_OWNER', 'Hồ sơ không thuộc về bạn');
    if (record.status !== 'FINALIZED') throw E.notFound('RECORD_NOT_FOUND', 'Không tìm thấy hồ sơ khám');
  }

  // Gọi Appointment: timeout 1 s, retry 1. Không phản hồi → 503, KHÔNG tạo hồ sơ.
  async function fetchAppointment(appointmentId, correlationId) {
    try {
      return await call(appointmentUrl, `/internal/appointments/${encodeURIComponent(appointmentId)}`, {
        service: 'appointment-service', timeoutMs: 1000, retries: 1, correlationId,
      });
    } catch (err) {
      if (err instanceof DependencyError) {
        throw E.unavailable('APPOINTMENT_UNAVAILABLE', 'Không xác minh được lịch hẹn, vui lòng thử lại sau');
      }
      throw err; // 404/400 từ Appointment giữ nguyên
    }
  }

  // ===== Tạo hồ sơ (BR07) =====
  app.post('/records', requireRole('DOCTOR'), h(async (req, res) => {
    const appointmentId = req.body?.appointmentId;
    if (!appointmentId || typeof appointmentId !== 'string') {
      throw E.validation('appointmentId', 'appointmentId là bắt buộc');
    }
    const fields = parseRecordFields(req.body);

    const appt = await fetchAppointment(appointmentId, req.correlationId);
    if (!READABLE_APPOINTMENT_STATUSES.includes(appt.status)) {
      throw E.unprocessable('APPOINTMENT_NOT_IN_PROGRESS', 'Chỉ lập hồ sơ khi lịch đang khám hoặc đã hoàn tất');
    }
    if (appt.doctorId !== req.user.subjectId) {
      throw E.forbidden('NOT_ASSIGNED_DOCTOR', 'Bạn không phải bác sĩ phụ trách lịch này');
    }

    const now = new Date();
    const doc = {
      _id: newId(), appointmentId, patientId: appt.patientId, doctorId: appt.doctorId, status: 'DRAFT',
      symptoms: fields.symptoms ?? '', diagnosis: fields.diagnosis ?? '', prescriptions: fields.prescriptions ?? [],
      createdAt: now, updatedAt: now,
    };
    try {
      await records.insertOne(doc);
    } catch (err) {
      if (err.code === 11000) throw E.conflict('RECORD_EXISTS', 'Lịch hẹn này đã có hồ sơ khám');
      throw err;
    }
    await logAccess(req, doc._id, 'CREATE');
    res.status(201).location(`/records/${doc._id}`).json(toRecordView(doc));
  }));

  // ===== Danh sách =====
  app.get('/records', requireRole('DOCTOR', 'PATIENT'), h(async (req, res) => {
    const { patientId } = req.query;
    let filter;
    if (req.user.role === 'PATIENT') {
      if (patientId && patientId !== req.user.subjectId) throw E.forbidden('NOT_OWNER', 'Chỉ được xem hồ sơ của chính mình');
      filter = { patientId: req.user.subjectId, status: 'FINALIZED' };
    } else {
      if (!patientId) throw E.validation('patientId', 'Bác sĩ cần truyền patientId');
      filter = { patientId };
    }
    const docs = await records.find(filter).sort({ createdAt: -1 }).limit(100).toArray();
    await logAccess(req, docs.map(d => d._id), 'VIEW');
    res.json(docs.map(toRecordView));
  }));

  // ===== Chi tiết kèm bản đính chính =====
  app.get('/records/:id', requireRole('DOCTOR', 'PATIENT'), h(async (req, res) => {
    const record = await findRecord(req.params.id);
    assertPatientMayView(req, record);
    const list = await addenda.find({ recordId: String(record._id) }).sort({ at: 1 }).toArray();
    await logAccess(req, record._id, 'VIEW');
    res.json({ ...toRecordView(record), addenda: list.map(toAddendumView) });
  }));

  // ===== Sửa bản nháp =====
  app.patch('/records/:id', requireRole('DOCTOR'), h(async (req, res) => {
    const record = await findRecord(req.params.id);
    assertAssignedDoctor(req, record);
    const fields = parseRecordFields(req.body);
    if (Object.keys(fields).length === 0) throw E.validation('body', 'Cần ít nhất một trường để cập nhật');

    // Cập nhật có điều kiện: hồ sơ vừa được chốt giữa chừng thì không sửa đè.
    const updated = await records.findOneAndUpdate(
      { _id: record._id, status: 'DRAFT' },
      { $set: { ...fields, updatedAt: new Date() } },
      { returnDocument: 'after' }
    );
    if (!updated) throw E.conflict('RECORD_FINALIZED', 'Hồ sơ đã chốt, chỉ được lập bản đính chính');
    await logAccess(req, record._id, 'UPDATE');
    res.json(toRecordView(updated));
  }));

  // ===== Chốt hồ sơ =====
  app.post('/records/:id/finalize', requireRole('DOCTOR'), h(async (req, res) => {
    const record = await findRecord(req.params.id);
    assertAssignedDoctor(req, record);
    if (record.status === 'FINALIZED') throw E.conflict('ALREADY_FINALIZED', 'Hồ sơ đã được chốt');
    if (!str(record.diagnosis)) throw E.unprocessable('DIAGNOSIS_REQUIRED', 'Cần có chẩn đoán trước khi chốt hồ sơ');

    const now = new Date();
    const finalized = await records.findOneAndUpdate(
      { _id: record._id, status: 'DRAFT' },
      { $set: { status: 'FINALIZED', finalizedAt: now, updatedAt: now } },
      { returnDocument: 'after' }
    );
    if (!finalized) throw E.conflict('ALREADY_FINALIZED', 'Hồ sơ đã được chốt');
    await logAccess(req, record._id, 'FINALIZE');
    res.json(toRecordView(finalized));
  }));

  // ===== Bản đính chính =====
  app.post('/records/:id/addenda', requireRole('DOCTOR'), h(async (req, res) => {
    const record = await findRecord(req.params.id);
    assertAssignedDoctor(req, record);
    if (record.status !== 'FINALIZED') {
      throw E.conflict('RECORD_NOT_FINALIZED', 'Chỉ lập bản đính chính cho hồ sơ đã chốt');
    }
    const reason = str(req.body?.reason);
    if (!reason) throw E.unprocessable('REASON_REQUIRED', 'Bản đính chính phải có lý do');
    const content = str(req.body?.content);
    if (!content) throw E.validation('content', 'content là bắt buộc');

    const doc = { _id: newId(), recordId: String(record._id), reason, content, by: req.user.id, at: new Date() };
    await addenda.insertOne(doc);
    await logAccess(req, record._id, 'ADDENDUM');
    res.status(201).location(`/records/${record._id}/addenda/${doc._id}`).json(toAddendumView(doc));
  }));

  // ===== Nhật ký truy cập =====
  app.get('/records/:id/access-logs', requireRole('ADMIN'), h(async (req, res) => {
    const record = await findRecord(req.params.id);
    const logs = await accessLogs.find({ recordId: String(record._id) }).sort({ at: -1 }).toArray();
    res.json(logs.map(toAccessLogView));
  }));

  return app;
}

async function main() {
  const db = createDb();
  await db.connect();

  await db.collection('records').createIndex({ appointmentId: 1 }, { unique: true });
  await db.collection('records').createIndex({ patientId: 1 });
  await db.collection('addenda').createIndex({ recordId: 1, at: 1 });
  await db.collection('access_logs').createIndex({ recordId: 1, at: -1 });

  const server = createMedicalRecordApp({ db }).listen(process.env.PORT || 3005);
  const stop = () => server.close(() => db.close());
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });

module.exports = { createMedicalRecordApp };
