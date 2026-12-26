// Who the owner may give to a rep by hand: drivers or stores of his
// governorate that have no rep now, found by name, ID or phone. No demo
// account (services/demoKits.js).
const RepLink = require('../models/RepLink');
const Store = require('../models/Store');
const User = require('../models/User');
const { looseNamePattern, searchConditions } = require('./accountSearch');
const { isoDay } = require('./displayTime');
const { OrderActionError } = require('./orderEvents');
const { linkStarts, monthsAhead } = require('./repLinks');
const { placeCondition } = require('./staffPlaces');

const LIMIT = 30;

/**
 * With each: until when he would take from it ([monthsUntil], a day), whether
 * that is over already, and whether it was his before
 * (services/repLinks.js linkStarts).
 */
async function withMonths({ rep, side, accounts, rows, now }) {
  const starts = await linkStarts({ repId: rep._id, side, accounts, now });
  return rows.map((row) => {
    const start = starts.get(row.accountId);
    const { day, over } = monthsAhead(rep, start, now);
    return { ...row, monthsUntil: day, monthsOver: over, wasHis: start.again };
  });
}

async function candidates({ rep, side, search, now = new Date() }) {
  if (side !== 'driver' && side !== 'store') throw new OrderActionError(400, 'INVALID_SIDE', 'اختار سائق أو متجر.');
  const words = typeof search === 'string' ? search.trim().slice(0, 100) : '';
  // An ID gives its account only (services/accountSearch.js).
  const typed = await searchConditions(words);
  const people = typed ? typed.any : {};
  const taken = await RepLink.distinct('accountId', { side, open: true });
  const place = placeCondition([rep.governorate]);
  const free = { _id: { $nin: taken } };
  if (side === 'driver') {
    const drivers = await User.find({ $and: [{ role: 'provider', deleted: { $ne: true }, demoKitId: null }, free, place, people] })
      .select('fullName publicId area createdAt freeUntil commissionPlan').sort({ createdAt: -1 }).limit(LIMIT).lean();
    const rows = drivers.map((driver) => ({ side, accountId: String(driver._id), name: driver.fullName, publicId: driver.publicId || '', area: driver.area || '', signedUpDay: isoDay(driver.createdAt) }));
    return withMonths({ rep, side, accounts: drivers, rows, now });
  }
  const demo = await User.distinct('_id', { role: 'store', demoKitId: { $ne: null } });
  const owners = typed ? await User.distinct('_id', { $and: [{ role: 'store' }, people] }) : [];
  // A store is found by its own name too.
  const named = typed ? { $or: [{ userId: { $in: owners } }, ...(typed.byId ? [] : [{ name: { $regex: looseNamePattern(words), $options: 'i' } }])] } : {};
  const stores = await Store.find({ $and: [{ userId: { $nin: demo } }, free, place, named] })
    .select('userId name area createdAt freeUntil billing.plan').sort({ createdAt: -1 }).limit(LIMIT).lean();
  const ids = new Map((await User.find({ _id: { $in: stores.map((store) => store.userId) } }).select('publicId').lean()).map((user) => [String(user._id), user.publicId || '']));
  const rows = stores.map((store) => ({ side, accountId: String(store._id), name: store.name, publicId: ids.get(String(store.userId)) || '', area: store.area || '', signedUpDay: isoDay(store.createdAt) }));
  return withMonths({ rep, side, accounts: stores, rows, now });
}

module.exports = { candidates };
