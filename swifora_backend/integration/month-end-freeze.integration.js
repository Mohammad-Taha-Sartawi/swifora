// The owner, 2026-12-24: a driver or a store that owes is warned in the last
// 3 days of the calendar month and frozen on day 1 of the next one if it did
// not pay. Real services, in-memory MongoDB, fixed dates.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-month-end';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-month-end';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-month-end';

const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const DriverSubscriptionCharge = require('../src/models/DriverSubscriptionCharge');
const Notification = require('../src/models/Notification');
const PaymentCode = require('../src/models/PaymentCode');
const StorePaymentCode = require('../src/models/StorePaymentCode');
const CommissionSetting = require('../src/models/CommissionSetting');
const billing = require('../src/services/commissionBilling');
const stores = require('../src/services/storeBilling');
const { changeFreeMonth } = require('../src/services/freeMonth');
const { billingRestore } = require('../src/services/commissionActions');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const { lastMoment } = require('../src/services/billingMonth');

const MODELS = [User, Order, Store, StoreBillingEntry, DriverSubscriptionCharge, Notification, PaymentCode, StorePaymentCode, CommissionSetting];
const at = (text) => new Date(text);
const iso = (date) => (date ? new Date(date).toISOString() : null);

// January 2027 in Palestine (UTC+2): it ends on the 31st at 22:00 UTC.
const JAN = at('2026-12-31T22:00:00Z');
const JAN_END = at('2027-01-31T22:00:00Z');
const FEB_END = at('2027-02-28T22:00:00Z');
const MAR_END = at('2027-03-31T21:00:00Z');
const BEFORE_WARNING = at('2027-01-28T21:50:00Z');
const WARNING = at('2027-01-28T22:05:00Z');
const DAY1 = at('2027-01-31T22:05:00Z');

let replSet;
before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_month_end'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));
});
after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});
beforeEach(async () => {
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 1, vatPercent: 0, subscriptionAmount: 310 });
});

let n = 0;
const month = (extra = {}) => ({ enabled: true, cycleDays: 30, cycleStartedAt: JAN, cycleEndsAt: JAN_END, ...extra });
function driver(commissionBilling = month(), extra = {}) {
  n += 1;
  return User.create({
    fullName: 'سائق الشهر', email: `m${n}@month.example.test`, password: 'x', role: 'provider', status: 'active',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', publicId: String(50000 + n), isAvailable: true, commissionBilling, ...extra,
  });
}
async function store(fields = {}, extra = {}) {
  n += 1;
  const user = await User.create({
    fullName: 'صاحب متجر', email: `m${n}@month.example.test`, password: 'x', role: 'store', status: 'active',
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', publicId: String(50000 + n),
  });
  return Store.create({
    userId: user._id, name: 'متجر الشهر', sectionId: new mongoose.Types.ObjectId(), phone: '0599123456', open: true,
    governorate: 'رام الله والبيرة', area: 'Al-Bireh', location: { lat: 31.9, lng: 35.2 },
    billing: { plan: 'commission', commissionType: 'fixed', commissionValue: 1, ...month(), ...fields }, ...extra,
  });
}
const order = (id, commission, when) => Order.create({
  customerId: new mongoose.Types.ObjectId(), providerId: id, type: 'product', description: 'خبز', phone: '0590000001',
  location: 'الشارع', status: 'completed', price: 50, platformCommission: commission,
  acceptedAt: when, commissionBookedAt: when, completedAt: when, createdAt: when,
});
const owe = (id, amount, when) => StoreBillingEntry.create({ storeId: id, kind: 'adjustment', amount, at: when, note: 'اختبار' });
const stateOf = async (id) => (await User.findById(id).lean()).commissionBilling;
const storeOf = (id) => Store.findById(id).lean();
const sweep = (now) => billing.runBillingSweep({ now });
const sweepStores = (now) => stores.runStoreBillingSweep({ now });
async function pay(id, amount, now, extra = {}) {
  const made = await billing.generatePaymentCode(id, { amount, now, ...extra });
  assert.equal(made.ok, true, made.error);
  const used = await billing.confirmPaymentCode({ driverId: String(id), code: made.code, now });
  assert.equal(used.ok, true, used.error);
  return used;
}

test('driver: nothing before the last 3 days, warned in them each day, frozen on day 1', async () => {
  const d = await driver();
  await order(d._id, 5, at('2027-01-10T10:00:00Z'));

  await sweep(BEFORE_WARNING);
  assert.equal((await stateOf(d._id)).graceEndsAt, null);
  assert.equal(await Notification.countDocuments({ userId: d._id }), 0);

  assert.equal((await sweep(WARNING)).noticed, 1);
  assert.equal(iso((await stateOf(d._id)).graceEndsAt), iso(JAN_END), 'pay before the month ends');
  const notice = await Notification.findOne({ userId: d._id, type: 'commission_due' }).lean();
  assert.match(notice.body, /5\.00 ₪/);
  assert.match(notice.body, /قبل نهاية يوم الأحد، 31 يناير/);
  assert.equal((await sweep(at('2027-01-29T22:06:00Z'))).reminded, 1);
  assert.equal((await sweep(at('2027-01-30T22:07:00Z'))).reminded, 1);
  assert.equal((await sweep(at('2027-01-31T21:55:00Z'))).frozen, 0, 'the 31st is still his');

  assert.equal((await sweep(DAY1)).frozen, 1);
  const user = await User.findById(d._id).lean();
  assert.ok(user.commissionBilling.frozenAt);
  assert.equal(user.isAvailable, false);

  // Paid on the 10th: works again, and February ends when February ends.
  await pay(d._id, 5, at('2027-02-10T10:00:00Z'));
  const open = await User.findById(d._id).lean();
  assert.equal(open.commissionBilling.frozenAt, null);
  assert.equal(open.isAvailable, true);
  assert.equal(iso(open.commissionBilling.cycleEndsAt), iso(FEB_END));
});

