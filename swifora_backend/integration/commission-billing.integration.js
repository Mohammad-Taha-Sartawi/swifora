// Periodic commission collection per driver and the payment codes that
// confirm a payment from the app: cycle -> notice (its last 3 days) ->
// freeze at its end -> code -> unfrozen with a new cycle. Real HTTP, real routes and lifecycle
// service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-billing';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-billing';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-billing';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const Notification = require('../src/models/Notification');
const PaymentCode = require('../src/models/PaymentCode');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionAction = require('../src/models/CommissionAction');
const DriverInvoice = require('../src/models/DriverInvoice');
const lifecycle = require('../src/services/orderLifecycle');
const billing = require('../src/services/commissionBilling');
const { planLiveEffects } = require('../src/services/liveUpdates');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const DAY = 24 * 60 * 60 * 1000;

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.100.${ip % 250}`; };
const adminId = new mongoose.Types.ObjectId().toString();

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_commission_billing'));
  await Promise.all([User.createIndexes(), Order.createIndexes(), Offer.createIndexes()]);

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: () => ({ emit: () => {} }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/offers', require('../src/routes/offers'));
  app.use('/api/provider', require('../src/routes/provider'));
  // Stand-in for the admin session (the real app checks it before these).
  const admin = express.Router();
  admin.use((req, res, next) => {
    req.session = { admin: { id: adminId, role: 'admin' } };
    req.adminUser = { id: String(adminId), isOwner: true, permissions: [] };
    next();
  });
  admin.use('/drivers', require('../src/routes/adminDrivers'));
  admin.use('/commissions', require('../src/routes/adminCommissions'));
  admin.use('/payment-confirmation', require('../src/routes/adminPaymentConfirmation'));
  app.use('/admin', admin);
});

afterEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Order.deleteMany({}),
    Offer.deleteMany({}),
    Notification.deleteMany({}),
    PaymentCode.deleteMany({}),
    CommissionPayment.deleteMany({}),
    CommissionAction.deleteMany({}),
    DriverInvoice.deleteMany({}),
  ]);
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
    publicId: String(70000 + n),
    phoneNumbers: [{ number: `05993000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, publicId: user.publicId, as };
}

async function commissionOrder(customer, driver, commission, acceptedAt) {
  return Order.create({
    customerId: customer.id,
    providerId: driver.id,
    type: 'product',
    description: 'Bread',
    phone: '0590000011',
    location: 'Main street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'completed',
    price: 20,
    platformCommission: commission,
    providerEarning: 20 - commission,
    acceptedAt,
  });
}

const fresh = (id) => User.findById(id).lean();

// The dashboard's "full payment": the amount is what is due now, filled in
// from the driver's window.
async function fullCode(driverId) {
  const opened = await request(app).get(`/admin/payment-confirmation/${driverId}`);
  const due = opened.body.driver ? opened.body.driver.commissionDue : 0;
  return { req: request(app).post(`/admin/payment-confirmation/${driverId}/code`).send({ kind: 'full', amount: due }) };
}

test('turning collection on starts a cycle; the length is per driver and validated', async () => {
  const driver = await account('provider');

  const bad = await request(app).put(`/admin/drivers/${driver.id}/commission-billing`)
    .send({ enabled: true, cycleDays: 0 }).expect(400);
  assert.match(bad.body.error, /عدد الأيام/);

  const on = await request(app).put(`/admin/drivers/${driver.id}/commission-billing`)
    .send({ enabled: true, cycleDays: 10 }).expect(200);
  assert.equal(on.body.billing.enabled, true);
  assert.equal(on.body.billing.stage, 'cycle');
  assert.equal(on.body.billing.cycleDays, 10);
  const started = new Date(on.body.billing.cycleStartedAt);
  assert.equal(new Date(on.body.billing.cycleEndsAt) - started, 10 * DAY);

  // A new length keeps the start date.
  const longer = await request(app).put(`/admin/drivers/${driver.id}/commission-billing`)
    .send({ enabled: true, cycleDays: 180 }).expect(200);
  assert.equal(new Date(longer.body.billing.cycleStartedAt).getTime(), started.getTime());
  assert.equal(new Date(longer.body.billing.cycleEndsAt) - started, 180 * DAY);

  // The driver's dashboard record and the app's stats carry the state.
  const search = await request(app).get('/admin/drivers/search').query({ id: driver.publicId }).expect(200);
  assert.equal(search.body.driver.commissionBilling.cycleDays, 180);
  const stats = await driver.as(request(app).get('/api/provider/stats')).expect(200);
  assert.equal(stats.body.commissionBilling.enabled, true);
  assert.equal(stats.body.commissionBilling.stage, 'cycle');

  const off = await request(app).put(`/admin/drivers/${driver.id}/commission-billing`)
    .send({ enabled: false, cycleDays: 180 }).expect(200);
  assert.equal(off.body.billing.stage, 'off');
  assert.equal(off.body.billing.cycleEndsAt, null);
});

