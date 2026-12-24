// One part of the app stopped alone (the owner, 2026-12-24), while the rest
// goes on; the whole app is services/maintenance.js:
//   stores  «المتاجر»: customers do not browse stores nor order from them;
//   orders  «الطلبات الجديدة»: no new order of any kind (a delivery, a ride,
//           an order from a store, a store's own driver order).
// Orders already made always go on to their end. Each part has its own
// message and may start and end by itself (services/pauseWindow.js).
// The refusals are in services/orderGate.js.
const AppFeature = require('../models/AppFeature');
const { MESSAGE_MAX, normalizeMessage } = require('./maintenance');
const { createLiveSetting } = require('./liveSetting');
const { dateOf, isOnNow, windowInput } = require('./pauseWindow');

const PARTS = Object.freeze({
  stores: Object.freeze({
    key: 'pauseStores',
    name: 'المتاجر',
    defaultMessage: 'المتاجر متوقفة مؤقتاً. نرجع قريباً إن شاء الله.',
  }),
  orders: Object.freeze({
    key: 'pauseOrders',
    name: 'الطلبات الجديدة',
    defaultMessage: 'الطلبات الجديدة متوقفة مؤقتاً. نرجع قريباً إن شاء الله. طلبك الجاري بيكمل عادي.',
  }),
});

/**
 * The saved switches of [parts] ({ name: { key, defaultMessage } }), read by
 * the whole server: { states, stopped, set, reset }. Also the features of
 * services/featureSwitches.js.
 */
function createPauses(parts) {
  function stateOf(part, doc) {
    const customMessage = normalizeMessage(doc?.message || '').slice(0, MESSAGE_MAX);
    return Object.freeze({
      enabled: doc?.enabled === true,
      message: customMessage || parts[part].defaultMessage,
      customMessage,
      startsAt: dateOf(doc?.startsAt),
      endsAt: dateOf(doc?.endsAt),
      updatedAt: doc?.updatedAt || null,
    });
  }

  const statesOf = (docs) => Object.freeze(Object.fromEntries(Object.entries(parts).map(([part, { key }]) => (
    [part, stateOf(part, docs.find((doc) => doc.key === key))]
  ))));

  const setting = createLiveSetting({
    read: async () => statesOf(await AppFeature.find({ key: { $in: Object.values(parts).map(({ key }) => key) } }).lean()),
    fallback: statesOf([]),
  });

  return Object.freeze({
    /** The saved switch, message and times of each part. */
    states: setting.get,

    /** The part's state when it is stopped at this moment, else null. */
    async stopped(part) {
      const state = (await setting.get())[part];
      return isOnNow(state) ? state : null;
    },

    /** Saves one part ([pauseInput]'s answer); the new state is used at once. */
    async set(part, { paused, text, startsAt, endsAt }) {
      await AppFeature.updateOne(
        { key: parts[part].key },
        { $set: { enabled: paused, message: text, startsAt, endsAt, updatedAt: new Date() } },
        { upsert: true, setDefaultsOnInsert: true, runValidators: true },
      );
      return (await setting.get({ fresh: true }))[part];
    },

    reset: setting.reset,
  });
}

const pauses = createPauses(PARTS);

/** The dashboard's input, checked: { paused, text, startsAt, endsAt } or { error }. */
function pauseInput(body) {
  if (typeof body?.paused !== 'boolean') return { error: 'قيمة غير صحيحة' };
  if (body.text !== undefined && body.text !== null && typeof body.text !== 'string') {
    return { error: 'نص الرسالة غير صحيح' };
  }
  const text = normalizeMessage(body.text || '');
  if (text.length > MESSAGE_MAX) return { error: `الرسالة ${MESSAGE_MAX} حرف كحد أقصى.` };
  if (!body.paused) return { paused: false, text, startsAt: null, endsAt: null };
  const times = windowInput(body);
  return times.error ? times : { paused: true, text, ...times };
}

module.exports = {
  PARTS,
  createPauses,
  pauseInput,
  pauseStates: pauses.states,
  resetPausesForTesting: pauses.reset,
  setPause: pauses.set,
  stoppedPart: pauses.stopped,
};
