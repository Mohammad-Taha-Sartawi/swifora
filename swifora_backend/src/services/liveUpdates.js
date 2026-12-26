// Live updates for the dashboard and the mobile apps.
//
// Every write to the database (from any route, script or admin action) is
// picked up from a MongoDB change stream, so nothing has to remember to
// announce its changes:
//  * admins get `admin_update` { topics } and refresh the affected pages;
//  * the apps get small "something changed, reload it" events (ads,
//    available drivers, their own account, their earnings).
// Events are coalesced (debounced) so a burst of writes sends one message.
// Without a replica set (some test setups) the stream cannot start and the
// dashboard keeps its periodic refresh.

// Dashboard pages (data-page names) to refresh when a collection changes.
const COLLECTION_TOPICS = Object.freeze({
  orders: ['dashboard', 'orders', 'commissions', 'money-due', 'drivers', 'users', 'deletion-requests'],
  offers: ['dashboard', 'orders'],
  rejectedorders: ['orders'],
  // What the team did on an order: the open order window reads it again.
  orderevents: ['orders', 'store-orders'],
  users: ['dashboard', 'drivers', 'users', 'areas', 'driver-licences', 'stopped-accounts', 'outside-drivers', 'driver-papers', 'driver-paper-reviews'],
  // A phone or a number blocked, or let go.
  accountbans: ['stopped-accounts'],
  // Names and phones changed, and new names of drivers waiting.
  accountchanges: ['dashboard', 'driver-changes'],
  drivernamerequests: ['dashboard', 'driver-changes', 'drivers'],
  rejectedsignups: ['refused-signups'],
  pendingproviders: ['dashboard', 'pending-providers'],
  pendingstores: ['dashboard', 'store-requests', 'store-sections'],
  // A store opening or closing changes the home page's stores row.
  // Its logo and cover wait for the team's review too.
  stores: ['dashboard', 'stores', 'store-sections', 'store-billing', 'money-due', 'store-images', 'stopped-accounts'],
  // An item picture sent, approved or refused.
  storeitems: ['store-images', 'store-deals'],
  // A store's own sections of its list (customers' store page, live).
  storecategories: [],
  storeorders: ['stores', 'store-orders', 'store-billing'],
  // A store's account with the platform (charges, payments, invoices).
  storebillingentries: ['store-billing', 'money-due', 'reps'],
  storeinvoices: ['store-billing'],
  storesections: ['store-sections'],
  // «اطلب تغيير بيانات المتجر»: the team's list and the store's file.
  storechangerequests: ['dashboard', 'store-changes', 'stores'],
  appfeatures: ['stores'],
  reports: ['dashboard', 'driver-reports', 'user-reports', 'store-reports'],
  commissionpayments: ['dashboard', 'commissions', 'money-due', 'drivers', 'deletion-requests', 'reps'],
  commissionsettings: ['commissions'],
  ownersettings: [],
  // Money given back to a customer: the open order window reads it again.
  customerrefunds: ['orders', 'store-orders'],
  // «المندوبين»: who joined, what was paid, and an account that left.
  fieldreps: ['reps'],
  replinks: ['reps', 'drivers', 'stores'],
  reppayments: ['reps'],
  repinvoices: ['reps'],
  governoratechanges: ['reps', 'drivers', 'stores'],
  // «ابدأ العدّ من صفر» on the commissions page.
  paidcounters: ['commissions'],
  ratings: ['drivers'],
  customerratings: ['users'],
  chatmessages: ['support-chat'],
  contactrequests: ['support-chat'],
  // Who is answering a conversation (services/supportLock.js).
  supportlocks: ['support-chat'],
  broadcastmessages: ['broadcast-drivers', 'broadcast-users', 'broadcast-stores'],
  // A message waiting for its time: changed, sent, or missed.
  scheduledbroadcasts: ['dashboard', 'broadcast-drivers', 'broadcast-users', 'broadcast-stores'],
  appupdatenotices: ['app-update'],
  ads: ['ads'],
  // The insurance section (js/insurance.js).
  insurancecases: ['dashboard', 'insurance-cases', 'insurance-wallets'],
  insuranceentries: ['insurance-wallets'],
  accountdeletionrequests: ['dashboard', 'deletion-requests'],
  deletedaccounts: ['deleted-accounts'],
  feedbacks: ['dashboard', 'feedback'],
  adstats: ['ads'],
});

