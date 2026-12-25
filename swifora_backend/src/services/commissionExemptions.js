// «اعفِ الطلب من العمولة» (the owner, 2026-12-24): the platform gives up its
// commission on one delivered order, the driver's on a delivery order or the
// store's on a store order (with what it owes for delivering it itself,
// «بوصّلها أنا»: one exemption for the two).
//
// The driver's moves back into what he earned, as «تصفير» does
// (routes/adminCommissions.js), so no report counts it as income. Paid
// already, he also gets it back as a credit on what he owes. A store gets a
// credit line on its account, whether the commission was paid or not: the
// line it answers stays, marked as given back, which the reports leave out.
// The order's insurance is not commission: nothing about it changes.
//
// It is undone only while nothing was built on it: no payment or «تصفير» of
// the account since.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const CommissionAction = require('../models/CommissionAction');
const CommissionExemption = require('../models/CommissionExemption');
const User = require('../models/User');
const storeBilling = require('./storeBilling');
const { commissionStateFilter, snapshot } = require('./commissionActions');
const { isCommissionDue } = require('./commissionLedger');
const { SOLD_STORE_ORDER } = require('./storeOrderSales');
const { closedByStore } = require('./storePickup');
const { OrderActionError, requiredReason } = require('./orderEvents');
const { recordActivity } = require('./accountActivity');
const { executeTransaction } = require('./transaction');

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const numberOf = (id) => String(id).slice(-8).toUpperCase();
const SIDES = Object.freeze({ order: 'driver', storeOrder: 'store' });

const NOTHING = 'ما في عمولة على هالطلب لتعفيه منها.';
const ALREADY = 'هالطلب معفي من العمولة من قبل.';
const CHANGED = 'تغيّر حساب هالطلب للتو. حدّث الصفحة وتأكد قبل ما تعيد.';
const BUILT_ON = 'ما بينفع التراجع: انسجّلت دفعة أو تصفير على الحساب بعد الإعفاء. عدّل المبلغ المستحق يدوياً إذا لزم.';

const refuse = (code, message, status = 409) => new OrderActionError(status, code, message);

const inTransaction = (work) => executeTransaction({ startSession: () => mongoose.startSession(), work });

function sideOf(kind) {
  if (!SIDES[kind]) throw refuse('ORDER_NOT_FOUND', 'الطلب غير موجود', 404);
  return SIDES[kind];
}

// ---- The driver's commission -------------------------------------------------

async function driverCase(id) {
  const order = await Order.findById(id).lean();
  if (!order) return null;
  const amount = round2(order.platformCommission);
  const driver = order.providerId ? await User.findOne({ _id: order.providerId, role: 'provider' }).lean() : null;
  const blocked = (order.status !== 'completed' && 'الإعفاء للطلب اللي اكتمل بس.')
    || (order.demoKitId && 'هاد طلب حساب عرض، وما عليه عمولة.')
    || (!driver && 'حساب السائق مش موجود، فما في حساب ينزل عنه.')
    || (!(amount > 0) && NOTHING)
    || '';
  return {
    order, driver, blocked, amount, vat: round2(order.commissionVat), paid: Boolean(driver) && !isCommissionDue(order, driver),
  };
}

/**
 * Only on the dues that were read: a payment recorded meanwhile changes
 * whether this is a credit. The driver is always written, also when only his
 * order changes, so a payment being recorded at the same moment on the dues
 * before it is refused in its turn.
 */
async function changeDues(driver, by, session) {
  const held = await User.updateOne(
    { _id: driver._id, ...commissionStateFilter(snapshot(driver)) },
    {
      $inc: { commissionExemptions: 1 },
      ...(by === 0 ? {} : { $set: { commissionAdjustment: round2((Number(driver.commissionAdjustment) || 0) + by) } }),
    },
    { session },
  );
  if (held.matchedCount !== 1) throw refuse('ORDER_CHANGED', CHANGED);
}