test('last 3 days with commission due -> notice -> daily reminder -> freeze at the end', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const t0 = new Date();
  await commissionOrder(customer, driver, 4, new Date(t0 - DAY));
  await billing.configureBilling(driver.id, { enabled: true, cycleDays: 10 }, t0);

  // Mid-cycle: nothing happens.
  await billing.runBillingSweep({ now: new Date(t0.getTime() + 5 * DAY) });
  assert.equal((await fresh(driver.id)).commissionBilling.graceEndsAt, null);

  // Its last 3 days: notice, to pay before it ends.
  const t1 = new Date(t0.getTime() + 7 * DAY + 1000);
  const first = await billing.runBillingSweep({ now: t1 });
  assert.equal(first.noticed, 1);
  let state = (await fresh(driver.id)).commissionBilling;
  assert.equal(new Date(state.graceEndsAt) - t0, 10 * DAY);
  const notices = await Notification.find({ userId: driver.id, type: 'commission_due' }).lean();
  assert.equal(notices.length, 1);
  assert.match(notices[0].body, /4\.00 ₪/);
  assert.match(notices[0].body, /\(4\.00 ₪\) قبل /);
  assert.match(notices[0].body, /تجميد الخدمة/);
  assert.equal(notices[0].pinned, true);

  // Same day: no second notice; next day: one reminder.
  assert.equal((await billing.runBillingSweep({ now: new Date(t1.getTime() + 60 * 60 * 1000) })).reminded, 0);
  assert.equal((await billing.runBillingSweep({ now: new Date(t1.getTime() + DAY) })).reminded, 1);

  const inGrace = await driver.as(request(app).get('/api/provider/stats')).expect(200);
  assert.equal(inGrace.body.commissionBilling.stage, 'grace');

  // The cycle over, still unpaid: frozen and unavailable.
  const frozen = await billing.runBillingSweep({ now: new Date(t1.getTime() + 3 * DAY + 1000) });
  assert.equal(frozen.frozen, 1);
  const user = await fresh(driver.id);
  assert.ok(user.commissionBilling.frozenAt);
  assert.equal(user.commissionBilling.availableAtFreeze, true);
  assert.equal(user.isAvailable, false);
  const frozenNotice = await Notification.findOne({ userId: driver.id, type: 'commission_frozen' }).lean();
  assert.match(frozenNotice.body, /تم تجميد حسابك/);
  assert.match(frozenNotice.body, /تواصل مع الدعم/);
  state = (await driver.as(request(app).get('/api/provider/stats')).expect(200)).body.commissionBilling;
  assert.equal(state.stage, 'frozen');
  assert.equal(state.frozen, true);
});

test('nothing due when the cycle ends: a new cycle starts with no notice', async () => {
  const driver = await account('provider');
  const t0 = new Date();
  await billing.configureBilling(driver.id, { enabled: true, cycleDays: 30 }, t0);
  const t1 = new Date(t0.getTime() + 30 * DAY + 1000);
  await billing.runBillingSweep({ now: t1 });
  const state = (await fresh(driver.id)).commissionBilling;
  assert.equal(state.graceEndsAt, null);
  assert.equal(new Date(state.cycleStartedAt).getTime(), t1.getTime());
  assert.equal(await Notification.countDocuments({ userId: driver.id }), 0);
});

async function frozenDriverWithDue(commission) {
  const customer = await account('customer');
  const driver = await account('provider');
  const t0 = new Date(Date.now() - 20 * DAY);
  await commissionOrder(customer, driver, commission, new Date(t0 - DAY));
  await billing.configureBilling(driver.id, { enabled: true, cycleDays: 10 }, t0);
  await billing.runBillingSweep({ now: new Date(t0.getTime() + 10 * DAY + 1000) });
  await billing.runBillingSweep({ now: new Date(t0.getTime() + 14 * DAY) });
  assert.ok((await fresh(driver.id)).commissionBilling.frozenAt);
  return { customer, driver };
}

