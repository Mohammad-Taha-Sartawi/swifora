// The owner's money tools of 2026-12-24, on the real routes with an
// in-memory MongoDB: undoing a store's payment, a driver's own commission,
// letting one order off its commission, leaving an account out of the
// insurance, the payment code's lock and hours, how invoices look, and money
// given back to a customer. Who may, what the apps read, and what the
// reports count.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const { isoDay } = require('../src/services/displayTime');
const AccountActivity = require('../src/models/AccountActivity');
const CommissionAction = require('../src/models/CommissionAction');
const CommissionExemption = require('../src/models/CommissionExemption');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionSetting = require('../src/models/CommissionSetting');
const CustomerRefund = require('../src/models/CustomerRefund');
const DriverInvoice = require('../src/models/DriverInvoice');
const InsuranceCase = require('../src/models/InsuranceCase');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const Order = require('../src/models/Order');
const PaymentCode = require('../src/models/PaymentCode');
const StaffActivity = require('../src/models/StaffActivity');
const StaffRequest = require('../src/models/StaffRequest');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreInvoice = require('../src/models/StoreInvoice');
const StoreOrder = require('../src/models/StoreOrder');
const User = require('../src/models/User');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { purgeDeletedAccount } = require('../src/services/deletedAccounts');
const { commissionStateFilter, snapshot } = require('../src/services/commissionActions');
const { exemptOrder, undoExemption } = require('../src/services/commissionExemptions');
const { commissionDueAt } = require('../src/services/commissionLedger');
const { insuranceSettings, openCaseFromReturn, setInsuranceSettings } = require('../src/services/insurance');
const { revokeAcceptance } = require('../src/services/orderLifecycle');
const { balanceOf, overdueOf, runStoreBillingSweep } = require('../src/services/storeBilling');

const HOUR = 60 * 60 * 1000;
const REASON = 'صار فيه مشكلة من عنا';

before(async () => {
  await h.start('swifora_owner_money_tools');
  await Promise.all([CommissionExemption, CustomerRefund, StoreBillingEntry, StoreInvoice].map((Model) => Model.createIndexes()));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  const admin = {
    commissions: 'adminCommissions',
    'commission-exemptions': 'adminCommissionExemptions',
    'customer-refunds': 'adminCustomerRefunds',
    insurance: 'adminInsurance',
    'payment-confirmation': 'adminPaymentConfirmation',
    'money-settings': 'adminMoneySettings',
    'staff-requests': 'adminStaffRequests',
    'account-reports': 'adminAccountReports',
    api: 'adminApi',
  };
  for (const [base, file] of Object.entries(admin)) h.world.app.use(`/admin/${base}`, ...gate, require(`../src/routes/${file}`));
  h.world.app.use('/api/insurance', require('../src/routes/insurance'));
});
beforeEach(async () => {
  await h.reset();
  // One shekel an order and 16% VAT, as on live; the insurance is on.
  await CommissionSetting.create({
    key: 'platform', type: 'fixed', value: 1, vatPercent: 16, subscriptionAmount: 149,
  });
  await setInsuranceSettings({ enabled: true, fee: 1 });
  await insuranceSettings({ fresh: true });
});
after(async () => { await h.settle(); await h.stop(); });

const driverNow = (driver) => User.findById(driver.id).lean();

/** The customer accepts [driver]'s offer in the app: the order as saved. */
async function acceptInApp(orderId, customer, driver, price = 20) {
  const sent = await driver.post('/api/offers', { orderId: String(orderId), price, estimatedTime: 15 });
  assert.equal(sent.status, 201, sent.text);
  const [offer] = (await customer.get(`/api/offers/order/${orderId}`).expect(200)).body;
  const taken = await customer.post(`/api/offers/${offer._id}/accept`);
  assert.equal(taken.status, 200, taken.text);
  return { order: await Order.findById(orderId).lean(), offer };
}

async function accepted(customer, driver, price) {
  const { _id } = await h.order(customer);
  return (await acceptInApp(_id, customer, driver, price)).order;
}

async function completed(customer, driver, price) {
  const order = await accepted(customer, driver, price);
  await Order.updateOne({ _id: order._id }, { $set: { status: 'completed', completedAt: new Date() } });
  await User.updateOne({ _id: driver.id }, { $set: { isAvailable: true, blockedUntil: null } });
  return order;
}

const due = async (owner, driver) => (await owner.get(`/admin/payment-confirmation/${driver.id}`).expect(200)).body.driver.commissionDue;

/** The driver as the dashboard's file of him shows it. */
async function fileOf(owner, driver) {
  const { body } = await owner.get(`/admin/drivers/search?id=${driver.publicId}`).expect(200);
  return body.driver || body;
}

/** A store on a fixed commission of [value], and what a fixed order costs it. */
async function billedStore(owner, value = 5) {
  const shop = await h.store();
  await owner.put(`/admin/stores/${shop.storeId}/billing`, { plan: 'commission', commissionType: 'fixed', commissionValue: value, enabled: true }).expect(200);
  return shop;
}

const billingOf = async (owner, shop) => (await owner.get(`/admin/stores/${shop.storeId}/billing`).expect(200)).body.billing;
const charge = (shop, amount) => StoreBillingEntry.create({ storeId: shop.storeId, kind: 'commission', amount, vat: 0, at: new Date(Date.now() - HOUR) });

/** Staff asks the owner for [kind], the owner agrees, then [act] is done once. */
async function withApproval({ owner, staff, ask, act }) {
  const refused = await act();
  assert.equal(refused.status, 403, refused.text);
  assert.equal(refused.body.code, 'OWNER_APPROVAL_REQUIRED');
  const asked = await staff.post('/admin/staff-requests', { reason: REASON, ...ask });
  assert.equal(asked.status, 200, asked.text);
  await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  const done = await act();
  assert.equal(done.status, 200, done.text);
  await h.settle();
  return { summary: asked.body.request.summary, done };
}

// ---- 57: a store's payment ------------------------------------------------------

