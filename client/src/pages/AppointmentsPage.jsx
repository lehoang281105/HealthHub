import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  Alert02Icon,
  Calendar03Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  MedicalFileIcon,
  PlusSignIcon,
  RefreshIcon,
  Stethoscope02Icon,
  ViewIcon,
} from '@hugeicons/core-free-icons';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogIcon,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { WhiteGlassButton } from '../components/FrostedControls';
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
  const [needsActionTab, setNeedsActionTab] = useState('all');

  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const needsActionOnly = needsActionTab === 'needsAction';

  useEffect(() => {
    api
      .listDoctors()
      .then((res) => {
        const map = {};
        for (const d of res.data || []) map[d.id] = d.name;
        setDoctorMap(map);
      })
      .catch(() => { });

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
        .catch(() => { });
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
      setDetail(null);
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
          <div className="font-semibold text-slate-900">{formatDateTimeVN(row.startAt)}</div>
          {row.endAt && <div className="text-xs text-slate-500">đến {formatTimeVN(row.endAt)}</div>}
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
          render: (row) => patientMap[row.patientId] || <span className="mono" title={row.patientId}>…{String(row.patientId).slice(-8)}</span>,
        },
      ]
      : []),
    {
      key: 'status',
      header: 'Trạng thái',
      render: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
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
        <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
          {role === 'RECEPTIONIST' && row.status === 'CONFIRMED' && (
            <GlassButton
              type="button"
              size="sm"
              material="tinted"
              className="bg-teal-700 text-white"
              icon={<HugeiconsIcon icon={CheckmarkCircle02Icon} />}
              iconPosition="start"
              disabled={submitting}
              onClick={() => runStateAction(row.id, 'Tiếp nhận (CHECKED_IN)', api.checkInAppointment)}
            >
              Tiếp nhận
            </GlassButton>
          )}

          {role === 'DOCTOR' && row.status === 'CHECKED_IN' && (
            <GlassButton
              type="button"
              size="sm"
              material="tinted"
              className="bg-teal-700 text-white"
              icon={<HugeiconsIcon icon={Stethoscope02Icon} />}
              iconPosition="start"
              disabled={submitting}
              onClick={() => runStateAction(row.id, 'Bắt đầu khám (IN_PROGRESS)', api.startAppointment)}
            >
              Bắt đầu khám
            </GlassButton>
          )}

          {role === 'DOCTOR' && (row.status === 'IN_PROGRESS' || row.status === 'COMPLETED') && (
            <GlassButton
              type="button"
              size="sm"
              material="tinted"
              className="bg-sky-700 text-white"
              icon={<HugeiconsIcon icon={MedicalFileIcon} />}
              iconPosition="start"
              onClick={() => navigate(`/records?appointmentId=${row.id}&patientId=${row.patientId}`)}
            >
              {row.status === 'IN_PROGRESS' ? 'Lập / Mở hồ sơ' : 'Xem hồ sơ'}
            </GlassButton>
          )}

          {role === 'DOCTOR' && row.status === 'IN_PROGRESS' && (
            <WhiteGlassButton
              type="button"
              size="sm"
              className="text-slate-800"
              disabled={submitting}
              onClick={() => runStateAction(row.id, 'Hoàn tất khám (COMPLETED)', api.completeAppointment)}
            >
              Hoàn tất ca
            </WhiteGlassButton>
          )}

          {(role === 'PATIENT' || role === 'RECEPTIONIST') && row.status === 'CONFIRMED' && (
            <GlassButton
              type="button"
              size="sm"
              material="tinted"
              className="bg-rose-600 text-white"
              icon={<HugeiconsIcon icon={Cancel01Icon} />}
              iconPosition="start"
              disabled={submitting}
              onClick={() => {
                setCancelTarget(row);
                setCancelReason('');
              }}
            >
              {role === 'RECEPTIONIST' ? 'Hủy hộ' : 'Hủy lịch'}
            </GlassButton>
          )}

          <WhiteGlassButton
            type="button"
            size="sm"
            className="text-slate-800"
            icon={<HugeiconsIcon icon={ViewIcon} />}
            iconPosition="start"
            onClick={() => openDetail(row.id)}
          >
            Chi tiết
          </WhiteGlassButton>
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
        <div className="flex flex-wrap items-center gap-2.5">
          {(role === 'PATIENT' || role === 'RECEPTIONIST') && (
            <GlassButton
              asChild
              size="md"
              material="tinted"
              className="bg-teal-700 text-white"
              icon={<HugeiconsIcon icon={PlusSignIcon} />}
              iconPosition="start"
            >
              <Link to="/book">{role === 'RECEPTIONIST' ? 'Đặt lịch hộ' : 'Đặt lịch mới'}</Link>
            </GlassButton>
          )}
          <WhiteGlassButton
            type="button"
            size="md"
            className="text-slate-800"
            icon={<HugeiconsIcon icon={RefreshIcon} />}
            iconPosition="start"
            onClick={loadAppointments}
            disabled={loading}
          >
            Làm mới
          </WhiteGlassButton>
        </div>
      </div>

      <div className="panel-card">
        {/* Hàng lọc chuẩn 48 px (lg) đồng bộ với GlassSelect + GlassTabs */}
        <div className="mb-5 flex flex-wrap items-end gap-3">
          <FormField
            label="Trạng thái"
            name="statusFilter"
            type="select"
            glass
            size="lg"
            value={statusFilter}
            onChange={setStatusFilter}
            className="min-w-[230px] flex-1"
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

          <FormField
            label="Ngày khám (VN)"
            name="dateFilter"
            type="date"
            size="lg"
            value={dateFilter}
            onChange={setDateFilter}
            className="min-w-[175px]"
          />

          {role !== 'PATIENT' && (
            <div className="flex flex-col gap-1.5">
              <span className="hh-label">Phân loại xử lý</span>
              <GlassTabs
                aria-label="Lọc lịch cần xử lý do bác sĩ nghỉ"
                size="lg"
                value={needsActionTab}
                onValueChange={setNeedsActionTab}
                options={[
                  { value: 'all', label: 'Tất cả' },
                  { value: 'needsAction', label: 'BS nghỉ — Cần xử lý' },
                ]}
              />
            </div>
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

      {/* GlassDialog: Chi tiết lịch hẹn & Lịch sử chuyển trạng thái BR10 */}
      <GlassDialog
        open={Boolean(detail || loadingDetail)}
        onOpenChange={(open) => {
          if (!open) {
            setDetail(null);
            setLoadingDetail(false);
          }
        }}
      >
        <GlassDialogContent className="!w-[min(44rem,calc(100%-2rem))] max-h-[86dvh]">
          <GlassDialogIcon>
            <HugeiconsIcon icon={Calendar03Icon} />
          </GlassDialogIcon>
          <GlassDialogTitle>Chi tiết lịch hẹn</GlassDialogTitle>
          <GlassDialogDescription>
            Thông tin ca khám và nhật ký chuyển trạng thái theo quy định BR10.
          </GlassDialogDescription>

          {/* Vùng cuộn bên trong pane (per dialog.md: min-h-0 overflow-y-auto để không cắt viền kính) */}
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {loadingDetail || !detail ? (
              <div className="py-8 text-center text-sm text-slate-500">Đang tải chi tiết...</div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 gap-3 rounded-2xl border border-black/8 bg-white/75 p-4 text-sm sm:grid-cols-2">
                  <div>
                    <strong className="text-slate-600">Mã lịch:</strong>{' '}
                    <span className="mono text-slate-900">{detail.id}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <strong className="text-slate-600">Trạng thái:</strong>
                    <StatusBadge status={detail.status} />
                  </div>
                  <div>
                    <strong className="text-slate-600">Bác sĩ:</strong>{' '}
                    <span className="font-medium text-slate-900">{doctorMap[detail.doctorId] || detail.doctorId}</span>
                  </div>
                  <div>
                    <strong className="text-slate-600">Bệnh nhân:</strong>{' '}
                    <span className="mono text-slate-900">{patientMap[detail.patientId] || detail.patientId}</span>
                  </div>
                  <div>
                    <strong className="text-slate-600">Bắt đầu:</strong> {formatDateTimeVN(detail.startAt)}
                  </div>
                  <div>
                    <strong className="text-slate-600">Cập nhật:</strong> {formatDateTimeVN(detail.updatedAt)}
                  </div>
                </div>

                {detail.needsAction && (
                  <div className="banner banner-danger !mb-0">
                    Lịch hẹn này bị ảnh hưởng bởi lịch nghỉ đột xuất của bác sĩ — cần hủy hoặc sắp xếp lịch khám khác.
                  </div>
                )}

                <div>
                  <h4 className="mb-2 text-sm font-bold text-slate-800">Lịch sử chuyển trạng thái (BR10)</h4>
                  <div className="rounded-2xl bg-white/85">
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
                </div>
              </div>
            )}
          </div>

          <GlassDialogFooter>
            <GlassDialogClose
              variant="solid"
              className="!bg-teal-700 !text-white hover:!bg-teal-800"
            >
              Đóng
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      {/* GlassDialog alert: Xác nhận hủy lịch hẹn (BR04) */}
      <GlassDialog
        alert
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open && !submitting) {
            setCancelTarget(null);
            setCancelReason('');
          }
        }}
      >
        <GlassDialogContent className="!w-[min(28rem,calc(100%-2rem))]">
          <GlassDialogIcon className="text-rose-600">
            <HugeiconsIcon icon={Alert02Icon} />
          </GlassDialogIcon>
          <GlassDialogTitle>
            {role === 'RECEPTIONIST' ? 'Lễ tân hủy lịch thay (BR04)' : 'Xác nhận hủy lịch hẹn?'}
          </GlassDialogTitle>
          <GlassDialogDescription>
            {cancelTarget && (
              <>
                Lịch khám lúc <strong>{formatDateTimeVN(cancelTarget.startAt)}</strong>.{' '}
                {role === 'PATIENT'
                  ? 'Quy định BR04: Bệnh nhân chỉ được tự hủy khi còn ít nhất 2 giờ trước giờ khám.'
                  : 'Quy định BR04: Lễ tân hủy thay bắt buộc nhập lý do.'}
              </>
            )}
          </GlassDialogDescription>

          <form onSubmit={handleConfirmCancel} className="flex flex-col gap-3">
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
            <GlassDialogFooter>
              <GlassDialogClose disabled={submitting}>Quay lại</GlassDialogClose>
              <GlassDialogClose type="submit" variant="destructive" disabled={submitting}>
                {submitting ? 'Đang hủy...' : 'Xác nhận hủy lịch'}
              </GlassDialogClose>
            </GlassDialogFooter>
          </form>
        </GlassDialogContent>
      </GlassDialog>
    </div>
  );
}
