// «حساب المصاري» (/admin/money-account) over the app's and the dashboard's
// own routes, on a real in-memory MongoDB: after every kind of money move,
// what the page says was received is the payments not undone, and what it
// says is still owed is what the dashboard shows, account by account. Then
// the owner's entries, the partners' shares, and who may see any of it.
const { after, before, beforeEach, mock, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const AccountActivity = require('../src/models/AccountActivity');
const CommissionAction = require('../src/models/CommissionAction');
const CommissionExemption = require('../src/models/CommissionExemption');
const CommissionPayment = require('../src/models/CommissionPayment');
const CommissionSetting = require('../src/models/CommissionSetting');
const CustomerRefund = require('../src/models/CustomerRefund');
const DemoKit = require('../src/models/DemoKit');
const DriverSubscriptionCharge = require('../src/models/DriverSubscriptionCharge');
const InsuranceEntry = require('../src/models/InsuranceEntry');
const MoneyEntry = require('../src/models/MoneyEntry');
const Order = require('../src/models/Order');
const StaffActivity = require('../src/models/StaffActivity');
const Store = require('../src/models/Store');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const StoreInvoice = require('../src/models/StoreInvoice');
const StoreOrder = require('../src/models/StoreOrder');
const User = require('../src/models/User');
const requireAdminSession = require('../src/middleware/requireAdminSession');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { adminCsrfProtection } = require('../src/security/adminCsrf');
const { splitCommission } = require('../src/services/commissionLedger');
const billing = require('../src/services/commissionBilling');
const { insuranceSettings, openCaseFromReturn, setInsuranceSettings, settlePickedUpStoreOrder } = require('../src/services/insurance');
const { readMoneyLedger } = require('../src/services/moneyLedgerReader');
const { describeActivity } = require('../src/services/activitySentence');
const storeBilling = require('../src/services/storeBilling');

const URL_BASE = '/admin/money-account';
const DAY = 24 * 60 * 60 * 1000;
const REASON = 'صار فيه مشكلة من عنا';
const cents = (value) => Math.round((Number(value) || 0) * 100);

before(async () => {
  await h.start('swifora_money_account');
  await Promise.all([
    AccountActivity, CommissionExemption, CustomerRefund, DriverSubscriptionCharge, InsuranceEntry, MoneyEntry, StoreBillingEntry, StoreInvoice,
  ].map((Model) => Model.createIndexes()));
  const gate = [requireAdminSession, adminCsrfProtection, requireAdminPermission];
  const admin = {
    commissions: 'adminCommissions',
    'commission-exemptions': 'adminCommissionExemptions',
    'customer-refunds': 'adminCustomerRefunds',
    insurance: 'adminInsurance',
    'payment-confirmation': 'adminPaymentConfirmation',
    'money-account': 'adminMoneyAccount',
    'staff-requests': 'adminStaffRequests',
  };
  for (const [base, file] of Object.entries(admin)) h.world.app.use(`/admin/${base}`, ...gate, require(`../src/routes/${file}`));
});
beforeEach(async () => {
  await h.reset();
  // 5 ₪ an order and 16% VAT; the insurance is on at 1 ₪.
  await CommissionSetting.create({ key: 'platform', type: 'fixed', value: 5, vatPercent: 16, subscriptionAmount: 149 });
  await setInsuranceSettings({ enabled: true, fee: 1 });
  await insuranceSettings({ fresh: true });
});
after(async () => { await h.settle(); await h.stop(); });

/** The server's clock, at [iso] from here on; [test] puts it back in the end. */
function clock(t) {
  t.after(() => mock.timers.reset());
  return (iso) => { mock.timers.reset(); mock.timers.enable({ apis: ['Date'], now: new Date(iso) }); };
}

const page = async (owner, query = 'range=month') => (await owner.get(`${URL_BASE}?${query}`).expect(200)).body;
const rowOf = ({ report }, key) => report.rows.find((row) => row.key === key) || report.totals.find((row) => row.key === key) || { charged: 0, received: 0, owed: 0 };

/** Every account: received is its payments not undone, owed is what the dashboard says. */
async function agrees(owner, moment) {
  const { accounts } = await readMoneyLedger();
  const sums = { received: 0, owed: 0 };
  for (const account of accounts) {
    const isDriver = account.side === 'driver';
    const payments = isDriver
      ? (await CommissionPayment.find({ driverId: account.id }).lean()).reduce((sum, row) => sum + cents(row.amount), 0)
      : (await StoreBillingEntry.find({ storeId: account.id, kind: 'payment', voidedAt: null }).lean()).reduce((sum, row) => sum - cents(row.amount), 0);
    const received = account.movements.filter((move) => move.col === 'received').reduce((sum, { net, vat }) => sum + net + vat, 0);
    const charged = account.movements.filter((move) => move.col === 'charged').reduce((sum, { net, vat }) => sum + net + vat, 0);
    const owed = Object.values(account.owed).reduce((sum, { net, vat }) => sum + net + vat, 0);
    let shown;
    if (isDriver) {
      const driver = await User.findById(account.id).lean();
      const orders = await Order.find({ providerId: account.id, status: { $in: ['accepted', 'fulfilling', 'completed'] } }).lean();
      shown = cents(splitCommission(orders, driver).unpaid);
    } else shown = Math.max(0, cents(await storeBilling.balanceOf((await Store.findById(account.id).lean())._id)));
    assert.equal(received, payments, `${moment}: ${account.side} received`);
    assert.equal(owed, shown, `${moment}: ${account.side} owed`);
    assert.equal(charged - received + account.waiting, owed, `${moment}: ${account.side} charged − received = owed`);
    assert.equal(account.owed.old, undefined, `${moment}: nothing unexplained`);
    assert.ok(!account.movements.some((move) => move.row === 'old'), `${moment}: nothing unexplained`);
    sums.received += received;
    sums.owed += owed;
  }
  const all = await page(owner, 'range=all');
  assert.equal(cents(all.report.squares.received), sums.received, `${moment}: the page's received`);
  assert.equal(cents(rowOf(all, 'total').owed), sums.owed, `${moment}: the page's owed`);
  for (const column of ['charged', 'received', 'owed']) {
    assert.equal(cents(rowOf(all, 'without')[column]) + cents(rowOf(all, 'insurance')[column]), cents(rowOf(all, 'total')[column]), `${moment}: ${column} adds up`);
    assert.equal(all.report.rows.reduce((sum, row) => sum + cents(row[column]), 0), cents(rowOf(all, 'without')[column]), `${moment}: ${column} rows add up`);
  }
  assert.equal(cents(all.report.net.owner) + cents(all.report.net.partner), cents(all.report.net.total), `${moment}: the shares are the net`);
  return all;
}

async function accepted(customer, driver, price = 20) {
  await User.updateOne({ _id: driver.id }, { $set: { isAvailable: true, blockedUntil: null } });
  const { _id } = await h.order(customer);
  await take(_id, customer, driver, price);
  return _id;
}

async function take(id, customer, driver, price = 20) {
  const sent = await driver.post('/api/offers', { orderId: String(id), price, estimatedTime: 15 });
  assert.equal(sent.status, 201, sent.text);
  const [offer] = (await customer.get(`/api/offers/order/${id}`).expect(200)).body;
  await customer.post(`/api/offers/${offer._id}/accept`).expect(200);
}

/** Accepted, then completed by the team: the insurance is settled by the server. */
async function completed(owner, customer, driver) {
  const id = await accepted(customer, driver);
  await owner.post(`/admin/orders/${id}/complete`, { reason: REASON }).expect(200);
  return id;
}

const driverDue = async (owner, driver) => (await owner.get(`/admin/payment-confirmation/${driver.id}`).expect(200)).body.driver.commissionDue;
const payAll = (owner, driver) => owner.put(`/admin/commissions/pay/${driver.id}`, { payVia: 'cash' }).expect(200);

async function payByCode(owner, driver, amount, kind = 'partial') {
  const made = await owner.post(`/admin/payment-confirmation/${driver.id}/code`, { kind, amount });
  assert.equal(made.status, 200, made.text);
  const used = await driver.post('/api/provider/commission/confirm-code', { code: made.body.code });
  assert.equal(used.status, 200, used.text);
}

test('a driver’s money, from the accepted order to the undone payment', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const first = await accepted(customer, driver);
  let now = await agrees(owner, 'accepted');
  assert.deepEqual(rowOf(now, 'driverCommission'), { key: 'driverCommission', charged: 5, received: 0, owed: 5 });
  assert.deepEqual(rowOf(now, 'commissionVat'), { key: 'commissionVat', charged: 0.8, received: 0, owed: 0.8 });
  assert.equal(rowOf(now, 'insurance').charged, 0, 'the insurance is owed once it is delivered');

  await owner.post(`/admin/orders/${first}/complete`, { reason: REASON }).expect(200);
  await completed(owner, customer, driver);
  now = await agrees(owner, 'completed');
  assert.equal(rowOf(now, 'insurance').owed, 2);

  // Part of it, by the code in his app: the insurance first.
  await payByCode(owner, driver, 5);
  now = await agrees(owner, 'part by code');
  assert.equal(now.report.squares.insuranceReceived, 2);
  assert.deepEqual([now.report.squares.received, now.report.squares.without], [5, 3]);

  const cancelled = await accepted(customer, driver);
  await agrees(owner, 'a third order');
  await owner.post(`/admin/orders/${cancelled}/cancel`, { reason: REASON }).expect(200);
  now = await agrees(owner, 'cancelled');
  assert.equal(rowOf(now, 'driverCommission').charged, 10);

  await payAll(owner, driver);
  now = await agrees(owner, 'paid in full');
  assert.equal(rowOf(now, 'total').owed, Math.max(0, await driverDue(owner, driver)));
  const pay = await CommissionAction.findOne({ driverId: driver.id, type: 'payment' }).sort({ at: -1 }).lean();
  await owner.post(`/admin/commissions/undo/${pay._id}`).expect(200);
  now = await agrees(owner, 'payment undone');
  assert.equal(now.report.squares.received, 5);

  // A paid order cancelled is his credit, and his next order uses it.
  await payAll(owner, driver);
  const paid = await accepted(customer, driver);
  await payAll(owner, driver);
  await owner.post(`/admin/orders/${paid}/cancel`, { reason: REASON }).expect(200);
  now = await agrees(owner, 'a paid order cancelled');
  assert.ok(rowOf(now, 'credit').received > 5);
  assert.ok(now.report.waiting > 5);
  await completed(owner, customer, driver);
  now = await agrees(owner, 'the credit used');
  assert.ok(now.report.waiting < 1);
});