test('a store payment is undone: the money is owed again, its invoice is voided, once', async () => {
  const owner = await h.dashboard();
  const shop = await billedStore(owner);
  await charge(shop, 25);
  assert.equal((await billingOf(owner, shop)).undoable, null, 'nothing to undo before a payment');
  await owner.post(`/admin/stores/${shop.storeId}/billing/payments`, { payVia: 'cash' }).expect(200);
  const paid = await billingOf(owner, shop);
  assert.deepEqual([paid.owed, paid.undoable.amount], [0, 25]);

  const url = `/admin/stores/${shop.storeId}/billing/payments/${paid.undoable.id}/undo`;
  const twice = await Promise.all([owner.post(url), owner.post(url)]);
  assert.deepEqual(twice.map((res) => res.status).sort(), [200, 409]);
  const now = await billingOf(owner, shop);
  assert.deepEqual([now.owed, now.undoable], [25, null]);
  const line = now.entries.find((entry) => entry.kind === 'payment');
  assert.deepEqual([line.voided, line.voidReason], [true, 'payment_undone'], 'the line stays, marked');
  assert.ok(now.invoices[0].voided);

  // The store's app reads the same, and is told to read again.
  const mine = (await shop.get('/api/stores/me/billing').expect(200)).body.billing;
  assert.deepEqual([mine.owed, mine.invoices[0].voided, mine.codeHours], [25, true, 24]);
  assert.ok(h.eventsTo(shop).some((e) => e.event === 'store_billing_changed'));

  // Paid again, it is a new payment with a new invoice.
  await owner.post(`/admin/stores/${shop.storeId}/billing/payments`, { payVia: 'cash' }).expect(200);
  assert.equal((await billingOf(owner, shop)).owed, 0);
  assert.equal(await StoreInvoice.countDocuments({ voidedAt: null }), 1);
});

test('only the last store payment is undone, and a frozen store is frozen again', async () => {
  const owner = await h.dashboard();
  const shop = await billedStore(owner);
  await charge(shop, 30);
  await owner.post(`/admin/stores/${shop.storeId}/billing/payments`, { kind: 'partial', amount: 10, payVia: 'cash' }).expect(200);
  const first = (await billingOf(owner, shop)).undoable.id;
  // Frozen for what is left, and opened by paying it.
  await Store.updateOne({ _id: shop.storeId }, { $set: { 'billing.frozenAt': new Date(Date.now() - HOUR), open: false } });
  await owner.post(`/admin/stores/${shop.storeId}/billing/payments`, { payVia: 'transfer' }).expect(200);
  assert.equal((await Store.findById(shop.storeId).lean()).billing.frozenAt, null);

  const early = await owner.post(`/admin/stores/${shop.storeId}/billing/payments/${first}/undo`);
  assert.equal(early.status, 409);
  assert.equal(early.body.code, 'NOT_LATEST');
  const { id } = (await billingOf(owner, shop)).undoable;
  await owner.post(`/admin/stores/${shop.storeId}/billing/payments/${id}/undo`).expect(200);
  assert.ok((await Store.findById(shop.storeId).lean()).billing.frozenAt, 'as it was before the payment');
  const after = await billingOf(owner, shop);
  assert.deepEqual([after.owed, after.undoable.id], [20, first], 'the one before can be undone now');
});

test('staff undo a store payment only with the owner’s approval', async () => {
  const owner = await h.dashboard();
  const shop = await billedStore(owner);
  await charge(shop, 25);
  await owner.post(`/admin/stores/${shop.storeId}/billing/payments`, { payVia: 'cash' }).expect(200);
  const { id } = (await billingOf(owner, shop)).undoable;
  const url = `/admin/stores/${shop.storeId}/billing/payments/${id}/undo`;
  const outsider = await h.dashboard(['stores.view']);
  assert.equal((await outsider.post(url)).status, 403);
  const staff = await h.dashboard(['stores.view', 'storeBilling.view', 'storeBilling.pay', 'dashboard.money']);
  const { summary } = await withApproval({
    owner, staff, ask: { kind: 'storePayUndo', targetId: String(shop.storeId), actionId: id }, act: () => staff.post(url),
  });
  assert.match(summary, /25\.00 ₪/);
  assert.equal((await billingOf(owner, shop)).owed, 25);
});

// ---- 58: a driver's own commission ------------------------------------------------

test('a driver’s own commission is fixed on his next order, with its VAT; old orders keep theirs', async () => {
  const owner = await h.dashboard();
  const [customer, driver, other] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const old = await completed(customer, driver);
  assert.deepEqual([old.platformCommission, old.commissionVat], [1.16, 0.16]);

  const url = `/admin/commissions/own-rate/${driver.id}`;
  for (const value of [0.3, -1, 5.5, 'x', undefined]) assert.equal((await owner.put(url, { value })).status, 400, String(value));
  const set = await owner.put(url, { value: 0.5 });
  assert.equal(set.status, 200, set.text);
  assert.match(set.body.message, /من العادية إلى 0\.50 ₪/);
  assert.equal((await owner.put(url, { value: 0.5 })).body.code, 'SAME');

  // One notice, true.
  const notes = await h.notesTo(driver);
  const told = notes.filter((note) => /عمولة خاصة/.test(note.title));
  assert.equal(told.length, 1);
  assert.match(told[0].body, /0\.50 ₪/);

  // His app shows it: the plans page and the explanation of what he keeps.
  assert.equal((await driver.get('/api/provider/commission-plan').expect(200)).body.settings.perOrder.value, 0.5);
  assert.equal((await driver.get('/api/provider/stats').expect(200)).body.dues.terms.commissionValue, 0.5);

  // The common price changing later does not touch him, and does touch others.
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { value: 2 } });
  const next = await completed(customer, driver);
  assert.deepEqual([next.platformCommission, next.commissionVat, next.providerEarning], [0.58, 0.08, 19.42]);
  assert.equal((await completed(customer, other)).platformCommission, 2.32);
  assert.equal((await Order.findById(old._id).lean()).platformCommission, 1.16);
  assert.equal(await due(owner, driver), 1.74);

  const back = await owner.put(url, { value: null }).expect(200);
  assert.match(back.body.message, /إلى العادية/);
  assert.equal((await completed(customer, driver)).platformCommission, 2.32);
  const { ownCommission } = await fileOf(owner, driver);
  assert.deepEqual([ownCommission.value, ownCommission.common, ownCommission.max], [null, 2, 10]);
});

