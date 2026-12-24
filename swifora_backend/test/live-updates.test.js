const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const CustomerRefund = require('../src/models/CustomerRefund');
const {
  COLLECTION_TOPICS,
  createLiveNotifier,
  planLiveEffects,
} = require('../src/services/liveUpdates');

const change = (coll, operationType = 'insert', extra = {}) => ({
  ns: { coll },
  operationType,
  documentKey: { _id: { toString: () => 'doc-1' } },
  ...extra,
});

test('each collection refreshes the right dashboard pages', () => {
  assert.deepEqual(planLiveEffects(change('orders')).adminTopics, COLLECTION_TOPICS.orders);
  assert.ok(planLiveEffects(change('pendingproviders')).adminTopics.includes('pending-providers'));
  assert.ok(planLiveEffects(change('reports')).adminTopics.includes('driver-reports'));
  assert.ok(planLiveEffects(change('adstats')).adminTopics.includes('ads'));
  assert.deepEqual(planLiveEffects(change('pushtokens')).adminTopics, []);
});

test('money given back to a customer: the open order window reads it again', () => {
  const { adminTopics } = planLiveEffects(change(CustomerRefund.collection.collectionName));
  assert.ok(adminTopics.includes('orders') && adminTopics.includes('store-orders'), String(adminTopics));
});

// The stores have ads too since 2026-12-24, and the owner's settings say how
// they all show.
test('ad changes, and how ads show, reach customers, drivers and stores', () => {
  for (const collection of ['ads', 'ownersettings']) {
    const { appEvents } = planLiveEffects(change(collection, 'update'));
    assert.deepEqual(appEvents, [
      { room: 'role:customer', event: 'ads_changed' },
      { room: 'role:provider', event: 'ads_changed' },
      { room: 'role:store', event: 'ads_changed' },
    ]);
  }
});

test('user changes: availability for customers, account for the user', () => {
  const availability = planLiveEffects(change('users', 'update', {
    updateDescription: { updatedFields: { isAvailable: false }, removedFields: [] },
  }));
  assert.deepEqual(availability.appEvents, [
    { room: 'role:customer', event: 'drivers_changed' },
    { room: 'user:doc-1', event: 'account_changed' },
  ]);

  const profile = planLiveEffects(change('users', 'update', {
    updateDescription: { updatedFields: { 'phoneNumbers.0': '059' }, removedFields: [] },
  }));
  assert.deepEqual(profile.appEvents, [{ room: 'user:doc-1', event: 'account_changed' }]);

  // Routine writes (session version, location, cooldowns) wake nobody.
  const routine = planLiveEffects(change('users', 'update', {
    updateDescription: {
      updatedFields: { sessionVersion: 3, lastLocation: {}, offerCooldownUntil: null },
      removedFields: [],
    },
  }));
  assert.deepEqual(routine.appEvents, []);
  assert.ok(routine.adminTopics.includes('drivers'), 'the dashboard still refreshes');
});

test('a driver stopped for papers, or let go, changes who is available', () => {
  for (const updateDescription of [
    { updatedFields: { 'papersDue.frozenAt': new Date() }, removedFields: [] }, { updatedFields: {}, removedFields: ['papersDue'] },
  ]) {
    const { appEvents } = planLiveEffects(change('users', 'update', { updateDescription }));
    assert.deepEqual(appEvents, [{ room: 'role:customer', event: 'drivers_changed' }]);
  }
});

test('a phone reporting its place or that it is in use reloads no dashboard', () => {
  const update = (fields, removed = []) => planLiveEffects(change('users', 'update', {
    updateDescription: { updatedFields: fields, removedFields: removed },
  })).adminTopics;
  const at = new Date();
  assert.deepEqual(update({
    lastLatitude: 32.2, lastLongitude: 35.2, lastLocationUpdate: at, lastLocationMocked: false,
    currentGovernorate: 'نابلس', currentGovernorateAt: at, __v: 2,
  }), []);
  assert.deepEqual(update({ lastSeenAt: at, seenReminderAt: null }), []);
  // With anything else in it, the pages follow.
  assert.ok(update({ lastSeenAt: at, isAvailable: false }).includes('drivers'));
  assert.ok(update({ lastLatitude: 32.2, area: 'حوارة' }).includes('areas'));
});