test('driver: paying mid-month does not move the month', async () => {
  const d = await driver();
  await order(d._id, 5, at('2027-01-10T10:00:00Z'));
  await pay(d._id, 5, at('2027-01-12T10:00:00Z'));
  assert.equal(iso((await stateOf(d._id)).cycleEndsAt), iso(JAN_END));
  await order(d._id, 2, at('2027-01-20T10:00:00Z'));
  assert.equal((await sweep(WARNING)).noticed, 1, 'what came after the payment is due this month');
  assert.equal((await sweep(DAY1)).frozen, 1);
});

test('driver: paid during the warning, then an order on the last day: not frozen, due next month', async () => {
  const d = await driver();
  await order(d._id, 5, at('2027-01-10T10:00:00Z'));
  await sweep(WARNING);
  await pay(d._id, 5, at('2027-01-29T10:00:00Z'));
  await order(d._id, 3, at('2027-01-31T10:00:00Z'));

  for (const now of [at('2027-01-31T10:05:00Z'), DAY1, at('2027-02-10T10:00:00Z')]) await sweep(now);
  let state = await stateOf(d._id);
  assert.equal(state.frozenAt, null);
  assert.equal(state.graceEndsAt, null);
  assert.equal(iso(state.cycleEndsAt), iso(FEB_END));
  // And it is asked for in February's last days.
  assert.equal((await sweep(at('2027-02-25T22:05:00Z'))).noticed, 1);
  assert.equal((await sweep(at('2027-02-28T22:05:00Z'))).frozen, 1);
  state = await stateOf(d._id);
  assert.ok(state.frozenAt);
});

test('driver: nothing due when the warning starts: the last days wait, and the next month starts', async () => {
  const d = await driver();
  const result = await sweep(WARNING);
  assert.equal(result.noticed, 0);
  await order(d._id, 4, at('2027-01-30T10:00:00Z'));
  assert.equal((await sweep(at('2027-01-30T10:05:00Z'))).noticed, 0);
  assert.equal((await sweep(DAY1)).frozen, 0);
  assert.equal(iso((await stateOf(d._id)).cycleEndsAt), iso(FEB_END));
  assert.equal(await Notification.countDocuments({ userId: d._id }), 0);
});

test('driver: a part payment in the warning keeps at least the month; more days are kept too', async () => {
  const short = await driver();
  const long = await driver();
  for (const d of [short, long]) await order(d._id, 10, at('2027-01-10T10:00:00Z'));
  await sweep(WARNING);
  const now = at('2027-01-29T10:00:00Z');
  await pay(short._id, 6, now, { kind: 'partial', graceDays: 1 });
  await pay(long._id, 6, now, { kind: 'partial', graceDays: 7 });
  assert.equal(iso((await stateOf(short._id)).graceEndsAt), iso(JAN_END));
  assert.equal(iso((await stateOf(long._id)).graceEndsAt), '2027-02-05T10:00:00.000Z');
  await sweep(DAY1);
  assert.ok((await stateOf(short._id)).frozenAt);
  assert.equal((await stateOf(long._id)).frozenAt, null);
  await sweep(at('2027-02-05T10:05:00Z'));
  assert.ok((await stateOf(long._id)).frozenAt);
});

test('the server was off through the warning: 3 full days from the notice, not frozen at once', async () => {
  const d = await driver();
  const s = await store();
  await order(d._id, 5, at('2027-01-10T10:00:00Z'));
  await owe(s._id, 5, at('2027-01-10T10:00:00Z'));
  const back = at('2027-02-02T08:00:00Z');
  await sweep(back);
  await sweepStores(back);
  for (const state of [await stateOf(d._id), (await storeOf(s._id)).billing]) {
    assert.equal(state.frozenAt, null);
    assert.equal(iso(state.graceEndsAt), '2027-02-05T08:00:00.000Z');
  }
  await sweep(at('2027-02-05T08:05:00Z'));
  await sweepStores(at('2027-02-05T08:05:00Z'));
  assert.ok((await stateOf(d._id)).frozenAt);
  assert.ok((await storeOf(s._id)).billing.frozenAt);
});

test('accounts from before: a 30-day month moves to the end of its calendar month, once, nobody warned early', async () => {
  const oldEnd = at('2027-01-15T09:00:00Z');
  const old = month({ cycleStartedAt: at('2026-12-16T09:00:00Z'), cycleEndsAt: oldEnd });
  const free = { freeUntil: oldEnd };
  const d = await driver({ ...old, lockedRateType: 'fixed', lockedRateValue: 1, lockedRateUntil: oldEnd }, free);
  const ten = await driver({ ...old, cycleDays: 60 }, free);
  const s = await store(old, free);
  const now = at('2026-12-24T10:00:00Z');
  await sweep(now);
  await sweepStores(now);
  const state = await stateOf(d._id);
  assert.equal(iso(state.cycleEndsAt), iso(JAN_END));
  assert.equal(iso(state.lockedRateUntil), iso(JAN_END), 'the kept amount lasts his month');
  assert.equal(iso(state.cycleStartedAt), '2026-12-16T09:00:00.000Z');
  assert.equal(iso((await stateOf(ten._id)).cycleEndsAt), iso(oldEnd), 'another length counts days');
  assert.equal(iso((await storeOf(s._id)).billing.cycleEndsAt), iso(JAN_END));
  await sweep(at('2027-01-13T10:00:00Z'));
  assert.equal(await Notification.countDocuments({}), 0);
});

