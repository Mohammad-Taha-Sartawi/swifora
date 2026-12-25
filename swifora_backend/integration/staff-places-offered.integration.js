// A staff member of some governorates is offered what he may really do: a
// record of his that touches another governorate says what is not his, so the
// dashboard shows no button and no link that is always refused.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');

process.env.UPLOAD_ROOT ||= fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-places-'));

const h = require('./staffHarness');
const { FAR, ago, cross, populate, put } = require('./placesWorld');
const Order = require('../src/models/Order');
const Report = require('../src/models/Report');
const StoreOrder = require('../src/models/StoreOrder');
const { ALL_PERMISSIONS } = require('../src/services/adminPermissions');

before(() => h.start('swifora_staff_places_offered'));
after(h.stop);
beforeEach(h.clean);

/** { here, there, x, boss, his, all }: Nablus and Hebron tied; the owner, a member of Nablus only, and one of all. */
async function crossed() {
  const boss = await h.owner();
  const section = await put('StoreSection', { name: 'قسم مشترك' });
  const here = await populate({ mark: 'نابلسيمميز', digit: '71', governorate: 'نابلس', area: 'Nablus', sectionId: section._id });
  const there = await populate({ mark: 'خليليمميز', digit: '92', governorate: 'الخليل', area: 'Hebron', sectionId: section._id });
  const x = await cross(here, there);
  const member = async (extra) => h.browserOf(await h.staffAccount([...ALL_PERMISSIONS], extra));
  return { here, there, x, boss, his: await member({ governorates: ['نابلس'] }), all: await member() };
}
const bodyOf = async (who, address) => (await who.get(address).expect(200)).body;
const fileOf = async (who, kind, id) => (await bodyOf(who, `/admin/${kind === 'order' ? 'orders' : 'stores/orders'}/${id}/file`)).file;

test('his store’s order delivered in another governorate: nothing of the delivery is offered, nor its driver named', async () => {
  const { here, there, x, his, all } = await crossed();
  await put('OrderEvent', { kind: 'order', subject: x.fromHisStore, type: 'edited', at: ago(0.02), adminName: 'موظف', changes: [{ field: 'location', from: 'أ', to: FAR }] });
  const [mine, whole] = [await fileOf(his, 'storeOrder', x.hisStoreOrder), await fileOf(all, 'storeOrder', x.hisStoreOrder)];
  assert.equal(mine.deliveryElsewhere, true);
  assert.deepEqual([mine.orderId, mine.people.driver, mine.undo, mine.exemptions, mine.codes, mine.map, mine.driver.currentId], [null, null, null, [], [], false, '']);
  const said = JSON.stringify(mine);
  for (const sign of [FAR, there.publicId.driver, 'سائق خليليمميز']) assert.ok(!said.includes(sign), `says ${sign}`);
  // His own side stays: the store, the money, what happened in it.
  assert.equal(mine.people.store.id, here.ids.merchant);
  assert.ok(!mine.people.store.elsewhere && mine.timeline.length > 0);
  assert.deepEqual(mine.money, whole.money);
  // Cancelled a moment ago, its undoing is asked for in the delivery's window, not his.
  await StoreOrder.collection.updateOne({ _id: x.hisStoreOrder }, { $set: { status: 'cancelled', cancelledAt: new Date() } });
  assert.equal((await fileOf(his, 'storeOrder', x.hisStoreOrder)).undo, null);
  await StoreOrder.collection.updateOne({ _id: x.hisStoreOrder }, { $set: { status: 'ready', cancelledAt: null } });
  // Of all the governorates: as before, and nothing marked.
  assert.equal(whole.people.driver.id, there.ids.driver);
  assert.ok(whole.undo && whole.exemptions.some((item) => item.kind === 'order'));
  assert.ok(!/lsewhere/.test(JSON.stringify(whole)));

  // What is marked is really refused, and what is not marked is really his.
  assert.equal(mine.people.customer.elsewhere, true);
  assert.equal(mine.canRefund, false);
  await his.get(`/admin/customer-refunds/${there.ids.user}`).expect(404);
  await his.get(`/admin/orders/${x.fromHisStore}`).expect(404);

  const row = async (who) => (await bodyOf(who, `/admin/stores/orders?id=${x.hisStoreOrder}`)).orders[0];
  const [near, far] = [await row(his), await row(all)];
  assert.deepEqual([near.deliveryElsewhere, near.customerElsewhere, near.orderId], [true, true, x.fromHisStore]);
  assert.ok(!('deliveryElsewhere' in far) && !('customerElsewhere' in far));
});

