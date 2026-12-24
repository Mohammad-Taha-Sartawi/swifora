// A store's account deletion (2026-12-12): the store asks from the app (as
// customers and drivers do; Google Play requires it), the dashboard lists
// what stops it (orders still with the store, fees owed) and approves it.
// The store then moves to "الحسابات المحذوفة" for three months, as the terms
// of use promise, from the request or from the stores page alike: staff can
// see it, restore it (closed, with a fresh billing month) or purge it.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-store-deletion';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-store-deletion';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-store-deletion';

const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StoreOrder = require('../src/models/StoreOrder');
const StoreRating = require('../src/models/StoreRating');
const StoreItem = require('../src/models/StoreItem');
const StoreBillingEntry = require('../src/models/StoreBillingEntry');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const DeletedAccount = require('../src/models/DeletedAccount');
const { restoredStore } = require('../src/services/deletedAccounts');

const PASSWORD = 'Cedar!River2026#Strong';
const DAY_MS = 24 * 60 * 60 * 1000;
let mongoServer;
let app;
let ip = 0;
let count = 0;
const from = () => { ip += 1; return `198.51.100.${ip % 250}`; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_store_deletion'));
  await Promise.all([
    User.init(), Store.init(), StoreRating.init(), AccountDeletionRequest.init(), DeletedAccount.init(),
  ]);
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/users', require('../src/routes/users'));
  // Stand-in for the signed-in owner (the real app checks the session first).
  const owner = (req, res, next) => {
    req.adminUser = { id: new mongoose.Types.ObjectId().toString(), isOwner: true, permissions: [] };
    next();
  };
  app.use('/admin/deletion-requests', owner, require('../src/routes/adminDeletionRequests'));
  app.use('/admin/deleted-accounts', owner, require('../src/routes/adminDeletedAccounts'));
  app.use('/admin/stores', owner, require('../src/routes/adminStores'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
});

/** An approved store on the subscription and its signed-in app. */
async function openStore(billing = {}) {
  count += 1;
  const section = await StoreSection.create({ name: `مطاعم ${count}` });
  const email = `store${count}@delete.example.test`;
  const user = await User.create({
    fullName: 'سامي التاجر',
    email,
    password: await bcrypt.hash(PASSWORD, 4),
    role: 'store',
    status: 'active',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    publicId: String(70000 + count),
    phoneNumbers: [{ number: `05991${String(count).padStart(5, '0')}`, primary: true }],
  });
  const store = await Store.create({
    userId: user._id,
    name: 'مطعم الزيتون',
    sectionId: section._id,
    phone: '0599123456',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    location: { lat: 31.9038, lng: 35.2034 },
    open: true,
    billing: {
      plan: 'subscription',
      subscriptionAmount: 149,
      enabled: true,
      cycleDays: 30,
      cycleStartedAt: new Date(Date.now() - 10 * DAY_MS),
      cycleEndsAt: new Date(Date.now() + 20 * DAY_MS),
      ...billing,
    },
  });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from())
    .send({ email, password: PASSWORD, role: 'store' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const as = (req) => req.set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from());
  return { user, store, as };
}

const requests = async () => (await request(app).get('/admin/deletion-requests').expect(200)).body.requests;

test('a store asks to delete its account; fees owed stop it; approving moves it to the deleted accounts', async () => {
  const { user, store, as } = await openStore();

  // A customer's reason is not on the store's list; "other" needs words.
  assert.equal((await as(request(app).post('/api/users/deletion-request')).send({ reason: 'service' })).status, 400);
  assert.equal((await as(request(app).post('/api/users/deletion-request')).send({ reason: 'other' })).status, 400);
  const sent = await as(request(app).post('/api/users/deletion-request'))
    .send({ reason: 'closing', reasonText: 'سكّرت المحل' }).expect(201);
  assert.equal(sent.body.request.status, 'pending');
  assert.equal((await as(request(app).get('/api/users/deletion-request')).expect(200)).body.request.status, 'pending');

  // The dashboard shows the store's own checks: fees owed block it.
  await StoreBillingEntry.create({ storeId: store._id, kind: 'adjustment', amount: 20, note: 'رسوم' });
  const [listed] = await requests();
  assert.equal(listed.role, 'store');
  assert.equal(listed.via, 'app');
  assert.equal(listed.reasonLabel, 'أغلقت المتجر أو توقفت عن البيع');
  assert.equal(listed.storeName, 'مطعم الزيتون');
  assert.equal(listed.storeActiveOrders, 0);
  assert.equal(listed.storeOpenDeliveries, 0);
  assert.equal(listed.hasUnpaidFees, true);
  assert.equal(listed.unpaidFees, 20);

  const owes = await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  assert.equal(owes.body.success, false);
  assert.equal(owes.body.code, 'STORE_OWES');
  assert.ok(await User.exists({ _id: user._id }));
  assert.ok(await Store.exists({ _id: store._id }));

  // An order still with the store blocks it too.
  await StoreBillingEntry.deleteMany({ storeId: store._id });
  const order = await StoreOrder.create({
    storeId: store._id,
    storeUserId: user._id,
    customerId: new mongoose.Types.ObjectId(),
    description: 'شاورما',
    phone: '0599111222',
    location: 'البيرة',
    status: 'preparing',
  });
  const busy = await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  assert.equal(busy.body.code, 'STORE_HAS_ACTIVE_ORDERS');
  await StoreOrder.updateOne({ _id: order._id }, { $set: { status: 'refused', refusedBy: 'admin' } });

  const approved = await request(app).post(`/admin/deletion-requests/${listed.id}/approve`).expect(200);
  assert.equal(approved.body.success, true, approved.text);
  assert.equal(await User.exists({ _id: user._id }), null);
  assert.equal(await Store.exists({ _id: store._id }), null);

  const archive = await DeletedAccount.findOne({ userId: user._id }).select('+store').lean();
  assert.equal(archive.role, 'store');
  assert.equal(archive.source, 'deletion_request');
  assert.equal(archive.storeName, 'مطعم الزيتون');
  assert.equal(String(archive.store._id), String(store._id));
  assert.equal(archive.deletionReason.label, 'أغلقت المتجر أو توقفت عن البيع');
  assert.equal(archive.deletionReason.text, 'سكّرت المحل');
  assert.ok(archive.purgeAt.getTime() - Date.now() > 89 * DAY_MS);

  // The stores tab of "الحسابات المحذوفة", and its details window.
  const tab = await request(app).get('/admin/deleted-accounts?role=store').expect(200);
  assert.deepEqual(tab.body.counts, { customer: 0, provider: 0, store: 1 });
  assert.equal(tab.body.accounts[0].storeName, 'مطعم الزيتون');
  const details = await request(app).get(`/admin/deleted-accounts/${archive._id}`).expect(200);
  assert.equal(details.body.account.store.name, 'مطعم الزيتون');
  assert.equal(details.body.account.store.plan, 'subscription');
  assert.equal(details.body.account.orders.total, 1);
  assert.equal(details.body.account.orders.orders[0].type, 'store');
  assert.equal(details.body.account.orders.orders[0].refusedBy, 'admin');
  assert.equal(JSON.stringify(details.body).includes('password'), false);
});

test('a store deleted from the stores page is kept too; restoring brings it back closed; purging removes its ratings', async () => {
  const { user, store } = await openStore();
  await StoreRating.create({
    storeOrderId: new mongoose.Types.ObjectId(),
    storeId: store._id,
    storeUserId: user._id,
    customerId: new mongoose.Types.ObjectId(),
    rating: 5,
    comment: 'ممتاز',
  });
  // The month it is in was charged and paid.
  await StoreBillingEntry.create([
    { storeId: store._id, kind: 'subscription', amount: 149, periodFrom: store.billing.cycleStartedAt, periodTo: store.billing.cycleEndsAt },
    { storeId: store._id, kind: 'payment', amount: -149 },
  ]);

  const deleted = await request(app).delete(`/admin/stores/${store._id}`).expect(200);
  assert.match(deleted.body.message, /الحسابات المحذوفة/);
  const archive = await DeletedAccount.findOne({ userId: user._id }).lean();
  assert.equal(archive.source, 'stores_page');
  // Its ratings wait for the purge (a restore keeps them).
  assert.equal(await StoreRating.countDocuments({ storeId: store._id }), 1);

  const restored = await request(app).post(`/admin/deleted-accounts/${archive._id}/restore`);
  assert.equal(restored.status, 200, restored.text);
  assert.match(restored.body.message, /المتجر/);
  const back = await Store.findById(store._id).lean();
  assert.equal(back.open, false, 'it comes back closed');
  assert.equal(back.name, 'مطعم الزيتون');
  assert.equal(String(back.userId), String(user._id));
  assert.ok(await User.exists({ _id: user._id }));
  assert.equal(await DeletedAccount.countDocuments(), 0);
  // Restored within its paid month: not charged again.
  assert.equal(await StoreBillingEntry.countDocuments({ storeId: store._id, kind: 'subscription' }), 1);

  // Deleted again, then purged now: the archive and its ratings go.
  await request(app).delete(`/admin/stores/${store._id}`).expect(200);
  const again = await DeletedAccount.findOne({ userId: user._id }).lean();
  await request(app).delete(`/admin/deleted-accounts/${again._id}`).expect(200);
  assert.equal(await DeletedAccount.countDocuments(), 0);
  assert.equal(await StoreRating.countDocuments({ storeId: store._id }), 0);
  assert.equal(await Store.exists({ _id: store._id }), null);
});

test('a deleted store\'s offers end; «عروض المتاجر» never keeps one it cannot remove', async () => {
  const { store } = await openStore();
  const offer = (storeId, name) => StoreItem.create({
    storeId,
    categoryId: new mongoose.Types.ObjectId(),
    name,
    price: 20,
    deal: { price: 15, startsAt: new Date(), endsAt: new Date(Date.now() + 5 * DAY_MS) },
  });
  const item = await offer(store._id, 'شاورما');
  // Left from before this fix: an offer whose store is already gone.
  const goneStoreId = new mongoose.Types.ObjectId();
  const leftover = await offer(goneStoreId, 'فلافل');
  const listed = async () => (await request(app).get('/admin/stores/deals').expect(200)).body.deals.map((deal) => deal.itemName);
  assert.deepEqual(await listed(), ['شاورما']);

  // Deleting the store ends its offer; the item waits with the archive.
  await request(app).delete(`/admin/stores/${store._id}`).expect(200);
  const kept = await StoreItem.findById(item._id).lean();
  assert.ok(kept, 'the item stays for a restore');
  assert.equal(kept.deal, null);
  assert.deepEqual(await listed(), []);

  // The old leftover can still be removed, with nobody to tell.
  await request(app).delete(`/admin/stores/${goneStoreId}/catalog/items/${leftover._id}/deal`).send({ reason: 'المتجر محذوف' }).expect(200);
  assert.equal((await StoreItem.findById(leftover._id).lean()).deal, null);
  await request(app).delete(`/admin/stores/not-an-id/catalog/items/${leftover._id}/deal`).send({ reason: 'المتجر محذوف' }).expect(404);
});

test('a restored store starts a new billing month when its last one ended while it was gone', () => {
  const now = new Date('2027-03-01T10:00:00Z');
  const ended = restoredStore({
    open: true,
    billing: { plan: 'subscription', cycleDays: 30, cycleStartedAt: new Date('2027-01-01'), cycleEndsAt: new Date('2027-01-31'), graceEndsAt: new Date('2027-02-03') },
  }, now);
  assert.equal(ended.open, false);
  assert.equal(ended.billing.cycleStartedAt.getTime(), now.getTime());
  // To the end of the calendar month in Palestine (the owner, 2026-12-24).
  assert.equal(ended.billing.cycleEndsAt.toISOString(), '2027-03-31T21:00:00.000Z');
  assert.equal(ended.billing.graceEndsAt, null);

  // Restored within its month: the month stays as it was (already paid).
  const running = restoredStore({
    open: true,
    billing: { plan: 'subscription', cycleDays: 30, cycleStartedAt: new Date('2027-02-20'), cycleEndsAt: new Date('2027-03-22') },
  }, now);
  assert.equal(running.billing.cycleEndsAt.toISOString(), new Date('2027-03-22').toISOString());
});
