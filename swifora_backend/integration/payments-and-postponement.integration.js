// The owner, 2026-12-24: a payment recorded by hand, whole or a part, with
// how it came and a note, from a driver or a store; and «أجّل التجميد» for one
// account. Real routes, permission gate and owner approvals, in-memory MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-postponement';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-postponement';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-postponement';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreInvoice = require('../src/models/StoreInvoice');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionAction = require('../src/models/CommissionAction');
const CommissionSetting = require('../src/models/CommissionSetting');
const DriverInvoice = require('../src/models/DriverInvoice');
const PaymentCode = require('../src/models/PaymentCode');
const AccountActivity = require('../src/models/AccountActivity');
const Notification = require('../src/models/Notification');
const StaffRequest = require('../src/models/StaffRequest');
const PaidCounter = require('../src/models/PaidCounter');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const billing = require('../src/services/commissionBilling');
const stores = require('../src/services/storeBilling');
const { buildStatement } = require('../src/services/accountStatement');
const { cancelPostponement, postponeFreeze } = require('../src/services/freezePostponement');

const MODELS = [User, Order, Store, StoreBillingEntry, StoreInvoice, CommissionPayment, CommissionAction, CommissionSetting,
  DriverInvoice, PaymentCode, AccountActivity, Notification, StaffRequest, PaidCounter];
const DAY = 24 * 60 * 60 * 1000;
const OWNER = { id: new mongoose.Types.ObjectId().toString(), fullName: 'صاحب المنصة', isOwner: true, permissions: [] };
const STAFF = {
  id: new mongoose.Types.ObjectId().toString(), fullName: 'موظفة الحسابات', isOwner: false,
  permissions: ['commissions.view', 'storeBilling.view', 'storeBilling.pay', 'drivers.view'],
};
const REASON = 'دفع كاش للمكتب اليوم والوصل معي';
const at = (text) => new Date(text);
const iso = (date) => (date ? new Date(date).toISOString() : null);

// January 2027 in Palestine ends on the 31st at 22:00 UTC.
const JAN = at('2026-12-31T22:00:00Z');
const JAN_END = at('2027-01-31T22:00:00Z');
const WARNING = at('2027-01-28T22:05:00Z');
const DAY1 = at('2027-01-31T22:05:00Z');

let replSet;
let app;
let admin;
before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_postponement'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
  app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.session = { admin: { id: admin.id, role: 'admin' } };
    req.adminUser = admin;
    next();
  });
  for (const [mount, file] of [['commissions', 'adminCommissions'], ['drivers', 'adminDrivers'], ['stores', 'adminStores'], ['staff-requests', 'adminStaffRequests']]) {
    app.use(`/admin/${mount}`, requireAdminPermission, require(`../src/routes/${file}`));
  }
});
after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});
beforeEach(async () => {
  admin = OWNER;
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 1, vatPercent: 0, subscriptionAmount: 310 });
});

let n = 0;
const running = (extra = {}) => ({ enabled: true, cycleDays: 30, cycleStartedAt: new Date(Date.now() - 20 * DAY), cycleEndsAt: new Date(Date.now() + 10 * DAY), ...extra });
const january = (extra = {}) => ({ enabled: true, cycleDays: 30, cycleStartedAt: JAN, cycleEndsAt: JAN_END, ...extra });
const account = (role, extra) => {
  n += 1;
  return User.create({
    fullName: role === 'store' ? 'صاحب متجر' : `سائق ${n}`, email: `p${n}@post.example.test`, password: 'x', role, status: 'active',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', publicId: String(56000 + n), ...extra,
  });
};
const order = (id, commission, when = new Date(Date.now() - DAY)) => Order.create({
  customerId: new mongoose.Types.ObjectId(), providerId: id, type: 'product', description: 'خبز', phone: '0590000001',
  location: 'الشارع', status: 'completed', price: 50, platformCommission: commission,
  acceptedAt: when, commissionBookedAt: when, completedAt: when, createdAt: when,
});
async function driver(owes, commissionBilling = running(), when = undefined) {
  const user = await account('provider', { isAvailable: true, commissionBilling });
  if (owes) await order(user._id, owes, when);
  return user;
}
async function store(owes, fields = running(), when = new Date(Date.now() - DAY)) {
  const user = await account('store');
  const shop = await Store.create({
    userId: user._id, name: 'متجر التجربة', sectionId: new mongoose.Types.ObjectId(), phone: '0599123456', open: true,
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', location: { lat: 31.9, lng: 35.2 },
    billing: { plan: 'commission', commissionType: 'fixed', commissionValue: 1, ...fields },
  });
  if (owes) await StoreBillingEntry.create({ storeId: shop._id, kind: 'adjustment', amount: owes, at: when, note: 'اختبار' });
  return shop;
}
const stateOf = async (id) => (await User.findById(id).lean()).commissionBilling;
const billingOf = async (id) => (await Store.findById(id).lean()).billing;
const pay = (who, body) => request(app).put(`/admin/commissions/pay/${who._id}`).send(body);
const rowOf = async (who) => (await request(app).get('/admin/commissions').expect(200)).body.driverRows
  .find((row) => String(row._id) === String(who._id));