test('back on the common one in a month that keeps the older price: what he is told is what he pays', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await User.updateOne({ _id: driver.id }, { $set: {
    'commissionBilling.lockedRateType': 'fixed',
    'commissionBilling.lockedRateValue': 1.5,
    'commissionBilling.lockedRateUntil': new Date(Date.now() + 24 * HOUR),
  } });
  const url = `/admin/commissions/own-rate/${driver.id}`;
  await owner.put(url, { value: 0.5 }).expect(200);
  assert.equal((await fileOf(owner, driver)).ownCommission.common, 1.5);
  await owner.put(url, { value: null }).expect(200);
  const note = (await h.notesTo(driver)).find(({ title }) => /للعادي/.test(title));
  assert.match(note.body, /1\.50 ₪، وعليها ضريبة 16%/);
  assert.equal((await completed(customer, driver)).platformCommission, 1.74);
});

test('zero commission, the subscription and the free month; the owner only', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const url = `/admin/commissions/own-rate/${driver.id}`;
  const staff = await h.dashboard(['drivers.view', 'commissions.view', 'dashboard.money']);
  assert.equal((await staff.put(url, { value: 0 })).status, 403);
  await owner.put(url, { value: 0 }).expect(200);
  const order = await completed(customer, driver);
  assert.deepEqual([order.platformCommission, order.providerEarning], [0, 20]);

  const view = async () => (await fileOf(owner, driver)).ownCommission.waits;
  assert.equal(await view(), '');
  await User.updateOne({ _id: driver.id }, { $set: { commissionPlan: 'subscription' } });
  assert.equal(await view(), 'subscription');
  assert.equal((await completed(customer, driver)).platformCommission, 0);
  assert.equal((await owner.put(`/admin/commissions/own-rate/${customer.id}`, { value: 1 })).status, 404);
});

// ---- 60: one order let off -----------------------------------------------------------

test('an unpaid order is let off its commission once, undone once, and the reports say it', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const [order, kept] = [await completed(customer, driver), await completed(customer, driver)];
  const before = await owner.get('/admin/api/commission-report?period=today').expect(200);
  assert.equal(before.body.exempted, 0);

  const url = `/admin/commission-exemptions/order/${order._id}`;
  assert.equal((await owner.post(url, { reason: ' ' })).status, 400);
  const presses = await Promise.all([owner.post(url, { reason: REASON }), owner.post(url, { reason: REASON })]);
  assert.deepEqual(presses.map((res) => res.status).sort(), [200, 409]);
  assert.equal(await due(owner, driver), 1.16);
  const saved = await Order.findById(order._id).lean();
  assert.deepEqual([saved.platformCommission, saved.providerEarning, saved.insuranceFee], [0, 20, 1], 'the insurance stays');
  assert.equal((await Order.findById(kept._id).lean()).platformCommission, 1.16);

  const file = (await owner.get(`/admin/orders/${order._id}/file`).expect(200)).body.file;
  const [side] = file.exemptions;
  assert.deepEqual([side.side, side.can, side.active.reason, side.active.amount], ['driver', false, REASON, 1.16]);
  const report = (await owner.get('/admin/api/commission-report?period=today').expect(200)).body;
  assert.equal(report.exempted, 1.16);
  const today = isoDay(new Date()); // the day in Palestine, also after its midnight
  const platform = (await owner.get(`/admin/api/platform-report?from=${today}&to=${today}`).expect(200)).body;
  assert.equal(platform.now.commission.exempted, 1.16);
  assert.ok(await AccountActivity.exists({ type: 'commission_exempted', providerId: driver.id }), 'his statement has the line');

  const undo = () => owner.post(`${url}/undo`, { exemptionId: side.active.id });
  assert.deepEqual((await Promise.all([undo(), undo()])).map((res) => res.status).sort(), [200, 409]);
  assert.equal(await due(owner, driver), 2.32);
  const back = await Order.findById(order._id).lean();
  assert.deepEqual([back.platformCommission, back.providerEarning], [1.16, 18.84]);
  assert.equal((await owner.get('/admin/api/commission-report?period=today').expect(200)).body.exempted, 0);
});

test('a paid order let off becomes his credit, and is not undone after a later payment', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await owner.put(`/admin/commissions/own-rate/${driver.id}`, { value: 5 }).expect(200);
  const order = await completed(customer, driver);
  assert.equal(await due(owner, driver), 5.8);
  await owner.put(`/admin/commissions/pay/${driver.id}`, { payVia: 'cash' }).expect(200);
  const left = (await driverNow(driver)).commissionAdjustment;

  const done = await owner.post(`/admin/commission-exemptions/order/${order._id}`, { reason: REASON });
  assert.equal(done.status, 200, done.text);
  assert.match(done.body.message, /رصيد/);
  assert.equal(Math.round(((await driverNow(driver)).commissionAdjustment - left) * 100), -580);
  // His next order comes off the credit; the invoice he had stays as issued.
  const invoice = await DriverInvoice.findOne({ driverId: driver.id }).lean();
  assert.ok(invoice);

  await completed(customer, driver);
  await completed(customer, driver);
  const owed = await due(owner, driver);
  assert.ok(owed > 0 && owed < 11.6, String(owed));
  await owner.put(`/admin/commissions/pay/${driver.id}`, { payVia: 'cash' }).expect(200);
  const late = await owner.post(`/admin/commission-exemptions/order/${order._id}/undo`, { exemptionId: done.body.exemption.id });
  assert.equal(late.status, 409);
  assert.equal(late.body.code, 'BUILT_ON');
});

