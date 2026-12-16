import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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

export default function SlotsPage() {
  const { user, role } = useAuth();
  const { showSuccess, showPending, showError } = useToast();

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
  const [patientKeyword, setPatientKeyword] = useState('');
  const [patients, setPatients] = useState([]);
  const [selectedPatientId, setSelectedPatientId] = useState('');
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
    (async () => {
      try {
        const res = await api.listSpecialties();
        setSpecialties(res.data || []);
      } catch (err) {
        showError(err, 'Không tải được danh sách chuyên khoa');
      }
    })();
  }, [showError]);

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
    if (!doctorId || !date) {
      setSlots([]);
      return;
    }
    setLoadingSlots(true);
    try {
      const res = await api.listSlots(doctorId, date);
      setSlots(res.data || []);
      setSelectedSlot(null);
      setIdempotencyKey(newIdempotencyKey());
    } catch (err) {
      setSlots([]);
      showError(err, 'Không tải được khung giờ trống');
    } finally {
      setLoadingSlots(false);
    }
  }, [doctorId, date, showError]);

  useEffect(() => {
    loadSlots();
  }, [loadSlots]);

  async function handleSearchPatients(e) {
    e.preventDefault();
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
          text: `Lịch hẹn #${appt?.id || '—'} đã được tiếp nhận. Scheduling Service phản hồi chậm nên hệ thống đang tự động đối soát khung giờ ở chế độ nền và sẽ thông báo kết quả cho bạn.`,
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
        `Đã ghi nhận lịch nghỉ đột xuất (${affected} lịch hẹn bị ảnh hưởng sẽ được xử lý qua RabbitMQ và gửi thông báo tới bệnh nhân).`,
        'Khai báo lịch nghỉ thành công (201)'
      );
      setLeaveReason('');
      if (leaveDate === date) {
        await loadSlots();
      }
    } catch (err) {
      showError(err, 'Khai báo lịch nghỉ thất bại');
    } finally {
      setCreatingLeave(false);
    }
  }

  const canBook = role === 'PATIENT' || role === 'RECEPTIONIST';
  const canManageSchedule = role === 'RECEPTIONIST' || role === 'ADMIN';
  const canDeclareLeave = role === 'DOCTOR' || role === 'ADMIN';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Lịch khám & Khung giờ trống</h1>
          <p className="page-subtitle">
            Tra cứu khung giờ khả dụng theo bác sĩ (hiển thị theo giờ Việt Nam UTC+7)
          </p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={loadSlots} disabled={loadingSlots}>
          Làm mới khung giờ
        </button>
      </div>

      {bookingBanner && (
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

      {/* Bộ lọc chuyên khoa / bác sĩ / ngày */}
      <div className="card">
        <div className="filter-bar">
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
            disabled={role === 'DOCTOR'}
            options={
              doctors.length > 0
                ? doctors.map((d) => ({ value: d.id, label: d.name }))
                : [{ value: '', label: '(Chưa có bác sĩ)' }]
            }
          />
          <FormField label="Ngày khám (giờ VN)" name="date" type="date" value={date} onChange={setDate} />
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
              Không có khung giờ trống nào trong ngày <strong>{date}</strong> cho bác sĩ đang chọn.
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

        {/* Form xác nhận đặt lịch hoặc xóa slot */}
        {selectedSlot && (
          <div
            style={{
              marginTop: 18,
              paddingTop: 16,
              borderTop: '1px solid var(--border)',
            }}
          >
            <div className="card-title" style={{ marginBottom: 10 }}>
              <span>
                Khung giờ đang chọn: {formatTimeVN(selectedSlot.startAt)} – {formatTimeVN(selectedSlot.endAt)} ({date})
              </span>
              {canManageSchedule && (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => handleDeleteSlot(selectedSlot)}
                >
                  Xóa khung giờ này
                </button>
              )}
            </div>

            {canBook && (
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
                      label="Chọn bệnh nhân"
                      name="selectedPatientId"
                      type="select"
                      value={selectedPatientId}
                      onChange={setSelectedPatientId}
                      required
                      options={
                        patients.length > 0
                          ? patients.map((p) => ({
                              value: p.id,
                              label: `${p.fullName} — ${p.phone} (${p.status})`,
                            }))
                          : [{ value: '', label: '-- Bấm "Tìm bệnh nhân" để chọn --' }]
                      }
                    />
                  </div>
                )}

                <FormField
                  label="Lý do / ghi chú triệu chứng (tùy chọn)"
                  name="reason"
                  value={reason}
                  onChange={setReason}
                  placeholder="Ví dụ: Khám tổng quát, đau đầu nhẹ..."
                />

                <div className="btn-row" style={{ justifyContent: 'space-between' }}>
                  <span className="mono" style={{ color: 'var(--text-muted)' }}>
                    Idempotency-Key: {idempotencyKey}
                  </span>
                  <button type="submit" className="btn btn-primary" disabled={booking}>
                    {booking ? 'Đang gửi yêu cầu đặt lịch...' : 'Xác nhận đặt lịch'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Tạo lịch làm việc (Lễ tân / Admin) & Khai báo nghỉ đột xuất (Bác sĩ / Admin) */}
      {(canManageSchedule || canDeclareLeave) && (
        <div className="grid-2">
          {canManageSchedule && (
            <div className="card">
              <h2 className="card-title">Tạo lịch làm việc (Sinh khung giờ 30 phút)</h2>
              <form onSubmit={handleCreateSchedule}>
                <FormField label="Ngày làm việc" name="schedDate" type="date" value={schedDate} onChange={setSchedDate} required />
                <div className="grid-2">
                  <FormField label="Giờ bắt đầu (HH:MM)" name="startTime" type="time" value={startTime} onChange={setStartTime} required />
                  <FormField label="Giờ kết thúc (HH:MM)" name="endTime" type="time" value={endTime} onChange={setEndTime} required />
                </div>
                <button type="submit" className="btn btn-primary" disabled={creatingSched || !doctorId}>
                  {creatingSched ? 'Đang sinh khung giờ...' : 'Tạo ca làm việc'}
                </button>
              </form>
            </div>
          )}

          {canDeclareLeave && (
            <div className="card">
              <h2 className="card-title">Khai báo lịch nghỉ đột xuất (BR05 → RabbitMQ)</h2>
              <form onSubmit={handleCreateLeave}>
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
                  placeholder="Ví dụ: Công tác đột xuất / Nghỉ ốm"
                  required
                />
                <button type="submit" className="btn btn-warn" disabled={creatingLeave}>
                  {creatingLeave ? 'Đang khai báo nghỉ...' : 'Khai báo nghỉ đột xuất'}
                </button>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
