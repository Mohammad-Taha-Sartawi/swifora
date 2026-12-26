// The rest of the dashboard's order window: changing the order's details,
// its file (money, price changes, what happened when), the driver's place
// and the team's notes, with what the apps receive. Real sign-ins and
// routes, in-memory MongoDB (orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./orderWindowHarness');
const User = require('../src/models/User');
const Order = require('../src/models/Order');
const Report = require('../src/models/Report');
const StoreOrder = require('../src/models/StoreOrder');
const OrderEvent = require('../src/models/OrderEvent');
const OrderPriceChange = require('../src/models/OrderPriceChange');
const AccountNote = require('../src/models/AccountNote');
const StaffActivity = require('../src/models/StaffActivity');
const { forgetTeamRecordsOf } = require('../src/services/orderTeamPurge');
const { removeOrphanReportNotes } = require('../src/services/accountNotes');
const { incidentFile } = require('../src/services/reportIncident');
const { priceChangesOf } = require('../src/services/orderPriceHistory');
const { purgeDeletedAccount } = require('../src/services/deletedAccounts');

before(() => h.start('swifora_order_window'));
beforeEach(() => h.reset());
after(async () => { await h.settle(); await h.stop(); });

const read = (id) => Order.findById(id).select('+dropoff +pickupPoint').lean();
const fileOf = async (admin, id) => (await admin.get(`/admin/orders/${id}/file`).expect(200)).body.file;
const texts = (file) => file.timeline.map((row) => row.text).join('\n');

test('changing the address, number and text tells everyone once and leaves the money alone', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer);
  await h.accept(_id, customer, driver);
  const before = await read(_id);
  const admin = await h.dashboard();
  h.world.emitted.length = 0;

  const bad = {
    phone: ['123', /رقم/],
    dropoff: ['48.8566, 2.3522', /فلسطين/],
    location: ['  ', /اكتبه/],
    text: ['', /اكتب تفاصيل/],
    pickup: ['نابلس', /ما بتتعدّل/],
  };
  for (const [field, [value, message]] of Object.entries(bad)) {
    const res = await admin.put(`/admin/orders/${_id}/details`, { [field]: value });
    assert.ok([400, 409].includes(res.status), `${field}: ${res.status}`);
    assert.match(res.body.message, message);
  }
  assert.equal((await admin.put(`/admin/orders/${_id}/details`, { phone: { $ne: '' } })).status, 400);
  assert.equal((await admin.put(`/admin/orders/${_id}/details`, { phone: before.phone })).body.code, 'NO_CHANGES');
  assert.deepEqual(await read(_id), before, 'a refusal changes nothing');

  const change = { phone: '0590000033', location: 'دوار المنارة', dropoff: '31.9050, 35.2040', text: 'خبز وحليب', price: 1 };
  const done = await admin.put(`/admin/orders/${_id}/details`, change);
  assert.equal(done.status, 200, done.text);
  await h.settle();
  const order = await read(_id);
  assert.deepEqual([order.phone, order.location, order.description], ['0590000033', 'دوار المنارة', 'خبز وحليب']);
  assert.deepEqual([order.dropoff.lat, order.dropoff.lng], [31.905, 35.204]);
  for (const field of ['price', 'platformCommission', 'providerEarning', 'status', 'insuranceFee']) assert.deepEqual(order[field], before[field], field);

  for (const person of [customer, driver]) {
    const notes = (await h.notesTo(person)).filter((note) => note.type === 'order_edited');
    assert.equal(notes.length, 1);
    assert.match(notes[0].body, /0590000033/);
    assert.match(notes[0].body, /دوار المنارة/);
    assert.ok(h.eventsTo(person).some((e) => e.event === 'order_status_changed' && e.data.status === 'accepted'));
  }
  const seen = (await driver.get(`/api/orders/${_id}`).expect(200)).body;
  assert.deepEqual([seen.phone, seen.location], ['0590000033', 'دوار المنارة'], 'the running app reads the new details');

  const event = await OrderEvent.findOne({ subject: _id, type: 'edited' }).lean();
  assert.deepEqual(event.changes.find((c) => c.field === 'phone'), { field: 'phone', from: '0590000011', to: '0590000033' });
  assert.match(texts(await fileOf(admin, _id)), /رقم التواصل: من «0590000011» إلى «0590000033»/);
  assert.ok(await StaffActivity.findOne({ action: 'تعديل تفاصيل طلب', success: true }).lean());
});