test('subscription driver from before: his month ends as sold, then the days left, then whole months', async () => {
  const freeEnd = at('2027-01-21T22:00:00Z');
  const d = await driver(
    month({ cycleStartedAt: at('2026-12-22T22:00:00Z'), cycleEndsAt: freeEnd }),
    { commissionPlan: 'subscription', freeUntil: freeEnd },
  );
  await sweep(at('2026-12-24T10:00:00Z'));
  assert.equal(iso((await stateOf(d._id)).cycleEndsAt), iso(freeEnd));
  assert.equal(await DriverSubscriptionCharge.countDocuments({}), 0, 'the free month costs nothing');
  await sweep(at('2027-01-19T10:00:00Z'));
  await sweep(at('2027-01-21T22:05:00Z'));
  let state = await stateOf(d._id);
  assert.equal(iso(state.cycleEndsAt), iso(JAN_END));
  assert.deepEqual((await DriverSubscriptionCharge.find().lean()).map((row) => row.amount), [100], '10 of 31 days of 310');

  // Unpaid: warned on the 29th, frozen on the 1st; February is charged too.
  assert.equal((await sweep(WARNING)).noticed, 1);
  assert.equal((await sweep(at('2027-01-29T10:00:00Z'))).cleared, 0, 'the warning stays');
  assert.equal(iso((await stateOf(d._id)).graceEndsAt), iso(JAN_END));
  assert.equal((await sweep(DAY1)).frozen, 1);
  state = await stateOf(d._id);
  assert.ok(state.frozenAt);
  assert.equal(iso(state.cycleEndsAt), iso(FEB_END));
  assert.deepEqual((await DriverSubscriptionCharge.find().sort({ periodFrom: 1 }).lean()).map((row) => row.amount), [100, 310]);
  await sweep(at('2027-02-02T10:00:00Z'));
  assert.ok((await stateOf(d._id)).frozenAt, 'still frozen until he pays');
});

test('subscription driver who pays his month: no warning, no freeze, the next month charged on day 1', async () => {
  const d = await driver(month(), { commissionPlan: 'subscription' });
  await sweep(at('2027-01-01T10:00:00Z'));
  await pay(d._id, 310, at('2027-01-05T10:00:00Z'));
  assert.equal((await sweep(WARNING)).noticed, 0);
  assert.equal((await sweep(DAY1)).frozen, 0);
  const state = await stateOf(d._id);
  assert.equal(iso(state.cycleEndsAt), iso(FEB_END));
  assert.equal(await DriverSubscriptionCharge.countDocuments({ amount: 310 }), 2);
  // Paid in the warning days too.
  await sweep(at('2027-02-25T22:05:00Z'));
  await pay(d._id, 310, at('2027-02-27T10:00:00Z'));
  assert.equal((await sweep(at('2027-02-28T22:05:00Z'))).frozen, 0);
  assert.equal(iso((await stateOf(d._id)).cycleEndsAt), iso(MAR_END));
});

test('moving to the subscription in the last days: the few days are due with the next month', async () => {
  const d = await driver();
  const moved = await billing.changeDriverPlan(d._id, 'subscription', at('2027-01-30T22:00:00Z'));
  assert.equal(moved.ok, true, moved.error);
  assert.deepEqual((await DriverSubscriptionCharge.find().lean()).map((row) => row.amount), [10]);
  for (const now of [at('2027-01-31T10:00:00Z'), DAY1, at('2027-02-10T10:00:00Z')]) {
    const result = await sweep(now);
    assert.deepEqual([result.noticed, result.frozen], [0, 0]);
  }
  await sweep(at('2027-02-25T22:05:00Z'));
  const notice = await Notification.findOne({ userId: d._id, type: 'commission_due' }).lean();
  assert.match(notice.body, /320\.00 ₪/);
});

test('changing the length in the warning takes the old warning away', async () => {
  const d = await driver();
  await order(d._id, 5, at('2027-01-10T10:00:00Z'));
  await sweep(WARNING);
  const now = at('2027-01-29T10:00:00Z');
  await billing.configureBilling(d._id, { enabled: true, cycleDays: 60 }, now);
  let state = await stateOf(d._id);
  assert.equal(state.graceEndsAt, null);
  assert.equal(iso(state.cycleEndsAt), '2027-03-01T22:00:00.000Z');
  assert.equal((await sweep(DAY1)).frozen, 0);
  // Back to the calendar month: the end of the month it is now.
  await billing.configureBilling(d._id, { enabled: true, cycleDays: 30 }, at('2027-02-10T10:00:00Z'));
  state = await stateOf(d._id);
  assert.equal(iso(state.cycleEndsAt), iso(FEB_END));
  // Saved again as it is: nothing moves.
  await billing.configureBilling(d._id, { enabled: true, cycleDays: 30 }, at('2027-02-11T10:00:00Z'));
  assert.deepEqual(await stateOf(d._id), state);
});

test('approved accounts: the free month, then the calendar one', async () => {
  const now = at('2027-01-05T10:00:00Z');
  const driverPlan = (plan) => iso(billing.approvedPlanFields(plan, now).commissionBilling.cycleEndsAt);
  assert.equal(driverPlan('per_order'), iso(FEB_END), 'the free days end on 4 February');
  assert.equal(driverPlan('subscription'), '2027-02-04T10:00:00.000Z');
  assert.equal(iso((await stores.approvedStoreBilling('per_order', now)).cycleEndsAt), iso(FEB_END));
  assert.equal(iso((await stores.approvedStoreBilling('subscription', now)).cycleEndsAt), '2027-02-04T10:00:00.000Z');
});

test('store: warned in the last 3 days, closed on day 1, open again when it pays; the month stays', async () => {
  const s = await store();
  await owe(s._id, 6, at('2027-01-10T10:00:00Z'));
  await sweepStores(BEFORE_WARNING);
  assert.equal((await storeOf(s._id)).billing.graceEndsAt, null);
  assert.equal((await sweepStores(WARNING)).notified, 1);
  assert.equal(iso((await storeOf(s._id)).billing.graceEndsAt), iso(JAN_END));
  const notice = await Notification.findOne({ userId: s.userId, type: 'store_billing_due' }).lean();
  assert.match(notice.body, /قبل نهاية يوم الأحد، 31 يناير/);
  assert.equal((await sweepStores(DAY1)).frozen, 1);
  assert.equal((await storeOf(s._id)).open, false);

  await stores.recordStorePayment({ storeId: s._id, method: 'manual_admin', now: at('2027-02-10T10:00:00Z') });
  const paid = await storeOf(s._id);
  assert.equal(paid.open, true);
  assert.equal(paid.billing.frozenAt, null);
  assert.equal(iso(paid.billing.cycleEndsAt), iso(FEB_END));
});

