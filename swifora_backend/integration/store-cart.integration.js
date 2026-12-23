// Orders from an official store's list (owner 2026-12-15): the customer
// sends a cart, priced by the server from the store's list; the store
// confirms it with one tap (a discount if it likes: three round amounts or
// one it types) and starts preparing; or it edits the lines first, and
// above the customer's total the customer agrees again. The commission is
// on the final amount. The real app routes, on a real MongoDB (in-memory
// replica set: "ready" is one transaction).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-cart';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-cart';

const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreCategory = require('../src/models/StoreCategory');
const StoreItem = require('../src/models/StoreItem');
const StoreOrder = require('../src/models/StoreOrder');
const Order = require('../src/models/Order');
const Notification = require('../src/models/Notification');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const AccountActivity = require('../src/models/AccountActivity');
const AppFeature = require('../src/models/AppFeature');
const emptyBody = require('../src/middleware/emptyBody');
const { discountOptions } = require('../src/services/storeCart');

const PASSWORD = 'Olive!Branch2026#Store';
const RAMALLAH = 'رام الله والبيرة';
const MODELS = [User, Store, StoreSection, StoreCategory, StoreItem, StoreOrder, Order, Notification,
  StoreBillingEntry, AccountActivity, AppFeature];

let replSet;
let app;

function fakeIo() {
  const room = () => {
    const target = { except: () => target, emit: () => {}, disconnectSockets: () => {} };
    return target;
  };
  return { to: room, in: room };
}

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_store_cart'));
  await Promise.all(MODELS.map((model) => model.createIndexes()));

  app = express();
  app.set('trust proxy', 'loopback');
  app.set('io', fakeIo());
  app.use(express.json());
  app.use(emptyBody);
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/store-orders', require('../src/routes/storeOrders'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/stores', require('../src/routes/storeCatalog'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (replSet) await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(MODELS.map((model) => model.collection.deleteMany({})));
});

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------
let addressCount = 0;
const from = () => {
  addressCount += 1;
  return `10.9.${Math.floor(addressCount / 250)}.${(addressCount % 250) + 1}`;
};

let accountCount = 0;
async function account(role) {
  accountCount += 1;
  return User.create({
    fullName: `حساب ${accountCount}`,
    email: `${role}${accountCount}@cart.example.test`,
    password: await bcrypt.hash(PASSWORD, 4),
    role,
    status: 'active',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    publicId: String(90000 + accountCount),
    // As a real customer: a number of its own (one number, one account).
    ...(role === 'customer' ? { phoneNumbers: [{ number: `0597${String(100000 + accountCount)}`, primary: true }] } : {}),
  });
}

async function signIn(user) {
  const res = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(res.status, 200, res.text);
  return res.body.token;
}

function asUser(token) {
  const call = (method) => (url, body) => {
    const req = request(app)[method](url).set('Authorization', `Bearer ${token}`).set('X-Forwarded-For', from());
    return body === undefined ? req : req.send(body);
  };
  return { get: call('get'), post: call('post'), put: call('put'), delete: call('delete') };
}

/**
 * An open store on a 10% commission with a list: a shawarma with a
 * required size and optional extras, a drink, and an item that ran out.
 */
async function officialStore() {
  const section = await StoreSection.findOneAndUpdate(
    { name: 'مطاعم' },
    { $setOnInsert: { name: 'مطاعم' } },
    { upsert: true, returnDocument: 'after' },
  );
  const user = await account('store');
  const store = await Store.create({
    userId: user._id,
    name: 'مطعم الزيتون',
    sectionId: section._id,
    phone: '0599123456',
    governorate: RAMALLAH,
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open: true,
    billing: { plan: 'commission', commissionType: 'percent', commissionValue: 10 },
  });
  const token = await signIn(user);
  const shop = asUser(token);
  const category = (await shop.post('/api/stores/me/catalog/categories', { name: 'وجبات' }).expect(201)).body.category;
  const add = async (body) => (await shop.post('/api/stores/me/catalog/items', { categoryId: category.id, ...body }).expect(201)).body.item;
  const shawarma = await add({
    name: 'شاورما دجاج',
    price: 20,
    optionGroups: [
      { name: 'الحجم', min: 1, max: 1, options: [{ name: 'عادي', price: 0 }, { name: 'كبير', price: 5 }] },
      { name: 'إضافات', min: 0, max: 2, options: [{ name: 'جبنة', price: 3 }, { name: 'بطاطا', price: 4 }] },
    ],
  });
  const drink = await add({ name: 'كولا', price: 4, unit: 'علبة' });
  const soldOut = await add({ name: 'فلافل', price: 6 });
  await shop.put(`/api/stores/me/catalog/items/${soldOut.id}/status`, { status: 'sold_out' }).expect(200);
  return { store, user, token, shop, shawarma, drink, soldOut };
}