test('a frozen driver cannot become available, see or offer on orders', async () => {
  const { customer, driver } = await frozenDriverWithDue(3);

  const toggle = await driver.as(request(app).put('/api/provider/availability'))
    .send({ available: true }).expect(403);
  assert.equal(toggle.body.code, 'COMMISSION_FROZEN');

  // Even if an admin marks them available, orders stay out of reach.
  await User.updateOne({ _id: driver.id }, { $set: { isAvailable: true } });
  const order = await Order.create({
    customerId: customer.id,
    type: 'product',
    description: 'Milk',
    phone: '0590000012',
    location: 'Main street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
  });
  const pending = await driver.as(request(app).get('/api/provider/pending-orders')).expect(200);
  assert.deepEqual(pending.body, []);
  await assert.rejects(
    lifecycle.submitOffer({ orderId: order._id, providerId: driver.id, price: 20, estimatedTime: 15 }),
    (err) => err.code === 'COMMISSION_FROZEN',
  );
  const offer = await driver.as(request(app).post('/api/offers'))
    .send({ orderId: order._id.toString(), price: 20, estimatedTime: 15 }).expect(409);
  assert.equal(offer.body.code, 'COMMISSION_FROZEN');
});

test('the dashboard finds the driver by ID and generates a code for them only', async () => {
  const { driver } = await frozenDriverWithDue(5);
  const other = await account('provider');

  const found = await request(app).get('/admin/payment-confirmation/driver')
    .query({ id: driver.publicId }).expect(200);
  assert.equal(found.body.driver.publicId, driver.publicId);
  assert.equal(found.body.driver.commissionDue, 5);
  assert.equal(found.body.driver.billing.stage, 'frozen');
  assert.equal(found.body.driver.activeCode, null);

  const missing = await request(app).get('/admin/payment-confirmation/driver')
    .query({ id: '99999999' }).expect(200);
  assert.match(missing.body.error, /ما لقينا/);

  const generated = await (await fullCode(driver.id)).req.expect(200);
  assert.match(generated.body.code, /^\d{8}$/);
  assert.equal(generated.body.amount, 5);
  assert.equal(new Date(generated.body.expiresAt) - Date.now() > 23 * 60 * 60 * 1000, true);
  // Only a hash is stored.
  const stored = await PaymentCode.findOne({ driverId: driver.id }).lean();
  assert.notEqual(stored.codeHash, generated.body.code);
  assert.equal(stored.codeHash.includes(generated.body.code), false);

  const shown = await request(app).get('/admin/payment-confirmation/driver')
    .query({ id: driver.publicId }).expect(200);
  assert.equal(shown.body.driver.activeCode.amount, 5);

  // Another driver cannot use it.
  const stolen = await other.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code: generated.body.code }).expect(400);
  assert.equal(stolen.body.code, 'CODE_INVALID');

  // A driver with nothing due gets no code.
  const none = await (await fullCode(other.id)).req.expect(409);
  assert.match(none.body.error, /ما على هالسائق إشي/);
});

test('the right code settles the dues of its time, unfreezes and starts a new cycle', async () => {
  const { customer, driver } = await frozenDriverWithDue(5);
  const generated = await (await fullCode(driver.id)).req.expect(200);

  // Commission accepted after the code was generated stays due.
  await commissionOrder(customer, driver, 2, new Date(Date.now() + 1000));

  const bad = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code: '1234567' }).expect(400);
  assert.equal(bad.body.code, 'CODE_FORMAT');

  const ok = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code: generated.body.code }).expect(200);
  assert.equal(ok.body.success, true);
  assert.equal(ok.body.amount, 5);
  assert.equal(ok.body.remaining, 2);
  assert.equal(ok.body.unfrozen, true);
  assert.equal(ok.body.billing.stage, 'cycle');

  const user = await fresh(driver.id);
  assert.equal(user.commissionBilling.frozenAt, null);
  assert.equal(user.commissionBilling.graceEndsAt, null);
  assert.equal(user.isAvailable, true);
  assert.equal(new Date(user.commissionBilling.cycleEndsAt) - new Date(user.commissionBilling.cycleStartedAt), 10 * DAY);
  const payment = await CommissionPayment.findOne({ driverId: driver.id }).lean();
  assert.equal(payment.amount, 5);
  assert.equal(payment.method, 'driver_code');
  assert.ok(await Notification.findOne({ userId: driver.id, type: 'commission_confirmed' }));

  // Once only.
  const again = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code: generated.body.code }).expect(400);
  assert.equal(again.body.code, 'CODE_INVALID');

  // The payment can be undone from the commissions page like any other.
  const record = await PaymentCode.findOne({ driverId: driver.id }).lean();
  assert.ok(record.usedAt);
  assert.equal(record.paidAmount, 5);
  const undo = await request(app).post(`/admin/commissions/undo/${record.actionId}`).expect(200);
  assert.equal(undo.body.amount, 5);
});

