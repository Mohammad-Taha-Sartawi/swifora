// The order insurance and the insurance wallets (the owner, 2026-12-13).
//
// Every price a customer accepts carries [fee] more shekels (1 by default,
// set in the dashboard): a driver's 20 is 21 for the customer, a store's 50
// is 51. The driver takes it in cash (with the store's, which he pays the
// store) and owes it to the platform; the store owes the platform its own.
// For the customer it is credit in their wallet once the order is delivered.
//
// When the driver says, after starting, that the customer refused the order
// or did not answer, a case is opened (InsuranceCase). The team drops it or
// decides the customer owes an amount, shared by the driver and the store it
// harmed. The customer's credit pays first; the rest is paid in parts (at
// least 2 shekels) with the customer's next orders, which cannot be made
// without agreeing to it. Each payment goes at once to those harmed, split by
// what each is owed, by taking it off what they owe the platform (a driver's
// insuranceDue, a store's billing): it may go below zero, and later
// commissions fill it.
//
// The team can also give a customer credit taken from a driver or a store
// that let them down, and pay a deleted account's credit back.
const mongoose = require('mongoose');
const AppFeature = require('../models/AppFeature');
const InsuranceEntry = require('../models/InsuranceEntry');
const InsuranceCase = require('../models/InsuranceCase');
const Order = require('../models/Order');
const Store = require('../models/Store');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { NOT_HIS, hisHere, wholePlatform } = require('./placeScope');
const { executeTransaction } = require('./transaction');
const { isStoreDelivery, openPickupFilter } = require('./storePickup');

const KEY = 'insurance';
const DEFAULT_FEE = 1;
const MAX_FEE = 20;
const MIN_INSTALLMENT = 2;
const MAX_CASE_AMOUNT = 10000;
const CACHE_MS = 5000;
// Orders still on their way: a debt part they carry is not owed twice. A
// delivery's part moves to its Order at "ready"; a pickup's («استلام من
// المحل») stays on the store order until the store closes it.
const LIVE_ORDER_STATUSES = ['pending', 'offered', 'accepted', 'fulfilling'];
const LIVE_STORE_ORDER_STATUSES = ['pending', 'priced', 'preparing'];
const CUSTOMER_FAULT_REASONS = Object.freeze(['customer_refused', 'customer_unreachable']);

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const cents = (value) => Math.round((Number(value) || 0) * 100);
const shortId = (id) => String(id || '').slice(-8);

class InsuranceError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.code = code;
    this.status = status;
    Object.assign(this, extra);
  }
}

// ---- The setting -----------------------------------------------------------

let cached = null;
let cachedAt = 0;

function stateOf(doc) {
  const amount = Number(doc?.amount);
  return {
    enabled: doc?.enabled === true,
    fee: Number.isFinite(amount) && amount > 0 ? round2(amount) : DEFAULT_FEE,
    updatedAt: doc?.updatedAt || null,
  };
}

/** { enabled, fee, updatedAt }, cached for a few seconds. */
async function insuranceSettings({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cachedAt < CACHE_MS) return cached;
  const doc = await AppFeature.findOne({ key: KEY }).lean();
  cached = stateOf(doc);
  cachedAt = Date.now();
  return cached;
}

/** Whether one of [accountIds] was left out of the insurance by the owner. */
async function anyExempt(accountIds) {
  const ids = accountIds.filter(Boolean);
  return ids.length > 0
    && Boolean(await User.exists({ _id: { $in: ids }, 'insuranceExempt.at': { $ne: null } }));
}

/**
 * The fee a price gets now, for the customer who pays it and the store it is
 * from (its account), if any: { fee, exempt }. 0 while the insurance is off,
 * and [exempt] when one of them is left out of it.
 */
async function feeFor({ customerId, storeUserId = null }) {
  const settings = await insuranceSettings();
  if (!settings.enabled) return { fee: 0, exempt: false };
  const exempt = await anyExempt([customerId, storeUserId]);
  return { fee: exempt ? 0 : settings.fee, exempt };
}

/** The same for the driver's price on a delivery [order]. */
async function feeForOrder(order) {
  const storeOrder = order?.storeOrderId
    ? await StoreOrder.findById(order.storeOrderId).select('storeUserId').lean()
    : null;
  return feeFor({ customerId: order?.customerId, storeUserId: storeOrder?.storeUserId });
}

/**
 * The owner leaves a customer or a store out of the insurance ([exempt]), or
 * brings the account back: for the prices accepted from now on. What was
 * booked before, the wallet and its credit stay as they are.
 */
async function setInsuranceExempt({ accountId, exempt, admin = {}, now = new Date() }) {
  if (typeof exempt !== 'boolean') throw new InsuranceError('INVALID', 'حدد: مستثنى من التأمين أو لا.');
  const account = await User.findOneAndUpdate(
    { _id: accountId, role: { $in: ['customer', 'store'] }, 'insuranceExempt.at': exempt ? null : { $ne: null } },
    exempt
      ? { $set: { insuranceExempt: { at: now, by: mongoose.isValidObjectId(admin.id) ? admin.id : null, byName: admin.name || '' } } }
      : { $unset: { insuranceExempt: 1 } },
    { returnDocument: 'after' },
  ).select('role fullName').lean();
  if (account) return account;
  if (await User.exists({ _id: accountId, role: { $in: ['customer', 'store'] } })) {
    throw new InsuranceError('UNCHANGED', exempt ? 'الحساب مستثنى من التأمين من قبل.' : 'الحساب مش مستثنى من التأمين.', 409);
  }
  throw new InsuranceError('NOT_FOUND', 'الاستثناء من التأمين لزبون أو متجر بس.', 404);
}

/** The dashboard's { enabled, fee }: { value } or { error }. */
function settingsInput(body) {
  const enabled = body?.enabled;
  if (typeof enabled !== 'boolean') return { error: 'حدد هل التأمين مفعّل.' };
  const fee = round2(body?.fee);
  if (!(fee > 0) || fee > MAX_FEE || cents(fee) % 50 !== 0) {
    return { error: `مبلغ التأمين من 0.5 إلى ${MAX_FEE} ₪، بأنصاف الشيكل.` };
  }
  return { value: { enabled, fee } };
}