const optionId = (item, name) => item.optionGroups.flatMap((group) => group.options).find((option) => option.name === name).id;

async function customer() {
  const user = await account('customer');
  return { user, token: await signIn(user) };
}

function order(storeId, items, extra = {}) {
  return {
    storeId: String(storeId),
    items,
    phone: '0599000111',
    location: 'البيرة، شارع القدس',
    ...extra,
  };
}

// ------------------------------------------------------------------

test('the three discount amounts are the round ones just below the total', () => {
  assert.deepEqual(discountOptions(247), [245, 240, 235]);
  assert.deepEqual(discountOptions(245), [240, 235, 230]);
  assert.deepEqual(discountOptions(31.5), [30, 25, 20]);
  // Under 20 ₪, by one shekel.
  assert.deepEqual(discountOptions(17), [16, 15, 14]);
  assert.deepEqual(discountOptions(2), [1]);
  assert.deepEqual(discountOptions(0), []);
});

test('a cart is priced from the store\'s list, and refused when something is off', async () => {
  const { store, shawarma, drink, soldOut } = await officialStore();
  const { token } = await customer();
  const buyer = asUser(token);
  const big = optionId(shawarma, 'كبير');
  const cheese = optionId(shawarma, 'جبنة');
  // Saved as "required" by an older app: optional all the same.
  assert.deepEqual(shawarma.optionGroups.map((group) => group.min), [0, 0]);

  // Each try from another customer (5 orders in 10 minutes each).
  const fresh = async () => asUser((await customer()).token);
  // Sold out, wrong options, another store's item, a bad quantity.
  const soldOutRes = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: soldOut.id, quantity: 1 }])).expect(409);
  assert.equal(soldOutRes.body.code, 'ITEM_UNAVAILABLE');
  assert.equal(soldOutRes.body.itemId, soldOut.id);
  // One size at most (nothing has to be chosen since 2026-12-17).
  const normal = optionId(shawarma, 'عادي');
  const twoSizes = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: shawarma.id, quantity: 1, optionIds: [normal, big] }])).expect(409);
  assert.equal(twoSizes.body.code, 'INVALID_OPTIONS');
  // A drink's id is no option of the shawarma.
  await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: shawarma.id, quantity: 1, optionIds: [big, drink.id] }])).expect(409);
  const other = await officialStore();
  const foreign = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: other.drink.id, quantity: 1 }])).expect(409);
  assert.equal(foreign.body.code, 'ITEM_UNAVAILABLE');
  const zero = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: drink.id, quantity: 0 }])).expect(400);
  assert.equal(zero.body.code, 'INVALID_QUANTITY');
  const empty = await (await fresh()).post('/api/store-orders', order(store._id, [])).expect(400);
  assert.equal(empty.body.code, 'CART_EMPTY');
  // The screen showed an older price.
  const stale = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: drink.id, quantity: 2 }], { seenTotal: 6 })).expect(409);
  assert.equal(stale.body.code, 'PRICES_CHANGED');
  assert.equal(stale.body.total, 8);
  assert.equal(await StoreOrder.countDocuments(), 0);

  // 2 large shawarma with cheese (28 each) and 3 colas: 56 + 12 = 68.
  const placed = await buyer.post('/api/store-orders', order(store._id, [
    { itemId: shawarma.id, quantity: 2, optionIds: [big, cheese], note: 'بدون بصل' },
    { itemId: drink.id, quantity: 3 },
  ], { note: 'الباب الخلفي', seenTotal: 68 })).expect(201);
  const view = placed.body.order;
  assert.equal(view.kind, 'cart');
  assert.equal(view.status, 'pending');
  assert.equal(view.listTotal, 68);
  assert.equal(view.customerTotal, 68);
  assert.equal(view.items.length, 2);
  assert.deepEqual(view.items[0].options.map((option) => option.name), ['كبير', 'جبنة']);
  assert.equal(view.items[0].unitPrice, 28);
  assert.equal(view.items[0].lineTotal, 56);
  assert.equal(view.cartNote, 'الباب الخلفي');
  // The text the driver and older apps read.
  assert.equal(view.description, '2 × شاورما دجاج (كبير، جبنة) — بدون بصل\n3 × كولا\nملاحظة: الباب الخلفي');
  const told = await Notification.findOne({ type: 'store_new_order' }).lean();
  assert.match(told.title, /طلب جديد من قائمتك • 68 ₪/);

  // A later price change does not touch the order sent.
  await other.shop.put(`/api/stores/me/catalog/items/${other.drink.id}`, { price: 9 }).expect(200);
  await StoreItem.updateOne({ _id: drink.id }, { $set: { price: 10 } });
  assert.equal((await StoreOrder.findById(view.id).lean()).listTotal, 68);

  // A free-text order is as before.
  const { token: otherBuyer } = await customer();
  const text = await asUser(otherBuyer).post('/api/store-orders', {
    storeId: String(store._id), description: '2 شاورما', phone: '0599000222', location: 'البيرة',
  }).expect(201);
  assert.equal(text.body.order.kind, 'text');
  assert.equal(text.body.order.items, undefined);
});

