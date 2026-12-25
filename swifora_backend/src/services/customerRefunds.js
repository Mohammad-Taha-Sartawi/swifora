// «رجّعنا مصاري للزبون» (the owner, 2026-12-24): the team writes down that a
// customer got money back on Swifora's account. A record only: no wallet, no
// order and no driver's or store's account changes. What was given in a
// period comes off the platform's net for it (services/platformReport.js and
// services/commissionMonthExport.js). Written by mistake, it is cancelled:
// the line stays, marked, and no longer counts.
const mongoose = require('mongoose');
const CustomerRefund = require('../models/CustomerRefund');
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const User = require('../models/User');
const { recordActivity } = require('./accountActivity');
const { createUserNotification } = require('./mobileNotifications');
const { OrderActionError, requiredReason } = require('./orderEvents');
const { orderMoney } = require('./orderMoney');
const { PAY_VIA_LABELS } = require('./paymentMethods');
const { NOT_HIS, hisHere } = require('./placeScope');

const MAX_AMOUNT = 2000;
const LIST_LIMIT = 100;
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;
const numberOf = (id) => String(id).slice(-8).toUpperCase();
const refuse = (status, code, message, extra) => new OrderActionError(status, code, message, extra);

/** What the customer pays for a store order (goods and its insurance), before its delivery. */
function storeOrderTotal(storeOrder) {
  return round2((Number(storeOrder.goodsPrice) || 0) + (Number(storeOrder.insuranceFee) || 0));
}

/**
 * The order a refund is about ([kind] 'order' or 'storeOrder'):
 * { orderId, storeOrderId, customerId, total }; both ids when a store's order
 * has its delivery. [total]: all the customer pays on it, 0 when unknown.
 */
async function orderOf(kind, id) {
  if (!mongoose.isValidObjectId(id)) return null;
  const order = kind === 'order'
    ? await Order.findById(id).lean()
    : await Order.findOne({ storeOrderId: id }).lean();
  const storeOrder = kind === 'storeOrder' ? await StoreOrder.findById(id).lean() : null;
  const found = kind === 'order' ? order : storeOrder;
  if (!found) return null;
  return {
    orderId: order?._id || null,
    storeOrderId: storeOrder?._id || order?.storeOrderId || null,
    customerId: found.customerId,
    number: numberOf(found._id),
    total: (order && orderMoney(order)?.customerPays) || (storeOrder ? storeOrderTotal(storeOrder) : 0),
  };
}

