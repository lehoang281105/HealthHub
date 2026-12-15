'use strict';

const path = require('node:path');

const { createDb } = require('../../shared/db');
const { createApp, E, h, requireAuth, requireRole } = require('../../shared/app');
const { cleanView } = require('../../shared/errors');

const RECORD_OWNERS = ['DOCTOR', 'PATIENT', 'ADMIN'];

function createMedicalRecordApp({ db }) {
  const app = createApp('medical-record-service', { db, openapiPath: path.join(__dirname, 'openapi.yaml') });

  const records = db.collection('records');

  // Khung giai đoạn 1: tối thiểu để BASE chạy.
  // Các luồng nghiệp vụ đầy đủ (tạo/sửa/chốt/đính chính/access_logs) sẽ được triển khai ở hàng đợi Q9.
  app.get('/records', requireRole(...RECORD_OWNERS), h(async (_req, res) => {
    res.json([]);
  }));

  app.get('/records/:id', requireRole(...RECORD_OWNERS), h(async (req, res) => {
    const doc = await records.findOne({ _id: req.params.id });
    if (!doc) throw E.notFound('RECORD_NOT_FOUND', 'Không tìm thấy hồ sơ khám');
    res.json(cleanView({ id: String(doc._id), status: doc.status }));
  }));

  return app;
}

async function main() {
  const db = createDb();
  await db.connect();

  await db.collection('records').createIndex({ appointmentId: 1 }, { unique: true });
  await db.collection('records').createIndex({ patientId: 1 });

  const server = createMedicalRecordApp({ db }).listen(process.env.PORT || 3005);
  const stop = () => server.close(() => db.close());
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (require.main === module) main().catch(err => { console.error(err.message); process.exit(1); });