// User fields that change who can take orders (the customers' "drivers
// available now" figure).
const AVAILABILITY_FIELDS = Object.freeze([
  'isAvailable', 'blockedUntil', 'status', 'deleted', 'licenseExpiresOn', 'papersDue',
  'area', 'governorate', 'governorateLevel',
  // Drivers working in other governorates (the customers' card).
  'crossGovernorateOptIn', 'currentGovernorate',
]);

// User fields shown in the app's own account (changed by an admin, say).
const ACCOUNT_FIELDS = Object.freeze([
  'fullName', 'phoneNumbers', 'phone', 'email', 'area', 'governorate',
  'governorateLevel', 'licenseNotAvailable', 'vehicleType',
  'isAvailable', 'status', 'publicId', 'accountVerified',
  'crossGovernorateOptIn', 'outsideBan',
  // The email was confirmed: the app drops its "confirm your email" notice.
  'verified',
]);

// What a driver's phone writes by itself while they drive (routes/users.js
// location, services/driverPresence.js): nothing on the dashboard's pages
// changes with it, so it does not make every open dashboard reload.
const PHONE_REPORT_FIELDS = Object.freeze([
  'lastLatitude', 'lastLongitude', 'lastLocationUpdate', 'lastLocationMocked',
  'currentGovernorate', 'currentGovernorateAt', 'lastSeenAt', 'seenReminderAt',
  'updatedAt', '__v',
  // Nor with a dead notifications address (services/pushResults.js).
  'pushDroppedAt',
  // Nor with a refused made-up place: read when its page or a file opens.
  'fakePlace',
]);

// Store fields customers see in the stores lists and on a store's page
// (the owner, 2026-12-17: a store that opens must show open at once, or
// customers go to another).
const STORE_PUBLIC_FIELDS = Object.freeze([
  'open', 'name', 'sectionId', 'logo', 'cover', 'logoUrl', 'description',
  'phone', 'governorate', 'area', 'location', 'hours', 'catalogCount',
  'ratingSum', 'ratingCount', 'pin',
]);

const ADMIN_DELAY_MS = 1000;
const APP_DELAY_MS = Object.freeze({
  ads_changed: 2000,
  drivers_changed: 5000,
  account_changed: 1000,
  earnings_changed: 1000,
  stores_changed: 1000,
  store_menu_changed: 1500,
  features_changed: 1000,
});

function changedFields(change) {
  const fields = change.updateDescription?.updatedFields || {};
  const removed = change.updateDescription?.removedFields || [];
  return [...Object.keys(fields), ...removed]
    // "phoneNumbers.0" -> "phoneNumbers"
    .map((field) => field.split('.')[0]);
}

function touches(change, list) {
  if (change.operationType !== 'update') return true;
  return changedFields(change).some((field) => list.includes(field));
}

/**
 * What one change-stream event should cause: dashboard topics and app
 * events. Pure, so it can be tested without a database.
 */
function planLiveEffects(change) {
  const collection = change?.ns?.coll;
  const adminTopics = [...(COLLECTION_TOPICS[collection] || [])];
  const appEvents = [];
  const id = change?.documentKey?._id?.toString?.() || '';

  // The owner's settings too: one of them is how the ads show
  // (services/adDisplay.js), and an update does not say which it was.
  if (collection === 'ads' || collection === 'ownersettings') {
    for (const role of ['customer', 'provider', 'store']) {
      appEvents.push({ room: `role:${role}`, event: 'ads_changed' });
    }
  }

  if (collection === 'users') {
    if (change.operationType === 'update'
      && changedFields(change).every((field) => PHONE_REPORT_FIELDS.includes(field))) {
      adminTopics.length = 0;
    }
    if (touches(change, AVAILABILITY_FIELDS)) {
      appEvents.push({ room: 'role:customer', event: 'drivers_changed' });
    }
    if (id && change.operationType === 'update'
      && touches(change, ACCOUNT_FIELDS)) {
      appEvents.push({ room: `user:${id}`, event: 'account_changed' });
    }
  }

  // A store opened or closed (by itself, by its hours, by the team), or
  // what customers see of it changed: their lists and its page reload.
  if (collection === 'stores' && touches(change, STORE_PUBLIC_FIELDS)) {
    appEvents.push({ room: 'role:customer', event: 'stores_changed' });
  }
  // A store's list changed (an item, its price, it ran out): the page of
  // that store, if open, reads it again.
  if (collection === 'storeitems' || collection === 'storecategories') {
    appEvents.push({ room: 'role:customer', event: 'store_menu_changed' });
  }

  // The owner turned a feature off or on (services/featureSwitches.js): the
  // apps ask which are off now.
  if (collection === 'appfeatures') {
    for (const role of ['customer', 'provider', 'store']) {
      appEvents.push({ room: `role:${role}`, event: 'features_changed' });
    }
  }

  if (collection === 'commissionsettings') {
    // E.g. the "commission due" card was shown/hidden for drivers.
    appEvents.push({ room: 'role:provider', event: 'earnings_changed' });
  }

  // Commission collection changed (notice, freeze, new cycle): the
  // driver's home reloads its figures and banners.
  if (collection === 'users' && id && change.operationType === 'update'
    && touches(change, ['commissionBilling'])) {
    appEvents.push({ room: `user:${id}`, event: 'earnings_changed' });
  }

  if (collection === 'commissionpayments') {
    const driverId = change.fullDocument?.driverId?.toString?.();
    if (driverId) {
      appEvents.push({ room: `user:${driverId}`, event: 'earnings_changed' });
    }
  }

  return { adminTopics, appEvents };
}

