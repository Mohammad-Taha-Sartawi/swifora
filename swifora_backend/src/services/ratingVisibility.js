// The team hides one rating of a store, a driver or a customer (the owner,
// 2026-12-24): it leaves the average, the count and every list the apps
// show, and stays in the rated account's file for the team, greyed, with
// who hid it, when and why. «رجّعه» puts it back exactly as it was.
// Neither the rated account nor the one who rated is told; the one who
// rated still sees its own rating on its order, and is not asked again.
const mongoose = require('mongoose');
const CustomerRating = require('../models/CustomerRating');
const Rating = require('../models/Rating');
const Store = require('../models/Store');
const StoreRating = require('../models/StoreRating');
const User = require('../models/User');
const { executeTransaction } = require('./transaction');

/** The ratings that count and are shown: in every average and app list. */
const VISIBLE = Object.freeze({ hiddenAt: null });

const MAX_REASON = 200;
const MAX_OLD_HIDDEN = 100;

// Whose rating it is and who gave it, by the kind of the rated account.
const KINDS = Object.freeze({
  store: { model: StoreRating, rated: 'storeId', rater: 'customerId', order: 'storeOrderId' },
  driver: { model: Rating, rated: 'providerId', rater: 'customerId', order: 'orderId' },
  customer: { model: CustomerRating, rated: 'customerId', rater: 'providerId', order: 'orderId' },
});

/** What the team sees on a hidden rating; null on a shown one. */
function hiddenView(row) {
  return row.hiddenAt ? { at: row.hiddenAt, by: row.hiddenByName || '', reason: row.hiddenReason || '' } : null;
}

/**
 * The store's sum and count again from its shown ratings, inside [session]
 * with the change itself. The counter is written every time, so two changes
 * to one store at the same moment cannot both count without the other: one
 * of them runs again. False when the store is gone.
 */
async function recountStore(storeId, session) {
  const [row] = await StoreRating.aggregate([
    { $match: { storeId: new mongoose.Types.ObjectId(String(storeId)), ...VISIBLE } },
    { $group: { _id: null, sum: { $sum: '$rating' }, count: { $sum: 1 } } },
  ]).session(session);
  const { matchedCount } = await Store.updateOne(
    { _id: storeId },
    { $set: { ratingSum: row?.sum || 0, ratingCount: row?.count || 0 }, $inc: { ratingChanges: 1 } },
    { session },
  );
  return matchedCount > 0;
}

/**
 * Hides rating [id] of account [accountId], or puts it back. The rating as
 * it is now; null when there is no such rating; false when it already is
 * the way it was asked to be.
 */
async function setRatingHidden({ kind, accountId, id, hidden, reason = '', actor, now = new Date() }) {
  const { model, rated } = KINDS[kind];
  const which = { _id: id, [rated]: accountId };
  return executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const changed = await model.findOneAndUpdate(
        { ...which, hiddenAt: hidden ? null : { $ne: null } },
        { $set: hidden
          ? { hiddenAt: now, hiddenBy: actor.adminId, hiddenByName: actor.adminName, hiddenReason: reason }
          : { hiddenAt: null, hiddenBy: null, hiddenByName: '', hiddenReason: '' } },
        { returnDocument: 'after', session },
      ).lean();
      if (!changed) return await model.exists(which).session(session) ? false : null;
      if (kind === 'store') await recountStore(accountId, session);
      return changed;
    },
  });
}

/**
 * The ratings of [accountId] for its file, newest first: the last [limit],
 * and every hidden one older than those, or it could never be put back once
 * [limit] newer ones came.
 */
async function latestForTeam(kind, accountId, limit) {
  const { model, rated } = KINDS[kind];
  const find = (match) => model.find({ [rated]: accountId, ...match }).sort({ createdAt: -1, _id: -1 });
  const latest = await find({}).limit(limit).lean();
  if (latest.length < limit) return latest;
  const older = await find({ hiddenAt: { $ne: null }, _id: { $nin: latest.map((row) => row._id) } })
    .limit(MAX_OLD_HIDDEN).lean();
  return [...latest, ...older];
}

/**
 * The latest ratings of a driver or a customer for its file, hidden ones
 * too: `[{ id, rating, comment, createdAt, raterName, raterPublicId, hidden }]`.
 */
async function ratingsForTeam(kind, accountId, limit = 20) {
  const { rater } = KINDS[kind];
  const rows = await latestForTeam(kind, accountId, limit);
  const people = await User.find({ _id: { $in: rows.map((row) => row[rater]) } }).select('fullName publicId').lean();
  const byId = new Map(people.map((person) => [String(person._id), person]));
  return rows.map((row) => {
    const person = byId.get(String(row[rater]));
    return {
      id: String(row._id),
      rating: row.rating,
      comment: row.comment || '',
      createdAt: row.createdAt,
      raterName: person?.fullName || '',
      raterPublicId: person?.publicId || '',
      hidden: hiddenView(row),
    };
  });
}

module.exports = { KINDS, MAX_REASON, VISIBLE, hiddenView, latestForTeam, ratingsForTeam, recountStore, setRatingHidden };