test('«تصفير», an exemption and a due typed by hand, done and undone', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  await completed(owner, customer, driver);
  await completed(owner, customer, driver);
  await payByCode(owner, driver, 4);
  await owner.put(`/admin/commissions/reset/${driver.id}`).expect(200);
  let now = await agrees(owner, 'reset');
  assert.equal(now.report.squares.received, 4);
  const reset = await CommissionAction.findOne({ driverId: driver.id, type: 'reset' }).lean();
  await owner.post(`/admin/commissions/undo/${reset._id}`).expect(200);
  now = await agrees(owner, 'reset undone');
  assert.equal(rowOf(now, 'driverCommission').charged, 10);

  const let0ff = await completed(owner, customer, driver);
  const url = `/admin/commission-exemptions/order/${let0ff}`;
  const { exemption } = (await owner.post(url, { reason: REASON }).expect(200)).body;
  now = await agrees(owner, 'exempted');
  assert.equal(rowOf(now, 'driverCommission').charged, 10);
  await owner.post(`${url}/undo`, { exemptionId: exemption.id }).expect(200);
  now = await agrees(owner, 'exemption undone');
  assert.equal(rowOf(now, 'driverCommission').charged, 15);

  // The owner's page of him: what he owes typed by hand, up and down.
  const { fullName, email, phoneNumbers } = await User.findById(driver.id).lean();
  for (const commissionDue of [40, 7]) {
    const saved = await owner.put(`/admin/drivers/${driver.id}/profile`, {
      fullName, email, phone: phoneNumbers[0].number, governorate: h.GOVERNORATE, area: h.AREA, status: 'active', commissionDue,
    });
    assert.equal(saved.body.success, true, saved.text);
    now = await agrees(owner, `typed ${commissionDue}`);
    assert.equal(rowOf(now, 'total').owed, commissionDue);
    assert.notEqual(rowOf(now, 'manual').charged, 0);
  }
});