test('a new code replaces the old one; expired codes are refused', async () => {
  const { driver } = await frozenDriverWithDue(4);
  const firstCode = (await (await fullCode(driver.id)).req.expect(200)).body.code;
  const secondCode = (await (await fullCode(driver.id)).req.expect(200)).body.code;
  if (firstCode !== secondCode) {
    const old = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
      .send({ code: firstCode }).expect(400);
    assert.equal(old.body.code, 'CODE_INVALID');
  }

  await PaymentCode.updateMany({ driverId: driver.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const expired = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code: secondCode }).expect(410);
  assert.equal(expired.body.code, 'CODE_EXPIRED');
  assert.ok((await fresh(driver.id)).commissionBilling.frozenAt);
});

test('five wrong codes lock the box for an hour', async () => {
  const { driver } = await frozenDriverWithDue(4);
  const { code } = (await (await fullCode(driver.id)).req.expect(200)).body;
  const wrong = code === '00000000' ? '00000001' : '00000000';

  for (let i = 1; i <= 4; i += 1) {
    const res = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
      .send({ code: wrong }).expect(400);
    assert.equal(res.body.attemptsLeft, 5 - i);
  }
  const locked = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code: wrong }).expect(429);
  assert.equal(locked.body.code, 'CODE_LOCKED');
  // Even the right code waits for the lock to end.
  await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code }).expect(429);
  const stats = await driver.as(request(app).get('/api/provider/stats')).expect(200);
  assert.ok(stats.body.commissionBilling.codeLockedUntil);
});

test('wrong codes sent together do not get past five tries', async () => {
  const { driver } = await frozenDriverWithDue(4);
  const { code } = (await (await fullCode(driver.id)).req.expect(200)).body;
  const wrong = (n) => String((Number(code) + 1 + n) % 100000000).padStart(8, '0');
  const answers = await Promise.all(Array.from({ length: 12 }, (_, n) => driver
    .as(request(app).post('/api/provider/commission/confirm-code')).send({ code: wrong(n) })));
  const statuses = answers.map((answer) => answer.status);
  assert.equal(statuses.filter((status) => status === 400).length, 4, statuses.join(','));
  assert.equal(statuses.filter((status) => status === 429).length, 8, statuses.join(','));
  await driver.as(request(app).post('/api/provider/commission/confirm-code')).send({ code }).expect(429);
});

test('a right code gives its try back: four wrong, then the right one pays', async () => {
  const { driver } = await frozenDriverWithDue(4);
  const { code } = (await (await fullCode(driver.id)).req.expect(200)).body;
  const wrong = code === '00000000' ? '00000001' : '00000000';
  for (let i = 0; i < 4; i += 1) {
    await driver.as(request(app).post('/api/provider/commission/confirm-code')).send({ code: wrong }).expect(400);
  }
  await driver.as(request(app).post('/api/provider/commission/confirm-code')).send({ code }).expect(200);
  assert.equal((await fresh(driver.id)).commissionBilling.codeFailures, 0);
});

test('"paid" from the dashboard also unfreezes, restarts the cycle and cancels codes', async () => {
  const { driver } = await frozenDriverWithDue(6);
  const { code } = (await (await fullCode(driver.id)).req.expect(200)).body;

  await request(app).put(`/admin/commissions/pay/${driver.id}`).expect(200);
  const user = await fresh(driver.id);
  assert.equal(user.commissionBilling.frozenAt, null);
  assert.equal(user.isAvailable, true);
  assert.ok(new Date(user.commissionBilling.cycleEndsAt) > new Date());
  assert.ok((await PaymentCode.findOne({ driverId: driver.id }).lean()).cancelledAt);

  const late = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code }).expect(400);
  assert.equal(late.body.code, 'CODE_INVALID');
});

test('turning collection off lifts a freeze', async () => {
  const { driver } = await frozenDriverWithDue(2);
  await request(app).put(`/admin/drivers/${driver.id}/commission-billing`)
    .send({ enabled: false, cycleDays: 10 }).expect(200);
  const user = await fresh(driver.id);
  assert.equal(user.commissionBilling.frozenAt, null);
  assert.equal(user.isAvailable, true);
});

// Runs `meanwhile` right after the next order query is sent, before its
// result is used: the request under test then works on dues that another
// request has just changed.
function raceNextOrderRead(meanwhile) {
  const original = Order.find;
  Order.find = function patched(...args) {
    Order.find = original;
    const query = original.apply(this, args);
    const exec = query.exec.bind(query);
    query.exec = async (...rest) => {
      await meanwhile();
      return exec(...rest);
    };
    return query;
  };
}

