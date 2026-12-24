// Ads for the store owners, and how the ads show (the owner, 2026-12-24): who
// sees which, what an older app gets, the speed and number, the screens, and
// the demo account. The real routes on a real MongoDB.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./orderWindowHarness');
const Ad = require('../src/models/Ad');
const AdStat = require('../src/models/AdStat');
const DemoKit = require('../src/models/DemoKit');
const Store = require('../src/models/Store');
const User = require('../src/models/User');
const { resetFeaturesForTesting } = require('../src/services/featureSwitches');

let owner;
before(async () => {
  await harness.start('swifora_store_ads');
  harness.world.app.use('/api/ads', require('../src/routes/ads'));
});
after(harness.stop);
beforeEach(async () => {
  await harness.reset();
  resetFeaturesForTesting();
  owner = await harness.dashboard();
});

const ad = (title, extra = {}) => Ad.create({ title, endsAt: new Date(Date.now() + 86400000), ...extra });
const titles = (list) => list.map((item) => item.title).sort();
const asks = async (person) => (await person.get('/api/ads?display=1').expect(200)).body;

test('an ad for all, as every ad before, never shows to a store; the stores have their own by their place', async () => {
  await ad('للكل');
  await Ad.collection.insertOne({ title: 'قديم', isActive: true, images: [], endsAt: new Date(Date.now() + 86400000), sortOrder: 0 });
  await ad('للمتاجر', { audience: 'stores' });
  await ad('متاجر نابلس', { audience: 'stores', governorates: ['نابلس'] });
  const [shop, customer, driver] = [await harness.store(), await harness.account('customer'), await harness.account('provider')];
  assert.deepEqual(titles((await asks(shop)).ads), ['للمتاجر']);
  await Store.updateOne({ _id: shop.storeId }, { $set: { governorate: 'نابلس', area: 'نابلس' } });
  assert.deepEqual(titles((await asks(shop)).ads), ['للمتاجر', 'متاجر نابلس']);
  for (const person of [customer, driver]) assert.deepEqual(titles((await asks(person)).ads), ['للكل']);
});

test('the number and seconds the owner chose, for the app that asks; an older one keeps five', async () => {
  for (let i = 0; i < 8; i += 1) await ad(`إعلان ${i}`, { sortOrder: i, link: i ? '' : 'app:shop' });
  const customer = await harness.account('customer');
  assert.deepEqual([(await asks(customer)).seconds, (await asks(customer)).ads.length], [5, 5]);
  const staff = await harness.dashboard(['ads.view', 'ads.edit']);
  await staff.put('/admin/money-settings/ad-display', { seconds: 9, count: 7, version: 0 }).expect(403);
  await owner.put('/admin/money-settings/ad-display', { seconds: 21, count: 7, version: 0 }).expect(400);
  const saved = await owner.put('/admin/money-settings/ad-display', { seconds: 9, count: 7, version: 0 }).expect(200);
  assert.match(saved.body.message, /كم ثانية بيضل كل إعلان من «5 ثواني» إلى «9 ثواني»/);
  const answer = await asks(customer);
  assert.deepEqual([answer.seconds, answer.ads.length, answer.ads[0].link], [9, 7, 'app:shop']);
  const older = (await customer.get('/api/ads').expect(200)).body;
  assert.deepEqual([Array.isArray(older), older.length, older[0].link], [true, 5, '']);
});

test('a screen opens only for who has it, and the offers’ not while they are off', async () => {
  await ad('أ', { link: 'app:deals' });
  await ad('ب', { link: 'app:earnings' });
  const [customer, driver] = [await harness.account('customer'), await harness.account('provider')];
  const links = async (person) => Object.fromEntries((await asks(person)).ads.map((item) => [item.title, item.link]));
  assert.deepEqual(await links(customer), { أ: 'app:deals', ب: '' });
  assert.deepEqual(await links(driver), { أ: '', ب: 'app:earnings' });
  await owner.put('/admin/maintenance/features/deals', { paused: true }).expect(200);
  assert.deepEqual(await links(customer), { أ: '', ب: '' });
});

test('a store’s views and taps count; a demo account’s do not, and its store is not opened from outside', async () => {
  const shown = await ad('للمتاجر', { audience: 'stores' });
  const [shop, demo] = [await harness.store(), await harness.store()];
  const kit = await DemoKit.collection.insertOne({ name: 'عرض' });
  await User.updateOne({ _id: demo.id }, { $set: { demoKitId: kit.insertedId } });
  const events = { events: [{ adId: String(shown._id), type: 'impression' }, { adId: String(shown._id), type: 'tap' }] };
  await shop.post('/api/ads/events', events).expect(204);
  await demo.post('/api/ads/events', events).expect(204);
  const [stat] = await AdStat.find({}).lean();
  assert.deepEqual([stat.impressions, stat.viewers, stat.taps], [1, 1, 1]);
  await ad('متجر العرض', { audience: 'customers', link: `store:${demo.storeId}` });
  await ad('متجر عادي', { audience: 'customers', link: `store:${shop.storeId}` });
  const customer = await harness.account('customer');
  const links = Object.fromEntries((await asks(customer)).ads.map((item) => [item.title, item.link]));
  assert.deepEqual(links, { 'متجر العرض': '', 'متجر عادي': `store:${shop.storeId}` });
});
