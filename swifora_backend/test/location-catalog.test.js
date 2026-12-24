const test = require('node:test');
const assert = require('node:assert/strict');
const {
  readLocationData,
  nearestGovernorate,
  seedLocationCatalog,
} = require('../src/services/locationCatalog');
const { CITIES_BY_GOVERNORATE } = require('../src/services/palestineCities');

const data = readLocationData();

// The app stores some governorates under a canonical Arabic name that differs
// from the source `native` field (see lib/services/location_catalog.dart).
const CANONICAL_AREA = {
  'Jerusalem (Quds)': 'القدس',
  Ramallah: 'رام الله والبيرة',
  Jericho: 'أريحا',
};

test('location data contains Palestine only: 16 governorates, 893 localities', () => {
  assert.equal(data.governorates.length, 16);
  const cities = data.governorates.flatMap((g) => g.cities);
  assert.equal(cities.length, 893);
  for (const city of cities) {
    // Rough Palestine bounding box (West Bank + Gaza Strip).
    assert.ok(city.latitude > 31.1 && city.latitude < 32.7, city.name);
    assert.ok(city.longitude > 34.1 && city.longitude < 35.7, city.name);
  }
});

test('every city has an Arabic name', () => {
  for (const city of data.governorates.flatMap((g) => g.cities)) {
    assert.match(city.native, /^[\u0600-\u06FF\s]+$/, city.name);
  }
  assert.equal(data.version, 3);
});

test('location data matches the server registration catalog city by city', () => {
  for (const g of data.governorates) {
    const key = CANONICAL_AREA[g.name] || g.native;
    assert.deepEqual(
      [...g.cities.map((c) => c.name)].sort(),
      [...(CITIES_BY_GOVERNORATE[key] || [])].sort(),
      g.name,
    );
  }
});

test('nearestGovernorate resolves points inside Palestine and rejects others', () => {
  const g = data.governorates;
  assert.equal(nearestGovernorate(g, 31.9104, 35.2137), 'Ramallah'); // Al-Bireh
  assert.equal(nearestGovernorate(g, 31.5017, 34.4668), 'Gaza'); // Gaza City
  assert.equal(nearestGovernorate(g, 31.5326, 35.0998), 'Hebron');
  assert.equal(nearestGovernorate(g, 30.0444, 31.2357), null); // Cairo
});

function fakeModel({ existing }) {
  const calls = { bulkWrite: [], deleteMany: [] };
  return {
    calls,
    countDocuments: async () => existing,
    bulkWrite: async (ops) => {
      calls.bulkWrite.push(ops);
    },
    deleteMany: async (filter) => {
      calls.deleteMany.push(filter);
    },
  };
}

test('seedLocationCatalog upserts every governorate when the version is missing', async () => {
  const Model = fakeModel({ existing: 0 });
  const result = await seedLocationCatalog({ Model, data });
  assert.deepEqual(result, { seeded: true, count: 16 });
  const ops = Model.calls.bulkWrite[0];
  assert.equal(ops.length, 16);
  assert.equal(ops[0].replaceOne.upsert, true);
  assert.equal(ops[0].replaceOne.replacement.order, 0);
  assert.equal(ops[0].replaceOne.replacement.dataVersion, data.version);
  assert.deepEqual(Model.calls.deleteMany[0].name.$nin.length, 16);
});

test('seedLocationCatalog is a no-op when the current version is already stored', async () => {
  const Model = fakeModel({ existing: 16 });
  const result = await seedLocationCatalog({ Model, data });
  assert.deepEqual(result, { seeded: false, count: 16 });
  assert.equal(Model.calls.bulkWrite.length, 0);
});

test('arabicAreaName: a village name two governorates have, fixed in one of them', async () => {
  const { arabicAreaName } = require('../src/services/locationCatalog');
  const { setPlaceChanges, withPlaceChanges } = require('../src/services/placeRegistry');
  const { canonicalGovernorate } = require('../src/services/registrationLocation');
  const load = async () => data.governorates.map((g) => ({ ...g, cities: withPlaceChanges(canonicalGovernorate(g.name), g.cities) }));
  const named = (governorate, area = 'Burqa') => arabicAreaName(area, { governorate, load });
  const [NABLUS, RAMALLAH] = ['نابلس', 'رام الله والبيرة'];
  const fix = (governorate, key, native) => setPlaceChanges([{ governorate, seedKey: 'Burqa', key, native, aliases: ['Burqa', 'برقة'].filter((name) => name !== key) }]);
  try {
    // The English name too: the other village is still stored as «Burqa».
    fix(NABLUS, 'Burqa Nablus', 'برقة نابلس');
    assert.equal(await named(RAMALLAH), 'برقة');
    assert.equal(await named('Ramallah'), 'برقة');
    assert.equal(await named(NABLUS), 'برقة نابلس', 'an old order');
    assert.equal(await named(NABLUS, 'Burqa Nablus'), 'برقة نابلس');
    // The Arabic name only, of either one.
    fix(NABLUS, 'Burqa', 'برقة نابلس');
    assert.deepEqual([await named(NABLUS), await named(RAMALLAH)], ['برقة نابلس', 'برقة']);
    fix(RAMALLAH, 'Burqa', 'برقة رام الله');
    assert.deepEqual([await named(NABLUS), await named(RAMALLAH)], ['برقة', 'برقة رام الله']);
  } finally {
    setPlaceChanges([]);
  }
});

test('arabicAreaName returns Arabic names for push texts', async () => {
  const { arabicAreaName } = require('../src/services/locationCatalog');
  const load = async () => data.governorates;
  assert.equal(await arabicAreaName('Al-Bireh', { load }), 'البيرة');
  assert.equal(await arabicAreaName('Ramallah', { load }), 'رام الله');
  // Values stored in Arabic or unknown values come back unchanged.
  assert.equal(await arabicAreaName('رام الله والبيرة', { load }), 'رام الله والبيرة');
  assert.equal(await arabicAreaName('', { load }), '');
  const failing = async () => { throw new Error('db down'); };
  assert.equal(await arabicAreaName('Al-Bireh', { load: failing }), 'Al-Bireh');
});
