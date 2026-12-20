import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, formatDateTimeVN } from '../api';
import { useAuth } from '../auth/AuthContext';
import DataTable from '../components/DataTable';
import FormField from '../components/FormField';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';

export default function RecordsPage({ mode = 'records' }) {
  const { user, role } = useAuth();
  const { showSuccess, showError } = useToast();
  const [searchParams] = useSearchParams();
  const isAuditMode = mode === 'audit' || role === 'ADMIN';

  const [patientIdQuery, setPatientIdQuery] = useState(
    () => searchParams.get('patientId') || (role === 'PATIENT' ? user?.subjectId || '' : '')
  );
  const [records, setRecords] = useState([]);
  const [loadingList, setLoadingList] = useState(false);

  // Tạo hồ sơ nháp (DOCTOR)
  const [newApptId, setNewApptId] = useState(() => searchParams.get('appointmentId') || '');
  const [newSymptoms, setNewSymptoms] = useState('');
  const [creating, setCreating] = useState(false);

  // Chi tiết / Soạn thảo hồ sơ
  const [activeRecord, setActiveRecord] = useState(null);
  const [editSymptoms, setEditSymptoms] = useState('');
  const [editDiagnosis, setEditDiagnosis] = useState('');
  const [editPrescriptions, setEditPrescriptions] = useState([]);
  const [saving, setSaving] = useState(false);

  // Bản đính chính (Addendum - BR08)
  const [addendumReason, setAddendumReason] = useState('');
  const [addendumContent, setAddendumContent] = useState('');

  // Nhật ký truy cập hồ sơ (ADMIN - BR10)
  const [logRecordId, setLogRecordId] = useState('');
  const [accessLogs, setAccessLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const openRecord = useCallback(
    async (id) => {
      try {
        const res = await api.getRecord(id);
        const rec = res.data;
        setActiveRecord(rec);
        setEditSymptoms(rec.symptoms || '');
        setEditDiagnosis(rec.diagnosis || '');
        setEditPrescriptions(Array.isArray(rec.prescriptions) ? rec.prescriptions : []);
      } catch (err) {
        showError(err, 'Không tải được chi tiết hồ sơ');
      }
    },
    [showError]
  );

  const loadRecords = useCallback(
    async (targetPatientId, targetAppointmentId) => {
      const pid = (targetPatientId ?? patientIdQuery).trim();
      if (!pid) return;
      setLoadingList(true);
      try {
        const res = await api.listRecords(pid);
        const list = res.data || [];
        setRecords(list);
        if (targetAppointmentId) {
          const existing = list.find((r) => r.appointmentId === targetAppointmentId);
          if (existing) {
            await openRecord(existing.id);
          }
        }
      } catch (err) {
        showError(err, 'Không tải được danh sách hồ sơ khám');
      } finally {
        setLoadingList(false);
      }
    },
    [patientIdQuery, openRecord, showError]
  );

  useEffect(() => {
    if (isAuditMode) return;
    if (role === 'PATIENT' && user?.subjectId) {
      loadRecords(user.subjectId);
    } else if (searchParams.get('patientId')) {
      loadRecords(searchParams.get('patientId'), searchParams.get('appointmentId'));
    }
  }, [isAuditMode, role, user?.subjectId, searchParams, loadRecords]);

  async function handleCreateDraft(e) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await api.createRecord({
        appointmentId: newApptId.trim(),
        symptoms: newSymptoms.trim(),
      });
      showSuccess('Đã tạo hồ sơ khám nháp (DRAFT).');
      setNewSymptoms('');
      await openRecord(res.data.id);
      if (res.data.patientId) {
        setPatientIdQuery(res.data.patientId);
        await loadRecords(res.data.patientId);
      }
    } catch (err) {
      showError(err, 'Không thể tạo hồ sơ khám');
    } finally {
      setCreating(false);
    }
  }

  function addPrescriptionRow() {
    setEditPrescriptions((prev) => [...prev, { name: '', dosage: '', instructions: '' }]);
  }

  function updatePrescription(index, field, val) {
    setEditPrescriptions((prev) => prev.map((item, i) => (i === index ? { ...item, [field]: val } : item)));
  }

  function removePrescription(index) {
    setEditPrescriptions((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSaveDraft(e) {
    e.preventDefault();
    if (!activeRecord) return;
    setSaving(true);
    try {
      const cleanedRx = editPrescriptions.filter((p) => p.name.trim());
      const res = await api.updateRecord(activeRecord.id, {
        symptoms: editSymptoms.trim(),
        diagnosis: editDiagnosis.trim() || undefined,
        prescriptions: cleanedRx,
      });
      setActiveRecord({ ...activeRecord, ...res.data });
      showSuccess('Đã lưu cập nhật bản nháp hồ sơ.');
      if (patientIdQuery) await loadRecords(patientIdQuery);
    } catch (err) {
      showError(err, 'Không lưu được bản nháp');
    } finally {
      setSaving(false);
    }
  }

  async function handleFinalize() {
    if (!activeRecord) return;
    setSaving(true);
    try {
      const res = await api.finalizeRecord(activeRecord.id);
      setActiveRecord({ ...activeRecord, ...res.data });
      showSuccess('Đã chốt hồ sơ khám (FINALIZED). Từ giờ hồ sơ gốc không thể sửa đè (BR08).');
      if (patientIdQuery) await loadRecords(patientIdQuery);
    } catch (err) {
      showError(err, 'Không thể chốt hồ sơ');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddAddendum(e) {
    e.preventDefault();
    if (!activeRecord) return;
    setSaving(true);
    try {
      await api.addAddendum(activeRecord.id, {
        reason: addendumReason.trim(),
        content: addendumContent.trim(),
      });
      showSuccess('Đã thêm bản đính chính vào hồ sơ.');
      setAddendumReason('');
      setAddendumContent('');
      await openRecord(activeRecord.id);
    } catch (err) {
      showError(err, 'Không thêm được bản đính chính');
    } finally {
      setSaving(false);
    }
  }

  async function loadAccessLogs(id) {
    const targetId = (id ?? logRecordId).trim();
    if (!targetId) return;
    setLoadingLogs(true);
    try {
      const res = await api.listAccessLogs(targetId);
      setAccessLogs(res.data || []);
    } catch (err) {
      showError(err, 'Không tải được nhật ký truy cập hồ sơ');
    } finally {
      setLoadingLogs(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {isAuditMode
              ? 'Nhật ký truy cập hồ sơ y tế'
              : role === 'PATIENT'
                ? 'Hồ sơ bệnh án của tôi'
                : 'Hồ sơ bệnh án & Đơn thuốc'}
          </h1>
          <p className="page-subtitle">
            {isAuditMode
              ? 'Kiểm toán mọi thao tác tạo, xem, sửa, chốt, đính chính hồ sơ kèm Correlation-ID (BR10)'
              : role === 'PATIENT'
                ? 'Tra cứu kết luận chẩn đoán, đơn thuốc và các bản đính chính đã chốt của bạn'
                : 'Tạo bản nháp từ ca đang khám, kê đơn thuốc, chốt hồ sơ và lập bản đính chính (BR07, BR08)'}
          </p>
        </div>
      </div>

      {/* Bác sĩ tạo hồ sơ khám nháp mới */}
      {!isAuditMode && role === 'DOCTOR' && (
        <div className="card">
          <h2 className="card-title">Tạo hồ sơ khám nháp (chỉ khi lịch IN_PROGRESS hoặc COMPLETED)</h2>
          <form onSubmit={handleCreateDraft}>
            <div className="grid-2">
              <FormField
                label="Mã lịch hẹn (appointmentId)"
                name="newApptId"
                value={newApptId}
                onChange={setNewApptId}
                placeholder="24 ký tự hex từ trang Lịch hẹn"
                required
              />
              <FormField
                label="Triệu chứng ban đầu"
                name="newSymptoms"
                value={newSymptoms}
                onChange={setNewSymptoms}
                placeholder="Ví dụ: Ho khan, sốt nhẹ 37.8°C..."
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? 'Đang tạo hồ sơ...' : 'Tạo bản nháp (DRAFT)'}
            </button>
          </form>
        </div>
      )}

      {/* Tra cứu danh sách hồ sơ theo patientId */}
      {!isAuditMode && (
        <div className="card">
          <h2 className="card-title">
            <span>{role === 'PATIENT' ? 'Lịch sử khám bệnh của tôi' : 'Tra cứu hồ sơ theo bệnh nhân'}</span>
          </h2>

          {role === 'DOCTOR' && (
            <form
              className="filter-bar"
              onSubmit={(e) => {
                e.preventDefault();
                loadRecords();
              }}
            >
              <FormField
                label="Mã bệnh nhân (patientId)"
                name="patientIdQuery"
                value={patientIdQuery}
                onChange={setPatientIdQuery}
                placeholder="Nhập 24 ký tự hex của bệnh nhân"
                required
              />
              <button type="submit" className="btn btn-primary" disabled={loadingList}>
                Tra cứu hồ sơ
              </button>
            </form>
          )}

          <DataTable
            loading={loadingList}
            rows={records}
            emptyText="Chưa có hồ sơ khám nào."
            onRowClick={(row) => openRecord(row.id)}
            columns={[
              { key: 'createdAt', header: 'Ngày tạo', render: (r) => formatDateTimeVN(r.createdAt) },
              { key: 'status', header: 'Trạng thái', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'symptoms', header: 'Triệu chứng', render: (r) => r.symptoms || '—' },
              { key: 'diagnosis', header: 'Chẩn đoán', render: (r) => r.diagnosis || '—' },
              {
                key: 'actions',
                header: 'Chi tiết',
                render: (r) => (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      openRecord(r.id);
                    }}
                  >
                    Mở hồ sơ
                  </button>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Chi tiết & Soạn thảo hồ sơ */}
      {activeRecord && (
        <div className="card">
          <div className="card-title">
            <span>
              Hồ sơ <span className="mono">{activeRecord.id}</span>
            </span>
            <StatusBadge status={activeRecord.status} />
          </div>

          <div className="grid-2" style={{ fontSize: 13.5, marginBottom: 14, color: 'var(--text-muted)' }}>
            <div>
              <strong>Mã lịch hẹn:</strong> <span className="mono">{activeRecord.appointmentId}</span>
            </div>
            <div>
              <strong>Chốt lúc:</strong> {formatDateTimeVN(activeRecord.finalizedAt)}
            </div>
          </div>

          {role === 'DOCTOR' && activeRecord.status === 'DRAFT' ? (
            <form onSubmit={handleSaveDraft}>
              <FormField label="Triệu chứng" name="editSymptoms" type="textarea" value={editSymptoms} onChange={setEditSymptoms} required />
              <FormField
                label="Chẩn đoán (bắt buộc trước khi chốt hồ sơ)"
                name="editDiagnosis"
                type="textarea"
                value={editDiagnosis}
                onChange={setEditDiagnosis}
                placeholder="Nhập kết luận chẩn đoán..."
              />

              <div style={{ marginBottom: 14 }}>
                <div className="card-title" style={{ fontSize: 14, marginBottom: 8 }}>
                  <span>Đơn thuốc</span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={addPrescriptionRow}>
                    + Thêm thuốc
                  </button>
                </div>
                {editPrescriptions.map((rx, idx) => (
                  <div key={idx} className="grid-3" style={{ alignItems: 'end', marginBottom: 8 }}>
                    <FormField
                      label="Tên thuốc"
                      name={`rx-name-${idx}`}
                      value={rx.name}
                      onChange={(v) => updatePrescription(idx, 'name', v)}
                      placeholder="Paracetamol 500mg"
                    />
                    <FormField
                      label="Liều dùng"
                      name={`rx-dosage-${idx}`}
                      value={rx.dosage}
                      onChange={(v) => updatePrescription(idx, 'dosage', v)}
                      placeholder="1 viên × 3 lần/ngày"
                    />
                    <div className="btn-row" style={{ marginBottom: 12 }}>
                      <div style={{ flex: 1 }}>
                        <FormField
                          label="Hướng dẫn"
                          name={`rx-ins-${idx}`}
                          value={rx.instructions}
                          onChange={(v) => updatePrescription(idx, 'instructions', v)}
                          placeholder="Uống sau ăn"
                        />
                      </div>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        style={{ marginBottom: 12 }}
                        onClick={() => removePrescription(idx)}
                      >
                        Xóa
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="btn-row">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Đang lưu...' : 'Lưu bản nháp'}
                </button>
                <button type="button" className="btn btn-warn" disabled={saving} onClick={handleFinalize}>
                  Chốt hồ sơ (FINALIZED)
                </button>
              </div>
            </form>
          ) : (
            <div>
              <p>
                <strong>Triệu chứng:</strong> {activeRecord.symptoms || '—'}
              </p>
              <p>
                <strong>Chẩn đoán:</strong> {activeRecord.diagnosis || '—'}
              </p>

              <h4 style={{ margin: '14px 0 8px' }}>Đơn thuốc</h4>
              <DataTable
                rows={activeRecord.prescriptions || []}
                rowKey={(_r, i) => i}
                emptyText="Không có đơn thuốc."
                columns={[
                  { key: 'name', header: 'Tên thuốc' },
                  { key: 'dosage', header: 'Liều dùng' },
                  { key: 'instructions', header: 'Hướng dẫn sử dụng' },
                ]}
              />

              <h4 style={{ margin: '18px 0 8px' }}>Bản đính chính (Addenda)</h4>
              <DataTable
                rows={activeRecord.addenda || []}
                rowKey={(a, i) => a.id || i}
                emptyText="Chưa có bản đính chính nào."
                columns={[
                  { key: 'at', header: 'Thời điểm', render: (a) => formatDateTimeVN(a.at) },
                  { key: 'reason', header: 'Lý do đính chính' },
                  { key: 'content', header: 'Nội dung bổ sung' },
                ]}
              />

              {role === 'DOCTOR' && activeRecord.status === 'FINALIZED' && (
                <form
                  onSubmit={handleAddAddendum}
                  style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}
                >
                  <h4 style={{ margin: '0 0 10px' }}>Lập bản đính chính (bản gốc giữ nguyên theo BR08)</h4>
                  <FormField
                    label="Lý do đính chính"
                    name="addendumReason"
                    value={addendumReason}
                    onChange={setAddendumReason}
                    required
                  />
                  <FormField
                    label="Nội dung đính chính"
                    name="addendumContent"
                    type="textarea"
                    value={addendumContent}
                    onChange={setAddendumContent}
                    required
                  />
                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    {saving ? 'Đang lưu...' : 'Thêm bản đính chính'}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* ADMIN xem nhật ký truy cập hồ sơ (BR10) */}
      {isAuditMode && (
        <div className="card">
          <h2 className="card-title">Nhật ký truy cập hồ sơ y tế (BR10 — Access Logs)</h2>
          <form
            className="filter-bar"
            onSubmit={(e) => {
              e.preventDefault();
              loadAccessLogs();
            }}
          >
            <FormField
              label="Mã hồ sơ khám (recordId)"
              name="logRecordId"
              value={logRecordId}
              onChange={setLogRecordId}
              placeholder="Nhập 24 ký tự hex của hồ sơ khám"
              required
            />
            <button type="submit" className="btn btn-primary" disabled={loadingLogs}>
              Xem nhật ký truy cập
            </button>
          </form>

          <DataTable
            loading={loadingLogs}
            rows={accessLogs}
            emptyText="Nhập mã hồ sơ để tra cứu nhật ký truy cập."
            columns={[
              { key: 'at', header: 'Thời điểm', render: (l) => formatDateTimeVN(l.at) },
              { key: 'action', header: 'Hành động' },
              { key: 'role', header: 'Vai trò', render: (l) => <StatusBadge status={l.role} /> },
              { key: 'actorId', header: 'Người thực hiện', render: (l) => <span className="mono">{l.actorId}</span> },
              {
                key: 'correlationId',
                header: 'Correlation ID',
                render: (l) => <span className="mono">{l.correlationId || '—'}</span>,
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