async function exemptDriver(found, base) {
  const { order, driver, amount, vat, paid } = found;
  return inTransaction(async (session) => {
    await changeDues(driver, paid ? -amount : 0, session);
    const taken = await Order.updateOne(
      { _id: order._id, status: 'completed', providerId: driver._id, platformCommission: order.platformCommission },
      [{
        $set: {
          providerEarning: { $round: [{ $add: ['$providerEarning', '$platformCommission'] }, 2] },
          platformCommission: 0,
          commissionWaivedAt: base.at,
        },
      }],
      { session, updatePipeline: true },
    );
    if (taken.modifiedCount !== 1) throw refuse('ORDER_CHANGED', CHANGED);
    const [saved] = await CommissionExemption.create([{
      ...base,
      side: 'driver',
      driverId: driver._id,
      amount,
      vat,
      credited: paid,
      bookedAt: order.commissionBookedAt || order.acceptedAt || order.createdAt,
    }], { session });
    return saved.toObject();
  });
}

async function undoDriver(exemption, close) {
  const built = await CommissionAction.exists({ driverId: exemption.driverId, undoneAt: null, at: { $gte: exemption.at } });
  if (built) throw refuse('BUILT_ON', BUILT_ON);
  const driver = await User.findById(exemption.driverId).lean();
  if (!driver) throw refuse('ORDER_CHANGED', CHANGED);
  return inTransaction(async (session) => {
    await changeDues(driver, exemption.credited ? exemption.amount : 0, session);
    const back = await Order.updateOne(
      { _id: exemption.subject, providerId: exemption.driverId, platformCommission: 0, commissionWaivedAt: exemption.at },
      [{
        $set: {
          providerEarning: { $round: [{ $subtract: ['$providerEarning', exemption.amount] }, 2] },
          platformCommission: exemption.amount,
          commissionWaivedAt: null,
        },
      }],
      { session, updatePipeline: true },
    );
    if (back.modifiedCount !== 1) throw refuse('ORDER_CHANGED', CHANGED);
    return close(session);
  });
}

// ---- The store's commission --------------------------------------------------

async function storeCase(id) {
  const storeOrder = await StoreOrder.findById(id).lean();
  if (!storeOrder) return null;
  const lineOf = (kind) => StoreBillingEntry
    .findOne({ storeOrderId: storeOrder._id, kind, amount: { $gt: 0 }, voidedAt: null, creditedAt: null }).lean();
  const [entry, ownEntry, delivered] = await Promise.all([lineOf('commission'), lineOf('own_delivery'), isDelivered(storeOrder)]);
  const goods = entry ? storeBilling.commissionOfOrder(entry, storeOrder.goodsPrice) : { amount: 0, vat: 0 };
  const amount = round2(goods.amount + (ownEntry?.amount || 0));
  const vat = round2(goods.vat + (ownEntry?.vat || 0));
  const lines = [entry, ownEntry].filter(Boolean);
  const blocked = (!delivered && 'الإعفاء للطلب اللي وصل للزبون بس.') || (!(amount > 0) && NOTHING) || '';
  return {
    storeOrder, entry, ownEntry, lines, storeId: lines[0]?.storeId, blocked, amount, vat, paid: lines.length > 0 && lines.every((line) => line.invoiceId),
  };
}

/** In the customer's hands: by a driver, taken from the store, or brought by it. */
async function isDelivered(storeOrder) {
  if (!await StoreOrder.exists({ _id: storeOrder._id, ...SOLD_STORE_ORDER })) return false;
  if (closedByStore(storeOrder)) return Boolean(storeOrder.deliveredAt);
  return Boolean(storeOrder.orderId) && Boolean(await Order.exists({ _id: storeOrder.orderId, status: 'completed' }));
}

