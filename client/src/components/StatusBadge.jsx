import React from 'react';

const STATUS_MAP = {
  // Appointment statuses
  PENDING: { label: 'Đang xử lý (PENDING)', tone: 'warn' },
  CONFIRMED: { label: 'Đã xác nhận', tone: 'success' },
  CHECKED_IN: { label: 'Đã tiếp nhận', tone: 'info' },
  IN_PROGRESS: { label: 'Đang khám', tone: 'info' },
  COMPLETED: { label: 'Hoàn tất', tone: 'success' },
  CANCELLING: { label: 'Đang hủy (CANCELLING)', tone: 'warn' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
  FAILED: { label: 'Thất bại', tone: 'danger' },
  NO_SHOW: { label: 'Vắng mặt', tone: 'danger' },

  // Slot statuses
  AVAILABLE: { label: 'Còn trống', tone: 'success' },
  HELD: { label: 'Đã giữ', tone: 'info' },
  BLOCKED: { label: 'Đã khóa (Nghỉ)', tone: 'danger' },

  // Account & Patient statuses
  ACTIVE: { label: 'Hoạt động', tone: 'success' },
  PENDING_PROFILE: { label: 'Chờ tạo hồ sơ', tone: 'warn' },
  LOCKED: { label: 'Đã khóa', tone: 'danger' },
  INACTIVE: { label: 'Ngưng hoạt động', tone: 'neutral' },

  // Record statuses
  DRAFT: { label: 'Bản nháp', tone: 'warn' },
  FINALIZED: { label: 'Đã chốt', tone: 'success' },

  // Roles
  PATIENT: { label: 'Bệnh nhân', tone: 'info' },
  RECEPTIONIST: { label: 'Lễ tân', tone: 'warn' },
  DOCTOR: { label: 'Bác sĩ', tone: 'success' },
  ADMIN: { label: 'Quản trị viên', tone: 'danger' },

  // Notification types
  APPOINTMENT_CONFIRMED: { label: 'Xác nhận lịch', tone: 'success' },
  APPOINTMENT_CANCELLED: { label: 'Hủy lịch', tone: 'neutral' },
  APPOINTMENT_FAILED: { label: 'Không xác nhận được lịch', tone: 'danger' },
  DOCTOR_LEAVE: { label: 'Bác sĩ nghỉ đột xuất', tone: 'danger' },
};

const DOT_TONES = {
  success: 'bg-emerald-600',
  warn: 'bg-amber-600',
  info: 'bg-sky-600',
  danger: 'bg-rose-600',
  neutral: 'bg-slate-500',
};

export default function StatusBadge({ status, label, tone }) {
  const info = STATUS_MAP[status] || { label: status || '—', tone: 'neutral' };
  const finalTone = tone || info.tone;
  const finalLabel = label || info.label;
  return (
    <span className={`status-pill status-pill-${finalTone}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${DOT_TONES[finalTone] || DOT_TONES.neutral}`} />
      <span>{finalLabel}</span>
    </span>
  );
}
