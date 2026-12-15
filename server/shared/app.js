'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yaml');

const { AppError, DependencyError, E, h } = require('./errors');
const { createLogger, requestContext } = require('./logger');

function inferDuplicateError(err) {
  const keys = Object.keys(err.keyPattern || err.keyValue || {});
  const raw = `${keys.join(',')} ${err.message || ''}`;
  if (raw.includes('email')) {
    return { code: 'EMAIL_EXISTS', message: 'Email đã được sử dụng' };
  }
  if (raw.includes('phone')) {
    return { code: 'PHONE_EXISTS', message: 'Số điện thoại đã được sử dụng' };
  }
  if (raw.includes('appointmentId')) {
    return { code: 'RECORD_EXISTS', message: 'Lịch hẹn này đã có hồ sơ khám' };
  }
  if (raw.includes('idempotencyKey')) {
    return { code: 'DUPLICATE_REQUEST', message: 'Yêu cầu bị trùng khóa Idempotency-Key' };
  }
  return { code: 'DUPLICATE_KEY', message: 'Dữ liệu bị trùng với bản ghi đã tồn tại' };
}

function requireAuth(req, _res, next) {
  if (!req.user || !req.user.id) {
    return next(E.unauthorized('UNAUTHORIZED', 'Yêu cầu đăng nhập'));
  }
  return next();
}

function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user || !req.user.id) {
      return next(E.unauthorized('UNAUTHORIZED', 'Yêu cầu đăng nhập'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(E.forbidden('FORBIDDEN', 'Vai trò hiện tại không được phép thực hiện thao tác này'));
    }
    return next();
  };
}

/**
 * Khởi tạo khung Express dùng chung cho mọi microservice.
 * @param {string} serviceName Tên service (ví dụ 'identity-service')
 * @param {{ db?: { ping: () => Promise<boolean> }, openapiPath?: string, checkHealth?: () => Promise<boolean> }} options
 */
