// A person's file in the dashboard: how he reaches his account, one thing
// stopped for him without freezing him, and signing him out of every phone.
// Real sign-ins and routes, in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const h = require('./orderWindowHarness');
const ChatMessage = require('../src/models/ChatMessage');
const Notification = require('../src/models/Notification');
const Order = require('../src/models/Order');
const PushToken = require('../src/models/PushToken');
const StaffActivity = require('../src/models/StaffActivity');
const User = require('../src/models/User');
const { formatDateTime } = require('../src/services/displayTime');
const push = require('../src/services/pushNotifications');
const { phoneRegistered } = require('../src/services/pushResults');

const DAY = 24 * 60 * 60 * 1000;
const closed = [];

before(async () => {
  await h.start('swifora_account_access');
  await PushToken.createIndexes();
  h.world.app.use('/api/order-chat', require('../src/routes/orderChat'));
  h.world.app.use('/api/store-order-chat', require('../src/routes/storeOrderChat'));
  h.world.app.use('/api/chat', require('../src/routes/chat'));
  const io = h.world.app.get('io');
  h.world.app.set('io', { ...io, in: (room) => ({ ...io.in(room), disconnectSockets: () => closed.push(room) }) });
});
beforeEach(async () => { closed.length = 0; await h.reset(); });
after(async () => { push.setMessagingClientForTesting(null); await h.settle(); await h.stop(); });

const read = (person) => User.findById(person.id).lean();
const files = { provider: 'drivers', customer: 'users', store: 'stores' };
const fileOf = (role, person) => `/admin/${files[role]}/${person.storeId || person.id}`;
const person = async (role, extra) => (role === 'store' ? h.store() : h.account(role, extra));

/** An order [driver] has with him for [customer]. */
async function running() {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer);
  await h.accept(_id, customer, driver);
  return { customer, driver, orderId: String(_id) };
}

// ------------------------------------------------------------------
// «تطبيقه وإشعاراته»
// ------------------------------------------------------------------
test('the file says his app, how he signs in and whether notifications reach him; no token, no secret', async () => {
  const admin = await h.dashboard();
  await PushToken.create({ userId: (await h.account('customer')).id, token: 'other-phone-token', platform: 'android', appBuild: 3202 });
  for (const role of Object.keys(files)) {
    const who = await person(role);
    const bare = (await admin.get(`${fileOf(role, who)}/access`).expect(200)).body;
    assert.deepEqual([bare.app.state, bare.push.state, bare.signedOut, bare.stops], ['unknown', 'none', null, { chat: null, rating: null }], role);
    await User.updateOne({ _id: who.id }, { $set: { googleId: `google-secret-${role}` } });
    await PushToken.create({ userId: who.id, token: `secret-token-${role}`, platform: 'android', appBuild: 3100 });
    const res = await admin.get(`${fileOf(role, who)}/access`).expect(200);
    assert.deepEqual([res.body.app.state, res.body.app.build, res.body.app.newest], ['old', 3100, 3202]);
    assert.deepEqual([res.body.signIn.google, res.body.signIn.apple, res.body.push.state], [true, false, 'registered']);
    assert.doesNotMatch(res.text, /secret/);
  }
  const nobody = '60a000000000000000000000';
  for (const kind of Object.values(files)) assert.equal((await admin.get(`/admin/${kind}/${nobody}/access`)).status, 404);
  const customer = await h.account('customer');
  assert.equal((await admin.get(`/admin/drivers/${customer.id}/access`)).status, 404, 'another kind of account');
});

