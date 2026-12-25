// The owner's changes to the places list (services/placeChanges.js), kept in
// memory: the places added and the names fixed, by governorate. The checks
// of a place (services/registrationLocation.js) ask here without waiting
// for the database. Empty = the list exactly as it ships with the server.
//
// A place's «key» is the value stored on accounts, stores and orders (the
// English name for a place of the shipped list). A fixed name keeps its old
// ones as aliases: a phone that still sends an old name means the new one.
const { CITY_TO_GOVERNORATE } = require('./palestineCities');

let version = 0;
let readings = 0;
let newestReading = 0;
// governorate -> { changes: [...], keys: Set, aliases: Map(old name -> key) }
let byGovernorate = new Map();

/** The spellings people write either way, folded (as the dashboard's search box does). */
function foldPlaceName(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\s\-'`’ʼ_.,()/&]+/g, '');
}

/** The number of a reading of the changes that starts now (see setPlaceChanges). */
function startReading() {
  readings += 1;
  return readings;
}

/**
 * Replaces what is known with [changes] (every models/PlaceChange document).
 * [reading]: two readings may end out of order, the older one is dropped.
 */
function setPlaceChanges(changes = [], reading = startReading()) {
  if (reading < newestReading) return;
  newestReading = reading;
  const next = new Map();
  for (const change of changes) {
    if (!next.has(change.governorate)) {
      next.set(change.governorate, { changes: [], keys: new Set(), aliases: new Map() });
    }
    const group = next.get(change.governorate);
    group.changes.push(change);
    group.keys.add(change.key);
    for (const alias of change.aliases || []) group.aliases.set(alias, change.key);
  }
  byGovernorate = next;
  version += 1;
}

/**
 * The value to store for [area]: its place's key today when [area] is an old
 * name of it, else [area] as it is. Without a governorate, only an old name
 * that belongs to one governorate is understood.
 */
function currentArea(governorate, area) {
  if (governorate) return byGovernorate.get(governorate)?.aliases.get(area) || area;
  const found = [...byGovernorate.values()].filter((group) => group.aliases.has(area));
  return found.length === 1 ? found[0].aliases.get(area) : area;
}

/** Whether [area] is an added or fixed place of [governorate], by any of its names. */
function isChangedPlace(governorate, area) {
  const group = byGovernorate.get(governorate);
  return Boolean(group) && (group.keys.has(area) || group.aliases.has(area));
}

/** Every value that may be stored for the changed places of [governorate]. */
function changedAreas(governorate) {
  const group = byGovernorate.get(governorate);
  return group ? [...group.keys, ...group.aliases.keys()] : [];
}

/** The old names of the changed place [key] of [governorate]; of whichever has it without one. */
function oldNames(governorate, key) {
  const groups = governorate ? [byGovernorate.get(governorate)].filter(Boolean) : [...byGovernorate.values()];
  return groups.flatMap((group) => [...group.aliases].filter(([, today]) => today === key).map(([name]) => name));
}

/** The governorate of a stored place that carries none; '' when unknown. */
function governorateOfArea(area) {
  if (CITY_TO_GOVERNORATE[area]) return CITY_TO_GOVERNORATE[area];
  for (const governorate of byGovernorate.keys()) {
    if (isChangedPlace(governorate, area)) return governorate;
  }
  return '';
}

/**
 * [cities] (the shipped places of [governorate]) with the owner's changes: a
 * fixed name in its place, an added one at the end. A later shipped list
 * that brings a place the owner had added does not show it twice.
 */
function withPlaceChanges(governorate, cities) {
  const changes = byGovernorate.get(governorate)?.changes || [];
  if (changes.length === 0) return cities;
  const fixes = new Map(changes.filter((change) => change.seedKey).map((change) => [change.seedKey, change]));
  const own = new Set(changes.flatMap((change) => [change.key, foldPlaceName(change.native)]));
  const used = new Set();
  const out = [];
  for (const city of cities) {
    const fix = fixes.get(city.name);
    if (fix) {
      used.add(fix);
      out.push({ ...city, name: fix.key, native: fix.native });
    } else if (!own.has(city.name) && !own.has(foldPlaceName(city.native))) {
      out.push(city);
    }
  }
  for (const change of changes) {
    if (used.has(change)) continue;
    out.push({
      name: change.key,
      native: change.native,
      latitude: change.latitude ?? null,
      longitude: change.longitude ?? null,
    });
  }
  return out;
}

const registryVersion = () => version;

module.exports = {
  changedAreas,
  currentArea,
  foldPlaceName,
  governorateOfArea,
  isChangedPlace,
  oldNames,
  registryVersion,
  setPlaceChanges,
  startReading,
  withPlaceChanges,
};