test('the store confirms with a discount: straight to preparing, the commission on the final amount', async () => {
  const { store, token: storeToken, drink } = await officialStore();
  const { token } = await customer();
  // 12 colas: 48 ₪.
  const placed = (await asUser(token).post('/api/store-orders', order(store._id, [{ itemId: drink.id, quantity: 12 }])).expect(201)).body.order;
  const shop = asUser(storeToken);

  const list = (await shop.get('/api/store-orders/store?tab=new').expect(200)).body.orders;
  assert.deepEqual(list[0].discountOptions, [45, 40, 35]);
  // Not more than the total, not 0; a total that changed meanwhile.
  assert.equal((await shop.put(`/api/store-orders/store/${placed.id}/confirm`, { goodsPrice: 49 }).expect(400)).body.code, 'INVALID_GOODS_PRICE');
  await shop.put(`/api/store-orders/store/${placed.id}/confirm`, { goodsPrice: 0 }).expect(400);
  assert.equal((await shop.put(`/api/store-orders/store/${placed.id}/confirm`, { goodsPrice: 45, seenTotal: 50 }).expect(409)).body.code, 'CART_CHANGED');

  const confirmed = (await shop.put(`/api/store-orders/store/${placed.id}/confirm`, { goodsPrice: 45, seenTotal: 48 }).expect(200)).body.order;
  assert.equal(confirmed.status, 'preparing');
  assert.equal(confirmed.goodsPrice, 45);
  assert.equal(confirmed.discount, 3);
  assert.ok(confirmed.agreedAt);
  // 10% of 45, not of 48.
  const line = await StoreBillingEntry.findOne({ storeOrderId: placed.id, kind: 'commission' }).lean();
  assert.equal(line.goodsPrice, 45);
  assert.equal(line.amount - line.vat, 4.5);
  const told = await Notification.findOne({ type: 'store_order_confirmed' }).lean();
  assert.match(told.body, /45 ₪/);
  assert.match(told.body, /خصم 3 ₪/);
  // A second tap does nothing.
  await shop.put(`/api/store-orders/store/${placed.id}/confirm`, { goodsPrice: 45 }).expect(409);

  // Ready: the delivery order carries the lines' text and the final price.
  await shop.put(`/api/store-orders/store/${placed.id}/ready`).expect(200);
  const delivery = await Order.findOne({ storeOrderId: placed.id }).lean();
  assert.equal(delivery.goodsPrice, 45);
  assert.match(delivery.description, /12 × كولا/);
});

