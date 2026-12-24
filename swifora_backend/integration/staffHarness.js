// The dashboard as the staff tests need it: every admin route behind the
// real sign-in and permission check, on a real MongoDB (in-memory). Used by
// the staff-*.integration.js files (not a test itself).
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= 'swifora-integration-jwt-secret-2026-12-staff-controls';
process.env.SESSION_SECRET ||= 'swifora-integration-session-secret-2026-12-staff-controls';

const bcrypt = require('bcryptjs');
const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const User = require('../src/models/User');
const StaffActivity = require('../src/models/StaffActivity');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { createAdminSessionMiddleware } = require('../src/middleware/adminSession');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { ensureAdminOwner } = require('../src/services/adminOwner');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');
const { forgetViewGrants, VIEW_PERMISSIONS } = require('../src/services/permissionRequests');
const { forgetRecentForTesting } = require('../src/services/staffActivity');
const { dashboardAlertsOf } = require('../src/services/staffAlertSettings');
const { ADMIN_ROUTES } = require('../src/services/staffRequestRunner');

const OWNER_EMAIL = 'owner@example.test';
const OWNER_PASSWORD = 'Cedar!River2026#Owner';
const STAFF_PASSWORD = 'Maple!Stone2026#Staff';

// What the server told the dashboards live: [room, event, data], and whom
// it disconnected.
const world = { emitted: [], disconnected: [], sessions: null, io: null, staff: 0, people: 0 };
let mongoServer;
let app;

function fakeIo() {
  const room = (name) => ({
    emit: (event, data) => world.emitted.push([name, event, data]),
    to: () => room(name),
    in: () => room(name),
    fetchSockets: async () => [],
    disconnectSockets: () => world.disconnected.push(name),
    socketsJoin: () => {},
    socketsLeave: () => {},
  });
  return { to: room, in: room, except: room, emit: (event, data) => world.emitted.push(['*', event, data]), fetchSockets: async () => [] };
}

async function start(name) {
  setEmailDomainLookupForTests(async () => 'ok');
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri(name));
  await Promise.all([Admin.createIndexes(), User.createIndexes(), StaffActivity.createIndexes()]);
  world.sessions = new session.MemoryStore();
  app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'src', 'views', 'admin'));
  app.set('trust proxy', true);
  app.locals.assetVersion = 'test';
  world.io = fakeIo();
  app.set('io', world.io);
  app.use(express.json());
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(createAdminSessionMiddleware({ store: world.sessions, sessionSecret: process.env.SESSION_SECRET }));
  app.use('/admin', require('../src/routes/adminAuth'));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  // eslint-disable-next-line global-require, import/no-dynamic-require
  ADMIN_ROUTES.forEach(([base, file]) => app.use(base, ...gate, require(`../src/routes/${file}`)));
  app.use('/api/chat', require('../src/routes/chat'));
  app.get('/admin', ...gate, (req, res) => res.render('index', {
    page: 'dashboard',
    adminTimeFormat: '12h',
    adminAccount: {
      id: req.adminUser.id,
      fullName: req.adminUser.fullName,
      isOwner: req.adminUser.isOwner === true,
      permissions: req.adminUser.permissions,
      viewPermissions: VIEW_PERMISSIONS,
      mustChangePassword: req.adminUser.mustChangePassword === true,
    },
    adminSession: requireAdminSession.adminSessionView(req.session.admin),
    adminAlertWishes: dashboardAlertsOf(req.adminUser),
  }));
  return app;
}

async function stop() {
  setEmailDomainLookupForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
}

/** An empty platform before each test (indexes stay). */
async function clean() {
  world.emitted.length = 0;
  world.disconnected.length = 0;
  forgetViewGrants();
  forgetRecentForTesting();
  resetOwnerSettingsCacheForTesting();
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}

/** The sign-in form sent from a browser: { agent, res }. */
async function signIn(email, password, { ua = 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0', agent = request.agent(app), remember = false } = {}) {
  const login = await agent.get('/admin/login').set('User-Agent', ua).expect(200);
  const csrf = login.text.match(/name="_csrf" value="([^"]+)"/)[1];
  // Each sign-in from its own network: the limits are not what is tested.
  world.people += 1;
  const res = await agent.post('/admin/login').type('form').set('User-Agent', ua)
    .set('X-Forwarded-For', `10.1.${Math.floor(world.people / 250)}.${world.people % 250}`)
    .send({ identifier: email, password, _csrf: csrf, ...(remember ? { rememberDevice: '1' } : {}) });
  return { agent, res };
}

async function browser(email, password, options = {}) {
  const { agent, res } = await signIn(email, password, options);
  assert.equal(res.status, 302, res.text);
  const page = await agent.get('/admin').expect(200);
  const token = page.text.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const call = (method, url, body, headers = {}) => {
    let req = agent[method](url).set('Accept', 'application/json').set('x-csrf-token', token);
    for (const [name, value] of Object.entries(headers)) req = req.set(name, value);
    return body === undefined ? req : req.send(body);
  };
  return {
    agent,
    html: page.text,
    get: (url, headers) => call('get', url, undefined, headers),
    post: (url, body = {}, headers) => call('post', url, body, headers),
    put: (url, body = {}, headers) => call('put', url, body, headers),
    del: (url, headers) => call('delete', url, undefined, headers),
  };
}

async function owner(options) {
  if (!await Admin.exists({ email: OWNER_EMAIL })) {
    await Admin.create({ fullName: 'صاحب المنصة', email: OWNER_EMAIL, password: await bcrypt.hash(OWNER_PASSWORD, 4) });
    assert.equal(await ensureAdminOwner({ env: {} }), OWNER_EMAIL);
  }
  return browser(OWNER_EMAIL, OWNER_PASSWORD, options);
}

/** A staff account in the database: { id, email }, signed in with [browserOf]. */
async function staffAccount(permissions = [], extra = {}) {
  world.staff += 1;
  const email = `staff${world.staff}@example.test`;
  const admin = await Admin.create({
    fullName: `موظف ${world.staff}`, email, password: await bcrypt.hash(STAFF_PASSWORD, 4), permissions, ...extra,
  });
  return { id: String(admin._id), email, name: admin.fullName };
}

const browserOf = (account, options) => browser(account.email, STAFF_PASSWORD, options);

let accounts = 0;
async function user(role, extra = {}) {
  accounts += 1;
  return User.create({
    fullName: `${{ provider: 'سائق', customer: 'زبون', store: 'تاجر' }[role]} ${accounts}`,
    email: `person${accounts}@example.test`, password: 'x', role, status: 'active',
    publicId: String(71000 + accounts), area: 'Al-Bireh', governorate: 'رام الله والبيرة',
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}),
    phoneNumbers: [{ number: `05900${String(10000 + accounts)}`, primary: true }],
    ...extra,
  });
}

/** The refused request again, sent to the owner instead. */
const askOwner = (reason = '') => ({ 'x-owner-request': '1', 'x-owner-request-reason': encodeURIComponent(reason) });

async function logged(filter) {
  for (let i = 0; i < 200; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const entry = await StaffActivity.findOne(filter).sort({ at: -1 }).lean();
    if (entry) return entry;
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  return null;
}

module.exports = {
  OWNER_EMAIL, OWNER_PASSWORD, STAFF_PASSWORD, askOwner, browser, browserOf, clean, logged, owner, signIn, staffAccount, start, stop, user, world,
};