test('store: paid in the warning, or nothing due at its start: what comes after waits for the next month', async () => {
  const paid = await store();
  const clear = await store();
  await owe(paid._id, 6, at('2027-01-10T10:00:00Z'));
  await sweepStores(WARNING);
  await stores.recordStorePayment({ storeId: paid._id, method: 'manual_admin', now: at('2027-01-29T10:00:00Z') });
  for (const s of [paid, clear]) await owe(s._id, 4, at('2027-01-30T10:00:00Z'));
  await sweepStores(at('2027-01-30T10:05:00Z'));
  assert.equal((await sweepStores(DAY1)).frozen, 0);
  for (const s of [paid, clear]) {
    const { billing: state } = await storeOf(s._id);
    assert.deepEqual([state.graceEndsAt, state.frozenAt, iso(state.cycleEndsAt)], [null, null, iso(FEB_END)]);
  }
  assert.equal((await sweepStores(at('2027-02-25T22:05:00Z'))).notified, 2);
});

test('store subscription: warned for its month, frozen on day 1, and the next month is charged whole', async () => {
  const s = await store({ plan: 'subscription', subscriptionAmount: 310, cycleStartedAt: at('2027-01-21T22:00:00Z') });
  await sweepStores(at('2027-01-22T10:00:00Z'));
  assert.equal(await stores.balanceOf(s._id), 100, '10 of 31 days');
  assert.equal((await sweepStores(WARNING)).notified, 1);
  assert.equal((await sweepStores(at('2027-01-29T10:00:00Z'))).settled, 0, 'the warning stays');
  assert.equal((await sweepStores(DAY1)).frozen, 1);
  assert.equal(await stores.balanceOf(s._id), 410);
  await sweepStores(at('2027-02-03T10:00:00Z'));
  assert.ok((await storeOf(s._id)).billing.frozenAt);
});

// The independent review of 2026-12-24.

test('paid on the last evening, the code typed on day 1: it still works, and lifts the freeze', async () => {
  const d = await driver(month(), { commissionPlan: 'subscription' });
  const s = await store({ plan: 'subscription', subscriptionAmount: 310 });
  await sweep(at('2027-01-01T10:00:00Z'));
  await sweepStores(at('2027-01-01T10:00:00Z'));
  await sweep(WARNING);
  await sweepStores(WARNING);
  const evening = at('2027-01-31T20:00:00Z');
  const code = await billing.generatePaymentCode(d._id, { amount: 310, now: evening });
  const storeCode = await stores.generateStorePaymentCode(s._id, { now: evening });
  await sweep(DAY1);
  await sweepStores(DAY1);
  const morning = at('2027-02-01T07:00:00Z');
  const used = await billing.confirmPaymentCode({ driverId: String(d._id), code: code.code, now: morning });
  assert.equal(used.ok, true, used.error);
  await stores.confirmStorePaymentCode({ storeUserId: s.userId, code: storeCode.code, now: morning });
  await sweep(at('2027-02-01T07:10:00Z'));
  await sweepStores(at('2027-02-01T07:10:00Z'));
  const after = await User.findById(d._id).lean();
  const shop = await storeOf(s._id);
  assert.deepEqual([after.commissionBilling.frozenAt, after.commissionBilling.graceEndsAt, after.isAvailable], [null, null, true]);
  assert.deepEqual([shop.billing.frozenAt, shop.billing.graceEndsAt, shop.open], [null, null, true]);
  // January is paid; February is what is left, due at its end.
  assert.equal(after.commissionAdjustment, 310);
  assert.equal(await stores.balanceOf(s._id), 310);
  assert.equal(iso(after.commissionBilling.cycleEndsAt), iso(FEB_END));
});

test('a full store code, an order after it: settled as a driver is, the order waits for the next month', async () => {
  const s = await store();
  await owe(s._id, 50, at('2027-01-10T10:00:00Z'));
  await sweepStores(WARNING);
  const code = await stores.generateStorePaymentCode(s._id, { now: at('2027-01-31T08:00:00Z') });
  await owe(s._id, 2, at('2027-01-31T09:00:00Z'));
  const paid = await stores.confirmStorePaymentCode({ storeUserId: s.userId, code: code.code, now: at('2027-01-31T10:00:00Z') });
  assert.equal(paid.remaining, 2);
  for (const now of [DAY1, at('2027-02-03T10:05:00Z')]) await sweepStores(now);
  const { billing: state } = await storeOf(s._id);
  assert.deepEqual([state.graceEndsAt, state.frozenAt, iso(state.cycleEndsAt)], [null, null, iso(FEB_END)]);
});

test('a subscriber whose free days end inside a month is not warned or frozen there, only at the month\'s end', async () => {
  const freeEnd = at('2027-01-23T10:00:00Z');
  const from = at('2026-12-24T10:00:00Z');
  const d = await driver(month({ cycleStartedAt: from, cycleEndsAt: freeEnd }), { commissionPlan: 'subscription', freeUntil: freeEnd, insuranceDue: 14 });
  const s = await store({ plan: 'subscription', subscriptionAmount: 310, cycleStartedAt: from, cycleEndsAt: freeEnd }, { freeUntil: freeEnd });
  await owe(s._id, 14, at('2027-01-05T10:00:00Z'));
  for (const now of [at('2027-01-20T10:05:00Z'), at('2027-01-23T10:05:00Z'), at('2027-01-26T10:10:00Z')]) {
    const a = await sweep(now);
    const b = await sweepStores(now);
    assert.deepEqual([a.noticed, a.frozen, b.notified, b.frozen], [0, 0, 0, 0], iso(now));
  }
  assert.equal((await sweep(WARNING)).noticed, 1);
  assert.equal((await sweepStores(WARNING)).notified, 1);
  assert.equal((await sweep(DAY1)).frozen, 1);
  assert.equal((await sweepStores(DAY1)).frozen, 1);
});