test('what became of the last notification is kept per phone, and a dead address on the account', async () => {
  const [admin, driver] = [await h.dashboard(), await h.account('provider')];
  await PushToken.create({ userId: driver.id, token: 'phone-a', platform: 'android', appBuild: 3202 });
  const before = (await PushToken.findOne({ token: 'phone-a' }).lean()).updatedAt;
  const state = async () => (await admin.get(`${fileOf('provider', driver)}/access`).expect(200)).body.push.state;
  const send = async (response) => {
    push.setMessagingClientForTesting({ sendEachForMulticast: async (message) => ({ responses: message.tokens.map(() => response) }) });
    await push.sendPushToTokens(['phone-a'], { title: 'تجربة', body: 'نص' });
    await h.settle();
  };
  await send({ success: true });
  assert.equal(await state(), 'ok');
  await send({ success: false, error: { code: 'messaging/internal-error' } });
  assert.equal(await state(), 'failed');
  await send({ success: true });
  assert.equal(await state(), 'ok', 'one success after a failure is written at once');
  assert.equal((await PushToken.findOne({ token: 'phone-a' }).lean()).updatedAt.getTime(), before.getTime(), 'when its app was last here stays');
  await send({ success: false, error: { code: 'messaging/registration-token-not-registered' } });
  assert.equal(await PushToken.countDocuments({ userId: driver.id }), 0);
  assert.equal(await state(), 'dropped');
  await driver.post('/api/users/push-token', { token: 'phone-b-'.repeat(8), platform: 'android', appBuild: 3202 }).expect(200);
  assert.equal(await state(), 'registered');
  assert.equal((await read(driver)).pushDroppedAt, null);
  push.setMessagingClientForTesting(null);
});

// ------------------------------------------------------------------
// «منع من إشي واحد»
// ------------------------------------------------------------------
test('the chat of his orders stopped: both kinds of chat, not reading, not support, not the other side', async () => {
  const admin = await h.dashboard();
  const { customer, driver, orderId } = await running();
  const say = (who, text = 'مرحبا') => who.post(`/api/order-chat/${orderId}/messages`, { text });
  await say(driver).expect(201);

  const url = `${fileOf('provider', driver)}/stops/chat`;
  const done = await admin.put(url, { stopped: true, reason: 'كلام غير لائق', days: 3, seen: '' }).expect(200);
  const { until } = (await read(driver)).partialStops.chat;
  assert.ok(Math.abs(until - Date.now() - 3 * DAY) < 60000);
  assert.ok(done.body.message.includes(`لحد ${formatDateTime(until)}`));

  const refused = await say(driver);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, 'CHAT_STOPPED');
  assert.match(refused.body.message, /^المحادثة بالطلبات موقوفة عنك لحد .* السبب: كلام غير لائق\./);
  const picture = await driver.form(`/api/order-chat/${orderId}/messages`, {}, Buffer.from('x'));
  assert.equal(picture.status, 403, 'a picture is chat too');
  assert.equal((await driver.get(`/api/order-chat/${orderId}`).expect(200)).body.messages.length, 1, 'he still reads');
  await say(customer, 'وينك؟').expect(201);
  assert.ok((await h.notesTo(customer)).every((note) => !/موقوفة/.test(note.body)), 'the other side is told nothing');
  await driver.put(`/api/orders/${orderId}/fulfilling`).expect(200);
  const support = await driver.post('/api/chat/send', { text: 'ليش؟' });
  assert.ok(support.status < 300, support.text);
  assert.equal(await ChatMessage.countDocuments({ sender: 'user' }), 1);

  // One notice of why; the file shows it; he is not frozen.
  const notes = (await h.notesTo(driver)).filter((note) => note.title === 'وقفت عنك المحادثة');
  assert.equal(notes.length, 1);
  const file = (await admin.get(`${fileOf('provider', driver)}/access`)).body.stops;
  assert.deepEqual([file.chat.on, file.chat.reason, file.chat.by, file.rating], [true, 'كلام غير لائق', 'صاحب المنصة', null]);
  assert.equal((await read(driver)).status, 'active');

  // Its days over: at that minute, with nothing to run.
  await User.updateOne({ _id: driver.id }, { $set: { 'partialStops.chat.until': new Date(Date.now() - 1000) } });
  await say(driver).expect(201);
  assert.equal((await admin.put(url, { stopped: false, seen: file.chat.at })).status, 409, 'over already: no second notice');

  // A store and its customer, in the store order's chat.
  const shop = await h.store();
  const buyer = await h.account('customer');
  const { storeOrderId } = await h.readyStoreOrder(buyer, shop);
  await admin.put(`${fileOf('store', shop)}/stops/chat`, { stopped: true, reason: 'رسائل مزعجة', seen: '' }).expect(200);
  const fromShop = await shop.post(`/api/store-order-chat/${storeOrderId}/messages`, { text: 'أهلا' });
  assert.deepEqual([fromShop.status, fromShop.body.code], [403, 'CHAT_STOPPED']);
  assert.notEqual((await buyer.post(`/api/store-order-chat/${storeOrderId}/messages`, { text: 'أهلا' })).body.code, 'CHAT_STOPPED');
});

