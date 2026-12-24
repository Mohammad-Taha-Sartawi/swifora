// «ثبّت المتجر أول القائمة» (the owner, 2026-12-24): a store the team pins
// stands first in the customers' lists until the end of a chosen Palestine
// day. Open stores still come before closed ones, so a pinned store that is
// closed is only the first of the closed. Of several pinned, the one pinned
// first stands first. Nothing runs on a timer: each list asks whether the
// pin is still on, so it ends at midnight by itself.
const Store = require('../models/Store');
const { dayEnd } = require('./displayTime');
const { MAX_AHEAD_MS } = require('./pauseWindow');

/** The pin that is on at [now], or null. */
function pinOf(store, now = new Date()) {
  const until = store?.pin?.until ? new Date(store.pin.until) : null;
  return until && until > now ? store.pin : null;
}

/** For the dashboard: { until, at, by }, or null. [until] is a moment of the last day. */
function pinView(store, now = new Date()) {
  const pin = pinOf(store, now);
  // Stored as the start of the next day: the last day itself is shown.
  return pin ? { until: new Date(new Date(pin.until).getTime() - 1), at: pin.at || null, by: pin.byName || '' } : null;
}

/**
 * The order of a list of stores, as aggregation stages: open first, then
 * the pinned ones, then by name.
 */
function storeListOrder(now = new Date()) {
  const pinned = { $gt: ['$pin.until', now] };
  return [
    { $set: { pinRank: { $cond: [pinned, 0, 1] }, pinnedAt: { $cond: [pinned, '$pin.at', null] } } },
    { $sort: { open: -1, pinRank: 1, pinnedAt: 1, name: 1, _id: 1 } },
  ];
}

/** The same order between two stores read already (their offers, their items). */
function byPin(a, b, now = new Date()) {
  const [first, second] = [pinOf(a, now), pinOf(b, now)];
  if (!first || !second) return Number(Boolean(second)) - Number(Boolean(first));
  return new Date(first.at) - new Date(second.at);
}

/**
 * «خصومات وعروض المتاجر»: [deals], already in their order, with those of the
 * pinned stores first ([storeOf] gives a deal's store). The deals of a pinned
 * store that is closed only come before the other closed stores': they never
 * go above an open store's.
 */
function pinnedDealsFirst(deals, storeOf, now = new Date()) {
  const order = (a, b) => byPin(storeOf(a), storeOf(b), now);
  const isOpen = (deal) => storeOf(deal).open === true;
  const onTop = deals.filter((deal) => isOpen(deal) && pinOf(storeOf(deal), now)).sort(order);
  const rest = deals.filter((deal) => !onTop.includes(deal));
  const closed = rest.filter((deal) => !isOpen(deal)).sort(order);
  return [...onTop, ...rest.map((deal) => (isOpen(deal) ? deal : closed.shift()))];
}

/**
 * The end of the chosen day ("2026-12-31", Palestine time), or { error }:
 * from today, at most a year ahead.
 */
function pinUntil(day, now = new Date()) {
  const until = dayEnd(typeof day === 'string' ? day : '');
  if (!until) return { error: 'اختر لحد أي يوم بدك تثبّت المتجر.' };
  if (until <= now) return { error: 'هاد اليوم مرّ. اختر اليوم أو يوم جاي.' };
  if (until.getTime() > now.getTime() + MAX_AHEAD_MS) return { error: 'اليوم بعيد كثير (أكثر من سنة).' };
  return { until };
}

/**
 * Pins the store, or moves the last day of a pin that is on (its place among
 * the pinned stays). Null when there is no such store.
 */
async function pinStore(storeId, { until, actor, now = new Date() }) {
  const by = { 'pin.until': until, 'pin.by': actor.adminId, 'pin.byName': actor.adminName };
  return await Store.findOneAndUpdate(
    { _id: storeId, 'pin.until': { $gt: now } },
    { $set: by },
    { returnDocument: 'after' },
  ).lean()
    || Store.findOneAndUpdate(
      { _id: storeId },
      { $set: { ...by, 'pin.at': now } },
      { returnDocument: 'after' },
    ).lean();
}

/** Takes the pin off. Null when the store is not pinned (now). */
function unpinStore(storeId, now = new Date()) {
  return Store.findOneAndUpdate(
    { _id: storeId, 'pin.until': { $gt: now } },
    { $set: { pin: { until: null, at: null, by: null, byName: '' } } },
    { returnDocument: 'after' },
  ).lean();
}

module.exports = {
  byPin, pinOf, pinStore, pinUntil, pinView, pinnedDealsFirst, storeListOrder, unpinStore,
};
