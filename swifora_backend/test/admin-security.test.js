const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const MongoStore = require('connect-mongo').default;
const requireAdminSession = require('../src/middleware/requireAdminSession');
const { createAdminSessionOptions } = require('../src/middleware/adminSession');
const { loadSecurityConfig, validateSecret } = require('../src/config');
const { isValidAdminPassword } = require('../src/security/passwordPolicy');
const authenticateSocket = require('../src/socket/authenticateSocket');

const secret = 'JwT7mQ2vL9xR4pN6sK8dF3hZ5cB1yG0u';
const sessionSecret = 'sE4nV8qA1rC6xM0pD7kL3wH9bF5zT2yN';

function assertThrows(fn, message) {
  assert.throws(fn, new RegExp(message));
}

async function runAdminMiddleware(
  session,
  originalUrl = '/admin',
  middleware = requireAdminSession,
) {
  let nextCalled = false;
  let statusCode;
  let redirectPath;
  const req = { session, originalUrl };
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json() { return this; },
    redirect(path) { redirectPath = path; return this; },
    set() { return this; },
    clearCookie() { return this; },
  };
  await middleware(req, res, () => { nextCalled = true; });
  return { nextCalled, statusCode, redirectPath };
}

function activeAdmin(overrides = {}) {
  return {
    _id: '507f1f77bcf86cd799439011',
    email: 'admin@example.com',
    fullName: 'Admin',
    role: 'admin',
    status: 'active',
    deleted: false,
    sessionVersion: 0,
    ...overrides,
  };
}

test('missing JWT secret is rejected', () => {
  assertThrows(() => loadSecurityConfig({ SESSION_SECRET: secret }), 'JWT_SECRET is required');
});

test('missing session secret is rejected', () => {
  assertThrows(() => loadSecurityConfig({ JWT_SECRET: secret }), 'SESSION_SECRET is required');
});

test('weak security secrets are rejected', () => {
  assertThrows(() => validateSecret('JWT_SECRET', 'short'), 'at least 32 characters');
});

test('valid security secrets are accepted without changing them', () => {
  const config = loadSecurityConfig({ JWT_SECRET: secret, SESSION_SECRET: sessionSecret });
  assert.equal(config.jwtSecret, secret);
  assert.equal(config.sessionSecret, sessionSecret);
});

test('known and documented placeholder secrets are rejected', () => {
  for (const value of [
    'stars_delivery_secret_key_2026',
    'tahakum-secret-key-2025',
    'replace-with-a-random-secret-at-least-32-characters',
    'replace-with-a-different-random-secret-at-least-32-chars',
  ]) {
    assert.throws(() => validateSecret('JWT_SECRET', value));
  }
});

test('JWT and session secrets must be different after trimming', () => {
  assertThrows(() => loadSecurityConfig({ JWT_SECRET: secret, SESSION_SECRET: ` ${secret} ` }), 'must be different');
});

test('committed example leaves sensitive values blank', () => {
  const example = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
  for (const name of ['JWT_SECRET', 'SESSION_SECRET', 'ADMIN_PASSWORD']) {
    const match = example.match(new RegExp(`^${name}=(.*)$`, 'm'));
    assert.ok(match, `${name} assignment is present`);
    assert.equal(match[1], '', `${name} must be blank in the example`);
  }
});

test('unauthenticated admin session is rejected for pages and APIs', async () => {
  assert.equal((await runAdminMiddleware(undefined)).redirectPath, '/admin/login');
  assert.equal((await runAdminMiddleware(undefined, '/api/chat/admin/conversations')).statusCode, 401);
});

test('authenticated admin session is accepted after database revalidation', async () => {
  const middleware = requireAdminSession.createRequireAdminSession({
    loadAdmin: async () => activeAdmin(),
  });
  const result = await runAdminMiddleware(
    { admin: { id: '507f1f77bcf86cd799439011', role: 'admin', sessionVersion: 0 } },
    '/admin',
    middleware,
  );
  assert.equal(result.nextCalled, true);
});