test('the pick-up place can change until pick-up, and nothing after the order is closed', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer, {
    type: 'goods', pickup: 'المنطقة الصناعية', details: 'كرتون', goodsSize: 'small', description: 'من: المنطقة الصناعية',
  });
  const admin = await h.dashboard();
  await admin.put(`/admin/orders/${_id}/details`, { pickup: 'بيتونيا' }).expect(200);
  const order = await read(_id);
  assert.equal(order.pickup, 'بيتونيا');
  assert.match(order.description, /من: بيتونيا\nإلى: الشارع الرئيسي\nالبضاعة: كرتون/);
  assert.equal((await h.notesTo(driver)).length, 0, 'a driver who does not have it is not written to');

  await h.accept(_id, customer, driver);
  await Order.updateOne({ _id }, { $set: { status: 'fulfilling', fulfillingAt: new Date() } });
  assert.match((await admin.put(`/admin/orders/${_id}/details`, { pickup: 'رام الله' })).body.message, /استلم/);
  await admin.put(`/admin/orders/${_id}/details`, { location: 'البالوع' }).expect(200);
  await Order.updateOne({ _id }, { $set: { status: 'completed' } });
  assert.equal((await admin.put(`/admin/orders/${_id}/details`, { location: 'المصيون' })).body.code, 'ORDER_CLOSED');
  assert.equal((await fileOf(admin, _id)).edit, null);
});

test('a store order and its delivery change together; the items do not', async () => {
  const [customer, shop] = [await h.account('customer'), await h.store()];
  const { storeOrderId, orderId } = await h.readyStoreOrder(customer, shop);
  const admin = await h.dashboard();
  assert.equal((await admin.put(`/admin/stores/orders/${storeOrderId}/details`, { text: '9 شاورما' })).status, 409);
  await admin.put(`/admin/stores/orders/${storeOrderId}/details`, { phone: '0590000044', location: 'عين منجد' }).expect(200);
  const [order, storeOrder] = [await read(orderId), await StoreOrder.findById(storeOrderId).lean()];
  assert.deepEqual([order.phone, order.location, storeOrder.phone, storeOrder.location], ['0590000044', 'عين منجد', '0590000044', 'عين منجد']);
  assert.deepEqual([storeOrder.goodsPrice, order.goodsPrice, storeOrder.description], [40, 40, '2 شاورما']);
  const [note] = await h.notesTo(shop);
  assert.match(note.body, /رقم التواصل/);
  assert.doesNotMatch(note.body, /0590000044|عين منجد/, 'the store is not given the customer’s number or address');

  // Its driver's place is asked for under the orders' permission: whoever
  // sees stores only is not offered a map that would be refused.
  await h.accept(orderId, customer, await h.account('provider'));
  const mapFor = async (permissions) => {
    const staff = await h.dashboard(permissions);
    return (await staff.get(`/admin/stores/orders/${storeOrderId}/file`).expect(200)).body.file.map;
  };
  assert.deepEqual([await mapFor(['stores.view']), await mapFor(['stores.view', 'orders.view'])], [false, true]);

  // Before the store agreed there is no delivery order yet.
  const early = await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: 'عصير',
    phone: '0590000011', location: 'البيرة', status: 'pending',
  });
  await admin.put(`/admin/stores/orders/${early._id}/details`, { location: 'سردا' }).expect(200);
  const file = (await admin.get(`/admin/stores/orders/${early._id}/file`).expect(200)).body.file;
  assert.equal(file.edit.location, 'سردا');
  assert.deepEqual([file.orderId, file.money, file.map, file.driver.canAssign], [null, null, false, false]);
  assert.match(texts(file), /مكان التسليم: من «البيرة» إلى «سردا»/);
});

