'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { createDb, newId, isValidId, idFilter } = require('../../shared/db');
const { createApp, E, h, requireAuth, requireRole } = require('../../shared/app');
const { cleanView } = require('../../shared/errors');

const STAFF_ROLES = ['DOCTOR', 'RECEPTIONIST', 'ADMIN'];
const ACCOUNT_STATUS_TOGGLE = ['ACTIVE', 'LOCKED'];
const BCRYPT_COST = 10;

function parseTtlSeconds(ttl = '15m') {
  if (typeof ttl === 'number' && Number.isFinite(ttl)) return ttl;
  const str = String(ttl).trim();
  const match = str.match(/^(\d+)\s*([smhd])?$/i);
  if (!match) return 900;
  const val = Number(match[1]);
  const unit = (match[2] || 's').toLowerCase();
  if (unit === 'm') return val * 60;
  if (unit === 'h') return val * 3600;
  if (unit === 'd') return val * 86400;
  return val;
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}

function loadOrGenerateKeys(logger) {
  const privPath = process.env.JWT_PRIVATE_KEY_PATH;
  const pubPath = process.env.JWT_PUBLIC_KEY_PATH;

  let privateKey;
  let publicKey;

  if (privPath && pubPath && fs.existsSync(privPath) && fs.existsSync(pubPath)) {
    privateKey = crypto.createPrivateKey(fs.readFileSync(privPath, 'utf8'));
    publicKey = crypto.createPublicKey(fs.readFileSync(pubPath, 'utf8'));
    logger.info('Loaded RS256 keypair from configured PEM paths');
  } else {
    const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    privateKey = pair.privateKey;
    publicKey = pair.publicKey;
    logger.info('Generated ephemeral RS256 keypair for development');
  }

  const jwk = publicKey.export({ format: 'jwk' });
  const kid = sha256Hex(jwk.n).slice(0, 16);

  return {
    privateKey,
    publicKey,
    kid,
    jwks: {
      keys: [
        {
          kty: 'RSA',
          use: 'sig',
          alg: 'RS256',
          kid,
          n: jwk.n,
          e: jwk.e,
        },
      ],
    },
  };
}

function validateEmail(rawEmail) {
  if (rawEmail === undefined || rawEmail === null || String(rawEmail).trim() === '') {
    throw E.validation('email', 'Email là bắt buộc');
  }
  const email = String(rawEmail).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw E.badRequest('INVALID_EMAIL', 'Định dạng email không hợp lệ');
  }
  return email;
}

function validateStrongPassword(rawPassword, field = 'password') {
  if (rawPassword === undefined || rawPassword === null || String(rawPassword) === '') {
    throw E.validation(field, `${field} là bắt buộc`);
  }
  const pw = String(rawPassword);
  if (pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    throw E.unprocessable(
      'WEAK_PASSWORD',
      'Mật khẩu phải dài tối thiểu 8 ký tự, chứa ít nhất một chữ cái và một chữ số'
    );
  }
  return pw;
}

function toAccountView(doc) {
  return cleanView({
    id: String(doc._id),
    email: doc.email,
    role: doc.role,
    status: doc.status,
    subjectId: doc.subjectId,
    createdAt: doc.createdAt,
  });
}