test('his store’s order delivered elsewhere: it follows its delivery, says who set the price, and that the order was edited', async () => {
  const { there, x, his, all } = await crossed();
  const files = async () => [await fileOf(his, 'storeOrder', x.hisStoreOrder), await fileOf(all, 'storeOrder', x.hisStoreOrder)];
  // An open window is drawn again when this changes (js/order-window.js refresh).
  for (const status of ['accepted', 'fulfilling', 'completed']) {
    // eslint-disable-next-line no-await-in-loop
    await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(x.fromHisStore) }, { $set: { status } });
    // eslint-disable-next-line no-await-in-loop
    assert.deepEqual((await files()).map((file) => file.status), [status, status]);
  }
  // The team gave the delivery to its driver at a price it typed.
  const about = { kind: 'order', subject: x.fromHisStore, adminName: 'سامر' };
  await put('OrderEvent', { ...about, type: 'driver_assigned', at: new Date(), providerId: there.ids.driver, price: 31 });
  // «عدّل الطلب» changes the two together, and is kept on the delivery.
  await put('OrderEvent', { ...about, type: 'edited', at: new Date(), changes: [{ field: 'phone', from: '0597000001', to: '0597000002' }] });
  const [mine, whole] = await files();
  assert.equal(whole.money.byTeam, true);
  assert.deepEqual(mine.money, whole.money);
  const team = mine.timeline.filter((moment) => moment.text.includes('سامر')).map((moment) => moment.text);
  assert.deepEqual(team, ['عدّل فريق سويفورا (سامر) الطلب. رقم التواصل'], 'what was changed, and nothing of the driver');
});

test('money given back on such an order: offered, and recorded, when the customer is his', async () => {
  const { here, there, boss, his } = await crossed();
  const order = await put('StoreOrder', {
    storeId: here.ids.store, storeUserId: here.ids.merchant, customerId: here.ids.user, description: 'شراء', phone: here.phone.user, location: 'شارع',
    status: 'ready', goodsPrice: 40, agreedAt: ago(0.03), createdAt: ago(0.04),
  });
  const delivery = await put('Order', {
    customerId: here.ids.user, providerId: there.ids.driver, storeOrderId: order._id, type: 'product', description: 'توصيل', phone: here.phone.user, governorate: 'الخليل', area: 'Hebron',
    status: 'completed', price: 20, providerEarning: 17, platformCommission: 3, acceptedAt: ago(0.03), completedAt: ago(0.02), createdAt: ago(0.04),
  });
  await StoreOrder.collection.updateOne({ _id: order._id }, { $set: { orderId: delivery._id } });
  const file = await fileOf(his, 'storeOrder', order._id);
  assert.deepEqual([file.deliveryElsewhere, file.canRefund, file.people.customer.elsewhere], [true, true, undefined]);
  // With the owner's yes, as any member: written on the order, and seen there.
  const about = { orderKind: 'storeOrder', orderId: String(order._id), amount: 5, payVia: 'cash' };
  const asked = await his.post('/admin/staff-requests', { ...about, kind: 'customerRefund', targetId: here.ids.user, note: 'البضاعة ناقصة', reason: 'الزبون دفع ثمن غرض ما وصله' });
  assert.equal(asked.status, 200, asked.text);
  await boss.post(`/admin/staff-requests/${asked.body.request.id}/approve`).expect(200);
  await his.post(`/admin/customer-refunds/${here.ids.user}`, { ...about, reason: 'البضاعة ناقصة' }).expect(200);
  const { refunds } = await fileOf(his, 'storeOrder', order._id);
  assert.deepEqual(refunds.map((refund) => [refund.amount, refund.reason]), [[5, 'البضاعة ناقصة']]);
});

