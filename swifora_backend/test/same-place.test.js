// The owner, 2026-12-24 (an old fault): «من نابلس نفسها» was stored «نابلس»
// and the city from the list «Nablus», so an order of one did not reach a
// driver of the other. One town everywhere now (services/samePlace.js),
// proved here for every governorate.
const test = require('node:test');
const assert = require('node:assert/strict');

const { CITIES_BY_GOVERNORATE } = require('../src/services/palestineCities');
const {
  PRIMARY_GOVERNORATES, buildGovernorateStats, governorateAliases, resolveRegistrationLocation, townKey,
} = require('../src/services/registrationLocation');
const { inDriversWords, sameTown, townFilter, townNames, townRooms } = require('../src/services/samePlace');
const { canProviderSeeOrder, orderResponderFilter, providerVisibilityFilter } = require('../src/services/orderVisibility');
const { driverOrderRooms } = require('../src/services/driverRooms');
const { stopFor } = require('../src/services/placeStops');
const { isInPlaces } = require('../src/services/broadcastAudience');
const { setPlaceChanges } = require('../src/services/placeRegistry');

// The main city as the list of each governorate names it. شمال غزة has no
// city of its own name, so only the governorate's own names are one there.
const MAIN = {
  القدس: 'East Jerusalem',
  'رام الله والبيرة': 'Ramallah',
  الخليل: 'Hebron',
  نابلس: 'Nablus',
  'بيت لحم': 'Bethlehem',
  أريحا: 'Jericho',
  سلفيت: 'Salfit',
  جنين: 'Jenin',
  طولكرم: 'Tulkarm',
  قلقيلية: 'Qalqilya',
  طوباس: 'Tubas',
  غزة: 'Gaza City',
  'خان يونس': 'Khan Yunis',
  رفح: 'Rafah',
  'دير البلح': 'Deir al-Balah',
  'شمال غزة': null,
};

const has = (filter, value) => (typeof filter.area === 'string' ? filter.area === value : filter.area.$in.includes(value));

test('the list above is every governorate, and each city is in the shipped list', () => {
  assert.deepEqual(Object.keys(MAIN).sort(), [...PRIMARY_GOVERNORATES].sort());
  for (const [governorate, city] of Object.entries(MAIN)) {
    if (city) assert.ok(CITIES_BY_GOVERNORATE[governorate].includes(city), governorate);
  }
});

for (const governorate of PRIMARY_GOVERNORATES) {
  test(`the main city of ${governorate} is one town by all its names`, () => {
    const names = [...governorateAliases(governorate), ...(MAIN[governorate] ? [MAIN[governorate]] : [])];
    for (const a of names) {
      assert.equal(townKey(governorate, a), governorate, a);
      // An old account: the place alone.
      assert.equal(townKey('', a), governorate, a);
      assert.equal(resolveRegistrationLocation({ governorate, area: a }).city, 'من المحافظة نفسها');
      for (const b of names) {
        const driver = { governorate, area: a, governorateLevel: false };
        const order = { governorate, area: b };
        assert.equal(sameTown(driver, order), true, `${a} / ${b}`);
        assert.equal(canProviderSeeOrder(driver, order), true, `${a} / ${b}`);
        assert.ok(has(orderResponderFilter(order).$or[0], a));
        assert.ok(has(providerVisibilityFilter(driver).$or[0].$or[0], b));
        assert.deepEqual(driverOrderRooms(driver), townRooms(order));
        assert.equal(inDriversWords(driver, order).area, a);
        assert.ok(stopFor([{ governorate, area: a, message: '' }], order), 'a stop of the town');
        assert.equal(isInPlaces(order, { governorate, areas: [townKey(governorate, a)] }), true);
      }
    }
    const { stats } = buildGovernorateStats(names.map((area) => ({ governorate, area })), []);
    assert.deepEqual(stats[governorate].cities.map((city) => [city.name, city.drivers]), [['من المحافظة نفسها', names.length]]);
  });

  test(`no other place of ${governorate} is joined to its main city`, () => {
    for (const place of CITIES_BY_GOVERNORATE[governorate]) {
      if (place === MAIN[governorate]) continue;
      const order = { governorate, area: place };
      assert.equal(townKey(governorate, place), place);
      assert.equal(sameTown({ governorate, area: governorate }, order), false, place);
      assert.equal(canProviderSeeOrder({ governorate, area: governorate }, order), false, place);
      assert.equal(sameTown(order, { ...order }), true);
      assert.equal(has(townFilter({ governorate, area: governorate }), place), false, place);
    }
  });
}

test('two villages of the same name in two governorates are two towns', () => {
  const nablus = { governorate: 'نابلس', area: 'Burqa' };
  const ramallah = { governorate: 'رام الله والبيرة', area: 'Burqa' };
  assert.equal(sameTown(nablus, ramallah), false);
  assert.equal(canProviderSeeOrder({ ...nablus, governorateLevel: true }, ramallah), false);
  assert.equal(townRooms(nablus).some((room) => townRooms(ramallah).includes(room)), false);
  assert.deepEqual(townFilter(nablus), { area: 'Burqa', governorate: { $in: ['نابلس', 'Nablus', '', null] } });
  // A record with no governorate may be of either: heard in both, as before.
  assert.equal(sameTown(nablus, { area: 'Burqa' }), true);
  assert.deepEqual(townRooms({ area: 'Burqa' }), [...townRooms(nablus), ...townRooms(ramallah)]);
});

test('a town with one name is asked for by it alone, and none is asked for nothing', () => {
  assert.deepEqual(townFilter({ governorate: 'بيت لحم', area: 'Beit Jala' }), { area: 'Beit Jala' });
  assert.equal(townFilter({ governorate: 'بيت لحم', area: '' }), null);
  assert.deepEqual(townRooms({}), []);
  assert.equal(sameTown({ governorate: 'نابلس', area: '' }, { governorate: 'نابلس', area: '' }), false);
});

test('a place the owner renamed is found by its old name too', (t) => {
  t.after(() => setPlaceChanges([]));
  setPlaceChanges([{ governorate: 'بيت لحم', key: 'Beit Jala City', native: 'بيت جالا', seedKey: 'Beit Jala', aliases: ['Beit Jala'] }]);
  assert.deepEqual(townNames('بيت لحم', 'Beit Jala'), ['Beit Jala City', 'Beit Jala']);
  assert.equal(sameTown({ governorate: 'بيت لحم', area: 'Beit Jala' }, { governorate: 'بيت لحم', area: 'Beit Jala City' }), true);
});
