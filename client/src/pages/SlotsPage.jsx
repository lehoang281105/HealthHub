import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  ArrowRight02Icon,
  Calendar03Icon,
  CalendarCheckIn01Icon,
  CalendarRemove01Icon,
  Clock01Icon,
  Delete02Icon,
  RefreshIcon,
  Search01Icon,
} from '@hugeicons/core-free-icons';
import { GlassActionButton } from '@/components/liquid-glass/glass-action-button';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { GlassSlideToConfirm } from '@/components/liquid-glass/glass-slide-to-confirm';
import { WhiteGlassButton } from '../components/FrostedControls';
import {
  addDaysVN,
  api,
  formatTimeVN,
  newIdempotencyKey,
  todayVN,
  toIsoFromVN,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import FormField from '../components/FormField';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';

export default function SlotsPage({ mode = 'book' }) {
  const { user, role } = useAuth();
  const { showSuccess, showPending, showError } = useToast();
  const [searchParams] = useSearchParams();

  const isBookMode = mode === 'book';
  const isScheduleMode = mode === 'schedule';
  const isLeaveMode = mode === 'leave';

  const [specialties, setSpecialties] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [specialtyId, setSpecialtyId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState(() => todayVN());

  const [slots, setSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());
  const [bookResetKey, setBookResetKey] = useState(0);

  // Đặt lịch
  const [reason, setReason] = useState('');
  const [patientKeyword, setPatientKeyword] = useState(() => searchParams.get('patientPhone') || '');
  const [patients, setPatients] = useState(() => {
    const pid = searchParams.get('patientId');
    const pname = searchParams.get('patientName');
    const pphone = searchParams.get('patientPhone');
    return pid ? [{ id: pid, fullName: pname || 'Bệnh nhân đã chọn', phone: pphone || '', status: 'ACTIVE' }] : [];
  });
  const [selectedPatientId, setSelectedPatientId] = useState(() => searchParams.get('patientId') || '');
  const [bookingBanner, setBookingBanner] = useState(null);

  // Tạo lịch làm việc (Lễ tân / Admin)
  const [schedDate, setSchedDate] = useState(() => todayVN());
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('12:00');
  const schedFormRef = useRef(null);

  // Khai báo nghỉ đột xuất (Bác sĩ / Admin)
  const [leaveDate, setLeaveDate] = useState(() => todayVN());
  const [leaveFrom, setLeaveFrom] = useState('08:00');
  const [leaveTo, setLeaveTo] = useState('12:00');
  const [leaveReason, setLeaveReason] = useState('');
  const leaveFormRef = useRef(null);

  useEffect(() => {
    if (isLeaveMode && role === 'DOCTOR') return;
    (async () => {
      try {
        const res = await api.listSpecialties();
        setSpecialties(res.data || []);
      } catch (err) {
        showError(err, 'Không tải được danh sách chuyên khoa');
      }
    })();
  }, [isLeaveMode, role, showError]);

  useEffect(() => {
    (async () => {
      try {
        const res = await api.listDoctors(specialtyId || undefined);
        const list = res.data || [];
        setDoctors(list);
        if (role === 'DOCTOR' && user?.subjectId) {
          setDoctorId(user.subjectId);
        } else if (list.length > 0 && !list.some((d) => d.id === doctorId)) {
          setDoctorId(list[0].id);
        } else if (list.length === 0) {
          setDoctorId('');
        }
      } catch (err) {
        showError(err, 'Không tải được danh sách bác sĩ');
      }
    })();
  }, [specialtyId, role, user?.subjectId, showError]);

  const loadSlots = useCallback(async () => {
    const activeDocId = role === 'DOCTOR' && user?.subjectId ? user.subjectId : doctorId;
    if (!activeDocId || !date) {
      setSlots([]);
      return;
    }
    setLoadingSlots(true);
    try {
      const res = await api.listSlots(activeDocId, date);
      setSlots(res.data || []);
      setSelectedSlot(null);
      setIdempotencyKey(newIdempotencyKey());
    } catch (err) {
      setSlots([]);
      showError(err, 'Không tải được khung giờ trống');
    } finally {
      setLoadingSlots(false);
    }
  }, [role, user?.subjectId, doctorId, date, showError]);

  useEffect(() => {
    loadSlots();
  }, [loadSlots]);

  async function handleSearchPatients(e) {
    if (e) e.preventDefault();
    try {
      const res = await api.listPatients(patientKeyword.trim());
      const list = res.data || [];
      setPatients(list);
      if (list.length > 0) setSelectedPatientId(list[0].id);
    } catch (err) {
      showError(err, 'Tìm bệnh nhân thất bại');
    }
  }

  async function runBook() {
    if (!selectedSlot) {
      throw new Error('Chưa chọn khung giờ khám.');
    }
    if (role === 'RECEPTIONIST' && !selectedPatientId) {
      const err = new Error('Vui lòng chọn bệnh nhân cần đặt lịch hộ.');
      showError(err, 'Thiếu thông tin');
      throw err;
    }

    setBookingBanner(null);
    const payload = {
      slotId: selectedSlot.id,
      ...(role === 'RECEPTIONIST' ? { patientId: selectedPatientId } : {}),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    };
    const res = await api.bookAppointment(payload, idempotencyKey);
    const appt = res.data;

    if (res.status === 202 || appt?.status === 'PENDING') {
      setBookingBanner({
        tone: 'warn',
        title: '202 Accepted — Đang xử lý đặt lịch (PENDING)',
        text: `Lịch hẹn #${appt?.id || '—'} đã được tiếp nhận. Hệ thống đang đối soát khung giờ ở chế độ nền và sẽ cập nhật kết quả.`,
      });
      showPending('Yêu cầu đặt lịch đang được đối soát (PENDING).');
    } else {
      setBookingBanner({
        tone: 'success',
        title: '201 Created — Đặt lịch thành công (CONFIRMED)',
        text: `Mã lịch hẹn: ${appt?.id}. Khung giờ ${formatTimeVN(selectedSlot.startAt)} – ${formatTimeVN(selectedSlot.endAt)} ngày ${date} đã được xác nhận.`,
      });
      showSuccess('Đặt lịch khám thành công!');
    }

    setReason('');
    setIdempotencyKey(newIdempotencyKey());
    await loadSlots();
  }

  function handleBookError(err) {
    if (!err?.status) return;
    setBookingBanner({
      tone: 'danger',
      title: `${err.code} (HTTP ${err.status})`,
      text: err.message,
    });
    showError(err, 'Đặt lịch không thành công');
  }

  async function handleDeleteSlot(slot) {
    try {
      await api.deleteSlot(slot.id);
      showSuccess('Đã xóa khung giờ trống.');
      await loadSlots();
    } catch (err) {
      showError(err, 'Không xóa được khung giờ');
    }
  }

  async function runCreateSchedule() {
    if (schedFormRef.current && !schedFormRef.current.reportValidity()) {
      const e = new Error('VALIDATION');
      e.isValidation = true;
      throw e;
    }
    if (!doctorId) throw new Error('Chưa chọn bác sĩ.');
    const res = await api.createSchedule(doctorId, {
      date: schedDate,
      startTime,
      endTime,
    });
    showSuccess(`Đã tạo ca làm việc và sinh ${res.data?.slotsCreated ?? 0} khung giờ trống.`);
    setDate(schedDate);
    if (schedDate === date) {
      await loadSlots();
    }
  }

  async function runCreateLeave() {
    if (leaveFormRef.current && !leaveFormRef.current.reportValidity()) {
      const e = new Error('VALIDATION');
      e.isValidation = true;
      throw e;
    }
    const targetDocId = role === 'DOCTOR' ? user?.subjectId : doctorId;
    if (!targetDocId) throw new Error('Chưa chọn bác sĩ.');
    if (!leaveReason.trim()) {
      const err = { status: 422, code: 'REASON_REQUIRED', message: 'Vui lòng nhập lý do nghỉ đột xuất (BR05).' };
      showError(err, 'Thiếu lý do nghỉ');
      throw err;
    }
    const res = await api.createLeave(targetDocId, {
      from: toIsoFromVN(leaveDate, leaveFrom),
      to: toIsoFromVN(leaveDate, leaveTo),
      reason: leaveReason.trim(),
    });
    const affected = res.data?.affectedCount ?? 0;
    showSuccess(
      `Đã ghi nhận lịch nghỉ đột xuất (${affected} lịch hẹn đang có sẽ được gắn cờ xử lý qua RabbitMQ và gửi thông báo tới bệnh nhân).`,
      'Khai báo lịch nghỉ thành công'
    );
    setLeaveReason('');
    setDate(leaveDate);
    if (leaveDate === date) {
      await loadSlots();
    }
  }

  const pageTitle = isLeaveMode
    ? 'Báo nghỉ đột xuất'
    : isScheduleMode
      ? role === 'ADMIN'
        ? 'Lịch làm việc & Lịch nghỉ bác sĩ'
        : 'Xếp lịch làm việc bác sĩ'
      : role === 'RECEPTIONIST'
        ? 'Đặt lịch khám hộ bệnh nhân'
        : 'Đặt lịch khám';

  const pageSubtitle = isLeaveMode
    ? 'Khóa các khung giờ trống trong khoảng nghỉ và tự động phát sự kiện thông báo qua Outbox → RabbitMQ'
    : isScheduleMode
      ? 'Sinh khung giờ khám 30 phút theo ca làm việc và quản lý các khung giờ chưa có lịch hẹn'
      : 'Chọn chuyên khoa, bác sĩ và khung giờ trống phù hợp';

  const currentDoctorName =
    doctors.find((d) => d.id === (role === 'DOCTOR' ? user?.subjectId : doctorId))?.name || '';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{pageTitle}</h1>
          <p className="page-subtitle">{pageSubtitle}</p>
        </div>
        <WhiteGlassButton
          type="button"
          size="md"
          className="text-slate-800"
          icon={<HugeiconsIcon icon={RefreshIcon} />}
          iconPosition="start"
          onClick={loadSlots}
          disabled={loadingSlots}
        >
          Làm mới khung giờ
        </WhiteGlassButton>
      </div>

      {bookingBanner && isBookMode && (
        <div className={`banner banner-${bookingBanner.tone}`}>
          <strong>{bookingBanner.title}</strong>
          <div className="mt-1">{bookingBanner.text}</div>
          {bookingBanner.tone !== 'danger' && (
            <div className="mt-3">
              <WhiteGlassButton
                asChild
                size="sm"
                className="text-slate-800"
                icon={<HugeiconsIcon icon={ArrowRight02Icon} />}
              >
                <Link to="/appointments">Xem danh sách lịch hẹn</Link>
              </WhiteGlassButton>
            </div>
          )}
        </div>
      )}

      {/* Màn hình Bác sĩ báo nghỉ (BR05 — dùng GlassSlideToConfirm chống bấm nhầm) */}
      {isLeaveMode && (
        <div className="panel-card">
          <h2 className="panel-title">
            <span>Khai báo khoảng thời gian nghỉ {currentDoctorName ? `— ${currentDoctorName}` : ''}</span>
          </h2>
          <form ref={leaveFormRef} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3.5">
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
              <FormField label="Ngày nghỉ" name="leaveDate" type="date" value={leaveDate} onChange={setLeaveDate} required />
              <FormField label="Từ giờ (VN)" name="leaveFrom" type="time" value={leaveFrom} onChange={setLeaveFrom} required />
              <FormField label="Đến giờ (VN)" name="leaveTo" type="time" value={leaveTo} onChange={setLeaveTo} required />
            </div>
            <FormField
              label="Lý do nghỉ (bắt buộc — BR05)"
              name="leaveReason"
              value={leaveReason}
              onChange={setLeaveReason}
              placeholder="Ví dụ: Họp hội chẩn chuyên môn đột xuất / Nghỉ ốm"
              required
            />
            <div className="mt-1 max-w-md">
              <GlassSlideToConfirm
                size="md"
                fillClassName="bg-amber-600 text-white"
                icon={<HugeiconsIcon icon={CalendarRemove01Icon} />}
                pendingLabel="Đang khóa giờ & phát sự kiện..."
                successLabel="Đã ghi nhận lịch nghỉ"
                errorLabel="Lỗi — Trượt lại để thử"
                resetAfter={2600}
                disabled={!leaveReason.trim()}
                onConfirm={runCreateLeave}
                onConfirmError={(err) => {
                  if (!err?.isValidation && err?.code !== 'REASON_REQUIRED') {
                    showError(err, 'Khai báo lịch nghỉ thất bại');
                  }
                }}
              >
                {leaveReason.trim() ? 'Trượt để xác nhận báo nghỉ đột xuất' : 'Nhập lý do nghỉ để kích hoạt trượt'}
              </GlassSlideToConfirm>
            </div>
          </form>
        </div>
      )}

      {/* Màn hình Lễ tân / Admin xếp lịch làm việc */}
      {isScheduleMode && (
        <div className={role === 'ADMIN' ? 'grid grid-cols-1 gap-4 lg:grid-cols-2' : undefined}>
          <div className="panel-card">
            <h2 className="panel-title">Tạo ca làm việc (tự sinh khung giờ 30 phút)</h2>
            <form ref={schedFormRef} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3.5">
              <FormField
                label="Bác sĩ"
                name="schedDoctor"
                type="select"
                value={doctorId}
                onChange={setDoctorId}
                options={
                  doctors.length > 0
                    ? doctors.map((d) => ({ value: d.id, label: d.name }))
                    : [{ value: '', label: '(Chưa có bác sĩ)' }]
                }
              />
              <FormField label="Ngày làm việc" name="schedDate" type="date" value={schedDate} onChange={setSchedDate} required />
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <FormField label="Giờ bắt đầu" name="startTime" type="time" value={startTime} onChange={setStartTime} required />
                <FormField label="Giờ kết thúc" name="endTime" type="time" value={endTime} onChange={setEndTime} required />
              </div>
              <div className="mt-1">
                <GlassActionButton
                  size="md"
                  material="tinted"
                  className="bg-teal-700 text-white"
                  icon={<HugeiconsIcon icon={Clock01Icon} />}
                  pendingLabel="Đang sinh khung giờ"
                  successLabel="Đã tạo ca"
                  errorLabel="Thử lại"
                  resetAfter={2200}
                  disabled={!doctorId}
                  onAction={runCreateSchedule}
                  onActionError={(err) => {
                    if (!err?.isValidation) showError(err, 'Không tạo được lịch làm việc');
                  }}
                >
                  Tạo ca làm việc
                </GlassActionButton>
              </div>
            </form>
          </div>

          {role === 'ADMIN' && (
            <div className="panel-card">
              <h2 className="panel-title">Khai báo nghỉ đột xuất cho bác sĩ</h2>
              <form ref={leaveFormRef} onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3.5">
                <FormField
                  label="Bác sĩ"
                  name="adminLeaveDoctor"
                  type="select"
                  value={doctorId}
                  onChange={setDoctorId}
                  options={
                    doctors.length > 0
                      ? doctors.map((d) => ({ value: d.id, label: d.name }))
                      : [{ value: '', label: '(Chưa có bác sĩ)' }]
                  }
                />
                <FormField label="Ngày nghỉ" name="leaveDate" type="date" value={leaveDate} onChange={setLeaveDate} required />
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                  <FormField label="Từ giờ" name="leaveFrom" type="time" value={leaveFrom} onChange={setLeaveFrom} required />
                  <FormField label="Đến giờ" name="leaveTo" type="time" value={leaveTo} onChange={setLeaveTo} required />
                </div>
                <FormField
                  label="Lý do nghỉ (bắt buộc)"
                  name="leaveReason"
                  value={leaveReason}
                  onChange={setLeaveReason}
                  placeholder="Ví dụ: Công tác đột xuất"
                  required
                />
                <div className="mt-1">
                  <GlassSlideToConfirm
                    size="md"
                    fillClassName="bg-amber-600 text-white"
                    icon={<HugeiconsIcon icon={CalendarRemove01Icon} />}
                    pendingLabel="Đang khai báo..."
                    successLabel="Đã khai báo nghỉ"
                    errorLabel="Lỗi — Trượt lại"
                    resetAfter={2600}
                    disabled={!doctorId || !leaveReason.trim()}
                    onConfirm={runCreateLeave}
                    onConfirmError={(err) => {
                      if (!err?.isValidation && err?.code !== 'REASON_REQUIRED') {
                        showError(err, 'Khai báo lịch nghỉ thất bại');
                      }
                    }}
                  >
                    {leaveReason.trim() ? 'Trượt để khai báo nghỉ đột xuất' : 'Nhập lý do nghỉ trước khi trượt'}
                  </GlassSlideToConfirm>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* Bảng tra cứu khung giờ trống — Hàng lọc chuẩn 48 px (lg) đồng bộ với GlassSelect */}
      <div className="panel-card">
        <h2 className="panel-title">
          <span>
            {isBookMode
              ? 'Chọn bác sĩ & khung giờ khám'
              : isLeaveMode
                ? 'Khung giờ trống hiện còn của tôi (kiểm tra sau khi báo nghỉ)'
                : 'Danh sách khung giờ trống theo ngày'}
          </span>
          <span className="text-xs font-medium text-slate-500">
            {slots.length} khung giờ trống
          </span>
        </h2>

        <div className="mb-4 flex flex-wrap items-end gap-3">
          {!isLeaveMode && (
            <>
              <FormField
                label="Chuyên khoa"
                name="specialty"
                type="select"
                glass
                size="lg"
                value={specialtyId}
                onChange={setSpecialtyId}
                className="min-w-[220px] flex-1"
                options={[
                  { value: '', label: '-- Tất cả chuyên khoa --' },
                  ...specialties.map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
              <FormField
                label="Bác sĩ"
                name="doctor"
                type="select"
                glass
                size="lg"
                value={doctorId}
                onChange={setDoctorId}
                className="min-w-[215px] flex-1"
                options={
                  doctors.length > 0
                    ? doctors.map((d) => ({ value: d.id, label: d.name }))
                    : [{ value: '', label: '(Chưa có bác sĩ)' }]
                }
              />
            </>
          )}

          <FormField
            label="Ngày (giờ VN)"
            name="date"
            type="date"
            size="lg"
            value={date}
            onChange={setDate}
            className="min-w-[175px]"
          />

          <div className="flex flex-wrap items-center gap-2.5">
            {[
              { label: 'Hôm nay', val: todayVN() },
              { label: 'Ngày mai', val: addDaysVN(todayVN(), 1) },
              { label: '+2 ngày', val: addDaysVN(todayVN(), 2) },
            ].map((opt) => {
              const active = date === opt.val;
              if (active) {
                return (
                  <GlassButton
                    key={opt.label}
                    type="button"
                    size="lg"
                    material="tinted"
                    className="bg-teal-700 text-white"
                    onClick={() => setDate(opt.val)}
                  >
                    {opt.label}
                  </GlassButton>
                );
              }
              return (
                <WhiteGlassButton
                  key={opt.label}
                  type="button"
                  size="lg"
                  className="text-slate-800"
                  onClick={() => setDate(opt.val)}
                >
                  {opt.label}
                </WhiteGlassButton>
              );
            })}
          </div>
        </div>

        <div className="mt-4">
          {loadingSlots ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200/80 bg-slate-50/70 py-10 text-sm text-slate-500">
              <span className="size-4 animate-spin rounded-full border-2 border-teal-600 border-t-transparent" />
              <span>Đang tải các khung giờ trống...</span>
            </div>
          ) : slots.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 py-10 text-center text-sm text-slate-500">
              Không có khung giờ trống nào trong ngày <strong>{date}</strong>.
            </div>
          ) : (
            <div className="slot-grid">
              {slots.map((slot) => {
                const isSelected = selectedSlot?.id === slot.id;
                return (
                  <button
                    key={slot.id}
                    type="button"
                    className={`slot-chip ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      if (isLeaveMode) return;
                      setSelectedSlot(slot);
                      setIdempotencyKey(newIdempotencyKey());
                      setBookResetKey((k) => k + 1);
                    }}
                  >
                    <span className="slot-time">
                      {formatTimeVN(slot.startAt)} – {formatTimeVN(slot.endAt)}
                    </span>
                    <StatusBadge status={slot.status} />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Thao tác khi chọn một slot ở chế độ Đặt lịch */}
        {isBookMode && selectedSlot && (
          <div className="mt-5 border-t border-slate-200/80 pt-5">
            {/* Highlight GlassCard over clinical gradient strip */}
            <div className="clinical-strip-bg relative isolate mb-4 overflow-hidden rounded-[22px] p-4">
              <GlassCard className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] px-4 py-3">
                <div className="flex items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
                    <HugeiconsIcon icon={Calendar03Icon} size={20} />
                  </span>
                  <div>
                    <div className="text-xs font-semibold tracking-wide text-teal-800 uppercase">
                      Khung giờ đã chọn
                    </div>
                    <div className="text-[15px] font-bold text-slate-900">
                      {formatTimeVN(selectedSlot.startAt)} – {formatTimeVN(selectedSlot.endAt)} · Ngày {date}
                      {currentDoctorName ? ` · ${currentDoctorName}` : ''}
                    </div>
                  </div>
                </div>
                <span className="mono rounded-full bg-white/75 px-3 py-1 text-[11.5px] font-medium text-slate-700">
                  Idempotency-Key: {idempotencyKey}
                </span>
              </GlassCard>
            </div>

            <form onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3.5">
              {role === 'RECEPTIONIST' && (
                <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-4">
                  <div className="mb-3 flex flex-wrap items-end gap-3">
                    <FormField
                      label="Tìm bệnh nhân đặt hộ (tên hoặc SĐT)"
                      name="patientKeyword"
                      size="md"
                      value={patientKeyword}
                      onChange={setPatientKeyword}
                      placeholder="Nhập tên hoặc 09..."
                      start={<HugeiconsIcon icon={Search01Icon} />}
                      className="min-w-[220px] flex-1"
                    />
                    <WhiteGlassButton
                      type="button"
                      size="md"
                      className="text-slate-800"
                      icon={<HugeiconsIcon icon={Search01Icon} />}
                      iconPosition="start"
                      onClick={handleSearchPatients}
                    >
                      Tìm bệnh nhân
                    </WhiteGlassButton>
                  </div>
                  <FormField
                    label="Bệnh nhân được đặt lịch"
                    name="selectedPatientId"
                    type="select"
                    value={selectedPatientId}
                    onChange={setSelectedPatientId}
                    required
                    options={
                      patients.length > 0
                        ? patients.map((p) => ({
                          value: p.id,
                          label: `${p.fullName}${p.phone ? ` — ${p.phone}` : ''}`,
                        }))
                        : [{ value: '', label: '-- Bấm "Tìm bệnh nhân" để chọn --' }]
                    }
                  />
                </div>
              )}

              <FormField
                label="Lý do khám / triệu chứng (tùy chọn)"
                name="reason"
                size="md"
                value={reason}
                onChange={setReason}
                placeholder="Ví dụ: Khám tổng quát, ho sốt nhẹ..."
              />

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <GlassActionButton
                  resetKey={bookResetKey}
                  size="lg"
                  material="tinted"
                  className="bg-teal-700 text-white"
                  icon={<HugeiconsIcon icon={CalendarCheckIn01Icon} />}
                  pendingLabel="Đang gửi yêu cầu"
                  successLabel="Đã đặt lịch"
                  errorLabel="Đặt lại"
                  resetAfter={2200}
                  onAction={runBook}
                  onActionError={handleBookError}
                >
                  Xác nhận đặt lịch
                </GlassActionButton>
              </div>
            </form>
          </div>
        )}

        {/* Thao tác xóa khung giờ trống ở chế độ Xếp lịch */}
        {isScheduleMode && selectedSlot && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-4">
            <span className="text-sm text-slate-700">
              Đang chọn khung giờ trống:{' '}
              <strong>
                {formatTimeVN(selectedSlot.startAt)} – {formatTimeVN(selectedSlot.endAt)}
              </strong>{' '}
              ({date})
            </span>
            <GlassButton
              type="button"
              size="sm"
              material="tinted"
              className="bg-rose-600 text-white"
              icon={<HugeiconsIcon icon={Delete02Icon} />}
              iconPosition="start"
              onClick={() => handleDeleteSlot(selectedSlot)}
            >
              Xóa khung giờ trống này
            </GlassButton>
          </div>
        )}
      </div>
    </div>
  );
}
