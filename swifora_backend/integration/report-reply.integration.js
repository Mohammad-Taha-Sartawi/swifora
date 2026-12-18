// A team reply on a report (2026-12-18: the owner's reply on «مشكلة في
// التوصيل» reached the reporting driver alone, as «رد جديد على بلاغك», and
// the dashboard showed the reporter as a raw id). The detail gives the
// people by name with the order; the reply reaches the support chat of
// whom the team ticks, saying what it is about; nobody outside the report; without a choice, the
// reporter as before. Real routes, in-memory MongoDB.
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Report = require('../src/models/Report');
const ChatMessage = require('../src/models/ChatMessage');

let replSet;
let app;
let n = 0;
// Who asks (requireAdminSession puts it there): the owner unless a test says.
let asAdmin = { isOwner: true };

before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(replSet.getUri('swifora_report_reply'));
  app = express();
  app.set('io', { to: () => ({ emit: () => {} }) });
  app.use(express.json());
  app.use((req, _res, next) => { req.adminUser = asAdmin; next(); });
  app.use('/admin/reports', require('../src/routes/adminReports'));
});

after(async () => {
  await mongoose.disconnect();
  await replSet?.stop();
});

async function person(role, fullName) {
  n += 1;
  return User.create({
    fullName,
    email: `reply${n}@example.test`,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    publicId: String(91000 + n),
    phoneNumbers: [{ number: `05995000${String(n).padStart(2, '0')}`, primary: true }],
    ...(role === 'provider' ? { serviceTypes: ['product'] } : {}),
  });
}

async function deliveryProblem({ withOrderField = true } = {}) {
  const customer = await person('customer', 'سلمى زبونة');
  const driver = await person('provider', 'محمود سائق');
  const stranger = await person('customer', 'غريب');
  const order = await Order.create({
    customerId: customer._id,
    providerId: driver._id,
    type: 'product',
    description: 'طلب تجربة',
    phone: '0590000011',
    area: 'Al-Bireh',
    governorate: 'رام الله والبيرة',
    status: 'fulfilling',
    price: 15,
  });
  const report = await Report.create({
    reportId: `RPT-test-${n}`,
    reportType: 'user',
    reporterId: driver._id,
    reporter: String(driver._id),
    reportedPublicId: customer.publicId,
    reportedUserId: customer._id,
    ...(withOrderField ? { orderId: order._id } : {}),
    category: 'مشكلة في التوصيل',
    content: `بعد بدء التوصيل أبلغ السائق أنه لا يستطيع إكمال توصيل الطلب (رقم ${order._id}). السبب: الزبون لا يرد.`,
  });
  return { customer, driver, stranger, order, report };
}

test('the detail: names, not ids; the order; the people a reply can reach', async () => {
  const { customer, driver, order, report } = await deliveryProblem();
  const res = await request(app).get(`/admin/reports/detail/${report.reportId}`).expect(200);
  assert.equal(res.body.report.reporterId.fullName, 'محمود سائق');
  assert.equal(res.body.report.reportedUserId.fullName, 'سلمى زبونة');
  assert.equal(res.body.order._id, String(order._id));
  // The driver is the reporter and the order's driver: one entry.
  assert.deepEqual(
    res.body.people.map((p) => [p.id, p.name, p.roleName, p.as, p.reporter]),
    [
      [String(driver._id), 'محمود سائق', 'سائق', ['المبلِّغ', 'سائق الطلب'], true],
      [String(customer._id), 'سلمى زبونة', 'زبون', ['المبلَّغ عنه', 'زبون الطلب'], false],
    ],
  );
});

test('a reply to both reaches the customer and the driver, in their support chat', async () => {
  const { customer, driver, stranger, order, report } = await deliveryProblem();
  const res = await request(app)
    .post(`/admin/reports/reply/${report.reportId}`)
    .send({ text: 'الزبون رح يرد عليك هلأ', to: [String(driver._id), String(customer._id), String(stranger._id)] })
    .expect(200);
  assert.deepEqual(res.body.sentTo, ['محمود سائق (سائق)', 'سلمى زبونة (زبون)']);
  assert.deepEqual(res.body.report.replies.at(-1).to, ['محمود سائق (سائق)', 'سلمى زبونة (زبون)']);

  const toDriver = await ChatMessage.findOne({ userId: driver._id, sender: 'admin' }).lean();
  assert.equal(toDriver.text, `بخصوص بلاغك #${report.reportId}:\nالزبون رح يرد عليك هلأ`);
  const toCustomer = await ChatMessage.findOne({ userId: customer._id, sender: 'admin' }).lean();
  assert.equal(toCustomer.text, `بخصوص طلبك رقم ${String(order._id).slice(-8).toUpperCase()}:\nالزبون رح يرد عليك هلأ`);
  // Not part of the report: nothing.
  assert.equal(await ChatMessage.countDocuments({ userId: stranger._id }), 0);
});