async function setInsuranceSettings({ enabled, fee }) {
  const doc = await AppFeature.findOneAndUpdate(
    { key: KEY },
    { $set: { enabled, amount: fee, updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  cached = stateOf(doc);
  cachedAt = Date.now();
  return cached;
}

function resetInsuranceCacheForTesting() {
  cached = null;
  cachedAt = 0;
}

// ---- Balances ---------------------------------------------------------------

/** The sum of an account's settled lines (a customer: + credit, - debt). */
async function settledBalance(accountId, { session = null, role = 'customer' } = {}) {
  const [row] = await InsuranceEntry.aggregate([
    { $match: { accountId: new mongoose.Types.ObjectId(String(accountId)), role, state: 'settled', kind: { $ne: 'collected' } } },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]).session(session);
  return round2(row?.total || 0);
}

/** What a customer owes now, in shekels (0 when nothing). */
async function customerDebt(customerId, options = {}) {
  return round2(Math.max(0, -(await settledBalance(customerId, options))));
}

/** Why a customer who owes [debt] cannot delete the account, to them. */
function debtBlocksDeletionMessage(debt) {
  return `لا يمكن حذف حسابك لأن عليك ${debt.toFixed(2)} ₪ دين تأمين. ادفعه مع طلبك الجاي أو احكي مع الدعم، وبعدها اطلب الحذف.`;
}

// ---- Paying those harmed ----------------------------------------------------

/**
 * [pay] agorot split by [parts] (agorot), nobody above their own part; what
 * rounding leaves goes to those who still have room, in order.
 */
function splitInShares(parts, pay) {
  const total = parts.reduce((sum, part) => sum + part, 0);
  let given = 0;
  const shares = parts.map((part) => {
    const share = Math.min(part, Math.floor((pay * part) / total));
    given += share;
    return share;
  });
  for (let i = 0; i < parts.length && given < pay; i += 1) {
    const extra = Math.min(parts[i] - shares[i], pay - given);
    shares[i] += extra;
    given += extra;
  }
  return shares;
}

/**
 * [amount] of the customer's money goes to those their debts harmed, split by
 * what each is still owed (the owner: «بينقسم عليهم»), each share taken off
 * what they owe the platform. Returns what was paid.
 */
async function payDebts(customerId, amount, { session = null, now = new Date(), orderId = null } = {}) {
  const cases = await InsuranceCase.find({ customerId, status: 'debt' }).sort({ decidedAt: 1 }).session(session);
  const rows = [];
  for (const insuranceCase of cases) {
    insuranceCase.beneficiaries.forEach((beneficiary, index) => {
      const owed = cents(beneficiary.amount) - cents(beneficiary.paid);
      if (owed > 0) rows.push({ insuranceCase, index, beneficiary, owed });
    });
  }
  const owedTotal = rows.reduce((sum, row) => sum + row.owed, 0);
  const pay = Math.min(cents(amount), owedTotal);
  if (!(pay > 0)) return 0;

  // Shares by what each is owed.
  const shares = splitInShares(rows.map((row) => row.owed), pay);
  const touched = new Set();
  for (let i = 0; i < rows.length; i += 1) {
    if (!(shares[i] > 0)) continue;
    const { insuranceCase, index, beneficiary } = rows[i];
    const share = shares[i] / 100;
    await compensate({ insuranceCase, beneficiary, amount: share, session, now, orderId });
    insuranceCase.beneficiaries[index].paid = round2(beneficiary.paid + share);
    insuranceCase.paid = round2(insuranceCase.paid + share);
    touched.add(insuranceCase);
  }
  for (const insuranceCase of touched) {
    if (cents(insuranceCase.paid) >= cents(insuranceCase.total)) insuranceCase.status = 'paid';
    await insuranceCase.save({ session });
  }
  return pay / 100;
}

/**
 * What a driver's insuranceDue rose by after [since]: the insurance he
 * collected (+), what the team charged him for a customer (+), less what he
 * was compensated (-). A payment code settles his insurance as of the time
 * the code was made; this part stays owed (2026-12-18 audit).
 * [chargesOnly]: without what he was compensated.
 */
async function insuranceDueAddedSince(providerId, since, { session = null, chargesOnly = false } = {}) {
  if (!providerId || !since) return 0;
  const [row] = await InsuranceEntry.aggregate([
    { $match: { accountId: new mongoose.Types.ObjectId(String(providerId)), role: 'provider', at: { $gt: since } } },
    {
      $group: {
        _id: null,
        total: {
          $sum: {
            $switch: {
              branches: [
                { case: { $eq: ['$kind', 'collected'] }, then: '$amount' },
                { case: { $eq: ['$kind', 'charged'] }, then: { $multiply: ['$amount', -1] } },
                { case: { $eq: ['$kind', 'compensation'] }, then: chargesOnly ? 0 : { $multiply: ['$amount', -1] } },
              ],
              default: 0,
            },
          },
        },
      },
    },
  ]).session(session);
  return round2(row?.total || 0);
}

/** One share to a driver or a store: off what they owe the platform. */
async function compensate({ insuranceCase, beneficiary, amount, session, now, orderId, byPlatform = false }) {
  const note = byPlatform
    ? `تعويض من المنصة عن طلب #${shortId(insuranceCase.orderId)} (شُطب دين الزبون)`
    : `تعويض عن طلب #${shortId(insuranceCase.orderId)} لم يستلمه الزبون`;
  if (beneficiary.role === 'provider') {
    await User.updateOne({ _id: beneficiary.accountId }, { $inc: { insuranceDue: -amount } }, { session });
  } else {
    await StoreBillingEntry.create([{
      storeId: beneficiary.storeId,
      kind: 'adjustment',
      amount: -amount,
      at: now,
      note,
    }], { session });
  }
  await InsuranceEntry.create([{
    accountId: beneficiary.accountId,
    role: beneficiary.role,
    kind: 'compensation',
    amount,
    caseId: insuranceCase._id,
    orderId: insuranceCase.orderId,
    byPlatform,
    note: orderId ? `${note} (دُفع مع الطلب #${shortId(orderId)})` : note,
    at: now,
    settledAt: now,
  }], { session });
}

// ---- The order's life --------------------------------------------------------

/**
 * The customer accepted a driver's price: the fee waits for the delivery.
 * Without a fee (switched off since), one from an earlier driver's
 * acceptance is dropped: nobody collects it.
 */
async function recordAcceptedFee({ order, fee, acceptedAt, session = null }) {
  if (!(fee > 0)) {
    await InsuranceEntry.updateOne(
      { orderId: order._id, kind: 'fee', source: 'delivery', state: 'pending' },
      { $set: { state: 'voided', settledAt: acceptedAt } },
      { session },
    );
    return;
  }
  await InsuranceEntry.updateOne(
    { orderId: order._id, kind: 'fee', source: 'delivery' },
    {
      $set: {
        accountId: order.customerId,
        role: 'customer',
        amount: round2(fee),
        state: 'pending',
        acceptedAt,
        at: acceptedAt,
        settledAt: null,
      },
    },
    { upsert: true, session },
  );
}

/**
 * The customer agreed to a store's price: the store owes the platform the
 * fee on it (voided with the commission if the order is not sold), and the
 * customer's fee waits for the delivery. Never throws, unless [strict].
 */
async function bookStoreInsurance(storeOrder, { now = new Date(), strict = false } = {}) {
  const fee = round2(storeOrder?.insuranceFee);
  if (!(fee > 0)) return;
  try {
    await StoreBillingEntry.create({
      storeId: storeOrder.storeId,
      kind: 'insurance',
      amount: fee,
      at: storeOrder.agreedAt || now,
      storeOrderId: storeOrder._id,
      goodsPrice: storeOrder.goodsPrice,
      note: `تأمين طلب #${shortId(storeOrder._id)}`,
    });
  } catch (error) {
    if (error?.code !== 11000) {
      console.error('Store insurance booking failed:', error.message);
      if (strict) throw error;
    }
  }
  try {
    await InsuranceEntry.updateOne(
      { storeOrderId: storeOrder._id, kind: 'fee', source: 'store' },
      {
        // Agreed once: done again (storeMoneyRepair.js) it changes nothing.
        $setOnInsert: {
          accountId: storeOrder.customerId,
          role: 'customer',
          amount: fee,
          state: 'pending',
          acceptedAt: storeOrder.agreedAt || now,
          at: storeOrder.agreedAt || now,
          settledAt: null,
        },
      },
      { upsert: true },
    );
  } catch (error) {
    console.error('Customer store insurance failed:', error.message);
    if (strict) throw error;
  }
}

/**
 * The store's fee line goes with its commission when the order was not sold
 * (storeBilling.voidStoreCommission). Never throws.
 */
async function voidStoreInsurance(storeOrderId, reason, { now = new Date() } = {}) {
  try {
    const voided = await StoreBillingEntry.updateOne(
      { storeOrderId, kind: 'insurance', voidedAt: null, invoiceId: null, creditedAt: null },
      { $set: { voidedAt: now, voidReason: reason } },
    );
    if (voided.modifiedCount > 0) return;
    const entry = await StoreBillingEntry.findOneAndUpdate(
      { storeOrderId, kind: 'insurance', voidedAt: null, invoiceId: { $ne: null }, creditedAt: null },
      { $set: { creditedAt: now, voidReason: reason } },
      { returnDocument: 'after' },
    ).lean();
    if (!entry || !(entry.amount > 0)) return;
    await StoreBillingEntry.create({
      storeId: entry.storeId,
      kind: 'adjustment',
      amount: -round2(entry.amount),
      at: now,
      note: `إرجاع تأمين طلب #${shortId(storeOrderId)} لم يتم (دُفع سابقاً)`,
    });
  } catch (error) {
    console.error('Store insurance void failed:', error.message);
  }
}

/**
 * The order was delivered in the end: a case still open on it closes by
 * itself, nothing is owed for it (2026-12-23 audit). Inside the completing
 * transaction.
 */
async function closeCaseOfCompleted(orderId, { session = null, now = new Date() } = {}) {
  await InsuranceCase.updateMany(
    { orderId, status: 'open' },
    {
      $set: {
        status: 'waived',
        decisionReason: 'اكتمل الطلب ووصل للزبون.',
        decidedAt: now,
        decidedBy: { adminId: null, name: 'تلقائي' },
      },
    },
    { session },
  );
}

/**
 * The customer's fees of an order closed on their word alone
 * (deliveryReturns.answerReturn) are dropped: no insurance money moves.
 */
async function voidFeesOfOrder(order, { session = null, now = new Date() } = {}) {
  const feeFilter = [{ orderId: order._id, source: 'delivery' }];
  if (order.storeOrderId) feeFilter.push({ storeOrderId: order.storeOrderId, source: 'store' });
  await InsuranceEntry.updateMany(
    { kind: 'fee', state: 'pending', $or: feeFilter },
    { $set: { state: 'voided', settledAt: now } },
    { session },
  );
}

/**
 * A delivered order, once: the customer's fees become credit, the driver
 * owes the platform the insurance and the debt part he took, and that money
 * goes to the customer's debts first. Inside the completing transaction.
 */
async function settleCompletedOrder(order, { session = null, now = new Date() } = {}) {
  if (!order || order.status !== 'completed') return null;
  const claimed = await Order.updateOne(
    { _id: order._id, status: 'completed', insuranceSettledAt: null },
    { $set: { insuranceSettledAt: now } },
    { session },
  );
  if (claimed.modifiedCount !== 1) return null;
  await closeCaseOfCompleted(order._id, { session, now });

  const feeFilter = [{ orderId: order._id, source: 'delivery' }];
  if (order.storeOrderId) feeFilter.push({ storeOrderId: order.storeOrderId, source: 'store' });
  const fees = await InsuranceEntry.find({ kind: 'fee', state: 'pending', $or: feeFilter }).session(session).lean();
  if (fees.length > 0) {
    await InsuranceEntry.updateMany(
      { _id: { $in: fees.map((fee) => fee._id) } },
      { $set: { state: 'settled', settledAt: now } },
      { session },
    );
  }
  const feeCredit = round2(fees.reduce((sum, fee) => sum + fee.amount, 0));
  const charge = round2(order.debtCharge);
  const forPlatform = round2((Number(order.insuranceFee) || 0) + charge);

  if (forPlatform > 0 && order.providerId) {
    await User.updateOne({ _id: order.providerId }, { $inc: { insuranceDue: forPlatform } }, { session });
    await InsuranceEntry.create([{
      accountId: order.providerId,
      role: 'provider',
      kind: 'collected',
      amount: forPlatform,
      orderId: order._id,
      note: charge > 0
        ? `تأمين ${round2(order.insuranceFee)} ₪ ودين على الزبون ${charge} ₪ قبضتهما للمنصة`
        : `تأمين ${round2(order.insuranceFee)} ₪ قبضته للمنصة`,
      at: now,
      settledAt: now,
    }], { session });
  }
  if (charge > 0) {
    await InsuranceEntry.create([{
      accountId: order.customerId,
      role: 'customer',
      kind: 'debt_payment',
      amount: charge,
      orderId: order._id,
      note: `دفعة من دين التأمين مع الطلب #${shortId(order._id)}`,
      at: now,
      settledAt: now,
    }], { session });
  }
  const credit = round2(feeCredit + charge);
  if (credit > 0) await payDebts(order.customerId, credit, { session, now, orderId: order._id });
  return { feeCredit, charge, forPlatform };
}

/**
 * A pickup order the store handed to the customer («تم التسليم»), once: the
 * customer's fee becomes credit, the debt part the store took in cash is paid
 * off the customer's debt and owed by the store, and that money goes to the
 * customer's debts first. Inside the transaction that closed the store order
 * (storePickupFlow.handOverPickup): that conditional update is the claim.
 */
async function settlePickedUpStoreOrder(storeOrder, { session = null, now = new Date() } = {}) {
  const fees = await InsuranceEntry.find({
    kind: 'fee', state: 'pending', storeOrderId: storeOrder._id, source: 'store',
  }).session(session).lean();
  if (fees.length > 0) {
    await InsuranceEntry.updateMany(
      { _id: { $in: fees.map((fee) => fee._id) } },
      { $set: { state: 'settled', settledAt: now } },
      { session },
    );
  }
  const feeCredit = round2(fees.reduce((sum, fee) => sum + fee.amount, 0));
  const charge = round2(storeOrder.debtCharge);
  if (charge > 0) {
    await StoreBillingEntry.create([{
      storeId: storeOrder.storeId,
      kind: 'insurance_debt',
      amount: charge,
      at: now,
      // Kept: the unique index needs it. No goodsPrice: it is not a sale line
      // (the app and the invoice print a line's goodsPrice when it has one).
      storeOrderId: storeOrder._id,
      note: `دين تأمين على الزبون قبضه المتجر مع ${isStoreDelivery(storeOrder) ? 'الطلب اللي وصّله بنفسه' : 'طلب الاستلام'} #${shortId(storeOrder._id)}`,
    }], { session });
    await InsuranceEntry.create([{
      accountId: storeOrder.customerId,
      role: 'customer',
      kind: 'debt_payment',
      amount: charge,
      storeOrderId: storeOrder._id,
      note: `دفعة من دين التأمين مع طلب المتجر #${shortId(storeOrder._id)} (${isStoreDelivery(storeOrder) ? 'وصّله المتجر بنفسه' : 'استلام من المحل'})`,
      at: now,
      settledAt: now,
    }], { session });
  }
  // The store took the fee and the debt part in cash: no driver owes them.
  const credit = round2(feeCredit + charge);
  if (credit > 0) await payDebts(storeOrder.customerId, credit, { session, now, orderId: storeOrder._id });
  return { feeCredit, charge };
}

/** The customer's held fee of a store order that was not sold: voided now. */
async function voidStoreOrderFee(storeOrderId, { session = null, now = new Date() } = {}) {
  const result = await InsuranceEntry.updateMany(
    { storeOrderId, kind: 'fee', source: 'store', state: 'pending' },
    { $set: { state: 'voided', settledAt: now } },
    { session },
  );
  return result.modifiedCount;
}

/**
 * Fees of orders that will not be delivered under that acceptance any more
 * are voided (a cancelled order, a return, an acceptance revoked), unless a
 * case is still open on the order. Run before a wallet is shown, and over the
 * whole platform whoever opened it: a case left out because it is of another
 * governorate would drop a fee that still waits for its decision.
 */
const reconcilePending = (customerId, { now = new Date() } = {}) => wholePlatform(() => dropDeadFees(customerId, now));

async function dropDeadFees(customerId, now) {
  const pending = await InsuranceEntry.find({ accountId: customerId, role: 'customer', kind: 'fee', state: 'pending' }).lean();
  if (pending.length === 0) return;
  const orderIds = pending.filter((e) => e.orderId).map((e) => e.orderId);
  const storeOrderIds = pending.filter((e) => e.storeOrderId).map((e) => e.storeOrderId);
  const [orders, storeOrders] = await Promise.all([
    Order.find({ _id: { $in: orderIds } }).select('status acceptedAt insuranceSettledAt').lean(),
    StoreOrder.find({ _id: { $in: storeOrderIds } }).select('status orderId deliveryClosedAt returnedAt').lean(),
  ]);
  const deliveryOf = await Order.find({ _id: { $in: storeOrders.map((s) => s.orderId).filter(Boolean) } })
    .select('status insuranceSettledAt').lean();
  const openCases = await InsuranceCase.find({
    status: 'open',
    $or: [{ orderId: { $in: [...orderIds, ...deliveryOf.map((o) => o._id)] } }, { storeOrderId: { $in: storeOrderIds } }],
  }).select('orderId storeOrderId').lean();
  const byId = (rows) => new Map(rows.map((row) => [String(row._id), row]));
  const ordersById = byId(orders);
  const storeOrdersById = byId(storeOrders);
  const deliveriesById = byId(deliveryOf);
  const underReview = new Set(openCases.flatMap((c) => [String(c.orderId), String(c.storeOrderId)]));

  const voidIds = [];
  for (const entry of pending) {
    if (entry.source === 'delivery') {
      const order = ordersById.get(String(entry.orderId));
      if (underReview.has(String(entry.orderId))) continue;
      const live = order
        && ['accepted', 'fulfilling', 'completed'].includes(order.status)
        && (order.status === 'completed' || String(order.acceptedAt?.getTime?.()) === String(entry.acceptedAt?.getTime?.()));
      if (!live) voidIds.push(entry._id);
    } else {
      const storeOrder = storeOrdersById.get(String(entry.storeOrderId));
      if (underReview.has(String(entry.storeOrderId)) || underReview.has(String(storeOrder?.orderId))) continue;
      const delivery = storeOrder?.orderId ? deliveriesById.get(String(storeOrder.orderId)) : null;
      const live = storeOrder && (
        storeOrder.status === 'preparing'
        || (storeOrder.status === 'ready' && !storeOrder.returnedAt
          && (!delivery || !['cancelled', 'expired'].includes(delivery.status)))
      );
      if (!live) voidIds.push(entry._id);
    }
  }
  if (voidIds.length > 0) {
    await InsuranceEntry.updateMany({ _id: { $in: voidIds }, state: 'pending' }, { $set: { state: 'voided', settledAt: now } });
  }
}

// ---- A new order with a debt -------------------------------------------------

/**
 * Before a customer's new order: what part of their debt it carries. They
 * choose [offered] (at least 2 shekels, or all of a smaller debt). Returns
 * { charge } or throws INSURANCE_DEBT_UNPAID with what is owed.
 */
/** What a customer still owes beyond the parts their live orders carry. */
async function debtLeftForNewOrders(customerId) {
  const debt = await customerDebt(customerId);
  if (!(debt > 0)) return 0;
  const [orders, storeOrders] = await Promise.all([
    Order.find({ customerId, status: { $in: LIVE_ORDER_STATUSES }, debtCharge: { $gt: 0 } }).select('debtCharge').lean(),
    StoreOrder.find({
      customerId,
      debtCharge: { $gt: 0 },
      $or: [
        { status: { $in: LIVE_STORE_ORDER_STATUSES } },
        // A pickup waiting for the customer: paid to the store at the counter.
        openPickupFilter(),
      ],
    }).select('debtCharge').lean(),
  ]);
  return round2(Math.max(0, debt - [...orders, ...storeOrders].reduce((sum, row) => sum + row.debtCharge, 0)));
}

async function debtForNewOrder(customerId, offered) {
  const settings = await insuranceSettings();
  if (!settings.enabled) return { charge: 0 };
  const debt = await debtLeftForNewOrders(customerId);
  if (!(debt > 0)) return { charge: 0 };
  const minPayment = round2(Math.min(MIN_INSTALLMENT, debt));
  const value = offered == null || offered === '' ? NaN : round2(offered);
  if (!Number.isFinite(value) || cents(value) < cents(minPayment) || cents(value) > cents(debt)) {
    const reasons = await debtReasons(customerId);
    throw new InsuranceError(
      'INSURANCE_DEBT_UNPAID',
      `عليك ${debt} ₪ مبلغ تأمين بسبب إساءة استخدام التطبيق. لتقديم طلب، وافق على دفع ${minPayment} ₪ منه على الأقل مع هذا الطلب.`,
      409,
      { debt, minPayment, reasons },
    );
  }
  return { charge: value };
}

/** The orders behind what a customer owes, for the app's warning. */
async function debtReasons(customerId) {
  const cases = await InsuranceCase.find({ customerId, status: 'debt' }).sort({ decidedAt: 1 }).lean();
  return cases.map((c) => ({
    caseId: c._id,
    orderId: c.orderId,
    reportedAt: c.reportedAt,
    description: (c.order?.description || '').slice(0, 120),
    reason: c.decisionReason || '',
    total: round2(c.total),
    paid: round2(c.paid),
    left: round2(c.total - c.paid),
  }));
}

// ---- Cases -------------------------------------------------------------------

function placeText(place) {
  if (!place) return '';
  if (typeof place === 'string') return place;
  return String(place.address || place.name || place.label || '').slice(0, 200);
}

/**
 * The driver said, after starting, that the customer refused the order or
 * did not answer: a case for the team (while the insurance is on). Never throws.
 */
async function openCaseFromReturn({ order, deliveryReturn, now = new Date() }) {
  try {
    if (!order?.customerId || !CUSTOMER_FAULT_REASONS.includes(deliveryReturn?.reason)) return null;
    if (!(await insuranceSettings()).enabled) return null;
    // Left out of the insurance when it was accepted: nothing to pay from.
    if (order.insuranceExempt === true && !(Number(order.storeInsuranceFee) > 0)) return null;
    let storeOrder = null;
    let store = null;
    if (order.storeOrderId) {
      storeOrder = await StoreOrder.findById(order.storeOrderId).select('storeId storeUserId').lean();
      store = storeOrder ? await Store.findById(storeOrder.storeId).select('_id userId').lean() : null;
    }
    return await InsuranceCase.findOneAndUpdate(
      { orderId: order._id },
      {
        $setOnInsert: {
          customerId: order.customerId,
          orderId: order._id,
          storeOrderId: order.storeOrderId || null,
          deliveryReturnId: deliveryReturn._id || null,
          providerId: order.providerId || null,
          storeId: store?._id || storeOrder?.storeId || null,
          storeUserId: store?.userId || storeOrder?.storeUserId || null,
          reason: deliveryReturn.reason,
          status: 'open',
          reportedAt: now,
          createdAt: now,
          order: {
            type: order.type || '',
            description: String(order.description || '').slice(0, 2000),
            storeName: order.storeName || '',
            createdAt: order.createdAt || null,
            acceptedAt: order.acceptedAt || null,
            price: round2(order.price),
            insuranceFee: round2(order.insuranceFee),
            debtCharge: round2(order.debtCharge),
            goodsPrice: order.goodsPrice ?? null,
            storeInsuranceFee: round2(order.storeInsuranceFee),
            pickup: placeText(order.location),
            dropoff: placeText(order.dropoff),
          },
        },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean();
  } catch (error) {
    console.error('Insurance case failed:', error.message);
    return null;
  }
}

/**
 * «الزبون ما استلم» on the store's own delivery (the owner, 2026-12-25: as
 * with a driver): a case for the team, the store being the one harmed. A
 * store delivery has no delivery order, so the case is keyed by the store
 * order (its [orderId] is the store order's id: unique, and no Order has
 * it). The customer's held fee waits for the decision. Never throws; null
 * while the insurance is off, and for an order left out of it.
 */
async function openCaseFromStoreDelivery({ storeOrder, now = new Date() }) {
  try {
    if (!storeOrder?.customerId) return null;
    if (!(await insuranceSettings()).enabled) return null;
    // Left out of the insurance when it was priced: nothing to pay from.
    if (!(Number(storeOrder.insuranceFee) > 0)
      && (await feeFor({ customerId: storeOrder.customerId, storeUserId: storeOrder.storeUserId })).exempt) return null;
    const store = await Store.findById(storeOrder.storeId).select('name').lean();
    const insuranceCase = await InsuranceCase.findOneAndUpdate(
      { orderId: storeOrder._id },
      {
        $setOnInsert: {
          customerId: storeOrder.customerId,
          orderId: storeOrder._id,
          storeOrderId: storeOrder._id,
          deliveryReturnId: null,
          providerId: null,
          storeId: storeOrder.storeId || null,
          storeUserId: storeOrder.storeUserId || null,
          reason: 'customer_refused',
          status: 'open',
          reportedAt: now,
          createdAt: now,
          order: {
            type: 'product',
            description: String(storeOrder.description || '').slice(0, 2000),
            storeName: store?.name || '',
            createdAt: storeOrder.createdAt || null,
            acceptedAt: storeOrder.agreedAt || null,
            // The store's own delivery price, as a driver's would be.
            price: round2(storeOrder.storeDeliveryFee),
            insuranceFee: 0,
            debtCharge: round2(storeOrder.debtCharge),
            goodsPrice: storeOrder.goodsPrice ?? null,
            storeInsuranceFee: round2(storeOrder.insuranceFee),
            pickup: '',
            dropoff: placeText(storeOrder.location),
          },
        },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    if (insuranceCase.status !== 'waived') return insuranceCase;
    // An earlier «ما استلم» the team took back (orderUndo.js): this is a new one.
    return await InsuranceCase.findOneAndUpdate(
      { _id: insuranceCase._id, status: 'waived' },
      {
        $set: {
          status: 'open', reportedAt: now, decisionReason: '', decidedAt: null, decidedBy: { adminId: null, name: '' },
        },
      },
      { returnDocument: 'after' },
    ).lean();
  } catch (error) {
    console.error('Store delivery insurance case failed:', error.message);
    return null;
  }
}

/**
 * Whether the driver said the store would not take back the goods of
 * [storeOrderId] (they stay with him). False when unsure.
 */
async function goodsKeptByDriver(storeOrderId) {
  if (!storeOrderId) return false;
  try {
    return Boolean(await InsuranceCase.exists({ storeOrderId, goodsKeptByDriver: true }));
  } catch (error) {
    console.error('Insurance goods-kept check failed:', error.message);
    return false;
  }
}

/** The driver says the store would not take the goods back. */
async function reportGoodsKept({ orderId, providerId, now = new Date() }) {
  const updated = await InsuranceCase.findOneAndUpdate(
    { orderId, providerId, storeOrderId: { $ne: null }, status: 'open' },
    { $set: { goodsKeptByDriver: true, goodsKeptAt: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) throw new InsuranceError('CASE_NOT_FOUND', 'لا يوجد بلاغ مفتوح على هذا الطلب.', 404);
  return updated;
}

function amountInput(value, label) {
  if (value == null || value === '') return 0;
  const amount = round2(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_CASE_AMOUNT) {
    throw new InsuranceError('INVALID_AMOUNT', `${label}: مبلغ غير صحيح.`);
  }
  return amount;
}

/**
 * The team's decision on a case: 'waive' (not the customer's fault) or
 * 'debt' (the customer owes the driver's and the store's amounts; with
 * [suspend], their account is also frozen). Returns the case.
 */
async function decideCase({ caseId, decision, providerAmount, storeAmount, reason = '', suspend = false, admin = {}, now = new Date() }) {
  if (!['waive', 'debt'].includes(decision)) throw new InsuranceError('INVALID_DECISION', 'اختر القرار.');
  const note = String(reason || '').trim().slice(0, 300);
  const current = await InsuranceCase.findById(caseId).lean();
  if (!current) throw new InsuranceError('CASE_NOT_FOUND', 'البلاغ غير موجود.', 404);
  if (current.status !== 'open') throw new InsuranceError('CASE_DECIDED', 'تم القرار على هذا البلاغ من قبل.', 409);

  let beneficiaries = [];
  if (decision === 'debt') {
    if (await Order.exists({ _id: current.orderId, status: 'completed' })) {
      throw new InsuranceError('ORDER_COMPLETED', 'الطلب اكتمل ووصل للزبون، فما بينحط عليه دين. سكّر البلاغ بدون دين.', 409);
    }
    const forDriver = current.providerId ? amountInput(providerAmount, 'تعويض السائق') : 0;
    const forStore = current.storeId ? amountInput(storeAmount, 'تعويض المتجر') : 0;
    if (!(forDriver + forStore > 0)) throw new InsuranceError('INVALID_AMOUNT', 'اكتب مبلغ التعويض.');
    if (!note) throw new InsuranceError('REASON_REQUIRED', 'اكتب السبب: يظهر للزبون.');
    if (forDriver > 0) beneficiaries.push({ role: 'provider', accountId: current.providerId, amount: forDriver, paid: 0 });
    if (forStore > 0) beneficiaries.push({ role: 'store', accountId: current.storeUserId, storeId: current.storeId, amount: forStore, paid: 0 });
  }
  const total = round2(beneficiaries.reduce((sum, b) => sum + b.amount, 0));

  const decided = await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const balanceBefore = await settledBalance(current.customerId, { session });
      const insuranceCase = await InsuranceCase.findOneAndUpdate(
        { _id: caseId, status: 'open' },
        {
          $set: {
            status: decision === 'waive' ? 'waived' : 'debt',
            beneficiaries,
            total,
            paid: 0,
            suspended: decision === 'debt' && suspend === true,
            decisionReason: note,
            decidedAt: now,
            decidedBy: { adminId: mongoose.isValidObjectId(admin.id) ? admin.id : null, name: admin.name || '' },
          },
        },
        { returnDocument: 'after', session },
      );
      if (!insuranceCase) throw new InsuranceError('CASE_DECIDED', 'تم القرار على هذا البلاغ من قبل.', 409);
      // The order was not delivered: its fees were never paid.
      await voidFeesOfOrder({ _id: current.orderId, storeOrderId: current.storeOrderId }, { session, now });
      if (decision === 'debt') {
        await InsuranceEntry.create([{
          accountId: current.customerId,
          role: 'customer',
          kind: 'debt',
          amount: -total,
          caseId: insuranceCase._id,
          orderId: current.orderId,
          note,
          adminId: mongoose.isValidObjectId(admin.id) ? admin.id : null,
          adminName: admin.name || '',
          at: now,
          settledAt: now,
        }], { session });
        // Their credit pays first.
        const credit = Math.max(0, balanceBefore);
        if (credit > 0) await payDebts(current.customerId, Math.min(credit, total), { session, now });
      }
      return InsuranceCase.findById(caseId).session(session).lean();
    },
  });
  return decided;
}

/**
 * The team gives a customer credit, taken from the driver or store that let
 * them down (added to what that account owes the platform).
 */
async function creditCustomer({ customerId, fromAccountId, amount, reason, orderId = null, admin = {}, now = new Date() }) {
  const value = amountInput(amount, 'المبلغ');
  if (!(value > 0)) throw new InsuranceError('INVALID_AMOUNT', 'اكتب المبلغ.');
  const note = String(reason || '').trim().slice(0, 300);
  if (!note) throw new InsuranceError('REASON_REQUIRED', 'اكتب السبب.');
  const [customer, from] = await Promise.all([
    User.findOne({ _id: customerId, role: 'customer' }).select('_id').lean(),
    User.findOne({ _id: fromAccountId, role: { $in: ['provider', 'store'] } }).select('_id role').lean(),
  ]);
  if (!customer) throw new InsuranceError('ACCOUNT_NOT_FOUND', 'الزبون غير موجود.', 404);
  if (!from) throw new InsuranceError('ACCOUNT_NOT_FOUND', 'اختر السائق أو المتجر.', 404);
  const store = from.role === 'store' ? await Store.findOne({ userId: from._id }).select('_id').lean() : null;
  if (from.role === 'store' && !store) throw new InsuranceError('ACCOUNT_NOT_FOUND', 'المتجر غير موجود.', 404);
  const adminId = mongoose.isValidObjectId(admin.id) ? admin.id : null;

  await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      if (from.role === 'provider') {
        await User.updateOne({ _id: from._id }, { $inc: { insuranceDue: value } }, { session });
      } else {
        await StoreBillingEntry.create([{
          storeId: store._id, kind: 'adjustment', amount: value, at: now, adminId, note: `تعويض لزبون: ${note}`.slice(0, 300),
        }], { session });
      }
      await InsuranceEntry.create([
        {
          accountId: from._id, role: from.role, kind: 'charged', amount: -value, orderId, note, adminId, adminName: admin.name || '', at: now, settledAt: now,
        },
        {
          accountId: customer._id, role: 'customer', kind: 'team_credit', amount: value, orderId, note, adminId, adminName: admin.name || '', at: now, settledAt: now,
        },
      ], { session, ordered: true });
      // Credit pays the customer's debts first.
      await payDebts(customer._id, value, { session, now });
    },
  });
  return walletOf(customer._id);
}

/** A deleted account's credit is paid back to them by the team. */
async function refundCustomer({ customerId, admin = {}, now = new Date() }) {
  // In one transaction that also writes the customer: two refunds at the
  // same moment clash, and the second, retried, finds nothing left.
  let balance = 0;
  await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      balance = await settledBalance(customerId, { session });
      if (!(balance > 0)) throw new InsuranceError('NOTHING_TO_REFUND', 'لا يوجد رصيد لإرجاعه.', 409);
      await User.updateOne({ _id: customerId }, { $set: { insuranceRefundedAt: now } }, { session });
      await InsuranceEntry.create([{
        accountId: customerId,
        role: 'customer',
        kind: 'refund',
        amount: -balance,
        note: 'إرجاع رصيد التأمين للزبون',
        adminId: mongoose.isValidObjectId(admin.id) ? admin.id : null,
        adminName: admin.name || '',
        at: now,
        settledAt: now,
      }], { session });
    },
  });
  return { refunded: balance };
}