test('"paid" clicked twice at the same moment records one payment and one invoice', async () => {
  const { driver } = await frozenDriverWithDue(6);

  raceNextOrderRead(() => request(app).put(`/admin/commissions/pay/${driver.id}`).expect(200));
  const late = await request(app).put(`/admin/commissions/pay/${driver.id}`).expect(409);
  assert.equal(late.body.code, 'COMMISSION_CHANGED');

  const payments = await CommissionPayment.find({ driverId: driver.id }).lean();
  assert.equal(payments.length, 1);
  assert.equal(payments[0].amount, 6);
  assert.equal(await DriverInvoice.countDocuments({ driverId: driver.id }), 1);
  assert.equal(await CommissionAction.countDocuments({ driverId: driver.id }), 1);
});

test('many "paid" requests together still record the payment once', async () => {
  const { driver } = await frozenDriverWithDue(7);

  const results = await Promise.all(
    Array.from({ length: 5 }, () => request(app).put(`/admin/commissions/pay/${driver.id}`)),
  );
  for (const res of results) assert.ok([200, 409].includes(res.status), String(res.status));

  const payments = await CommissionPayment.find({ driverId: driver.id }).lean();
  assert.equal(payments.length, 1);
  assert.equal(payments[0].amount, 7);
  assert.equal(await DriverInvoice.countDocuments({ driverId: driver.id }), 1);
});

test('a code confirmed while the dashboard records the payment counts it once', async () => {
  const { driver } = await frozenDriverWithDue(5);
  const { code } = (await (await fullCode(driver.id)).req.expect(200)).body;

  let paidAt;
  raceNextOrderRead(async () => {
    await request(app).put(`/admin/commissions/pay/${driver.id}`).expect(200);
    paidAt = (await fresh(driver.id)).commissionPaidAt;
  });
  const ok = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code }).expect(200);
  // The dashboard payment already covered the dues: the code only unfreezes.
  assert.equal(ok.body.amount, 0);
  assert.equal(ok.body.remaining, 0);

  const payments = await CommissionPayment.find({ driverId: driver.id }).lean();
  assert.equal(payments.length, 1);
  assert.equal(payments[0].method, 'manual_admin');
  assert.equal(await DriverInvoice.countDocuments({ driverId: driver.id }), 1);

  // The later dashboard payment time is kept, not moved back to the code's.
  const user = await fresh(driver.id);
  assert.equal(new Date(user.commissionPaidAt).getTime(), new Date(paidAt).getTime());
  assert.equal(user.commissionBilling.frozenAt, null);
  assert.equal(user.isAvailable, true);
});

test('billing changes reload the driver\'s home', () => {
  const { appEvents } = planLiveEffects({
    ns: { coll: 'users' },
    operationType: 'update',
    documentKey: { _id: 'abc' },
    updateDescription: { updatedFields: { 'commissionBilling.frozenAt': new Date() } },
  });
  assert.ok(appEvents.some((e) => e.room === 'user:abc' && e.event === 'earnings_changed'));
});

// Finding 8 (owner yes 2026-12-04): undo and reset put back exactly what
// they changed, never a later change, and reset leaves untouched drivers be.

test('undoing a "paid" freezes the driver again, with the old cycle, and tells them', async () => {
  const { driver } = await frozenDriverWithDue(6);
  const before = (await fresh(driver.id)).commissionBilling;

  const paid = await request(app).put(`/admin/commissions/pay/${driver.id}`).expect(200);
  assert.equal((await fresh(driver.id)).commissionBilling.frozenAt, null);
  await User.updateOne({ _id: driver.id }, { $set: { isAvailable: true } });

  await request(app).post(`/admin/commissions/undo/${paid.body.action.id}`).expect(200);
  const user = await fresh(driver.id);
  assert.equal(String(user.commissionBilling.frozenAt), String(before.frozenAt));
  assert.equal(String(user.commissionBilling.cycleEndsAt), String(before.cycleEndsAt));
  assert.equal(String(user.commissionBilling.graceEndsAt), String(before.graceEndsAt));
  assert.equal(user.isAvailable, false, 'frozen again: not available');
  assert.equal(user.commissionBilling.availableAtFreeze, true);
  const notice = await Notification.findOne({ userId: driver.id, type: 'commission_frozen' })
    .sort({ createdAt: -1 }).lean();
  assert.match(notice.body, /6\.00 ₪/);

  // And it is still frozen after the next sweep.
  await billing.runBillingSweep();
  assert.ok((await fresh(driver.id)).commissionBilling.frozenAt);
});