function createApp(serviceName, options = {}) {
  const { db = null, openapiPath = null, checkHealth = null } = options;
  const app = express();
  const serviceLogger = createLogger(serviceName);

  app.disable('x-powered-by');
  app.logger = serviceLogger;

  // 1. Correlation-ID + AsyncLocalStorage + Log 1 dòng JSON cho mỗi request
  app.use((req, res, next) => {
    const incomingId = req.header('x-correlation-id');
    const correlationId = incomingId && incomingId.trim() ? incomingId.trim() : crypto.randomUUID();
    const startNs = process.hrtime.bigint();

    req.correlationId = correlationId;
    req.log = serviceLogger.child({ correlationId });
    res.setHeader('X-Correlation-Id', correlationId);

    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const logPayload = {
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      };
      if (req.path === '/health' && res.statusCode < 400) {
        req.log.debug(logPayload, 'healthcheck');
      } else {
        req.log.info(logPayload, 'request completed');
      }
    });

    requestContext.run({ correlationId, log: req.log }, () => next());
  });

  // Parse JSON body
  app.use(express.json({ limit: '1mb' }));

  // 2. Đọc thông tin người dùng do API Gateway xác thực và gắn qua header X-User-*
  app.use((req, _res, next) => {
    const userId = req.header('x-user-id');
    const role = req.header('x-user-role');
    const subjectId = req.header('x-subject-id');

    if (userId) {
      req.user = {
        id: userId,
        role: role || null,
        subjectId: subjectId || null,
      };
    } else {
      req.user = null;
    }
    next();
  });

  // 3. GET /health và tài liệu OpenAPI (/openapi.json, /docs)
  app.get(
    '/health',
    h(async (_req, res) => {
      const dbOk = db ? await db.ping() : true;
      const extraOk = checkHealth ? await checkHealth() : true;
      const healthy = Boolean(dbOk && extraOk);
      const body = { status: healthy ? 'UP' : 'DOWN' };
      if (db) {
        body.db = dbOk ? 'UP' : 'DOWN';
      }
      res.status(healthy ? 200 : 503).json(body);
    })
  );

  if (openapiPath && fs.existsSync(openapiPath)) {
    const rawYaml = fs.readFileSync(openapiPath, 'utf8').trim();
    if (rawYaml.length > 0) {
      const spec = YAML.parse(rawYaml);
      app.get('/openapi.json', (_req, res) => {
        res.json(spec);
      });
      app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));
    }
  }

  // 4. POST /__fault (chỉ bật khi FAULT_INJECTION=true phục vụ đo thử nghiệm lỗi TN1–TN4)
  if (process.env.FAULT_INJECTION === 'true') {
    let activeFault = null;

    app.post('/__fault', (req, res) => {
      const { clear, exit, delayMs = 0, status = null, code = 'FAULT_INJECTED', message = 'Lỗi giả lập', match = '.*' } =
        req.body || {};

      if (clear) {
        activeFault = null;
        req.log.warn('Fault injection cleared');
        return res.json({ active: false });
      }

      if (exit) {
        req.log.warn('Fault injection requested process exit');
        res.json({ exiting: true });
        setImmediate(() => process.exit(1));
        return undefined;
      }

      activeFault = {
        delayMs: Number(delayMs) || 0,
        status: status ? Number(status) : null,
        code,
        message,
        regex: new RegExp(match),
      };
      req.log.warn({ fault: { delayMs: activeFault.delayMs, status: activeFault.status, match } }, 'Fault injection configured');
      return res.json({ active: true, delayMs: activeFault.delayMs, status: activeFault.status, match });
    });

    app.use((req, res, next) => {
      if (!activeFault || req.path === '/__fault' || req.path === '/health') {
        return next();
      }
      if (!activeFault.regex.test(req.path)) {
        return next();
      }

      const proceed = () => {
        if (activeFault && activeFault.status) {
          if (activeFault.status === 503) {
            res.setHeader('Retry-After', '10');
          }
          return res.status(activeFault.status).json({
            error: {
              code: activeFault.code,
              message: activeFault.message,
              correlationId: req.correlationId,
            },
          });
        }
        return next();
      };

      if (activeFault.delayMs > 0) {
        return setTimeout(proceed, activeFault.delayMs);
      }
      return proceed();
    });
  }

  // Router chứa toàn bộ route nghiệp vụ của service để đảm bảo chạy TRƯỚC 404 & Error Handler
  const apiRouter = express.Router();
  app.use(apiRouter);
  app.apiRouter = apiRouter;

  // 404 mặc định khi không khớp route nào
  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `Không tìm thấy đường dẫn ${req.method} ${req.originalUrl}`,
        correlationId: req.correlationId,
      },
    });
  });

  // 5. Bộ xử lý lỗi tập trung cuối cùng
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const correlationId = req.correlationId;

    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Nội dung JSON không hợp lệ',
          correlationId,
        },
      });
    }

    if (err && err.code === 11000) {
      const dup = inferDuplicateError(err);
      return res.status(409).json({
        error: {
          code: dup.code,
          message: dup.message,
          correlationId,
        },
      });
    }

    if (err instanceof AppError || (err && typeof err.status === 'number' && typeof err.code === 'string')) {
      if (err.status === 503) {
        res.setHeader('Retry-After', '10');
      }
      const errorBody = {
        code: err.code,
        message: err.message,
      };
      if (err.details !== undefined) {
        errorBody.details = err.details;
      }
      errorBody.correlationId = correlationId;
      return res.status(err.status).json({ error: errorBody });
    }

    (req.log || serviceLogger).error({ err }, 'Unhandled application error');
    return res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Lỗi nội bộ hệ thống',
        correlationId,
      },
    });
  });

  // Ủy quyền các method khai báo route vào apiRouter để các service gọi app.get/post/... tự nhiên
  for (const method of ['get', 'post', 'put', 'patch', 'delete', 'all']) {
    app[method] = (...args) => {
      // Express nội bộ gọi app.get('env') với 1 tham số để đọc setting -> giữ nguyên hành vi đọc setting
      if (method === 'get' && args.length === 1 && typeof args[0] === 'string') {
        return express.application.get.call(app, args[0]);
      }
      apiRouter[method](...args);
      return app;
    };
  }

  return app;
}

module.exports = {
  createApp,
  AppError,
  DependencyError,
  E,
  h,
  requireAuth,
  requireRole,
};