async function exemptStore({ storeOrder, entry, ownEntry, lines, storeId, amount, vat, paid }, base) {
  return inTransaction(async (session) => {
    let taken = 0;
    for (const line of lines) {
      const { modifiedCount } = await StoreBillingEntry.updateOne(
        { _id: line._id, voidedAt: null, creditedAt: null, amount: line.amount },
        { $set: { creditedAt: base.at } },
        { session },
      );
      taken += modifiedCount;
    }
    // As it was read: delivered, and not put back since (orderUndo.js).
    const marked = await StoreOrder.updateOne(
      { _id: storeOrder._id, waitsFrom: storeOrder.waitsFrom || null },
      { $set: { commissionExemptAt: base.at } },
      { session },
    );
    if (taken !== lines.length || marked.modifiedCount !== 1) throw refuse('ORDER_CHANGED', CHANGED);
    const [credit] = await StoreBillingEntry.create([{
      storeId,
      kind: 'adjustment',
      amount: -amount,
      vat: -vat,
      vatPercent: lines[0].vatPercent || 0,
      at: base.at,
      note: `إعفاء طلب #${String(storeOrder._id).slice(-8)} من العمولة`,
      adminId: base.adminId,
    }], { session });
    const [saved] = await CommissionExemption.create([{
      ...base,
      side: 'store',
      storeId,
      amount,
      vat,
      credited: paid,
      entryId: entry?._id || null,
      ...(ownEntry ? { ownEntryId: ownEntry._id } : {}),
      creditId: credit._id,
      bookedAt: lines[0].at,
    }], { session });
    return saved.toObject();
  });
}

async function undoStore(exemption, close) {
  const paidSince = { storeId: exemption.storeId, kind: 'payment', voidedAt: null, at: { $gte: exemption.at } };
  if (await StoreBillingEntry.exists(paidSince)) throw refuse('BUILT_ON', BUILT_ON);
  return inTransaction(async (session) => {
    const credit = await StoreBillingEntry.updateOne(
      { _id: exemption.creditId, voidedAt: null, invoiceId: null },
      { $set: { voidedAt: new Date(), voidReason: 'exemption_undone' } },
      { session },
    );
    const entryIds = [exemption.entryId, exemption.ownEntryId].filter(Boolean);
    const lines = await StoreBillingEntry.updateMany(
      { _id: { $in: entryIds }, creditedAt: exemption.at },
      { $set: { creditedAt: null } },
      { session },
    );
    if (credit.modifiedCount !== 1 || lines.modifiedCount !== entryIds.length) throw refuse('ORDER_CHANGED', CHANGED);
    await StoreOrder.updateOne({ _id: exemption.subject }, { $unset: { commissionExemptAt: 1 } }, { session });
    return close(session);
  });
}

// ---- Both ----------------------------------------------------------------------

const caseOf = (side, id) => (side === 'driver' ? driverCase(id) : storeCase(id));

/** What a store's exemption writes waits for a payment being recorded. */
function inStoreTurn(storeId, now, work) {
  return storeId ? storeBilling.withPaymentSlot(storeId, now, work) : work();
}

const amountText = (exemption) => `${exemption.amount.toFixed(2)} ₪`;
const orderText = (exemption) => `الطلب ${exemption.orderNumber}`;

/** The driver's own statement says it (services/accountStatement.js). */
function logForDriver(exemption, type, { at, adminId }) {
  if (exemption.side !== 'driver') return null;
  return recordActivity({
    type,
    at,
    by: 'admin',
    adminId,
    providerId: exemption.driverId,
    amount: exemption.amount,
    refId: exemption._id,
    note: orderText(exemption),
  });
}

/** The store's account screen reads what it owes again. */
async function announce(io, exemption) {
  if (!io || exemption.side !== 'store') return;
  const store = await Store.findById(exemption.storeId).select('userId').lean();
  if (store?.userId) io.to(`user:${store.userId}`).emit('store_billing_changed', {});
}