test('undoing a code payment of a driver who was not frozen puts the old cycle back', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const t0 = new Date(Date.now() - 5 * DAY);
  await commissionOrder(customer, driver, 4, new Date(t0.getTime() + DAY));
  await billing.configureBilling(driver.id, { enabled: true, cycleDays: 10 }, t0);
  const before = (await fresh(driver.id)).commissionBilling;

  const { code } = (await (await fullCode(driver.id)).req.expect(200)).body;
  await driver.as(request(app).post('/api/provider/commission/confirm-code')).send({ code }).expect(200);
  assert.notEqual(String((await fresh(driver.id)).commissionBilling.cycleEndsAt), String(before.cycleEndsAt));

  const record = await PaymentCode.findOne({ driverId: driver.id }).lean();
  await request(app).post(`/admin/commissions/undo/${record.actionId}`).expect(200);
  const user = await fresh(driver.id);
  assert.equal(String(user.commissionBilling.cycleEndsAt), String(before.cycleEndsAt));
  assert.equal(user.commissionBilling.frozenAt, null);
  assert.equal(user.isAvailable, true);
});

test('undo is refused once the amount due was changed by hand after the operation', async () => {
  const { driver } = await frozenDriverWithDue(5);
  const paid = await request(app).put(`/admin/commissions/pay/${driver.id}`).expect(200);
  // What the driver edit form writes for "عمولة المنصة المستحقة: 20".
  await User.updateOne({ _id: driver.id }, { $set: { commissionAdjustment: 20 } });

  const undo = await request(app).post(`/admin/commissions/undo/${paid.body.action.id}`).expect(409);
  assert.match(undo.body.message, /تعديل يدوي/);
  const user = await fresh(driver.id);
  assert.equal(user.commissionAdjustment, 20, 'the manual change is kept');
  assert.equal(user.commissionPaid, true);
  assert.equal(await CommissionPayment.countDocuments({ driverId: driver.id }), 1);
  assert.equal((await CommissionAction.findById(paid.body.action.id).lean()).undoneAt, null);
});

test('"reset all" leaves drivers who owe nothing, and their cycle, as they are', async () => {
  const customer = await account('customer');
  const owing = await account('provider');
  const clear = await account('provider');
  const t0 = new Date(Date.now() - 5 * DAY);
  await commissionOrder(customer, owing, 3, new Date(t0.getTime() + DAY));
  await billing.configureBilling(clear.id, { enabled: true, cycleDays: 10 }, t0);
  const before = await fresh(clear.id);

  const all = await request(app).put('/admin/commissions/reset-all').expect(200);
  assert.equal(all.body.drivers, 1);
  assert.equal(all.body.amount, 3);

  const after = await fresh(clear.id);
  assert.equal(String(after.commissionBilling.cycleStartedAt), String(before.commissionBilling.cycleStartedAt));
  assert.equal(String(after.commissionBilling.cycleEndsAt), String(before.commissionBilling.cycleEndsAt));
  assert.equal(after.commissionResetAt, null);
});

test('a reset that meets a payment made at the same moment changes nothing', async () => {
  const { driver } = await frozenDriverWithDue(5);
  // The driver's code payment lands while the reset is reading the orders.
  const originalFind = Order.find;
  Order.find = function find(...args) {
    Order.find = originalFind;
    const query = originalFind.apply(this, args);
    return {
      lean: async () => {
        const rows = await query.lean();
        await User.updateOne({ _id: driver.id }, { $set: { commissionPaid: true, commissionPaidAt: new Date() } });
        return rows;
      },
    };
  };
  try {
    const reset = await request(app).put(`/admin/commissions/reset/${driver.id}`).expect(409);
    assert.equal(reset.body.code, 'COMMISSION_CHANGED');
  } finally {
    Order.find = originalFind;
  }
  const order = await Order.findOne({ providerId: driver.id }).lean();
  assert.equal(order.platformCommission, 5, 'the commission is not also waived');
  assert.equal(order.commissionWaivedAt ?? null, null);
  assert.equal(await CommissionAction.countDocuments({ driverId: driver.id }), 0);
  assert.equal((await fresh(driver.id)).commissionResetAt, null);
});

// Owner request 2026-12-04: "تأكيد الدفع" for the amount the driver paid.
// Full: what is due now (filled in by the dashboard). Partial: a typed
// amount below it; a frozen or notified driver gets temporary days to pay
// the rest, after which the usual freeze comes back.
const DriverInvoiceModel = DriverInvoice;
const codeFor = (driverId, body) => request(app).post(`/admin/payment-confirmation/${driverId}/code`).send(body);
const confirm = (driver, code) => driver.as(request(app).post('/api/provider/commission/confirm-code')).send({ code });