test('a driver’s free month, his subscription month and its end', async () => {
  const owner = await h.dashboard();
  const [customer, driver, free] = [await h.account('customer'), await h.account('provider'), await h.account('provider', { freeUntil: new Date(Date.now() + 9 * DAY) })];
  await completed(owner, customer, free);
  let now = await agrees(owner, 'free month');
  assert.equal(rowOf(now, 'driverCommission').charged, 0);
  assert.equal(rowOf(now, 'insurance').charged, 1, 'the insurance is the customers’, free month or not');

  const moved = await billing.setDriverPlanByAdmin(driver.id, 'subscription');
  assert.equal(moved.ok, true, moved.error);
  await billing.chargeStartedSubscriptions();
  await completed(owner, customer, driver);
  now = await agrees(owner, 'subscription');
  const month = rowOf(now, 'driverSubscription').charged;
  assert.ok(month > 0 && month <= 149, String(month));
  assert.equal(rowOf(now, 'driverCommission').charged, 0);
  await payAll(owner, driver);
  now = await agrees(owner, 'subscription paid');
  assert.equal(rowOf(now, 'driverSubscription').received, month);

  const { cycleEndsAt } = (await User.findById(driver.id).lean()).commissionBilling;
  await billing.runBillingSweep({ now: new Date(cycleEndsAt.getTime() + 1000) });
  now = await agrees(owner, 'the next month');
  assert.ok(rowOf(now, 'driverSubscription').charged > month);
});

test('a store’s money: its commission, payments, code, exemption, team lines and subscription', async () => {
  const owner = await h.dashboard();
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const plan = (body) => owner.put(`/admin/stores/${shop.storeId}/billing`, { enabled: true, ...body }).expect(200);
  await plan({ plan: 'commission', commissionType: 'fixed', commissionValue: 5 });
  const base = `/admin/stores/${shop.storeId}/billing`;

  // Priced by the store and agreed by the customer: the server books it.
  const place = async () => {
    const { _id } = await StoreOrder.create({
      storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: '2 شاورما', phone: '0590000011', location: 'البيرة', status: 'pending',
    });
    await shop.put(`/api/store-orders/store/${_id}/price`, { goodsPrice: 40 }).expect(200);
    const agreed = await customer.put(`/api/store-orders/${_id}/agree`, { goodsPrice: 40 });
    assert.equal(agreed.status, 200, agreed.text);
    return _id;
  };
  const first = await place();
  let now = await agrees(owner, 'store order agreed');
  assert.equal(rowOf(now, 'storeCommission').charged, 5);
  assert.equal(rowOf(now, 'commissionVat').charged, 0.8);

  await owner.post(`${base}/payments`, { kind: 'partial', amount: 2, payVia: 'cash' }).expect(200);
  await agrees(owner, 'store pays a part');
  await owner.post(`${base}/payments`, { payVia: 'cash' }).expect(200);
  now = await agrees(owner, 'store pays all');
  assert.ok(rowOf(now, 'total').owed < 1, 'a payment is in whole shekels');
  const { undoable } = (await owner.get(base).expect(200)).body.billing;
  await owner.post(`${base}/payments/${undoable.id}/undo`).expect(200);
  now = await agrees(owner, 'store payment undone');
  assert.equal(now.report.squares.received, 2);
  await owner.post(`${base}/payments`, { payVia: 'cash' }).expect(200);

  // A paid order cancelled gives its lines back; an unpaid one just goes.
  await owner.post(`/admin/stores/orders/${first}/cancel`, { reason: REASON }).expect(200);
  now = await agrees(owner, 'a paid store order cancelled');
  assert.equal(rowOf(now, 'storeCommission').charged, 0);
  assert.ok(now.report.waiting >= 5.8);
  const second = await place();
  await owner.post(`/admin/stores/orders/${second}/cancel`, { reason: REASON }).expect(200);
  await agrees(owner, 'an unpaid store order cancelled');

  await owner.post(`${base}/adjustments`, { amount: 12.5, note: 'رسوم تصوير' }).expect(200);
  await owner.post(`${base}/adjustments`, { amount: -2, note: 'خصم' }).expect(200);
  now = await agrees(owner, 'typed by the team');
  assert.equal(rowOf(now, 'manual').charged, 10.5);
  const third = await place();
  const made = await owner.post(`${base}/code`, { kind: 'full' });
  assert.equal(made.status, 200, made.text);
  const used = await shop.post('/api/stores/me/billing/confirm-code', { code: made.body.code });
  assert.equal(used.status, 200, used.text);
  now = await agrees(owner, 'store pays by code');
  assert.ok(rowOf(now, 'total').owed < 1, 'whole shekels');

  // Delivered, then let off its commission.
  await StoreOrder.updateOne({ _id: third }, { $set: { status: 'ready', pickedUpAt: new Date(), deliveredAt: new Date(), deliveryClosedAt: new Date() } });
  const delivery = await h.order(customer, { storeOrderId: third, goodsPrice: 40 });
  await Order.updateOne({ _id: delivery._id }, { $set: { status: 'completed', completedAt: new Date(), providerId: driver.id } });
  await StoreOrder.updateOne({ _id: third }, { $set: { orderId: delivery._id } });
  const url = `/admin/commission-exemptions/storeOrder/${third}`;
  const let0ff = await owner.post(url, { reason: REASON });
  assert.equal(let0ff.status, 200, let0ff.text);
  now = await agrees(owner, 'store order exempted');
  assert.equal(rowOf(now, 'storeCommission').charged, 0);
  await owner.post(`${url}/undo`, { exemptionId: let0ff.body.exemption.id }).expect(200);
  now = await agrees(owner, 'store exemption undone');
  assert.equal(rowOf(now, 'storeCommission').charged, 5);

  await owner.post(`${base}/payments`, { payVia: 'cash' });
  await plan({ plan: 'subscription', subscriptionAmount: 90 });
  await storeBilling.runStoreBillingSweep({});
  now = await agrees(owner, 'store subscription');
  assert.ok(rowOf(now, 'storeSubscription').charged > 0);
  const { cycleEndsAt } = (await Store.findById(shop.storeId).lean()).billing;
  await storeBilling.runStoreBillingSweep({ now: new Date(cycleEndsAt.getTime() + 1000) });
  await agrees(owner, 'the store’s next month');
});