// ---- Views -------------------------------------------------------------------

const ENTRY_LABELS = Object.freeze({
  fee: 'تأمين طلب',
  debt: 'دين تأمين',
  debt_payment: 'دفعة من الدين',
  team_credit: 'تعويض لك من الإدارة',
  refund: 'إرجاع الرصيد',
  debt_waived: 'شطب من الدين',
  compensation: 'تعويض لك',
  charged: 'تعويض لزبون',
  collected: 'قبضته للمنصة',
});

function entryView(entry) {
  return {
    id: entry._id,
    kind: entry.kind,
    label: entry.kind === 'compensation' && entry.byPlatform ? 'تعويض من المنصة' : ENTRY_LABELS[entry.kind] || entry.kind,
    amount: round2(entry.amount),
    state: entry.state,
    source: entry.source || null,
    orderId: entry.orderId || null,
    storeOrderId: entry.storeOrderId || null,
    caseId: entry.caseId || null,
    note: entry.note || '',
    at: entry.at,
  };
}

/** Whether [c] is about an order the store delivered itself (openCaseFromStoreDelivery). */
const isOwnDeliveryCase = (c) => Boolean(c.storeOrderId) && String(c.orderId) === String(c.storeOrderId);

/**
 * Which of [ids] are orders he may see (services/placeScope.js). What came
 * from a store's own delivery names the store's order as its order
 * (openCaseFromStoreDelivery), so both kinds are asked.
 */