test('the store edits the lines: the customer is told, and agrees again only above their total', async () => {
  const { store, token: storeToken, shawarma, drink } = await officialStore();
  const { token } = await customer();
  const buyer = asUser(token);
  const normal = optionId(shawarma, 'عادي');
  // 1 shawarma (20) and 2 colas (8): 28.
  const placed = (await buyer.post('/api/store-orders', order(store._id, [
    { itemId: shawarma.id, quantity: 1, optionIds: [normal] },
    { itemId: drink.id, quantity: 2 },
  ])).expect(201)).body.order;
  const shop = asUser(storeToken);

  // Not an empty order; not a line that is not there.
  assert.equal((await shop.put(`/api/store-orders/store/${placed.id}/items`, { keep: [] }).expect(400)).body.code, 'CART_EMPTY');
  await shop.put(`/api/store-orders/store/${placed.id}/items`, { keep: [{ index: 5, quantity: 1 }] }).expect(400);
  await shop.put(`/api/store-orders/store/${placed.id}/items`, { keep: [{ index: 0, quantity: 1 }, { index: 0, quantity: 1 }] }).expect(400);

  // The cola ran out (agreed in the chat): only the shawarma, 20.
  const smaller = (await shop.put(`/api/store-orders/store/${placed.id}/items`, { keep: [{ index: 0, quantity: 1 }], seenTotal: 28 }).expect(200)).body.order;
  assert.equal(smaller.listTotal, 20);
  assert.equal(smaller.customerTotal, 28);
  assert.equal(smaller.items.length, 1);
  assert.equal(smaller.description, '1 × شاورما دجاج (عادي)');
  assert.deepEqual(smaller.discountOptions, [15, 10, 5]);
  assert.ok(await Notification.findOne({ type: 'store_order_edited' }).lean());

  // Then 2 shawarma and the customer's extra cola: 44, more than 28.
  const bigger = (await shop.put(`/api/store-orders/store/${placed.id}/items`, {
    keep: [{ index: 0, quantity: 2 }],
    add: [{ itemId: drink.id, quantity: 1 }],
  }).expect(200)).body.order;
  assert.equal(bigger.listTotal, 44);
  const edited = await Notification.find({ type: 'store_order_edited' }).sort({ createdAt: -1 }).lean();
  assert.match(edited[0].body, /موافقتك/);

  // Confirmed at 44: the customer agrees first; no commission yet.
  const priced = (await shop.put(`/api/store-orders/store/${placed.id}/confirm`, { goodsPrice: 44 }).expect(200)).body.order;
  assert.equal(priced.status, 'priced');
  assert.equal(await StoreBillingEntry.countDocuments({ storeOrderId: placed.id }), 0);
  // No edit once confirmed.
  await shop.put(`/api/store-orders/store/${placed.id}/items`, { keep: [{ index: 0, quantity: 1 }] }).expect(409);
  const agreed = (await buyer.put(`/api/store-orders/${placed.id}/agree`, { goodsPrice: 44 }).expect(200)).body.order;
  assert.equal(agreed.status, 'preparing');
  assert.equal((await StoreBillingEntry.findOne({ storeOrderId: placed.id, kind: 'commission' }).lean()).goodsPrice, 44);
});

test('a free-text order cannot be confirmed or edited as a cart; another store cannot touch it', async () => {
  const { store, token: storeToken, drink } = await officialStore();
  const other = await officialStore();
  const { token } = await customer();
  const text = (await asUser(token).post('/api/store-orders', {
    storeId: String(store._id), description: 'كولا', phone: '0599000111', location: 'البيرة',
  }).expect(201)).body.order;
  await asUser(storeToken).put(`/api/store-orders/store/${text.id}/confirm`, { goodsPrice: 4 }).expect(409);
  await asUser(storeToken).put(`/api/store-orders/store/${text.id}/items`, { keep: [] }).expect(409);
  // The text order still takes a price the old way.
  await asUser(storeToken).put(`/api/store-orders/store/${text.id}/price`, { goodsPrice: 4 }).expect(200);

  const { token: secondBuyer } = await customer();
  const cart = (await asUser(secondBuyer).post('/api/store-orders', order(store._id, [{ itemId: drink.id, quantity: 1 }])).expect(201)).body.order;
  await other.shop.put(`/api/store-orders/store/${cart.id}/confirm`, { goodsPrice: 4 }).expect(404);
  // A customer cannot confirm.
  await asUser(secondBuyer).put(`/api/store-orders/store/${cart.id}/confirm`, { goodsPrice: 4 }).expect(403);
});