// Its status stays «جاهز» when the customer takes it (storePickupFlow.js).
test('a pickup handed over by the store: a sale like the others, and the old debt it took is owed too', async () => {
  const owner = await h.dashboard();
  const [customer, shop] = [await h.account('customer'), await h.store()];
  await owner.put(`/admin/stores/${shop.storeId}/billing`, { enabled: true, plan: 'commission', commissionType: 'fixed', commissionValue: 5 }).expect(200);
  const { _id } = await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: '2 شاورما', phone: '0590000011', location: 'البيرة', status: 'pending',
  });
  await shop.put(`/api/store-orders/store/${_id}/price`, { goodsPrice: 40 }).expect(200);
  await customer.put(`/api/store-orders/${_id}/agree`, { goodsPrice: 40 }).expect(200);
  await StoreOrder.updateOne({ _id }, { $set: { status: 'ready', readyAt: new Date(), fulfillment: 'pickup', debtCharge: 3 } });
  const before = await agrees(owner, 'a pickup waiting');
  await shop.put(`/api/store-orders/store/${_id}/picked-up`).expect(200);
  const now = await agrees(owner, 'a pickup handed over');
  const charged = (page) => ['storeCommission', 'commissionVat', 'insurance'].map((row) => rowOf(page, row).charged);
  assert.deepEqual([charged(before), charged(now)], [[5, 0.8, 1], [5, 0.8, 4]]);
  const { money } = (await owner.get(`/admin/stores/orders/${_id}/file`).expect(200)).body.file;
  assert.deepEqual([money.pickup, money.done, money.commission.total], [true, true, 5.8]);
});

test('insurance: credit for a customer, cash back from his wallet, and what the platform pays itself', async () => {
  const owner = await h.dashboard();
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  await completed(owner, customer, driver);
  await owner.post(`/admin/insurance/customers/${customer.id}/credit`, { fromAccountId: String(driver.id), amount: 6, reason: REASON }).expect(200);
  await owner.post(`/admin/insurance/customers/${customer.id}/credit`, { fromAccountId: String(shop.id), amount: 3, reason: REASON }).expect(200);
  let now = await agrees(owner, 'charged for the customer');
  assert.equal(rowOf(now, 'insurance').owed, 10);
  assert.equal(now.report.squares.wallets, 10);

  await payAll(owner, driver);
  now = await agrees(owner, 'the driver paid');
  const kept = now.report.net.total;
  assert.equal(now.report.squares.insurance, 7);
  const { refunded } = (await owner.post(`/admin/insurance/customers/${customer.id}/refund`).expect(200)).body;
  now = await agrees(owner, 'the wallet given back in cash');
  assert.equal(now.report.squares.insuranceGivenBack, refunded);
  assert.equal(now.report.squares.insurance, Math.round((7 - refunded) * 100) / 100);
  assert.equal(now.report.squares.wallets, 0);
  assert.equal(now.report.net.total, kept, 'his money, not theirs');

  // A compensation paid by the platform: off the net, once, when it is used.
  await owner.post(`/admin/insurance/accounts/${driver.id}/compensate`, { amount: 4, reason: REASON }).expect(200);
  await owner.post(`/admin/insurance/accounts/${shop.id}/compensate`, { amount: 5, reason: REASON }).expect(200);
  await agrees(owner, 'compensated');
  await completed(owner, customer, driver);
  now = await agrees(owner, 'the compensation used');
  assert.ok(rowOf(now, 'platform').received < 0);
  assert.equal(cents(now.report.net.parts.platform), cents(rowOf(now, 'platform').received));
  assert.equal(cents(now.report.net.parts.received) + cents(now.report.net.parts.platform), cents(rowOf(now, 'without').received));
});