test('the free month ended or shortened by the owner: the month comes back to the calendar one', async () => {
  const now = at('2027-01-10T10:00:00Z');
  const aligned = month({ cycleEndsAt: FEB_END });
  const freeUntil = at('2027-02-04T10:00:00Z');
  const d = await driver(aligned, { freeUntil });
  const s = await store(aligned, { freeUntil });
  await User.updateOne({ _id: d._id }, { $set: changeFreeMonth(await User.findById(d._id).lean(), 'end', 0, now).set });
  await Store.updateOne({ _id: s._id }, { $set: changeFreeMonth(await storeOf(s._id), 'shorten', 10, now).set });
  assert.equal(iso((await stateOf(d._id)).cycleEndsAt), iso(JAN_END));
  assert.equal(iso((await storeOf(s._id)).billing.cycleEndsAt), iso(JAN_END));
  await order(d._id, 5, at('2027-01-12T10:00:00Z'));
  assert.equal((await sweep(WARNING)).noticed, 1);
  assert.equal((await sweep(DAY1)).frozen, 1);
  // The amount kept until the month's end moves with it.
  const kept = changeFreeMonth({ freeUntil, commissionBilling: { ...aligned, lockedRateUntil: FEB_END } }, 'end', 0, now).set;
  assert.equal(iso(kept['commissionBilling.lockedRateUntil']), iso(JAN_END));
  // Extended, or a subscription month already charged: the month is left alone.
  const extended = changeFreeMonth({ freeUntil, commissionBilling: aligned }, 'extend', 5, now).set;
  const subscription = changeFreeMonth({ freeUntil, commissionPlan: 'subscription', commissionBilling: aligned }, 'end', 0, now, FEB_END).set;
  for (const set of [extended, subscription]) assert.equal('commissionBilling.cycleEndsAt' in set, false);
});

test('January written off in February\'s last days: February itself is still asked for', async () => {
  const d = await driver(month(), { commissionPlan: 'subscription' });
  await sweep(at('2027-01-01T10:00:00Z'));
  await sweep(WARNING);
  await sweep(DAY1);
  assert.ok((await stateOf(d._id)).frozenAt);
  await User.updateOne({ _id: d._id }, { $inc: { commissionAdjustment: -310 } });
  await sweep(at('2027-02-26T10:00:00Z'));
  assert.equal((await stateOf(d._id)).frozenAt, null);
  await sweep(at('2027-02-26T10:10:00Z'));
  assert.ok((await stateOf(d._id)).graceEndsAt, 'warned for February');
});

test('January paid in February\'s warning with one day given: not frozen before February ends', async () => {
  const d = await driver(month(), { commissionPlan: 'subscription' });
  await sweep(at('2027-01-01T10:00:00Z'));
  await sweep(WARNING);
  await sweep(DAY1);
  await pay(d._id, 310, at('2027-02-26T10:00:00Z'), { kind: 'partial', graceDays: 1 });
  // The next sweep: February's own warning, until its end.
  await sweep(at('2027-02-26T10:10:00Z'));
  assert.equal(iso((await stateOf(d._id)).graceEndsAt), iso(FEB_END));
  await sweep(at('2027-02-27T10:10:00Z'));
  assert.equal((await stateOf(d._id)).frozenAt, null);
  await sweep(at('2027-02-28T22:05:00Z'));
  assert.ok((await stateOf(d._id)).frozenAt);
});

test('a new length leaves an agreed deadline, and a charged subscription month, as they are', async () => {
  const d = await driver(month(), { commissionPlan: 'subscription' });
  await sweep(at('2027-01-01T10:00:00Z'));
  await sweep(WARNING);
  await sweep(DAY1);
  await pay(d._id, 100, at('2027-02-05T10:00:00Z'), { kind: 'partial', graceDays: 10 });
  await billing.configureBilling(d._id, { enabled: true, cycleDays: 60 }, at('2027-02-07T10:00:00Z'));
  const state = await stateOf(d._id);
  assert.equal(iso(state.graceEndsAt), '2027-02-15T10:00:00.000Z');
  assert.equal(iso(state.cycleEndsAt), iso(FEB_END));
  assert.equal(state.cycleDays, 60);
  await sweep(at('2027-02-15T10:05:00Z'));
  assert.ok((await stateOf(d._id)).frozenAt);
});

test('the per-order amount kept to the end of the month goes with it: a new length, and a payment undone', async () => {
  const kept = { lockedRateType: 'fixed', lockedRateValue: 1 };
  const now = at('2027-01-10T10:00:00Z');
  for (const cycleDays of [15, 60]) {
    const d = await driver(month({ ...kept, lockedRateUntil: JAN_END }));
    await billing.configureBilling(d._id, { enabled: true, cycleDays }, now);
    const state = await stateOf(d._id);
    assert.notEqual(iso(state.cycleEndsAt), iso(JAN_END));
    assert.equal(iso(state.lockedRateUntil), iso(state.cycleEndsAt), `${cycleDays} days`);
  }

  // Undone: the month it had comes back, with what was kept for it.
  const before = { cycleStartedAt: JAN, cycleEndsAt: JAN_END };
  const since = { commissionBilling: month({ cycleEndsAt: FEB_END, ...kept, lockedRateUntil: FEB_END }) };
  const until = (was, when = now) => {
    const { set } = billingRestore(was, since, when);
    return [iso(set['commissionBilling.lockedRateUntil']), set['commissionBilling.lockedRateValue']];
  };
  assert.deepEqual(until(before), [iso(JAN_END), undefined], 'kept since the payment: ends with the month that is back');
  assert.deepEqual(until({ ...before, lockedRateType: 'fixed', lockedRateValue: 0.5, lockedRateUntil: JAN_END }), [iso(JAN_END), 0.5], 'what it had before');
});

test('a payment that lands while the sweep is running is not answered with a warning', async () => {
  const d = await driver();
  await order(d._id, 5, at('2027-01-10T10:00:00Z'));
  const { updateOne } = User;
  let raced = false;
  User.updateOne = function raceOnce(filter, ...rest) {
    if (raced || !filter['commissionBilling.cycleEndsAt']) return updateOne.call(this, filter, ...rest);
    raced = true;
    return updateOne.call(this, { _id: d._id }, {
      $set: { commissionPaid: true, commissionPaidAt: WARNING, 'commissionBilling.clearedEndsAt': JAN_END },
    }).then(() => updateOne.call(this, filter, ...rest));
  };
  try {
    assert.equal((await sweep(WARNING)).noticed, 0);
  } finally {
    User.updateOne = updateOne;
  }
  assert.equal(raced, true);
  assert.equal((await stateOf(d._id)).graceEndsAt, null);
});