test('an item on offer is ordered at its offer price', async () => {
  const { store, shop, drink } = await officialStore();
  await shop.put(`/api/stores/me/catalog/items/${drink.id}/deal`, { price: 3, days: 2 }).expect(200);
  const buyer = asUser((await customer()).token);
  // The screen still showed the old price: refused with the new total.
  const stale = await buyer.post('/api/store-orders', order(store._id, [{ itemId: drink.id, quantity: 2 }], { seenTotal: 8 })).expect(409);
  assert.equal(stale.body.code, 'PRICES_CHANGED');
  assert.equal(stale.body.total, 6);
  const placed = await buyer.post('/api/store-orders', order(store._id, [{ itemId: drink.id, quantity: 2 }], { seenTotal: 6 })).expect(201);
  assert.equal(placed.body.order.listTotal, 6);
});

test('the store\'s list shows this month and its items ordered most', async () => {
  const { store, token: storeToken, shawarma, drink } = await officialStore();
  const shop = asUser(storeToken);
  const normal = optionId(shawarma, 'عادي');
  const carts = [
    [{ itemId: drink.id, quantity: 5 }],
    [{ itemId: drink.id, quantity: 2 }, { itemId: shawarma.id, quantity: 3, optionIds: [normal] }],
  ];
  for (const items of carts) {
    const { token } = await customer();
    const placed = (await asUser(token).post('/api/store-orders', order(store._id, items)).expect(201)).body.order;
    await shop.put(`/api/store-orders/store/${placed.id}/confirm`, { goodsPrice: placed.listTotal }).expect(200);
  }
  const body = (await shop.get('/api/store-orders/store?tab=preparing').expect(200)).body;
  assert.equal(body.counts.monthOrders, 2);
  // 20 + (8 + 60).
  assert.equal(body.counts.monthSales, 88);
  assert.deepEqual(body.topItems.map((row) => [row.name, row.quantity]), [['كولا', 7], ['شاورما دجاج', 3]]);
});

test('an item sold by weight: a kilo price, kilos in quarters, the price worked out', async () => {
  const { store, shop, drink } = await officialStore();
  const categoryId = (await shop.get('/api/stores/me/catalog').expect(200)).body.categories[0].id;
  // The unit follows: «كيلو», whatever was sent.
  const lamb = (await shop.post('/api/stores/me/catalog/items', {
    categoryId, name: 'لحم عجل', price: 60, unit: 'علبة', sellBy: 'weight',
  }).expect(201)).body.item;
  assert.equal(lamb.sellBy, 'weight');
  assert.equal(lamb.unit, 'كيلو');
  assert.equal(drink.sellBy, 'piece');
  const wrongWay = await shop.post('/api/stores/me/catalog/items', { categoryId, name: 'لبن', price: 5, sellBy: 'litre' }).expect(400);
  assert.match(wrongWay.body.error, /طريقة البيع/);

  // Customers see how it is sold.
  const { token } = await customer();
  const listed = (await asUser(token).get(`/api/stores/${store._id}/catalog`).expect(200)).body;
  const seen = listed.categories.flatMap((category) => category.items).find((item) => item.id === lamb.id);
  assert.equal(seen.sellBy, 'weight');

  // Not a quarter, nothing, too much; and pieces stay whole.
  const fresh = async () => asUser((await customer()).token);
  for (const quantity of [0.3, 0, 50.25, '1']) {
    const res = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: lamb.id, quantity }])).expect(400);
    assert.equal(res.body.code, 'INVALID_QUANTITY');
  }
  const halfCola = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: drink.id, quantity: 1.5 }])).expect(400);
  assert.equal(halfCola.body.code, 'INVALID_QUANTITY');

  // A kilo and a half (90) and a quarter (15), with 2 colas (8): 113.
  const placed = (await asUser(token).post('/api/store-orders', order(store._id, [
    { itemId: lamb.id, quantity: 1.5 },
    { itemId: lamb.id, quantity: 0.25, note: 'مفروم' },
    { itemId: drink.id, quantity: 2 },
  ], { seenTotal: 113 })).expect(201)).body.order;
  assert.equal(placed.listTotal, 113);
  assert.deepEqual(placed.items.map((line) => [line.sellBy, line.quantity, line.lineTotal]),
    [['weight', 1.5, 90], ['weight', 0.25, 15], ['piece', 2, 8]]);
  assert.equal(placed.description, '1.5 كيلو لحم عجل\nربع كيلو لحم عجل — مفروم\n2 × كولا');

  // The store changes a weight to half a kilo; not to 0.6.
  const odd = await shop.put(`/api/store-orders/store/${placed.id}/items`, { keep: [{ index: 0, quantity: 0.6 }] }).expect(400);
  assert.equal(odd.body.code, 'INVALID_QUANTITY');
  const edited = (await shop.put(`/api/store-orders/store/${placed.id}/items`, {
    keep: [{ index: 0, quantity: 0.5 }, { index: 2, quantity: 2 }],
  }).expect(200)).body.order;
  assert.equal(edited.listTotal, 38);
  assert.equal(edited.description, 'نص كيلو لحم عجل\n2 × كولا');

  // Back to pieces: the store's own unit again.
  const back = (await shop.put(`/api/stores/me/catalog/items/${lamb.id}`, { sellBy: 'piece', unit: 'صحن' }).expect(200)).body.item;
  assert.deepEqual([back.sellBy, back.unit], ['piece', 'صحن']);
});

