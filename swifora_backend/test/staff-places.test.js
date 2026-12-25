// A staff member of some governorates (services/staffPlaces.js, placeScope.js,
// routePlaces.js): what is decided without a database. The rest is in
// integration/staff-places.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

process.env.JWT_SECRET ||= 'swifora-unit-jwt-secret-2026-12-staff-places';
process.env.SESSION_SECRET ||= 'swifora-unit-session-secret-2026-12-staff-places';

const { ROUTE_RULES, ruleFor } = require('../src/services/adminPermissions');
const { WHOLE_PLATFORM_PERMISSIONS, dashboardAccount } = require('../src/services/dashboardAccount');
const { MODEL_PLACES, mayOpen, runInPlaces } = require('../src/services/placeScope');
const { PRIMARY_GOVERNORATES } = require('../src/services/registrationLocation');
const { ROUTE_PLACES, placeGate } = require('../src/services/routePlaces');
const {
  choosesPlaceIn, cleanGovernorates, governorateOf, inPlaces, limitOf, placesText,
} = require('../src/services/staffPlaces');

const NABLUS = { id: '1', governorates: ['نابلس'], permissions: [] };
const keyOf = (rule) => `${rule.method} ${rule.path}`;

test('every admin route says what a staff member of some governorates gets from it', () => {
  const keys = ROUTE_RULES.map(keyOf);
  assert.deepEqual(keys.filter((key) => !Object.hasOwn(ROUTE_PLACES, key)), [], 'decide in services/routePlaces.js');
  assert.deepEqual(Object.keys(ROUTE_PLACES).filter((key) => !keys.includes(key)), [], 'no such route any more');
  for (const [key, place] of Object.entries(ROUTE_PLACES)) {
    assert.ok(['same', 'refused', 'rows', 'record', 'created'].includes(place.as), key);
    if (['same', 'refused'].includes(place.as)) assert.ok(place.why, `${key}: say why`);
    // A record is found by an id that is really in the address.
    if (place.as === 'record') assert.ok(key.includes(`:${place.param}`), key);
    if (place.as === 'created') assert.equal(typeof place.also, 'function', key);
    // Something changed is one record of his, or in a form that is checked.
    if (place.as === 'same' && !key.startsWith('GET ')) assert.match(place.why, /هو$/, `${key}: his own only`);
  }
});

test('a route nobody decided about is refused for him, and open as before for the others', async () => {
  const unknown = { rule: { method: 'GET', path: '/admin/something-new' }, params: {} };
  const { refusal } = await placeGate(NABLUS, unknown, {});
  assert.equal(refusal.status, 403);
  assert.equal((await placeGate(NABLUS, null, {})).refusal.status, 403);
  for (const admin of [{ isOwner: true, governorates: ['نابلس'] }, { governorates: [] }, {}]) {
    // eslint-disable-next-line no-await-in-loop
    assert.equal((await placeGate(admin, unknown, {})).run(() => 'as before'), 'as before');
  }
});

test('what is for the whole platform is refused, whatever he is allowed', async () => {
  for (const [method, address] of [
    ['PUT', '/admin/maintenance'], ['POST', '/admin/ads'], ['PUT', '/admin/api/commission-settings'], ['POST', '/admin/stores/sections'],
    ['PUT', '/admin/drivers/free-month'], ['PUT', '/admin/stores/free-month'], ['PUT', '/admin/api/legal/terms'], ['POST', '/admin/app-update'],
    ['GET', '/admin/ads/stats'], ['PUT', '/admin/commissions/reset-all'], ['POST', '/admin/places'], ['GET', '/admin/staff'],
  ]) {
    // eslint-disable-next-line no-await-in-loop
    const { refusal } = await placeGate(NABLUS, ruleFor(method, address), { headers: {}, body: {} });
    assert.equal(refusal?.status, 403, `${method} ${address}`);
    assert.match(refusal.message, /لكل المنصة/);
  }
});

test('every model says how it finds its governorate, or why it has none', () => {
  const folder = path.join(__dirname, '..', 'src', 'models');
  const models = fs.readdirSync(folder).map((file) => require(path.join(folder, file)))
    .filter((made) => made?.prototype instanceof mongoose.Model).map((made) => made.modelName);
  assert.ok(models.length > 60);
  assert.deepEqual(models.filter((name) => !Object.hasOwn(MODEL_PLACES, name)), [], 'decide in services/placeScope.js');
  for (const [name, place] of Object.entries(MODEL_PLACES)) assert.ok(typeof place === 'function' || place.why, name);
});