const postpone = (kind, who, body) => request(app).put(`/admin/${kind}/${who._id}/freeze-postponement`).send(body);

test('driver: a part payment by hand: the rest stays on him, with how it came, the note, the invoice and the undo', async () => {
  const d = await driver(20);
  const code = await billing.generatePaymentCode(d._id, { amount: 20 });
  const res = await pay(d, { kind: 'partial', amount: 12, due: 20, payVia: 'cash', note: '  سلّمها   للمكتب ' }).expect(200);
  assert.equal(res.body.success, true, res.text);
  assert.deepEqual([res.body.amount, res.body.remaining], [12, 8]);
  assert.match(res.body.message, /انسجّلت دفعة 12\.00 ₪ .* كاش · سلّمها للمكتب، وبقي عليه 8\.00 ₪/);

  const payment = await CommissionPayment.findOne({ driverId: d._id }).lean();
  assert.deepEqual([payment.amount, payment.method, payment.payVia, payment.note], [12, 'manual_admin_partial', 'cash', 'سلّمها للمكتب']);
  const invoice = await DriverInvoice.findOne({ driverId: d._id }).lean();
  // The apps know this method; the way it came is beside it.
  assert.deepEqual([invoice.paidAmount, invoice.method, invoice.payVia], [12, 'manual_admin', 'cash']);
  const row = await rowOf(d);
  assert.equal(row.commission, 8);
  assert.deepEqual([row.lastAction.amount, row.lastAction.payVia, row.lastAction.note], [12, 'cash', 'سلّمها للمكتب']);
  // The code made for the same money no longer works.
  assert.equal((await billing.confirmPaymentCode({ driverId: String(d._id), code: code.code })).ok, false);

  const statement = JSON.stringify(await buildStatement(await User.findById(d._id).lean()));
  assert.match(statement, /كاش · سلّمها للمكتب/);
  assert.match(statement, /دفعة جزئية من لوحة التحكم/);
  const file = (await request(app).get(`/admin/drivers/search?id=${d._id}`).expect(200)).body.driver;
  assert.equal(file.financial.payments[0].payVia, 'cash');

  await request(app).post(`/admin/commissions/undo/${row.lastAction.id}`).expect(200);
  assert.equal((await rowOf(d)).commission, 20);
  assert.equal(await CommissionPayment.countDocuments({ driverId: d._id }), 0);
});

