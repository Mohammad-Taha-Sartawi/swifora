// Store ratings (docs/stores/requirements.md, item 7): the customer rates
// the store 1-5 stars, with an optional comment, once the order is ready
// (and still after delivery); one rating per store order. An order taken at
// the store («استلام من المحل») is rated once the store handed it over.
// Customers see the average under the store's name; the store sees its
// stars and comments; the team sees them in the store's file.
const mongoose = require('mongoose');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const StoreRating = require('../models/StoreRating');
const User = require('../models/User');
const Order = require('../models/Order');
const { createUserNotification } = require('./mobileNotifications');
const { markElsewhere } = require('./placeScope');
const { VISIBLE, hiddenView, latestForTeam, recountStore } = require('./ratingVisibility');
const { deliveryStage } = require('./storeHandover');
const { executeTransaction } = require('./transaction');

const MAX_COMMENT = 500;
const RATEABLE_STATUSES = Object.freeze(['ready']);
// Not when the delivery was cancelled or the goods went back or stayed
// with the driver (full-app review, 2026-12-09: a customer who cancelled
// could still rate the store).
const UNRATEABLE_STAGES = Object.freeze(['cancelled', 'returning', 'returned', 'kept_by_driver']);

/**
 * Whether the customer may rate the store for [storeOrder] (its delivery
 * order [order], { status }): ready, and the delivery not called off. A
 * pickup: once the store pressed «تم التسليم».
 */
function canRateStoreOrder(storeOrder, order) {
  if (storeOrder?.fulfillment === 'pickup' || storeOrder?.fulfillment === 'store') {
    return storeOrder.status === 'ready' && Boolean(storeOrder.handedOverAt);
  }
  if (!storeOrder || !RATEABLE_STATUSES.includes(storeOrder.status)) return false;
  return !UNRATEABLE_STAGES.includes(deliveryStage(storeOrder, order));
}

class StoreRatingError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** The stars as a number from 1 to 5, or null. */
function starsOf(value) {
  const stars = typeof value === 'string' && value.trim() ? Number(value.trim()) : value;
  return Number.isInteger(stars) && stars >= 1 && stars <= 5 ? stars : null;
}

/** "4.5" from the kept sum: one decimal. */
function averageOf(store) {
  const count = store?.ratingCount || 0;
  return count ? Math.round(((store.ratingSum || 0) / count) * 10) / 10 : 0;
}

/** What everyone sees of a store's rating: `{ average, count }`. */
function ratingSummary(store) {
  return { average: averageOf(store), count: store?.ratingCount || 0 };
}

/** The customer rates the store of [storeOrderId]; the saved rating. */
async function rateStore({ io = null, customerId, storeOrderId, rating, comment }) {
  const stars = starsOf(rating);
  if (stars === null) throw new StoreRatingError('INVALID_RATING', 400, 'اختر من 1 إلى 5 نجوم.');
  const text = typeof comment === 'string' ? comment.trim().slice(0, MAX_COMMENT) : '';
  if (!mongoose.isValidObjectId(storeOrderId)) throw new StoreRatingError('STORE_ORDER_NOT_FOUND', 404, 'الطلب غير موجود.');
  const order = await StoreOrder.findOne({ _id: storeOrderId, customerId }).lean();
  if (!order) throw new StoreRatingError('STORE_ORDER_NOT_FOUND', 404, 'الطلب غير موجود.');
  if (!RATEABLE_STATUSES.includes(order.status)) {
    throw new StoreRatingError('ORDER_NOT_RATEABLE', 409, 'يمكنك تقييم المتجر بعد أن يجهّز طلبك.');
  }
  const delivery = order.orderId ? await Order.findById(order.orderId).select('status').lean() : null;
  if (!canRateStoreOrder(order, delivery)) {
    throw new StoreRatingError(
      'ORDER_NOT_RATEABLE',
      409,
      order.fulfillment === 'pickup' || order.fulfillment === 'store'
        ? 'يمكنك تقييم المتجر بعد أن تستلم طلبك.'
        : 'لا يمكن تقييم المتجر على طلب أُلغي توصيله أو أُرجعت بضاعته.',
    );
  }
  let saved;
  try {
    saved = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const [rated] = await StoreRating.create([{
          storeOrderId: order._id,
          storeId: order.storeId,
          storeUserId: order.storeUserId,
          customerId,
          rating: stars,
          comment: text,
        }], { session });
        await recountStore(order.storeId, session);
        return rated;
      },
    });
  } catch (error) {
    if (error?.code === 11000) throw new StoreRatingError('RATING_EXISTS', 409, 'قيّمت المتجر على هذا الطلب من قبل.');
    throw error;
  }
  createUserNotification({
    io,
    userId: order.storeUserId,
    orderId: order._id,
    type: 'store_new_rating',
    notice: text ? 'store_new_rating_comment' : 'store_new_rating',
    parts: { النجوم: stars, الرسالة: text },
  }).catch((error) => console.error('Store rating notification failed:', error.message));
  return saved.toObject();
}

/** The customer's ratings of [storeOrderIds]: Map(id -> rating). */
async function ratingsOfOrders(storeOrderIds) {
  if (!storeOrderIds.length) return new Map();
  const rows = await StoreRating.find({ storeOrderId: { $in: storeOrderIds } })
    .select('storeOrderId rating comment createdAt').lean();
  return new Map(rows.map((row) => [String(row.storeOrderId), row]));
}

/**
 * A store's ratings, newest first: summary, how many of each star, and one
 * page of them with the customer's first name (for the store) or full name
 * and ID (for the team, [forTeam]: the latest [limit], not paged). A rating
 * the team hid is only in the team's list, and never counted.
 */
async function storeRatings(storeId, { skip = 0, limit = 30, forTeam = false } = {}) {
  const id = new mongoose.Types.ObjectId(String(storeId));
  const [store, stars, rows] = await Promise.all([
    Store.findById(id).select('ratingSum ratingCount').lean(),
    StoreRating.aggregate([{ $match: { storeId: id, ...VISIBLE } }, { $group: { _id: '$rating', n: { $sum: 1 } } }]),
    forTeam
      ? latestForTeam('store', id, limit)
      : StoreRating.find({ storeId: id, ...VISIBLE }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
  ]);
  const customers = await User.find({ _id: { $in: rows.map((row) => row.customerId) } })
    .select('fullName publicId').lean();
  await markElsewhere(customers);
  const byId = new Map(customers.map((customer) => [String(customer._id), customer]));
  return {
    ...ratingSummary(store),
    stars: Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, stars.find((row) => row._id === n)?.n || 0])),
    ratings: rows.map((row) => {
      const customer = byId.get(String(row.customerId)) || {};
      const name = String(customer.fullName || '').trim();
      return {
        id: String(row._id),
        storeOrderId: String(row.storeOrderId),
        rating: row.rating,
        comment: row.comment || '',
        createdAt: row.createdAt,
        customerName: forTeam ? name : (name.split(/\s+/)[0] || ''),
        ...(forTeam ? { customerPublicId: customer.publicId || '', ...(customer.elsewhere ? { elsewhere: true } : {}), hidden: hiddenView(row) } : {}),
      };
    }),
  };
}

module.exports = {
  MAX_COMMENT,
  StoreRatingError,
  canRateStoreOrder,
  rateStore,
  ratingSummary,
  ratingsOfOrders,
  starsOf,
  storeRatings,
};
