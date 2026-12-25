// The money of an order that was completed or cancelled by mistake and is
// put back (services/orderUndo.js), all inside its transaction. What was
// already counted elsewhere (a payment, an invoice) is corrected with a new
// line dated now, never rewritten.
const InsuranceCase = require('../models/InsuranceCase');
const InsuranceEntry = require('../models/InsuranceEntry');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const User = require('../models/User');
const { OrderActionError } = require('./orderEvents');

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const shortId = (id) => String(id).slice(-8);
const total = (rows) => round2(rows.reduce((sum, row) => sum + row.amount, 0));

/** The customer's fees of an order: on the driver's price and on the store's. */
function feesOf({ order, storeOrder }) {
  return {
    kind: 'fee',
    $or: [
      order && { orderId: order._id, source: 'delivery' },
      storeOrder && { storeOrderId: storeOrder._id, source: 'store' },
    ].filter(Boolean),
  };
}

/**
 * The customer's insurance money that was settled with the order at [at] is
 * taken back, as if the order had not been completed: his fees wait again,
 * the driver or the store no longer owes what he took for the platform, and
 * what was passed on to those harmed by an earlier debt returns to it.
 */
async function reverseSettlement({ order = null, storeOrder = null, at, session, now }) {
  if (!at) return;
  const doc = order || storeOrder;
  const customerId = doc.customerId;
  const about = order ? { orderId: order._id } : { storeOrderId: storeOrder._id };
  // Decided on what the settlement left: taking it back now would leave a
  // debt or a payment with nothing behind it.
  const later = await InsuranceEntry.exists({
    accountId: customerId, role: 'customer', kind: { $in: ['debt', 'refund', 'debt_waived'] }, at: { $gt: at },
  }).session(session);
  if (later) throw moneyMoved();

  await InsuranceEntry.updateMany(
    { ...feesOf({ order, storeOrder }), state: { $in: ['settled', 'voided'] }, settledAt: at },
    { $set: { state: 'pending', settledAt: null } },
    { session },
  );

  const note = `رجع الطلب #${shortId(doc._id)} من فريق سويفورا بعد ما كان مكتمل`;
  const taken = await InsuranceEntry.find({ ...about, kind: { $in: ['collected', 'debt_payment'] }, at }).session(session).lean();
  for (const kind of ['collected', 'debt_payment']) {
    const lines = taken.filter((line) => line.kind === kind);
    const amount = total(lines);
    if (!(amount > 0)) continue;
    const { accountId, role } = lines[0];
    await InsuranceEntry.create([{ ...about, accountId, role, kind, amount: -amount, note, at: now, settledAt: now }], { session });
    if (kind === 'collected') {
      await User.updateOne({ _id: accountId }, { $inc: { insuranceDue: -amount } }, { session });
    }
  }
  await takeBackCompensations({ customerId, orderId: doc._id, at, note, session, now });
}

const moneyMoved = () => new OrderActionError(
  409,
  'UNDO_MONEY_MOVED',
  'انسجّل على تأمين الزبون قرار جديد بعد ما اكتمل الطلب، فما بينفع نرجّعه بدون ما يخرب حسابه. عدّل الحساب باليد من صفحة التأمين.',
);

/** What insurance.payDebts gave with this order goes back to the debt. */
async function takeBackCompensations({ customerId, orderId, at, note, session, now }) {
  const cases = await InsuranceCase.find({ customerId, status: { $in: ['debt', 'paid', 'forgiven'] } }).session(session);
  const byId = new Map(cases.map((row) => [String(row._id), row]));
  const given = await InsuranceEntry.find({
    kind: 'compensation', caseId: { $in: [...byId.keys()] }, at, note: { $regex: `دُفع مع الطلب #${shortId(orderId)}\\)$` },
  }).session(session).lean();
  for (const line of given) {
    const insuranceCase = byId.get(String(line.caseId));
    if (insuranceCase.status === 'forgiven') throw moneyMoved();
    const beneficiary = insuranceCase.beneficiaries
      .find((row) => row.role === line.role && String(row.accountId) === String(line.accountId));
    if (!beneficiary) throw moneyMoved();
    beneficiary.paid = round2(beneficiary.paid - line.amount);
    insuranceCase.paid = round2(insuranceCase.paid - line.amount);
    insuranceCase.status = 'debt';
    if (line.role === 'provider') {
      await User.updateOne({ _id: line.accountId }, { $inc: { insuranceDue: line.amount } }, { session });
    } else {
      await StoreBillingEntry.create([{
        storeId: beneficiary.storeId, kind: 'adjustment', amount: line.amount, at: now, note,
      }], { session });
    }
    await InsuranceEntry.create([{
      accountId: line.accountId, role: line.role, kind: 'compensation', amount: -line.amount, caseId: line.caseId, orderId: line.orderId, note, at: now, settledAt: now,
    }], { session });
  }
  for (const insuranceCase of new Set(given.map((line) => byId.get(String(line.caseId))))) {
    await insuranceCase.save({ session });
  }
}