test('driver: a second press of the same payment pays nothing, together or later', async () => {
  const d = await driver(20);
  const body = { kind: 'partial', amount: 12, due: 20, payVia: 'transfer' };
  const both = await Promise.all([pay(d, body), pay(d, body)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  await pay(d, body).expect(409);
  assert.equal((await rowOf(d)).commission, 8);
  assert.equal(await CommissionPayment.countDocuments(), 1);
  // The whole of it, against what the page showed before: refused too.
  await pay(d, { kind: 'full', due: 20 }).expect(409);
  await pay(d, { kind: 'full', due: 8, payVia: 'wallet' }).expect(200);
  assert.equal((await rowOf(d)).commission, 0);
  // As an older page sends it: nothing is due, nothing is recorded.
  await pay(d, {}).expect(200);
  assert.equal(await CommissionPayment.countDocuments(), 2);
});

test('driver: the full payment as before without any of it', async () => {
  const d = await driver(10);
  const res = await request(app).put(`/admin/commissions/pay/${d._id}`).expect(200);
  assert.equal(res.body.success, true, res.text);
  const payment = await CommissionPayment.findOne().lean();
  assert.deepEqual([payment.method, payment.payVia, payment.note], ['manual_admin', '', 'تم تأكيد الدفع من لوحة التحكم']);
});

test('driver: frozen, a part payment needs days for the rest and opens him until then, like a code', async () => {
  const frozen = running({ graceEndsAt: new Date(Date.now() - DAY), frozenAt: new Date(Date.now() - DAY), availableAtFreeze: true });
  const byHand = await driver(20, frozen);
  const byCode = await driver(20, frozen);
  assert.match((await pay(byHand, { kind: 'partial', amount: 5, due: 20 }).expect(400)).body.message, /أيام/);
  const res = await pay(byHand, { kind: 'partial', amount: 5, due: 20, graceDays: 4 }).expect(200);
  assert.ok(res.body.payBy);
  const code = await billing.generatePaymentCode(byCode._id, { amount: 5, kind: 'partial', graceDays: 4 });
  await billing.confirmPaymentCode({ driverId: String(byCode._id), code: code.code });
  const [a, b] = [await stateOf(byHand._id), await stateOf(byCode._id)];
  assert.equal(a.frozenAt, null);
  assert.equal(b.frozenAt, null);
  assert.ok(Math.abs(a.graceEndsAt - b.graceEndsAt) < 60 * 1000);
});

test('driver: wrong amounts, ways and notes are refused', async () => {
  const d = await driver(20);
  for (const body of [
    { kind: 'partial', amount: 0, due: 20 }, { kind: 'partial', amount: 'x', due: 20 },
    { kind: 'partial', amount: 5 }, { kind: 'full', payVia: 'card' }, { kind: 'full', note: 'x'.repeat(301) }, { kind: 'full', note: 5 },
  ]) await pay(d, body).expect(400);
  assert.match((await pay(d, { kind: 'partial', amount: 21, due: 20 }).expect(409)).body.message, /أكبر|أكثر/);
  assert.equal(await CommissionPayment.countDocuments(), 0);
});

async function approved(body) {
  admin = STAFF;
  const asked = await request(app).post('/admin/staff-requests').send({ ...body, reason: REASON });
  assert.equal(asked.status, 200, asked.text);
  admin = OWNER;
  await request(app).post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  admin = STAFF;
  return asked.body.request;
}

test('a staff member: the owner approves that exact payment, once', async () => {
  const d = await driver(20);
  admin = STAFF;
  const body = { kind: 'partial', amount: 12, due: 20, payVia: 'cash', note: 'وصل 7' };
  await pay(d, body).expect(403);
  const asked = await approved({ kind: 'commissionPay', targetId: String(d._id), payKind: 'partial', amount: 12, payVia: 'cash', note: 'وصل 7' });
  assert.match(asked.summary, /دفعة 12(\.00)? ₪ \(كاش · وصل 7\)/);
  await pay(d, { ...body, amount: 13 }).expect(403);
  await pay(d, { ...body, payVia: 'transfer' }).expect(403);
  await pay(d, { kind: 'full', due: 20 }).expect(403);
  await pay(d, body).expect(200);
  await pay(d, { ...body, due: 8, amount: 5 }).expect(403);
  assert.equal(await CommissionPayment.countDocuments(), 1);
});

test('a staff approval given before the ways were kept still works for its full payment', async () => {
  const d = await driver(20);
  const asked = await approved({ kind: 'commissionPay', targetId: String(d._id) });
  await StaffRequest.collection.updateOne({ _id: new mongoose.Types.ObjectId(asked.id) }, { $set: { details: { amount: 20 } } });
  await pay(d, { kind: 'full', due: 20, payVia: 'cash' }).expect(200);
});

test('store: how the payment came and its note, the double press, the undo figures and what the store sees', async () => {
  const s = await store(30);
  const url = `/admin/stores/${s._id}/billing/payments`;
  const body = { kind: 'partial', amount: 10, due: 30, payVia: 'wallet', note: 'حوّلها ابنه' };
  const both = await Promise.all([request(app).post(url).send(body), request(app).post(url).send(body)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  await request(app).post(url).send({ ...body, payVia: 'gold', due: 20 }).expect(400);
  assert.equal(await stores.balanceOf(s._id), 20);
  const team = (await request(app).get(`/admin/stores/${s._id}/billing`).expect(200)).body.billing;
  const line = team.entries.find((entry) => entry.kind === 'payment');
  assert.deepEqual([line.amount, line.payVia, line.note], [-10, 'wallet', 'حوّلها ابنه']);
  assert.equal((await StoreInvoice.findOne().lean()).payVia, 'wallet');
  // The note is the team's: the store's own screen does not get it.
  const own = await stores.billingSummary(await Store.findById(s._id));
  assert.equal(own.entries.find((entry) => entry.kind === 'payment').note, '');
  assert.equal('postponed' in own, false);

  // A staff member: approved with the way it came.
  await approved({ kind: 'storePay', targetId: String(s._id), payKind: 'full', payVia: 'cash', note: 'كاش' });
  await request(app).post(url).send({ kind: 'full', due: 20, payVia: 'transfer', note: 'كاش' }).expect(403);
  await request(app).post(url).send({ kind: 'full', due: 20, payVia: 'cash', note: 'كاش' }).expect(200);
  assert.equal(await stores.balanceOf(s._id), 0);
});

test('store: its file tells of the postponement only who may see its account with the platform', async () => {
  const s = await store(30, running({ graceEndsAt: new Date(Date.now() + DAY), dueSince: new Date() }));
  await postpone('stores', s, { days: 5 }).expect(200);
  const postponedFor = async (who) => {
    admin = who;
    return (await request(app).get(`/admin/stores/${s._id}`).expect(200)).body.store.freezePostponed;
  };
  const staff = (...permissions) => ({ ...STAFF, permissions });
  assert.equal((await postponedFor(OWNER)).by, 'صاحب المنصة');
  assert.equal((await postponedFor(staff('stores.view', 'storeBilling.view'))).by, 'صاحب المنصة');
  assert.equal(await postponedFor(staff('stores.view')), null, 'it would tell that the store owes');
});

for (const kind of ['drivers', 'stores']) {
  const isDriver = kind === 'drivers';
  const make = (owes, fields, when) => (isDriver ? driver(owes, fields, when) : store(owes, fields, when));
  const state = (id) => (isDriver ? stateOf(id) : billingOf(id));
  const sweep = (now) => (isDriver ? billing.runBillingSweep({ now }) : stores.runStoreBillingSweep({ now }));
  const JAN_10 = at('2027-01-10T10:00:00Z');

  test(`${kind}: put off in the warning: not frozen on day 1, frozen when the chosen day passes`, async () => {
    const who = await make(5, january(), JAN_10);
    const other = await make(5, january(), JAN_10);
    await sweep(WARNING);
    const now = at('2027-01-29T10:00:00Z');
    const result = await postponeFreeze(kind, who._id, 7, { admin: OWNER, now });
    assert.equal(iso(result.until), '2027-02-05T10:00:00.000Z');
    const put = await state(who._id);
    assert.equal(iso(put.graceEndsAt), '2027-02-05T10:00:00.000Z');
    assert.equal(iso(put.postponedFrom), iso(JAN_END));
    assert.equal(put.postponedByName, 'صاحب المنصة');
    const notice = await Notification.findOne({ userId: isDriver ? who._id : who.userId }).sort({ _id: -1 }).lean();
    assert.match(notice.body, /تأجّل موعد دفع مستحقات المنصة لحد .*5 (فبراير|شباط)/);

    await sweep(DAY1);
    assert.equal((await state(who._id)).frozenAt, null);
    assert.ok((await state(other._id)).frozenAt, 'the general rule is as it was');
    await sweep(at('2027-02-05T10:05:00Z'));
    assert.ok((await state(who._id)).frozenAt, 'then the normal rule');
  });

  test(`${kind}: put off before the warning: he is warned with the new day`, async () => {
    const who = await make(5, january(), JAN_10);
    await postponeFreeze(kind, who._id, 20, { admin: OWNER, now: at('2027-01-20T10:00:00Z') });
    assert.equal((await state(who._id)).graceEndsAt, null);
    await sweep(WARNING);
    assert.equal(iso((await state(who._id)).graceEndsAt), '2027-02-09T10:00:00.000Z');
    await sweep(DAY1);
    assert.equal((await state(who._id)).frozenAt, null);
    await sweep(at('2027-02-09T10:05:00Z'));
    assert.ok((await state(who._id)).frozenAt);
  });

  test(`${kind}: frozen for his dues, he opens again; cancelled, he is frozen by the next sweep`, async () => {
    const who = await make(5, january(), JAN_10);
    await sweep(WARNING);
    await sweep(DAY1);
    assert.ok((await state(who._id)).frozenAt);
    const now = at('2027-02-02T10:00:00Z');
    const result = await postponeFreeze(kind, who._id, 3, { admin: OWNER, now });
    assert.equal(result.unfrozen, true);
    assert.equal((await state(who._id)).frozenAt, null);
    if (isDriver) assert.equal((await User.findById(who._id).lean()).isAvailable, true, 'as he was before the freeze');

    const cancelled = await cancelPostponement(kind, who._id, { admin: OWNER, now: at('2027-02-03T10:00:00Z') });
    assert.equal(cancelled.freezesNow, true);
    await assert.rejects(cancelPostponement(kind, who._id, { admin: OWNER, now: at('2027-02-03T10:00:01Z') }), /ما في تأجيل/);
    await sweep(at('2027-02-03T10:05:00Z'));
    assert.ok((await state(who._id)).frozenAt);
  });

  test(`${kind}: cancelled before the first day comes: that day is back`, async () => {
    const who = await make(5, january(), JAN_10);
    await sweep(WARNING);
    await postponeFreeze(kind, who._id, 10, { admin: OWNER, now: at('2027-01-29T10:00:00Z') });
    // Changed to another day: the first one is still remembered.
    await postponeFreeze(kind, who._id, 12, { admin: OWNER, now: at('2027-01-29T11:00:00Z') });
    await cancelPostponement(kind, who._id, { admin: OWNER, now: at('2027-01-30T10:00:00Z') });
    const back = await state(who._id);
    assert.equal(iso(back.graceEndsAt), iso(JAN_END));
    assert.equal(back.postponedUntil, null);
    await sweep(DAY1);
    assert.ok((await state(who._id)).frozenAt);
  });

  test(`${kind}: a day put off to may be made nearer, not nearer than the account's own`, async () => {
    const who = await make(5, january(), JAN_10);
    await sweep(WARNING);
    const now = at('2027-01-29T10:00:00Z');
    await postponeFreeze(kind, who._id, 30, { admin: OWNER, now });
    await postponeFreeze(kind, who._id, 5, { admin: OWNER, now: at('2027-01-29T11:00:00Z') });
    const put = await state(who._id);
    assert.equal(iso(put.graceEndsAt), '2027-02-03T11:00:00.000Z');
    assert.equal(iso(put.postponedFrom), iso(JAN_END), 'his own day is still remembered');
    await assert.rejects(postponeFreeze(kind, who._id, 1, { admin: OWNER, now: at('2027-01-29T12:00:00Z') }), /معه أصلاً وقت/);
    await sweep(at('2027-02-03T11:05:00Z'));
    assert.ok((await state(who._id)).frozenAt);
  });

  for (const when of ['before the warning', 'in the warning']) {
    test(`${kind}: on the subscription, a part payment ${when} keeps the day that was put off to`, async () => {
      const plan = isDriver
        ? { commissionPlan: 'subscription', commissionBilling: january() }
        : { plan: 'subscription', subscriptionAmount: 310, commissionType: null, commissionValue: 0 };
      const who = isDriver ? await account('provider', { isAvailable: true, ...plan }) : await store(0, january(plan));
      const started = at('2027-01-02T10:00:00Z');
      await (isDriver ? billing.chargeSubscription(who._id, started) : stores.chargeStoreSubscription(who._id, { now: started }));
      const late = when === 'in the warning';
      if (late) await sweep(WARNING);
      const now = at(late ? '2027-01-29T10:00:00Z' : '2027-01-20T10:00:00Z');
      const { until } = await postponeFreeze(kind, who._id, 20, { admin: OWNER, now });
      const paid = { amount: 100, due: 310, graceDays: 2, now: new Date(now.getTime() + 60 * 60 * 1000) };
      const result = await (isDriver
        ? billing.recordPartialPayment(who._id, paid)
        : stores.recordStorePayment({ storeId: who._id, method: 'manual_admin', ...paid }));
      assert.equal(result.remaining, 210);
      assert.equal(iso((await state(who._id)).postponedUntil), iso(until));
      await sweep(at('2027-01-29T12:00:00Z'));
      assert.equal(iso((await state(who._id)).graceEndsAt), iso(until), 'warned with that day');
      await sweep(DAY1);
      assert.equal((await state(who._id)).frozenAt, null, 'not frozen before it');
      await sweep(new Date(until.getTime() + 60 * 1000));
      assert.ok((await state(who._id)).frozenAt);
    });
  }

  test(`${kind}: collection turned off forgets the postponement`, async () => {
    const who = await make(5, running({ graceEndsAt: new Date(Date.now() + DAY) }));
    await postpone(kind, who, { days: 5 }).expect(200);
    await (isDriver
      ? billing.configureBilling(who._id, { enabled: false, cycleDays: 30 })
      : stores.configureStoreBilling(who._id, { plan: 'commission', commissionType: 'fixed', commissionValue: 1, enabled: false }));
    const off = await state(who._id);
    assert.deepEqual([off.postponedUntil, off.graceEndsAt], [null, null]);
    if (isDriver) assert.equal((await rowOf(who)).collecting, false);
  });

  test(`${kind}: the route: who, until when, wrong input, nothing owed, and a day already given`, async () => {
    const late = { graceEndsAt: new Date(Date.now() + 2 * DAY), dueSince: new Date() };
    const who = await make(5, running({ cycleEndsAt: new Date(Date.now() + 2 * DAY), ...late }));
    for (const body of [{ days: 0 }, { days: 31 }, { days: 1.5 }, {}, { mode: 'forever', days: 3 }]) await postpone(kind, who, body).expect(400);
    assert.match((await postpone(kind, who, { days: 1 }).expect(409)).body.message, /معه أصلاً وقت/);
    const both = await Promise.all([postpone(kind, who, { days: 5 }), postpone(kind, who, { days: 5 })]);
    assert.deepEqual(both.map((res) => res.status).sort(), [200, 409], 'a double press puts it off once');
    const list = isDriver
      ? (await rowOf(who)).postponed
      : (await request(app).get('/admin/stores/billing').expect(200)).body.stores.find((row) => row.id === String(who._id)).postponed;
    assert.equal(list.by, 'صاحب المنصة');
    assert.ok(new Date(list.until) > new Date(Date.now() + 4 * DAY));
    await postpone(kind, who, { mode: 'cancel' }).expect(200);
    await postpone(kind, who, { mode: 'cancel' }).expect(409);

    const clean = await make(0);
    assert.match((await postpone(kind, clean, { days: 5 }).expect(409)).body.message, /ما عليه إشي/);
    const off = await make(5, { enabled: false });
    assert.match((await postpone(kind, off, { days: 5 }).expect(409)).body.message, /مش شغّال/);
    await postpone(kind, { _id: new mongoose.Types.ObjectId() }, { days: 5 }).expect(404);
  });

  test(`${kind}: a staff member asks the owner for that many days, once`, async () => {
    const who = await make(5, running({ graceEndsAt: new Date(Date.now() + DAY), dueSince: new Date() }));
    admin = STAFF;
    await postpone(kind, who, { days: 5 }).expect(403);
    const asked = await approved({ kind: isDriver ? 'driverPostpone' : 'storePostpone', targetId: String(who._id), mode: 'postpone', days: 5 });
    assert.match(asked.summary, /تأجيل تجميد .* 5 يوم/);
    await postpone(kind, who, { days: 6 }).expect(403);
    await postpone(kind, who, { days: 5 }).expect(200);
    await postpone(kind, who, { days: 5 }).expect(403);
    admin = { ...STAFF, permissions: [] };
    await postpone(kind, who, { days: 5 }).expect(403);
  });

  test(`${kind}: paying all ends it; a part payment never takes the day back`, async () => {
    const late = running({ graceEndsAt: new Date(Date.now() + DAY), dueSince: new Date() });
    const who = await make(20, late);
    await postpone(kind, who, { days: 20 }).expect(200);
    const until = (await state(who._id)).postponedUntil;
    const send = (body) => (isDriver ? pay(who, body) : request(app).post(`/admin/stores/${who._id}/billing/payments`).send(body));
    await send({ kind: 'partial', amount: 5, due: 20, graceDays: 2 }).expect(200);
    assert.equal(iso((await state(who._id)).graceEndsAt), iso(until));
    await send({ kind: 'full', due: 15 }).expect(200);
    const paid = await state(who._id);
    assert.deepEqual([paid.graceEndsAt, paid.postponedUntil], [null, null]);
  });
}

test('postponed while the account itself is frozen: nobody is told that it opened', async () => {
  const frozen = () => running({ frozenAt: new Date(Date.now() - DAY), graceEndsAt: new Date(Date.now() - DAY) });
  for (const [kind, make] of [['drivers', driver], ['stores', store]]) {
    for (const status of ['active', 'blocked']) {
      const who = await make(30, frozen());
      const userId = who.userId || who._id;
      await User.updateOne({ _id: userId }, { $set: { status } });
      const { body } = await postpone(kind, who, { days: 5 }).expect(200);
      const note = await Notification.findOne({ userId, title: 'تأجّل موعد الدفع' }).lean();
      const open = status === 'active';
      assert.equal(/فتحنا حسابك من جديد/.test(note.body), open, `${kind} ${status}`);
      assert.equal(/حسابك لسا مجمّد/.test(note.body), !open);
      assert.equal(/وانفتح حسابه/.test(body.message), open);
    }
  }
});