test('an older report: the order from its text; no choice → the reporter; none ticked → refused', async () => {
  const { customer, driver, report } = await deliveryProblem({ withOrderField: false });
  const detail = await request(app).get(`/admin/reports/detail/${report.reportId}`).expect(200);
  assert.ok(detail.body.order);

  const plain = await request(app)
    .post(`/admin/reports/reply/${report.reportId}`)
    .send({ text: 'تمام' })
    .expect(200);
  assert.deepEqual(plain.body.sentTo, ['محمود سائق (سائق)']);
  assert.equal(await ChatMessage.countDocuments({ userId: driver._id }), 1);
  assert.equal(await ChatMessage.countDocuments({ userId: customer._id }), 0);

  const none = await request(app)
    .post(`/admin/reports/reply/${report.reportId}`)
    .send({ text: 'تمام', to: [] })
    .expect(400);
  assert.equal(none.body.message, 'اختار لمين بدك تبعت الرد.');
});

test('the incident file: people with contacts, the order, what happened when', async () => {
  const DeliveryReturn = require('../src/models/DeliveryReturn');
  const { customer, driver, order, report } = await deliveryProblem();
  const at = (min) => new Date(Date.UTC(2026, 11, 18, 14, min));
  await User.updateOne({ _id: driver._id }, { vehiclePlate: '1234567-H', lastLatitude: 31.9, lastLongitude: 35.2, lastLocationUpdate: at(40) });
  await Order.updateOne({ _id: order._id }, {
    createdAt: at(30), acceptedAt: at(33), fulfillingAt: at(34), dropoff: { lat: 31.91, lng: 35.21 }, location: 'قرب الدوار',
  });
  await DeliveryReturn.create({ orderId: order._id, providerId: driver._id, customerId: customer._id, stage: 'after_start', reason: 'customer_unreachable', createdAt: at(35) });
  // createdAt is fixed for mongoose: straight to the collection.
  await Report.collection.updateOne({ _id: report._id }, { $set: { createdAt: at(35) } });
  await Report.create({
    reportId: `RPT-sos-${n}`, reportType: 'user', reporterId: driver._id, reporter: String(driver._id),
    reportedPublicId: customer.publicId, reportedUserId: customer._id, orderId: order._id, category: 'طوارئ',
    content: `🚨 ضغط السائق زر «طوارئ» أثناء الطلب ${order._id}.\nالمكان: https://maps.google.com/?q=31.9,35.2`, createdAt: at(37),
  });
  await request(app).post(`/admin/reports/reply/${report.reportId}`).send({ text: 'منتابع' }).expect(200);

  const res = await request(app).get(`/admin/reports/detail/${report.reportId}`).expect(200);
  const { incident } = res.body;
  const driverFile = incident.people.find((p) => p.id === String(driver._id));
  assert.deepEqual(driverFile.phones, [driver.phoneNumbers[0].number]);
  assert.equal(driverFile.email, driver.email);
  assert.equal(driverFile.vehiclePlate, '1234567-H');
  assert.equal(driverFile.lastPlace.lat, 31.9);
  assert.equal(incident.order.type, 'طلب منتج');
  assert.equal(incident.order.status, 'قيد التوصيل');
  assert.equal(incident.order.location, 'قرب الدوار');
  assert.deepEqual(incident.order.dropoff, { lat: 31.91, lng: 35.21 });
  assert.equal(incident.order.acceptedAt, at(33).toISOString());
  assert.deepEqual(incident.timeline.map((e) => [e.kind, e.text]), [
    ['order', 'أرسل الزبون سلمى زبونة (زبون) الطلب'],
    ['order', 'انقبل عرض السائق محمود سائق (سائق) بسعر 15 ₪'],
    ['order', 'استلم السائق الطلب وبلّش التوصيل'],
    ['problem', 'أبلغ السائق محمود سائق (سائق) إنه ما بقدر يكمّل التوصيل (السبب: الزبون لا يرد)'],
    ['report', 'بلاغ «مشكلة في التوصيل» من محمود سائق (سائق) (هذا البلاغ)'],
    ['sos', '🚨 ضغط محمود سائق (سائق) زر «طوارئ»'],
    ['reply', 'ردّ فريق سويفورا لـ محمود سائق (سائق): «منتابع»'],
  ]);
});