test('a refused order: the customer’s debt, paid with his next orders, goes to the driver it harmed', async () => {
  const owner = await h.dashboard();
  const [customer, harmed, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.account('provider'), await h.store()];
  const refused = await accepted(customer, harmed);
  const opened = await openCaseFromReturn({ order: await Order.findById(refused).lean(), deliveryReturn: { reason: 'customer_refused' } });
  await owner.post(`/admin/insurance/cases/${opened._id}/decide`, { decision: 'debt', providerAmount: 9, reason: REASON }).expect(200);
  await Order.updateOne({ _id: refused }, { $set: { status: 'cancelled' } });
  await agrees(owner, 'a debt on the customer');

  // 4 with a delivery, taken by its driver; 5 with an order he picked up himself.
  const carried = await h.order(customer);
  await Order.updateOne({ _id: carried._id }, { $set: { debtCharge: 4 } });
  await take(carried._id, customer, driver);
  await owner.post(`/admin/orders/${carried._id}/complete`, { reason: REASON }).expect(200);
  let now = await agrees(owner, 'a part of the debt with a delivery');
  assert.equal(rowOf(now, 'insurance').owed, 5, 'the fee and the 4 are with the driver');
  assert.equal(now.report.waiting, 5, 'and all of it is the harmed driver’s');
  const pickup = await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: '2 شاورما', phone: '0590000011', fulfillment: 'pickup', location: 'المحل', status: 'ready', debtCharge: 5,
  });
  await settlePickedUpStoreOrder(pickup.toObject());
  now = await agrees(owner, 'the rest with a pickup');
  assert.equal(rowOf(now, 'insurance').owed, 10);
  assert.equal(now.report.waiting, 9);

  // He uses it for his own commission: a passage from one row to another.
  await completed(owner, customer, harmed);
  now = await agrees(owner, 'the compensation used');
  assert.equal(now.report.squares.received, 0);
  assert.equal(now.report.squares.insurance, -cents(now.report.squares.without) / 100);
});

test('an ended order put back in its place, before a payment and after', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  for (const paid of [false, true]) {
    const id = await accepted(customer, driver);
    if (paid) await payAll(owner, driver);
    await owner.post(`/admin/orders/${id}/cancel`, { reason: REASON }).expect(200);
    await agrees(owner, `cancelled, paid ${paid}`);
    await Order.updateOne({ _id: id }, { $set: { cancelledAt: new Date(Date.now() - 60 * 1000) } });
    await User.updateOne({ _id: driver.id }, { $set: { isAvailable: true, blockedUntil: null } });
    const url = `/admin/orders/${id}/undo`;
    const { plan } = (await owner.get(url).expect(200)).body;
    assert.equal(plan.to, 'accepted');
    await owner.post(url, { key: plan.key, reason: REASON }).expect(200);
    const now = await agrees(owner, `put back, paid ${paid}`);
    assert.equal(rowOf(now, 'driverCommission').charged, paid ? 10 : 5);
    await owner.post(`/admin/orders/${id}/complete`, { reason: REASON }).expect(200);
    await agrees(owner, `completed, paid ${paid}`);
  }
});

test('money given back to a customer comes off the net, and comes back when it is cancelled', async () => {
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const id = await completed(owner, customer, driver);
  await payAll(owner, driver);
  const before = (await page(owner)).report.net.total;
  const { refund } = (await owner.post(`/admin/customer-refunds/${customer.id}`, {
    amount: 15, reason: REASON, payVia: 'cash', orderId: String(id), requestId: 'press-0001-aa',
  }).expect(200)).body;
  let now = await agrees(owner, 'refunded');
  assert.equal(now.report.net.parts.refunds, -15);
  assert.equal(cents(now.report.net.total), cents(before) - 1500);
  await CustomerRefund.updateOne({ _id: refund.id }, { $set: { cancelledAt: new Date() } });
  now = await agrees(owner, 'refund cancelled');
  assert.equal(now.report.net.total, before);
});

test('a demo account is in no figure, and a deleted one keeps what it paid', async () => {
  const owner = await h.dashboard();
  const [customer, driver, demo] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  await completed(owner, customer, driver);
  await completed(owner, customer, demo);
  await payAll(owner, demo);
  const kit = '64b7f0c2a1b2c3d4e5f60718';
  await User.updateOne({ _id: demo.id }, { $set: { demoKitId: kit } });
  await Order.updateMany({ providerId: demo.id }, { $set: { demoKitId: kit } });
  let now = (await page(owner, 'range=all'));
  assert.deepEqual([now.report.squares.received, rowOf(now, 'driverCommission').charged, rowOf(now, 'insurance').charged], [0, 5, 1]);

  await payByCode(owner, driver, 3);
  await User.updateOne({ _id: driver.id }, { $set: { deleted: true } });
  now = await page(owner, 'range=all');
  assert.equal(now.report.squares.received, 3);
  assert.equal(rowOf(now, 'total').owed, 0, 'no list of what is owed has him');
  assert.equal(now.report.owedByGone, 3.8);
});

