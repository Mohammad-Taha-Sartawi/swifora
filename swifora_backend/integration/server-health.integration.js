// The server's room: a reading a day is kept, the owner's devices are told
// when a resource passes its line, once, and reminded later; a restart
// neither repeats nor forgets it; staff see nothing of it. Real alert
// service and permission check, in-memory MongoDB, a stand-in push service.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-server-health';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-server-health';
process.env.WEB_PUSH_VAPID_PUBLIC_KEY = 'BTestPublicKeyForIntegrationOnly_abcdefghijklmnopqrstuvwxyz0123456789';
process.env.WEB_PUSH_VAPID_PRIVATE_KEY = 'test-private-key-integration-only';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const Admin = require('../src/models/Admin');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const ServerHealthAlert = require('../src/models/ServerHealthAlert');
const ServerHealthSample = require('../src/models/ServerHealthSample');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const alerts = require('../src/services/adminAlerts');
const health = require('../src/services/serverHealth');
const { checkBackup } = require('../src/services/backupStatus');

const GB = 1024 ** 3;
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const START = Date.UTC(2026, 11, 22, 10);

let mongo;
let app;
let adminUser;
let pushes;
let failWith;

const reading = ({ disk = 10, memory = 30, cpu = 5 } = {}) => async () => ({
  disk: { used: disk * GB, free: (100 - disk) * GB, total: 100 * GB, percent: disk },
  memory: { used: memory, free: 100 - memory, total: 100, percent: memory },
  cpu: { cores: 2, load: cpu / 50, percent: cpu },
  databaseBytes: 1000,
  filesBytes: 2000,
});
const check = (values, now) => health.runServerHealthCheck({ now, read: reading(values) });

before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongo.getUri('swifora_server_health'));
  await Promise.all([Admin.init(), AdminPushSubscription.init(), ServerHealthAlert.init(), ServerHealthSample.init()]);
  app = express();
  app.use('/admin/server-health', (req, _res, next) => {
    req.adminUser = adminUser;
    next();
  }, requireAdminPermission, require('../src/routes/adminServerHealth'));
});

after(async () => {
  alerts.resetForTesting();
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([Admin, AdminPushSubscription, ServerHealthAlert, ServerHealthSample].map((m) => m.deleteMany({})));
  health.resetForTesting();
  alerts.resetForTesting();
  pushes = [];
  failWith = null;
  alerts.setSenderForTesting(async (subscription, payload) => {
    if (failWith) throw failWith;
    pushes.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) });
  });
  const people = [['owner', true], ['staff', false]];
  for (const [name, isOwner] of people) {
    const _id = new mongoose.Types.ObjectId();
    await Admin.collection.insertOne({
      _id, email: `${name}@example.test`, username: name, role: 'admin', status: 'active', isOwner, permissions: ['settings.view'], sessionVersion: 0,
    });
    await AdminPushSubscription.create({
      adminId: _id, endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: 'p'.repeat(60), auth: 'a'.repeat(20) },
    });
    if (isOwner) adminUser = { id: String(_id), isOwner: true, permissions: [] };
  }
});

test('the disk passes 70%: the owner alone is told, once, then after a week', async () => {
  await check({ disk: 69 }, START);
  assert.equal(pushes.length, 0);
  await check({ disk: 71 }, START + 5 * MINUTE);
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].endpoint, /owner$/);
  assert.equal(pushes[0].page, 'server-health');
  assert.match(pushes[0].body, /71%.*29\.0 GB/);

  // A restart forgets what is in memory, not what was sent.
  health.resetForTesting();
  alerts.resetForTesting();
  alerts.setSenderForTesting(async (s, payload) => { pushes.push(JSON.parse(payload)); });
  await check({ disk: 69 }, START + 10 * MINUTE);
  await check({ disk: 71 }, START + 15 * MINUTE);
  assert.equal(pushes.length, 1, 'around the line: no second alert');
  await check({ disk: 72 }, START + 8 * DAY);
  assert.equal(pushes.length, 2, 'reminded after a week');
});

test('critical is told at once and every day; clearing it ends it', async () => {
  await check({ disk: 75 }, START);
  await check({ disk: 86 }, START + 5 * MINUTE);
  assert.equal(pushes.length, 2);
  assert.match(pushes[1].body, /زيد المساحة هلأ/);
  await check({ disk: 86 }, START + 60 * MINUTE);
  assert.equal(pushes.length, 2);
  await check({ disk: 86 }, START + 2 * DAY);
  assert.equal(pushes.length, 3);
  await check({ disk: 40 }, START + 2 * DAY + 5 * MINUTE);
  assert.deepEqual(await health.serverAlerts(), []);
  await check({ disk: 86 }, START + 3 * DAY);
  assert.equal(pushes.length, 4, 'a new rise is a new alert');
});