test('a payment decided on the dues before an exemption, or its undo, is not written', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const order = await completed(customer, driver);
  const url = `/admin/commission-exemptions/order/${order._id}`;
  // What a payment does: it reads the driver, then writes only on what it read.
  const stillHeld = (read) => User.countDocuments({ _id: driver.id, ...commissionStateFilter(snapshot(read)) });
  const first = await driverNow(driver);
  assert.equal(await stillHeld(first), 1);
  const done = await owner.post(url, { reason: REASON }).expect(200);
  assert.equal(await stillHeld(first), 0, 'the order it was for is not owed any more');
  const second = await driverNow(driver);
  await owner.post(`${url}/undo`, { exemptionId: done.body.exemption.id }).expect(200);
  assert.equal(await stillHeld(second), 0);

  // Pressed together, whichever comes first: his money and his orders agree.
  for (let round = 0; round < 6; round += 1) {
    const next = await completed(customer, driver);
    const answers = await Promise.all([
      owner.put(`/admin/commissions/pay/${driver.id}`, { payVia: 'cash' }),
      owner.post(`/admin/commission-exemptions/order/${next._id}`, { reason: REASON }),
    ]);
    for (const { status, text } of answers) assert.ok([200, 409].includes(status), text);
    const [now, orders, payments] = await Promise.all([
      driverNow(driver), Order.find({ providerId: driver.id }).lean(), CommissionPayment.find({ driverId: driver.id }).lean(),
    ]);
    const sum = (rows, field) => rows.reduce((total, row) => total + (row[field] || 0), 0);
    const open = orders.filter((row) => !now.commissionPaidAt || new Date(commissionDueAt(row)) > now.commissionPaidAt);
    const left = sum(open, 'platformCommission') + (now.commissionAdjustment || 0);
    const booked = sum(orders, 'platformCommission');
    assert.ok(Math.abs(booked - sum(payments, 'amount') - left) < 0.011, `round ${round}: ${booked} - ${sum(payments, 'amount')} != ${left}`);
  }
});

test('«ابدأ العدّ من صفر»: credit for an order paid before it is not money that came in after it', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await setInsuranceSettings({ enabled: false, fee: 1 });
  await insuranceSettings({ fresh: true });
  await owner.put(`/admin/commissions/own-rate/${driver.id}`, { value: 5 }).expect(200);
  const pay = () => owner.put(`/admin/commissions/pay/${driver.id}`, { payVia: 'cash' }).expect(200);
  const total = async () => (await owner.get('/admin/commissions').expect(200)).body.totalPaid;
  const order = await completed(customer, driver);
  await pay();
  await owner.post('/admin/commissions/paid-counter/start', { version: 0 }).expect(200);
  assert.equal(await total(), 0);
  const from = (await CommissionPayment.find().lean()).length;

  const { body } = await owner.post(`/admin/commission-exemptions/order/${order._id}`, { reason: REASON }).expect(200);
  await completed(customer, driver);
  await completed(customer, driver);
  await pay();
  const since = (await CommissionPayment.find().sort({ _id: 1 }).lean()).slice(from).reduce((sum, row) => sum + row.amount, 0);
  assert.ok(body.exemption.credited && since < 7, String(since));
  // A full payment is asked in whole shekels.
  assert.ok(Math.abs((await total()) - since) < 1, `${await total()} for ${since}`);
});

test('«ابدأ العدّ من صفر»: a paid order cancelled after it, put back or not, is not new money', async () => {
  const owner = await h.dashboard();
  await setInsuranceSettings({ enabled: false, fee: 1 });
  await insuranceSettings({ fresh: true });
  const total = async () => (await owner.get('/admin/commissions').expect(200)).body.totalPaid;
  for (const [version, putBack] of [[0, false], [1, true]]) {
    const [customer, driver] = [await h.account('customer'), await h.account('provider')];
    // Whole shekels with the VAT, so a full payment leaves nothing.
    const whole = (order, amount) => Order.updateOne({ _id: order._id }, { $set: { platformCommission: amount, providerEarning: 20 - amount } });
    const pay = () => owner.put(`/admin/commissions/pay/${driver.id}`, { payVia: 'cash' }).expect(200);
    const free = () => User.updateOne({ _id: driver.id }, { $set: { isAvailable: true, blockedUntil: null } });
    const order = await accepted(customer, driver);
    await whole(order, 5);
    await pay();
    await owner.post('/admin/commissions/paid-counter/start', { version }).expect(200);
    const from = await CommissionPayment.countDocuments();
    await free();
    await whole(await completed(customer, driver), 3);
    await pay();
    assert.equal(await total(), 3);

    await owner.post(`/admin/orders/${order._id}/cancel`, { reason: REASON }).expect(200);
    assert.equal((await driverNow(driver)).commissionAdjustment, -5);
    assert.equal(await total(), 3, 'what came in since the start stays');
    if (putBack) {
      await Order.updateOne({ _id: order._id }, { $set: { cancelledAt: new Date(Date.now() - 60 * 1000) } });
      const url = `/admin/orders/${order._id}/undo`;
      const { plan } = (await owner.get(url).expect(200)).body;
      assert.equal(plan.to, 'accepted');
      await owner.post(url, { key: plan.key, reason: REASON }).expect(200);
      await Order.updateOne({ _id: order._id }, { $set: { status: 'completed', completedAt: new Date() } });
      await free();
    }
    await whole(await completed(customer, driver), 6);
    await pay();
    const since = (await CommissionPayment.find().sort({ _id: 1 }).lean()).slice(from).reduce((sum, row) => sum + row.amount, 0);
    assert.equal(since, putBack ? 9 : 4);
    assert.equal(await total(), since, `put back: ${putBack}`);
  }
});