test('a code is generated only for an amount the staff member gives, never above what is due', async () => {
  const { driver } = await frozenDriverWithDue(10);
  const opened = await request(app).get(`/admin/payment-confirmation/${driver.id}`).expect(200);
  assert.equal(opened.body.driver.commissionDue, 10);
  assert.equal(opened.body.driver.billing.stage, 'frozen');

  assert.match((await codeFor(driver.id, {}).expect(400)).body.error, /اكتب المبلغ/);
  assert.match((await codeFor(driver.id, { kind: 'other', amount: 10 }).expect(400)).body.error, /اختار: دفع كل اللي عليه/);
  assert.match((await codeFor(driver.id, { kind: 'full', amount: 8 }).expect(409)).body.error, /10\.00/);
  assert.match((await codeFor(driver.id, { kind: 'partial', amount: 12, graceDays: 3 }).expect(409)).body.error, /أكبر من اللي على السائق/);
  assert.match((await codeFor(driver.id, { kind: 'partial', amount: 10, graceDays: 3 }).expect(400)).body.error, /كل اللي عليه/);
  assert.match((await codeFor(driver.id, { kind: 'partial', amount: 6 }).expect(400)).body.error, /أيام السداد/);
  assert.match((await codeFor(driver.id, { kind: 'partial', amount: 6, graceDays: 31 }).expect(400)).body.error, /أيام السداد/);
  assert.match((await codeFor(driver.id, { kind: 'partial', amount: 6.123, graceDays: 3 }).expect(400)).body.error, /منزلتين/);
  assert.equal(await PaymentCode.countDocuments({ driverId: driver.id }), 0);

  const full = await codeFor(driver.id, { kind: 'full', amount: 10 }).expect(200);
  assert.deepEqual([full.body.kind, full.body.amount, full.body.remaining], ['full', 10, 0]);

  // The window's own route is guarded like the rest of the page.
  const { ruleFor } = require('../src/services/adminPermissions');
  assert.equal(ruleFor('GET', `/admin/payment-confirmation/${driver.id}`).rule.permission, 'paymentCodes.generate');
  assert.equal(ruleFor('GET', '/admin/payment-confirmation/driver?id=1').rule.action, 'البحث عن سائق لتأكيد الدفع');
});

test('a partial payment unfreezes for the chosen days, then the freeze comes back; the rest is paid in full', async () => {
  const { driver } = await frozenDriverWithDue(10);
  // The account is older than its orders (the invoices start from it).
  await User.collection.updateOne({ _id: driver.id }, { $set: { createdAt: new Date(Date.now() - 60 * DAY) } });
  const before = await fresh(driver.id);
  const partial = await codeFor(driver.id, { kind: 'partial', amount: 6, graceDays: 5 }).expect(200);
  assert.deepEqual([partial.body.kind, partial.body.amount, partial.body.graceDays, partial.body.remaining], ['partial', 6, 5, 4]);

  const started = Date.now();
  const paid = await confirm(driver, partial.body.code).expect(200);
  assert.equal(paid.body.partial, true);
  assert.equal(paid.body.amount, 6);
  assert.equal(paid.body.remaining, 4);
  assert.equal(paid.body.unfrozen, true);
  assert.equal(paid.body.billing.stage, 'grace');

  let user = await fresh(driver.id);
  assert.equal(user.commissionBilling.frozenAt, null);
  assert.equal(user.isAvailable, true, 'available again, as when frozen');
  const payBy = new Date(user.commissionBilling.graceEndsAt).getTime();
  assert.ok(Math.abs(payBy - (started + 5 * DAY)) < 60 * 1000, 'five days from the confirmation');
  assert.equal(String(user.commissionBilling.cycleEndsAt), String(before.commissionBilling.cycleEndsAt), 'the cycle is kept');
  assert.equal(user.commissionAdjustment, -6);
  assert.equal(user.commissionPaidAt, null);
  const payment = await CommissionPayment.findOne({ driverId: driver.id }).lean();
  assert.deepEqual([payment.amount, payment.method], [6, 'driver_code_partial']);
  const invoice = await DriverInvoiceModel.findOne({ driverId: driver.id }).lean();
  assert.deepEqual([invoice.partial, invoice.paidAmount, invoice.remaining, invoice.totalDue], [true, 6, 4, 10]);
  const note = await Notification.findOne({ userId: driver.id, type: 'commission_confirmed' }).lean();
  assert.match(note.body, /6\.00 ₪/);
  assert.match(note.body, /المتبقي عليك 4\.00 ₪/);
  const opened = await request(app).get(`/admin/payment-confirmation/${driver.id}`).expect(200);
  assert.equal(opened.body.driver.commissionDue, 4);

  // Days over, the rest unpaid: frozen again.
  await billing.runBillingSweep({ now: new Date(payBy - 60 * 1000) });
  assert.equal((await fresh(driver.id)).commissionBilling.frozenAt, null);
  await billing.runBillingSweep({ now: new Date(payBy + 1000) });
  user = await fresh(driver.id);
  assert.ok(user.commissionBilling.frozenAt);
  assert.equal(user.isAvailable, false);

  // The rest, in full: unfrozen with a new cycle; the invoice counts the partial payment.
  const rest = await codeFor(driver.id, { kind: 'full', amount: 4 }).expect(200);
  const settled = await confirm(driver, rest.body.code).expect(200);
  assert.equal(settled.body.amount, 4);
  assert.equal(settled.body.remaining, 0);
  user = await fresh(driver.id);
  assert.equal(user.commissionBilling.frozenAt, null);
  assert.equal(user.commissionAdjustment, 0);
  const last = await DriverInvoiceModel.findOne({ driverId: driver.id, partial: false }).lean();
  assert.deepEqual([last.commission, last.partialPaid, last.adjustment, last.totalDue, last.paidAmount, last.remaining],
    [10, 6, 0, 4, 4, 0]);
  const opened2 = await request(app).get(`/admin/payment-confirmation/${driver.id}`).expect(200);
  assert.equal(opened2.body.driver.commissionDue, 0);
});