/** Coalesces bursts: one call per key per [delay]. */
function createDebouncer(setTimer = setTimeout, clearTimer = clearTimeout) {
  const pending = new Map();
  return {
    schedule(key, delay, merge, fire) {
      const entry = pending.get(key) || { value: undefined, timer: null };
      entry.value = merge(entry.value);
      if (!entry.timer) {
        entry.timer = setTimer(() => {
          pending.delete(key);
          fire(entry.value);
        }, delay);
      }
      pending.set(key, entry);
    },
    cancelAll() {
      for (const entry of pending.values()) clearTimer(entry.timer);
      pending.clear();
    },
  };
}

/** Sends the planned effects through socket.io, coalesced. */
function createLiveNotifier(io, { setTimer, clearTimer } = {}) {
  const debouncer = createDebouncer(setTimer, clearTimer);

  return {
    apply({ adminTopics, appEvents }) {
      if (adminTopics.length > 0) {
        debouncer.schedule(
          'admin',
          ADMIN_DELAY_MS,
          (topics) => new Set([...(topics || []), ...adminTopics]),
          (topics) => io.to('admins').emit('admin_update', {
            topics: [...topics].sort(),
            at: new Date().toISOString(),
          }),
        );
      }
      for (const { room, event } of appEvents) {
        debouncer.schedule(
          `${room}|${event}`,
          APP_DELAY_MS[event] || 1000,
          () => true,
          () => io.to(room).emit(event, { at: new Date().toISOString() }),
        );
      }
    },
    stop() {
      debouncer.cancelAll();
    },
  };
}

/**
 * Watches the database and forwards changes. Restarts the stream after an
 * error (with growing pauses); gives up quietly when the server does not
 * support change streams.
 */
function startLiveUpdates({ io, db, log = console }) {
  const notifier = createLiveNotifier(io);
  const pipeline = [{
    $match: {
      'ns.coll': { $in: Object.keys(COLLECTION_TOPICS) },
      operationType: { $in: ['insert', 'update', 'replace', 'delete'] },
    },
  }];
  let stream = null;
  let stopped = false;
  let retryMs = 2000;
  let retryTimer = null;

  const open = () => {
    if (stopped) return;
    try {
      stream = db.watch(pipeline);
    } catch (error) {
      log.error('Live updates unavailable:', error.message);
      return;
    }
    stream.on('change', (change) => {
      retryMs = 2000;
      try {
        notifier.apply(planLiveEffects(change));
      } catch (error) {
        log.error('Live update failed:', error.message);
      }
    });
    stream.on('error', (error) => {
      const unsupported = error?.code === 40573
        || /replica set|change stream/i.test(error?.message || '');
      stream?.close().catch(() => {});
      stream = null;
      if (unsupported) {
        log.warn('Live updates off: the database does not support change streams.');
        return;
      }
      log.error('Live updates interrupted, retrying:', error.message);
      retryTimer = setTimeout(open, retryMs);
      retryMs = Math.min(retryMs * 2, 60000);
    });
  };

  open();

  return {
    async stop() {
      stopped = true;
      clearTimeout(retryTimer);
      notifier.stop();
      if (stream) await stream.close().catch(() => {});
    },
  };
}

module.exports = {
  ACCOUNT_FIELDS,
  AVAILABILITY_FIELDS,
  COLLECTION_TOPICS,
  PHONE_REPORT_FIELDS,
  STORE_PUBLIC_FIELDS,
  createDebouncer,
  createLiveNotifier,
  planLiveEffects,
  startLiveUpdates,
};