test('the ratings stopped: the driver\'s and the customer\'s, and the order goes on', async () => {
  const admin = await h.dashboard();
  const { customer, driver, orderId } = await running();
  await Order.updateOne({ _id: orderId }, { $set: { status: 'completed', completedAt: new Date() } });
  await admin.put(`${fileOf('customer', customer)}/stops/rating`, { stopped: true, reason: 'تقييمات مش صحيحة', days: '', seen: '' }).expect(200);
  const mine = await customer.post(`/api/orders/${orderId}/rating`, { rating: 1, comment: 'سيء' });
  assert.deepEqual([mine.status, mine.body.code], [403, 'RATING_STOPPED']);
  assert.match(mine.body.error, /^التقييم موقوف عنك\. السبب/);
  const ofStore = await customer.post('/api/store-orders/60a000000000000000000000/rating', { rating: 1 });
  assert.equal(ofStore.body.code, 'RATING_STOPPED');
  const his = await driver.post(`/api/orders/${orderId}/customer-rating`, { rating: 5 });
  assert.notEqual(his.body.code, 'RATING_STOPPED', 'the other one rates as before');
  await admin.put(`${fileOf('provider', driver)}/stops/rating`, { stopped: true, reason: 'تقييمات للانتقام', seen: '' }).expect(200);
  assert.equal((await driver.post(`/api/orders/${orderId}/customer-rating`, { rating: 1 })).body.code, 'RATING_STOPPED');
  // Everything else is open.
  await customer.get('/api/notifications').expect(200);
  await h.order(customer);
});

test('wrong input, an old screen, a double press, giving back, and one notice each', async () => {
  const [admin, driver] = [await h.dashboard(), await h.account('provider')];
  const url = `${fileOf('provider', driver)}/stops/chat`;
  for (const body of [
    { reason: 'سبب', seen: '' },
    { stopped: 'yes', reason: 'سبب', seen: '' },
    { stopped: true, reason: '', seen: '' },
    { stopped: true, reason: 'ab', seen: '' },
    { stopped: true, reason: { $gt: '' }, seen: '' },
    { stopped: true, reason: 'س'.repeat(301), seen: '' },
    { stopped: true, reason: 'سبب', days: 0, seen: '' },
    { stopped: true, reason: 'سبب', days: 366, seen: '' },
    { stopped: true, reason: 'سبب', days: 'كثير', seen: '' },
    { stopped: true, reason: 'سبب', seen: { $ne: null } },
    { stopped: true, reason: 'سبب', seen: 'مبارح' },
  ]) {
    const res = await admin.put(url, body);
    assert.equal(res.status, 400, `${JSON.stringify(body)} ${res.text}`);
  }
  assert.equal((await read(driver)).partialStops, undefined, 'nothing was stopped');
  assert.equal((await admin.put(`${fileOf('provider', driver)}/stops/orders`, { stopped: true, reason: 'سبب', seen: '' })).status >= 400, true);

  const press = () => admin.put(url, { stopped: true, reason: 'رسائل مزعجة', seen: '' });
  const pressed = await Promise.all([press(), press()]);
  assert.deepEqual(pressed.map((res) => res.status).sort(), [200, 409]);
  assert.match(pressed.find((res) => res.status === 200).body.message, /^المحادثة صارت ممنوعة لحد ما نرجّعه: السائق /);
  const at = (await read(driver)).partialStops.chat.at.toISOString();
  await admin.put(url, { stopped: true, reason: 'سبب جديد', days: 5, seen: at }).expect(200);
  assert.equal((await admin.put(url, { stopped: false, seen: at })).status, 409, 'a colleague changed it');
  const now = (await read(driver)).partialStops.chat.at.toISOString();
  const back = () => admin.put(url, { stopped: false, seen: now });
  assert.deepEqual((await Promise.all([back(), back()])).map((res) => res.status).sort(), [200, 409]);
  assert.equal((await read(driver)).partialStops?.chat, undefined);
  const notes = await h.notesTo(driver);
  assert.equal(notes.filter((note) => note.title === 'رجعت لك المحادثة').length, 1);
  assert.ok(notes.filter((note) => note.title === 'وقفت عنك المحادثة').every((note) => note.read && !note.pinned), 'the old ones are over');

});

