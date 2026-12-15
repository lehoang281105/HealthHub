'use strict';

class AppError extends Error {
  constructor(status, code, message, details) {
    super(message || code);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

class DependencyError extends AppError {
  // kind: 'unavailable' (không kết nối được / breaker mở) | 'timeout' (đã gửi, không có phản hồi)
  constructor(service, kind, sent, cause) {
    const isTimeout = kind === 'timeout';
    super(
      isTimeout ? 504 : 503,
      isTimeout ? 'DEPENDENCY_TIMEOUT' : 'DEPENDENCY_UNAVAILABLE',
      `${service} ${isTimeout ? 'không phản hồi kịp' : 'không sẵn sàng'}`,
      { service }
    );
    this.name = 'DependencyError';
    this.kind = kind;
    this.sent = Boolean(sent);
    this.cause = cause;
  }
}

const E = {
  badRequest: (code, message, details) => new AppError(400, code, message, details),
  validation: (field, message) =>
    new AppError(400, 'VALIDATION_ERROR', message || `Thiếu hoặc sai trường bắt buộc: ${field}`, { field }),
  unauthorized: (code = 'UNAUTHORIZED', message = 'Chưa xác thực hoặc phiên đăng nhập không hợp lệ', details) =>
    new AppError(401, code, message, details),
  forbidden: (code = 'FORBIDDEN', message = 'Không có quyền thực hiện thao tác này', details) =>
    new AppError(403, code, message, details),
  notFound: (code = 'NOT_FOUND', message = 'Không tìm thấy tài nguyên', details) =>
    new AppError(404, code, message, details),
  conflict: (code, message, details) => new AppError(409, code, message, details),
  unprocessable: (code, message, details) => new AppError(422, code, message, details),
  tooManyRequests: (code = 'RATE_LIMITED', message = 'Quá giới hạn tần suất yêu cầu', details) =>
    new AppError(429, code, message, details),
  unavailable: (code = 'SERVICE_UNAVAILABLE', message = 'Dịch vụ tạm thời không sẵn sàng', details) =>
    new AppError(503, code, message, details),
};

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * Loại bỏ các trường undefined hoặc null khỏi object trả về API (quy ước docs/03: không trả null cho trường tùy chọn).
 * Tự động chuẩn hóa Date sang chuỗi ISO 8601 UTC.
 */
function cleanView(obj) {
  if (obj === null || obj === undefined) return undefined;
  if (obj instanceof Date) return obj.toISOString();
  if (Array.isArray(obj)) return obj.map(cleanView);
  if (typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined || v === null) continue;
      out[k] = v instanceof Date ? v.toISOString() : v;
    }
    return out;
  }
  return obj;
}

/**
 * Trả về ngày hiện tại theo múi giờ Việt Nam (UTC+7) ở định dạng YYYY-MM-DD.
 */
function todayVN(date = new Date()) {
  const vnTime = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 10);
}

/**
 * Kiểm tra chuỗi YYYY-MM-DD có phải ngày dương lịch hợp lệ hay không.
 */
function isValidDateString(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

module.exports = {
  AppError,
  DependencyError,
  E,
  h,
  asyncHandler: h,
  cleanView,
  todayVN,
  isValidDateString,
};
