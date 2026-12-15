'use strict';

const ALL_ROLES = ['PATIENT', 'RECEPTIONIST', 'DOCTOR', 'ADMIN'];

function getServiceUrls() {
  return {
    identity: process.env.IDENTITY_SERVICE_URL || 'http://localhost:3001',
    patient: process.env.PATIENT_SERVICE_URL || 'http://localhost:3002',
    scheduling: process.env.SCHEDULING_SERVICE_URL || 'http://localhost:3003',
    appointment: process.env.APPOINTMENT_SERVICE_URL || 'http://localhost:3004',
    medicalRecord: process.env.MEDICAL_RECORD_SERVICE_URL || 'http://localhost:3005',
  };
}

/**
 * Các endpoint công khai không yêu cầu JWT (Gateway vẫn xóa header X-User-* chống giả mạo).
 */
const PUBLIC_ENDPOINTS = [
  { method: 'POST', path: '/api/auth/register', service: 'identity' },
  { method: 'POST', path: '/api/auth/login', service: 'identity' },
  { method: 'POST', path: '/api/auth/refresh', service: 'identity' },
];

/**
 * Bảng định tuyến và phân quyền mức đường dẫn (theo docs/02-architecture.md mục 6).
 * Gateway không chứa luật nghiệp vụ, chỉ kiểm tra vai trò đọc/ghi theo tiền tố đường dẫn.
 */
const PROTECTED_ROUTES = [
  {
    prefix: '/api/auth',
    service: 'identity',
    readRoles: ALL_ROLES,
    writeRoles: ALL_ROLES,
  },
  {
    prefix: '/api/accounts',
    service: 'identity',
    readRoles: ['ADMIN'],
    writeRoles: ['ADMIN'],
  },
  {
    prefix: '/api/patients',
    service: 'patient',
    readRoles: ['PATIENT', 'RECEPTIONIST', 'ADMIN'],
    writeRoles: ['PATIENT', 'RECEPTIONIST', 'ADMIN'],
  },
  {
    prefix: '/api/specialties',
    service: 'scheduling',
    readRoles: ALL_ROLES,
    writeRoles: ['ADMIN'],
  },
  {
    prefix: '/api/doctors',
    service: 'scheduling',
    readRoles: ALL_ROLES,
    writeRoles: ['DOCTOR', 'RECEPTIONIST', 'ADMIN'],
  },
  {
    prefix: '/api/slots',
    service: 'scheduling',
    readRoles: ALL_ROLES,
    writeRoles: ['RECEPTIONIST', 'ADMIN'],
  },
  {
    prefix: '/api/appointments',
    service: 'appointment',
    readRoles: ALL_ROLES,
    writeRoles: ALL_ROLES,
  },
  {
    prefix: '/api/notifications',
    service: 'appointment',
    readRoles: ['PATIENT'],
    writeRoles: ['PATIENT'],
  },
  {
    prefix: '/api/records',
    service: 'medicalRecord',
    // BR09: Lễ tân (RECEPTIONIST) bị chặn xem/ghi hồ sơ chuyên môn ngay từ Gateway
    readRoles: ['DOCTOR', 'PATIENT', 'ADMIN'],
    writeRoles: ['DOCTOR'],
  },
];

function matchRoute(method, pathname) {
  const upperMethod = method.toUpperCase();
  const normalizedPath = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;

  for (const pub of PUBLIC_ENDPOINTS) {
    if (pub.method === upperMethod && pub.path === normalizedPath) {
      return {
        isPublic: true,
        service: pub.service,
        allowedRoles: null,
      };
    }
  }

  for (const route of PROTECTED_ROUTES) {
    if (normalizedPath === route.prefix || normalizedPath.startsWith(`${route.prefix}/`)) {
      const isRead = upperMethod === 'GET' || upperMethod === 'HEAD';
      return {
        isPublic: false,
        service: route.service,
        allowedRoles: isRead ? route.readRoles : route.writeRoles,
      };
    }
  }

  return null;
}

module.exports = {
  ALL_ROLES,
  PUBLIC_ENDPOINTS,
  PROTECTED_ROUTES,
  getServiceUrls,
  matchRoute,
};