/** Exempts the order [id] ([kind]: 'order' or 'storeOrder'). Returns the exemption and a message. */
async function exemptOrder({ io = null, kind, id, reason, admin = {}, now = new Date() }) {
  const side = sideOf(kind);
  const why = requiredReason(reason, 'سبب الإعفاء');
  const first = await caseOf(side, id);
  if (!first) throw refuse('ORDER_NOT_FOUND', 'الطلب غير موجود', 404);
  const exemption = await inStoreTurn(first.storeId, now, async () => {
    const found = side === 'store' ? await storeCase(id) : first;
    if (await CommissionExemption.exists({ side, subject: id, active: true })) throw refuse('ALREADY_EXEMPT', ALREADY);
    if (found.blocked) throw refuse('NOT_EXEMPTIBLE', found.blocked);
    const base = {
      subject: id, orderNumber: numberOf(id), at: now, reason: why, adminId: admin.adminId || null, adminName: admin.adminName || '',
    };
    try {
      return await (side === 'driver' ? exemptDriver : exemptStore)(found, base);
    } catch (error) {
      if (error?.code === 11000) throw refuse('ALREADY_EXEMPT', ALREADY);
      throw error;
    }
  });
  await logForDriver(exemption, 'commission_exempted', { at: now, adminId: admin.adminId });
  await announce(io, exemption);
  const who = side === 'driver' ? 'السائق' : 'المتجر';
  return {
    exemption: exemptionView(exemption),
    message: `انعفى ${orderText(exemption)} من عمولة ${who} (${amountText(exemption)})${exemption.credited ? '. كانت مدفوعة، فصارت رصيد إله بينزل عن اللي عليه' : ''}. السبب: ${why}`,
  };
}

/** Takes the exemption [id] of the order [subject] back. */
async function undoExemption({ io = null, subject, id, admin = {}, now = new Date() }) {
  const exemption = await CommissionExemption.findOne({ _id: id, subject }).lean();
  if (!exemption) throw refuse('EXEMPTION_NOT_FOUND', 'الإعفاء غير موجود', 404);
  if (!exemption.active) throw refuse('ALREADY_UNDONE', 'تم التراجع عن هالإعفاء من قبل.');
  const close = async (session) => {
    const closed = await CommissionExemption.updateOne(
      { _id: exemption._id, active: true },
      { $set: { active: false, undoneAt: now, undoneBy: admin.adminId || null, undoneByName: admin.adminName || '' } },
      { session },
    );
    if (closed.modifiedCount !== 1) throw refuse('ALREADY_UNDONE', 'تم التراجع عن هالإعفاء من قبل.');
  };
  await inStoreTurn(exemption.storeId, now, () => (exemption.side === 'driver' ? undoDriver : undoStore)(exemption, close));
  await logForDriver(exemption, 'commission_exempt_undone', { at: now, adminId: admin.adminId });
  await announce(io, exemption);
  return { message: `رجعت عمولة ${orderText(exemption)} (${amountText(exemption)}) على ${exemption.side === 'driver' ? 'السائق' : 'المتجر'}.` };
}

function exemptionView(exemption) {
  return {
    id: String(exemption._id),
    side: exemption.side,
    orderNumber: exemption.orderNumber,
    amount: exemption.amount,
    credited: exemption.credited === true,
    at: exemption.at,
    reason: exemption.reason,
    byName: exemption.adminName,
    active: exemption.active,
    undoneAt: exemption.undoneAt || null,
    undoneByName: exemption.undoneByName || '',
  };
}

/**
 * What the order's window shows of one side: { kind, id, side, can, why,
 * amount, paid, active }. Null when there is nothing to say.
 */
async function exemptionState(kind, id) {
  const side = sideOf(kind);
  const [found, exemption] = await Promise.all([
    caseOf(side, id),
    CommissionExemption.findOne({ side, subject: id, active: true }).lean(),
  ]);
  if (!found) return null;
  if (!exemption && found.blocked) return null;
  return {
    kind, id: String(id), side, amount: found.amount, paid: found.paid, can: !exemption, active: exemption ? exemptionView(exemption) : null,
  };
}

/** What the driver's or the store's commission came down by, booked in [period]: { drivers, stores }. */
async function exemptedInPeriod({ from, to }) {
  const rows = await CommissionExemption.aggregate([
    { $match: { active: true, bookedAt: { $gte: from, $lt: to } } },
    { $group: { _id: '$side', total: { $sum: '$amount' }, orders: { $sum: 1 } } },
  ]);
  const of = (side) => rows.find((row) => row._id === side);
  return {
    drivers: round2(of('driver')?.total),
    stores: round2(of('store')?.total),
    orders: rows.reduce((sum, row) => sum + row.orders, 0),
  };
}

module.exports = {
  exemptOrder,
  exemptedInPeriod,
  exemptionState,
  exemptionView,
  undoExemption,
};
