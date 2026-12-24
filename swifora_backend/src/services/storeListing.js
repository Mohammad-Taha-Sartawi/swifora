// What the dashboard's stores pages ask of their lists (audit of
// 2026-12-23): the open and the closed ones apart, an open store whose
// account has no phone registered for notifications, and the stores' orders
// by a number, a name or a phone (routes/adminStores.js).
const mongoose = require('mongoose');
const PushToken = require('../models/PushToken');
const User = require('../models/User');
const { phoneCore, searchConditions } = require('./accountSearch');

const ORDER_NUMBER = /^#?([0-9a-f]{4,24})$/i;

/** The owners of the «حساب عرض» stores (services/demoKits.js). */
function demoStoreOwners() {
  return User.distinct('_id', { role: 'store', demoKitId: { $ne: null } });
}

/**
 * The owner ids (as text) of those [stores] that are open for orders while
 * no phone of the account gets its notifications: orders come and nobody
 * knows. The store stays open; the dashboard only says so. One query for the
 * whole list. A «حساب عرض» store gets no real orders ([owners]: the accounts,
 * with their demoKitId).
 */
async function openWithoutPhone(stores, owners) {
  const demo = new Set(owners.filter((owner) => owner.demoKitId).map((owner) => String(owner._id)));
  const open = stores.filter((store) => store.open === true && !demo.has(String(store.userId))).map((store) => store.userId);
  if (open.length === 0) return new Set();
  const reached = new Set((await PushToken.distinct('userId', { userId: { $in: open } })).map(String));
  return new Set(open.map(String).filter((id) => !reached.has(id)));
}

/**
 * «مفتوح» or «مغلق» (?open=): as the home page's cards count them; or the
 * stores pinned now on top of the customers' lists (services/storePin.js).
 */
async function openStateFilter(value) {
  if (value === 'pinned') return { 'pin.until': { $gt: new Date() } };
  if (value !== 'open' && value !== 'closed') return null;
  return { open: value === 'open' ? true : { $ne: true }, userId: { $nin: await demoStoreOwners() } };
}

/**
 * The stores' orders matching the search (?q=): the order's number, the
 * customer (name, ID, email, phone) or the phone written on the order, or
 * the store ([storeIds]: the stores the same words find). Null: no search.
 */
async function storeOrderSearch(raw, storeIds) {
  const query = String(raw ?? '').trim().slice(0, 100);
  if (!query) return null;
  const any = [{ storeId: { $in: storeIds } }];
  const number = ORDER_NUMBER.exec(query);
  if (number) any.push({ $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${number[1].toLowerCase()}$` } } });
  const conditions = await searchConditions(query);
  if (conditions) {
    const customers = await mongoose.model('User')
      .find({ $and: [{ role: 'customer' }, conditions.any] }).select('_id').limit(500).lean();
    any.push({ customerId: { $in: customers.map((customer) => customer._id) } });
  }
  const phone = phoneCore(query);
  if (/^\d{6,}$/.test(phone)) any.push({ phone: { $regex: phone.split('').join('[\\s\\-().]*') } });
  return { $or: any };
}

module.exports = { demoStoreOwners, openStateFilter, openWithoutPhone, storeOrderSearch };
