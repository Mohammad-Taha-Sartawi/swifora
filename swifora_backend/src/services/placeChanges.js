// «القرى والمدن» in the dashboard (the owner, 2026-12-24): add a village or
// city that is missing from a governorate's list, or fix the name of one.
// Nothing is deleted: people, stores and orders may stand on a place.
//
// What is stored on accounts, stores and orders is the place's key. For a
// place of the shipped list it is its English name, so fixing the Arabic
// name moves nothing. When the key itself changes (an added place known by
// its Arabic name only, or a fixed English name) every stored reference used
// from now on moves to the new key, and the old one stays an alias
// (services/placeRegistry.js) for phones that still have the old list.
const BroadcastMessage = require('../models/BroadcastMessage');
const DemoKit = require('../models/DemoKit');
const Order = require('../models/Order');
const PendingProvider = require('../models/PendingProvider');
const PendingStore = require('../models/PendingStore');
const PlaceChange = require('../models/PlaceChange');
const PlaceStop = require('../models/PlaceStop');
const Store = require('../models/Store');
const User = require('../models/User');
const { getGovernorates } = require('./locationCatalog');
const { moveDriverRooms } = require('./driverRooms');
const { foldPlaceName, governorateOfArea, setPlaceChanges, startReading } = require('./placeRegistry');
const { PRIMARY_GOVERNORATES, canonicalGovernorate, governorateAliases, townKey } = require('./registrationLocation');
const { storeLocationFromText } = require('./storeFields');

const NAME_MAX = 60;
// About 20 km: a point further than this from every place of its
// governorate was copied wrong, and would send its people to other drivers.
const MAX_FROM_NEIGHBOUR = 0.2;
// How long after a key changed its old value is still looked for.
const MOVE_AGAIN_MS = 10 * 60 * 1000;
// Everything that keeps a place for matching (invoices and logs keep the
// name of their day). Drivers and orders first: they look for each other.
const PLACE_HOLDERS = Object.freeze([User, Order, Store, PendingProvider, PendingStore, DemoKit, PlaceStop]);

// The ones that keep a list of places of one governorate (areas).
const PLACE_LIST_HOLDERS = Object.freeze([BroadcastMessage]);

class PlaceError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Reads the owner's changes into memory (server start, before the first request, and now and then). */
async function loadPlaceChanges() {
  const reading = startReading();
  setPlaceChanges(await PlaceChange.find().sort({ createdAt: 1, _id: 1 }).lean(), reading);
}

function wantedGovernorate(value) {
  const governorate = canonicalGovernorate(value);
  if (!PRIMARY_GOVERNORATES.includes(governorate)) throw new PlaceError('اختر المحافظة.');
  return governorate;
}

/** The places of [governorate] as everyone sees them now. */
async function placesOf(governorate) {
  const row = (await getGovernorates()).find((item) => canonicalGovernorate(item.name) === governorate);
  return row?.cities || [];
}

/** A place that stands for its governorate («Hebron» in الخليل): its key says which one it is. */
function isMainCity(key) {
  return Boolean(canonicalGovernorate(townKey('', key)));
}

const collapse = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

function arabicName(value) {
  const name = collapse(value);
  if (name.length < 2 || name.length > NAME_MAX || !/^[ء-ي][ء-ي\u064B-\u0652 ()-]*$/.test(name)) {
    throw new PlaceError(`اكتب اسم القرية أو المدينة بالعربي (من حرفين إلى ${NAME_MAX} حرف).`);
  }
  return name;
}