test('a demo kit is in no figure after its accounts are deleted too', async () => {
  const owner = await h.dashboard();
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  await completed(owner, customer, driver);
  await payAll(owner, driver);
  await completed(owner, customer, driver);
  await owner.put(`/admin/stores/${shop.storeId}/billing`, { enabled: true, plan: 'commission', commissionType: 'fixed', commissionValue: 5 }).expect(200);
  await owner.post(`/admin/stores/${shop.storeId}/billing/adjustments`, { amount: 30, note: 'تجربة' }).expect(200);
  await owner.post(`/admin/stores/${shop.storeId}/billing/payments`, { payVia: 'cash' }).expect(200);
  assert.ok((await page(owner, 'range=all')).report.squares.received > 30, 'it is all counted while they are real accounts');
  const kit = await DemoKit.create({
    name: 'عرض', login: 'demo1', expiresAt: new Date(Date.now() + DAY), customerId: customer.id, providerId: driver.id, storeUserId: shop.id, storeId: shop.storeId,
  });
  await User.updateMany({ _id: { $in: [customer.id, driver.id, shop.id] } }, { $set: { demoKitId: kit._id } });
  await Order.updateMany({}, { $set: { demoKitId: kit._id } });

  for (const url of [`drivers/${driver.id}`, `stores/${shop.storeId}`, `users/${customer.id}`]) {
    const gone = await owner.del(`/admin/${url}`);
    assert.equal(gone.body.success, true, gone.text);
  }
  assert.equal(await User.countDocuments({ demoKitId: kit._id }), 0);
  const { report } = await page(owner, 'range=all');
  assert.deepEqual([report.squares.received, report.squares.insurance, report.squares.wallets, report.net.total, report.owedByGone, report.waiting], [0, 0, 0, 0, 0, 0]);
  assert.ok([...report.rows, ...report.totals].every((row) => row.charged === 0 && row.received === 0 && row.owed === 0));
});

test('a deleted driver who had settled everything owes nothing, whether his payments were kept or not', async () => {
  const owner = await h.dashboard();
  const [customer, marked, removed, owing] = [await h.account('customer'), await h.account('provider'), await h.account('provider'), await h.account('provider')];
  for (const driver of [marked, removed, owing]) await completed(owner, customer, driver);
  // As on old accounts: marked as paid, with no payment row.
  await User.updateMany({ _id: { $in: [marked.id, removed.id] } }, { $set: { commissionPaid: true, commissionPaidAt: new Date(), insuranceDue: 0, commissionAdjustment: 0 } });
  await User.updateOne({ _id: marked.id }, { $set: { deleted: true } });
  assert.equal((await page(owner, 'range=all')).report.owedByGone, 0, 'marked as deleted');
  for (const driver of [removed, owing]) {
    const gone = await owner.del(`/admin/drivers/${driver.id}`);
    assert.equal(gone.body.success, true, gone.text);
  }
  assert.equal(await User.countDocuments({ _id: { $in: [removed.id, owing.id] } }), 0);
  assert.equal((await page(owner, 'range=all')).report.owedByGone, 6.8, 'only the one who did owe');
});

test('«تصفير» after his compensation paid his commission: the insurance money is his again', async () => {
  const owner = await h.dashboard();
  const [customer, harmed, driver] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const refused = await accepted(customer, harmed);
  const opened = await openCaseFromReturn({ order: await Order.findById(refused).lean(), deliveryReturn: { reason: 'customer_refused' } });
  await owner.post(`/admin/insurance/cases/${opened._id}/decide`, { decision: 'debt', providerAmount: 9, reason: REASON }).expect(200);
  await Order.updateOne({ _id: refused }, { $set: { status: 'cancelled' } });
  const carried = await h.order(customer);
  await Order.updateOne({ _id: carried._id }, { $set: { debtCharge: 9 } });
  await take(carried._id, customer, driver);
  await owner.post(`/admin/orders/${carried._id}/complete`, { reason: REASON }).expect(200);
  await payAll(owner, driver);
  let now = await agrees(owner, 'the debt paid');
  const kept = now.report.net.total;
  const { insurance } = now.report.squares;

  await accepted(customer, harmed);
  now = await agrees(owner, 'the compensation used');
  assert.equal(cents(now.report.squares.insurance), cents(insurance) - 580);
  await owner.put(`/admin/commissions/reset/${harmed.id}`).expect(200);
  now = await agrees(owner, 'reset');
  assert.deepEqual([now.report.squares.insurance, now.report.net.total, now.report.waiting], [insurance, kept, 9]);
  assert.equal(rowOf(now, 'manual').charged, 0);

  // The same when the platform gave it, and with «تصفير الكل».
  const helped = await h.account('provider');
  await owner.post(`/admin/insurance/accounts/${helped.id}/compensate`, { amount: 9, reason: REASON }).expect(200);
  await accepted(customer, helped);
  assert.notEqual((await agrees(owner, 'the platform’s used')).report.net.parts.platform, 0);
  await owner.put('/admin/commissions/reset-all').expect(200);
  now = await agrees(owner, 'all reset');
  assert.deepEqual([now.report.net.parts.platform, now.report.net.total, now.report.waiting], [0, kept, 18]);
});

test('a month that is over keeps its figures when what was paid too much in it is used later', async (t) => {
  const setNow = clock(t);
  setNow('2035-01-30T10:00:00Z');
  let owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer, { createdAt: new Date() });
  await take(_id, customer, driver);
  await payAll(owner, driver);
  await owner.post(`/admin/orders/${_id}/cancel`, { reason: REASON }).expect(200);
  const january = (await page(owner)).report;
  assert.equal(january.net.total, 5, 'all he paid waits for him, and none of it is VAT');

  setNow('2035-02-02T10:00:00Z');
  owner = await h.dashboard();
  await owner.post(`/admin/insurance/customers/${customer.id}/credit`, { fromAccountId: String(driver.id), amount: 4, reason: REASON }).expect(200);
  await agrees(owner, 'used in February');
  const after = (await page(owner, 'range=lastMonth')).report;
  assert.deepEqual([after.net, after.squares.received, after.squares.insurance], [january.net, january.squares.received, january.squares.insurance]);
  const february = (await page(owner)).report;
  assert.deepEqual([february.squares.received, february.squares.insurance, february.net.total], [0, 4, -4], 'the passage is on its own day');
});