async function hisOrders(ids) {
  const [order, storeOrder] = await Promise.all([hisHere('order', ids), hisHere('storeOrder', ids)]);
  return (id) => order(id) || storeOrder(id);
}

/**
 * The lines of a wallet. For a staff member of some governorates one of
 * another governorate's order keeps its money only (services/placeScope.js).
 */
async function entriesView(entries) {
  const his = await hisOrders(entries.flatMap((entry) => [entry.orderId, entry.storeOrderId]));
  const isHis = (entry) => (!entry.orderId && !entry.storeOrderId) || his(entry.orderId) || his(entry.storeOrderId);
  return entries.map((entry) => (isHis(entry)
    ? entryView(entry)
    : { ...entryView(entry), orderId: null, storeOrderId: null, caseId: null, note: NOT_HIS.order }));
}

/** A customer's wallet, as their app shows it. */
async function walletOf(customerId) {
  await reconcilePending(customerId);
  const [settings, exempt, balance, entries, debts, toPay] = await Promise.all([
    insuranceSettings(),
    anyExempt([customerId]),
    settledBalance(customerId),
    InsuranceEntry.find({ accountId: customerId, role: 'customer' }).sort({ at: -1 }).limit(100).lean(),
    debtReasons(customerId),
    debtLeftForNewOrders(customerId),
  ]);
  const pending = round2(entries.filter((e) => e.kind === 'fee' && e.state === 'pending').reduce((sum, e) => sum + e.amount, 0));
  const his = await hisOrders(debts.map((d) => d.orderId));
  return {
    enabled: settings.enabled,
    // What is added on this customer's own prices.
    fee: exempt ? 0 : settings.fee,
    exempt,
    minInstallment: MIN_INSTALLMENT,
    balance,
    credit: round2(Math.max(0, balance)),
    debt: round2(Math.max(0, -balance)),
    pending,
    // What the next order must carry a part of (none while it is off).
    toPay: settings.enabled ? toPay : 0,
    minPayment: round2(Math.min(MIN_INSTALLMENT, toPay)),
    entries: await entriesView(entries),
    debts: debts.filter((d) => d.left > 0 && his(d.orderId)),
  };
}