test('without its own permission: refused, and may ask the owner; the view sees the state', async () => {
  const driver = await h.account('provider');
  const viewer = await h.dashboard(['drivers.view', 'drivers.status']);
  await viewer.get(`${fileOf('provider', driver)}/access`).expect(200);
  for (const [method, path, body] of [['put', 'stops/chat', { stopped: true, reason: 'سبب', seen: '' }], ['post', 'sign-out', { seen: '' }]]) {
    const res = await viewer[method](`${fileOf('provider', driver)}/${path}`, body);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ADMIN_PERMISSION_DENIED');
    assert.equal(res.body.requestable, true, res.text);
  }
  assert.equal((await (await h.dashboard(['users.view'])).get(`${fileOf('provider', driver)}/access`)).status, 403);
  const may = await h.dashboard(['drivers.view', 'drivers.restrict', 'drivers.signOut']);
  await may.put(`${fileOf('provider', driver)}/stops/chat`, { stopped: true, reason: 'كلام غير لائق', seen: '' }).expect(200);
  await may.post(`${fileOf('provider', driver)}/sign-out`, { seen: '' }).expect(200);
  await h.settle();
  const log = await StaffActivity.find({ actorIsOwner: false, success: true }).lean();
  const stop = log.find((entry) => entry.changes?.some((change) => change.label === 'المحادثة'));
  assert.ok(stop, JSON.stringify(log.map((entry) => [entry.action, entry.changes])));
  assert.match(JSON.stringify(stop), /كلام غير لائق/);
  assert.doesNotMatch(JSON.stringify(log), /sessionVersion|signedOutAt|partialStops/);
});

// ------------------------------------------------------------------
// «خرّجه من كل أجهزته»
// ------------------------------------------------------------------
test('out of every phone at once, not frozen, and he signs in again as usual', async () => {
  const admin = await h.dashboard();
  for (const role of Object.keys(files)) {
    const who = await person(role);
    const user = await read(who);
    await PushToken.create({ userId: who.id, token: `phone-${role}`, platform: 'ios', appBuild: 9 });
    const press = () => admin.post(`${fileOf(role, who)}/sign-out`, { seen: '' });
    assert.deepEqual((await Promise.all([press(), press()])).map((res) => res.status).sort(), [200, 409], role);
    assert.ok([401, 403].includes((await who.get('/api/notifications')).status), 'the old phone is out');
    assert.equal(await PushToken.countDocuments({ userId: who.id }), 0);
    assert.ok(closed.includes(`user:${who.id}`));
    const after = await read(who);
    assert.deepEqual([after.status, after.isAvailable, after.password], ['active', user.isAvailable, user.password]);
    const login = await request(h.world.app).post('/api/auth/login').set('X-Forwarded-For', '203.0.113.7')
      .send({ email: user.email, password: 'Cedar!River2026#Strong', role });
    assert.equal(login.status, 200, login.text);
    await request(h.world.app).get('/api/notifications').set('Authorization', `Bearer ${login.body.token}`).expect(200);
    const line = (await admin.get(`${fileOf(role, who)}/access`)).body.signedOut;
    assert.deepEqual([line.by, line.at], ['صاحب المنصة', after.signedOutAt.toISOString()]);
    await admin.post(`${fileOf(role, who)}/sign-out`, { seen: line.at }).expect(200);
  }
});