test('the app and the dashboard are given the last day of the month, not day 1', async () => {
  const d = await driver(month({ graceEndsAt: JAN_END }));
  const shown = billing.billingState(d);
  assert.equal(iso(shown.graceEndsAt), '2027-01-31T21:59:59.000Z');
  assert.equal(iso(shown.cycleEndsAt), '2027-01-31T21:59:59.000Z');
  assert.equal(iso(lastMoment(at('2027-01-20T10:00:00Z'))), '2027-01-20T10:00:00.000Z');
  assert.equal(lastMoment(null), null);
});

test('January paid in parts: its last part settles it, February\'s own dues wait for February\'s end', async () => {
  const d = await driver();
  const s = await store();
  await order(d._id, 100, at('2027-01-10T10:00:00Z'));
  await owe(s._id, 100, at('2027-01-10T10:00:00Z'));
  for (const now of [WARNING, DAY1]) { await sweep(now); await sweepStores(now); }
  const first = at('2027-02-02T10:00:00Z');
  await pay(d._id, 50, first, { kind: 'partial', graceDays: 10 });
  await stores.recordStorePayment({ storeId: s._id, amount: 50, method: 'manual_admin', graceDays: 10, now: first });
  assert.equal(iso((await stateOf(d._id)).graceEndsAt), '2027-02-12T10:00:00.000Z');
  assert.equal(iso((await storeOf(s._id)).billing.graceEndsAt), '2027-02-12T10:00:00.000Z');
  await order(d._id, 30, at('2027-02-05T10:00:00Z'));
  await owe(s._id, 30, at('2027-02-05T10:00:00Z'));

  // A part of the rest: January is still owed, its deadline stands.
  const second = at('2027-02-10T10:00:00Z');
  await pay(d._id, 20, second, { kind: 'partial', graceDays: 2 });
  await stores.recordStorePayment({ storeId: s._id, amount: 20, method: 'manual_admin', graceDays: 2, now: second });
  assert.ok((await stateOf(d._id)).graceEndsAt);
  assert.ok((await storeOf(s._id)).billing.graceEndsAt);

  // The last of it: only February's 30 is left.
  const last = at('2027-02-11T10:00:00Z');
  await pay(d._id, 30, last, { kind: 'partial', graceDays: 3 });
  await stores.recordStorePayment({ storeId: s._id, amount: 30, method: 'manual_admin', now: last });
  assert.equal(await stores.balanceOf(s._id), 30);
  for (const now of [at('2027-02-14T10:05:00Z'), at('2027-02-20T10:05:00Z')]) { await sweep(now); await sweepStores(now); }
  for (const state of [await stateOf(d._id), (await storeOf(s._id)).billing]) {
    assert.deepEqual([state.graceEndsAt, state.frozenAt, iso(state.cycleEndsAt)], [null, null, iso(FEB_END)]);
  }
  // Asked for at February's own end.
  const feb = [at('2027-02-26T10:00:00Z'), at('2027-02-28T22:05:00Z')];
  for (const now of feb) { await sweep(now); await sweepStores(now); }
  assert.ok((await stateOf(d._id)).frozenAt);
  assert.ok((await storeOf(s._id)).billing.frozenAt);
});

test('January still being paid in March: February\'s dues ended too, and are asked for with it', async () => {
  const s = await store();
  await owe(s._id, 100, at('2027-01-10T10:00:00Z'));
  await sweepStores(WARNING);
  await sweepStores(DAY1);
  await stores.recordStorePayment({ storeId: s._id, amount: 50, method: 'manual_admin', graceDays: 30, now: at('2027-02-02T10:00:00Z') });
  await owe(s._id, 30, at('2027-02-05T10:00:00Z'));
  await stores.recordStorePayment({ storeId: s._id, amount: 50, method: 'manual_admin', graceDays: 3, now: at('2027-03-02T10:00:00Z') });
  assert.equal(iso((await storeOf(s._id)).billing.graceEndsAt), '2027-03-05T10:00:00.000Z');
});

test('a subscriber\'s free month ended or shortened: charged by the calendar month from there', async () => {
  const from = at('2026-12-24T10:00:00Z');
  const freeUntil = at('2027-01-23T10:00:00Z');
  const now = at('2027-01-10T10:00:00Z');
  const cycle = month({ cycleStartedAt: from, cycleEndsAt: freeUntil });
  const d = await driver(cycle, { commissionPlan: 'subscription', freeUntil });
  await User.updateOne({ _id: d._id }, { $set: changeFreeMonth(await User.findById(d._id).lean(), 'end', 0, now).set });
  await sweep(at('2027-01-10T10:10:00Z'));
  // 10 January noon to the end of the month: 21.5 of 31 days of 310.
  assert.equal((await User.findById(d._id).lean()).commissionAdjustment, 215);
  assert.equal(iso((await stateOf(d._id)).cycleEndsAt), iso(JAN_END));
  assert.equal((await sweep(WARNING)).noticed, 1);
  assert.equal((await sweep(DAY1)).frozen, 1);

  const s = await store({ plan: 'subscription', subscriptionAmount: 310, cycleStartedAt: from, cycleEndsAt: freeUntil }, { freeUntil });
  await Store.updateOne({ _id: s._id }, { $set: changeFreeMonth(await storeOf(s._id), 'shorten', 7, now).set });
  assert.equal(iso((await storeOf(s._id)).billing.cycleEndsAt), '2027-01-16T10:00:00.000Z');
  await sweepStores(at('2027-01-15T10:00:00Z'));
  assert.equal(await stores.balanceOf(s._id), 0);
  await sweepStores(at('2027-01-16T10:05:00Z'));
  assert.equal(await stores.balanceOf(s._id), 155);
  assert.equal(iso((await storeOf(s._id)).billing.cycleEndsAt), iso(JAN_END));
});

// The second review, of the fixes themselves (2026-12-24).