function caseView(c) {
  return {
    id: c._id,
    status: c.status,
    customerId: c.customerId,
    orderId: c.orderId,
    storeOrderId: c.storeOrderId,
    providerId: c.providerId,
    storeId: c.storeId,
    storeUserId: c.storeUserId,
    reason: c.reason,
    goodsKeptByDriver: c.goodsKeptByDriver === true,
    order: c.order,
    reportedAt: c.reportedAt,
    beneficiaries: (c.beneficiaries || []).map((b) => ({
      role: b.role, accountId: b.accountId, amount: round2(b.amount), paid: round2(b.paid),
    })),
    total: round2(c.total),
    paid: round2(c.paid),
    left: round2((c.total || 0) - (c.paid || 0)),
    suspended: c.suspended === true,
    decisionReason: c.decisionReason || '',
    decidedAt: c.decidedAt,
    decidedBy: c.decidedBy?.name || '',
    forgiven: round2(c.forgiven),
    forgivenAt: c.forgivenAt || null,
    forgivenReason: c.forgivenReason || '',
    forgivenBy: c.forgivenBy || '',
    platformPaid: round2(c.platformPaid),
  };
}

/** What a dashboard account card shows: what it has, owes, and its cases. */
async function accountInsurance(userId) {
  const user = await User.findById(userId).select('role fullName publicId insuranceExempt').lean();
  if (!user || !['customer', 'provider', 'store'].includes(user.role)) return null;
  const role = user.role;
  // A store that ordered a driver for itself is that order's customer: its
  // lines there have the role 'customer'.
  const asCustomer = role === 'customer' || role === 'store';
  if (asCustomer) await reconcilePending(user._id);
  const caseFilter = role === 'customer'
    ? { customerId: user._id }
    : role === 'provider'
      ? { providerId: user._id }
      : { $or: [{ storeUserId: user._id }, { customerId: user._id }] };
  const [entries, rawCases] = await Promise.all([
    InsuranceEntry.find({ accountId: user._id, role: role === 'store' ? { $in: ['store', 'customer'] } : role }).sort({ at: -1 }).limit(200).lean(),
    InsuranceCase.find(caseFilter).sort({ createdAt: -1 }).limit(100).lean(),
  ]);
  const cases = await withNames(rawCases);
  const sum = (kind, state = 'settled') => round2(entries.filter((e) => e.kind === kind && e.state === state).reduce((s, e) => s + e.amount, 0));
  let summary = {};
  if (asCustomer) {
    const balance = await settledBalance(user._id);
    summary = {
      credit: round2(Math.max(0, balance)),
      debt: round2(Math.max(0, -balance)),
      pending: sum('fee', 'pending'),
    };
  }
  if (role !== 'customer') {
    summary = {
      ...summary,
      collected: sum('collected'),
      compensation: sum('compensation'),
      charged: round2(-sum('charged')),
    };
  }
  return {
    role, summary, exempt: Boolean(user.insuranceExempt?.at), entries: await entriesView(entries), cases,
  };
}