test('a new note on a cart changes its items’ lines, not the store’s name above them', async () => {
  const [customer, shop] = [await h.account('customer'), await h.store()];
  const { storeOrderId, orderId } = await h.readyStoreOrder(customer, shop, { kind: 'cart', cartNote: '', items: [] });
  // The items' words stand in the store's name too.
  await StoreOrder.updateOne({ _id: storeOrderId }, { $set: { description: 'ورد' } });
  await Order.updateOne({ _id: orderId }, { $set: { storeItems: 'ورد', description: 'طلبية من متجر «ورد الشام»:\nورد\nثمن البضاعة 40 ₪' } });
  const admin = await h.dashboard();
  await admin.put(`/admin/orders/${orderId}/details`, { text: 'مع كرت $& تهنئة' }).expect(200);
  const [order, storeOrder] = [await read(orderId), await StoreOrder.findById(storeOrderId).lean()];
  assert.equal(storeOrder.description, 'ملاحظة: مع كرت $& تهنئة');
  assert.equal(order.description, 'طلبية من متجر «ورد الشام»:\nملاحظة: مع كرت $& تهنئة\nثمن البضاعة 40 ₪');
  assert.equal(order.storeItems, storeOrder.description);
});

test('the money is what is stored, and only for who may see money', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer);
  const admin = await h.dashboard();
  assert.equal((await fileOf(admin, _id)).money, null, 'no driver, no price yet');
  await h.accept(_id, customer, driver, 30);
  // Figures no setting of today gives: they must be shown, not worked out.
  await Order.updateOne({ _id }, { $set: {
    platformCommission: 3.48, commissionVat: 0.48, commissionVatPercent: 16, providerEarning: 26.52,
    insuranceFee: 1, goodsPrice: 40, storeInsuranceFee: 2, debtCharge: 5,
  } });
  const { money } = await fileOf(admin, _id);
  assert.deepEqual(
    [money.customer, money.insurance, money.commission, money.driver, money.store],
    [
      { delivery: 30, goods: 40, insurance: 3, oldDebt: 5, total: 78 },
      { total: 3, driver: 1, store: 2, exempt: false },
      { total: 3.48, vat: 0.48, beforeVat: 3, driver: 3.48, store: 0 },
      { price: 30, net: 26.52, reason: '', share: 4.48 },
      null,
    ],
  );
  const staff = await fileOf(await h.dashboard(['orders.view']), _id);
  assert.deepEqual([staff.money, staff.moneyHidden], [null, true]);
  assert.ok(!JSON.stringify(staff).includes('26.52'));
});

test('every price change is kept with its answer', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer);
  await h.accept(_id, customer, driver, 20);
  const admin = await h.dashboard();
  assert.deepEqual((await fileOf(admin, _id)).priceChanges, []);
  await driver.put(`/api/orders/${_id}/price-change`, { price: 25, note: 'الطريق أطول' }).expect(200);
  await driver.put(`/api/orders/${_id}/price-change`, { price: 28, note: 'في انتظار' }).expect(200);
  assert.deepEqual((await fileOf(admin, _id)).priceChanges.map((c) => c.answer), ['replaced', 'waiting']);
  await customer.put(`/api/orders/${_id}/price-change/refuse`).expect(200);
  await driver.put(`/api/orders/${_id}/price-change`, { price: 22 }).expect(200);
  await customer.put(`/api/orders/${_id}/price-change/accept`, { price: 22 }).expect(200);
  const file = await fileOf(admin, _id);
  assert.deepEqual(
    file.priceChanges.map((c) => [c.by, c.oldPrice, c.newPrice, c.note, c.answer]),
    [['driver', 20, 25, 'الطريق أطول', 'replaced'], ['driver', 20, 28, 'في انتظار', 'refused'], ['driver', 20, 22, '', 'agreed']],
  );
  assert.ok(file.priceChanges.every((c) => c.askedAt && c.answeredAt));
  // One nobody answered is over after half an hour.
  await driver.put(`/api/orders/${_id}/price-change`, { price: 24 }).expect(200);
  const old = new Date(Date.now() - 31 * 60_000);
  await OrderPriceChange.updateOne({ subject: _id, newPrice: 24 }, { $set: { askedAt: old } });
  await Order.updateOne({ _id }, { $set: { pendingPriceAt: old } });
  assert.ok((await fileOf(admin, _id)).priceChanges.some((c) => c.newPrice === 24 && c.answer === 'expired'));

  // An order from before the history: what it still holds is shown.
  const past = await h.order(customer, { status: 'completed', providerId: driver.id, price: 27, previousPrice: 20, priceNote: 'سبب قديم' });
  const [change] = (await fileOf(admin, past._id)).priceChanges;
  assert.deepEqual([change.oldPrice, change.newPrice, change.note, change.answer, change.askedAt], [20, 27, 'سبب قديم', 'applied', null]);
});