test('an admin session ends 12 hours after sign-in, however often it is used', async () => {
  const middleware = requireAdminSession.createRequireAdminSession({
    loadAdmin: async () => activeAdmin(),
  });
  const limit = requireAdminSession.ADMIN_SESSION_MAX_AGE_MS;
  assert.equal(limit, 12 * 60 * 60 * 1000);
  const session = (loginAt) => ({
    admin: { id: '507f1f77bcf86cd799439011', role: 'admin', sessionVersion: 0, loginAt },
  });

  const fresh = await runAdminMiddleware(session(Date.now() - 60 * 1000), '/admin', middleware);
  assert.equal(fresh.nextCalled, true);

  const almost = await runAdminMiddleware(session(Date.now() - limit + 60 * 1000), '/admin', middleware);
  assert.equal(almost.nextCalled, true);

  const expired = await runAdminMiddleware(session(Date.now() - limit - 1000), '/admin', middleware);
  assert.equal(expired.nextCalled, false);
  assert.equal(expired.redirectPath, '/admin/login');

  const expiredApi = await runAdminMiddleware(session(Date.now() - limit - 1000), '/admin/api/stats', middleware);
  assert.equal(expiredApi.statusCode, 401);

  // A session from before this rule starts its clock now instead of ending.
  const legacy = session(undefined);
  const before = Date.now();
  const kept = await runAdminMiddleware(legacy, '/admin', middleware);
  assert.equal(kept.nextCalled, true);
  assert.ok(legacy.admin.loginAt >= before);
});

test('a device saved at sign-in stays open 7 days from sign-in, idle or not; then it ends', async () => {
  // The owner, 2026-12-16: «احفظ هذا الجهاز» — no sign-out every half hour;
  // 2026-12-18: 7 days instead of 24 hours.
  const middleware = requireAdminSession.createRequireAdminSession({
    loadAdmin: async () => activeAdmin(),
  });
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  assert.equal(requireAdminSession.REMEMBERED_SESSION_MAX_AGE_MS, 7 * DAY);
  const session = (extra) => ({
    admin: { id: '507f1f77bcf86cd799439011', role: 'admin', sessionVersion: 0, ...extra },
  });

  // Saved: 6 days after sign-in, unused for 2 of them, still open.
  const kept = await runAdminMiddleware(
    session({ remembered: true, loginAt: Date.now() - 6 * DAY, lastActiveAt: Date.now() - 2 * DAY }),
    '/admin',
    middleware,
  );
  assert.equal(kept.nextCalled, true);

  // Saved: past 7 days, signed out (not as idle).
  const ended = await runAdminMiddleware(
    session({ remembered: true, loginAt: Date.now() - 7 * DAY - 1000, lastActiveAt: Date.now() }),
    '/admin',
    middleware,
  );
  assert.equal(ended.nextCalled, false);
  assert.equal(ended.redirectPath, '/admin/login');

  // Not saved: 31 minutes unused still signs out, as before.
  const idle = await runAdminMiddleware(
    session({ loginAt: Date.now() - HOUR, lastActiveAt: Date.now() - 31 * 60 * 1000 }),
    '/admin',
    middleware,
  );
  assert.equal(idle.nextCalled, false);
  assert.equal(idle.redirectPath, '/admin/login?reason=idle');

  assert.deepEqual(requireAdminSession.adminSessionLimits({ remembered: true }), { maxAgeMs: 7 * DAY, idleMs: null });
  assert.deepEqual(requireAdminSession.adminSessionLimits({}), { maxAgeMs: 12 * HOUR, idleMs: 30 * 60 * 1000 });
  // Only a real true counts, not a string slipped into a session.
  assert.equal(requireAdminSession.adminSessionLimits({ remembered: 'true' }).idleMs, 30 * 60 * 1000);
});

test('deleted, inactive, and version-mismatched admin sessions are rejected', async () => {
  for (const admin of [
    activeAdmin({ deleted: true }),
    activeAdmin({ status: 'blocked' }),
    activeAdmin({ sessionVersion: 2 }),
  ]) {
    const middleware = requireAdminSession.createRequireAdminSession({
      loadAdmin: async () => admin,
    });
    const result = await runAdminMiddleware(
      { admin: { id: '507f1f77bcf86cd799439011', role: 'admin', sessionVersion: 0 } },
      '/admin',
      middleware,
    );

    assert.equal(result.nextCalled, false);
    assert.equal(result.redirectPath, '/admin/login');
  }
});

test('admin session middleware uses persistent session store and secure cookie settings', () => {
  const store = new EventEmitter();
  store.get = () => {};
  store.set = () => {};
  store.destroy = () => {};
  const options = createAdminSessionOptions({ mongoUri: 'mongodb://unused/test', sessionSecret: secret, store });
  assert.equal(options.store, store);
  assert.equal(options.name, 'swifora_admin.sid');
  assert.equal(options.resave, false);
  assert.equal(options.saveUninitialized, false);
  assert.equal(options.cookie.httpOnly, true);
  assert.equal(options.cookie.sameSite, 'lax');
  assert.equal(options.cookie.secure, false);

  const productionOptions = createAdminSessionOptions({
    mongoUri: 'mongodb://unused/test',
    sessionSecret: secret,
    store,
    isProduction: true,
  });
  assert.equal(productionOptions.cookie.secure, true);
});