test('memory has to stay high for three readings', async () => {
  await check({ memory: 96 }, START);
  await check({ memory: 40 }, START + 5 * MINUTE);
  await check({ memory: 96 }, START + 10 * MINUTE);
  await check({ memory: 96 }, START + 15 * MINUTE);
  assert.equal(pushes.length, 0);
  await check({ memory: 96 }, START + 20 * MINUTE);
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].body, /ذاكرة/);
});

test('an alert that reached no device is tried again, and stays on the dashboard', async () => {
  failWith = new Error('offline');
  await check({ disk: 90 }, START);
  assert.equal(pushes.length, 0);
  assert.deepEqual(await health.serverAlerts(), [{ resource: 'disk', level: 'critical', percent: 90 }]);
  failWith = null;
  await check({ disk: 90 }, START + 5 * MINUTE);
  assert.equal(pushes.length, 1);
});

test('one line a day is kept, and the growth comes from them', async () => {
  for (const [day, disk] of [[0, 10], [0, 11], [5, 21]]) await check({ disk }, START + day * DAY);
  assert.equal(await ServerHealthSample.countDocuments({}), 2);
  const shown = await health.serverHealth({ now: START + 5 * DAY, read: reading({ disk: 21 }) });
  assert.deepEqual(shown.growth, { days: 5, bytesPerDay: 2 * GB, daysLeft: 32 });
  assert.equal(shown.disk.level, 'ok');
});

test('the dashboard: a real reading for the owner, nothing for staff', async () => {
  await ServerHealthAlert.create({ resource: 'disk', level: 'warning', percent: 72 });
  const full = await request(app).get('/admin/server-health').expect(200);
  assert.ok(full.body.disk.total > 0);
  assert.ok(full.body.databaseBytes > 0, 'the database size from MongoDB');
  assert.equal(full.body.growth, null);
  const banner = await request(app).get('/admin/server-health/alerts').expect(200);
  assert.deepEqual(banner.body, { alerts: [{ resource: 'disk', level: 'warning', percent: 72 }] });

  adminUser = { id: new mongoose.Types.ObjectId().toString(), isOwner: false, permissions: ['settings.view', 'settings.maintenance'] };
  await request(app).get('/admin/server-health').expect(403);
  await request(app).get('/admin/server-health/alerts').expect(403);
});

test('the backup\'s light: red tells the owner alone, every day it stays red; green ends it', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-backup-status-')), 'status.json');
  const look = (written, now) => {
    if (written) fs.writeFileSync(file, JSON.stringify(written));
    return checkBackup({ now, file });
  };
  const at = (now) => new Date(now).toISOString();
  const good = (now) => ({ result: 'ok', at: at(now), lastGoodAt: at(now), lastGoodBytes: 7000 });

  assert.equal((await look(null, START)).light, 'unknown');
  assert.equal((await look(good(START), START)).light, 'ok');
  assert.equal(pushes.length, 0);
  assert.equal(await ServerHealthAlert.countDocuments({}), 0, 'nothing is kept while nothing was wrong');

  const failed = { ...good(START), result: 'failed', at: at(START + DAY) };
  await look(failed, START + DAY);
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].endpoint, /owner$/);
  assert.equal(pushes[0].page, 'backup-status');
  // A restart in the middle does not repeat it; a day later it does.
  alerts.resetForTesting();
  alerts.setSenderForTesting(async (s, payload) => { pushes.push(JSON.parse(payload)); });
  await look(failed, START + DAY + 5 * MINUTE);
  assert.equal(pushes.length, 1);
  await look(failed, START + 2 * DAY);
  assert.equal(pushes.length, 2);
  // Not one of the server's resources: its banner stays as it was.
  assert.deepEqual(await health.serverAlerts(), []);
  await look(good(START + 2 * DAY), START + 2 * DAY + MINUTE);
  await look({ ...failed, at: at(START + 3 * DAY) }, START + 3 * DAY);
  assert.equal(pushes.length, 3, 'a new failure is a new alert');
});

test('the backup page: the owner reads the light, staff nothing', async () => {
  process.env.SWIFORA_BACKUP_STATUS = path.join(os.tmpdir(), 'swifora-no-such-status.json');
  try {
    const { body } = await request(app).get('/admin/server-health/backup').expect(200);
    assert.deepEqual(body, { light: 'unknown', reason: '', at: null, lastGoodAt: null, lastGoodBytes: null, maxAgeHours: 26 });
    adminUser = { id: new mongoose.Types.ObjectId().toString(), isOwner: false, permissions: ['settings.view'] };
    await request(app).get('/admin/server-health/backup').expect(403);
  } finally {
    delete process.env.SWIFORA_BACKUP_STATUS;
  }
});