test('«تصفير» undone: the old commission never lands on the driver who has the order now', async () => {
  const owner = await h.dashboard();
  const [customer, first] = [await h.account('customer'), await h.account('provider')];
  for (const how of ['put back', 'taken back']) {
    await User.updateOne({ _id: first.id }, { $set: { status: 'active', isAvailable: true, blockedUntil: null } });
    const second = await h.account('provider', { freeUntil: new Date(Date.now() + 10 * 24 * HOUR) });
    const { _id: id } = await accepted(customer, first);
    await owner.put(`/admin/commissions/reset/${first.id}`).expect(200);
    const reset = await CommissionAction.findOne({ driverId: first.id, type: 'reset', undoneAt: null }).sort({ at: -1 }).lean();
    assert.ok((await Order.findById(id).lean()).commissionWaivedAt);
    if (how === 'put back') {
      await owner.post(`/admin/orders/${id}/cancel`, { reason: REASON }).expect(200);
      await Order.updateOne({ _id: id }, { $set: { cancelledAt: new Date(Date.now() - 60 * 1000) } });
      await User.updateOne({ _id: first.id }, { $set: { status: 'blocked' } });
      const url = `/admin/orders/${id}/undo`;
      const { plan } = (await owner.get(url).expect(200)).body;
      assert.equal(plan.to, 'pending');
      await owner.post(url, { key: plan.key, reason: REASON }).expect(200);
      assert.equal((await Order.findById(id).lean()).commissionWaivedAt, null);
    } else await revokeAcceptance({ orderId: id, customerId: customer.id });
    const { order } = await acceptInApp(id, customer, second);
    assert.deepEqual([order.platformCommission, order.providerEarning, order.commissionFree, order.commissionWaivedAt], [0, 20, true, null], how);
    // Also an order that kept the old mark, from before it was cleared.
    await Order.updateOne({ _id: id }, { $set: { commissionWaivedAt: reset.at } });
    await owner.post(`/admin/commissions/undo/${reset._id}`).expect(200);
    const now = await Order.findById(id).lean();
    assert.deepEqual([now.platformCommission, now.providerEarning], [0, 20], how);
  }
});

test('what cannot be let off is refused with its reason', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const running = await accepted(customer, driver);
  const open = await owner.post(`/admin/commission-exemptions/order/${running._id}`, { reason: REASON });
  assert.equal(open.status, 409);
  assert.match(open.body.message, /اكتمل/);
  await Order.updateOne({ _id: running._id }, { $set: { status: 'completed', platformCommission: 0 } });
  assert.match((await owner.post(`/admin/commission-exemptions/order/${running._id}`, { reason: REASON })).body.message, /ما في عمولة/);
  assert.equal((await owner.post(`/admin/commission-exemptions/order/${customer.id}`, { reason: REASON })).status, 404);
});

test('a store order let off: a credit on the store’s account, with the owner’s approval for staff', async () => {
  const owner = await h.dashboard();
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await billedStore(owner)];
  const { storeOrderId, orderId } = await h.readyStoreOrder(customer, shop);
  await StoreBillingEntry.create({
    storeId: shop.storeId, storeOrderId, kind: 'commission', amount: 5, vat: 0, goodsPrice: 40, rateType: 'fixed', rateValue: 5, at: new Date(),
  });
  await acceptInApp(orderId, customer, driver);
  const url = `/admin/commission-exemptions/storeOrder/${storeOrderId}`;
  assert.match((await owner.post(url, { reason: REASON })).body.message, /وصل/, 'not before it is delivered');
  await Order.updateOne({ _id: orderId }, { $set: { status: 'completed', completedAt: new Date() } });
  await StoreOrder.updateOne({ _id: storeOrderId }, { $set: { status: 'ready', pickedUpAt: new Date(), deliveredAt: new Date(), deliveryClosedAt: new Date() } });

  const staff = await h.dashboard(['orders.view', 'stores.view', 'commissions.view', 'storeBilling.view', 'dashboard.money']);
  // «الفلوس» in the order's window follows it (services/orderSplit.js).
  const storeSide = async () => {
    const { money } = (await owner.get(`/admin/orders/${orderId}/file`).expect(200)).body.file;
    return [money.commission.store, money.store.net, money.store.reason];
  };
  assert.deepEqual(await storeSide(), [5, 35, '']);
  const { summary, done } = await withApproval({
    owner,
    staff,
    ask: { kind: 'commissionExempt', targetId: String(storeOrderId), orderKind: 'storeOrder', note: REASON },
    act: () => staff.post(url, { reason: REASON }),
  });
  assert.match(summary, /المتجر/);
  const billing = await billingOf(owner, shop);
  assert.equal(billing.owed, 0);
  assert.ok(billing.entries.some((entry) => entry.kind === 'adjustment' && entry.amount === -5 && /إعفاء/.test(entry.note)));
  assert.deepEqual(await storeSide(), [0, 40, 'waived']);
  assert.equal((await owner.post(url, { reason: REASON })).status, 409, 'never twice');
  // The driver's own commission on its delivery is another matter.
  assert.equal((await Order.findById(orderId).lean()).platformCommission, 1.16);
  await owner.post(`${url}/undo`, { exemptionId: done.body.exemption.id }).expect(200);
  assert.equal((await billingOf(owner, shop)).owed, 5);
  assert.deepEqual(await storeSide(), [5, 35, '']);
});

test('a store past its month’s end: letting off an order of the new month leaves the old month asked for', async () => {
  const owner = await h.dashboard();
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await billedStore(owner, 8)];
  const day = (text) => new Date(`${text}T10:00:00Z`);
  const monthEnd = new Date('2026-12-31T22:00:00Z');
  await Store.updateOne({ _id: shop.storeId }, {
    $set: { 'billing.cycleDays': 30, 'billing.cycleStartedAt': new Date('2026-11-30T22:00:00Z'), 'billing.cycleEndsAt': monthEnd, 'billing.graceEndsAt': day('2027-01-10') },
  });
  const { storeOrderId, orderId } = await h.readyStoreOrder(customer, shop);
  await acceptInApp(orderId, customer, driver);
  await Order.updateOne({ _id: orderId }, { $set: { status: 'completed', completedAt: day('2027-01-03') } });
  await StoreOrder.updateOne({ _id: storeOrderId }, { $set: { status: 'ready', pickedUpAt: day('2027-01-03'), deliveredAt: day('2027-01-03'), deliveryClosedAt: day('2027-01-03') } });
  await StoreBillingEntry.deleteMany({ storeId: shop.storeId });
  const line = { storeId: shop.storeId, kind: 'commission', amount: 8, vat: 0 };
  await StoreBillingEntry.create({ ...line, at: day('2026-12-20') });
  await StoreBillingEntry.create({ ...line, storeOrderId, goodsPrice: 40, rateType: 'fixed', rateValue: 8, at: day('2027-01-03') });
  const store = () => Store.findById(shop.storeId).lean();
  assert.equal(await overdueOf(await store(), day('2027-01-04')), 8);

  const { exemption } = await exemptOrder({ kind: 'storeOrder', id: String(storeOrderId), reason: REASON, now: day('2027-01-04') });
  assert.equal(await balanceOf(shop.storeId), 8);
  assert.equal(await overdueOf(await store(), day('2027-01-05')), 8, 'all of it December’s');
  await runStoreBillingSweep({ now: day('2027-01-05') });
  const { billing } = await store();
  assert.deepEqual([billing.graceEndsAt, billing.cycleEndsAt], [day('2027-01-10'), monthEnd]);
  await undoExemption({ subject: String(storeOrderId), id: exemption.id, now: day('2027-01-06') });
  assert.deepEqual([await balanceOf(shop.storeId), await overdueOf(await store(), day('2027-01-06'))], [16, 8]);
});