test('connect-mongo v6 CommonJS default export exposes MongoStore.create', () => {
  assert.equal(typeof MongoStore.create, 'function');
});

test('admin session store can share the mongoose client promise instead of opening a second client', () => {
  const clientPromise = new Promise(() => {});
  const options = createAdminSessionOptions({
    sessionSecret: secret,
    clientPromise,
  });

  assert.equal(options.store.clientP, clientPromise);
});

test('Socket.IO Server dependency can construct and close an isolated server', async () => {
  assert.equal(typeof Server, 'function');
  const httpServer = http.createServer();
  const socketServer = new Server(httpServer);
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, () => {
      socketServer.close(() => httpServer.close(resolve));
    });
  });
});

test('admin=true query parameter alone does not authenticate a socket', () => {
  assertThrows(() => authenticateSocket({
    request: {},
    handshake: { query: { admin: 'true' }, auth: {} },
  }, secret), 'Authentication required');
});

test('valid administrator session authenticates an admin socket', () => {
  const identity = authenticateSocket({
    request: { session: { admin: { id: '507f1f77bcf86cd799439011', role: 'admin', sessionVersion: 0 } } },
    handshake: { query: { admin: 'true' }, auth: {} },
  }, secret);
  assert.deepEqual(identity, { id: '507f1f77bcf86cd799439011', role: 'admin', sessionVersion: 0 });
});

test('customer and provider JWTs authenticate mobile sockets', () => {
  for (const role of ['customer', 'provider']) {
    const token = jwt.sign({ id: `${role}-id`, role }, secret);
    const identity = authenticateSocket({ request: {}, handshake: { auth: { token } } }, secret);
    assert.deepEqual(identity, { id: `${role}-id`, role });
  }
});

test('an app token decides its socket even beside a dashboard session cookie', () => {
  // The web app served next to the dashboard sends the dashboard's cookie
  // too: the app's own token names the account, not the cookie.
  const token = jwt.sign({ id: 'customer-id', role: 'customer' }, secret);
  const identity = authenticateSocket({
    request: { session: { admin: { id: '507f1f77bcf86cd799439011', role: 'admin', sessionVersion: 0 } } },
    handshake: { auth: { token } },
  }, secret);
  assert.deepEqual(identity, { id: 'customer-id', role: 'customer' });

  assertThrows(() => authenticateSocket({
    request: { session: { admin: { id: '507f1f77bcf86cd799439011', role: 'admin', sessionVersion: 0 } } },
    handshake: { auth: { token: 'not-a-token' } },
  }, secret), 'Invalid authentication');
});

test('admin and unknown JWT roles are rejected from mobile sockets', () => {
  for (const role of ['admin', 'unknown']) {
    const token = jwt.sign({ id: `${role}-id`, role }, secret);
    assertThrows(() => authenticateSocket({ request: {}, handshake: { auth: { token } } }, secret), 'Invalid authentication');
  }
});

test('admin password policy rejects the legacy password', () => {
  assert.equal(isValidAdminPassword('admin123'), false);
});

test('admin password policy rejects public and obvious placeholders', () => {
  assert.equal(isValidAdminPassword('do-not-store-a-real-password-here'), false);
  assert.equal(isValidAdminPassword('changeme'), false);
  assert.equal(isValidAdminPassword('change-me'), false);
});

test('admin password policy accepts a strong password', () => {
  assert.equal(isValidAdminPassword('A secure administrator password 2026!'), true);
});
test('the dashboard page: no idle sign-out on a saved device, and every session signs out at its end', () => {
  const mainJs = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8');
  const loginView = fs.readFileSync(path.join(__dirname, '../src/views/admin/login.ejs'), 'utf8');
  assert.match(mainJs, /const ADMIN_SESSION_REMEMBERED = adminSessionMeta\?\.getAttribute\('content'\) === 'remembered';/);
  assert.match(mainJs, /if \(ADMIN_SESSION_ENDS_AT && Date\.now\(\) >= ADMIN_SESSION_ENDS_AT\) \{\s+signOutForIdle\('expired'\);/);
  assert.match(mainJs, /if \(!ADMIN_SESSION_REMEMBERED\) \{\s+if \(idle >= ADMIN_IDLE_LIMIT_MS\) \{\s+signOutForIdle\(\);/);
  // The sign-in page says how long a saved device stays open.
  assert.match(loginView, /يضل الدخول مفتوح 7 أيام بدون خروج تلقائي/);
  // The choice is the person's, at sign-in, off unless this browser chose it before.
  assert.match(loginView, /<input type="checkbox" name="rememberDevice" value="1"<%= typeof rememberChecked !== 'undefined' && rememberChecked \? ' checked' : '' %>>/);
});
