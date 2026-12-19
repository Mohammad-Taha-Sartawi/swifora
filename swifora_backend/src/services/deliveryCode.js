// The customer's delivery code ("رمز الاستلام", the owner's choice of
// 2026-12-07, docs/stores/requirements.md): when the driver starts
// delivering a product or goods order, the customer gets a 4-digit code.
// They give it to the driver only once they have the order, and the
// driver types it to finish the delivery: a right code completes the order
// at once (it is the customer's confirmation). A customer without the code
// can still be delivered to: the driver says so, the customer is asked to
// confirm as before (or the order completes after 15 minutes), and the
// order is marked "delivered without the code" for the team.
// Passenger orders have no code. The code is never sent to the driver
// (Order.deliveryCode is not selected by default).
const { takeFieldTry } = require('./codeTries');
const crypto = require('crypto');
const Order = require('../models/Order');

const DELIVERY_CODE_DIGITS = 4;
// Wrong codes in a row before typing one is paused, and for how long.
const MAX_DELIVERY_CODE_ATTEMPTS = 5;
const DELIVERY_CODE_LOCK_MS = 15 * 60 * 1000;
// The order types delivered to the customer by hand (not passengers).
const DELIVERY_CODE_TYPES = Object.freeze(['product', 'goods']);

class DeliveryCodeError extends Error {
  constructor(code, status, message, extra = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

function newDeliveryCode() {
  return String(crypto.randomInt(0, 10 ** DELIVERY_CODE_DIGITS)).padStart(DELIVERY_CODE_DIGITS, '0');
}

/**
 * Gives a started order ([order] as the start returned it) a new delivery
 * code, when its type has one. Returns the code, or null.
 */
async function issueDeliveryCode(order) {
  if (!order || !DELIVERY_CODE_TYPES.includes(order.type)) return null;
  const code = newDeliveryCode();
  const result = await Order.updateOne(
    { _id: order._id, status: 'fulfilling' },
    {
      $set: {
        deliveryCode: code,
        deliveryCodeRequired: true,
        deliveryCodeAttempts: 0,
        deliveryCodeLockedUntil: null,
        deliveredWithoutCode: false,
      },
    },
  );
  return result.modifiedCount > 0 ? code : null;
}

/**
 * How the driver finishes delivering [orderId]: 'code' (the customer's
 * right code), 'without_code' (the customer has none: ask them to
 * confirm), or 'none' (an order with no code: ask them to confirm, as
 * before codes). Throws a DeliveryCodeError for a missing, wrong or
 * paused code.
 */
async function checkDeliveryCode({ orderId, providerId, code, withoutCode = false, now = new Date() }) {
  const order = await Order.findOne({ _id: orderId, providerId, status: 'fulfilling' })
    .select('+deliveryCode deliveryCodeAttempts deliveryCodeLockedUntil').lean();
  if (!order?.deliveryCode) return 'none';
  if (withoutCode === true) return 'without_code';

  if (order.deliveryCodeLockedUntil && order.deliveryCodeLockedUntil > now) {
    throw new DeliveryCodeError(
      'DELIVERY_CODE_LOCKED',
      429,
      'أدخلت رمز الاستلام خطأ عدة مرات. تأكد منه مع الزبون وحاول بعد قليل، أو اختر «الزبون ما معه الرمز».',
      { lockedUntil: order.deliveryCodeLockedUntil },
    );
  }
  const typed = typeof code === 'string' || typeof code === 'number' ? String(code).trim() : '';
  if (!/^\d{4}$/.test(typed)) {
    throw new DeliveryCodeError(
      'DELIVERY_CODE_REQUIRED',
      400,
      'اكتب رمز الاستلام المكوّن من 4 أرقام، يعطيك إياه الزبون بعد ما يستلم الطلب.',
    );
  }
  // One try taken in one write before the compare (services/codeTries.js),
  // so guesses sent together cannot get past the limit.
  const taken = await takeFieldTry({
    Model: Order,
    filter: { _id: order._id, providerId, status: 'fulfilling' },
    attemptsField: 'deliveryCodeAttempts',
    lockedField: 'deliveryCodeLockedUntil',
    max: MAX_DELIVERY_CODE_ATTEMPTS,
    lockMs: DELIVERY_CODE_LOCK_MS,
    select: '+deliveryCode',
    now,
  });
  if (taken.gone) return 'none';
  if (taken.locked) {
    throw new DeliveryCodeError(
      'DELIVERY_CODE_LOCKED',
      429,
      'أدخلت رمز الاستلام خطأ عدة مرات. تأكد منه مع الزبون وحاول بعد قليل، أو اختر «الزبون ما معه الرمز».',
      { lockedUntil: taken.locked },
    );
  }
  if (typed === taken.doc.deliveryCode) return 'code';
  if (taken.lastTry) {
    throw new DeliveryCodeError(
      'DELIVERY_CODE_LOCKED',
      429,
      'أدخلت رمز الاستلام خطأ عدة مرات. حاول بعد 15 دقيقة، أو اختر «الزبون ما معه الرمز».',
      { lockedUntil: taken.lockedUntil },
    );
  }
  const attempts = taken.used;
  const left = MAX_DELIVERY_CODE_ATTEMPTS - attempts;
  const leftText = { 1: 'بقيت محاولة واحدة', 2: 'بقيت محاولتان' }[left] || `بقيت ${left} محاولات`;
  throw new DeliveryCodeError(
    'DELIVERY_CODE_INVALID',
    400,
    `رمز الاستلام غير صحيح. تأكد منه مع الزبون (${leftText}).`,
    { attemptsLeft: left },
  );
}

/**
 * The customer's started orders get their delivery code ([orders] are
 * the customer's own, lean). Others are left as they are.
 */
async function attachDeliveryCodes(orders, customerId) {
  const started = orders.filter((order) => order && order.status === 'fulfilling' && order.deliveryCodeRequired);
  if (started.length === 0) return;
  const rows = await Order.find({ _id: { $in: started.map((order) => order._id) }, customerId, status: 'fulfilling' })
    .select('+deliveryCode').lean();
  const codes = new Map(rows.map((row) => [String(row._id), row.deliveryCode || null]));
  for (const order of started) order.deliveryCode = codes.get(String(order._id)) || null;
}

module.exports = {
  DELIVERY_CODE_DIGITS,
  MAX_DELIVERY_CODE_ATTEMPTS,
  DELIVERY_CODE_LOCK_MS,
  DELIVERY_CODE_TYPES,
  DeliveryCodeError,
  newDeliveryCode,
  issueDeliveryCode,
  checkDeliveryCode,
  attachDeliveryCodes,
};