/** The order typed or picked with a refund, or '': its id, or its number on the screens. */
function orderKeyOf(input = {}) {
  return String(input.orderId || String(input.orderNumber || '').trim().replace(/^#/, '')).trim().toUpperCase();
}

/** The customer's own order whose number is [number]: { kind, id }, or null. */
async function orderByNumber(customerId, number) {
  if (!/^[0-9A-F]{8}$/.test(number)) return null;
  for (const [kind, Model] of [['order', Order], ['storeOrder', StoreOrder]]) {
    const rows = await Model.find({ customerId }).select('_id').lean();
    const found = rows.find((row) => numberOf(row._id) === number);
    if (found) return { kind, id: String(found._id) };
  }
  return null;
}

function checkedAmount(value) {
  const amount = typeof value === 'string' && value.trim() ? Number(value.trim()) : value;
  if (!Number.isInteger(amount) || amount < 1 || amount > MAX_AMOUNT) {
    throw refuse(400, 'INVALID_AMOUNT', `اكتب المبلغ شواكل كاملة، من 1 إلى ${MAX_AMOUNT}.`);
  }
  return amount;
}

/** Whether who is asking may see the order of a refund (services/placeScope.js): a function of one of [rows]. */
async function isHisOrder(rows) {
  const [hisOrder, hisStoreOrder] = await Promise.all([
    hisHere('order', rows.map((row) => row.orderId)), hisHere('storeOrder', rows.map((row) => row.storeOrderId)),
  ]);
  return (row) => (!row.orderId && !row.storeOrderId) || hisOrder(row.orderId) || hisStoreOrder(row.storeOrderId);
}

/** What was typed, checked, with its customer and order. */
async function refundInput(input = {}) {
  const amount = checkedAmount(input.amount);
  const reason = requiredReason(input.reason, 'سبب إرجاع المبلغ');
  if (!Object.hasOwn(PAY_VIA_LABELS, String(input.payVia || ''))) {
    throw refuse(400, 'PAY_VIA_REQUIRED', 'اختار كيف رجّعت المبلغ: كاش أو تحويل أو محفظة.');
  }
  const customer = mongoose.isValidObjectId(input.customerId)
    ? await User.findOne({ _id: input.customerId, role: 'customer' }).select('fullName publicId demoKitId').lean()
    : null;
  if (!customer) throw refuse(404, 'CUSTOMER_NOT_FOUND', 'الزبون غير موجود');
  if (customer.demoKitId) throw refuse(409, 'DEMO', 'هاد حساب عرض، وما بينسجّل عليه مبلغ حقيقي.');
  let order = null;
  const key = orderKeyOf(input);
  if (key) {
    const picked = input.orderId
      ? { kind: input.orderKind === 'storeOrder' ? 'storeOrder' : 'order', id: String(input.orderId) }
      : await orderByNumber(customer._id, key);
    order = picked && await orderOf(picked.kind, picked.id);
    // (One of another governorate is not there for who works on some of them.)
    if (!order || String(order.customerId) !== String(customer._id) || !(await isHisOrder([order]))(order)) {
      throw refuse(404, 'ORDER_NOT_FOUND', 'الطلب غير موجود، أو مش لهاد الزبون.');
    }
  }
  return { amount, reason, payVia: input.payVia, tell: input.tellCustomer === true, customer, order };
}

/** Given back on this order already, without what was cancelled. */
async function givenOnOrder(order) {
  const same = [order.orderId && { orderId: order.orderId }, order.storeOrderId && { storeOrderId: order.storeOrderId }].filter(Boolean);
  const rows = await CustomerRefund.find({ cancelledAt: null, $or: same }).select('amount').lean();
  return rows.reduce((sum, row) => sum + row.amount, 0);
}

/**
 * What to say before [amount] is written, as { code, text }, or null: it
 * makes it more than the order's total, or somebody gave back on it already.
 */
async function refundWarning(order, amount) {
  const given = await givenOnOrder(order);
  const before = given > 0 ? `رجّعنا عليه قبل ${given.toFixed(2)} ₪` : '';
  if (order.total > 0 && given + amount > order.total) {
    return { code: 'ABOVE_TOTAL', text: `المبلغ أكبر من مجموع الطلب (${order.total.toFixed(2)} ₪)${before && `، و${before}`}` };
  }
  return before ? { code: 'ALREADY_GIVEN', text: `هالطلب ${before}` } : null;
}

/**
 * Writes the refund. More than the order's total, or a second one on the
 * same order, goes on only with [confirmed]: the staff member saw the
 * warning. [requestId]: the page's number for this press.
 */
async function recordRefund({ io = null, input, admin = {}, now = new Date() }) {
  const { amount, reason, payVia, tell, customer, order } = await refundInput(input);
  const requestId = REQUEST_ID.test(String(input.requestId || '')) ? String(input.requestId) : null;
  const warning = order && input.confirmed !== true ? await refundWarning(order, amount) : null;
  if (warning) throw refuse(409, warning.code, `${warning.text}. متأكد؟`);
  let refund;
  try {
    refund = await CustomerRefund.create({
      customerId: customer._id,
      orderId: order?.orderId || null,
      storeOrderId: order?.storeOrderId || null,
      amount,
      reason,
      payVia,
      told: tell,
      at: now,
      adminId: admin.adminId || null,
      adminName: admin.adminName || '',
      requestId,
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    throw refuse(409, 'ALREADY_RECORDED', 'هالمبلغ انسجّل من قبل.');
  }
  await recordActivity({
    type: 'customer_refund', at: now, by: 'admin', adminId: admin.adminId, customerId: customer._id, amount, refId: refund._id, note: PAY_VIA_LABELS[payVia],
  });
  if (tell) {
    await createUserNotification({
      io,
      userId: customer._id,
      orderId: order?.orderId || null,
      type: 'account_status',
      notice: 'money_given_back',
      parts: { المبلغ: amount, طريقة_الدفع: PAY_VIA_LABELS[payVia], عن_الطلب: order ? `عن طلبك رقم ${order.number}` : '' },
    }).catch(() => {});
  }
  return {
    refund: refundView(refund),
    message: `انسجّل إنه رجع ${amount.toFixed(2)} ₪ للزبون ${customer.fullName || ''} (${PAY_VIA_LABELS[payVia]})${order ? ` عن الطلب ${order.number}` : ''}. السبب: ${reason}`,
  };
}

/** Written by mistake: it stays, marked, and no report counts it. */
async function cancelRefund({ customerId, id, admin = {}, now = new Date() }) {
  const refund = await CustomerRefund.findOneAndUpdate(
    { _id: id, customerId, cancelledAt: null },
    { $set: { cancelledAt: now, cancelledBy: admin.adminId || null, cancelledByName: admin.adminName || '' } },
    { returnDocument: 'after' },
  ).lean();
  if (!refund) {
    throw await CustomerRefund.exists({ _id: id, customerId })
      ? refuse(409, 'ALREADY_CANCELLED', 'هالتسجيل ملغي من قبل.')
      : refuse(404, 'REFUND_NOT_FOUND', 'التسجيل غير موجود');
  }
  await recordActivity({
    type: 'customer_refund_cancelled', at: now, by: 'admin', adminId: admin.adminId, customerId: refund.customerId, amount: refund.amount, refId: refund._id,
  });
  return { refund: refundView(refund), message: `انلغى تسجيل ${refund.amount.toFixed(2)} ₪ راجعة للزبون.` };
}

function refundView(row) {
  return {
    id: String(row._id),
    customerId: String(row.customerId),
    orderId: row.orderId ? String(row.orderId) : null,
    storeOrderId: row.storeOrderId ? String(row.storeOrderId) : null,
    orderNumber: row.storeOrderId || row.orderId ? numberOf(row.storeOrderId || row.orderId) : '',
    amount: row.amount,
    reason: row.reason || '',
    how: PAY_VIA_LABELS[row.payVia] || '',
    told: row.told === true,
    at: row.at,
    byName: row.adminName || '',
    cancelledAt: row.cancelledAt || null,
    cancelledByName: row.cancelledByName || '',
  };
}

/** The customer's refunds, newest first, and what counts of them. */
async function refundsOf(customerId) {
  const [rows, [sum]] = await Promise.all([
    CustomerRefund.find({ customerId }).sort({ at: -1, _id: -1 }).limit(LIST_LIMIT).lean(),
    CustomerRefund.aggregate([
      { $match: { customerId: new mongoose.Types.ObjectId(String(customerId)), cancelledAt: null } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]),
  ]);
  const his = await isHisOrder(rows);
  return {
    refunds: rows.map((row) => refundView(his(row) ? row : { ...row, orderId: null, storeOrderId: null, reason: NOT_HIS.order })),
    total: sum?.total || 0,
  };
}

/** What was given back on the order's window: its lines, newest first. */
async function refundsOnOrder({ orderId, storeOrderId }) {
  const same = [orderId && { orderId }, storeOrderId && { storeOrderId }].filter(Boolean);
  if (!same.length) return [];
  return (await CustomerRefund.find({ $or: same }).sort({ at: -1 }).limit(LIST_LIMIT).lean()).map(refundView);
}

/** What was given back in [period] ({ from, to }), without what was cancelled. */
async function refundedInPeriod({ from, to }) {
  const [row] = await CustomerRefund.aggregate([
    { $match: { at: { $gte: from, $lt: to }, cancelledAt: null } },
    { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
  ]);
  return { total: row?.total || 0, count: row?.count || 0 };
}

module.exports = {
  cancelRefund,
  orderKeyOf,
  recordRefund,
  refundInput,
  refundWarning,
  refundedInPeriod,
  refundsOf,
  refundsOnOrder,
};