test('a commission payment refreshes that driver\'s earnings', () => {
  const { appEvents } = planLiveEffects(change('commissionpayments', 'insert', {
    fullDocument: { driverId: { toString: () => 'driver-9' } },
  }));
  assert.deepEqual(appEvents, [{ room: 'user:driver-9', event: 'earnings_changed' }]);
});

test('bursts are merged into one message per room and event', () => {
  const sent = [];
  const timers = [];
  const io = { to: (room) => ({ emit: (event, payload) => sent.push({ room, event, payload }) }) };
  const notifier = createLiveNotifier(io, {
    setTimer: (fn) => { timers.push(fn); return timers.length; },
    clearTimer: () => {},
  });

  notifier.apply(planLiveEffects(change('orders')));
  notifier.apply(planLiveEffects(change('offers')));
  notifier.apply(planLiveEffects(change('ads')));
  notifier.apply(planLiveEffects(change('ads')));
  assert.equal(sent.length, 0, 'nothing before the delay');
  timers.forEach((fire) => fire());

  const admin = sent.filter((item) => item.event === 'admin_update');
  assert.equal(admin.length, 1);
  assert.equal(admin[0].room, 'admins');
  assert.deepEqual(
    admin[0].payload.topics,
    [...new Set([...COLLECTION_TOPICS.orders, ...COLLECTION_TOPICS.offers, ...COLLECTION_TOPICS.ads])].sort(),
  );
  assert.equal(sent.filter((item) => item.event === 'ads_changed').length, 3);
});

test('the server starts live updates and puts sockets in their rooms', () => {
  const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');
  assert.match(index, /startLiveUpdates\(\{ io, db: mongoose\.connection\.db \}\)/);
  assert.match(index, /socket\.join\('admins'\)/);
  assert.match(index, /socket\.join\(`role:\$\{socket\.userRole\}`\)/);
});

// The owner, 2026-12-17: a store that opens shows open to customers at
// once (their lists and its page), and its list changes reach its page.
test('a store opening or closing reaches customers at once', () => {
  const opened = planLiveEffects(change('stores', 'update', {
    updateDescription: { updatedFields: { open: true }, removedFields: [] },
  }));
  assert.deepEqual(opened.appEvents, [{ room: 'role:customer', event: 'stores_changed' }]);
  const photo = planLiveEffects(change('stores', 'update', {
    updateDescription: { updatedFields: { 'logo.url': 'x' }, removedFields: [] },
  }));
  assert.ok(photo.appEvents.some((e) => e.event === 'stores_changed'));
  // Only the hours switch's own record: nothing customers see.
  const quiet = planLiveEffects(change('stores', 'update', {
    updateDescription: { updatedFields: { 'autoOpen.lastAuto': true }, removedFields: [] },
  }));
  assert.deepEqual(quiet.appEvents, []);
  // A new store (approved) or one removed.
  assert.ok(planLiveEffects(change('stores', 'insert')).appEvents.some((e) => e.event === 'stores_changed'));
  assert.ok(planLiveEffects(change('stores', 'delete')).appEvents.some((e) => e.event === 'stores_changed'));
});

test('a store\'s list changing reaches the customers\' store page', () => {
  for (const coll of ['storeitems', 'storecategories']) {
    assert.deepEqual(
      planLiveEffects(change(coll, 'update', {
        updateDescription: { updatedFields: { available: false }, removedFields: [] },
      })).appEvents,
      [{ room: 'role:customer', event: 'store_menu_changed' }],
    );
  }
  assert.deepEqual(COLLECTION_TOPICS.storecategories, []);
});