/** The optional English name; '' when none was written. */
function latinName(value) {
  const name = collapse(value);
  if (name && (name.length < 2 || name.length > NAME_MAX || !/^[A-Za-z][A-Za-z '’().-]*$/.test(name))) {
    throw new PlaceError('الاسم بالإنجليزي: حروف إنجليزية بس، أو اترك الخانة فاضية.');
  }
  return name;
}

/** Refuses a name another place of the governorate has, or had. */
function refuseTaken({ names, places, changes, except = null }) {
  const wanted = names.filter(Boolean).map(foldPlaceName);
  // The governorate's own city may carry its name («الخليل»), no other place.
  const own = except ? canonicalGovernorate(townKey('', except)) : '';
  if (names.some((name) => name && canonicalGovernorate(name) && canonicalGovernorate(name) !== own)) {
    throw new PlaceError('هاد اسم محافظة. اكتب اسم القرية أو المدينة.', 409);
  }
  for (const place of places) {
    if (place.name === except) continue;
    if ([place.name, place.native].map(foldPlaceName).some((name) => wanted.includes(name))) {
      throw new PlaceError(`«${place.native || place.name}» موجودة من قبل بهالمحافظة.`, 409);
    }
  }
  for (const change of changes) {
    if (change.key === except) continue;
    if (change.aliases.map(foldPlaceName).some((name) => wanted.includes(name))) {
      throw new PlaceError(`هاد اسم قديم لـ«${change.native}»، وفي جوالات لسا بتبعته. اختر اسماً ثاني.`, 409);
    }
  }
}

/**
 * The value stored for a new name. A name another governorate uses too gets
 * its governorate beside it: drivers hear new orders by this value, and two
 * villages must never share it.
 */
async function freeKey(governorate, name) {
  for (const row of await getGovernorates()) {
    if (canonicalGovernorate(row.name) !== governorate && row.cities.some((city) => city.name === name)) {
      return `${name} (${governorate})`;
    }
  }
  return name;
}

function pointFrom(text, places) {
  if (!collapse(text)) return null;
  const point = storeLocationFromText(text);
  if (!point) {
    throw new PlaceError('الموقع غير مفهوم أو برّا فلسطين. الصق رابط المكان الطويل من خرائط Google، أو الإحداثيات مثل: 31.90, 35.20، أو اترك الخانة فاضية.');
  }
  const located = places.filter((place) => Number.isFinite(place.latitude) && Number.isFinite(place.longitude));
  const near = located.some((place) => Math.hypot(place.latitude - point.lat, place.longitude - point.lng) <= MAX_FROM_NEIGHBOUR);
  if (located.length > 0 && !near) throw new PlaceError('هالموقع بعيد عن المحافظة اللي اخترتها. تأكّد من الرابط أو من المحافظة.');
  return point;
}

/** Two people, or two presses, at the same moment: the second is told. */
function refuseSecond(error, message) {
  if (error?.code === 11000) throw new PlaceError(message, 409);
  throw error;
}

/** Adds a place to a governorate's list. */
async function addPlace({ governorate: chosen, name, englishName, location, byName = '' }) {
  const governorate = wantedGovernorate(chosen);
  const native = arabicName(name);
  const english = latinName(englishName);
  await loadPlaceChanges();
  const [places, changes] = await Promise.all([placesOf(governorate), PlaceChange.find({ governorate }).lean()]);
  refuseTaken({ names: [native, english], places, changes });
  const point = pointFrom(location, places);
  const key = await freeKey(governorate, english || native);
  await PlaceChange.create({
    governorate,
    key,
    native,
    nativeFold: foldPlaceName(native),
    latitude: point?.lat ?? null,
    longitude: point?.lng ?? null,
    byName,
  }).catch((error) => refuseSecond(error, `«${native}» موجودة من قبل بهالمحافظة.`));
  await loadPlaceChanges();
  return { governorate, key, native };
}

/** The key after a fix: the English name when one is written, else the Arabic name for a place known by it. */
async function keyAfterFix({ governorate, place, native, english }) {
  if (english && english !== place.name) {
    if (isMainCity(place.name)) throw new PlaceError('الاسم الإنجليزي لمدينة المحافظة ثابت، التطبيق بيعرف المحافظة منه. بتقدر تصلّح الاسم العربي.');
    return freeKey(governorate, english);
  }
  if (english || !/[ء-ي]/.test(place.name) || native === place.native) return place.name;
  return freeKey(governorate, native);
}

/**
 * Fixes the name of the place [key]. [seenName]: the Arabic name on the
 * screen, so a fix never covers another one made meanwhile.
 */
async function fixPlace({ governorate: chosen, key, seenName, name, englishName, io = null, byName = '' }) {
  const governorate = wantedGovernorate(chosen);
  const native = arabicName(name);
  const english = latinName(englishName);
  await loadPlaceChanges();
  const [places, changes] = await Promise.all([placesOf(governorate), PlaceChange.find({ governorate }).lean()]);
  const place = places.find((item) => item.name === key);
  if (!place || place.native !== seenName) throw new PlaceError('تغيّر الاسم قبلك. حدّث الصفحة وشوف الاسم الجديد.', 409);
  refuseTaken({ names: [native === place.native ? '' : native, english === place.name ? '' : english], places, changes, except: place.name });
  const newKey = await keyAfterFix({ governorate, place, native, english });
  if (newKey === place.name && native === place.native) throw new PlaceError('ما غيّرت إشي بالاسم.');

  const before = changes.find((change) => change.key === place.name) || null;
  // The governorate's own name is what «من نابلس نفسها» stores, not an old
  // name of its city.
  const aliases = [...new Set([...(before?.aliases || []), place.name, place.native])]
    .filter((alias) => alias !== newKey && alias !== native && canonicalGovernorate(alias) !== governorate);
  const moving = (before?.moving || []).filter((move) => move.from !== newKey).map(({ from, since }) => ({ from, since }));
  if (newKey !== place.name) moving.push({ from: place.name, since: new Date() });
  const set = { key: newKey, native, nativeFold: foldPlaceName(native), aliases, moving, byName };
  const changedMeanwhile = 'تغيّر الاسم قبلك. حدّث الصفحة وشوف الاسم الجديد.';
  if (before) {
    const saved = await PlaceChange.updateOne({ _id: before._id, key: place.name, native: place.native }, { $set: set })
      .catch((error) => refuseSecond(error, changedMeanwhile));
    if (!saved.matchedCount) throw new PlaceError(changedMeanwhile, 409);
  } else {
    await PlaceChange.create({
      ...set,
      governorate,
      seedKey: place.name,
      latitude: place.latitude ?? null,
      longitude: place.longitude ?? null,
    }).catch((error) => refuseSecond(error, changedMeanwhile));
  }
  // From here on the old name is understood as the new one; then what is
  // stored moves.
  await loadPlaceChanges();
  const moved = newKey === place.name ? 0 : await moveReferences({ governorate, from: place.name, to: newKey, io });
  return { governorate, key: newKey, native, moved };
}

/** Everything stored on the place [from] moves to [to]; how many accounts, stores and orders did. */
async function moveReferences({ governorate, from, to, io = null }) {
  const spellings = governorateAliases(governorate);
  // Records from before the governorate was kept beside the place.
  if (governorateOfArea(from) === governorate) spellings.push('', null);
  const filter = { area: from, governorate: { $in: spellings } };
  const drivers = await User.find({ ...filter, role: 'provider' }).select('_id').lean();
  let moved = 0;
  for (const Model of PLACE_HOLDERS) {
    const result = await Model.updateMany(filter, { $set: { area: to } }, { timestamps: false });
    moved += result.modifiedCount || 0;
  }
  // Messages already sent: only their names in the history, so not counted.
  for (const Model of PLACE_LIST_HOLDERS) {
    await Model.updateMany(
      { areas: from, governorate: { $in: spellings } },
      { $set: { 'areas.$[place]': to } },
      { arrayFilters: [{ place: from }], timestamps: false },
    );
  }
  if (io && drivers.length > 0) {
    const now = await User.find({ _id: { $in: drivers.map((driver) => driver._id) }, demoKitId: null })
      .select('role area governorate governorateLevel')
      .lean();
    for (const driver of now) await moveDriverRooms(io, driver);
  }
  return moved;
}

/**
 * Now and then: the changes are read again, and a key changed in the last
 * minutes is looked for once more (an order being saved at that moment, or a
 * server that stopped in the middle).
 */
async function refreshPlaces({ io = null, now = new Date() } = {}) {
  await loadPlaceChanges();
  const changes = await PlaceChange.find({ 'moving.0': { $exists: true } }).select('governorate key moving').lean();
  for (const change of changes) {
    for (const move of change.moving) {
      await moveReferences({ governorate: change.governorate, from: move.from, to: change.key, io });
    }
    await PlaceChange.updateOne(
      { _id: change._id },
      { $pull: { moving: { since: { $lte: new Date(now.getTime() - MOVE_AGAIN_MS) } } } },
      { timestamps: false },
    );
  }
}

/** How many places each governorate has, in the list's order. */
async function governorateCounts() {
  return (await getGovernorates()).map((row) => ({
    governorate: canonicalGovernorate(row.name),
    places: row.cities.length,
  }));
}

module.exports = {
  PlaceError,
  addPlace,
  fixPlace,
  governorateCounts,
  isMainCity,
  loadPlaceChanges,
  placesOf,
  refreshPlaces,
  wantedGovernorate,
};