test('inside a scope a model without a place, a join and a cursor are refused, not read whole', async () => {
  const Odd = mongoose.models.OddForPlaces || mongoose.model('OddForPlaces', new mongoose.Schema({ name: String }));
  const User = require('../src/models/User');
  await runInPlaces(['نابلس'], {}, async () => {
    await assert.rejects(Odd.find({}).exec(), /has no place/);
    await assert.rejects(User.aggregate([{ $lookup: { from: 'orders', localField: '_id', foreignField: 'customerId', as: 'x' } }]).exec(), /join/);
    assert.throws(() => User.find({}).cursor(), /cursor/);
  });
  mongoose.deleteModel('OddForPlaces');
});

test('a governorate is one however it is written, and an unknown place is nobody\'s', () => {
  const limit = ['نابلس'];
  for (const governorate of ['نابلس', 'Nablus']) assert.equal(inPlaces(limit, { governorate }), true, governorate);
  assert.equal(governorateOf({ governorate: '', area: 'Nablus' }), 'نابلس');
  assert.equal(inPlaces(limit, { governorate: 'الخليل', area: 'Nablus' }), false, 'its governorate says it, not its area');
  for (const nowhere of [{}, null, { governorate: '', area: '' }, { governorate: 'مكان مش معروف' }, { area: 'مكان مش معروف' }]) {
    assert.equal(governorateOf(nowhere), '');
    assert.equal(inPlaces(limit, nowhere), false);
    assert.equal(inPlaces(null, nowhere), true, 'with all the governorates it is seen');
  }
});

test('the list of an account: none is all, the owner is never limited, an unknown name opens nothing', () => {
  assert.equal(limitOf({ governorates: [] }), null);
  assert.equal(limitOf({}), null);
  assert.equal(limitOf({ isOwner: true, governorates: ['نابلس'] }), null);
  assert.deepEqual(limitOf({ governorates: ['Nablus'] }), ['نابلس']);
  assert.deepEqual(limitOf({ governorates: ['اسم مش موجود'] }), []);
  assert.equal(placesText(null), 'كل المحافظات');
  assert.equal(placesText(['نابلس', 'جنين']), 'نابلس، جنين');
});

test('what the form may save', () => {
  assert.deepEqual(cleanGovernorates(undefined), { governorates: [] });
  assert.deepEqual(cleanGovernorates(['Nablus', 'نابلس']), { governorates: ['نابلس'] });
  assert.deepEqual(cleanGovernorates([...PRIMARY_GOVERNORATES]), { governorates: [] }, 'all ticked one by one is all');
  for (const wrong of ['نابلس', ['مش موجودة'], [''], [null], [{}]]) assert.ok(cleanGovernorates(wrong).error, JSON.stringify(wrong));
});

test('a form\'s place: one of his, in any spelling', () => {
  assert.equal(choosesPlaceIn(['نابلس'], { governorate: 'Nablus', area: 'Beita' }), true);
  assert.equal(choosesPlaceIn(['نابلس'], { governorate: 'الخليل', area: 'Nablus' }), false);
  assert.equal(choosesPlaceIn(['نابلس'], {}), false);
  assert.equal(choosesPlaceIn(null, {}), true);
});

test('a visitor\'s conversation is of no governorate; an id that is none is not found', async () => {
  assert.equal(await mayOpen(['نابلس'], 'conversation', 'contact:507f1f77bcf86cd799439011'), false);
  assert.equal(await mayOpen(null, 'conversation', 'contact:507f1f77bcf86cd799439011'), true);
  for (const id of ['', undefined, 'no-id', { $ne: null }]) {
    // eslint-disable-next-line no-await-in-loop
    assert.equal(await mayOpen(['نابلس'], 'order', id), false);
  }
  await assert.rejects(mayOpen(['نابلس'], 'something', '507f1f77bcf86cd799439011'), /has no place/);
});

test('the page of a limited member carries his governorates, without what is for the whole platform', () => {
  const permissions = ['orders.view', 'ads.view', 'ads.create', 'settings.maintenance'];
  const page = dashboardAccount({ id: '1', permissions, governorates: ['نابلس'] });
  assert.deepEqual(page.governorates, ['نابلس']);
  assert.deepEqual(page.permissions, ['orders.view', 'ads.view']);
  assert.ok(page.notForHim.includes('ads.create'));
  assert.equal(page.viewPermissions.some((permission) => WHOLE_PLATFORM_PERMISSIONS.includes(permission)), false);
  // Everybody else's page is as it was.
  const before = dashboardAccount({ id: '1', permissions, governorates: [] });
  assert.deepEqual([before.governorates, before.permissions, before.notForHim], [[], permissions, []]);
});
