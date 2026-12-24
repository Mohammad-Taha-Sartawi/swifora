// Review finding 20 (2026-12-04): a driver who changes their own area, or
// switches "كل المحافظة" on or off, keeps getting the new orders of their
// new place on the connection already open. The app reconnects after such a
// change; the server now moves the open connections itself too, so another
// device or an older build is not left listening to the old area. Real
// HTTP, in-memory MongoDB, a stand-in for socket.io's rooms.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-driverrooms';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-driverrooms';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-driverrooms';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const { seedLocationCatalog } = require('../src/services/locationCatalog');
const { driverOrderRooms } = require('../src/services/driverRooms');

const PASSWORD = 'Cedar!River2026#Strong';
const RAMALLAH = 'رام الله والبيرة';

let mongoServer;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };

// Open connections per user, as socket.io keeps them.
const connections = new Map();
let fetchFails = false;
const lookedUp = [];
function connect(userId, rooms) {
  const socket = {
    rooms: new Set([`socket-${connections.size}`, `user:${userId}`, 'role:provider', ...rooms]),
    join(room) { this.rooms.add(room); },
    leave(room) { this.rooms.delete(room); },
  };
  const list = connections.get(`user:${userId}`) || [];
  list.push(socket);
  connections.set(`user:${userId}`, list);
  return socket;
}
const fakeIo = {
  in: (room) => ({
    async fetchSockets() {
      lookedUp.push(room);
      if (fetchFails) throw new Error('adapter down');
      return connections.get(room) || [];
    },
    disconnectSockets() {},
  }),
  to: () => ({ emit() {} }),
};
const orderRooms = (socket) => [...socket.rooms].filter((r) => r.startsWith('area:') || r.startsWith('governorate:')).sort();

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_driver_rooms'));
  await User.createIndexes();
  await seedLocationCatalog();
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', fakeIo);
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/routes/users'));
});

afterEach(async () => {
  connections.clear();
  lookedUp.length = 0;
  fetchFails = false;
  await User.deleteMany({});
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

let n = 0;
async function account(role, extra = {}) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: RAMALLAH,
    publicId: String(94000 + n),
    phoneNumbers: [{ number: `05993200${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
    ...extra,
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: String(user._id), as };
}

test('a driver who changes area hears the new area on every open connection', async () => {
  const driver = await account('provider');
  const phone = connect(driver.id, ['area:Al-Bireh']);
  const tablet = connect(driver.id, ['area:Al-Bireh']);

  const res = await driver.as(request(app).put('/api/users/area')).send({ governorate: RAMALLAH, area: 'Beitunia' });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  for (const socket of [phone, tablet]) {
    assert.deepEqual(orderRooms(socket), ['area:Beitunia']);
    // Its own rooms stay.
    assert.ok(socket.rooms.has(`user:${driver.id}`));
    assert.ok(socket.rooms.has('role:provider'));
  }
});

test('"كل المحافظة" on joins the governorate room, off leaves it', async () => {
  const driver = await account('provider');
  const socket = connect(driver.id, ['area:Al-Bireh']);

  await driver.as(request(app).put('/api/users/governorate-level')).send({ enabled: true }).expect(200);
  assert.deepEqual(orderRooms(socket), ['area:Al-Bireh', `governorate:${RAMALLAH}`]);

  await driver.as(request(app).put('/api/users/governorate-level')).send({ enabled: false }).expect(200);
  assert.deepEqual(orderRooms(socket), ['area:Al-Bireh']);
});

test('with "كل المحافظة" on, a new area keeps the governorate room', async () => {
  const driver = await account('provider', { governorateLevel: true });
  const socket = connect(driver.id, ['area:Al-Bireh', `governorate:${RAMALLAH}`]);

  await driver.as(request(app).put('/api/users/area')).send({ governorate: RAMALLAH, area: 'Ramallah' }).expect(200);
  // The main city's room has one name for both of its stored values
  // (services/samePlace.js, 2026-12-24).
  assert.deepEqual(orderRooms(socket), [`area:${RAMALLAH}`, `governorate:${RAMALLAH}`]);
});

test('a driver without an area gets one from the first location and hears it at once', async () => {
  const driver = await account('provider', { area: '', governorate: '' });
  const socket = connect(driver.id, []);

  const res = await driver.as(request(app).put('/api/users/location'))
    .send({ latitude: 31.9126, longitude: 35.2011, accuracy: 20, isMocked: false, area: 'Al-Bireh' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.area, 'Al-Bireh');
  assert.ok(orderRooms(socket).includes('area:Al-Bireh'), JSON.stringify(orderRooms(socket)));

  // Later locations leave the registered area, and the rooms, alone.
  lookedUp.length = 0;
  await driver.as(request(app).put('/api/users/location'))
    .send({ latitude: 31.9126, longitude: 35.2011, accuracy: 20, isMocked: false, area: 'Beitunia' }).expect(200);
  assert.deepEqual(lookedUp, []);
});

test('a place outside Palestine is refused; the last good one stays', async () => {
  const driver = await account('provider');
  await driver.as(request(app).put('/api/users/location'))
    .send({ latitude: 31.9126, longitude: 35.2011, accuracy: 20, isMocked: false }).expect(200);
  for (const [latitude, longitude] of [[23.81, 90.41], [0, 0], [35.2011, 31.9126]]) {
    const res = await driver.as(request(app).put('/api/users/location'))
      .send({ latitude, longitude, accuracy: 20, isMocked: false }).expect(400);
    assert.equal(res.body.code, 'OUTSIDE_SERVICE_AREA');
  }
  const kept = await User.findById(driver.id).select('lastLatitude lastLongitude').lean();
  assert.deepEqual([kept.lastLatitude, kept.lastLongitude], [31.9126, 35.2011]);
});

test("a customer's area change touches no order rooms", async () => {
  const customer = await account('customer');
  await customer.as(request(app).put('/api/users/area')).send({ governorate: RAMALLAH, area: 'Beitunia' }).expect(200);
  assert.deepEqual(lookedUp, []);
});

test('the change is saved even when the open connections cannot be reached', async () => {
  const driver = await account('provider');
  fetchFails = true;
  const res = await driver.as(request(app).put('/api/users/area')).send({ governorate: RAMALLAH, area: 'Beitunia' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await User.findById(driver.id).lean()).area, 'Beitunia');
});

test('the rooms follow the same rule as a new connection', () => {
  assert.deepEqual(driverOrderRooms({ area: 'Al-Bireh', governorate: RAMALLAH }), ['area:Al-Bireh']);
  assert.deepEqual(
    driverOrderRooms({ area: 'Al-Bireh', governorate: RAMALLAH, governorateLevel: true }),
    ['area:Al-Bireh', `governorate:${RAMALLAH}`],
  );
  // The governorate worked out from the area, as on connect (governorateKey).
  assert.deepEqual(driverOrderRooms({ area: 'نابلس', governorateLevel: true }), ['area:نابلس', 'governorate:نابلس']);
  assert.deepEqual(driverOrderRooms({}), []);
});

// Cleanup 2026-12-04: the app only sends its location (PUT); reading it
// back (GET) was used by nothing and is gone.
test('a location is sent, never read back', async () => {
  const driver = await account('provider');
  await driver.as(request(app).get('/api/users/location')).expect(404);
});