test('the other way round, his delivery of a store elsewhere: the store is named, and nothing of its account offered', async () => {
  const { here, there, his, all } = await crossed();
  const sale = await put('StoreOrder', {
    storeId: there.ids.store, storeUserId: there.ids.merchant, customerId: here.ids.user, description: 'شراء', phone: here.phone.user, location: 'شارع',
    status: 'ready', goodsPrice: 40, agreedAt: ago(0.03), createdAt: ago(0.04),
  });
  const delivery = await put('Order', {
    customerId: here.ids.user, providerId: here.ids.driver, storeOrderId: sale._id, type: 'product', description: 'توصيل', phone: here.phone.user, governorate: 'نابلس', area: 'Nablus',
    status: 'completed', price: 20, providerEarning: 17, platformCommission: 3, acceptedAt: ago(0.03), completedAt: ago(0.02), createdAt: ago(0.04),
  });
  await StoreOrder.collection.updateOne({ _id: sale._id }, { $set: { orderId: delivery._id } });
  await put('StoreBillingEntry', { storeId: there.ids.store, storeOrderId: sale._id, kind: 'commission', amount: 5, vat: 0, goodsPrice: 40, rateType: 'fixed', rateValue: 5, at: ago(0.02) });

  const [mine, whole] = [await fileOf(his, 'order', delivery._id), await fileOf(all, 'order', delivery._id)];
  assert.deepEqual(whole.exemptions.map((item) => item.kind), ['order', 'storeOrder'], 'there is one to hide');
  assert.deepEqual(mine.exemptions.map((item) => item.kind), ['order']);
  assert.deepEqual([mine.people.store.elsewhere, mine.people.driver.elsewhere, mine.deliveryElsewhere], [true, undefined, undefined]);
  assert.deepEqual(mine.money, whole.money);
  await his.post(`/admin/commission-exemptions/storeOrder/${sale._id}`, { reason: 'سبب للتجربة' }).expect(404);
  const own = await his.post(`/admin/commission-exemptions/order/${delivery._id}`, { reason: 'سبب للتجربة' });
  assert.equal(own.body.code, 'OWNER_APPROVAL_REQUIRED', 'his own is asked for, as always');
});

test('an order of his names people of another governorate, marked: their files are not his to open', async () => {
  const { here, there, his, all } = await crossed();
  const order = await put('Order', {
    customerId: there.ids.user, providerId: here.ids.driver, type: 'product', description: 'طلب', phone: '0597710888', governorate: 'نابلس', area: 'Nablus',
    status: 'completed', price: 20, providerEarning: 17, platformCommission: 3, acceptedAt: ago(0.03), completedAt: ago(0.02), createdAt: ago(0.001),
  });
  await put('DeliveryReturn', { orderId: order._id, customerId: there.ids.user, providerId: there.ids.driver, stage: 'before_start', reason: 'other', createdAt: ago(0.02) });
  const read = async (who) => {
    const list = (await bodyOf(who, '/admin/orders')).orders.find((row) => row._id === String(order._id));
    const one = await bodyOf(who, `/admin/orders/${order._id}`);
    const report = (await bodyOf(who, `/admin/drivers/${here.ids.driver}/reports`)).report.find((row) => row._id === String(order._id));
    return [list.customerId, list.providerId, one.order.customerId, one.order.providerId, one.deliveryReturns[0].providerId, report.customerId].map((person) => person.elsewhere);
  };
  assert.deepEqual(await read(his), [true, undefined, true, undefined, true, true]);
  assert.deepEqual(await read(all), Array(6).fill(undefined));
});

test('ratings: whoever gave one from another governorate is marked, in a driver’s and a store’s file', async () => {
  const { here, his, all } = await crossed();
  const read = async (who) => {
    const driver = (await bodyOf(who, `/admin/drivers/${here.ids.driver}/ratings`)).ratings.map((row) => [row.customer.name, row.customer.elsewhere]);
    const store = (await bodyOf(who, `/admin/stores/${here.ids.store}`)).store.ratings.ratings.map((row) => [row.customerName, row.elsewhere]);
    return { driver, store };
  };
  const [mine, whole] = [await read(his), await read(all)];
  const far = (rows) => rows.filter(([name]) => /خليليمميز/.test(name));
  // (A customer met only on an order of another governorate is not named to him at all.)
  assert.ok(far(mine.store).length > 0);
  for (const file of Object.values(mine)) assert.ok(far(file).every(([, elsewhere]) => elsewhere === true), JSON.stringify(mine));
  for (const file of Object.values(mine)) assert.ok(file.filter(([name]) => /نابلسيمميز/.test(name)).every(([, elsewhere]) => !elsewhere));
  assert.doesNotMatch(JSON.stringify(whole), /true/);
});