test('a due typed for a driver with credit, then an older paid order cancelled: the typed change stays what it was', async (t) => {
  const setNow = clock(t);
  setNow('2035-01-10T10:00:00Z');
  const owner = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const ids = [];
  for (let i = 0; i < 2; i += 1) {
    await User.updateOne({ _id: driver.id }, { $set: { isAvailable: true, blockedUntil: null } });
    const { _id } = await h.order(customer, { createdAt: new Date() });
    await take(_id, customer, driver);
    ids.push(_id);
  }
  await payAll(owner, driver);
  setNow('2035-01-10T10:05:00Z');
  await owner.post(`/admin/orders/${ids[0]}/cancel`, { reason: REASON }).expect(200);
  setNow('2035-01-10T10:10:00Z');
  const { fullName, email, phoneNumbers } = await User.findById(driver.id).lean();
  const saved = await owner.put(`/admin/drivers/${driver.id}/profile`, {
    fullName, email, phone: phoneNumbers[0].number, governorate: h.GOVERNORATE, area: h.AREA, status: 'active', commissionDue: 3,
  });
  assert.equal(saved.body.success, true, saved.text);
  const typed = rowOf(await agrees(owner, 'typed'), 'manual').charged;
  setNow('2035-01-10T10:15:00Z');
  await owner.post(`/admin/orders/${ids[1]}/cancel`, { reason: REASON }).expect(200);
  assert.equal(rowOf(await agrees(owner, 'the second cancelled'), 'manual').charged, typed);
});

test('a store order whose price went down after it was paid: the difference is off that order', async (t) => {
  const setNow = clock(t);
  setNow('2035-01-28T10:00:00Z');
  let owner = await h.dashboard();
  const [customer, shop] = [await h.account('customer'), await h.store()];
  const base = `/admin/stores/${shop.storeId}/billing`;
  await owner.put(base, { enabled: true, plan: 'commission', commissionType: 'percent', commissionValue: 10 }).expect(200);
  const place = async (goodsPrice) => {
    const { _id } = await StoreOrder.create({
      storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: '2 شاورما', phone: '0590000011', location: 'البيرة', status: 'pending', createdAt: new Date(),
    });
    await shop.put(`/api/store-orders/store/${_id}/price`, { goodsPrice }).expect(200);
    await customer.put(`/api/store-orders/${_id}/agree`, { goodsPrice }).expect(200);
    return _id;
  };
  const first = await place(100);
  await owner.post(`${base}/payments`, { payVia: 'cash' }).expect(200);
  setNow('2035-02-01T10:00:00Z');
  owner = await h.dashboard();
  await CommissionSetting.updateOne({ key: 'platform' }, { $set: { vatPercent: 0 } });
  await place(200);
  await shop.put(`/api/store-orders/store/${first}/price-change`, { goodsPrice: 50 }).expect(200);
  const agreed = await customer.put(`/api/store-orders/${first}/price-change/accept`, { goodsPrice: 50 });
  assert.equal(agreed.status, 200, agreed.text);

  await agrees(owner, 'the price went down');
  const [january, february] = [await page(owner, 'range=lastMonth'), await page(owner)];
  assert.deepEqual([rowOf(january, 'storeCommission').charged, rowOf(january, 'commissionVat').charged], [5, 0.8]);
  assert.deepEqual([rowOf(february, 'storeCommission').charged, rowOf(february, 'commissionVat').charged], [20, 0]);
});

test('an amount with nothing behind it is a line of its own', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider', { commissionAdjustment: 33 });
  await User.updateOne({ _id: driver.id }, { $set: { commissionAdjustment: 33 } });
  const now = await page(owner, 'range=all');
  assert.deepEqual(rowOf(now, 'old'), { key: 'old', charged: 33, received: 0, owed: 33 });
  assert.equal(rowOf(await page(owner), 'old').charged, 33, 'it has no day: the first month with money has it');
  assert.equal(rowOf(await page(owner, 'range=lastMonth'), 'old').charged, 0);
});

