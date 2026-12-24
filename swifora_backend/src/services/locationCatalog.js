// Palestine location catalog stored in MongoDB.
//
// Source of truth: src/data/palestine-locations.json (Palestine only).
// seedLocationCatalog() copies it into the `location_governorates`
// collection whenever the stored data version differs, so deploying a new
// file version refreshes the collection on the next start.
const path = require('path');
const fs = require('fs');
const LocationGovernorate = require('../models/LocationGovernorate');
const { registryVersion, withPlaceChanges } = require('./placeRegistry');
const { canonicalArea, canonicalGovernorate } = require('./registrationLocation');

const DATA_FILE = path.join(__dirname, '..', 'data', 'palestine-locations.json');

// Same cut-off the app used: squared-degree distance 0.25 (~50 km).
const NEAREST_MAX_DISTANCE_SQ = 0.25;

function readLocationData(file = DATA_FILE) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data.governorates) || !Number.isInteger(data.version)) {
    throw new Error('Invalid location data file');
  }
  return data;
}

async function seedLocationCatalog({
  Model = LocationGovernorate,
  data = readLocationData(),
} = {}) {
  const current = await Model.countDocuments({ dataVersion: data.version });
  if (current === data.governorates.length) {
    return { seeded: false, count: current };
  }

  const names = [];
  await Model.bulkWrite(
    data.governorates.map((g, order) => {
      names.push(g.name);
      return {
        replaceOne: {
          filter: { name: g.name },
          replacement: {
            name: g.name,
            native: g.native,
            latitude: g.latitude ?? null,
            longitude: g.longitude ?? null,
            order,
            cities: g.cities.map((c) => ({
              name: c.name,
              native: c.native || '',
              latitude: c.latitude ?? null,
              longitude: c.longitude ?? null,
            })),
            dataVersion: data.version,
          },
          upsert: true,
        },
      };
    }),
  );
  await Model.deleteMany({ name: { $nin: names } });
  invalidateLocationCache();
  return { seeded: true, count: data.governorates.length };
}

// The catalog is small and changes only on reseed, so keep one copy in
// memory after the first database read, and one with the owner's changes
// (services/placeChanges.js), made again when they change.
let cache = null;
let changed = null; // { rows, version }

function invalidateLocationCache() {
  cache = null;
  changed = null;
}

function withOwnerChanges(rows) {
  return rows.map((row) => ({
    ...row,
    cities: withPlaceChanges(canonicalGovernorate(row.name) || row.name, row.cities || []),
  }));
}

async function getGovernorates({ Model = LocationGovernorate } = {}) {
  const version = registryVersion();
  if (cache && changed?.version === version) return changed.rows;
  const rows = cache || await Model.find({}, { _id: 0, __v: 0, createdAt: 0, updatedAt: 0 })
    .sort({ order: 1 })
    .lean();
  const merged = withOwnerChanges(rows);
  if (rows.length > 0) {
    cache = rows;
    changed = { rows: merged, version };
  }
  return merged;
}

// Pure: the place nearest to a point, { governorate, area } (area '' when the
// governorate has no cities: its centre is used). Null beyond the cut-off,
// e.g. outside Palestine.
function nearestPlace(governorates, latitude, longitude) {
  let best = null;
  let bestDistance = Infinity;
  const consider = (governorate, area, lat, lng) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const dLat = latitude - lat;
    const dLng = longitude - lng;
    const distance = dLat * dLat + dLng * dLng;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { governorate, area };
    }
  };
  for (const g of governorates) {
    if (g.cities && g.cities.length > 0) {
      for (const c of g.cities) consider(g.name, c.name, c.latitude, c.longitude);
    } else {
      consider(g.name, '', g.latitude, g.longitude);
    }
  }
  return bestDistance <= NEAREST_MAX_DISTANCE_SQ ? best : null;
}

/** The nearest governorate's name to a point, or null (see nearestPlace). */
function nearestGovernorate(governorates, latitude, longitude) {
  return nearestPlace(governorates, latitude, longitude)?.governorate || null;
}

/**
 * Arabic display name for a stored city/governorate value (used in Arabic
 * push texts). Falls back to the value itself when unknown or on errors.
 * [governorate]: where the place is, when known. Two governorates may have a
 * village of the same stored name («Burqa»), and the owner may have fixed the
 * name of one of them.
 */
async function arabicAreaName(value, { governorate = '', load = getGovernorates } = {}) {
  // An old name of a place the owner renamed: its name today.
  const area = canonicalArea(governorate, value);
  if (!area) return '';
  try {
    const governorates = await load();
    const canonical = canonicalGovernorate(governorate);
    const own = canonical && governorates.find((g) => canonicalGovernorate(g.name) === canonical);
    const place = own && (own.cities || []).find((c) => c.name === area);
    if (place) return place.native || area;
    for (const g of governorates) {
      if (g.name === area) return g.native || area;
      const city = (g.cities || []).find((c) => c.name === area);
      if (city) return city.native || area;
    }
  } catch (_) {
    // Fall back to the stored value.
  }
  return area;
}

module.exports = {
  arabicAreaName,
  DATA_FILE,
  NEAREST_MAX_DISTANCE_SQ,
  readLocationData,
  seedLocationCatalog,
  getGovernorates,
  invalidateLocationCache,
  nearestGovernorate,
  nearestPlace,
};