test('a partial payment of a driver mid-cycle needs no days and leaves the cycle; undo puts it back', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const t0 = new Date(Date.now() - 2 * DAY);
  await commissionOrder(customer, driver, 9, new Date(t0.getTime() + DAY));
  await billing.configureBilling(driver.id, { enabled: true, cycleDays: 10 }, t0);
  const before = await fresh(driver.id);

  const partial = await codeFor(driver.id, { kind: 'partial', amount: 5 }).expect(200);
  assert.equal(partial.body.graceDays, null);
  await confirm(driver, partial.body.code).expect(200);
  let user = await fresh(driver.id);
  assert.equal(String(user.commissionBilling.cycleEndsAt), String(before.commissionBilling.cycleEndsAt));
  assert.equal(user.commissionBilling.graceEndsAt, null);
  assert.equal((await request(app).get(`/admin/payment-confirmation/${driver.id}`)).body.driver.commissionDue, 4);

  const record = await PaymentCode.findOne({ driverId: driver.id }).lean();
  assert.equal(record.paidAmount, 5);
  await request(app).post(`/admin/commissions/undo/${record.actionId}`).expect(200);
  user = await fresh(driver.id);
  assert.equal(user.commissionAdjustment, 0);
  assert.equal((await request(app).get(`/admin/payment-confirmation/${driver.id}`)).body.driver.commissionDue, 9);
  assert.equal(await CommissionPayment.countDocuments({ driverId: driver.id }), 0);
  assert.ok((await DriverInvoiceModel.findOne({ driverId: driver.id }).lean()).voidedAt);
});

// 2026-12-18 audit: the insurance he collects after the code was made is not
// wiped by the code; it stays owed for next time.
test('a code settles the insurance owed when it was made; what he collects after stays owed', async () => {
  const InsuranceEntry = require('../src/models/InsuranceEntry');
  const { customer, driver } = await frozenDriverWithDue(5);
  await User.updateOne({ _id: driver.id }, { $set: { insuranceDue: 3 } });
  await InsuranceEntry.create({ accountId: driver.id, role: 'provider', kind: 'collected', amount: 3, note: 'x', at: new Date(Date.now() - 60000) });
  const generated = await (await fullCode(driver.id)).req.expect(200);

  // After the code: one more order with 1 ₪ insurance and a 2 ₪ debt he took.
  await commissionOrder(customer, driver, 2, new Date(Date.now() + 1000));
  await User.updateOne({ _id: driver.id }, { $inc: { insuranceDue: 3 } });
  await InsuranceEntry.create({ accountId: driver.id, role: 'provider', kind: 'collected', amount: 3, note: 'y', at: new Date(Date.now() + 1000) });

  const ok = await driver.as(request(app).post('/api/provider/commission/confirm-code'))
    .send({ code: generated.body.code }).expect(200);
  assert.equal(ok.body.amount, 8, 'the commission and the insurance of the code\'s time');
  const user = await fresh(driver.id);
  assert.equal(user.insuranceDue, 3, 'the insurance collected after the code stays owed');
  assert.equal(ok.body.remaining, 5, 'the later commission and insurance');
});
