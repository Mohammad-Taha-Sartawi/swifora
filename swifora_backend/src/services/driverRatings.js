// What customers said of a driver, for his file in the dashboard (the owner,
// 2026-12-24): his average, how many gave each number of stars, and the
// comments. The average is the one his app shows (routes/provider.js /stats),
// so the ratings the team hid (services/ratingVisibility.js) are listed for
// it but not counted.
const mongoose = require('mongoose');
const Rating = require('../models/Rating');
const User = require('../models/User');
const { shortOrderNumber } = require('./accountStatement');
const { pageInfo } = require('./listPage');
const { NOT_HIS, hisHere, markElsewhere } = require('./placeScope');
const { VISIBLE, hiddenView } = require('./ratingVisibility');

/**
 * One rating as the dashboard's row reads it; [customer] null: not for this
 * staff member. [hisOrder] false: the order is of another governorate.
 */
function ratingRow(rating, customer, hisOrder) {
  return {
    id: String(rating._id),
    orderId: hisOrder ? String(rating.orderId) : '',
    orderNumber: hisOrder ? shortOrderNumber(rating.orderId) : '',
    rating: rating.rating,
    comment: rating.comment || '',
    at: rating.createdAt,
    hidden: hiddenView(rating),
    ...(customer ? { customer: { name: customer.fullName || 'حساب محذوف', publicId: customer.publicId || '', ...(customer.elsewhere ? { elsewhere: true } : {}) } } : {}),
  };
}

/**
 * A page of [driverId]'s ratings, the newest first, with his figures. The
 * customers' names come only [withCustomers].
 */
async function driverRatings(driverId, paging, { withCustomers = false } = {}) {
  const providerId = new mongoose.Types.ObjectId(String(driverId));
  const [byStars, total, rows] = await Promise.all([
    Rating.aggregate([{ $match: { providerId, ...VISIBLE } }, { $group: { _id: '$rating', count: { $sum: 1 } } }]),
    Rating.countDocuments({ providerId }),
    Rating.find({ providerId }).sort({ createdAt: -1, _id: -1 }).skip(paging.skip).limit(paging.pageSize).lean(),
  ]);
  // An order's people are named with it, and a customer of his anywhere
  // (services/placeScope.js).
  const [hisOrder, hisAccount] = await Promise.all([
    hisHere('order', rows.map((row) => row.orderId)), hisHere('account', rows.map((row) => row.customerId)),
  ]);
  const named = withCustomers
    ? await User.find({ _id: { $in: rows.map((row) => row.customerId) } }).select('fullName publicId').lean()
    : [];
  await markElsewhere(named);
  const customers = new Map(named.map((customer) => [String(customer._id), customer]));
  const customerOf = (row) => (hisOrder(row.orderId) || hisAccount(row.customerId)
    ? customers.get(String(row.customerId)) || {} : { fullName: NOT_HIS.account });
  const stars = Object.fromEntries([5, 4, 3, 2, 1].map((star) => [star, byStars.find((row) => row._id === star)?.count || 0]));
  const count = byStars.reduce((sum, row) => sum + row.count, 0);
  const sum = byStars.reduce((all, row) => all + row._id * row.count, 0);
  return {
    average: count ? Math.round((sum / count) * 10) / 10 : 0,
    count,
    stars,
    ratings: rows.map((row) => ratingRow(row, withCustomers ? customerOf(row) : null, hisOrder(row.orderId))),
    ...pageInfo(total, paging),
  };
}

module.exports = { driverRatings };