/**
 * A pickup's debt part the store took in cash: it no longer owes it. The
 * line leaves its kind, so that handing the order over again books a new
 * one (one insurance_debt per order: models/StoreBillingEntry.js).
 */
async function dropPickupDebtLine({ storeOrder, session, now }) {
  const line = await StoreBillingEntry.findOne({ storeOrderId: storeOrder._id, kind: 'insurance_debt' }).session(session).lean();
  if (!line) return;
  await StoreBillingEntry.updateOne({ _id: line._id }, {
    $set: { kind: 'adjustment', storeOrderId: null, ...(line.invoiceId ? {} : { voidedAt: now, voidReason: 'order_undone' }) },
  }, { session });
  if (line.invoiceId) {
    await StoreBillingEntry.create([{
      storeId: line.storeId, kind: 'adjustment', amount: -line.amount, at: now, note: `إرجاع دين تأمين طلب #${shortId(storeOrder._id)} (رجع الطلب بعد التسليم)`,
    }], { session });
  }
}

/** A case the completion closed by itself (insurance.closeCaseOfCompleted) is open again. */
function reopenCase({ orderId, at, session }) {
  return InsuranceCase.updateOne(
    { orderId, status: 'waived', decidedAt: at, 'decidedBy.adminId': null },
    { $set: { status: 'open', decisionReason: '', decidedAt: null, decidedBy: { adminId: null, name: '' } } },
    { session },
  );
}

/**
 * The fees a cancellation dropped wait for the delivery again. [order]: a
 * delivery that keeps its driver, with the fee of that acceptance only.
 */
async function restoreFees({ order, storeOrder, session }) {
  const back = { $set: { state: 'pending', settledAt: null } };
  if (order?.insuranceFee > 0) {
    await InsuranceEntry.updateMany({ ...feesOf({ order }), state: 'voided', acceptedAt: order.acceptedAt }, back, { session });
  }
  if (storeOrder) await InsuranceEntry.updateMany({ ...feesOf({ storeOrder }), state: 'voided' }, back, { session });
}

/** «ما استلم» of a store's own delivery was taken back: its case, if nothing was decided on it, is over. */
function closeCaseOfUndone({ storeOrderId, session, now }) {
  return InsuranceCase.updateOne(
    { orderId: storeOrderId, status: 'open' },
    { $set: { status: 'waived', decisionReason: 'رجع الطلب من فريق سويفورا', decidedAt: now, decidedBy: { adminId: null, name: '' } } },
    { session },
  );
}

// The words of each line's credit (storeBilling.voidStoreCommission and
// voidOwnDelivery, insurance.voidStoreInsurance).
const LINE_NAMES = Object.freeze({ commission: 'عمولة طلب', insurance: 'تأمين طلب', own_delivery: 'توصيل بنفسك، طلب' });

/**
 * The store owes its commission and insurance on the order again, and the
 * commission on delivering it itself: a line taken off is put back, one paid
 * and then given back as a credit (storeBilling.voidStoreCommission) is
 * charged again.
 */
async function restoreStoreLines({ storeOrder, session, now }) {
  for (const [kind, name] of Object.entries(LINE_NAMES)) {
    await StoreBillingEntry.updateOne(
      { storeOrderId: storeOrder._id, kind, voidedAt: { $ne: null } },
      { $set: { voidedAt: null, voidReason: '' } },
      { session },
    );
    const line = await StoreBillingEntry.findOneAndUpdate(
      { storeOrderId: storeOrder._id, kind, creditedAt: { $ne: null } },
      { $set: { creditedAt: null, voidReason: '' } },
      { returnDocument: 'before', session },
    ).lean();
    if (!line) continue;
    const credit = await StoreBillingEntry.findOne({
      storeId: line.storeId, kind: 'adjustment', at: line.creditedAt, note: { $regex: `^إرجاع ${name} #${shortId(storeOrder._id)} ` },
    }).session(session).lean();
    if (!credit) continue;
    await StoreBillingEntry.create([{
      storeId: line.storeId,
      kind: 'adjustment',
      amount: -credit.amount,
      vat: -(credit.vat || 0),
      vatPercent: credit.vatPercent || 0,
      at: now,
      note: `${name} #${shortId(storeOrder._id)}: رجع الطلب بعد إلغائه`,
    }], { session });
  }
}

module.exports = { closeCaseOfUndone, dropPickupDebtLine, reopenCase, restoreFees, restoreStoreLines, reverseSettlement };