test('the owner writes an expense, a withdrawal and an addition: once each, edited, cancelled, back', async () => {
  const owner = await h.dashboard();
  const { today } = await page(owner);
  const add = (body) => owner.post(`${URL_BASE}/entries`, { day: today, ...body });
  const presses = await Promise.all([1, 2].map(() => add({ kind: 'expense', amount: '99.99', purpose: 'ads', note: '<b>فيسبوك</b>', payVia: 'cash', requestId: 'screen-one-0001' })));
  assert.deepEqual(presses.map((res) => res.status).sort(), [200, 409]);
  assert.equal(presses.find((res) => res.status === 409).body.code, 'ALREADY_RECORDED');
  // The answer was lost, and the amount was changed before the second press.
  const changed = await add({ kind: 'expense', amount: '9.99', purpose: 'ads', note: '<b>فيسبوك</b>', payVia: 'cash', requestId: 'screen-one-0001' });
  assert.deepEqual([changed.status, changed.body.code], [409, 'RECORDED_DIFFERENT']);
  assert.match(changed.body.message, /99\.99 ₪/);
  assert.equal((await add({ kind: 'expense', amount: '1.500', purpose: 'ads' })).status, 400, '«1,500» as the box sends it');
  await add({ kind: 'withdrawal', amount: 50, purposeText: 'سلفة للبيت' }).expect(200);
  await add({ kind: 'addition', amount: 20, purposeText: 'رأس مال' }).expect(200);
  assert.equal((await add({ kind: 'gift', amount: 5, purposeText: 'هدية' })).status, 400);
  assert.equal((await add({ kind: 'expense', amount: 5, purpose: 'ads', day: '2030-01-01' })).status, 400);

  let now = await page(owner);
  assert.deepEqual(now.entries.map((entry) => entry.kind), ['addition', 'withdrawal', 'expense']);
  assert.deepEqual([now.report.net.parts.expense, now.report.net.parts.withdrawal, now.report.net.parts.addition], [-99.99, -50, 20]);
  assert.equal(now.report.net.total, -129.99);
  assert.equal(cents(now.report.net.owner) + cents(now.report.net.partner), -12999);

  const expense = now.entries.at(-1);
  const change = { amount: 80, purpose: 'other', purposeText: 'قرطاسية', day: today, version: expense.version };
  const twoScreens = await Promise.all([1, 2].map((n) => owner.put(`${URL_BASE}/entries/${expense.id}`, { ...change, amount: 80 + n })));
  assert.deepEqual(twoScreens.map((res) => res.status).sort(), [200, 409], 'the later screen is told');
  assert.equal(twoScreens.find((res) => res.status === 409).body.code, 'ENTRY_CHANGED');
  now = await page(owner);
  const edited = now.entries.find((entry) => entry.id === expense.id);
  assert.deepEqual([edited.title, edited.history.length, edited.history[0].amount], ['قرطاسية', 1, 99.99]);

  await owner.post(`${URL_BASE}/entries/${edited.id}/cancel`, { version: edited.version }).expect(200);
  assert.equal((await owner.post(`${URL_BASE}/entries/${edited.id}/cancel`, { version: edited.version })).status, 409);
  now = await page(owner);
  const cancelled = now.entries.find((entry) => entry.id === edited.id);
  assert.ok(cancelled.cancelledAt, 'it stays in the list');
  assert.equal(now.report.net.parts.expense, 0);
  await owner.post(`${URL_BASE}/entries/${edited.id}/restore`, { version: cancelled.version }).expect(200);
  assert.equal(cents((await page(owner)).report.net.parts.expense), -cents(edited.amount));
  assert.equal((await owner.put(`${URL_BASE}/entries/${kitId()}`, change)).status, 404);
});

const kitId = () => '64b7f0c2a1b2c3d4e5f60719';

test('the shares: from the chosen day on, once, and what was before keeps its percent', async () => {
  const owner = await h.dashboard();
  const { today, share } = await page(owner);
  assert.equal(share.percent, 50);
  const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - DAY).toISOString().slice(0, 10);
  for (const [day, amount] of [[yesterday, 100], [today, 200]]) {
    await owner.post(`${URL_BASE}/entries`, { kind: 'addition', amount, purposeText: 'تجربة', day }).expect(200);
  }
  const put = (body) => owner.put(`${URL_BASE}/share`, { fromDay: today, version: share.version, ...body });
  for (const percent of [-1, 101, 33.333, '', 'x']) assert.equal((await put({ percent })).status, 400, String(percent));
  assert.equal((await put({ percent: 60, fromDay: '2030-01-01' })).status, 400);
  const both = await Promise.all([put({ percent: 70, partnerName: 'سامر' }), put({ percent: 70, partnerName: 'سامر' })]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);

  const now = await page(owner, `from=${yesterday}&to=${today}`);
  assert.deepEqual([now.report.net.total, now.report.net.owner, now.report.net.partner], [300, 190, 110]);
  assert.deepEqual([now.share.percent, now.share.partnerName, now.report.net.percents.length], [70, 'سامر', 2]);
  assert.equal((await page(owner, `from=${yesterday}&to=${yesterday}`)).report.net.owner, 50);

  // Put back on the same day: it never changed.
  await put({ percent: 50, version: now.share.version }).expect(200);
  const back = await page(owner, `from=${yesterday}&to=${today}`);
  assert.deepEqual([back.report.net.percents, back.report.net.owner], [[{ percent: 50, fromDay: '' }], 150]);
});

test('the owner only: staff are refused everywhere, and the log says what he did', async () => {
  const owner = await h.dashboard();
  const staff = await h.dashboard(['dashboard.money', 'commissions.view', 'commissions.pay', 'drivers.view', 'stores.view', 'storeBilling.view']);
  const { today } = await page(owner);
  const { entry } = (await owner.post(`${URL_BASE}/entries`, { kind: 'withdrawal', amount: 50, purposeText: 'سلفة', day: today }).expect(200)).body;
  const calls = [
    staff.get(URL_BASE),
    staff.post(`${URL_BASE}/entries`, { kind: 'addition', amount: 5, purposeText: 'تجربة', day: today }),
    staff.put(`${URL_BASE}/entries/${entry.id}`, { amount: 1, purposeText: 'تجربة', day: today, version: entry.version }),
    staff.post(`${URL_BASE}/entries/${entry.id}/cancel`, { version: entry.version }),
    staff.post(`${URL_BASE}/entries/${entry.id}/restore`, { version: entry.version }),
    staff.put(`${URL_BASE}/share`, { percent: 0, fromDay: today, version: 0 }),
  ];
  for (const res of await Promise.all(calls)) assert.equal(res.status, 403, res.text);
  assert.equal(await MoneyEntry.countDocuments(), 1);

  await h.settle();
  const line = await StaffActivity.findOne({ path: /money-account\/entries$/, success: true }).lean();
  assert.equal(line.actorIsOwner, true);
  assert.match(describeActivity(line).headline, /50\.00 ₪/);
});