test('a phone that registers itself at the moment its session ends stays forgotten', async () => {
  const [admin, driver, customer] = [await h.dashboard(), await h.account('provider'), await h.account('customer')];
  const token = 'lost-phone-'.repeat(4);
  // Its request was let in; the team signs him out; only then is it kept.
  const letIn = await read(driver);
  await admin.post(`${fileOf('provider', driver)}/sign-out`, { seen: '' }).expect(200);
  await PushToken.create({ userId: driver.id, token, platform: 'android', appBuild: 3202 });
  await phoneRegistered(letIn, token);
  assert.equal(await PushToken.countDocuments({ userId: driver.id }), 0);

  // One phone that goes from one account to another: his file says nothing of the first one's.
  await PushToken.create({ userId: driver.id, token, platform: 'android', appBuild: 3202, lastFailedAt: new Date(), lastSentAt: new Date(0) });
  const register = () => customer.post('/api/users/push-token', { token, platform: 'android', appBuild: 3202 }).expect(200);
  const push = async () => (await admin.get(`${fileOf('customer', customer)}/access`).expect(200)).body.push.state;
  await register();
  assert.equal(await push(), 'registered');
  await PushToken.updateOne({ token }, { $set: { lastSentAt: new Date() } });
  await register();
  assert.equal(await push(), 'ok', 'the same account again: what was noted stays');
});

test('a driver with an order: said first, and the order is not touched', async () => {
  const admin = await h.dashboard();
  const { driver, orderId } = await running();
  const url = `${fileOf('provider', driver)}/sign-out`;
  assert.equal((await admin.get(`${fileOf('provider', driver)}/access`)).body.runningOrders, 1);
  const refused = await admin.post(url, { seen: '' });
  assert.deepEqual([refused.status, refused.body.code], [409, 'DRIVER_HAS_ORDER']);
  await driver.get('/api/notifications').expect(200);
  const before = await Order.findById(orderId).lean();
  await admin.post(url, { seen: '', force: true }).expect(200);
  const order = await Order.findById(orderId).lean();
  assert.deepEqual([order.status, String(order.providerId)], [before.status, String(driver.id)]);
});

// ------------------------------------------------------------------
// The two texts
// ------------------------------------------------------------------
test('activated by hand: what still stops him is said, not «بشكل طبيعي»', async () => {
  const admin = await h.dashboard();
  const [free, held] = [await h.account('provider'), await h.account('provider')];
  for (const driver of [free, held]) await admin.put(`${fileOf('provider', driver)}/status`, { status: 'blocked' }).expect(200);
  await User.updateOne({ _id: held.id }, {
    $set: { 'commissionBilling.frozenAt': new Date(), licenseExpiresOn: '2020-01-01', partialStops: { chat: { at: new Date(), until: null, reason: 'سبب' } } },
  });
  const said = async (driver) => {
    await admin.put(`${fileOf('provider', driver)}/status`, { status: 'active' }).expect(200);
    return (await h.notesTo(driver)).at(-1).body;
  };
  assert.match(await said(free), /بشكل طبيعي/);
  const text = await said(held);
  assert.doesNotMatch(text, /بشكل طبيعي/);
  assert.match(text, /رخصتك/);
  assert.match(text, /مستحقات/);
  assert.match(text, /المحادثة بالطلبات موقوفة/);
});

test('a store frozen for some days: the answer names the day', async () => {
  const [admin, shop] = [await h.dashboard(), await h.store()];
  const freeze = (body) => admin.put(`${fileOf('store', shop)}/status`, { status: 'blocked', ...body }).expect(200);
  const timed = await freeze({ days: 4 });
  const { frozenUntil } = await read(shop);
  assert.ok(timed.body.message.includes(`لحد ${formatDateTime(frozenUntil)}`), timed.body.message);
  assert.doesNotMatch(timed.body.message, /لحد ما ترجّعه/);
  await admin.put(`${fileOf('store', shop)}/status`, { status: 'active' }).expect(200);
  assert.match((await freeze({})).body.message, /لحد ما ترجّعه/);
});

test('a deleted account cannot be stopped, and is told nothing', async () => {
  const driver = await h.account('provider');
  await User.updateOne({ _id: driver.id }, { $set: { deleted: true } });
  const admin = await h.dashboard();
  assert.equal((await admin.put(`${fileOf('provider', driver)}/stops/chat`, { stopped: true, reason: 'سبب', seen: '' })).status, 404);
  assert.equal(await Notification.countDocuments({ userId: driver.id }), 0);
});
