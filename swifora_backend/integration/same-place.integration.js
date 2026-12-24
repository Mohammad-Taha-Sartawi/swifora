// One town by both of its stored names («نابلس» and «Nablus»), through the
// real routes: the order reaches the driver, live and in his list, without
// widening; the counts, the filters and what installed apps are shown.
// Real sign-ins, in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const Order = require('../src/models/Order');
const { seedLocationCatalog } = require('../src/services/locationCatalog');
const { announceOrderToDrivers } = require('../src/services/orderAnnouncement');
const { orderResponderFilter } = require('../src/services/orderVisibility');
const { PRIMARY_GOVERNORATES } = require('../src/services/registrationLocation');
const { townNames } = require('../src/services/samePlace');
const User = require('../src/models/User');

const NABLUS = 'نابلس';

before(() => h.start('swifora_same_place'));
beforeEach(async () => { await h.reset(); await seedLocationCatalog(); });
after(async () => { await h.settle(); await h.stop(); });

const rooms = () => h.world.emitted.filter((item) => item.event === 'new_order').map((item) => item.room);

test('an order of «نابلس» and a driver of «Nablus», and the other way round', async () => {
  for (const [ordered, works] of [[NABLUS, 'Nablus'], ['Nablus', NABLUS]]) {
    const customer = await h.account('customer', { governorate: NABLUS, area: ordered });
    const driver = await h.account('provider', { governorate: NABLUS, area: works });
    const village = await h.account('provider', { governorate: NABLUS, area: 'Huwara' });

    const count = (await customer.get('/api/users/available-providers').expect(200)).body.count;
    assert.equal(count, ordered === NABLUS ? 1 : 2, 'the drivers of the town, not of a village');

    const made = await customer.post('/api/orders', {
      type: 'product', description: 'خبز', phone: '0590000011', location: 'الشارع الرئيسي', phoneConfirmed: true,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    await h.settle();
    assert.deepEqual([...new Set(rooms())].sort(), [`area:${NABLUS}`, `governorate:${NABLUS}`]);
    const stored = await Order.findOne({ customerId: customer.id }).lean();
    assert.equal(stored.area, ordered, 'kept as it was chosen');

    const seen = (await driver.get('/api/provider/pending-orders').expect(200)).body;
    assert.deepEqual(seen.map((order) => String(order._id)), [String(stored._id)]);
    // Installed apps compare the two words themselves.
    assert.equal(seen[0].area, works);
    const opened = (await driver.get(`/api/orders/${stored._id}`).expect(200)).body;
    assert.deepEqual([opened.outsideArea, opened.area], [false, works]);
    assert.deepEqual((await village.get('/api/provider/pending-orders').expect(200)).body, []);

    const offer = await driver.post('/api/offers', { orderId: String(stored._id), price: 20, estimatedTime: 15 });
    assert.equal(offer.status, 201, JSON.stringify(offer.body));
    const offers = (await customer.get(`/api/offers/order/${stored._id}`).expect(200)).body;
    assert.equal(offers[0].outsideArea, false);

    const admin = await h.dashboard();
    for (const area of [NABLUS, 'Nablus']) {
      const { body } = await admin.get(`/admin/orders?area=${encodeURIComponent(area)}`).expect(200);
      assert.equal(body.total, 1);
      assert.equal(body.counts.offered, 1);
    }
    await Order.deleteMany({});
    h.world.emitted.length = 0;
  }
});

test('in every governorate the database finds the drivers of the main city by any of its names', async () => {
  for (const governorate of PRIMARY_GOVERNORATES) {
    const names = townNames(governorate, governorate);
    await User.deleteMany({});
    const drivers = [];
    for (const area of names) drivers.push(await h.account('provider', { governorate, area }));
    for (const area of names) {
      const found = await User.distinct('_id', { role: 'provider', ...orderResponderFilter({ governorate, area }) });
      assert.equal(found.length, names.length, `${governorate}: ${area}`);
    }
  }
});

test('a village of the same name in another governorate hears nothing', async () => {
  const here = await h.account('provider', { governorate: NABLUS, area: 'Burqa' });
  const wide = await h.account('provider', { governorate: NABLUS, area: 'Huwara', governorateLevel: true });
  const there = await h.account('provider', { governorate: h.GOVERNORATE, area: 'Burqa' });
  const customer = await h.account('customer', { governorate: h.GOVERNORATE, area: 'Burqa' });
  const order = await h.order(customer, { governorate: h.GOVERNORATE, area: 'Burqa' });
  await announceOrderToDrivers(h.world.app.get('io'), order);
  assert.ok(rooms().includes(`area:${h.GOVERNORATE}/Burqa`));
  const list = async (driver) => (await driver.get('/api/provider/pending-orders').expect(200)).body.length;
  assert.deepEqual([await list(here), await list(wide), await list(there)], [0, 0, 1]);
});
