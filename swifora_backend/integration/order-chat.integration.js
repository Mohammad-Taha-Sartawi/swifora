// The customer and the driver of an order can chat in the order's page,
// with text and pictures: it opens when the offer is accepted, only between
// the two of them, and can be read but not written once the order is
// closed. A new driver does not see the chat with an earlier one. Messages
// and pictures are kept a year; the team reads them in the order's details.
// Real HTTP, real lifecycle service, in-memory MongoDB replica set.
const { after, afterEach, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-order-chat';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-order-chat';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-order-chat';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Offer = require('../src/models/Offer');
const PushToken = require('../src/models/PushToken');
const OrderChatMessage = require('../src/models/OrderChatMessage');
const OrderChatImage = require('../src/models/OrderChatImage');
const lifecycle = require('../src/services/orderLifecycle');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');

const PASSWORD = 'Cedar!River2026#Strong';
const AREA = 'Al-Bireh';
const GOVERNORATE = 'رام الله والبيرة';
const COMMISSION = { mode: 'fixed', value: 2 };
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
// The smallest valid PNG header, enough to be recognised as a picture.
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 1),
]);

let replSet;
let app;
let ip = 0;
const from = () => { ip += 1; return `198.51.103.${ip}`; };
const emitted = [];
const pushes = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_order_chat'));
  await Promise.all([
    User.createIndexes(), Order.createIndexes(), Offer.createIndexes(),
    OrderChatMessage.createIndexes(), OrderChatImage.createIndexes(),
  ]);
  setMessagingClientForTesting({
    async sendEachForMulticast(message) {
      pushes.push(message);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', {
    to: (room) => ({ emit: (event, data) => emitted.push({ room, event, data }) }),
    in: () => ({ disconnectSockets: () => {} }),
    sockets: { adapter: { rooms: new Map() } },
  });
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/order-chat', require('../src/routes/orderChat'));
  // The dashboard's order routes, without the admin session in front.
  // The owner: reading a chat is a permission of its own (orders.chat).
  app.use('/admin/orders', (req, res, next) => { req.adminUser = { id: 'owner', isOwner: true, permissions: [] }; next(); }, require('../src/routes/adminOrders'));
});

afterEach(async () => {
  emitted.length = 0;
  pushes.length = 0;
  await Promise.all([
    User.deleteMany({}), Order.deleteMany({}), Offer.deleteMany({}), PushToken.deleteMany({}),
    OrderChatMessage.deleteMany({}), OrderChatImage.deleteMany({}),
  ]);
});

after(async () => {
  setMessagingClientForTesting(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

let n = 0;
async function account(role) {
  n += 1;
  const email = `${role}${n}@example.test`;
  const user = await User.create({
    fullName: `${role} ${n}`,
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    area: AREA,
    governorate: GOVERNORATE,
    publicId: String(63000 + n),
    phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'], isAvailable: true } : {}),
  });
  await PushToken.create({ userId: user._id, token: `device-${n}`, platform: 'android' });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { id: user._id, device: `device-${n}`, as };
}

async function newOrder(customer) {
  const order = await Order.create({
    customerId: customer.id,
    type: 'product',
    description: 'Bread',
    phone: '0590000011',
    location: 'Main street',
    area: AREA,
    governorate: GOVERNORATE,
    status: 'pending',
  });
  return order._id;
}

async function accept(customer, driver, orderId) {
  const { offer } = await lifecycle.submitOffer({ orderId, providerId: driver.id, price: 20, estimatedTime: 15 });
  await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: COMMISSION });
}

const say = (user, orderId, text) => user.as(request(app).post(`/api/order-chat/${orderId}/messages`)).field('text', text);
const read = (user, orderId) => user.as(request(app).get(`/api/order-chat/${orderId}`));
// Pushes go out after the reply: wait for the one to [device].
async function pushTo(device, match = () => true) {
  for (let i = 0; i < 50; i += 1) {
    const found = pushes.find((p) => p.tokens.includes(device) && match(p));
    if (found) return found;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  return undefined;
}
const summary = async (user) => (await user.as(request(app).get('/api/order-chat/summary')).expect(200)).body;

test('opens on acceptance, only between the customer and that driver', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const rival = await account('provider');
  const stranger = await account('customer');
  const orderId = await newOrder(customer);
  const { offer } = await lifecycle.submitOffer({ orderId, providerId: driver.id, price: 20, estimatedTime: 15 });

  // Not while offers are open: no private talk before the choice.
  assert.equal((await read(customer, orderId).expect(404)).body.code, 'CHAT_NOT_AVAILABLE');
  await say(driver, orderId, 'hello').expect(404);

  await lifecycle.acceptOffer({ offerId: offer._id, customerId: customer.id, commissionConfig: COMMISSION });

  const sent = await say(driver, orderId, 'الخبز غير متوفر، هل تريد كعكاً بدلاً منه؟').expect(201);
  assert.equal(sent.body.sender, 'provider');
  // The customer is told live and by push, with the order to open.
  assert.ok(emitted.some((e) => e.room === `user:${customer.id}` && e.event === 'order_chat_message'
    && e.data.orderId === String(orderId)));
  const push = await pushTo(customer.device);
  assert.equal(push.data.type, 'order_chat');
  assert.equal(push.data.orderId, String(orderId));
  assert.equal(push.notification.title, 'رسالة من السائق');

  await say(customer, orderId, 'نعم، لا مشكلة').expect(201);
  assert.deepEqual(await summary(driver), { [String(orderId)]: { total: 2, unread: 1 } });

  const chat = (await read(driver, orderId).expect(200)).body;
  assert.equal(chat.open, true);
  assert.equal(chat.role, 'provider');
  assert.deepEqual(chat.messages.map((m) => m.sender), ['provider', 'customer']);
  assert.deepEqual(await summary(driver), { [String(orderId)]: { total: 2, unread: 0 } }, 'reading clears it');

  for (const outsider of [rival, stranger]) {
    await read(outsider, orderId).expect(404);
    await say(outsider, orderId, 'hi').expect(404);
  }
  assert.deepEqual(await summary(rival), {});

  const stored = await OrderChatMessage.findOne({ orderId }).lean();
  const kept = stored.expiresAt - stored.createdAt;
  assert.ok(Math.abs(kept - YEAR_MS) < 2 * 24 * 60 * 60 * 1000, 'kept a year');
});

test('pictures: only real pictures, up to 3 MB, seen by the two sides only', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const rival = await account('provider');
  const orderId = await newOrder(customer);
  await accept(customer, driver, orderId);

  const sent = await driver.as(request(app).post(`/api/order-chat/${orderId}/messages`))
    .attach('image', PNG, { filename: 'shelf.png', contentType: 'image/png' })
    .expect(201);
  assert.ok(sent.body.imageId);
  assert.equal(sent.body.text, '');
  assert.ok(await pushTo(customer.device, (p) => p.notification.body === '📷 صورة'));

  const image = await customer.as(request(app).get(`/api/order-chat/${orderId}/images/${sent.body.imageId}`))
    .buffer(true).parse((res, done) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    })
    .expect(200);
  assert.equal(image.headers['content-type'], 'image/png');
  assert.equal(image.headers['x-content-type-options'], 'nosniff');
  assert.ok(Buffer.compare(image.body, PNG) === 0);
  await rival.as(request(app).get(`/api/order-chat/${orderId}/images/${sent.body.imageId}`)).expect(404);

  const fake = await driver.as(request(app).post(`/api/order-chat/${orderId}/messages`))
    .attach('image', Buffer.from('<script>alert(1)</script>'), { filename: 'x.png', contentType: 'image/png' })
    .expect(400);
  assert.equal(fake.body.code, 'IMAGE_INVALID');

  const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024, 1)]);
  const tooBig = await driver.as(request(app).post(`/api/order-chat/${orderId}/messages`))
    .attach('image', big, { filename: 'big.png', contentType: 'image/png' })
    .expect(413);
  assert.equal(tooBig.body.code, 'IMAGE_TOO_LARGE');

  const empty = await driver.as(request(app).post(`/api/order-chat/${orderId}/messages`)).field('text', '   ').expect(400);
  assert.equal(empty.body.code, 'MESSAGE_REQUIRED');
  assert.equal(await OrderChatImage.countDocuments({}), 1);
});