// ---- 61: out of the insurance -----------------------------------------------------------

test('a customer out of the insurance: no shekel on orders accepted from then on', async () => {
  const owner = await h.dashboard();
  const [customer, driver, second] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const running = await accepted(customer, driver);
  assert.deepEqual([running.insuranceFee, running.insuranceExempt], [1, false]);
  await InsuranceEntry.create({ accountId: customer.id, role: 'customer', kind: 'team_credit', amount: 4, state: 'settled', at: new Date() });

  const url = `/admin/insurance/accounts/${customer.id}/exemption`;
  const staff = await h.dashboard(['users.view', 'insurance.view', 'insurance.decide', 'insurance.credit', 'dashboard.money']);
  assert.equal((await staff.put(url, { exempt: true })).status, 403, 'the owner only');
  assert.equal((await owner.put(url, { exempt: 'yes' })).status, 400);
  await owner.put(url, { exempt: true }).expect(200);
  assert.equal((await owner.put(url, { exempt: true })).status, 409);
  assert.equal((await owner.put(`/admin/insurance/accounts/${driver.id}/exemption`, { exempt: true })).status, 404);

  // The app says nothing is added, and his credit stays.
  const wallet = (await customer.get('/api/insurance/me').expect(200)).body;
  assert.deepEqual([wallet.enabled, wallet.fee, wallet.exempt, wallet.credit], [true, 0, true, 4]);
  assert.equal((await customer.get('/api/insurance/settings').expect(200)).body.fee, 0);
  assert.equal((await Order.findById(running._id).lean()).insuranceFee, 1, 'a running order keeps what it had');

  const { _id } = await h.order(customer);
  const { order, offer } = await acceptInApp(_id, customer, second);
  assert.equal(offer.insuranceFee, 0, 'the offers page shows what is charged');
  assert.deepEqual([order.insuranceFee, order.insuranceExempt], [0, true]);
  const [seen] = (await second.get('/api/provider/orders').expect(200)).body;
  assert.equal(seen.insuranceExempt, true, 'the driver sees it on the order');

  // Refused at the door: no case for the driver to be paid from.
  assert.equal(await openCaseFromReturn({ order, deliveryReturn: { reason: 'customer_refused' } }), null);
  assert.equal(await InsuranceCase.countDocuments(), 0);

  await owner.put(url, { exempt: false }).expect(200);
  assert.equal((await customer.get('/api/insurance/me').expect(200)).body.fee, 1);
});

test('a store out of the insurance: its customers pay none on its orders, and one elsewhere', async () => {
  const owner = await h.dashboard();
  const [customer, driver, shop, other] = [
    await h.account('customer'), await h.account('provider'), await h.store(), await h.store(),
  ];
  await owner.put(`/admin/insurance/accounts/${shop.id}/exemption`, { exempt: true }).expect(200);
  const feeAt = async (at) => (await customer.get(`/api/stores/${at.storeId}`).expect(200)).body.store.insuranceFee;
  assert.deepEqual([await feeAt(shop), await feeAt(other)], [0, 1]);
  assert.equal((await customer.get('/api/insurance/me').expect(200)).body.fee, 1);
  // The store's own page in the app says the same.
  const mine = async (at) => (await at.get('/api/insurance/me').expect(200)).body;
  assert.deepEqual([(await mine(shop)).fee, (await mine(shop)).exempt, (await mine(other)).fee], [0, true, 1]);
  assert.equal((await shop.get('/api/insurance/settings').expect(200)).body.fee, 0);

  const place = async (at) => {
    const { _id } = await StoreOrder.create({
      storeId: at.storeId, storeUserId: at.id, customerId: customer.id, description: '2 شاورما', phone: '0590000011', location: 'البيرة', status: 'pending',
    });
    await at.put(`/api/store-orders/store/${_id}/price`, { goodsPrice: 40 }).expect(200);
    return StoreOrder.findById(_id).lean();
  };
  assert.deepEqual([(await place(shop)).insuranceFee, (await place(other)).insuranceFee], [0, 1]);
  await StoreOrder.deleteMany({});
  const { orderId } = await h.readyStoreOrder(customer, shop);
  const { order } = await acceptInApp(orderId, customer, driver);
  assert.deepEqual([order.insuranceFee, order.insuranceExempt], [0, true]);
});

// ---- 64: the payment code ---------------------------------------------------------------

test('a locked payment code box is opened at once, for a driver and a store', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await completed(customer, driver, 20);
  await completed(customer, driver, 20);
  const url = `/admin/payment-confirmation/${driver.id}/unlock-code`;
  assert.equal((await owner.post(url)).status, 409, 'not locked');
  for (let i = 0; i < 5; i += 1) await driver.post('/api/provider/commission/confirm-code', { code: '00000000' });
  const locked = (await owner.get(`/admin/payment-confirmation/${driver.id}`).expect(200)).body.driver;
  assert.ok(locked.codeLock.lockedUntil);
  assert.equal((await (await h.dashboard(['commissions.view'])).post(url)).status, 403);
  await owner.post(url).expect(200);
  const made = await owner.post(`/admin/payment-confirmation/${driver.id}/code`, { kind: 'full', amount: await due(owner, driver) }).expect(200);
  await driver.post('/api/provider/commission/confirm-code', { code: made.body.code }).expect(200);
  const opened = (await owner.get(`/admin/payment-confirmation/${driver.id}`).expect(200)).body.driver.codeLock;
  assert.deepEqual([opened.lockedUntil, opened.unlockedByName], [null, 'صاحب المنصة']);

  const shop = await billedStore(owner);
  await Store.updateOne({ _id: shop.storeId }, { $set: { 'billing.codeLockedUntil': new Date(Date.now() + HOUR), 'billing.codeFailures': 5 } });
  assert.ok((await billingOf(owner, shop)).codeLock.lockedUntil);
  await owner.post(`/admin/stores/${shop.storeId}/billing/unlock-code`).expect(200);
  assert.equal((await owner.post(`/admin/stores/${shop.storeId}/billing/unlock-code`)).status, 409);
  await h.settle();
  assert.ok(await StaffActivity.exists({ action: /فك قفل رمز الدفع/, success: true }));
});