test('an order that lost its driver shows no change to a price of nothing', async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const admin = await h.dashboard();
  const takenOff = {
    team: (id) => admin.post(`/admin/orders/${id}/driver/remove`, { currentDriverId: String(driver.id), reason: 'متأخر كثير' }),
    customer: (id) => customer.post(`/api/offers/${id}/revoke-acceptance`),
    driver: (id) => driver.post(`/api/orders/${id}/cannot-deliver`, { reason: 'vehicle_breakdown' }),
  };
  for (const [by, leave] of Object.entries(takenOff)) {
    const { _id } = await h.order(customer);
    await h.accept(_id, customer, driver, 20);
    await driver.put(`/api/orders/${_id}/price-change`, { price: 25, note: 'الطريق أطول' }).expect(200);
    await customer.put(`/api/orders/${_id}/price-change/accept`, { price: 25 }).expect(200);
    await driver.put(`/api/orders/${_id}/price-change`, { price: 30 }).expect(200);
    const res = await leave(_id);
    assert.equal(res.status, 200, `${by}: ${res.text}`);
    const order = await read(_id);
    assert.deepEqual(
      [order.status, order.price, order.previousPrice, order.priceNote, order.pendingPrice, order.pendingPriceNote, order.pendingPriceAt],
      ['pending', 0, null, '', null, '', null], by,
    );
    assert.deepEqual((await fileOf(admin, _id)).priceChanges.map((c) => [c.oldPrice, c.newPrice, c.answer]), [[20, 25, 'agreed'], [25, 30, 'closed']], by);
  }
  // One left with the old field, open again or cancelled since.
  for (const status of ['pending', 'cancelled']) {
    const stale = await h.order(customer, { status, price: 0, previousPrice: 20 });
    assert.deepEqual((await fileOf(admin, stale._id)).priceChanges, [], status);
  }
});

test('a price nobody answered because the order moved on never becomes the customer’s silence', async () => {
  const [customer, shop] = [await h.account('customer'), await h.store()];
  const admin = await h.dashboard();
  const next = await h.account('provider');
  const later = () => new Date(Date.now() + 31 * 60_000);
  const reason = 'متأخر كثير';
  const moves = {
    remove: (id, driver) => admin.post(`/admin/orders/${id}/driver/remove`, { currentDriverId: String(driver.id), reason }),
    replace: (id, driver) => admin.post(`/admin/orders/${id}/driver/assign`, { driverId: String(next.id), price: 15, estimatedTime: 20, currentDriverId: String(driver.id), reason }),
    revoke: (id) => customer.post(`/api/offers/${id}/revoke-acceptance`),
    giveBack: (id, driver) => driver.post(`/api/orders/${id}/cannot-deliver`, { reason: 'vehicle_breakdown' }),
    cancel: (id) => customer.post(`/api/offers/${id}/cancel`),
    teamCancel: (id) => admin.post(`/admin/orders/${id}/cancel`, { reason }),
    teamComplete: (id) => admin.post(`/admin/orders/${id}/complete`, { reason: 'أكّد الزبون بالتلفون' }),
  };
  for (const [name, move] of Object.entries(moves)) {
    const driver = await h.account('provider');
    const { _id } = await h.order(customer);
    await h.accept(_id, customer, driver, 20);
    await driver.put(`/api/orders/${_id}/price-change`, { price: 25 }).expect(200);
    const res = await move(_id, driver);
    assert.equal(res.status, 200, `${name}: ${res.text}`);
    const [change] = await priceChangesOf('order', await read(_id), { now: later() });
    assert.equal(change.answer, 'closed', name);
    assert.ok(Date.now() - new Date(change.answeredAt) < 60_000, name);
    if (name !== 'replace') continue;
    // The next driver's own question is his, and really runs out.
    await next.put(`/api/orders/${_id}/price-change`, { price: 18 }).expect(200);
    assert.deepEqual((await priceChangesOf('order', await read(_id), { now: later() })).map((c) => c.answer), ['closed', 'expired']);
  }

  for (const cancel of [
    (id) => shop.put(`/api/store-orders/store/${id}/cancel`, { reason: 'خلص الصنف' }),
    (id) => admin.post(`/admin/stores/orders/${id}/cancel`, { reason }),
  ]) {
    const storeOrder = await StoreOrder.create({
      storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: 'عصير', phone: '0590000011',
      location: 'البيرة', status: 'preparing', goodsPrice: 30, pricedAt: new Date(), agreedAt: new Date(),
    });
    await shop.put(`/api/store-orders/store/${storeOrder._id}/price-change`, { goodsPrice: 35 }).expect(200);
    const res = await cancel(storeOrder._id);
    assert.equal(res.status, 200, res.text);
    const [change] = await priceChangesOf('storeOrder', await StoreOrder.findById(storeOrder._id).lean(), { now: later() });
    assert.equal(change.answer, 'closed');
  }
});

