import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  CheckmarkBadge01Icon,
  Delete02Icon,
  FileEditIcon,
  MedicalFileIcon,
  Medicine01Icon,
  NoteEditIcon,
  PlusSignIcon,
  Search01Icon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import { GlassActionButton } from '@/components/liquid-glass/glass-action-button';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassSlideToConfirm } from '@/components/liquid-glass/glass-slide-to-confirm';
import { WhiteGlassButton } from '../components/FrostedControls';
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
  const draftFormRef = useRef(null);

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

  async function runSaveDraft() {
    if (!activeRecord) throw new Error('Chưa chọn hồ sơ.');
    if (draftFormRef.current && !draftFormRef.current.reportValidity()) {
      const e = new Error('VALIDATION');
      e.isValidation = true;
      throw e;
    }
    const cleanedRx = editPrescriptions.filter((p) => p.name.trim());
    const res = await api.updateRecord(activeRecord.id, {
      symptoms: editSymptoms.trim(),
      diagnosis: editDiagnosis.trim() || undefined,
      prescriptions: cleanedRx,
    });
    setActiveRecord((prev) => ({ ...prev, ...res.data }));
    showSuccess('Đã lưu cập nhật bản nháp hồ sơ.');
    if (patientIdQuery) await loadRecords(patientIdQuery);
  }

  async function runFinalize() {
    if (!activeRecord) throw new Error('Chưa chọn hồ sơ.');
    setSaving(true);
    try {
      const res = await api.finalizeRecord(activeRecord.id);
      setActiveRecord((prev) => ({ ...prev, ...res.data }));
      showSuccess('Đã chốt hồ sơ khám (FINALIZED). Từ giờ hồ sơ gốc không thể sửa đè (BR08).');
      if (patientIdQuery) await loadRecords(patientIdQuery);
    } catch (err) {
      showError(err, 'Không thể chốt hồ sơ');
      throw err;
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
        <div className="panel-card">
          <h2 className="panel-title">Tạo hồ sơ khám nháp (chỉ khi lịch IN_PROGRESS hoặc COMPLETED)</h2>
          <form onSubmit={handleCreateDraft} className="flex flex-col gap-3.5">
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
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
            <div>
              <GlassButton
                type="submit"
                size="md"
                material="tinted"
                className="bg-teal-700 text-white"
                icon={<HugeiconsIcon icon={MedicalFileIcon} />}
                iconPosition="start"
                disabled={creating}
              >
                {creating ? 'Đang tạo hồ sơ...' : 'Tạo bản nháp (DRAFT)'}
              </GlassButton>
            </div>
          </form>
        </div>
      )}

      {/* Tra cứu danh sách hồ sơ theo patientId */}
      {!isAuditMode && (
        <div className="panel-card">
          <h2 className="panel-title">
            <span>{role === 'PATIENT' ? 'Lịch sử khám bệnh của tôi' : 'Tra cứu hồ sơ theo bệnh nhân'}</span>
          </h2>

          {role === 'DOCTOR' && (
            <form
              className="mb-4 flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                loadRecords();
              }}
            >
              <FormField
                label="Mã bệnh nhân (patientId)"
                name="patientIdQuery"
                size="md"
                value={patientIdQuery}
                onChange={setPatientIdQuery}
                placeholder="Nhập 24 ký tự hex của bệnh nhân"
                start={<HugeiconsIcon icon={Search01Icon} />}
                className="min-w-[240px] flex-1"
                required
              />
              <GlassButton
                type="submit"
                size="md"
                material="tinted"
                className="bg-teal-700 text-white"
                icon={<HugeiconsIcon icon={Search01Icon} />}
                iconPosition="start"
                disabled={loadingList}
              >
                Tra cứu hồ sơ
              </GlassButton>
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
                  <WhiteGlassButton
                    type="button"
                    size="sm"
                    className="text-slate-800"
                    icon={<HugeiconsIcon icon={ViewIcon} />}
                    iconPosition="start"
                    onClick={(e) => {
                      e.stopPropagation();
                      openRecord(r.id);
                    }}
                  >
                    Mở hồ sơ
                  </WhiteGlassButton>
                ),
              },
            ]}
          />
        </div>
      )}

      {/* Chi tiết & Soạn thảo hồ sơ */}
      {activeRecord && (
        <div className="panel-card">
          <div className="panel-title">
            <span className="flex items-center gap-2">
              <HugeiconsIcon icon={MedicalFileIcon} size={18} className="text-teal-700" />
              <span>
                Hồ sơ <span className="mono">{activeRecord.id}</span>
              </span>
            </span>
            <StatusBadge status={activeRecord.status} />
          </div>

          <div className="mb-4 grid grid-cols-1 gap-2 rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3.5 text-sm text-slate-600 sm:grid-cols-2">
            <div>
              <strong>Mã lịch hẹn:</strong> <span className="mono text-slate-900">{activeRecord.appointmentId}</span>
            </div>
            <div>
              <strong>Chốt lúc:</strong> {formatDateTimeVN(activeRecord.finalizedAt)}
            </div>
          </div>

          {role === 'DOCTOR' && activeRecord.status === 'DRAFT' ? (
            <form ref={draftFormRef} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-4">
              <FormField
                label="Triệu chứng"
                name="editSymptoms"
                type="textarea"
                value={editSymptoms}
                onChange={setEditSymptoms}
                required
              />
              <FormField
                label="Chẩn đoán (bắt buộc trước khi chốt hồ sơ — BR08)"
                name="editDiagnosis"
                type="textarea"
                value={editDiagnosis}
                onChange={setEditDiagnosis}
                placeholder="Nhập kết luận chẩn đoán..."
              />

              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-bold text-slate-800">
                    <HugeiconsIcon icon={Medicine01Icon} size={17} className="text-teal-700" />
                    <span>Đơn thuốc</span>
                  </span>
                  <WhiteGlassButton
                    type="button"
                    size="sm"
                    className="text-slate-800"
                    icon={<HugeiconsIcon icon={PlusSignIcon} />}
                    iconPosition="start"
                    onClick={addPrescriptionRow}
                  >
                    Thêm thuốc
                  </WhiteGlassButton>
                </div>

                {editPrescriptions.length === 0 ? (
                  <div className="py-3 text-center text-xs text-slate-500">
                    Chưa có thuốc nào. Bấm &ldquo;Thêm thuốc&rdquo; để kê đơn.
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {editPrescriptions.map((rx, idx) => (
                      <div key={idx} className="grid grid-cols-1 items-end gap-2.5 md:grid-cols-[1fr_1fr_1fr_auto]">
                        <FormField
                          label="Tên thuốc"
                          name={`rx-name-${idx}`}
                          size="sm"
                          value={rx.name}
                          onChange={(v) => updatePrescription(idx, 'name', v)}
                          placeholder="Paracetamol 500mg"
                        />
                        <FormField
                          label="Liều dùng"
                          name={`rx-dosage-${idx}`}
                          size="sm"
                          value={rx.dosage}
                          onChange={(v) => updatePrescription(idx, 'dosage', v)}
                          placeholder="1 viên × 3 lần/ngày"
                        />
                        <FormField
                          label="Hướng dẫn"
                          name={`rx-ins-${idx}`}
                          size="sm"
                          value={rx.instructions}
                          onChange={(v) => updatePrescription(idx, 'instructions', v)}
                          placeholder="Uống sau ăn"
                        />
                        <GlassButton
                          type="button"
                          size="sm"
                          material="tinted"
                          className="bg-rose-600 text-white"
                          aria-label="Xóa dòng thuốc"
                          icon={<HugeiconsIcon icon={Delete02Icon} />}
                          iconPosition="start"
                          onClick={() => removePrescription(idx)}
                        >
                          Xóa
                        </GlassButton>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-4 border-t border-slate-200/80 pt-4">
                <div className="flex flex-wrap items-center gap-3">
                  <GlassActionButton
                    size="md"
                    material="tinted"
                    className="bg-teal-700 text-white"
                    icon={<HugeiconsIcon icon={FileEditIcon} />}
                    pendingLabel="Đang lưu nháp"
                    successLabel="Đã lưu nháp"
                    errorLabel="Lưu lại"
                    resetAfter={2000}
                    onAction={runSaveDraft}
                    onActionError={(err) => {
                      if (!err?.isValidation) showError(err, 'Không lưu được bản nháp');
                    }}
                  >
                    Lưu bản nháp
                  </GlassActionButton>
                  <span className="text-xs text-slate-500">
                    Lưu nháp trước khi chốt để cập nhật chẩn đoán &amp; đơn thuốc mới nhất.
                  </span>
                </div>

                {/* Hành động không thể hoàn tác: Chốt hồ sơ FINALIZED (BR08) dùng GlassSlideToConfirm */}
                <div className="rounded-2xl border border-amber-200/90 bg-amber-50/70 p-4">
                  <div className="mb-2 text-xs font-semibold text-amber-900">
                    Chốt hồ sơ chính thức (BR08) — Sau khi chốt không thể sửa đè bản gốc, chỉ được lập bản đính chính:
                  </div>
                  <div className="max-w-md">
                    <GlassSlideToConfirm
                      size="md"
                      fillClassName="bg-amber-600 text-white"
                      icon={<HugeiconsIcon icon={CheckmarkBadge01Icon} />}
                      pendingLabel="Đang chốt hồ sơ..."
                      successLabel="Đã chốt (FINALIZED)"
                      errorLabel="Lỗi — Lưu chẩn đoán rồi trượt lại"
                      disabled={saving}
                      onConfirm={runFinalize}
                    >
                      Trượt để chốt hồ sơ (FINALIZED)
                    </GlassSlideToConfirm>
                  </div>
                </div>
              </div>
            </form>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-3.5">
                  <div className="mb-1 text-xs font-semibold text-slate-500 uppercase">Triệu chứng</div>
                  <div className="text-slate-900">{activeRecord.symptoms || '—'}</div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/60 p-3.5">
                  <div className="mb-1 text-xs font-semibold text-slate-500 uppercase">Chẩn đoán</div>
                  <div className="font-medium text-slate-900">{activeRecord.diagnosis || '—'}</div>
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-sm font-bold text-slate-800">Đơn thuốc</h4>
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
              </div>

              <div>
                <h4 className="mb-2 text-sm font-bold text-slate-800">Bản đính chính (Addenda)</h4>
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
              </div>

              {role === 'DOCTOR' && activeRecord.status === 'FINALIZED' && (
                <form
                  onSubmit={handleAddAddendum}
                  className="mt-2 flex flex-col gap-3.5 border-t border-slate-200/80 pt-4"
                >
                  <h4 className="m-0 text-sm font-bold text-slate-800">
                    Lập bản đính chính (bản gốc giữ nguyên theo BR08)
                  </h4>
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
                  <div>
                    <GlassButton
                      type="submit"
                      size="md"
                      material="tinted"
                      className="bg-teal-700 text-white"
                      icon={<HugeiconsIcon icon={NoteEditIcon} />}
                      iconPosition="start"
                      disabled={saving}
                    >
                      {saving ? 'Đang lưu...' : 'Thêm bản đính chính'}
                    </GlassButton>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* ADMIN xem nhật ký truy cập hồ sơ (BR10) */}
      {isAuditMode && (
        <div className="panel-card">
          <h2 className="panel-title">Nhật ký truy cập hồ sơ y tế (BR10 — Access Logs)</h2>
          <form
            className="mb-4 flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              loadAccessLogs();
            }}
          >
            <FormField
              label="Mã hồ sơ khám (recordId)"
              name="logRecordId"
              size="md"
              value={logRecordId}
              onChange={setLogRecordId}
              placeholder="Nhập 24 ký tự hex của hồ sơ khám"
              start={<HugeiconsIcon icon={Search01Icon} />}
              className="min-w-[260px] flex-1"
              required
            />
            <GlassButton
              type="submit"
              size="md"
              material="tinted"
              className="bg-teal-700 text-white"
              icon={<HugeiconsIcon icon={Search01Icon} />}
              iconPosition="start"
              disabled={loadingLogs}
            >
              Xem nhật ký truy cập
            </GlassButton>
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
