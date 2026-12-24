// Drivers who take orders outside their governorate: shown in the file and in
// a list, switched off, forbidden with a reason, and what that keeps from them.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const Notification = require('../src/models/Notification');
const Order = require('../src/models/Order');
const StaffActivity = require('../src/models/StaffActivity');
const User = require('../src/models/User');
const crossGovernorate = require('../src/services/crossGovernorate');
const lifecycle = require('../src/services/orderLifecycle');
const { orderResponderFilter } = require('../src/services/orderVisibility');

const AWAY = 'نابلس';
const ON = { enabled: true, batteryConsent: true };
const REASON = 'تأخر على طلبات كثير';

before(() => h.start('outside_governorate'));
beforeEach(h.reset);
after(async () => { await h.settle(); await h.stop(); });

/** A driver who switched it on and is in the other governorate now. */
async function awayDriver() {
  const driver = await h.account('provider');
  assert.equal((await driver.put('/api/users/cross-governorate', ON)).status, 200);
  await User.updateOne({ _id: driver.id }, { $set: { currentGovernorate: AWAY, currentGovernorateAt: new Date() } });
  return { ...driver, file: `/admin/drivers/${driver.id}` };
}
const outsideOf = async (admin, driver) => (await admin.get(`${driver.file}/parts`)).body.outside;
const list = async (admin, query = '') => (await admin.get(`/admin/drivers/outside${query}`)).body;
/** An order picked up in the other governorate, already sent to [drivers]. */
const awayOrder = (customer, drivers) => h.order(customer, {
  crossGovernorate: true, governorate: AWAY, area: AWAY, customerGovernorate: h.GOVERNORATE,
  crossGovernorateDispatchedAt: new Date(), targetProviderIds: drivers.map((driver) => driver.id),
});

test('nothing set: his switch and his orders are as before', async () => {
  const owner = await h.dashboard();
  const driver = await h.account('provider');
  driver.file = `/admin/drivers/${driver.id}`;
  assert.deepEqual(await outsideOf(owner, driver), { on: false, since: null, home: h.GOVERNORATE, now: '', forbidden: null });
  assert.equal((await driver.put('/api/users/cross-governorate', { enabled: true })).body.code, 'CONSENT_REQUIRED');
  assert.deepEqual((await driver.put('/api/users/cross-governorate', ON)).body, { success: true, enabled: true });
  const me = (await driver.get('/api/auth/me')).body.user;
  assert.equal(me.crossGovernorateOptIn, true);
  assert.equal('crossGovernorateForbidden' in me, false);
  assert.deepEqual((await driver.put('/api/users/cross-governorate', { enabled: false })).body, { success: true, enabled: false });
});