// 2026-12-18 audit, the owner's choices.
test('staff without accounts permission see names and times, not phones or places', async () => {
  const { driver, order, report } = await deliveryProblem();
  await User.updateOne({ _id: driver._id }, { vehiclePlate: '7654321-H', lastLatitude: 31.9, lastLongitude: 35.2 });
  await Order.updateOne({ _id: order._id }, { location: 'قرب الدوار', dropoff: { lat: 31.91, lng: 35.21 } });
  try {
    asAdmin = { id: new mongoose.Types.ObjectId().toString(), isOwner: false, permissions: ['reports.view'] };
    const { incident } = (await request(app).get(`/admin/reports/detail/${report.reportId}`).expect(200)).body;
    assert.equal(incident.contactsHidden, true);
    const file = incident.people.find((p) => p.id === String(driver._id));
    assert.equal(file.name, 'محمود سائق');
    assert.deepEqual(file.phones, []);
    assert.equal(file.email, '');
    assert.equal(file.vehiclePlate, '');
    assert.equal(file.lastPlace, null);
    assert.equal(incident.order.phone, '');
    assert.equal(incident.order.location, '');
    assert.equal(incident.order.dropoff, null);
    assert.ok(incident.timeline.length > 0);

    asAdmin = { ...asAdmin, permissions: ['reports.view', 'drivers.view'] };
    const seen = (await request(app).get(`/admin/reports/detail/${report.reportId}`).expect(200)).body.incident;
    assert.equal(seen.contactsHidden, false);
    assert.equal(seen.people.find((p) => p.id === String(driver._id)).vehiclePlate, '7654321-H');
  } finally {
    asAdmin = { isOwner: true };
  }
});

test('«حذف» on an emergency report hides it from the team; the owner sees it and brings it back', async () => {
  const { customer, driver, order } = await deliveryProblem();
  const sos = await Report.create({
    reportId: `RPT-sos-hide-${n}`, reportType: 'user', reporterId: driver._id, reporter: String(driver._id),
    reportedPublicId: customer.publicId, reportedUserId: customer._id, orderId: order._id, category: 'طوارئ',
    content: 'ضغط السائق زر «طوارئ».',
  });
  const staff = { id: new mongoose.Types.ObjectId().toString(), isOwner: false, permissions: ['reports.view', 'reports.delete'] };
  try {
    asAdmin = staff;
    const hidden = await request(app).delete(`/admin/reports/${sos.reportId}`).expect(200);
    assert.equal(hidden.body.hidden, true);
    assert.ok(await Report.exists({ _id: sos._id }), 'kept');
    const list = (await request(app).get('/admin/reports/user').expect(200)).body.reports;
    assert.ok(!list.some((r) => r.reportId === sos.reportId), 'the team no longer sees it');
    assert.equal((await request(app).get(`/admin/reports/detail/${sos.reportId}`).expect(200)).body.error, 'الإبلاغ غير موجود');

    asAdmin = { isOwner: true };
    const mine = (await request(app).get('/admin/reports/user').expect(200)).body.reports;
    assert.ok(mine.find((r) => r.reportId === sos.reportId).hiddenAt, 'the owner sees it, marked');
    await request(app).put(`/admin/reports/${sos.reportId}/restore`).expect(200);
    await request(app).put(`/admin/reports/${sos.reportId}/restore`).expect(404);

    asAdmin = staff;
    const back = (await request(app).get('/admin/reports/user').expect(200)).body.reports;
    assert.ok(back.some((r) => r.reportId === sos.reportId));

    // Any other report is still deleted for good.
    const { report } = await deliveryProblem();
    const gone = await request(app).delete(`/admin/reports/${report.reportId}`).expect(200);
    assert.equal(gone.body.hidden, undefined);
    assert.equal(await Report.exists({ _id: report._id }), null);
  } finally {
    asAdmin = { isOwner: true };
  }
});