test('the code’s hours: 24 by default, 1 to 168, for codes made from then on', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await completed(customer, driver, 20);
  const code = async () => {
    const { body } = await owner.post(`/admin/payment-confirmation/${driver.id}/code`, { kind: 'full', amount: await due(owner, driver) }).expect(200);
    return Math.round((new Date(body.expiresAt) - Date.now()) / HOUR);
  };
  assert.equal(await code(), 24);
  const url = '/admin/money-settings/payment-code-hours';
  for (const hours of [0, 169, 1.5, 'x']) assert.equal((await owner.put(url, { hours })).status, 400, String(hours));
  assert.equal((await (await h.dashboard(['paymentCodes.generate', 'dashboard.money'])).put(url, { hours: 5 })).status, 403);
  await owner.put(url, { hours: 48, version: 0 }).expect(200);
  assert.equal((await PaymentCode.countDocuments({ expiresAt: { $gt: new Date(Date.now() + 25 * HOUR) } })), 0, 'an old code keeps its time');
  assert.equal(await code(), 48);
  const shop = await billedStore(owner);
  await charge(shop, 25);
  const made = (await owner.post(`/admin/stores/${shop.storeId}/billing/code`, { kind: 'full' }).expect(200)).body;
  assert.equal(Math.round((new Date(made.expiresAt) - Date.now()) / HOUR), 48);
  assert.equal((await shop.get('/api/stores/me/billing').expect(200)).body.billing.codeHours, 48);
});

// ---- 66: how an invoice looks --------------------------------------------------------------

test('phone, note and logo are on invoices issued from then on, in the dashboard and the app', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const pay = async () => {
    await completed(customer, driver, 20);
    await owner.put(`/admin/commissions/pay/${driver.id}`, { payVia: 'cash' }).expect(200);
    const { _id } = await DriverInvoice.findOne({ driverId: driver.id }).sort({ _id: -1 }).lean();
    const app = (await driver.get(`/api/provider/invoices/${_id}`).expect(200)).body;
    const page = (await owner.get(`/admin/account-reports/invoices/${_id}`)).text || '';
    return { company: (app.invoice || app).company, page };
  };
  const first = await pay();
  assert.ok(!first.company, 'as today: nothing of the company');

  const save = (body) => owner.put('/admin/api/company-details', { companyName: 'سويفورا', companyDealerNumber: '', companyAddress: '', ...body });
  assert.equal((await save({ companyPhone: 'abc' })).status, 400);
  assert.equal((await save({ companyNote: 'ا'.repeat(301) })).status, 400);
  const saved = await save({ companyPhone: '0590000099', companyNote: 'شكراً <b>إلكم</b>', companyShowLogo: true });
  assert.equal(saved.status, 200, saved.text);

  const second = await pay();
  assert.deepEqual(
    [second.company.name, second.company.phone, second.company.note, second.company.showLogo],
    ['سويفورا', '0590000099', 'شكراً <b>إلكم</b>', true],
  );
  assert.match(second.page, /0590000099/);
  assert.match(second.page, /invoice-logo/);
  assert.match(second.page, /شكراً &lt;b&gt;/, 'plain text');
  const old = await DriverInvoice.findOne({ driverId: driver.id }).sort({ _id: 1 }).lean();
  const seen = (await driver.get(`/api/provider/invoices/${old._id}`).expect(200)).body;
  const { company } = seen.invoice || seen;
  assert.deepEqual([company.name, 'phone' in company, 'note' in company, 'showLogo' in company], ['سويفورا', false, false, false]);
});

// ---- 67: money given back --------------------------------------------------------------------

test('money given back to a customer is a record: counted in the reports, cancelled once', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const order = await completed(customer, driver, 20);
  const url = `/admin/customer-refunds/${customer.id}`;
  const good = { amount: 15, reason: REASON, payVia: 'cash', orderId: String(order._id), requestId: 'press-0001-aa' };
  for (const [change, status] of [
    [{ amount: 0 }, 400], [{ amount: 1.5 }, 400], [{ amount: 2001 }, 400], [{ reason: '' }, 400], [{ payVia: 'gold' }, 400],
    [{ orderId: String(driver.id) }, 404],
  ]) assert.equal((await owner.post(url, { ...good, ...change })).status, status, JSON.stringify(change));
  assert.equal((await owner.post(`/admin/customer-refunds/${driver.id}`, good)).status, 404);

  const walletBefore = (await customer.get('/api/insurance/me').expect(200)).body;
  const notesBefore = (await h.notesTo(customer)).length;
  const presses = await Promise.all([owner.post(url, good), owner.post(url, good)]);
  assert.deepEqual(presses.map((res) => res.status).sort(), [200, 409], 'one press is saved once');
  assert.equal((await h.notesTo(customer)).length, notesBefore, 'the customer is not told unless ticked');
  assert.deepEqual((await customer.get('/api/insurance/me').expect(200)).body, walletBefore, 'no wallet moves');

  // More than the order's total (20 + 1) needs a second yes; by its number.
  const number = String(order._id).slice(-8);
  const more = { amount: 10, reason: REASON, payVia: 'transfer', orderNumber: number, tellCustomer: true, requestId: 'press-0002-bb' };
  const warned = await owner.post(url, more);
  assert.deepEqual([warned.status, warned.body.code], [409, 'ABOVE_TOTAL']);
  await owner.post(url, { ...more, confirmed: true }).expect(200);
  const told = (await h.notesTo(customer)).slice(notesBefore);
  assert.equal(told.length, 1);
  assert.match(told[0].title, /10 ₪/);

  const list = (await owner.get(url).expect(200)).body;
  assert.deepEqual([list.refunds.length, list.total], [2, 25]);
  const file = (await owner.get(`/admin/orders/${order._id}/file`).expect(200)).body.file;
  assert.equal(file.refunds.length, 2);

  const today = isoDay(new Date()); // the day in Palestine, also after its midnight
  const platform = async () => {
    const { body } = await owner.get(`/admin/api/platform-report?from=${today}&to=${today}`).expect(200);
    return body.now.commission;
  };
  const counted = await platform();
  assert.equal(counted.refunds, 25);
  const month = await owner.get(`/admin/api/commission-report/export.csv?month=${today.slice(0, 7)}`).expect(200);
  assert.match(month.text, /رجّعناها|رجعت/);

  const cancel = () => owner.post(`${url}/${list.refunds[0].id}/cancel`);
  assert.deepEqual((await Promise.all([cancel(), cancel()])).map((res) => res.status).sort(), [200, 409]);
  const after = await platform();
  assert.equal(after.refunds, 15);
  assert.equal(Math.round((after.net - counted.net) * 100), 1000);
  const marked = (await owner.get(url).expect(200)).body;
  assert.deepEqual([marked.refunds.length, marked.total], [2, 15]);
  assert.ok(marked.refunds.some((row) => row.cancelledAt && row.cancelledByName));
});