// «بمبلغ» (the owner, 2026-12-19): «بدي بـ20» of an item sold by weight.
test('a weight ordered for an amount: the amount is the total, the store weighs to the gram', async () => {
  const { store, shop, drink } = await officialStore();
  const categoryId = (await shop.get('/api/stores/me/catalog').expect(200)).body.categories[0].id;
  const chicken = (await shop.post('/api/stores/me/catalog/items', {
    categoryId, name: 'فخاد دجاج مسحب', price: 70, sellBy: 'weight',
  }).expect(201)).body.item;

  // Under 5 ₪, not money, too much, or pieces: refused.
  const fresh = async () => asUser((await customer()).token);
  for (const amount of [4, 20.555, '20', 3501]) {
    const res = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: chicken.id, amount }])).expect(400);
    assert.equal(res.body.code, 'INVALID_AMOUNT', `amount ${amount}`);
  }
  const colaByAmount = await (await fresh()).post('/api/store-orders', order(store._id, [{ itemId: drink.id, amount: 10 }])).expect(400);
  assert.equal(colaByAmount.body.code, 'INVALID_QUANTITY', 'pieces are never by amount');

  // 20 ₪ of 70 a kilo (286 grams) and 2 colas (8): 28.
  const { token } = await customer();
  const placed = (await asUser(token).post('/api/store-orders', order(store._id, [
    { itemId: chicken.id, amount: 20, note: 'بدون جلد' },
    { itemId: drink.id, quantity: 2 },
  ], { seenTotal: 28 })).expect(201)).body.order;
  assert.equal(placed.listTotal, 28);
  assert.deepEqual(placed.items.map((line) => [line.quantity, line.amount, line.lineTotal, line.note]),
    [[0.286, 20, 20, 'بدون جلد'], [2, null, 8, '']]);
  // The store reads the note with the line.
  assert.equal(placed.description, 'بـ20 ₪ (حوالي 286 غرام) فخاد دجاج مسحب — بدون جلد\n2 × كولا');

  // The store keeps the line as it is: still 20 ₪.
  const kept = (await shop.put(`/api/store-orders/store/${placed.id}/items`, {
    keep: [{ index: 0, quantity: 0.286 }, { index: 1, quantity: 1 }],
  }).expect(200)).body.order;
  assert.equal(kept.listTotal, 24);
  assert.equal(kept.items[0].amount, 20);

  // Or weighs it to a quarter: an ordinary weight again.
  const weighed = (await shop.put(`/api/store-orders/store/${placed.id}/items`, {
    keep: [{ index: 0, quantity: 0.25 }, { index: 1, quantity: 1 }],
  }).expect(200)).body.order;
  assert.deepEqual([weighed.items[0].amount, weighed.items[0].lineTotal, weighed.listTotal], [null, 17.5, 21.5]);
  // The note stays with the line.
  assert.equal(weighed.description, 'ربع كيلو فخاد دجاج مسحب — بدون جلد\n1 × كولا');
});
