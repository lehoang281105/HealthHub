'use strict';

const path = require('node:path');

const { createDb, newId, isValidId, idFilter } = require('../../shared/db');
const { createApp, E, h, requireAuth, requireRole } = require('../../shared/app');
const { cleanView, todayVN, isValidDateString } = require('../../shared/errors');

const VALID_GENDERS = ['MALE', 'FEMALE', 'OTHER'];
const TOGGLE_STATUSES = ['ACTIVE', 'LOCKED'];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateFullName(raw, required = true) {
  if (raw === undefined || raw === null) {
    if (required) throw E.validation('fullName', 'Họ tên (fullName) là bắt buộc');
    return undefined;
  }
  const trimmed = String(raw).trim();
  if (trimmed.length < 1 || trimmed.length > 100) {
    throw E.badRequest('INVALID_NAME', 'Họ tên sau khi cắt khoảng trắng phải dài từ 1 đến 100 ký tự');
  }
  return trimmed;
}

function validatePhone(raw, required = true) {
  if (raw === undefined || raw === null) {
    if (required) throw E.validation('phone', 'Số điện thoại (phone) là bắt buộc');
    return undefined;
  }
  const phone = String(raw).trim();
  if (!/^0\d{9}$/.test(phone)) {
    throw E.badRequest('INVALID_PHONE', 'Số điện thoại phải gồm đúng 10 chữ số và bắt đầu bằng số 0');
  }
  return phone;
}

function validateDateOfBirth(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const dob = String(raw).trim();
  if (!isValidDateString(dob) || dob >= todayVN()) {
    throw E.badRequest('INVALID_DATE', 'Ngày sinh phải có định dạng YYYY-MM-DD hợp lệ và nằm trong quá khứ');
  }
  return dob;
}

function validateGender(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const gender = String(raw).trim();
  if (!VALID_GENDERS.includes(gender)) {
    throw E.badRequest('INVALID_GENDER', 'Giới tính chỉ chấp nhận MALE, FEMALE hoặc OTHER');
  }
  return gender;
}

function validateAddress(raw) {
  if (raw === undefined || raw === null) return undefined;
  const addr = String(raw).trim();
  return addr.length > 0 ? addr : '';
}

function toPatientView(doc) {
  return cleanView({
    id: String(doc._id),
    accountId: doc.accountId,
    fullName: doc.fullName,
    phone: doc.phone,
    address: doc.address,
    dateOfBirth: doc.dateOfBirth,
    gender: doc.gender,
    status: doc.status,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  });
}

function assertPatientOwnership(user, patientDoc) {
  if (user.role !== 'PATIENT') return;
  const ownsBySubject = user.subjectId && String(patientDoc._id) === String(user.subjectId);
  const ownsByAccount = patientDoc.accountId && String(patientDoc.accountId) === String(user.id);
  if (!ownsBySubject && !ownsByAccount) {
    throw E.forbidden('NOT_OWNER', 'Bạn không có quyền truy cập hồ sơ của bệnh nhân khác');
  }
}