/** Cases as the dashboard shows them, with who the customer, driver and store are. */
async function withNames(cases) {
  const ids = [...new Set(cases.flatMap((c) => [c.customerId, c.providerId, c.storeUserId]).filter(Boolean).map(String))];
  const users = await User.find({ _id: { $in: ids } }).select('fullName publicId').lean();
  const names = new Map(users.map((u) => [String(u._id), { name: u.fullName || '', publicId: u.publicId || '' }]));
  // The store by its own name, not its account's owner; cases saved without
  // it (before 2026-12-25) too. [file]: the store, when it is his to open.
  const storeIds = cases.map((c) => c.storeId).filter(Boolean);
  const [stores, hisStore] = await Promise.all([
    wholePlatform(async () => Store.find({ _id: { $in: storeIds } }).select('name').lean()),
    hisHere('store', storeIds),
  ]);
  const storeNames = new Map(stores.map((s) => [String(s._id), s.name || '']));
  const storeOf = (c) => {
    // Not a shop the customer only wrote on his order (order.storeName).
    if (!c.storeId && !c.storeUserId) return null;
    const owner = c.storeUserId ? names.get(String(c.storeUserId)) : null;
    const live = storeNames.has(String(c.storeId));
    const name = storeNames.get(String(c.storeId)) || c.order?.storeName || owner?.name || '';
    return name || owner ? { name, publicId: owner?.publicId || '', file: live && hisStore(c.storeId) ? c.storeId : null } : null;
  };
  return cases.map((c) => ({
    ...caseView(c),
    ...(c.order && c.storeId ? { order: { ...c.order, storeName: c.order.storeName || storeNames.get(String(c.storeId)) || '' } } : {}),
    customer: names.get(String(c.customerId)) || null,
    provider: c.providerId ? names.get(String(c.providerId)) || null : null,
    store: storeOf(c),
  }));
}

