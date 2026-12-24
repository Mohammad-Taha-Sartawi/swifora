// The owner's changes to the places list in memory (services/
// placeRegistry.js): with none, everything is as the shipped list has it.
const { afterEach, test } = require('node:test');
const assert = require('node:assert/strict');

const {
  currentArea, foldPlaceName, setPlaceChanges, startReading, withPlaceChanges,
} = require('../src/services/placeRegistry');
const { canonicalArea, governorateKey, isValidAreaForGovernorate } = require('../src/services/registrationLocation');

const RAMALLAH = 'رام الله والبيرة';
const NABLUS = 'نابلس';
const change = (fields) => ({ governorate: RAMALLAH, seedKey: null, aliases: [], latitude: null, longitude: null, ...fields });

afterEach(() => setPlaceChanges([]));

test('no changes: the shipped list itself, and every value stays as sent', () => {
  const cities = [{ name: 'Al-Bireh', native: 'البيرة' }];
  assert.equal(withPlaceChanges(RAMALLAH, cities), cities);
  assert.equal(canonicalArea(RAMALLAH, 'Al-Bireh'), 'Al-Bireh');
  assert.equal(canonicalArea('', 'Al-Bireh'), 'Al-Bireh');
  assert.equal(isValidAreaForGovernorate(RAMALLAH, 'Al-Bireh'), true);
  assert.equal(isValidAreaForGovernorate(RAMALLAH, 'مش موجودة'), false);
});

test('names are compared as people write them', () => {
  assert.equal(foldPlaceName('خِربة  أبو-عيسى'), foldPlaceName('خربه ابو عيسي'));
  assert.notEqual(foldPlaceName('عين عريك'), foldPlaceName('عين يبرود'));
});

test('a changed place is known by its new and its old name, in its own governorate only', () => {
  setPlaceChanges([change({ key: 'Ein Tajriba', native: 'عين التجربة', aliases: ['عين التجريبة'] })]);
  assert.equal(canonicalArea(RAMALLAH, 'عين التجريبة'), 'Ein Tajriba');
  assert.equal(canonicalArea('Ramallah', 'عين التجريبة'), 'Ein Tajriba');
  assert.equal(currentArea(NABLUS, 'عين التجريبة'), 'عين التجريبة');
  assert.equal(isValidAreaForGovernorate(RAMALLAH, 'Ein Tajriba'), true);
  assert.equal(isValidAreaForGovernorate(RAMALLAH, 'عين التجريبة'), true);
  assert.equal(isValidAreaForGovernorate(NABLUS, 'Ein Tajriba'), false);
  // A record that keeps only the place still finds its governorate.
  assert.equal(governorateKey({ area: 'Ein Tajriba' }), RAMALLAH);
});

test('the list: a fixed name in its place, an added one at the end, never twice', () => {
  setPlaceChanges([
    change({ seedKey: 'Al-Bireh', key: 'Al-Bireh', native: 'البيرة الجديدة', aliases: ['البيرة'] }),
    change({ key: 'خربة التجربة', native: 'خربة التجربة' }),
  ]);
  const shipped = [{ name: 'Al-Bireh', native: 'البيرة', latitude: 1 }, { name: 'Deir', native: 'دير' }];
  assert.deepEqual(withPlaceChanges(RAMALLAH, shipped).map((city) => city.native), ['البيرة الجديدة', 'دير', 'خربة التجربة']);
  // A later release ships the place the owner had added: shown once.
  const later = [...shipped, { name: 'Khirbat Tajriba', native: 'خربه التجربه' }];
  assert.equal(withPlaceChanges(RAMALLAH, later).filter((city) => foldPlaceName(city.native) === foldPlaceName('خربة التجربة')).length, 1);
});

test('the governorate\'s own name is never an old name of its city', () => {
  const city = change({ governorate: NABLUS, seedKey: 'Nablus', key: 'Nablus', native: 'مدينة نابلس', aliases: ['نابلس', 'نابلس القديمة'] });
  setPlaceChanges([city]);
  for (const governorate of [NABLUS, 'Nablus', '']) assert.equal(canonicalArea(governorate, NABLUS), NABLUS);
  assert.equal(canonicalArea(NABLUS, 'Nablus'), 'Nablus');
  assert.equal(canonicalArea(NABLUS, 'نابلس القديمة'), 'Nablus', 'another old name still means the city');
  assert.equal(isValidAreaForGovernorate(NABLUS, NABLUS), true);
});

test('two readings that end out of order: the newer one stays', () => {
  const first = startReading();
  const second = startReading();
  setPlaceChanges([change({ key: 'B', native: 'ب', aliases: ['A'] })], second);
  setPlaceChanges([], first);
  assert.equal(currentArea(RAMALLAH, 'A'), 'B');
});
