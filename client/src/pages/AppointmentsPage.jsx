import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, formatDateTimeVN, formatTimeVN } from '../api';
import { useAuth } from '../auth/AuthContext';
import DataTable from '../components/DataTable';
import FormField from '../components/FormField';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';

export default function AppointmentsPage() {
  const { role } = useAuth();
  const { showSuccess, showPending, showError } = useToast();
  const navigate = useNavigate();

  const [appointments, setAppointments] = useState([]);
  const [doctorMap, setDoctorMap] = useState({});
  const [patientMap, setPatientMap] = useState({});
  const [loading, setLoading] = useState(true);

  const [statusFilter, setStatusFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [needsActionOnly, setNeedsActionOnly] = useState(false);

  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api
      .listDoctors()
      .then((res) => {
        const map = {};
        for (const d of res.data || []) map[d.id] = d.name;
        setDoctorMap(map);
      })
      .catch(() => {});

    if (role === 'RECEPTIONIST' || role === 'ADMIN') {
      api
        .listPatients('')
        .then((res) => {
          const pMap = {};
          for (const p of res.data || []) {
            pMap[p.id] = p.phone ? `${p.fullName} (${p.phone})` : p.fullName;
          }
          setPatientMap(pMap);
        })
        .catch(() => {});
    }
  }, [role]);

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listAppointments({
        status: statusFilter || undefined,
        date: dateFilter || undefined,
        needsAction: needsActionOnly ? 'true' : undefined,
      });
      setAppointments(res.data || []);
      window.dispatchEvent(new Event('healthhub:refresh-badges'));
    } catch (err) {
      showError(err, 'Không tải được danh sách lịch hẹn');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, dateFilter, needsActionOnly, showError]);

  useEffect(() => {
    loadAppointments();
  }, [loadAppointments]);

  async function openDetail(id) {
    setLoadingDetail(true);
    try {
      const res = await api.getAppointment(id);
      setDetail(res.data);
    } catch (err) {
      showError(err, 'Không tải được chi tiết lịch hẹn');
    } finally {
      setLoadingDetail(false);
    }
  }

  async function runStateAction(id, actionName, fn) {
    setSubmitting(true);
    try {
      await fn(id);
      showSuccess(`Đã thực hiện "${actionName}" thành công.`);
      await loadAppointments();
      if (detail?.id === id) {
        await openDetail(id);
      }
    } catch (err) {
      showError(err, `Không thể ${actionName}`);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmCancel(e) {
    e.preventDefault();
    if (!cancelTarget) return;
    setSubmitting(true);
    try {
      const res = await api.cancelAppointment(cancelTarget.id, cancelReason.trim() || undefined);
      if (res.status === 202 || res.data?.status === 'CANCELLING') {
        showPending(
          'Scheduling Service chưa phản hồi kịp. Lịch ở trạng thái CANCELLING và worker sẽ tự động trả khung giờ.',
          'Đang hủy lịch (202 CANCELLING)'
        );
      } else {
        showSuccess('Đã hủy lịch hẹn và hoàn trả khung giờ trống.');
      }
      setCancelTarget(null);
      setCancelReason('');
      await loadAppointments();
    } catch (err) {
      showError(err, 'Hủy lịch không thành công');
    } finally {
      setSubmitting(false);
    }
  }

  const pageTitle =
    role === 'PATIENT'
      ? 'Lịch hẹn của tôi'
      : role === 'DOCTOR'
        ? 'Ca khám của tôi'
        : role === 'RECEPTIONIST'
          ? 'Tiếp nhận & Điều phối lịch hẹn'
          : 'Toàn bộ lịch hẹn hệ thống';

  const pageSubtitle =
    role === 'PATIENT'
      ? 'Theo dõi trạng thái lịch khám và chủ động hủy lịch khi cần (trước giờ khám ≥ 2 tiếng)'
      : role === 'DOCTOR'
        ? 'Các ca khám được phân công cho bạn: bắt đầu khám, lập hồ sơ bệnh án và hoàn tất ca khám'
        : role === 'RECEPTIONIST'
          ? 'Tiếp nhận bệnh nhân đến khám (CHECKED_IN) và xử lý các lịch bị ảnh hưởng khi bác sĩ nghỉ đột xuất'
          : 'Giám sát trạng thái và lịch sử chuyển đổi của toàn bộ lịch hẹn';

  const columns = [
    {
      key: 'startAt',
      header: 'Thời gian khám (VN)',
      render: (row) => (
        <div>
          <div style={{ fontWeight: 600 }}>{formatDateTimeVN(row.startAt)}</div>
          {row.endAt && <div className="form-hint">đến {formatTimeVN(row.endAt)}</div>}
        </div>
      ),
    },
    ...(role !== 'DOCTOR'
      ? [
          {
            key: 'doctorId',
            header: 'Bác sĩ',
            render: (row) => doctorMap[row.doctorId] || <span className="mono">{row.doctorId}</span>,
          },
        ]
      : []),
    ...(role !== 'PATIENT'
      ? [
          {
            key: 'patientId',
            header: 'Bệnh nhân',
            render: (row) => patientMap[row.patientId] || <span className="mono">{row.patientId}</span>,
          },
        ]
      : []),
    {
      key: 'status',
      header: 'Trạng thái',
      render: (row) => (
        <div className="btn-row" style={{ gap: 6 }}>
          <StatusBadge status={row.status} />
          {row.needsAction && <StatusBadge status="NEEDS_ACTION" label="BS nghỉ — Cần xử lý" tone="danger" />}
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Lý do / Ghi chú',
      render: (row) => row.reason || row.failureReason || '—',
    },
    {
      key: 'actions',
      header: 'Thao tác',
      render: (row) => (
        <div className="btn-row" onClick={(e) => e.stopPropagation()}>
          {role === 'RECEPTIONIST' && row.status === 'CONFIRMED' && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={submitting}
              onClick={() => runStateAction(row.id, 'Tiếp nhận (CHECKED_IN)', api.checkInAppointment)}
            >
              Tiếp nhận
            </button>
          )}

          {role === 'DOCTOR' && row.status === 'CHECKED_IN' && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={submitting}
              onClick={() => runStateAction(row.id, 'Bắt đầu khám (IN_PROGRESS)', api.startAppointment)}
            >
              Bắt đầu khám
            </button>
          )}

          {role === 'DOCTOR' && (row.status === 'IN_PROGRESS' || row.status === 'COMPLETED') && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => navigate(`/records?appointmentId=${row.id}&patientId=${row.patientId}`)}
            >
              {row.status === 'IN_PROGRESS' ? 'Lập / Mở hồ sơ' : 'Xem hồ sơ'}
            </button>
          )}

          {role === 'DOCTOR' && row.status === 'IN_PROGRESS' && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={submitting}
              onClick={() => runStateAction(row.id, 'Hoàn tất khám (COMPLETED)', api.completeAppointment)}
            >
              Hoàn tất ca
            </button>
          )}

          {(role === 'PATIENT' || role === 'RECEPTIONIST') && row.status === 'CONFIRMED' && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={submitting}
              onClick={() => {
                setCancelTarget(row);
                setCancelReason('');
              }}
            >
              {role === 'RECEPTIONIST' ? 'Hủy hộ' : 'Hủy lịch'}
            </button>
          )}

          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openDetail(row.id)}>
            Chi tiết
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{pageTitle}</h1>
          <p className="page-subtitle">{pageSubtitle}</p>
        </div>
        <div className="btn-row">
          {(role === 'PATIENT' || role === 'RECEPTIONIST') && (
            <Link className="btn btn-primary" to="/book">
              {role === 'RECEPTIONIST' ? '+ Đặt lịch hộ' : '+ Đặt lịch mới'}
            </Link>
          )}
          <button type="button" className="btn btn-secondary" onClick={loadAppointments} disabled={loading}>
            Làm mới
          </button>
        </div>
      </div>

      <div className="card">
        <div className="filter-bar">
          <FormField
            label="Trạng thái"
            name="statusFilter"
            type="select"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: '', label: '-- Tất cả trạng thái --' },
              { value: 'CONFIRMED', label: 'CONFIRMED (Đã xác nhận)' },
              { value: 'CHECKED_IN', label: 'CHECKED_IN (Đã tiếp nhận)' },
              { value: 'IN_PROGRESS', label: 'IN_PROGRESS (Đang khám)' },
              { value: 'COMPLETED', label: 'COMPLETED (Hoàn tất)' },
              { value: 'PENDING', label: 'PENDING (Đang đối soát)' },
              { value: 'CANCELLING', label: 'CANCELLING (Đang hủy)' },
              { value: 'CANCELLED', label: 'CANCELLED (Đã hủy)' },
              { value: 'FAILED', label: 'FAILED (Thất bại)' },
              { value: 'NO_SHOW', label: 'NO_SHOW (Vắng mặt)' },
            ]}
          />
          <FormField label="Ngày khám (VN)" name="dateFilter" type="date" value={dateFilter} onChange={setDateFilter} />

          {role !== 'PATIENT' && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13.5,
                paddingBottom: 10,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={needsActionOnly}
                onChange={(e) => setNeedsActionOnly(e.target.checked)}
              />
              <span>Chỉ lịch cần xử lý do bác sĩ nghỉ (needsAction)</span>
            </label>
          )}
        </div>

        <DataTable
          columns={columns}
          rows={appointments}
          loading={loading}
          emptyText="Chưa có lịch hẹn nào khớp bộ lọc."
          onRowClick={(row) => openDetail(row.id)}
        />
      </div>

      {/* Modal chi tiết lịch hẹn & lịch sử BR10 */}
      {(detail || loadingDetail) && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Chi tiết lịch hẹn</h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDetail(null)}>
                Đóng
              </button>
            </div>

            {loadingDetail || !detail ? (
              <div className="empty-state">Đang tải chi tiết...</div>
            ) : (
              <div>
                <div className="grid-2" style={{ fontSize: 14, marginBottom: 16 }}>
                  <div>
                    <strong>Mã lịch:</strong> <span className="mono">{detail.id}</span>
                  </div>
                  <div>
                    <strong>Trạng thái:</strong> <StatusBadge status={detail.status} />
                  </div>
                  <div>
                    <strong>Bác sĩ:</strong> {doctorMap[detail.doctorId] || detail.doctorId}
                  </div>
                  <div>
                    <strong>Bệnh nhân:</strong> <span className="mono">{detail.patientId}</span>
                  </div>
                  <div>
                    <strong>Bắt đầu:</strong> {formatDateTimeVN(detail.startAt)}
                  </div>
                  <div>
                    <strong>Cập nhật:</strong> {formatDateTimeVN(detail.updatedAt)}
                  </div>
                </div>

                {detail.needsAction && (
                  <div className="banner banner-danger">
                    Lịch hẹn này bị ảnh hưởng bởi lịch nghỉ đột xuất của bác sĩ — cần hủy hoặc sắp xếp lịch khám khác.
                  </div>
                )}

                <h4 style={{ margin: '14px 0 8px' }}>Lịch sử chuyển trạng thái (BR10)</h4>
                <DataTable
                  rows={detail.history || []}
                  rowKey={(_r, idx) => idx}
                  emptyText="Chưa có dòng lịch sử nào."
                  columns={[
                    { key: 'at', header: 'Thời điểm', render: (h) => formatDateTimeVN(h.at) },
                    { key: 'transition', header: 'Chuyển trạng thái', render: (h) => `${h.from || '—'} → ${h.to}` },
                    { key: 'role', header: 'Vai trò', render: (h) => <StatusBadge status={h.role} /> },
                    { key: 'note', header: 'Ghi chú', render: (h) => h.note || '—' },
                  ]}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal xác nhận hủy lịch */}
      {cancelTarget && (
        <div className="modal-backdrop" onClick={() => setCancelTarget(null)}>
          <div className="modal-panel" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{role === 'RECEPTIONIST' ? 'Lễ tân hủy lịch thay (BR04)' : 'Xác nhận hủy lịch hẹn'}</h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCancelTarget(null)}>
                Đóng
              </button>
            </div>
            <p style={{ fontSize: 14, color: 'var(--text-muted)', marginTop: 0 }}>
              Lịch khám lúc <strong>{formatDateTimeVN(cancelTarget.startAt)}</strong>.
              {role === 'PATIENT'
                ? ' Quy định BR04: Bệnh nhân chỉ được tự hủy khi còn ít nhất 2 giờ trước giờ khám.'
                : ' Quy định BR04: Lễ tân hủy thay bắt buộc nhập lý do.'}
            </p>
            <form onSubmit={handleConfirmCancel}>
              <FormField
                label="Lý do hủy"
                name="cancelReason"
                type="textarea"
                value={cancelReason}
                onChange={setCancelReason}
                required={role === 'RECEPTIONIST'}
                placeholder={
                  role === 'RECEPTIONIST'
                    ? 'Ví dụ: Bác sĩ nghỉ đột xuất / Bệnh nhân báo đổi lịch'
                    : 'Không bắt buộc đối với bệnh nhân'
                }
              />
              <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setCancelTarget(null)}>
                  Quay lại
                </button>
                <button type="submit" className="btn btn-danger" disabled={submitting}>
                  {submitting ? 'Đang hủy...' : 'Xác nhận hủy lịch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