/** The team's list of cases ('open' first by default). */
async function listCases({ status = 'open', limit = 100 } = {}) {
  const filter = status && status !== 'all' ? { status } : {};
  const cases = await InsuranceCase.find(filter).sort({ createdAt: -1 }).limit(Math.min(200, Number(limit) || 100)).lean();
  return withNames(cases);
}

// ---- The team's insurance section (the owner, 2026-12-18) -------------------

/**
 * The rest of a customer's debt struck off: the customer owes nothing more
 * for it. With [payHarmed], the platform pays those it harmed what they were
 * still owed (off what they owe it); without, they keep what they got.
 */
async function forgiveDebt({ caseId, payHarmed = false, reason = '', admin = {}, now = new Date() }) {
  const note = String(reason || '').trim().slice(0, 300);
  if (!note) throw new InsuranceError('REASON_REQUIRED', 'اكتب السبب: يظهر للزبون.');
  const adminId = mongoose.isValidObjectId(admin.id) ? admin.id : null;
  return executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const insuranceCase = await InsuranceCase.findById(caseId).session(session);
      if (!insuranceCase) throw new InsuranceError('CASE_NOT_FOUND', 'البلاغ غير موجود.', 404);
      const left = round2(insuranceCase.total - insuranceCase.paid);
      if (insuranceCase.status !== 'debt' || !(left > 0)) {
        throw new InsuranceError('NO_DEBT_LEFT', 'ما في دين باقي على هذا البلاغ.', 409);
      }
      await InsuranceEntry.create([{
        accountId: insuranceCase.customerId,
        role: 'customer',
        kind: 'debt_waived',
        amount: left,
        caseId: insuranceCase._id,
        orderId: insuranceCase.orderId,
        note,
        adminId,
        adminName: admin.name || '',
        at: now,
        settledAt: now,
      }], { session });
      let platformPaid = 0;
      if (payHarmed) {
        for (let i = 0; i < insuranceCase.beneficiaries.length; i += 1) {
          const beneficiary = insuranceCase.beneficiaries[i];
          const owed = round2(beneficiary.amount - beneficiary.paid);
          if (!(owed > 0)) continue;
          await compensate({ insuranceCase, beneficiary, amount: owed, session, now, byPlatform: true });
          insuranceCase.beneficiaries[i].paid = round2(beneficiary.paid + owed);
          platformPaid = round2(platformPaid + owed);
        }
      }
      insuranceCase.status = 'forgiven';
      insuranceCase.forgiven = left;
      insuranceCase.forgivenAt = now;
      insuranceCase.forgivenReason = note;
      insuranceCase.forgivenBy = admin.name || '';
      insuranceCase.platformPaid = platformPaid;
      await insuranceCase.save({ session });
      return { case: insuranceCase.toObject(), forgiven: left, platformPaid };
    },
  });
}