const bothStates = async (d, s) => [await stateOf(d._id), (await storeOf(s._id)).billing];
const sweepBoth = async (...times) => { for (const now of times) { await sweep(now); await sweepStores(now); } };
/** A driver and a store that owed 100 for January, frozen, 50 paid on 2 February. */
async function onInstalments(graceDays) {
  const d = await driver();
  const s = await store();
  const january = await order(d._id, 100, at('2027-01-10T10:00:00Z'));
  await owe(s._id, 100, at('2027-01-10T10:00:00Z'));
  await sweepBoth(WARNING, DAY1);
  const now = at('2027-02-02T10:00:00Z');
  await pay(d._id, 50, now, { kind: 'partial', graceDays });
  await stores.recordStorePayment({ storeId: s._id, amount: 50, method: 'manual_admin', graceDays, now });
  await order(d._id, 30, at('2027-02-05T10:00:00Z'));
  await owe(s._id, 30, at('2027-02-05T10:00:00Z'));
  return { d, s, january };
}

test('a store\'s part-payment code made before the warning works in it', async () => {
  const s = await store();
  await owe(s._id, 100, at('2027-01-10T10:00:00Z'));
  const code = await stores.generateStorePaymentCode(s._id, { kind: 'partial', amount: 60, now: at('2027-01-28T21:00:00Z') });
  await sweepStores(at('2027-01-28T22:05:00Z'));
  const paid = await stores.confirmStorePaymentCode({ storeUserId: s.userId, code: code.code, now: at('2027-01-29T08:00:00Z') });
  assert.equal(paid.remaining, 40);
  assert.equal(iso((await storeOf(s._id)).billing.graceEndsAt), iso(JAN_END));
});

test('January\'s last part paid in February\'s last days: February is still asked for, with 3 full days', async () => {
  const { d, s } = await onInstalments(28);
  const now = at('2027-02-26T10:00:00Z');
  await pay(d._id, 50, now, { kind: 'partial', graceDays: 3 });
  await stores.recordStorePayment({ storeId: s._id, amount: 50, method: 'manual_admin', now });
  await sweepBoth(at('2027-02-26T10:05:00Z'));
  for (const state of await bothStates(d, s)) {
    assert.ok(state.graceEndsAt, 'warned for February');
    assert.ok(new Date(state.graceEndsAt) >= FEB_END);
  }
  await sweepBoth(at('2027-03-01T10:10:00Z'));
  for (const state of await bothStates(d, s)) assert.ok(state.frozenAt);
});

test('January\'s rest cancelled or written off: not frozen in February for February\'s dues', async () => {
  const { d, s, january } = await onInstalments(10);
  await Order.updateOne({ _id: january._id }, { $set: { platformCommission: 50 } });
  await owe(s._id, -50, at('2027-02-06T10:00:00Z'));
  await sweepBoth(at('2027-02-06T10:10:00Z'), at('2027-02-12T10:05:00Z'), at('2027-02-20T10:05:00Z'));
  for (const state of await bothStates(d, s)) {
    assert.deepEqual([state.graceEndsAt, state.frozenAt, iso(state.cycleEndsAt)], [null, null, iso(FEB_END)]);
  }
  await sweepBoth(at('2027-02-26T10:00:00Z'), at('2027-02-28T22:05:00Z'));
  for (const state of await bothStates(d, s)) assert.ok(state.frozenAt, 'February unpaid at its end');
});

test('credit got in February pays January first', async () => {
  const { d, s } = await onInstalments(10);
  const credit = at('2027-02-06T10:00:00Z');
  await owe(s._id, -30, credit);
  await InsuranceEntry.create({ accountId: d._id, role: 'provider', kind: 'compensation', amount: 30, note: 'اختبار', at: credit });
  await User.updateOne({ _id: d._id }, { $inc: { insuranceDue: -30 } });
  const now = at('2027-02-10T10:00:00Z');
  await pay(d._id, 20, now, { kind: 'partial', graceDays: 3 });
  await stores.recordStorePayment({ storeId: s._id, amount: 20, method: 'manual_admin', now });
  await sweepBoth(at('2027-02-13T10:05:00Z'));
  for (const state of await bothStates(d, s)) {
    assert.deepEqual([state.graceEndsAt, state.frozenAt, iso(state.cycleEndsAt)], [null, null, iso(FEB_END)]);
  }
});

test('frozen under the old 30-day cycles, a little paid: the rest is still that cycle\'s', async () => {
  const old = month({ cycleStartedAt: at('2026-11-15T10:00:00Z'), cycleEndsAt: at('2026-12-15T10:00:00Z'), frozenAt: at('2026-12-18T10:00:00Z') });
  const d = await driver(old);
  const s = await store(old);
  await order(d._id, 100, at('2026-12-10T10:00:00Z'));
  await owe(s._id, 100, at('2026-12-10T10:00:00Z'));
  const now = at('2026-12-29T10:00:00Z');
  await pay(d._id, 10, now, { kind: 'partial', graceDays: 3 });
  await stores.recordStorePayment({ storeId: s._id, amount: 10, method: 'manual_admin', graceDays: 3, now });
  for (const state of await bothStates(d, s)) assert.equal(iso(state.graceEndsAt), '2027-01-01T10:00:00.000Z');
  await sweepBoth(at('2027-01-01T10:05:00Z'));
  for (const state of await bothStates(d, s)) assert.ok(state.frozenAt);
});

test('warned late, a part paid: the 3 days of the warning stand', async () => {
  const d = await driver();
  const s = await store();
  await order(d._id, 100, at('2027-01-10T10:00:00Z'));
  await owe(s._id, 100, at('2027-01-10T10:00:00Z'));
  await sweepBoth(at('2027-01-31T10:00:00Z'));
  const now = at('2027-01-31T12:00:00Z');
  await pay(d._id, 50, now, { kind: 'partial', graceDays: 1 });
  await stores.recordStorePayment({ storeId: s._id, amount: 50, method: 'manual_admin', graceDays: 1, now });
  for (const state of await bothStates(d, s)) assert.equal(iso(state.graceEndsAt), '2027-02-03T10:00:00.000Z');
});

