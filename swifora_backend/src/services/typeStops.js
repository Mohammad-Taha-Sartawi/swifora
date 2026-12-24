// One kind of order stopped alone (the owner, 2026-12-24): rides, or goods,
// or what a driver buys and brings, or orders from the stores, everywhere or
// in some governorates, with the owner's words for the customer and an
// optional start and end (services/pauseWindow.js). Orders already made go
// on to their end. The refusal is in services/orderGate.js.
const AppFeature = require('../models/AppFeature');
const { pauseInput } = require('./appPauses');
const { MESSAGE_MAX, normalizeMessage } = require('./maintenance');
const { createLiveSetting } = require('./liveSetting');
const { dateOf, isOnNow } = require('./pauseWindow');
const { touchedPlaces } = require('./placeStops');
const { PRIMARY_GOVERNORATES, governorateKey } = require('./registrationLocation');

const type = (key, name) => Object.freeze({ key, name, defaultMessage: `${name} متوقفة مؤقتاً. نرجع قريباً إن شاء الله.` });
// The names of Order.type; «stores» is every order from a store.
const TYPES = Object.freeze({
  people: type('stopTypePeople', 'طلبات توصيل الأشخاص'),
  goods: type('stopTypeGoods', 'طلبات نقل البضاعة'),
  product: type('stopTypeProduct', 'طلبات «منتج»'),
  stores: type('stopTypeStores', 'الطلبات من المتاجر'),
});

function stateOf(name, doc) {
  const customMessage = normalizeMessage(doc?.message || '').slice(0, MESSAGE_MAX);
  return Object.freeze({
    enabled: doc?.enabled === true,
    message: customMessage || TYPES[name].defaultMessage,
    customMessage,
    governorates: doc?.governorates || [],
    startsAt: dateOf(doc?.startsAt),
    endsAt: dateOf(doc?.endsAt),
    updatedAt: doc?.updatedAt || null,
  });
}

function statesOf(docs) {
  return Object.freeze(Object.fromEntries(Object.entries(TYPES).map(([name, { key }]) => (
    [name, stateOf(name, docs.find((doc) => doc.key === key))]
  ))));
}

const setting = createLiveSetting({
  read: async () => statesOf(await AppFeature.find({ key: { $in: Object.values(TYPES).map(({ key }) => key) } }).lean()),
  fallback: statesOf([]),
});

/** The saved stop of each kind of order. */
const typeStates = setting.get;

/**
 * The words for the customer when an order of [type] ('stores': from a
 * store) is stopped now where it goes, else ''. [places], [points]: as
 * placeStops.js stoppedPlaceMessage takes them.
 */
async function stoppedTypeMessage(name, { places, points }) {
  const state = (await typeStates())[name];
  if (!state || !isOnNow(state)) return '';
  if (state.governorates.length === 0) return state.message;
  const touched = (await touchedPlaces({ places, points })).map((place) => governorateKey(place));
  const here = state.governorates.find((governorate) => touched.includes(governorate));
  return here ? `في محافظة ${here}: ${state.message}` : '';
}

/** The dashboard's input, checked: as appPauses.js pauseInput, with { governorates } ([]: everywhere). */
function typeStopInput(body) {
  const input = pauseInput(body);
  if (input.error) return input;
  const chosen = body.governorates ?? [];
  if (!Array.isArray(chosen) || !chosen.every((name) => PRIMARY_GOVERNORATES.includes(name))) {
    return { error: 'اختر المحافظات من القائمة.' };
  }
  return { ...input, governorates: PRIMARY_GOVERNORATES.filter((name) => chosen.includes(name)) };
}

/** Saves the stop of one kind; used at once. */
async function setTypeStop(name, { paused, text, governorates, startsAt, endsAt }) {
  await AppFeature.updateOne(
    { key: TYPES[name].key },
    { $set: { enabled: paused, message: text, governorates, startsAt, endsAt, updatedAt: new Date() } },
    { upsert: true, setDefaultsOnInsert: true, runValidators: true },
  );
  return (await typeStates({ fresh: true }))[name];
}

/** «طلبات توصيل الأشخاص (نابلس، جنين)»: the kind, and where it is stopped. */
function stopName(name, { governorates }) {
  return `${TYPES[name].name}${governorates.length ? ` (${governorates.join('، ')})` : ''}`;
}

module.exports = {
  TYPES,
  resetTypeStopsForTesting: setting.reset,
  setTypeStop,
  stopName,
  stoppedTypeMessage,
  typeStates,
  typeStopInput,
};
