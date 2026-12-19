// The driver's earnings history (GET /api/provider/earnings-history): the
// last 12 months and one month's days, counted exactly like /stats
// (Palestine days and months, orders booked when the customer accepted the
// offer). Real HTTP, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-earnings';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-earnings';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-earnings';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const { reportPeriod, zonedMidnight } = require('../src/services/commissionReport');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip}`; };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_earnings_history'));
  await Promise.all([User.createIndexes(), Order.createIndexes()]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {} }),
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/provider', require('../src/routes/provider'));
});

afterEach(async () => {
  await Promise.all([User.deleteMany({}), Order.deleteMany({})]);
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(71000 + n),
    phoneNumbers: [{ number: `05992000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, as };
}

function orderMaker(customerId, providerId) {
  return (earning, commission, { status = 'completed', createdAt, acceptedAt = null, commissionBookedAt = null, vat = 0 }) =>
    Order.create({
      customerId,
      providerId,
      type: 'product',
      description: `Earning ${earning}`,
      phone: '0590000011',
      location: 'Main street',
      area: AREA,
      governorate: GOVERNORATE,
      status,
      price: earning + commission,
      providerEarning: earning,
      platformCommission: commission,
      commissionVat: vat,
      createdAt,
      acceptedAt,
      commissionBookedAt,
    });
}

const pad2 = (value) => String(value).padStart(2, '0');
const keyOf = ({ year, month }) => `${year}-${pad2(month)}`;
function shift({ year, month }, delta) {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

test('this month in the history equals /stats\' month, and today\'s row equals /stats\' day', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const other = await account('provider');
  const today = reportPeriod('today');
  const month = reportPeriod('month');
  const make = orderMaker(customer.id, driver.id);
  const start = today.from.getTime();
  // Earlier this month when there is room before today, else today too.
  const earlier = start - month.from.getTime() >= 2 * HOUR ? month.from.getTime() + HOUR : start + 1000;

  // Today: accepted, under way and completed orders; one booked again today
  // after a return (commissionBookedAt wins over acceptedAt).
  await make(10, 2, { status: 'accepted', createdAt: new Date(start - 5 * MIN), acceptedAt: new Date(start + 1000) });
  await make(20, 3.5, { status: 'fulfilling', createdAt: new Date(start + 1000), acceptedAt: new Date(start + 2000), vat: 0.5 });
  await make(30.25, 4, {
    createdAt: new Date(earlier - HOUR * 24 * 40),
    acceptedAt: new Date(earlier - HOUR * 24 * 40),
    commissionBookedAt: new Date(start + 3000),
  });
  // Earlier this month (paid: before commissionPaidAt below).
  await make(40, 5, { createdAt: new Date(earlier), acceptedAt: new Date(earlier) });
  // Older order without acceptedAt: counted by createdAt.
  await make(7, 1, { createdAt: new Date(earlier + 1000) });
  // Not counted: cancelled, another driver's, and last month's.
  await make(100, 10, { status: 'cancelled', createdAt: new Date(start + 1000), acceptedAt: new Date(start + 1000) });
  await orderMaker(customer.id, other.id)(100, 10, { createdAt: new Date(start + 1000), acceptedAt: new Date(start + 1000) });
  await make(50, 6, { createdAt: new Date(month.from.getTime() - MIN), acceptedAt: new Date(month.from.getTime() - MIN) });

  // The driver paid everything booked before today.
  await User.updateOne({ _id: driver.id }, { $set: { commissionPaidAt: new Date(start - 1) } });

  const stats = (await driver.as(request(app).get('/api/provider/stats')).expect(200)).body;
  const history = (await driver.as(request(app).get('/api/provider/earnings-history')).expect(200)).body;

  assert.equal(history.timeZone, 'Asia/Hebron');
  assert.equal(history.months.length, 12);
  assert.equal(history.months[0].key, keyOf(month));
  assert.equal(history.months[11].key, keyOf(shift(month, -11)));
  const current = history.months[0];
  assert.equal(current.earnings, stats.monthlyEarnings);
  assert.equal(current.completedOrders, stats.totalSuccessful);
  assert.equal(current.commissionDue, stats.monthlyCommission);
  assert.equal(current.orders, 5);
  assert.equal(current.earnings, 107.25);
  assert.equal(current.commission, 15.5);
  assert.equal(current.commissionVat, 0.5);
  assert.equal(history.months[1].orders, 1);
  assert.equal(history.months[1].earnings, 50);
  assert.equal(new Date(current.from).getTime(), month.from.getTime());
  assert.equal(new Date(current.to).getTime(), month.to.getTime());

  const days = (await driver.as(request(app).get('/api/provider/earnings-history')
    .query({ month: keyOf(month) })).expect(200)).body;
  const todayKey = `${keyOf(today)}-${pad2(today.day)}`;
  const todayRow = days.days.find((day) => day.date === todayKey);
  assert.ok(todayRow, JSON.stringify(days.days));
  assert.equal(days.days[0].date, todayKey);
  assert.equal(todayRow.orders, stats.dailyOrderCount);
  // On the 1st, "earlier this month" is today too.
  const earlierIsToday = earlier >= start;
  assert.equal(todayRow.orders, earlierIsToday ? 5 : 3);
  assert.equal(todayRow.earnings, stats.dailyEarnings);
  assert.equal(todayRow.commissionDue, stats.dailyCommission);
  assert.equal(todayRow.commission, earlierIsToday ? 15.5 : 9.5);
  // The month's days add up to the month in the list.
  assert.deepEqual(days.totals, {
    orders: current.orders,
    completedOrders: current.completedOrders,
    earnings: current.earnings,
    commission: current.commission,
    commissionVat: current.commissionVat,
    commissionDue: current.commissionDue,
  });
});

test('orders fall into Palestine months and days around midnight, not UTC ones', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const make = orderMaker(customer.id, driver.id);
  const { timeZone, ...current } = reportPeriod('month');
  const previous = shift(current, -1);
  const older = shift(current, -2);
  const prevStart = zonedMidnight(previous.year, previous.month, 1, timeZone).getTime();
  const day15 = zonedMidnight(previous.year, previous.month, 15, timeZone).getTime();

  // A minute after Palestine midnight on the 1st is still the previous month
  // in UTC (Palestine is ahead of UTC): it must count in the new month.
  assert.notEqual(new Date(prevStart + MIN).getUTCMonth() + 1, previous.month);

  await make(11, 1, { createdAt: new Date(prevStart - HOUR), acceptedAt: new Date(prevStart - MIN) });
  await make(22, 2, { createdAt: new Date(prevStart - HOUR), acceptedAt: new Date(prevStart + MIN) });
  await make(33, 3, { createdAt: new Date(day15 - HOUR), acceptedAt: new Date(day15 - MIN) });
  await make(44, 4, { createdAt: new Date(day15 - HOUR), acceptedAt: new Date(day15) });
  await make(55, 5, { status: 'fulfilling', createdAt: new Date(day15 + MIN), acceptedAt: new Date(day15 + 2 * MIN) });

  const history = (await driver.as(request(app).get('/api/provider/earnings-history')).expect(200)).body;
  const byKey = new Map(history.months.map((row) => [row.key, row]));
  assert.deepEqual(
    [byKey.get(keyOf(previous)).orders, byKey.get(keyOf(previous)).earnings, byKey.get(keyOf(previous)).commission],
    [4, 154, 14],
  );
  assert.equal(byKey.get(keyOf(previous)).completedOrders, 3);
  assert.deepEqual([byKey.get(keyOf(older)).orders, byKey.get(keyOf(older)).earnings], [1, 11]);
  assert.equal(byKey.get(keyOf(current)).orders, 0);
  assert.equal(byKey.get(keyOf(current)).earnings, 0);

  const prevDays = (await driver.as(request(app).get('/api/provider/earnings-history')
    .query({ month: keyOf(previous) })).expect(200)).body;
  const dateOf = (day) => `${keyOf(previous)}-${pad2(day)}`;
  // Only days with orders, latest first.
  assert.deepEqual(
    prevDays.days.map((day) => [day.date, day.orders, day.earnings, day.commission]),
    [
      [dateOf(15), 2, 99, 9],
      [dateOf(14), 1, 33, 3],
      [dateOf(1), 1, 22, 2],
    ],
  );
  assert.equal(new Date(prevDays.days[0].from).getTime(), day15);
  assert.equal(prevDays.totals.orders, 4);
  assert.equal(prevDays.totals.earnings, 154);

  const lastDay = new Date(Date.UTC(older.year, older.month, 0)).getUTCDate();
  const olderDays = (await driver.as(request(app).get('/api/provider/earnings-history')
    .query({ month: keyOf(older) })).expect(200)).body;
  assert.deepEqual(olderDays.days.map((day) => day.date), [`${keyOf(older)}-${pad2(lastDay)}`]);
});

test('a month outside the last 12 or a bad value is refused; only drivers may ask', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const month = reportPeriod('month');
  for (const bad of ['abc', '2026-13', keyOf(shift(month, 1)), keyOf(shift(month, -12)), '']) {
    const res = await driver.as(request(app).get('/api/provider/earnings-history').query({ month: bad }));
    assert.equal(res.status, 400, bad);
    assert.equal(res.body.code, 'INVALID_MONTH');
  }
  const oldest = await driver.as(request(app).get('/api/provider/earnings-history')
    .query({ month: keyOf(shift(month, -11)) })).expect(200);
  assert.deepEqual(oldest.body.days, []);
  assert.equal(oldest.body.totals.orders, 0);

  const refused = await customer.as(request(app).get('/api/provider/earnings-history'));
  assert.equal(refused.status, 403);
  await request(app).get('/api/provider/earnings-history').set('X-Forwarded-For', from()).expect(401);
});