test('a second refund on the same order is asked about first, whoever wrote the first', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const order = await completed(customer, driver, 30);
  const url = `/admin/customer-refunds/${customer.id}`;
  const body = { amount: 10, reason: REASON, payVia: 'cash', orderId: String(order._id) };
  const { refund } = (await owner.post(url, { ...body, requestId: 'screen-one-1' }).expect(200)).body;
  const second = await owner.post(url, { ...body, requestId: 'screen-two-2' });
  assert.deepEqual([second.status, second.body.code], [409, 'ALREADY_GIVEN']);
  assert.match(second.body.message, /قبل 10\.00 ₪.*متأكد/);
  assert.equal(await CustomerRefund.countDocuments(), 1);
  // The owner reads it too when staff ask him.
  const staff = await h.dashboard(['customerRefunds.view', 'customerRefunds.manage']);
  const asked = await staff.post('/admin/staff-requests', { ...body, kind: 'customerRefund', targetId: String(customer.id), note: REASON }).expect(200);
  assert.match(asked.body.request.summary, /انتبه: هالطلب رجّعنا عليه قبل 10\.00 ₪/);
  await owner.post(url, { ...body, requestId: 'screen-two-2', confirmed: true }).expect(200);
  // Cancelled ones do not count, nor a refund that names no order.
  const other = await completed(customer, driver, 30);
  const wrong = (await owner.post(url, { ...body, orderId: String(other._id) }).expect(200)).body.refund;
  await owner.post(`${url}/${wrong.id}/cancel`).expect(200);
  await owner.post(url, { ...body, orderId: String(other._id) }).expect(200);
  await owner.post(url, { ...body, orderId: undefined }).expect(200);
  assert.ok(refund.id);
});

test('staff record a refund only as approved; without the permission they see none', async () => {
  const owner = await h.dashboard();
  const customer = await h.account('customer');
  const url = `/admin/customer-refunds/${customer.id}`;
  const blind = await h.dashboard(['users.view']);
  assert.equal((await blind.get(url)).status, 403);
  assert.equal((await blind.post(url, { amount: 5, reason: REASON, payVia: 'cash' })).status, 403);

  const staff = await h.dashboard(['users.view', 'customerRefunds.view', 'customerRefunds.manage', 'dashboard.money']);
  const { _id } = await h.order(customer);
  const about = { orderKind: 'order', orderId: String(_id), tellCustomer: true, amount: 5, payVia: 'cash' };
  const body = { ...about, reason: REASON };
  const { summary } = await withApproval({
    owner, staff, ask: { ...about, kind: 'customerRefund', targetId: String(customer.id), note: REASON }, act: () => staff.post(url, body),
  });
  assert.match(summary, /5\.00 ₪.*عن الطلب.*يوصله إشعار/);
  assert.equal((await staff.post(url, body)).status, 403, 'an approval is for once');
  const asked = await staff.post('/admin/staff-requests', { ...about, kind: 'customerRefund', targetId: String(customer.id), note: REASON, reason: REASON }).expect(200);
  await owner.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  for (const other of [{ amount: 50 }, { tellCustomer: false }, { orderId: undefined }]) {
    assert.equal((await staff.post(url, { ...body, ...other })).status, 403, `not another: ${JSON.stringify(other)}`);
  }
  assert.equal(await CustomerRefund.countDocuments(), 1);
});

test('the permanent deletion keeps the figures and forgets the words', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const order = await completed(customer, driver, 20);
  await owner.post(`/admin/customer-refunds/${customer.id}`, { amount: 5, reason: REASON, payVia: 'cash', orderId: String(order._id) }).expect(200);
  await owner.post(`/admin/commission-exemptions/order/${order._id}`, { reason: REASON }).expect(200);
  const staff = await h.dashboard(['users.view', 'customerRefunds.view', 'customerRefunds.manage', 'dashboard.money']);
  await staff.post('/admin/staff-requests', { kind: 'customerRefund', targetId: customer.id, amount: 3, payVia: 'cash', note: REASON, reason: REASON }).expect(200);
  await h.settle();
  await purgeDeletedAccount({ _id: order._id, userId: customer.id, role: 'customer', publicId: customer.publicId, documents: [] });
  const [refund, exemption] = [await CustomerRefund.findOne().lean(), await CommissionExemption.findOne().lean()];
  assert.deepEqual([refund.reason, refund.amount], ['', 5]);
  assert.deepEqual([exemption.reason, exemption.amount], ['', 1.16]);
  const request = await StaffRequest.findOne().lean();
  assert.deepEqual([request.reason, request.summary, request.target.label, request.details.note, request.details.amount], ['', '', '', '', 3]);
});