test('once the order is closed it can be read but not written', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const orderId = await newOrder(customer);
  await accept(customer, driver, orderId);
  await lifecycle.transitionOrder({ orderId, providerId: driver.id, from: 'accepted', to: 'fulfilling' });
  await say(driver, orderId, 'وصلت').expect(201);
  await Order.updateOne({ _id: orderId }, { $set: { status: 'completed', completedAt: new Date() } });

  const closed = await say(customer, orderId, 'شكراً').expect(409);
  assert.equal(closed.body.code, 'CHAT_CLOSED');
  const chat = (await read(customer, orderId).expect(200)).body;
  assert.equal(chat.open, false);
  assert.equal(chat.messages.length, 1);
  assert.deepEqual(await summary(customer), { [String(orderId)]: { total: 1, unread: 0 } });
});

test('a new driver starts a new chat; the team sees all of it', async () => {
  const customer = await account('customer');
  const first = await account('provider');
  const second = await account('provider');
  const orderId = await newOrder(customer);
  await accept(customer, first, orderId);
  await say(first, orderId, 'first driver here').expect(201);
  const picture = await first.as(request(app).post(`/api/order-chat/${orderId}/messages`))
    .attach('image', PNG, { filename: 'p.png', contentType: 'image/png' }).expect(201);

  // The first driver gives the order back; the second takes it.
  await Order.updateOne({ _id: orderId }, { $set: { status: 'pending', providerId: null, price: 0 } });
  await Offer.deleteMany({ orderId });
  await read(first, orderId).expect(404);
  await accept(customer, second, orderId);

  assert.deepEqual((await read(second, orderId).expect(200)).body.messages, []);
  assert.deepEqual((await read(customer, orderId).expect(200)).body.messages, []);
  await second.as(request(app).get(`/api/order-chat/${orderId}/images/${picture.body.imageId}`)).expect(404);
  await say(second, orderId, 'second driver here').expect(201);
  assert.deepEqual(await summary(customer), { [String(orderId)]: { total: 1, unread: 1 } });

  const details = (await request(app).get(`/admin/orders/${orderId}`).expect(200)).body;
  assert.deepEqual(details.chat.map((m) => m.text), ['first driver here', '', 'second driver here']);
  assert.equal(details.chat[0].providerId.publicId, (await User.findById(first.id).lean()).publicId);
  const adminPicture = await request(app).get(`/admin/orders/${orderId}/chat-images/${picture.body.imageId}`).expect(200);
  assert.equal(adminPicture.headers['content-type'], 'image/png');
  await request(app).get(`/admin/orders/${new mongoose.Types.ObjectId()}/chat-images/${picture.body.imageId}`).expect(404);
});
