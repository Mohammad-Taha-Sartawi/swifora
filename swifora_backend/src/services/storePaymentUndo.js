// «تراجع عن الدفعة» of a store (the owner, 2026-12-24), by the rules of a
// driver's (services/commissionActions.js): only its latest payment that is
// not undone yet; after it, the one before becomes undoable. The payment's
// line stays in the account marked undone, its invoice is voided and the
// lines that invoice closed are owed again. The month, the time to pay and
// the freeze go back to what they were before the payment (a payment from
// before 2026-12-24 kept none of these: they stay, and the sweep warns the
// store as usual).
const mongoose = require('mongoose');
const Store = require('../models/Store');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const StoreInvoice = require('../models/StoreInvoice');
const { billingRestore } = require('./commissionActions');
const storeBilling = require('./storeBilling');
const { executeTransaction } = require('./transaction');

const { StoreBillingError } = storeBilling;
const UNDONE = 'payment_undone';
const NOT_FOUND = 'الدفعة غير موجودة';
const ALREADY_UNDONE = 'تم التراجع عن هذه الدفعة مسبقاً.';

const adminRef = (id) => (mongoose.isValidObjectId(id) ? id : null);
const time = (value) => (value ? new Date(value).getTime() : 0);

/** The payment of [storeId] that can be undone now, or null. */
async function latestStorePayment(storeId) {
  return StoreBillingEntry.findOne({ storeId, kind: 'payment', voidedAt: null })
    .sort({ at: -1, _id: -1 }).lean();
}

/** { id, amount, at, payVia, note } of it for the dashboard's button. */
async function undoablePayment(storeId) {
  const payment = await latestStorePayment(storeId);
  return payment ? {
    id: String(payment._id),
    amount: Math.abs(payment.amount),
    at: payment.at,
    payVia: payment.payVia || '',
    note: payment.note || '',
  } : null;
}

/**
 * $set fields of the store's month, time to pay and freeze as they were
 * before the payment: the driver's rules on the store's own fields.
 */
function restoredBilling(before, store, now) {
  const billing = store.billing || {};
  const { set, refrozen } = billingRestore(before, { commissionBilling: billing, isAvailable: store.open === true }, now);
  // The subscription's months are charged one by one: one that started since
  // stays the current one.
  const keepMonth = billing.plan === 'subscription' && time(before?.cycleEndsAt) !== time(billing.cycleEndsAt);
  const names = { isAvailable: 'open', 'commissionBilling.availableAtFreeze': 'billing.openAtFreeze' };
  const months = ['cycleStartedAt', 'cycleEndsAt', 'clearedEndsAt', 'lockedRateType', 'lockedRateValue', 'lockedRateUntil'].map((field) => `commissionBilling.${field}`);
  return {
    refrozen,
    set: Object.fromEntries(Object.entries(set)
      .filter(([field]) => !(keepMonth && months.includes(field)))
      .map(([field, value]) => [names[field] || field.replace('commissionBilling.', 'billing.'), value])),
  };
}

/** The payment, its invoice and the store, all together or nothing. */
function writeUndo({ payment, store, restore, adminId, now }) {
  return executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const claimed = await StoreBillingEntry.updateOne(
        { _id: payment._id, voidedAt: null },
        { $set: { voidedAt: now, voidReason: UNDONE, voidedBy: adminRef(adminId) } },
        { session },
      );
      if (claimed.modifiedCount !== 1) throw new StoreBillingError('ALREADY_UNDONE', 409, ALREADY_UNDONE);
      // Paid by code more than was owed: that credit came with the money.
      if (payment.creditId) {
        await StoreBillingEntry.updateOne(
          { _id: payment.creditId, voidedAt: null },
          { $set: { voidedAt: now, voidReason: UNDONE } },
          { session },
        );
      }
      const invoice = await StoreInvoice.findOneAndUpdate(
        { storeId: store._id, paymentId: payment._id, voidedAt: null },
        { $set: { voidedAt: now, voidedBy: adminRef(adminId) } },
        { session, returnDocument: 'after' },
      ).select('_id').lean();
      if (invoice) {
        await StoreBillingEntry.updateMany(
          { storeId: store._id, invoiceId: invoice._id, kind: { $ne: 'payment' } },
          { $set: { invoiceId: null, reopenedAt: now } },
          { session },
        );
      }
      if (Object.keys(restore.set).length) {
        const restored = await Store.updateOne(
          { _id: store._id, ...(restore.refrozen ? { 'billing.frozenAt': null } : {}) },
          { $set: restore.set },
          { session },
        );
        if (restored.matchedCount !== 1) {
          throw new StoreBillingError('STORE_CHANGED', 409, 'تغيّر حساب المتجر للتو. حدّث الصفحة وتأكد قبل ما تعيد.');
        }
      }
    },
  });
}

async function undoClaimed({ io, storeId, paymentId, adminId, now }) {
  const [store, payment, latest] = await Promise.all([
    Store.findById(storeId).lean(),
    StoreBillingEntry.findOne({ _id: paymentId, storeId, kind: 'payment' }).lean(),
    latestStorePayment(new mongoose.Types.ObjectId(String(storeId))),
  ]);
  if (!store || !payment) throw new StoreBillingError('PAYMENT_NOT_FOUND', 404, NOT_FOUND);
  if (payment.voidedAt) throw new StoreBillingError('ALREADY_UNDONE', 409, ALREADY_UNDONE);
  if (String(latest?._id) !== String(payment._id)) {
    throw new StoreBillingError('NOT_LATEST', 409, 'بتقدر تتراجع عن آخر دفعة للمتجر بس.');
  }
  const restore = restoredBilling(payment.before, store, now);
  await writeUndo({ payment, store, restore, adminId, now });
  const owed = await storeBilling.balanceOf(store._id);
  if (restore.refrozen) await storeBilling.notifyStore(io, store, storeBilling.frozenNotice(owed));
  if (io && store.userId) io.to(`user:${store.userId}`).emit('store_billing_changed', {});
  return { amount: Math.abs(payment.amount), owed, refrozen: restore.refrozen };
}

/**
 * Undoes the payment [paymentId] of [storeId]: { amount, owed, refrozen }.
 * In the store's payment turn, so no payment is recorded meanwhile.
 */
async function undoStorePayment({ io = null, storeId, paymentId, adminId = null, now = new Date() }) {
  if (!mongoose.isValidObjectId(storeId)) throw new StoreBillingError('STORE_NOT_FOUND', 404, 'المتجر غير موجود');
  if (!mongoose.isValidObjectId(paymentId)) throw new StoreBillingError('PAYMENT_NOT_FOUND', 404, NOT_FOUND);
  return storeBilling.withPaymentSlot(storeId, now, () => undoClaimed({ io, storeId, paymentId, adminId, now }));
}

module.exports = { latestStorePayment, undoStorePayment, undoablePayment };
