'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const { createProxyMiddleware } = require('http-proxy-middleware');

const { getServiceUrls, matchRoute } = require('./routes.config');

const JWT_ISSUER = 'clinic-identity';

function writeLog(level, fields, msg) {
  const entry = {
    level,
    time: new Date().toISOString(),
    service: 'api-gateway',
    ...fields,
    msg,
  };
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function sendError(res, status, code, message, correlationId, details) {
  if (res.headersSent) return;
  if (status === 503) {
    res.setHeader('Retry-After', '10');
  }
  const error = { code, message };
  if (details !== undefined) {
    error.details = details;
  }
  if (correlationId) {
    error.correlationId = correlationId;
  }
  res.status(status).json({ error });
}

function createJwksManager(identityBaseUrl) {
  const keysByKid = new Map();
  let defaultKey = null;
  let loaded = false;
  let pollTimer = null;

  async function fetchJwksOnce() {
    const res = await fetch(`${identityBaseUrl}/.well-known/jwks.json`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) {
      throw new Error(`JWKS HTTP ${res.status}`);
    }
    const body = await res.json();
    if (!body || !Array.isArray(body.keys) || body.keys.length === 0) {
      throw new Error('JWKS payload empty');
    }

    keysByKid.clear();
    defaultKey = null;

    for (const jwk of body.keys) {
      if (jwk.kty !== 'RSA') continue;
      const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      if (jwk.kid) {
        keysByKid.set(jwk.kid, pubKey);
      }
      if (!defaultKey) {
        defaultKey = pubKey;
      }
    }

    if (!defaultKey) {
      throw new Error('No usable RSA key found in JWKS');
    }
    loaded = true;
    return true;
  }

  function startBackgroundLoader() {
    const attempt = async () => {
      try {
        await fetchJwksOnce();
        writeLog('info', { identityBaseUrl, kids: Array.from(keysByKid.keys()) }, 'Loaded JWKS public key from Identity');
      } catch (err) {
        writeLog('warn', { identityBaseUrl, reason: err.message }, 'Waiting for Identity JWKS, retrying in 1s');
        pollTimer = setTimeout(attempt, 1000);
        if (pollTimer.unref) pollTimer.unref();
      }
    };
    attempt();
  }

  function stop() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  async function getKeyForToken(decodedHeader) {
    const kid = decodedHeader && decodedHeader.kid;
    if (kid && keysByKid.has(kid)) {
      return keysByKid.get(kid);
    }
    // Nếu chưa có hoặc Identity vừa khởi động lại sinh kid mới -> nạp lại 1 lần
    try {
      await fetchJwksOnce();
    } catch {
      // Giữ nguyên khóa cũ nếu có
    }
    if (kid && keysByKid.has(kid)) {
      return keysByKid.get(kid);
    }
    return defaultKey;
  }

  return {
    fetchJwksOnce,
    startBackgroundLoader,
    stop,
    getKeyForToken,
    isLoaded: () => loaded,
  };
}

function createGatewayApp(options = {}) {
  const serviceUrls = options.serviceUrls || getServiceUrls();
  const gatewayTimeoutMs = Number(options.gatewayTimeoutMs || process.env.GATEWAY_TIMEOUT_MS) || 10000;
  const globalLimitPerMin = Number(options.rateLimitPerMin || process.env.RATE_LIMIT_PER_MIN) || 100;
  const loginLimitPerMin = Number(options.loginRateLimit || process.env.LOGIN_RATE_LIMIT) || 10;

  const jwks = options.jwksManager || createJwksManager(serviceUrls.identity);
  const app = express();

  app.disable('x-powered-by');

  // 1. Bảo mật HTTP headers + CORS cho giao diện web
  app.use(helmet());
  const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
          return cb(null, true);
        }
        return cb(null, false);
      },
      credentials: true,
    })
  );

  // 2. Correlation-ID + Xóa triệt để header X-User-* từ client (chống giả mạo) + Log mỗi yêu cầu
  app.use((req, res, next) => {
    const incomingId = req.header('x-correlation-id');
    const correlationId = incomingId && incomingId.trim() ? incomingId.trim() : crypto.randomUUID();
    const startNs = process.hrtime.bigint();

    req.correlationId = correlationId;
    req.startedAtMs = Date.now();
    res.setHeader('X-Correlation-Id', correlationId);

    // Chống giả mạo header người dùng ngay từ biên mạng
    delete req.headers['x-user-id'];
    delete req.headers['x-user-role'];
    delete req.headers['x-subject-id'];

    res.on('finish', () => {
      const durationMs = Math.round((Number(process.hrtime.bigint() - startNs) / 1e6) * 100) / 100;
      const fields = {
        correlationId,
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs,
      };
      if (req.path === '/health' && res.statusCode < 400) {
        if (process.env.LOG_LEVEL === 'debug') writeLog('debug', fields, 'gateway healthcheck');
      } else {
        writeLog('info', fields, 'gateway request completed');
      }
    });

    next();
  });

  // 3. Chặn hoàn toàn mọi truy cập vào đường dẫn /internal/* và /__fault từ bên ngoài
  app.use((req, res, next) => {
    const p = req.path;
    if (
      p === '/internal' ||
      p.startsWith('/internal/') ||
      p === '/api/internal' ||
      p.startsWith('/api/internal/') ||
      p === '/__fault' ||
      p.startsWith('/__fault/') ||
      p === '/api/__fault' ||
      p.startsWith('/api/__fault/')
    ) {
      return sendError(res, 404, 'NOT_FOUND', 'Không tìm thấy đường dẫn', req.correlationId);
    }
    return next();
  });

  // 4. GET /health tổng hợp trạng thái 5 service và chỉ trả UP khi đã nạp được JWKS từ Identity
  app.get('/health', async (_req, res) => {
    const entries = await Promise.all(
      Object.entries(serviceUrls).map(async ([name, baseUrl]) => {
        try {
          const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1500) });
          return [name, r.ok ? 'UP' : 'DOWN'];
        } catch {
          return [name, 'DOWN'];
        }
      })
    );

    const services = Object.fromEntries(entries);
    const jwksOk = jwks.isLoaded();
    const allServicesUp = Object.values(services).every((s) => s === 'UP');

    if (!jwksOk) {
      return res.status(503).json({
        status: 'DOWN',
        jwks: 'DOWN',
        services,
      });
    }

    return res.status(200).json({
      status: allServicesUp ? 'UP' : 'DEGRADED',
      jwks: 'UP',
      services,
    });
  });

  // 5. Rate Limit: toàn cục 100 req/phút/IP và đăng nhập 10 lần/phút/IP
  const globalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: globalLimitPerMin,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      sendError(res, 429, 'RATE_LIMITED', 'Quá giới hạn yêu cầu, vui lòng thử lại sau ít phút', req.correlationId),
  });

  const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: loginLimitPerMin,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      sendError(res, 429, 'RATE_LIMITED', 'Quá giới hạn số lần đăng nhập, vui lòng thử lại sau 1 phút', req.correlationId),
  });

  app.use(globalLimiter);
  app.post('/api/auth/login', loginLimiter);

  // 6. Khởi tạo bộ proxy cho từng service đích với kết nối giữ sống (keep-alive)
  const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 256, keepAliveMsecs: 30000 });
  const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 256, keepAliveMsecs: 30000 });

  const proxies = {};
  for (const [serviceKey, targetUrl] of Object.entries(serviceUrls)) {
    const agent = String(targetUrl).startsWith('https:') ? httpsAgent : httpAgent;
    proxies[serviceKey] = createProxyMiddleware({
      target: targetUrl,
      agent,
      changeOrigin: true,
      proxyTimeout: gatewayTimeoutMs,
      pathRewrite: (pathStr) => pathStr.replace(/^\/api(?=\/|$)/, '') || '/',
      on: {
        proxyReq: (proxyReq, req) => {
          proxyReq.removeHeader('x-user-id');
          proxyReq.removeHeader('x-user-role');
          proxyReq.removeHeader('x-subject-id');
          proxyReq.setHeader('x-correlation-id', req.correlationId);

          if (req.gatewayUser) {
            proxyReq.setHeader('x-user-id', req.gatewayUser.id);
            proxyReq.setHeader('x-user-role', req.gatewayUser.role);
            if (req.gatewayUser.subjectId) {
              proxyReq.setHeader('x-subject-id', req.gatewayUser.subjectId);
            }
          }
        },
        error: (err, req, res) => {
          const elapsed = Date.now() - (req.startedAtMs || Date.now());
          const isTimeout =
            err.code === 'ETIMEDOUT' ||
            err.code === 'ESOCKETTIMEDOUT' ||
            (err.code === 'ECONNRESET' && elapsed >= gatewayTimeoutMs * 0.85);

          writeLog(
            'error',
            {
              correlationId: req.correlationId,
              upstream: serviceKey,
              errCode: err.code,
              elapsedMs: elapsed,
            },
            'Upstream proxy error'
          );

          if (isTimeout) {
            return sendError(
              res,
              504,
              'GATEWAY_TIMEOUT',
              'Dịch vụ phụ thuộc không phản hồi trong thời gian quy định',
              req.correlationId,
              { upstream: `${serviceKey}-service` }
            );
          }

          return sendError(
            res,
            503,
            'SERVICE_UNAVAILABLE',
            'Dịch vụ phụ thuộc hiện không sẵn sàng',
            req.correlationId,
            { upstream: `${serviceKey}-service` }
          );
        },
      },
    });
  }

  // 7. Định tuyến, kiểm tra JWT RS256 + kiểm vai trò theo bảng route rồi chuyển tiếp
  app.use(async (req, res, next) => {
    const matched = matchRoute(req.method, req.path);
    if (!matched) {
      return sendError(res, 404, 'NOT_FOUND', `Không tìm thấy đường dẫn ${req.method} ${req.path}`, req.correlationId);
    }

    if (!matched.isPublic) {
      const authHeader = req.header('authorization') || '';
      const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      if (!tokenMatch) {
        return sendError(res, 401, 'UNAUTHORIZED', 'Thiếu hoặc sai định dạng Authorization Bearer token', req.correlationId);
      }

      const rawToken = tokenMatch[1].trim();
      const decodedComplete = jwt.decode(rawToken, { complete: true });
      if (!decodedComplete || !decodedComplete.header) {
        return sendError(res, 401, 'INVALID_TOKEN', 'Access token không hợp lệ', req.correlationId);
      }

      const publicKey = await jwks.getKeyForToken(decodedComplete.header);
      if (!publicKey) {
        return sendError(
          res,
          503,
          'SERVICE_UNAVAILABLE',
          'Gateway chưa nạp được khóa công khai xác thực từ Identity Service',
          req.correlationId
        );
      }

      let payload;
      try {
        payload = jwt.verify(rawToken, publicKey, {
          algorithms: ['RS256'],
          issuer: JWT_ISSUER,
        });
      } catch (err) {
        const isExpired = err && err.name === 'TokenExpiredError';
        return sendError(
          res,
          401,
          isExpired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
          isExpired ? 'Access token đã hết hạn' : 'Access token không hợp lệ',
          req.correlationId
        );
      }

      if (!payload || !payload.sub || !payload.role) {
        return sendError(res, 401, 'INVALID_TOKEN', 'Access token thiếu thông tin định danh', req.correlationId);
      }

      if (!matched.allowedRoles.includes(payload.role)) {
        return sendError(
          res,
          403,
          'FORBIDDEN',
          'Vai trò của bạn không được phép truy cập đường dẫn này',
          req.correlationId
        );
      }

      req.gatewayUser = {
        id: String(payload.sub),
        role: String(payload.role),
        subjectId: payload.subjectId ? String(payload.subjectId) : null,
      };
    }

    const proxy = proxies[matched.service];
    return proxy(req, res, next);
  });

  app.jwks = jwks;
  app.closeAgents = () => {
    httpAgent.destroy();
    httpsAgent.destroy();
  };
  return app;
}

function start() {
  const port = Number(process.env.PORT || process.env.GATEWAY_PORT) || 8000;
  const serviceUrls = getServiceUrls();
  const jwksManager = createJwksManager(serviceUrls.identity);
  jwksManager.startBackgroundLoader();

  const app = createGatewayApp({ serviceUrls, jwksManager });
  const server = app.listen(port, () => {
    writeLog('info', { port, serviceUrls }, 'api-gateway listening');
  });

  const shutdown = () => {
    jwksManager.stop();
    app.closeAgents();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return { app, server, jwksManager };
}

if (require.main === module) {
  start();
}

module.exports = {
  createGatewayApp,
  createJwksManager,
  start,
};