test('a refusal says its words in both places the screens read', async () => {
  const { x, his } = await crossed();
  for (const address of [`/admin/orders/${x.fromHisStore}`, '/admin/reports/detail/RPT-X2', '/admin/ads/stats']) {
    // eslint-disable-next-line no-await-in-loop
    const { status, body } = await his.get(address);
    assert.ok([403, 404].includes(status) && body.message, address);
    assert.equal(body.error, body.message, address);
  }
});

test('the reports that wait on the home page name who sent them, never his number in the database', async () => {
  const { here, boss, his } = await crossed();
  // Its sender’s account is gone, and a report the system wrote.
  await put('Report', { reportId: 'RPT-GONE', status: 'in-review', createdAt: ago(0.001), reportType: 'driver', reporterId: x24(), reporter: x24(), reportedPublicId: here.publicId.driver, reportedUserId: here.ids.driver, category: 'الابلاغ عن سائق', content: 'بلاغ قديم' });
  await put('Report', { reportId: 'RPT-AUTO', status: 'in-review', createdAt: ago(0.002), reportType: 'driver', reporterId: null, reporter: 'النظام (تلقائي)', reportedPublicId: here.publicId.driver, reportedUserId: here.ids.driver, category: 'الابلاغ عن سائق', content: 'بلاغ تلقائي' });
  for (const who of [boss, his]) {
    // eslint-disable-next-line no-await-in-loop
    const { groups } = await bodyOf(who, '/admin/api/attention');
    const rows = groups.filter((group) => /-reports$/.test(group.key)).flatMap((group) => group.items);
    const said = Object.fromEntries(rows.map((row) => [row.id, row.detail]));
    assert.ok(rows.every((row) => !/[a-f0-9]{24}/i.test(row.detail)), JSON.stringify(said));
    assert.match(said['RPT-X1'], /^من زبون خليليمميز: /, 'one from elsewhere, as the report’s own file names him');
    assert.match(said['RPT-GONE'], /^من حساب محذوف: /);
    assert.match(said['RPT-AUTO'], /^من النظام \(تلقائي\): /);
  }
});
const x24 = () => 'abcdefabcdefabcdefabcdef';

test('a report about his driver: no area of who is from elsewhere, and he is marked wherever his name opens a file', async () => {
  const { here, there, his, all } = await crossed();
  const [mine, whole] = [await bodyOf(his, '/admin/reports/detail/RPT-X1'), await bodyOf(all, '/admin/reports/detail/RPT-X1')];
  const person = (body, publicId) => body.people.find((one) => one.publicId === publicId);
  assert.equal(person(mine, there.publicId.user).area, '');
  assert.ok(person(mine, here.publicId.driver).area.includes('نابلس'), 'his driver’s stays');
  assert.ok(person(whole, there.publicId.user).area.includes('الخليل'));
  assert.deepEqual([mine.report.reporterId.elsewhere, whole.report.reporterId.elsewhere], [true, undefined]);
  const listed = async (who) => (await bodyOf(who, '/admin/reports/driver')).reports.find((row) => row.reportId === 'RPT-X1').reporterId;
  assert.deepEqual([(await listed(his)).elsewhere, (await listed(all)).elsewhere], [true, undefined]);
  assert.equal(await Report.countDocuments({ 'reporterId.elsewhere': true }), 0, 'said, never kept');
});

test('the driver’s orders: how many of what his total counts are not in the list', async () => {
  const { here, his, all } = await crossed();
  const [mine, whole] = [await bodyOf(his, `/admin/drivers/search?id=${here.publicId.driver}`), await bodyOf(all, `/admin/drivers/search?id=${here.publicId.driver}`)];
  assert.equal(mine.netProfit, whole.netProfit);
  assert.equal(mine.ordersElsewhere, 2);
  assert.equal(whole.driver.financial.transactions.length - mine.driver.financial.transactions.length, 2);
  assert.ok(!('ordersElsewhere' in whole));
});