function createIdentityApp({ db }) {
  const openapiPath = path.join(__dirname, 'openapi.yaml');
  const app = createApp('identity-service', { db, openapiPath });
  const keys = loadOrGenerateKeys(app.logger);

  const accessTokenTtlSec = parseTtlSeconds(process.env.ACCESS_TOKEN_TTL || '15m');
  const refreshTtlDays = Number(process.env.REFRESH_TOKEN_TTL_DAYS) || 7;
  const refreshTtlMs = refreshTtlDays * 24 * 60 * 60 * 1000;

  const accountsCol = () => db.collection('accounts');
  const refreshTokensCol = () => db.collection('refresh_tokens');

  async function issueTokenPair(account) {
    const accountId = String(account._id);
    const payload = {
      sub: accountId,
      role: account.role,
    };
    if (account.subjectId) {
      payload.subjectId = String(account.subjectId);
    }

    const accessToken = jwt.sign(payload, keys.privateKey, {
      algorithm: 'RS256',
      issuer: 'clinic-identity',
      keyid: keys.kid,
      expiresIn: accessTokenTtlSec,
    });

    const refreshToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(refreshToken);
    const now = new Date();

    await refreshTokensCol().insertOne({
      _id: newId(),
      tokenHash,
      accountId,
      expiresAt: new Date(now.getTime() + refreshTtlMs),
      revoked: false,
      createdAt: now.toISOString(),
    });

    return {
      tokenType: 'Bearer',
      accessToken,
      expiresIn: accessTokenTtlSec,
      refreshToken,
      account: toAccountView(account),
    };
  }

  // 1. JWKS nội bộ cho API Gateway nạp khóa công khai
  app.get('/.well-known/jwks.json', (_req, res) => {
    res.json(keys.jwks);
  });

  // 2. Đăng nhập
  app.post(
    '/auth/login',
    h(async (req, res) => {
      const { email: rawEmail, password } = req.body || {};
      const email = validateEmail(rawEmail);
      if (password === undefined || password === null || String(password) === '') {
        throw E.validation('password', 'Mật khẩu là bắt buộc');
      }

      const account = await accountsCol().findOne({ email });
      if (!account) {
        throw E.unauthorized('INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng');
      }

      const passwordMatches = await bcrypt.compare(String(password), account.passwordHash);
      if (!passwordMatches) {
        throw E.unauthorized('INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng');
      }

      if (account.status === 'PENDING_PROFILE') {
        throw E.forbidden('ACCOUNT_NOT_READY', 'Hồ sơ tài khoản đang được khởi tạo, vui lòng thử lại sau');
      }
      if (account.status === 'LOCKED') {
        throw E.forbidden('ACCOUNT_LOCKED', 'Tài khoản đã bị khóa');
      }

      const tokenPair = await issueTokenPair(account);
      res.json(tokenPair);
    })
  );

  // 3. Làm mới token (xoay vòng refresh token nguyên tử)
  app.post(
    '/auth/refresh',
    h(async (req, res) => {
      const { refreshToken } = req.body || {};
      if (!refreshToken || typeof refreshToken !== 'string') {
        throw E.validation('refreshToken', 'refreshToken là bắt buộc');
      }

      const tokenHash = sha256Hex(refreshToken);
      const now = new Date();

      const consumed = await refreshTokensCol().findOneAndUpdate(
        {
          tokenHash,
          revoked: false,
          expiresAt: { $gt: now },
        },
        {
          $set: {
            revoked: true,
            revokedAt: now.toISOString(),
          },
        },
        { returnDocument: 'before' }
      );

      if (!consumed) {
        throw E.unauthorized('INVALID_REFRESH_TOKEN', 'Refresh token không hợp lệ, đã hết hạn hoặc đã được sử dụng');
      }

      const account = await accountsCol().findOne(idFilter(consumed.accountId));
      if (!account) {
        throw E.unauthorized('INVALID_REFRESH_TOKEN', 'Tài khoản không còn tồn tại');
      }
      if (account.status === 'LOCKED') {
        throw E.forbidden('ACCOUNT_LOCKED', 'Tài khoản đã bị khóa');
      }
      if (account.status !== 'ACTIVE') {
        throw E.forbidden('ACCOUNT_NOT_READY', 'Tài khoản chưa sẵn sàng hoạt động');
      }

      const tokenPair = await issueTokenPair(account);
      res.json(tokenPair);
    })
  );

  // 4. Đăng xuất (thu hồi refresh token)
  app.post(
    '/auth/logout',
    requireAuth,
    h(async (req, res) => {
      const { refreshToken } = req.body || {};
      const nowIso = new Date().toISOString();

      if (refreshToken && typeof refreshToken === 'string') {
        await refreshTokensCol().updateOne(
          { tokenHash: sha256Hex(refreshToken), accountId: req.user.id },
          { $set: { revoked: true, revokedAt: nowIso } }
        );
      } else {
        await refreshTokensCol().updateMany(
          { accountId: req.user.id, revoked: false },
          { $set: { revoked: true, revokedAt: nowIso } }
        );
      }

      res.status(204).end();
    })
  );

  // 5. Đổi mật khẩu (thu hồi toàn bộ refresh token hiện có)
  app.patch(
    '/auth/password',
    requireAuth,
    h(async (req, res) => {
      const { currentPassword, newPassword } = req.body || {};
      if (!currentPassword || typeof currentPassword !== 'string') {
        throw E.validation('currentPassword', 'currentPassword là bắt buộc');
      }
      const validNewPassword = validateStrongPassword(newPassword, 'newPassword');

      const account = await accountsCol().findOne(idFilter(req.user.id));
      if (!account) {
        throw E.notFound('ACCOUNT_NOT_FOUND', 'Không tìm thấy tài khoản');
      }

      const ok = await bcrypt.compare(currentPassword, account.passwordHash);
      if (!ok) {
        throw E.unauthorized('INVALID_CREDENTIALS', 'Mật khẩu hiện tại không đúng');
      }

      const nextHash = await bcrypt.hash(validNewPassword, BCRYPT_COST);
      const nowIso = new Date().toISOString();

      await accountsCol().updateOne(idFilter(account._id), {
        $set: { passwordHash: nextHash, updatedAt: nowIso },
      });

      await refreshTokensCol().updateMany(
        { accountId: String(account._id), revoked: false },
        { $set: { revoked: true, revokedAt: nowIso } }
      );

      res.status(204).end();
    })
  );

  // 6. ADMIN cấp tài khoản nhân viên (DOCTOR, RECEPTIONIST, ADMIN)
  app.post(
    '/accounts',
    requireRole('ADMIN'),
    h(async (req, res) => {
      const { email: rawEmail, password: rawPassword, role, fullName, phone, doctorId } = req.body || {};
      const email = validateEmail(rawEmail);
      const password = validateStrongPassword(rawPassword, 'password');

      if (role === undefined || role === null || String(role).trim() === '') {
        throw E.validation('role', 'Vai trò là bắt buộc');
      }
      if (!STAFF_ROLES.includes(role)) {
        throw E.unprocessable('INVALID_ROLE', 'Chỉ được cấp tài khoản cho DOCTOR, RECEPTIONIST hoặc ADMIN');
      }

      if (fullName !== undefined) {
        const trimmedName = String(fullName).trim();
        if (trimmedName.length < 1 || trimmedName.length > 100) {
          throw E.badRequest('INVALID_NAME', 'Họ tên phải từ 1 đến 100 ký tự');
        }
      }

      if (phone !== undefined) {
        if (typeof phone !== 'string' || !/^0\d{9}$/.test(phone)) {
          throw E.badRequest('INVALID_PHONE', 'Số điện thoại phải gồm đúng 10 chữ số và bắt đầu bằng 0');
        }
      }

      let subjectId;
      if (role === 'DOCTOR') {
        if (!doctorId || typeof doctorId !== 'string' || !doctorId.trim()) {
          throw E.unprocessable('DOCTOR_ID_REQUIRED', 'Tài khoản DOCTOR bắt buộc phải gắn doctorId');
        }
        subjectId = doctorId.trim();
      }

      const nowIso = new Date().toISOString();
      const doc = {
        _id: newId(),
        email,
        passwordHash: await bcrypt.hash(password, BCRYPT_COST),
        role,
        status: 'ACTIVE',
        ...(subjectId ? { subjectId } : {}),
        ...(fullName ? { fullName: String(fullName).trim() } : {}),
        ...(phone ? { phone } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      try {
        await accountsCol().insertOne(doc);
      } catch (err) {
        if (err && err.code === 11000) {
          throw E.conflict('EMAIL_EXISTS', 'Email đã được sử dụng');
        }
        throw err;
      }

      res.setHeader('Location', `/accounts/${doc._id}`);
      res.status(201).json(toAccountView(doc));
    })
  );

  // 7. ADMIN khóa / mở tài khoản
  app.patch(
    '/accounts/:id/status',
    requireRole('ADMIN'),
    h(async (req, res) => {
      const { id } = req.params;
      const { status } = req.body || {};

      if (status === undefined || status === null || String(status).trim() === '') {
        throw E.validation('status', 'status là bắt buộc');
      }
      if (!ACCOUNT_STATUS_TOGGLE.includes(status)) {
        throw E.unprocessable('INVALID_STATUS', 'Trạng thái tài khoản chỉ chấp nhận ACTIVE hoặc LOCKED');
      }
      if (!isValidId(id)) {
        throw E.notFound('ACCOUNT_NOT_FOUND', 'Không tìm thấy tài khoản');
      }

      const nowIso = new Date().toISOString();
      const updated = await accountsCol().findOneAndUpdate(
        idFilter(id),
        { $set: { status, updatedAt: nowIso } },
        { returnDocument: 'after' }
      );

      if (!updated) {
        throw E.notFound('ACCOUNT_NOT_FOUND', 'Không tìm thấy tài khoản');
      }

      if (status === 'LOCKED') {
        await refreshTokensCol().updateMany(
          { accountId: String(updated._id), revoked: false },
          { $set: { revoked: true, revokedAt: nowIso } }
        );
      }

      res.json(toAccountView(updated));
    })
  );

  return app;
}

async function ensureIndexesAndBootstrapAdmin(db, logger) {
  const accounts = db.collection('accounts');
  const refreshTokens = db.collection('refresh_tokens');

  await accounts.createIndex({ email: 1 }, { unique: true });
  await refreshTokens.createIndex({ tokenHash: 1 }, { unique: true });
  await refreshTokens.createIndex({ accountId: 1 });

  const existingAdmin = await accounts.findOne({ role: 'ADMIN' });
  if (!existingAdmin) {
    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@healthhub.vn').trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD || 'Admin1234';
    const nowIso = new Date().toISOString();

    try {
      await accounts.insertOne({
        _id: newId(),
        email: adminEmail,
        passwordHash: await bcrypt.hash(adminPassword, BCRYPT_COST),
        role: 'ADMIN',
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      logger.info({ adminEmail }, 'Bootstrapped default ADMIN account');
    } catch (err) {
      if (!err || err.code !== 11000) throw err;
    }
  }
}

async function start() {
  const port = Number(process.env.PORT) || 3001;
  const mongoUrl = process.env.MONGO_URL || process.env.MONGO_URL_IDENTITY || 'mongodb://localhost:27017/identity';
  const db = createDb(mongoUrl);

  await db.connect();
  const app = createIdentityApp({ db });
  await ensureIndexesAndBootstrapAdmin(db, app.logger);

  const server = app.listen(port, () => {
    app.logger.info({ port }, 'identity-service listening');
  });

  const shutdown = async () => {
    server.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return { app, server, db };
}

if (require.main === module) {
  start().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  createIdentityApp,
  ensureIndexesAndBootstrapAdmin,
  start,
};