test("a store's price change is kept too", async () => {
  const [customer, shop] = [await h.account('customer'), await h.store()];
  const storeOrder = await StoreOrder.create({
    storeId: shop.storeId, storeUserId: shop.id, customerId: customer.id, description: 'عصير', phone: '0590000011',
    location: 'البيرة', status: 'preparing', goodsPrice: 30, pricedAt: new Date(), agreedAt: new Date(),
  });
  await shop.put(`/api/store-orders/store/${storeOrder._id}/price-change`, { goodsPrice: 35, note: 'غلي الصنف' }).expect(200);
  await customer.put(`/api/store-orders/${storeOrder._id}/price-change/accept`, { goodsPrice: 35 }).expect(200);
  const admin = await h.dashboard();
  const file = (await admin.get(`/admin/stores/orders/${storeOrder._id}/file`).expect(200)).body.file;
  assert.deepEqual(
    file.priceChanges.map((c) => [c.by, c.oldPrice, c.newPrice, c.note, c.answer]),
    [['store', 30, 35, 'غلي الصنف', 'agreed']],
  );
  assert.equal(file.people.store.id, String(shop.id));
});

test('what happened on the order, in order, with who did it', async () => {
  const [customer, driver, next] = [await h.account('customer'), await h.account('provider'), await h.account('provider')];
  const { _id } = await h.order(customer);
  await h.accept(_id, customer, driver, 20);
  const admin = await h.dashboard();
  await admin.post(`/admin/orders/${_id}/driver/assign`, {
    driverId: String(next.id), price: 25, estimatedTime: 20, currentDriverId: String(driver.id), reason: 'سيارته تعطلت',
  }).expect(200);
  await Order.updateOne({ _id }, { $set: { deliveryCodeLockedUntil: new Date(Date.now() + 15 * 60_000) } });
  const report = await Report.create({
    reportId: 'RPT-TL-1', reportType: 'driver', reporter: 'زبون', reporterId: customer.id, reportedPublicId: driver.publicId,
    category: 'تأخير', content: 'تأخر السائق', orderId: _id,
  });
  await h.settle();
  const file = await fileOf(admin, _id);
  const all = texts(file);
  assert.match(all, /أرسل الزبون/);
  assert.match(all, /وصل عرض من السائق provider/);
  assert.match(all, /بدّل فريق سويفورا \(صاحب المنصة\) السائق .* وعيّن السائق .* بسعر 25 ₪ \(السبب: سيارته تعطلت\)/);
  assert.match(all, /رمز الاستلام غلط/);
  assert.match(all, /شكوى «تأخير»/);
  assert.equal(all.match(new RegExp(next.name, 'g')).length, 1, 'giving him the order is one line, not three');
  const times = file.timeline.map((row) => new Date(row.at).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  // Without the reports permission the report is not mentioned.
  assert.doesNotMatch(texts(await fileOf(await h.dashboard(['orders.view']), _id)), /بلاغ/);
  // The report's own file tells the same story, the driver taken off by
  // name too, and nobody's old or new number.
  await admin.put(`/admin/orders/${_id}/details`, { phone: '0590000066' }).expect(200);
  const story = (await incidentFile(report.toObject())).timeline.map((row) => row.text).join('\n');
  assert.match(story, new RegExp(`بدّل فريق سويفورا \\(صاحب المنصة\\) السائق ${driver.name} .* وعيّن السائق ${next.name} .* بسعر 25 ₪ \\(السبب: سيارته تعطلت\\)`));
  assert.match(story, /هذا البلاغ/);
  assert.doesNotMatch(story, /انقبل عرض السائق/, 'the customer accepted no offer of his');
  assert.match(story, /عدّل فريق سويفورا \(صاحب المنصة\) الطلب\. رقم التواصل/);
  assert.doesNotMatch(story, /0590000011|0590000066/);
});

test("the driver's place is given only while he has the order", async () => {
  const [customer, driver] = [await h.account('customer'), await h.account('provider')];
  const { _id } = await h.order(customer, { dropoff: { lat: 31.95, lng: 35.21 } });
  await User.updateOne({ _id: driver.id }, { $set: { lastLatitude: 31.9, lastLongitude: 35.2, lastLocationUpdate: new Date(Date.now() - 180_000) } });
  const admin = await h.dashboard(['orders.view']);
  const place = () => admin.get(`/admin/orders/${_id}/location`);
  assert.equal((await place()).status, 409);
  await h.accept(_id, customer, driver);
  const { location } = (await place()).body;
  assert.deepEqual([location.driver.lat, location.driver.lng, location.driver.stale], [31.9, 35.2, false]);
  assert.ok(location.driver.secondsAgo >= 180 && location.driver.secondsAgo < 200);
  assert.equal(location.target, 'dropoff');
  assert.ok(location.metresLeft > 5000 && location.metresLeft < 6500);
  // A place outside the country is no place.
  await User.updateOne({ _id: driver.id }, { $set: { lastLatitude: 48.8, lastLongitude: 2.3 } });
  assert.equal((await place()).body.location.driver, null);
  await Order.updateOne({ _id }, { $set: { status: 'completed' } });
  const over = await place();
  assert.equal(over.status, 409);
  assert.ok(!('location' in over.body));
  assert.equal((await (await h.dashboard(['users.view'])).get(`/admin/orders/${_id}/location`)).status, 403);
});

test('team notes on an order, a store order and a report stay with the team', async () => {
  const [customer, shop] = [await h.account('customer'), await h.store()];
  const { storeOrderId, orderId } = await h.readyStoreOrder(customer, shop);
  const report = await Report.create({
    reportId: 'RPT-NOTE-1', reportType: 'store', reporter: 'زبون', reportedPublicId: shop.publicId, category: 'أخرى', content: 'بلاغ',
  });
  const [owner, writer, other] = [
    await h.dashboard(),
    await h.dashboard(['orders.view', 'stores.view', 'reports.view']),
    await h.dashboard(['orders.view', 'stores.view', 'reports.view']),
  ];
  const stranger = await h.dashboard(['users.view']);
  h.world.emitted.length = 0;
  for (const url of [`/admin/orders/${orderId}`, `/admin/stores/orders/${storeOrderId}`, `/admin/reports/${report._id}`]) {
    assert.equal((await stranger.get(`${url}/notes`)).status, 403);
    assert.equal((await stranger.post(`${url}/notes`, { note: 'لا' })).status, 403);
    assert.equal((await writer.post(`${url}/notes`, { note: '  ' })).status, 400);
    await writer.post(`${url}/notes`, { note: 'اتصلنا بالزبون' }).expect(201);
    const [note] = (await owner.get(`${url}/notes`).expect(200)).body.notes;
    assert.equal(note.text, 'اتصلنا بالزبون');
    const id = note.id || note._id;
    assert.equal((await other.del(`${url}/notes/${id}`)).status, 403, 'someone else’s note');
    await writer.del(`${url}/notes/${id}`).expect(200);
    assert.equal((await owner.get(`${url}/notes`)).body.notes.length, 0);
    assert.equal((await owner.get(`${url}/notes/archive`).expect(200)).body.notes.length, 1);
    await writer.post(`${url}/notes`, { note: 'اتصلنا بالزبون' }).expect(201);
  }
  assert.equal((await owner.post('/admin/orders/aaaaaaaaaaaaaaaaaaaaaaaa/notes', { note: 'لا' })).status, 404);
  // Nothing of it reaches the apps.
  assert.equal((await h.notesTo(customer)).length + (await h.notesTo(shop)).length, 0);
  assert.ok(!JSON.stringify((await customer.get(`/api/orders/${orderId}`).expect(200)).body).includes('اتصلنا'));
  assert.ok(!JSON.stringify(h.world.emitted).includes('اتصلنا'));

  // They go with what they are about.
  await owner.del('/admin/reports/RPT-NOTE-1').expect(200);
  assert.equal(await AccountNote.countDocuments({ kind: 'report' }), 0);
  await AccountNote.create({ kind: 'report', subject: '64b000000000000000000001', text: 'قديم', authorName: 'موظف', authorId: '64b000000000000000000002' });
  assert.equal(await removeOrphanReportNotes(), 1);
  await owner.put(`/admin/orders/${orderId}/details`, { phone: '0590000055' }).expect(200);
  await forgetTeamRecordsOf(customer.id);
  assert.equal(await AccountNote.countDocuments(), 0);
  const [event] = await OrderEvent.find().lean();
  assert.deepEqual(event.changes, [{ field: 'phone', from: '', to: '' }]);
});

test('deleting an account for good leaves nothing of its orders in the staff log', async () => {
  const [customer, driver, shop] = [await h.account('customer'), await h.account('provider'), await h.store()];
  const admin = await h.dashboard();
  const { _id } = await h.order(customer);
  await admin.put(`/admin/orders/${_id}/details`, { phone: '0590000077', location: 'خلف المدرسة' }).expect(200);
  await admin.post(`/admin/orders/${_id}/notes`, { note: 'ساكن فوق الصيدلية' }).expect(201);
  await admin.post(`/admin/orders/${_id}/driver/assign`, { driverId: String(driver.id), price: 25, estimatedTime: 20, currentDriverId: '' }).expect(200);
  await admin.post(`/admin/orders/${_id}/driver/remove`, { currentDriverId: String(driver.id), reason: 'متأخر كثير' }).expect(200);
  const { storeOrderId } = await h.readyStoreOrder(customer, shop, { dropoff: h.PLACE });
  await admin.put(`/admin/stores/orders/${storeOrderId}/details`, { phone: '0590000088' }).expect(200);
  // Somebody else's order, whose lines stay.
  const other = await h.order(await h.account('customer'));
  await admin.put(`/admin/orders/${other._id}/details`, { phone: '0590000099' }).expect(200);
  await h.settle();
  const log = async (id) => JSON.stringify(await StaffActivity.find(id ? { 'target.id': String(id) } : {}).lean());
  for (const said of ['0590000077', 'خلف المدرسة', 'ساكن فوق الصيدلية', '0590000088', driver.name]) assert.ok((await log()).includes(said), said);

  // The driver first: the order he was taken off no longer holds him.
  const archive = (person, role) => ({ _id: person.id, userId: person.id, role, publicId: person.publicId, documents: [] });
  await purgeDeletedAccount(archive(driver, 'provider'));
  assert.ok(!(await log(_id)).includes(driver.name));
  assert.ok((await log()).includes('0590000088'), 'an order he never had is left alone');
  await purgeDeletedAccount(archive(customer, 'customer'));
  const left = await log();
  for (const said of ['0590000077', '0590000011', 'خلف المدرسة', 'ساكن فوق الصيدلية', '0590000088']) {
    assert.ok(!(await log(_id)).includes(said) && !(await log(storeOrderId)).includes(said), said);
  }
  assert.ok(left.includes('0590000099'));
  assert.ok(await StaffActivity.findOne({ 'target.id': String(_id), action: 'تعديل تفاصيل طلب' }).lean(), 'what was done stays');
  // The store's order keeps its figures, not the number and the place.
  const kept = await StoreOrder.findById(storeOrderId).lean();
  assert.deepEqual([kept.phone, kept.location, kept.dropoff, kept.goodsPrice], ['', '', null, 40]);
});
