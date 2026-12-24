// Stopping the work in a place (the owner, 2026-12-24: «زر للمحافظة كاملة و
// زر للقرى و المدن التابعة للمحافظة»), for a day of closed roads: no new
// order whose customer, pick-up, drop-off or store is there. Orders already
// made, their offers and the accounts go on, and its stores still show.
// The refusals are in services/orderGate.js.
const PlaceStop = require('../models/PlaceStop');
const { MESSAGE_MAX, normalizeMessage } = require('./maintenance');
const { createLiveSetting } = require('./liveSetting');
const { getGovernorates, nearestPlace } = require('./locationCatalog');
const { PlaceError, placesOf, wantedGovernorate } = require('./placeChanges');
const { canonicalArea, canonicalGovernorate, governorateKey } = require('./registrationLocation');

const setting = createLiveSetting({
  read: () => PlaceStop.find().sort({ since: -1, _id: 1 }).lean(),
  fallback: [],
});

/** The stopped governorates and places, the newest stop first. */
const placeStops = setting.get;

/**
 * One name for a place in the stops: the governorate's own city is known by
 * two values («الخليل» and «Hebron»), kept here as the governorate's.
 */
function stopArea(governorate, area) {
  const place = canonicalArea(governorate, area);
  return canonicalGovernorate(place) === governorate ? governorate : place;
}

/** The places people of [governorate] may be on: its list, and the city itself when the list has none. */
async function stoppablePlaces(governorate) {
  const places = await placesOf(governorate);
  if (places.some((place) => canonicalGovernorate(place.name) === governorate)) return places;
  return [{ name: governorate, native: `${governorate} نفسها`, itself: true }, ...places];
}

async function placeName(governorate, area) {
  if (!area) return `محافظة ${governorate}`;
  const today = stopArea(governorate, area);
  const place = (await stoppablePlaces(governorate)).find((item) => stopArea(governorate, item.name) === today);
  return place?.native || area;
}

/** The stop that covers { governorate, area }, or null: its own first (its message is the nearer one). */
function stopFor(stops, record) {
  const governorate = governorateKey(record);
  if (!governorate) return null;
  const here = stops.filter((stop) => stop.governorate === governorate);
  if (here.length === 0) return null;
  const area = stopArea(governorate, record.area || '');
  // The stop's place by its name today too: it may have been fixed a moment ago.
  return (area && here.find((stop) => stop.area && stopArea(governorate, stop.area) === area)) || here.find((stop) => !stop.area) || null;
}

/** The places an order touches: those it names, and the nearest to its map points. */
async function touchedPlaces({ places = [], points = [] }) {
  const wanted = places.filter(Boolean);
  const located = points.filter(Boolean);
  if (located.length > 0) {
    const governorates = await getGovernorates();
    wanted.push(...located.map((point) => nearestPlace(governorates, point.lat, point.lng)));
  }
  return wanted.filter(Boolean);
}

/**
 * The words for people when one of [places] ({ governorate, area }) or
 * [points] ({ lat, lng }) is stopped now, else ''.
 */
async function stoppedPlaceMessage({ places = [], points = [] }) {
  const stops = await placeStops();
  if (stops.length === 0) return '';
  for (const place of await touchedPlaces({ places, points })) {
    const stop = stopFor(stops, place);
    if (stop) {
      const name = await placeName(stop.governorate, stop.area);
      return stop.message
        ? `الطلبات متوقفة الآن في ${name}: ${stop.message}`
        : `الطلبات متوقفة مؤقتاً في ${name}. نرجع قريباً إن شاء الله.`;
    }
  }
  return '';
}

/** The place the dashboard chose: { governorate, area, name }; the whole governorate without one. */
async function wantedPlace({ governorate: chosen, place }) {
  const governorate = wantedGovernorate(chosen);
  if (place === undefined || place === null || place === '') return { governorate, area: '', name: await placeName(governorate, '') };
  const known = typeof place === 'string'
    && (await stoppablePlaces(governorate)).find((item) => item.name === place);
  if (!known) throw new PlaceError('القرية أو المدينة غير موجودة بهالمحافظة. حدّث الصفحة.');
  return { governorate, area: stopArea(governorate, place), name: `«${known.native}»` };
}

/** Stops new orders in a governorate or one place of it. */
async function stopPlace({ governorate, place, message, byName = '' }) {
  if (message !== undefined && message !== null && typeof message !== 'string') throw new PlaceError('نص الرسالة غير صحيح');
  const text = normalizeMessage(message || '');
  if (text.length > MESSAGE_MAX) throw new PlaceError(`الرسالة ${MESSAGE_MAX} حرف كحد أقصى.`);
  const wanted = await wantedPlace({ governorate, place });
  await PlaceStop.create({ governorate: wanted.governorate, area: wanted.area, message: text, byName }).catch((error) => {
    if (error?.code === 11000) throw new PlaceError(`${wanted.name} موقوفة من قبل.`, 409);
    throw error;
  });
  await placeStops({ fresh: true });
  return wanted;
}

/** Opens it again; the places of an opened governorate that were stopped alone stay stopped. */
async function openPlace({ governorate, place }) {
  const wanted = await wantedPlace({ governorate, place });
  const removed = await PlaceStop.deleteOne({ governorate: wanted.governorate, area: wanted.area });
  if (!removed.deletedCount) throw new PlaceError(`${wanted.name} مفتوحة أصلاً.`, 409);
  const left = await placeStops({ fresh: true });
  return {
    ...wanted,
    stillStopped: wanted.area ? 0 : left.filter((stop) => stop.governorate === wanted.governorate).length,
    underGovernorate: Boolean(wanted.area) && left.some((stop) => stop.governorate === wanted.governorate && !stop.area),
  };
}

/** What is stopped now, for the dashboard's page and banner. */
async function stoppedList({ fresh = false } = {}) {
  const stops = await placeStops({ fresh });
  return Promise.all(stops.map(async (stop) => ({
    governorate: stop.governorate,
    area: stop.area,
    name: await placeName(stop.governorate, stop.area),
    message: stop.message,
    since: stop.since,
    byName: stop.byName,
  })));
}

module.exports = {
  openPlace,
  placeStops,
  resetPlaceStopsForTesting: setting.reset,
  stopFor,
  stopArea,
  stopPlace,
  stoppablePlaces,
  stoppedList,
  stoppedPlaceMessage,
  touchedPlaces,
};
