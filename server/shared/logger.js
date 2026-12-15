'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const pino = require('pino');

const SENSITIVE_FIELDS = [
  'password',
  'newPassword',
  'currentPassword',
  'passwordHash',
  'accessToken',
  'refreshToken',
  'token',
  'tokenHash',
  'authorization',
  'diagnosis',
  'symptoms',
  'prescriptions',
  'content',
];

const REDACT_PATHS = [
  ...SENSITIVE_FIELDS,
  ...SENSITIVE_FIELDS.map((f) => `*.${f}`),
  ...SENSITIVE_FIELDS.map((f) => `*.*.${f}`),
  'req.headers.authorization',
  'headers.authorization',
];

const baseLogger = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: {
    paths: REDACT_PATHS,
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

const requestContext = new AsyncLocalStorage();

function createLogger(serviceName) {
  return baseLogger.child({ service: serviceName });
}

function getCorrelationId() {
  const store = requestContext.getStore();
  return store ? store.correlationId : undefined;
}

function getContextLogger(fallback = baseLogger) {
  const store = requestContext.getStore();
  return store && store.log ? store.log : fallback;
}

module.exports = {
  logger: baseLogger,
  createLogger,
  requestContext,
  getCorrelationId,
  getContextLogger,
  REDACT_PATHS,
};
