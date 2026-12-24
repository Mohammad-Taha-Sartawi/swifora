// «ميزات التطبيق»: what one switch does, without a database (the routes:
// integration/feature-switches.integration.js).
const { afterEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AppFeature = require('../src/models/AppFeature');
const { MESSAGE_MAX } = require('../src/services/maintenance');
const switches = require('../src/services/featureSwitches');
const { planLiveEffects } = require('../src/services/liveUpdates');

const root = path.resolve(__dirname, '..');
const HOUR = 3600000;

afterEach(() => switches.resetFeaturesForTesting());

/** The saved documents, for one test. */
const saved = (t, docs) => t.mock.method(AppFeature, 'find', () => ({ lean: async () => docs }));

test('every feature has its panel on the owner’s page, its own key and words that fit', () => {
  const page = fs.readFileSync(path.join(root, 'src/views/admin/index.ejs'), 'utf8');
  const names = Object.keys(switches.FEATURES);
  assert.deepEqual([...page.matchAll(/part: 'features\/(\w+)'/g)].map((match) => match[1]).sort(), [...names].sort());
  const { FEATURES } = switches;
  assert.equal(new Set(names.map((name) => FEATURES[name].key)).size, names.length);
  for (const name of names) assert.ok(FEATURES[name].defaultMessage.length <= MESSAGE_MAX);
});

test('off now, waiting for its time, and over: only the first is refused, and the app knows the next time', async (t) => {
  const at = (ms) => new Date(Date.now() + ms);
  saved(t, [
    { key: 'offOrderChat', enabled: true, message: 'كلامي' },
    { key: 'offPictures', enabled: true, startsAt: at(HOUR) },
    { key: 'offRatings', enabled: true, endsAt: at(-HOUR) },
    { key: 'offDeals', enabled: true, endsAt: at(2 * HOUR) },
  ]);
  const { off, changesAt } = await switches.featuresForApp();
  assert.deepEqual(off, { chat: 'كلامي', deals: switches.FEATURES.deals.defaultMessage });
  assert.ok(Math.abs(new Date(changesAt) - Date.now() - HOUR) < 5000);
  assert.equal(await switches.featureRefusal('ratings'), null);
  assert.deepEqual((await switches.featureRefusal('chat')).body, { error: 'كلامي', message: 'كلامي', code: 'FEATURE_OFF', feature: 'chat' });
  const items = [{ name: 'x', price: 30, deal: { price: 20 } }];
  assert.equal((await switches.withDealsAsAllowed(items))[0].deal, null);
  assert.equal(items[0].deal.price, 20, 'the saved offer is not touched');
});

test('the database cannot be read: every feature stays on', async (t) => {
  t.mock.method(AppFeature, 'find', () => ({ lean: async () => { throw new Error('down'); } }));
  assert.equal(await switches.featureRefusal('chat'), null);
});

test('a change reaches the three apps', () => {
  const { appEvents } = planLiveEffects({ ns: { coll: 'appfeatures' }, operationType: 'update' });
  assert.deepEqual(appEvents.map(({ room, event }) => [room, event]), [
    ['role:customer', 'features_changed'], ['role:provider', 'features_changed'], ['role:store', 'features_changed'],
  ]);
});