test('a payment undone after its deadline: told again with the full days; a month brought nearer stays', () => {
  const before = { cycleStartedAt: at('2026-12-31T22:00:00Z'), cycleEndsAt: JAN_END, graceEndsAt: JAN_END, lastReminderAt: WARNING };
  const user = (cycleEndsAt) => ({ commissionBilling: { enabled: true, cycleEndsAt } });
  const late = billingRestore(before, user(FEB_END), at('2027-02-10T10:00:00Z')).set;
  assert.equal(iso(late['commissionBilling.cycleEndsAt']), iso(JAN_END));
  assert.deepEqual([late['commissionBilling.graceEndsAt'], late['commissionBilling.lastReminderAt']], [null, null]);
  const inTime = billingRestore(before, user(JAN_END), at('2027-01-30T10:00:00Z')).set;
  assert.equal(iso(inTime['commissionBilling.graceEndsAt']), iso(JAN_END));
  const nearer = billingRestore({ ...before, cycleEndsAt: FEB_END, graceEndsAt: null }, user(JAN_END), at('2027-01-10T10:00:00Z')).set;
  assert.equal('commissionBilling.cycleEndsAt' in nearer, false);
});

test('a free month shortened twice, or a subscriber\'s inside a running calendar month', () => {
  const freeUntil = at('2027-02-09T10:00:00Z');
  const now = at('2027-01-12T10:00:00Z');
  const account = { freeUntil, commissionBilling: month({ cycleEndsAt: FEB_END }) };
  const once = changeFreeMonth(account, 'shorten', 10, now).set;
  assert.equal(iso(once['commissionBilling.clearedEndsAt']), iso(JAN_END));
  const shortened = { freeUntil: once.freeUntil, commissionBilling: month({ cycleEndsAt: JAN_END, clearedEndsAt: JAN_END }) };
  const twice = changeFreeMonth(shortened, 'end', 0, at('2027-01-15T10:00:00Z')).set;
  assert.equal(iso(twice['commissionBilling.cycleEndsAt']), iso(JAN_END));
  assert.equal(twice['commissionBilling.clearedEndsAt'], null);
  // Cleared by its own warning days: stays.
  const warned = changeFreeMonth(shortened, 'end', 0, at('2027-01-29T10:00:00Z')).set;
  assert.equal('commissionBilling.clearedEndsAt' in warned, false);
  const subscriber = { ...account, commissionPlan: 'subscription', commissionBilling: month({ cycleStartedAt: JAN_END, cycleEndsAt: FEB_END }) };
  assert.equal('commissionBilling.cycleEndsAt' in changeFreeMonth({ ...subscriber, freeUntil: at('2027-03-10T10:00:00Z') }, 'shorten', 11, at('2027-02-20T10:00:00Z')).set, false);
});

/** A driver and a store on the 310 subscription, frozen for January, 100 paid on 2 February. */
async function subscribersOnInstalments(graceDays) {
  const d = await driver(month(), { commissionPlan: 'subscription' });
  const s = await store({ plan: 'subscription', subscriptionAmount: 310 });
  await sweepBoth(at('2027-01-01T10:00:00Z'), WARNING, DAY1);
  for (const state of await bothStates(d, s)) assert.ok(state.frozenAt);
  const now = at('2027-02-02T10:00:00Z');
  await pay(d._id, 100, now, { kind: 'partial', graceDays });
  await stores.recordStorePayment({ storeId: s._id, amount: 100, method: 'manual_admin', graceDays, now });
  return { d, s };
}

test('a subscriber who finished January is not frozen in February for February\'s insurance', async () => {
  const { d, s } = await subscribersOnInstalments(10);
  const when = at('2027-02-05T10:00:00Z');
  await InsuranceEntry.create({ accountId: d._id, role: 'provider', kind: 'collected', amount: 14, note: 'اختبار', at: when });
  await User.updateOne({ _id: d._id }, { $inc: { insuranceDue: 14 } });
  await owe(s._id, 14, when);
  // January's rest still stands until it is paid.
  await sweepBoth(at('2027-02-06T10:00:00Z'));
  for (const state of await bothStates(d, s)) assert.ok(state.graceEndsAt);
  const now = at('2027-02-10T10:00:00Z');
  await pay(d._id, 210, now, { kind: 'partial', graceDays: 3 });
  await stores.recordStorePayment({ storeId: s._id, amount: 210, method: 'manual_admin', now });
  await sweepBoth(at('2027-02-13T10:05:00Z'));
  for (const state of await bothStates(d, s)) assert.deepEqual([state.graceEndsAt, state.frozenAt], [null, null]);
  assert.equal(await stores.balanceOf(s._id), 324);
  await sweepBoth(at('2027-02-26T10:00:00Z'), at('2027-02-28T22:05:00Z'));
  for (const state of await bothStates(d, s)) assert.ok(state.frozenAt, 'February unpaid at its end');
});

test('a subscriber\'s January written off in February\'s last days: February gets its own warning', async () => {
  const { d, s } = await subscribersOnInstalments(25);
  await User.updateOne({ _id: d._id }, { $inc: { commissionAdjustment: -210 } });
  await owe(s._id, -210, at('2027-02-26T09:00:00Z'));
  await sweepBoth(at('2027-02-26T10:00:00Z'), at('2027-02-26T10:10:00Z'));
  for (const state of await bothStates(d, s)) assert.equal(iso(state.graceEndsAt), iso(FEB_END));
  await sweepBoth(at('2027-02-27T10:05:00Z'));
  for (const state of await bothStates(d, s)) assert.equal(state.frozenAt, null);
  await sweepBoth(at('2027-02-28T22:05:00Z'));
  for (const state of await bothStates(d, s)) assert.ok(state.frozenAt);
});

test('January not finished: the instalment\'s deadline still freezes a subscriber', async () => {
  const { d, s } = await subscribersOnInstalments(10);
  await sweepBoth(at('2027-02-12T10:05:00Z'), at('2027-02-12T10:15:00Z'));
  for (const state of await bothStates(d, s)) assert.ok(state.frozenAt);
});
