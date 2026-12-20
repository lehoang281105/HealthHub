import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
  const [date, setDate] = useState(() => addDaysVN(todayVN(), 1));

  const [slots, setSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => newIdempotencyKey());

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
  const [booking, setBooking] = useState(false);
  const [bookingBanner, setBookingBanner] = useState(null);

  // Tạo lịch làm việc (Lễ tân / Admin)
  const [schedDate, setSchedDate] = useState(() => addDaysVN(todayVN(), 1));
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('12:00');
  const [creatingSched, setCreatingSched] = useState(false);

  // Khai báo nghỉ đột xuất (Bác sĩ / Admin)
  const [leaveDate, setLeaveDate] = useState(() => addDaysVN(todayVN(), 1));
  const [leaveFrom, setLeaveFrom] = useState('08:00');
  const [leaveTo, setLeaveTo] = useState('12:00');
  const [leaveReason, setLeaveReason] = useState('');
  const [creatingLeave, setCreatingLeave] = useState(false);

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

  async function handleBook(e) {
    e.preventDefault();
    if (!selectedSlot) return;
    if (role === 'RECEPTIONIST' && !selectedPatientId) {
      showError({ message: 'Vui lòng chọn bệnh nhân cần đặt lịch hộ.' }, 'Thiếu thông tin');
      return;
    }

    setBooking(true);
    setBookingBanner(null);
    try {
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
    } catch (err) {
      setBookingBanner({
        tone: 'danger',
        title: `${err.code} (HTTP ${err.status})`,
        text: err.message,
      });
      showError(err, 'Đặt lịch không thành công');
    } finally {
      setBooking(false);
    }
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

  async function handleCreateSchedule(e) {
    e.preventDefault();
    if (!doctorId) return;
    setCreatingSched(true);
    try {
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
    } catch (err) {
      showError(err, 'Không tạo được lịch làm việc');
    } finally {
      setCreatingSched(false);
    }
  }

  async function handleCreateLeave(e) {
    e.preventDefault();
    const targetDocId = role === 'DOCTOR' ? user?.subjectId : doctorId;
    if (!targetDocId) return;
    setCreatingLeave(true);
    try {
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
    } catch (err) {
      showError(err, 'Khai báo lịch nghỉ thất bại');
    } finally {
      setCreatingLeave(false);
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
      : 'Chọn chuyên khoa, bác sĩ và khung giờ trống phù hợp (giờ Việt Nam UTC+7)';

  const currentDoctorName =
    doctors.find((d) => d.id === (role === 'DOCTOR' ? user?.subjectId : doctorId))?.name || '';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{pageTitle}</h1>
          <p className="page-subtitle">{pageSubtitle}</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={loadSlots} disabled={loadingSlots}>
          Làm mới khung giờ
        </button>
      </div>

      {bookingBanner && isBookMode && (
        <div className={`banner banner-${bookingBanner.tone}`}>
          <strong>{bookingBanner.title}</strong>
          <div style={{ marginTop: 4 }}>{bookingBanner.text}</div>
          {bookingBanner.tone !== 'danger' && (
            <div style={{ marginTop: 8 }}>
              <Link className="btn btn-secondary btn-sm" to="/appointments">
                Xem danh sách lịch hẹn →
              </Link>
            </div>
          )}
        </div>
      )}

      {/* Màn hình Bác sĩ báo nghỉ: đặt form khai báo nghỉ ngay trên cùng */}
      {isLeaveMode && (
        <div className="card">
          <h2 className="card-title">
            <span>Khai báo khoảng thời gian nghỉ {currentDoctorName ? `— ${currentDoctorName}` : ''}</span>
          </h2>
          <form onSubmit={handleCreateLeave}>
            <div className="grid-3">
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
            <button type="submit" className="btn btn-warn" disabled={creatingLeave}>
              {creatingLeave ? 'Đang gửi khai báo...' : 'Xác nhận báo nghỉ đột xuất'}
            </button>
          </form>
        </div>
      )}

      {/* Màn hình Lễ tân / Admin xếp lịch làm việc: đặt form tạo ca ngay phía trên */}
      {isScheduleMode && (
        <div className={role === 'ADMIN' ? 'grid-2' : undefined}>
          <div className="card">
            <h2 className="card-title">Tạo ca làm việc (tự sinh khung giờ 30 phút)</h2>
            <form onSubmit={handleCreateSchedule}>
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
              <div className="grid-2">
                <FormField label="Giờ bắt đầu" name="startTime" type="time" value={startTime} onChange={setStartTime} required />
                <FormField label="Giờ kết thúc" name="endTime" type="time" value={endTime} onChange={setEndTime} required />
              </div>
              <button type="submit" className="btn btn-primary" disabled={creatingSched || !doctorId}>
                {creatingSched ? 'Đang sinh khung giờ...' : 'Tạo ca làm việc'}
              </button>
            </form>
          </div>

          {role === 'ADMIN' && (
            <div className="card">
              <h2 className="card-title">Khai báo nghỉ đột xuất cho bác sĩ</h2>
              <form onSubmit={handleCreateLeave}>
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
                <div className="grid-2">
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
                <button type="submit" className="btn btn-warn" disabled={creatingLeave || !doctorId}>
                  {creatingLeave ? 'Đang khai báo...' : 'Khai báo nghỉ đột xuất'}
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* Bảng tra cứu khung giờ trống */}
      <div className="card">
        <h2 className="card-title">
          <span>
            {isBookMode
              ? 'Chọn bác sĩ & khung giờ khám'
              : isLeaveMode
                ? 'Khung giờ trống hiện còn của tôi (kiểm tra sau khi báo nghỉ)'
                : 'Danh sách khung giờ trống theo ngày'}
          </span>
        </h2>

        <div className="filter-bar">
          {!isLeaveMode && (
            <>
              <FormField
                label="Chuyên khoa"
                name="specialty"
                type="select"
                value={specialtyId}
                onChange={setSpecialtyId}
                options={[
                  { value: '', label: '-- Tất cả chuyên khoa --' },
                  ...specialties.map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
              <FormField
                label="Bác sĩ"
                name="doctor"
                type="select"
                value={doctorId}
                onChange={setDoctorId}
                options={
                  doctors.length > 0
                    ? doctors.map((d) => ({ value: d.id, label: d.name }))
                    : [{ value: '', label: '(Chưa có bác sĩ)' }]
                }
              />
            </>
          )}

          <FormField label="Ngày (giờ VN)" name="date" type="date" value={date} onChange={setDate} />
          <div className="btn-row" style={{ paddingBottom: 2 }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDate(todayVN())}>
              Hôm nay
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setDate(addDaysVN(todayVN(), 1))}
            >
              Ngày mai
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setDate(addDaysVN(todayVN(), 2))}
            >
              +2 ngày
            </button>
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          {loadingSlots ? (
            <div className="empty-state">Đang tải các khung giờ trống...</div>
          ) : slots.length === 0 ? (
            <div className="empty-state">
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
          <div
            style={{
              marginTop: 18,
              paddingTop: 16,
              borderTop: '1px solid var(--border)',
            }}
          >
            <div className="card-title" style={{ marginBottom: 10 }}>
              <span>
                Khung giờ đã chọn: {formatTimeVN(selectedSlot.startAt)} – {formatTimeVN(selectedSlot.endAt)} (ngày {date})
              </span>
            </div>

            <form onSubmit={handleBook}>
              {role === 'RECEPTIONIST' && (
                <div style={{ marginBottom: 12, padding: 12, background: 'var(--surface-muted)', borderRadius: 8 }}>
                  <div className="filter-bar" style={{ marginBottom: 8 }}>
                    <FormField
                      label="Tìm bệnh nhân đặt hộ (tên hoặc SĐT)"
                      name="patientKeyword"
                      value={patientKeyword}
                      onChange={setPatientKeyword}
                      placeholder="Nhập tên hoặc 09..."
                    />
                    <button type="button" className="btn btn-secondary" onClick={handleSearchPatients}>
                      Tìm bệnh nhân
                    </button>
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
                value={reason}
                onChange={setReason}
                placeholder="Ví dụ: Khám tổng quát, ho sốt nhẹ..."
              />

              <div className="btn-row" style={{ justifyContent: 'space-between' }}>
                <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                  Idempotency-Key: {idempotencyKey}
                </span>
                <button type="submit" className="btn btn-primary" disabled={booking}>
                  {booking ? 'Đang gửi yêu cầu...' : 'Xác nhận đặt lịch'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Thao tác xóa khung giờ trống ở chế độ Xếp lịch */}
        {isScheduleMode && selectedSlot && (
          <div
            style={{
              marginTop: 18,
              paddingTop: 14,
              borderTop: '1px solid var(--border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <span>
              Đang chọn khung giờ trống:{' '}
              <strong>
                {formatTimeVN(selectedSlot.startAt)} – {formatTimeVN(selectedSlot.endAt)}
              </strong>{' '}
              ({date})
            </span>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => handleDeleteSlot(selectedSlot)}>
              Xóa khung giờ trống này
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