/**
 * The platform pays a driver or a store for a loss by hand (no customer to
 * charge): off what they owe it, below zero when they owe nothing.
 */
async function compensateAccount({ accountId, amount, reason, orderId = null, admin = {}, now = new Date() }) {
  const value = amountInput(amount, 'المبلغ');
  if (!(value > 0)) throw new InsuranceError('INVALID_AMOUNT', 'اكتب المبلغ.');
  const note = String(reason || '').trim().slice(0, 300);
  if (!note) throw new InsuranceError('REASON_REQUIRED', 'اكتب السبب.');
  const user = await User.findOne({ _id: accountId, role: { $in: ['provider', 'store'] } }).select('_id role').lean();
  if (!user) throw new InsuranceError('ACCOUNT_NOT_FOUND', 'التعويض لسائق أو متجر بس.', 404);
  const store = user.role === 'store' ? await Store.findOne({ userId: user._id }).select('_id').lean() : null;
  if (user.role === 'store' && !store) throw new InsuranceError('ACCOUNT_NOT_FOUND', 'المتجر غير موجود.', 404);
  const adminId = mongoose.isValidObjectId(admin.id) ? admin.id : null;
  await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      if (user.role === 'provider') {
        await User.updateOne({ _id: user._id }, { $inc: { insuranceDue: -value } }, { session });
      } else {
        await StoreBillingEntry.create([{
          storeId: store._id, kind: 'adjustment', amount: -value, at: now, adminId, note: `تعويض من المنصة: ${note}`.slice(0, 300),
        }], { session });
      }
      await InsuranceEntry.create([{
        accountId: user._id, role: user.role, kind: 'compensation', amount: value, byPlatform: true, orderId, note, adminId, adminName: admin.name || '', at: now, settledAt: now,
      }], { session });
    },
  });
  return accountInsurance(user._id);
}

/** Every wallet with something in it, and the totals (the section's list). */
async function walletsOverview() {
  const settled = (kind) => ({ $cond: [{ $and: [{ $eq: ['$state', 'settled'] }, { $eq: ['$kind', kind] }] }, '$amount', 0] });
  const [rows, platformRow, openCases, debtCases] = await Promise.all([
    InsuranceEntry.aggregate([
      { $match: { state: { $in: ['settled', 'pending'] } } },
      {
        $group: {
          _id: { accountId: '$accountId', role: '$role' },
          balance: { $sum: { $cond: [{ $and: [{ $eq: ['$state', 'settled'] }, { $ne: ['$kind', 'collected'] }] }, '$amount', 0] } },
          pending: { $sum: { $cond: [{ $and: [{ $eq: ['$state', 'pending'] }, { $eq: ['$kind', 'fee'] }] }, '$amount', 0] } },
          compensation: { $sum: settled('compensation') },
          charged: { $sum: settled('charged') },
          collected: { $sum: settled('collected') },
          last: { $max: '$at' },
        },
      },
    ]),
    InsuranceEntry.aggregate([
      { $match: { kind: 'compensation', byPlatform: true, state: 'settled' } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
    InsuranceCase.countDocuments({ status: 'open' }),
    InsuranceCase.countDocuments({ status: 'debt' }),
  ]);
  const ids = rows.map((r) => r._id.accountId);
  const [users, stores] = await Promise.all([
    User.find({ _id: { $in: ids } }).select('fullName publicId role').lean(),
    Store.find({ userId: { $in: ids } }).select('userId name').lean(),
  ]);
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const storeByUser = new Map(stores.map((s) => [String(s.userId), s]));
  const accounts = rows.map((r) => {
    const id = String(r._id.accountId);
    const user = userById.get(id);
    const store = storeByUser.get(id);
    const balance = round2(r.balance);
    return {
      id,
      role: r._id.role,
      name: (r._id.role === 'store' ? store?.name : '') || user?.fullName || '',
      publicId: user?.publicId || '',
      storeId: store ? String(store._id) : '',
      credit: r._id.role === 'customer' ? round2(Math.max(0, balance)) : 0,
      debt: r._id.role === 'customer' ? round2(Math.max(0, -balance)) : 0,
      pending: round2(r.pending),
      compensation: round2(r.compensation),
      charged: round2(-r.charged),
      collected: round2(r.collected),
      last: r.last,
    };
  }).filter((a) => a.credit || a.debt || a.pending || a.compensation || a.charged || a.collected);
  accounts.sort((a, b) => b.debt - a.debt || b.credit - a.credit || b.compensation - a.compensation || new Date(b.last) - new Date(a.last));
  const total = (key) => round2(accounts.reduce((sum, a) => sum + a[key], 0));
  return {
    accounts,
    totals: {
      credit: total('credit'),
      debt: total('debt'),
      pending: total('pending'),
      compensation: total('compensation'),
      charged: total('charged'),
      collected: total('collected'),
      platformPaid: round2(platformRow[0]?.total || 0),
      openCases,
      debtCases,
    },
  };
}

module.exports = {
  openCaseFromStoreDelivery,
  insuranceDueAddedSince,
  CUSTOMER_FAULT_REASONS,
  DEFAULT_FEE,
  InsuranceError,
  MAX_FEE,
  MIN_INSTALLMENT,
  accountInsurance,
  bookStoreInsurance,
  compensateAccount,
  forgiveDebt,
  walletsOverview,
  creditCustomer,
  anyExempt,
  customerDebt,
  feeFor,
  feeForOrder,
  setInsuranceExempt,
  debtBlocksDeletionMessage,
  debtForNewOrder,
  debtLeftForNewOrders,
  decideCase,
  insuranceSettings,
  listCases,
  openCaseFromReturn,
  payDebts,
  reconcilePending,
  recordAcceptedFee,
  refundCustomer,
  reportGoodsKept,
  goodsKeptByDriver,
  isOwnDeliveryCase,
  resetInsuranceCacheForTesting,
  setInsuranceSettings,
  settingsInput,
  settleCompletedOrder,
  settlePickedUpStoreOrder,
  settledBalance,
  splitInShares,
  closeCaseOfCompleted,
  voidFeesOfOrder,
  voidStoreInsurance,
  voidStoreOrderFee,
  walletOf,
};