test('the team switches it off once; he hears of it and may switch it on again', async () => {
  const admin = await h.dashboard(['drivers.view', 'drivers.restrict']);
  const driver = await awayDriver();
  assert.equal((await outsideOf(admin, driver)).now, AWAY);
  const both = await Promise.all([admin.post(`${driver.file}/outside/off`), admin.post(`${driver.file}/outside/off`)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  assert.equal(await Notification.countDocuments({ userId: driver.id }), 1);
  assert.equal(await User.countDocuments(crossGovernorate.awayDriversFilter(h.GOVERNORATE)), 0);
  assert.equal((await driver.put('/api/users/cross-governorate', ON)).status, 200);
});

test('forbidden: his switch refuses in Arabic with the reason, and every path leaves him out', async () => {
  const admin = await h.dashboard();
  const customer = await h.account('customer');
  const [driver, other] = [await awayDriver(), await awayDriver()];
  const order = await awayOrder(customer, [driver, other]);
  const pending = async (who) => (await who.get('/api/provider/pending-orders')).body.map((o) => String(o._id));
  assert.deepEqual(await pending(driver), [String(order._id)]);
  const { offer } = await lifecycle.submitOffer({ orderId: order._id, providerId: driver.id, price: 30, estimatedTime: 20 });

  assert.equal((await admin.put(`${driver.file}/outside/ban`, { reason: ' ' })).status, 400);
  assert.equal((await admin.put(`${driver.file}/outside/ban`, { reason: REASON })).status, 200);
  assert.equal((await admin.put(`${driver.file}/outside/ban`, { reason: 'سبب ثاني' })).status, 409);

  const refused = await driver.put('/api/users/cross-governorate', ON);
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, new RegExp(`ممنوع.*${REASON}`));
  assert.deepEqual([refused.body.message, refused.body.enabled], [refused.body.error, false]);
  const me = (await driver.get('/api/auth/me')).body.user;
  assert.deepEqual([me.crossGovernorateOptIn, me.crossGovernorateForbidden], [false, REASON]);
  // Switching off what is off still answers as always.
  assert.deepEqual((await driver.put('/api/users/cross-governorate', { enabled: false })).body, { success: true, enabled: false });

  // Even were his phone's fields still there, no path finds him.
  await User.updateOne({ _id: driver.id }, { $set: { crossGovernorateOptIn: true, currentGovernorate: AWAY, currentGovernorateAt: new Date() } });
  const sent = (await Order.findById(order._id).lean());
  assert.deepEqual((await crossGovernorate.chooseTargets(sent)).map(String), [String(other.id)]);
  assert.deepEqual((await User.find(orderResponderFilter(sent)).distinct('_id')).map(String), [String(other.id)]);
  assert.equal((await crossGovernorate.awayDriversSummary(h.GOVERNORATE)).awayTotal, 1);
  assert.deepEqual(await pending(driver), []);
  assert.equal((await driver.get(`/api/orders/${order._id}`)).status, 403);
  await assert.rejects(lifecycle.acceptOffer({
    offerId: offer._id, customerId: customer.id, commissionConfig: h.COMMISSION, insuranceFee: 0,
  }), { code: 'PROVIDER_UNAVAILABLE' });
  assert.equal((await User.findById(driver.id).lean()).blockedUntil ?? null, null, 'and he is not held by it');

  // Sent to every driver of the governorate it is picked up in: at home there.
  const local = await h.account('provider', { governorate: AWAY, area: AWAY, outsideBan: { at: new Date(), reason: REASON } });
  await Order.updateOne({ _id: order._id }, { $set: { sentWider: true }, $addToSet: { targetProviderIds: local.id } });
  assert.deepEqual(await pending(local), [String(order._id)]);
});

test('the owner\'s own words: he reads them with the reason in them', async () => {
  const owner = await h.dashboard();
  const driver = await awayDriver();
  const save = (body) => owner.put('/admin/texts/notices/outside_forbidden', { title: 'محافظتك بس', body, version: 0 });
  assert.equal((await save('ممنوع')).status, 400, 'the reason stays');
  assert.equal((await save('اشتغل بمحافظتك. {السبب_بجملة}')).status, 200);
  assert.equal((await owner.put(`${driver.file}/outside/ban`, { reason: REASON })).status, 200);
  const [note] = await h.notesTo(driver);
  assert.equal(note.title, 'محافظتك بس');
  assert.match(note.body, new RegExp(`^اشتغل بمحافظتك\\. .*${REASON}`));
});

test('the team may still choose him for such an order, and is told', async () => {
  const admin = await h.dashboard();
  const [customer, driver] = [await h.account('customer'), await awayDriver()];
  await admin.put(`${driver.file}/outside/ban`, { reason: REASON });
  const order = await awayOrder(customer, []);
  const { drivers } = (await admin.get(`/admin/orders/${order._id}/drivers?q=${driver.publicId}`)).body;
  assert.deepEqual(drivers[0].blockers, []);
  assert.ok(drivers[0].warnings.includes(`ممنوع يشتغل برّا محافظته: ${REASON}`));
  const body = { driverId: String(driver.id), price: 25, estimatedTime: 20, currentDriverId: '' };
  assert.equal((await admin.post(`/admin/orders/${order._id}/driver/assign`, body)).status, 409);
  assert.equal((await admin.post(`/admin/orders/${order._id}/driver/assign`, { ...body, force: true })).status, 200);
  assert.equal(String((await Order.findById(order._id).lean()).providerId), String(driver.id));
});

test('allowed again: he hears of it, and it stays off until he switches it on', async () => {
  const admin = await h.dashboard();
  const driver = await awayDriver();
  await admin.put(`${driver.file}/outside/ban`, { reason: REASON });
  assert.equal((await admin.del(`${driver.file}/outside/ban`)).status, 200);
  assert.equal((await admin.del(`${driver.file}/outside/ban`)).status, 409);
  assert.equal((await outsideOf(admin, driver)).on, false);
  assert.equal((await driver.put('/api/users/cross-governorate', ON)).body.enabled, true);
  await h.settle();
  const log = await StaffActivity.find({ action: /برّا محافظته/ }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(log.filter((line) => line.changes?.length).map((line) => `${line.changes[0].from}>${line.changes[0].to}`), ['مسموح>ممنوع', 'ممنوع>مسموح']);
});

test('the lists: who has it on, who is forbidden, found by ID; and what staff may do', async () => {
  const owner = await h.dashboard();
  const [on, forbidden] = [await awayDriver(), await awayDriver()];
  await h.account('provider');
  await owner.put(`${forbidden.file}/outside/ban`, { reason: REASON });
  const now = await list(owner);
  assert.deepEqual([now.rows.map((row) => row.id), now.counts], [[String(on.id)], { on: 1, forbidden: 1 }]);
  const kept = await list(owner, '?list=forbidden');
  assert.deepEqual([kept.rows[0].id, kept.rows[0].forbidden.reason], [String(forbidden.id), REASON]);
  assert.equal((await list(owner, `?search=${on.publicId}`)).total, 1);
  assert.equal((await list(owner, `?search=${forbidden.publicId}`)).total, 0);

  const viewer = await h.dashboard(['drivers.view']);
  assert.equal((await list(viewer)).total, 1);
  for (const res of [
    await viewer.post(`${on.file}/outside/off`), await viewer.put(`${on.file}/outside/ban`, { reason: REASON }), await viewer.del(`${forbidden.file}/outside/ban`),
  ]) assert.deepEqual([res.status, res.body.requestable], [403, true]);
  const none = await h.dashboard(['users.view']);
  assert.equal((await none.get('/admin/drivers/outside')).status, 403);
  const customer = await h.account('customer');
  assert.equal((await owner.put(`/admin/drivers/${customer.id}/outside/ban`, { reason: REASON })).status, 404);
});

test('forbidden after his offer: the customer does not see it, and a new price says why', async () => {
  const admin = await h.dashboard();
  const customer = await h.account('customer');
  const [driver, other] = [await awayDriver(), await awayDriver()];
  const order = await awayOrder(customer, [driver, other]);
  const offers = [];
  for (const who of [driver, other]) offers.push((await lifecycle.submitOffer({ orderId: order._id, providerId: who.id, price: 30, estimatedTime: 20 })).offer);
  const shown = async () => (await customer.get(`/api/offers/order/${order._id}`)).body;
  const counted = async () => (await customer.get('/api/orders')).body.find((each) => String(each._id) === String(order._id)).offersCount;
  assert.deepEqual([(await shown()).length, await counted()], [2, 2]);
  await admin.put(`${driver.file}/outside/ban`, { reason: REASON });
  const left = await shown();
  assert.deepEqual([left.map((offer) => String(offer.providerId._id)), await counted()], [[String(other.id)], 1]);
  const price = await driver.put(`/api/offers/${offers[0]._id}/price`, { price: 25 });
  assert.deepEqual([price.status, price.body.code], [409, 'OUTSIDE_FORBIDDEN']);
  assert.match(price.body.error, new RegExp(REASON));
  // Allowed again: it is there as it was, and says nothing of all this.
  await admin.del(`${driver.file}/outside/ban`);
  const again = await shown();
  assert.equal(again.length, 2);
  assert.doesNotMatch(JSON.stringify(again), /outsideBan/);
});

test('an older app only says it did not save: a notice tells him why, not at every press', async () => {
  const admin = await h.dashboard();
  const driver = await awayDriver();
  await admin.put(`${driver.file}/outside/ban`, { reason: REASON });
  const before = (await h.notesTo(driver)).length;
  await Promise.all([1, 2, 3].map(() => driver.put('/api/users/cross-governorate', ON)));
  const notes = await h.notesTo(driver);
  assert.equal(notes.length, before + 1);
  assert.match(notes.at(-1).body, new RegExp(REASON));
  await User.updateOne({ _id: driver.id }, { $set: { 'outsideBan.toldAt': new Date(Date.now() - 11 * 60 * 1000) } });
  await driver.put('/api/users/cross-governorate', ON);
  assert.equal((await h.notesTo(driver)).length, before + 2);
});
