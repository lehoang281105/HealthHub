const STORAGE_KEY = 'healthhub_session';
const listeners = new Set();

export class ApiError extends Error {
  constructor({ status, code, message, details, correlationId, retryAfter }) {
    super(message || code || `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code || 'UNKNOWN_ERROR';
    this.details = details;
    this.correlationId = correlationId;
    this.retryAfter = retryAfter;
  }
}

export function getSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setSession(session) {
  if (!session) {
    localStorage.removeItem(STORAGE_KEY);
  } else {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  }
  for (const fn of listeners) fn(session);
}

export function clearSession() {
  setSession(null);
}

export function subscribeSession(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ===== Định dạng ngày/giờ theo múi giờ Việt Nam (UTC+7) =====
export function todayVN(baseDate = new Date()) {
  const vn = new Date(baseDate.getTime() + 7 * 60 * 60 * 1000);
  return vn.toISOString().slice(0, 10);
}

export function addDaysVN(dateStr, days) {
  const base = new Date(`${dateStr}T00:00:00+07:00`);
  return todayVN(new Date(base.getTime() + days * 24 * 60 * 60 * 1000));
}

export function formatDateTimeVN(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatTimeVN(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function toIsoFromVN(dateStr, timeStr) {
  return new Date(`${dateStr}T${timeStr}:00+07:00`).toISOString();
}

// ===== Single-flight refresh mutex chống race condition xoay vòng refresh token =====
let refreshPromise = null;

async function refreshTokens() {
  if (refreshPromise) return refreshPromise;
  const current = getSession();
  if (!current?.refreshToken) {
    clearSession();
    return null;
  }

  refreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (!res.ok) {
        clearSession();
        return null;
      }
      const data = await res.json();
      const nextSession = {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        expiresIn: data.expiresIn,
        account: data.account,
      };
      setSession(nextSession);
      return nextSession;
    } catch {
      clearSession();
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

/**
 * Gọi API qua API Gateway (/api/*), tự gắn Bearer, tự refresh token khi 401.
 * Trả về { status, data, headers }. Ném ApiError khi status >= 400 hoặc lỗi mạng.
 */
export async function request(path, options = {}) {
  const {
    method = 'GET',
    body,
    headers: extraHeaders = {},
    auth = true,
    _retried = false,
  } = options;

  const headers = { ...extraHeaders };
  if (body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (auth) {
    const session = getSession();
    if (session?.accessToken) {
      headers.Authorization = `Bearer ${session.accessToken}`;
    }
  }

  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Không thể kết nối tới API Gateway. Vui lòng kiểm tra hệ thống đã khởi động chưa.',
    });
  }

  const isAuthEndpoint =
    path.startsWith('/auth/login') ||
    path.startsWith('/auth/register') ||
    path.startsWith('/auth/refresh');

  if (res.status === 401 && auth && !isAuthEndpoint && !_retried && getSession()?.refreshToken) {
    const refreshed = await refreshTokens();
    if (refreshed?.accessToken) {
      return request(path, { ...options, _retried: true });
    }
  }

  const text = await res.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!res.ok) {
    const errObj = payload && typeof payload === 'object' ? payload.error : null;
    throw new ApiError({
      status: res.status,
      code: errObj?.code || `HTTP_${res.status}`,
      message: errObj?.message || res.statusText || 'Yêu cầu thất bại',
      details: errObj?.details,
      correlationId: errObj?.correlationId || res.headers.get('x-correlation-id'),
      retryAfter: res.headers.get('retry-after'),
    });
  }

  return {
    status: res.status,
    data: payload,
    headers: res.headers,
  };
}

function buildQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

export const api = {
  // Auth & Accounts
  login: (email, password) =>
    request('/auth/login', { method: 'POST', body: { email, password }, auth: false }),
  register: (payload) =>
    request('/auth/register', { method: 'POST', body: payload, auth: false }),
  logout: (refreshToken) =>
    request('/auth/logout', { method: 'POST', body: refreshToken ? { refreshToken } : {} }),
  changePassword: (currentPassword, newPassword) =>
    request('/auth/password', { method: 'PATCH', body: { currentPassword, newPassword } }),
  createAccount: (payload) =>
    request('/accounts', { method: 'POST', body: payload }),
  updateAccountStatus: (id, status) =>
    request(`/accounts/${id}/status`, { method: 'PATCH', body: { status } }),

  // Patients
  getMyProfile: () => request('/patients/me'),
  listPatients: (keyword) => request(`/patients${buildQuery({ keyword })}`),
  createPatient: (payload) => request('/patients', { method: 'POST', body: payload }),
  getPatient: (id) => request(`/patients/${id}`),
  updatePatient: (id, payload) => request(`/patients/${id}`, { method: 'PATCH', body: payload }),
  updatePatientStatus: (id, status) =>
    request(`/patients/${id}/status`, { method: 'PATCH', body: { status } }),

  // Scheduling
  listSpecialties: () => request('/specialties'),
  createSpecialty: (name) => request('/specialties', { method: 'POST', body: { name } }),
  listDoctors: (specialtyId) => request(`/doctors${buildQuery({ specialtyId })}`),
  createDoctor: (payload) => request('/doctors', { method: 'POST', body: payload }),
  listSlots: (doctorId, date) =>
    request(`/doctors/${doctorId}/slots${buildQuery({ date })}`),
  createSchedule: (doctorId, payload) =>
    request(`/doctors/${doctorId}/schedules`, { method: 'POST', body: payload }),
  createLeave: (doctorId, payload) =>
    request(`/doctors/${doctorId}/leaves`, { method: 'POST', body: payload }),
  deleteSlot: (slotId) => request(`/slots/${slotId}`, { method: 'DELETE' }),

  // Appointments & Notifications
  bookAppointment: (payload, idempotencyKey = newIdempotencyKey()) =>
    request('/appointments', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),
  listAppointments: (filters = {}) =>
    request(`/appointments${buildQuery(filters)}`),
  getAppointment: (id) => request(`/appointments/${id}`),
  cancelAppointment: (id, reason) =>
    request(`/appointments/${id}/cancel`, {
      method: 'POST',
      body: reason ? { reason } : {},
    }),
  checkInAppointment: (id) =>
    request(`/appointments/${id}/check-in`, { method: 'POST', body: {} }),
  startAppointment: (id) =>
    request(`/appointments/${id}/start`, { method: 'POST', body: {} }),
  completeAppointment: (id) =>
    request(`/appointments/${id}/complete`, { method: 'POST', body: {} }),
  listNotifications: () => request('/notifications'),
  markNotificationRead: (id) =>
    request(`/notifications/${id}/read`, { method: 'PATCH', body: {} }),

  // Medical Records
  createRecord: (payload) => request('/records', { method: 'POST', body: payload }),
  listRecords: (patientId) => request(`/records${buildQuery({ patientId })}`),
  getRecord: (id) => request(`/records/${id}`),
  updateRecord: (id, payload) => request(`/records/${id}`, { method: 'PATCH', body: payload }),
  finalizeRecord: (id) => request(`/records/${id}/finalize`, { method: 'POST', body: {} }),
  addAddendum: (id, payload) =>
    request(`/records/${id}/addenda`, { method: 'POST', body: payload }),
  listAccessLogs: (id) => request(`/records/${id}/access-logs`),
};