function createPatientApp({ db }) {
  const openapiPath = path.join(__dirname, 'openapi.yaml');
  const app = createApp('patient-service', { db, openapiPath });

  const patientsCol = () => db.collection('patients');

  // 1. Bệnh nhân xem hồ sơ hành chính của chính mình
  app.get(
    '/patients/me',
    requireRole('PATIENT'),
    h(async (req, res) => {
      let doc = null;
      if (req.user.subjectId && isValidId(req.user.subjectId)) {
        doc = await patientsCol().findOne(idFilter(req.user.subjectId));
      }
      if (!doc) {
        doc = await patientsCol().findOne({ accountId: req.user.id });
      }
      if (!doc) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy hồ sơ bệnh nhân');
      }
      res.json(toPatientView(doc));
    })
  );

  // 2. Lễ tân / ADMIN tìm kiếm bệnh nhân theo tên hoặc SĐT (tối đa 50 bản ghi)
  app.get(
    '/patients',
    requireRole('RECEPTIONIST', 'ADMIN'),
    h(async (req, res) => {
      const keyword = req.query.keyword ? String(req.query.keyword).trim() : '';
      const filter = keyword
        ? {
            $or: [
              { fullName: { $regex: escapeRegex(keyword), $options: 'i' } },
              { phone: { $regex: escapeRegex(keyword) } },
            ],
          }
        : {};

      const docs = await patientsCol().find(filter).sort({ createdAt: -1 }).limit(50).toArray();
      res.json(docs.map(toPatientView));
    })
  );

  // 3. Lễ tân tạo hồ sơ cho bệnh nhân vãng lai (chưa có tài khoản)
  app.post(
    '/patients',
    requireRole('RECEPTIONIST'),
    h(async (req, res) => {
      const body = req.body || {};
      const fullName = validateFullName(body.fullName, true);
      const phone = validatePhone(body.phone, true);
      const address = validateAddress(body.address);
      const dateOfBirth = validateDateOfBirth(body.dateOfBirth);
      const gender = validateGender(body.gender);

      const nowIso = new Date().toISOString();
      const doc = {
        _id: newId(),
        fullName,
        phone,
        ...(address ? { address } : {}),
        ...(dateOfBirth ? { dateOfBirth } : {}),
        ...(gender ? { gender } : {}),
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      try {
        await patientsCol().insertOne(doc);
      } catch (err) {
        if (err && err.code === 11000) {
          throw E.conflict('PHONE_EXISTS', 'Số điện thoại đã được sử dụng');
        }
        throw err;
      }

      res.setHeader('Location', `/patients/${doc._id}`);
      res.status(201).json(toPatientView(doc));
    })
  );

  // 4. Xem chi tiết bệnh nhân (PATIENT chỉ xem được chính mình; nhân viên xem được tất cả)
  app.get(
    '/patients/:id',
    requireAuth,
    h(async (req, res) => {
      const { id } = req.params;
      if (!isValidId(id)) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy hồ sơ bệnh nhân');
      }

      const doc = await patientsCol().findOne(idFilter(id));
      if (!doc) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy hồ sơ bệnh nhân');
      }

      assertPatientOwnership(req.user, doc);
      res.json(toPatientView(doc));
    })
  );

  // 5. Cập nhật thông tin hành chính (PATIENT chính mình hoặc RECEPTIONIST)
  app.patch(
    '/patients/:id',
    requireRole('PATIENT', 'RECEPTIONIST'),
    h(async (req, res) => {
      const { id } = req.params;
      if (!isValidId(id)) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy hồ sơ bệnh nhân');
      }

      const existing = await patientsCol().findOne(idFilter(id));
      if (!existing) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy hồ sơ bệnh nhân');
      }

      assertPatientOwnership(req.user, existing);

      const body = req.body || {};
      const $set = { updatedAt: new Date().toISOString() };
      const $unset = {};

      if (body.fullName !== undefined) {
        $set.fullName = validateFullName(body.fullName, true);
      }
      if (body.phone !== undefined) {
        $set.phone = validatePhone(body.phone, true);
      }
      if (body.address !== undefined) {
        const addr = validateAddress(body.address);
        if (addr) $set.address = addr;
        else $unset.address = '';
      }
      if (body.dateOfBirth !== undefined) {
        if (body.dateOfBirth === null || body.dateOfBirth === '') {
          $unset.dateOfBirth = '';
        } else {
          $set.dateOfBirth = validateDateOfBirth(body.dateOfBirth);
        }
      }
      if (body.gender !== undefined) {
        if (body.gender === null || body.gender === '') {
          $unset.gender = '';
        } else {
          $set.gender = validateGender(body.gender);
        }
      }

      const updateOp = { $set };
      if (Object.keys($unset).length > 0) {
        updateOp.$unset = $unset;
      }

      let updated;
      try {
        updated = await patientsCol().findOneAndUpdate(idFilter(id), updateOp, { returnDocument: 'after' });
      } catch (err) {
        if (err && err.code === 11000) {
          throw E.conflict('PHONE_EXISTS', 'Số điện thoại đã được sử dụng');
        }
        throw err;
      }

      res.json(toPatientView(updated));
    })
  );

  // 6. ADMIN khóa / mở hồ sơ bệnh nhân
  app.patch(
    '/patients/:id/status',
    requireRole('ADMIN'),
    h(async (req, res) => {
      const { id } = req.params;
      const { status } = req.body || {};

      if (status === undefined || status === null || String(status).trim() === '') {
        throw E.validation('status', 'status là bắt buộc');
      }
      if (!TOGGLE_STATUSES.includes(status)) {
        throw E.unprocessable('INVALID_STATUS', 'Trạng thái bệnh nhân chỉ chấp nhận ACTIVE hoặc LOCKED');
      }
      if (!isValidId(id)) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy hồ sơ bệnh nhân');
      }

      const existing = await patientsCol().findOne(idFilter(id));
      if (!existing) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy hồ sơ bệnh nhân');
      }

      if (existing.status === 'INACTIVE' || existing.status === status) {
        throw E.conflict(
          'INVALID_STATUS_TRANSITION',
          `Không thể chuyển trạng thái bệnh nhân từ ${existing.status} sang ${status}`
        );
      }

      const updated = await patientsCol().findOneAndUpdate(
        idFilter(id),
        { $set: { status, updatedAt: new Date().toISOString() } },
        { returnDocument: 'after' }
      );

      res.json(toPatientView(updated));
    })
  );

  // 7. Nội bộ: Identity tạo hồ sơ bệnh nhân khi đăng ký (idempotent theo accountId)
  app.post(
    '/internal/patients',
    h(async (req, res) => {
      const body = req.body || {};
      const headerKey = req.header('idempotency-key');
      const accountId = body.accountId ? String(body.accountId).trim() : headerKey ? String(headerKey).trim() : '';

      if (!accountId) {
        throw E.validation('accountId', 'accountId (hoặc header Idempotency-Key) là bắt buộc');
      }

      const existing = await patientsCol().findOne({ accountId });
      if (existing) {
        res.setHeader('idempotent-replay', 'true');
        return res.status(200).json(toPatientView(existing));
      }

      const fullName = validateFullName(body.fullName, true);
      const phone = validatePhone(body.phone, true);
      const address = validateAddress(body.address);
      const dateOfBirth = validateDateOfBirth(body.dateOfBirth);
      const gender = validateGender(body.gender);

      const nowIso = new Date().toISOString();
      const doc = {
        _id: newId(),
        accountId,
        fullName,
        phone,
        ...(address ? { address } : {}),
        ...(dateOfBirth ? { dateOfBirth } : {}),
        ...(gender ? { gender } : {}),
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      try {
        await patientsCol().insertOne(doc);
      } catch (err) {
        if (err && err.code === 11000) {
          // Phân biệt race-condition gửi lặp cùng accountId với lỗi trùng số điện thoại
          const replayDoc = await patientsCol().findOne({ accountId });
          if (replayDoc) {
            res.setHeader('idempotent-replay', 'true');
            return res.status(200).json(toPatientView(replayDoc));
          }
          throw E.conflict('PHONE_EXISTS', 'Số điện thoại đã được sử dụng');
        }
        throw err;
      }

      res.setHeader('Location', `/patients/${doc._id}`);
      return res.status(201).json(toPatientView(doc));
    })
  );

  // 8. Nội bộ: Appointment tra cứu nhanh trạng thái bệnh nhân để kiểm tra BR01
  app.get(
    '/internal/patients/:id',
    h(async (req, res) => {
      const { id } = req.params;
      if (!isValidId(id)) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy bệnh nhân');
      }

      const doc = await patientsCol().findOne(idFilter(id));
      if (!doc) {
        throw E.notFound('PATIENT_NOT_FOUND', 'Không tìm thấy bệnh nhân');
      }

      res.json({
        id: String(doc._id),
        status: doc.status,
        fullName: doc.fullName,
        phone: doc.phone,
      });
    })
  );

  return app;
}

async function ensurePatientIndexes(db) {
  const patients = db.collection('patients');
  await patients.createIndex({ phone: 1 }, { unique: true });
  await patients.createIndex(
    { accountId: 1 },
    {
      unique: true,
      partialFilterExpression: { accountId: { $type: 'string' } },
    }
  );
}

async function start() {
  const port = Number(process.env.PORT) || 3002;
  const mongoUrl = process.env.MONGO_URL || process.env.MONGO_URL_PATIENT || 'mongodb://localhost:27017/patient';
  const db = createDb(mongoUrl);

  await db.connect();
  await ensurePatientIndexes(db);
  const app = createPatientApp({ db });

  const server = app.listen(port, () => {
    app.logger.info({ port }, 'patient-service listening');
  });

  const shutdown = async () => {
    server.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return { app, server, db };
}

if (require.main === module) {
  start().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  createPatientApp,
  ensurePatientIndexes,
  start,
};
