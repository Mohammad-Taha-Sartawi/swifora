// «شو بده موافقتك» through the real routes: an action the owner added
// becomes a request his yes runs once, one he took off goes straight, and
// what already waits keeps its rule.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const h = require('./staffHarness');
const Admin = require('../src/models/Admin');
const Feedback = require('../src/models/Feedback');
const RejectedSignup = require('../src/models/RejectedSignup');
const Report = require('../src/models/Report');
const ScheduledBroadcast = require('../src/models/ScheduledBroadcast');
const StaffRequest = require('../src/models/StaffRequest');
const Store = require('../src/models/Store');
const StoreCategory = require('../src/models/StoreCategory');
const StoreItem = require('../src/models/StoreItem');
const User = require('../src/models/User');
const { ALL_PERMISSIONS, ROUTE_RULES, ruleFor } = require('../src/services/adminPermissions');
const { isoDay } = require('../src/services/displayTime');
const { providerDocumentId } = require('../src/services/providerDocumentStorage');
const { PARTS, partOf } = require('../src/services/requestSubject');
const { seenBy, staleBecause } = require('../src/services/staleRequests');

before(() => h.start('swifora_approval_rules'));
after(h.stop);
beforeEach(h.clean);

const FREEZE = 'PUT /admin/users/:id/status';
const page = async (boss) => (await boss.get('/admin/approval-rules').expect(200)).body;
const onNow = (body) => body.groups.flatMap((group) => group.actions).filter((action) => action.on).map((action) => action.key);
const save = async (boss, change) => {
  const now = await page(boss);
  return boss.put('/admin/approval-rules', { on: change(onNow(now)), version: now.version });
};
const add = async (boss, ...keys) => assert.equal((await save(boss, (on) => [...on, ...keys])).status, 200);
const take = async (boss, ...keys) => assert.equal((await save(boss, (on) => on.filter((key) => !keys.includes(key)))).status, 200);
const freeze = (id) => [`/admin/users/${id}/status`, { status: 'inactive', reason: 'إزعاج السائقين بالطلبات' }];
const statusOf = async (id) => (await User.findById(id).lean()).status;

test('added: the press waits for the owner, runs once with his yes, and the owner is never asked', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['users.view', 'users.status']);
  const staff = await h.browserOf(account);
  const [one, two, three] = [await h.user('customer'), await h.user('customer'), await h.user('customer')];
  await staff.put(...freeze(one._id)).expect(200);
  assert.notEqual(await statusOf(one._id), 'active', 'as today');

  await add(boss, FREEZE);
  const refused = await staff.put(...freeze(two._id));
  assert.equal(refused.status, 403, refused.text);
  assert.equal(refused.body.requestable, true);
  assert.equal(refused.body.permissionLabel, '', 'he has the permission');
  assert.equal(await statusOf(two._id), 'active');
  const [url, body] = freeze(two._id);
  assert.equal((await staff.put(url, body, h.askOwner('ضروري'))).status, 202);
  assert.equal((await staff.put(url, body, h.askOwner('ضروري'))).body.existing, true, 'pressed twice');
  const [waiting] = (await boss.get('/admin/staff-requests').expect(200)).body.requests;
  assert.equal(waiting.byRule, true);
  assert.ok(waiting.summary.includes(two.fullName));
  const line = await h.logged({ statusCode: 202 });
  assert.equal(line.changes.length, 0, 'nothing happened yet');

  const [first, second] = await Promise.all([1, 2].map(() => boss.post(`/admin/staff-requests/${waiting.id}/approve`)));
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  assert.notEqual(await statusOf(two._id), 'active');
  assert.equal((await StaffRequest.findById(waiting.id).lean()).status, 'used');
  await staff.put(...freeze(three._id)).expect(403);
  await boss.put(...freeze(three._id)).expect(200);
});

test('stale: what it was about changed, so his yes runs nothing', async () => {
  const boss = await h.owner();
  const staff = await h.browserOf(await h.staffAccount(['users.view', 'users.status']));
  const person = await h.user('customer');
  await add(boss, FREEZE);
  const [url, body] = freeze(person._id);
  await staff.put(url, body, h.askOwner()).expect(202);
  await User.updateOne({ _id: person._id }, { $set: { status: 'blocked' } });
  const { id } = (await boss.get('/admin/staff-requests')).body.requests[0];
  const answer = (await boss.post(`/admin/staff-requests/${id}/approve`).expect(200)).body.request;
  assert.equal(answer.status, 'failed');
  assert.match(answer.result.message, /تغيّر من بعد ما انطلب/);
  assert.equal(await statusOf(person._id), 'blocked');
});

test('exempt: one trusted staff member does it alone, the other still asks', async () => {
  const boss = await h.owner();
  const [trusted, other] = [await h.staffAccount(['users.view', 'users.status']), await h.staffAccount(['users.view', 'users.status'])];
  const [a, b] = [await h.browserOf(trusted), await h.browserOf(other)];
  const [one, two] = [await h.user('customer'), await h.user('customer')];
  await add(boss, FREEZE);
  const exempt = (id, body) => boss.put(`/admin/approval-rules/staff/${id}`, body);
  await exempt(trusted.id, { exempt: ['commissionReset'], seen: [] }).expect(400);
  await exempt(trusted.id, { exempt: ['DELETE /admin/users/:id'], seen: [] }).expect(409);
  await exempt(trusted.id, { exempt: [FREEZE], seen: [] }).expect(200);
  await exempt(trusted.id, { exempt: [], seen: [] }).expect(409);
  await a.put(...freeze(one._id)).expect(200);
  await b.put(...freeze(two._id)).expect(403);
  // Taken off and put back: nobody is quietly exempt from before.
  await take(boss, FREEZE);
  await b.put(...freeze(two._id)).expect(200);
  assert.deepEqual((await Admin.findById(trusted.id).lean()).approvalExempt, []);
});

test('a kind taken off goes straight; a request that waits on the same account keeps its rule', async () => {
  const boss = await h.owner();
  const staff = await h.browserOf(await h.staffAccount(['drivers.view']));
  const [one, two] = [await h.user('provider'), await h.user('provider')];
  const press = (id) => staff.put(`/admin/drivers/${id}/free-month`, { mode: 'extend', days: 5 });
  assert.equal((await press(one._id)).body.code, 'OWNER_APPROVAL_REQUIRED', 'as today');
  await staff.post('/admin/staff-requests', { kind: 'driverFreeMonth', targetId: String(one._id), mode: 'extend', days: 5, reason: 'السائق كان مريض أسبوع كامل' }).expect(200);
  await take(boss, 'driverFreeMonth');
  assert.deepEqual((await staff.get('/admin/staff-requests/mine')).body.free, ['driverFreeMonth']);
  assert.equal((await press(one._id)).body.code, 'OWNER_APPROVAL_REQUIRED', 'it waits for him');
  assert.notEqual((await press(two._id)).body.code, 'OWNER_APPROVAL_REQUIRED');
  const { id } = (await boss.get('/admin/staff-requests')).body.requests[0];
  await boss.post(`/admin/staff-requests/${id}/approve`).expect(200);
  assert.notEqual((await press(one._id)).body.code, 'OWNER_APPROVAL_REQUIRED', 'approved, once');
});

test('an added action taken off: the one that waits still needs his yes', async () => {
  const boss = await h.owner();
  const staff = await h.browserOf(await h.staffAccount(['users.view', 'users.status']));
  const person = await h.user('customer');
  await add(boss, FREEZE);
  const [url, body] = freeze(person._id);
  const sent = await staff.put(url, body, h.askOwner()).expect(202);
  await take(boss, FREEZE);
  await staff.put(url, body).expect(403);
  await staff.post(`/admin/staff-requests/${sent.body.request.id}/cancel`).expect(200);
  await staff.put(url, body).expect(200);
});

test('the driver form cannot go around a status that needs his yes', async () => {
  const boss = await h.owner();
  const staff = await h.browserOf(await h.staffAccount(['drivers.view', 'drivers.edit', 'drivers.status']));
  const driver = await h.user('provider');
  const number = driver.phoneNumbers[0].number;
  const form = { fullName: driver.fullName, email: driver.email, phone: number, area: driver.area, governorate: driver.governorate, publicId: driver.publicId };
  await add(boss, 'PUT /admin/drivers/:id/status');
  const res = await staff.put(`/admin/drivers/${driver._id}/profile`, { ...form, status: 'inactive', freezeReason: 'رخصته خالصة', reason: 'رخصته خالصة' });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.body.requestable, true);
  assert.equal(await statusOf(driver._id), 'active');
});

test('the page: owner only, wrong input, two screens, and back to how it came', async () => {
  const boss = await h.owner();
  const staff = await h.browserOf(await h.staffAccount(['users.view']));
  await staff.get('/admin/approval-rules').expect(403);
  await staff.put('/admin/approval-rules', { on: [], version: 0 }).expect(403);
  const first = await page(boss);
  assert.equal(first.usual, true);
  await boss.put('/admin/approval-rules', { on: ['POST /admin/staff'], version: 0 }).expect(400);
  await boss.put('/admin/approval-rules', { on: 'x', version: 0 }).expect(400);
  // The locked ones stay whatever is sent.
  const none = (await boss.put('/admin/approval-rules', { on: [], version: 0 }).expect(200)).body;
  assert.equal(onNow(none).length, 11);
  assert.equal(none.usual, false);
  await boss.put('/admin/approval-rules', { on: onNow(first), version: 0 }).expect(409);
  assert.ok((await h.logged({ action: 'تغيير شو بده موافقة المدير', success: true })).changes.length > 5);
  const back = (await boss.post('/admin/approval-rules/reset', { version: none.version }).expect(200)).body;
  assert.deepEqual([back.usual, onNow(back)], [true, onNow(first)]);
});

test('about one item of a store: the owner reads which one, and one changed since is left alone', async () => {
  const boss = await h.owner();
  const staff = await h.browserOf(await h.staffAccount(['stores.view', 'stores.catalog']));
  const blind = await h.browserOf(await h.staffAccount(['stores.catalog']));
  const account = await h.user('store');
  const store = await Store.create({ userId: account._id, name: 'دكان السرو', phone: '0590000001', governorate: 'رام الله والبيرة', area: 'Al-Bireh', location: { lat: 31.9, lng: 35.2 }, sectionId: account._id });
  const section = await StoreCategory.create({ storeId: store._id, name: 'معجنات' });
  const item = (name) => StoreItem.create({ storeId: store._id, categoryId: section._id, name, price: 5 });
  const [cake, pie, bread] = [await item('كعك بسمسم'), await item('فطيرة'), await item('خبز')];
  await add(boss, 'PUT /admin/stores/:id/catalog/items/:itemId/hidden');
  const ask = (who, one) => who.put(`/admin/stores/${store._id}/catalog/items/${one._id}/hidden`, { hidden: true, reason: 'صورة مش مناسبة' }, h.askOwner('شفته بالقائمة')).expect(202);
  const first = await ask(staff, cake);
  const second = await ask(staff, pie);
  const third = await ask(blind, bread);
  const { requests } = (await boss.get('/admin/staff-requests')).body;
  const said = (sent) => requests.find((row) => row.id === sent.body.request.id).details.fields.filter((field) => field.label === 'بالتحديد').map((field) => field.value);
  assert.deepEqual(said(first), ['الصنف «كعك بسمسم» (5.00 ₪)']);
  assert.deepEqual(said(third), [], 'he may not read the list himself');

  await StoreItem.updateOne({ _id: pie._id }, { $set: { price: 9 } });
  const approve = async (sent) => (await boss.post(`/admin/staff-requests/${sent.body.request.id}/approve`).expect(200)).body.request;
  const done = await approve(first);
  assert.equal(done.status, 'used', done.result?.message);
  const answer = await approve(second);
  assert.equal(answer.status, 'failed');
  assert.match(answer.result.message, /تغيّر من بعد ما انطلب/);
  assert.deepEqual((await StoreItem.find({ adminHidden: true }).lean()).map((row) => row.name), ['كعك بسمسم']);
});

test('a report handed over, a sign-up put back and a papers page seen: asked, said in words, and run by his yes', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['reports.view', 'reports.assign', 'registrations.view', 'registrations.reject', 'drivers.view', 'drivers.documents', 'users.view', 'users.add', 'feedback.view', 'feedback.reply']);
  const staff = await h.browserOf(account);
  const lina = await h.staffAccount(['reports.view'], { fullName: 'لينا الدعم' });
  const driver = await h.user('provider');
  const person = await h.user('customer');
  await Report.create({ reportId: 'RPT-7', reportType: 'driver', reporter: 'أم أحمد', reportedPublicId: driver.publicId, reportedUserId: driver._id, category: 'تأخير', content: 'تأخر' });
  const suggestion = await Feedback.create({ userId: person._id, role: 'customer', fullName: person.fullName, category: 'suggestion', message: 'لو في زر أكبر' });
  const refusal = await RejectedSignup.create({ email: 'again@example.test', role: 'provider', password: 'x', reason: 'الصورة غير واضحة', name: 'سائق مرفوض' });
  for (const key of ['PUT /admin/reports/:id/holder', 'POST /admin/refused-signups/drivers/:id/return', 'POST /admin/driver-papers/:id/seen', 'PUT /admin/feedback/:id/reply', 'POST /admin/users']) {
    // eslint-disable-next-line no-await-in-loop
    await add(boss, key);
  }
  const requestOf = async (answer) => {
    assert.equal(answer.status, 202, answer.text);
    return (await boss.get('/admin/staff-requests')).body.requests.find((row) => row.id === answer.body.request.id);
  };
  const approve = async (row) => (await boss.post(`/admin/staff-requests/${row.id}/approve`).expect(200)).body.request;

  const handing = await requestOf(await staff.put('/admin/reports/RPT-7/holder', { to: lina.id, seen: '' }, h.askOwner()));
  assert.equal(handing.details.fields.find((field) => field.label === 'بالتحديد').value, 'الشكوى RPT-7، هلأ مش مع حدا، وبدها تصير مع لينا الدعم');
  assert.equal((await approve(handing)).status, 'used');
  assert.equal((await Report.findOne({ reportId: 'RPT-7' }).lean()).holderName, 'لينا الدعم');

  const back = await requestOf(await staff.post(`/admin/refused-signups/drivers/${refusal._id}/return`, {}, h.askOwner()));
  assert.match(back.summary, /ترجيع طلب سائق مرفوض: طلب مرفوض: سائق مرفوض/);
  const ran = await approve(back);
  // It reached the page's own answer: this one was refused before its form was kept.
  assert.match(ran.result.message, /خلي صاحبه يسجّل من جديد/);

  assert.equal((await approve(await requestOf(await staff.post(`/admin/driver-papers/${driver._id}/seen`, {}, h.askOwner())))).status, 'used');
  const reply = await approve(await requestOf(await staff.put(`/admin/feedback/${suggestion._id}/reply`, { text: 'كبّرنا الزر، شكراً', seen: 0 }, h.askOwner())));
  assert.equal(reply.status, 'used', reply.result?.message);
  assert.equal((await Feedback.findById(suggestion._id).lean()).reply.text, 'كبّرنا الزر، شكراً');
});

test('every part of a record a request may be about is found, said and noticed when it changes', async () => {
  const id = () => new mongoose.Types.ObjectId();
  const [account, record] = [id(), id()];
  const at = new Date('2026-12-20T10:00:00Z');
  const driver = await h.user('provider');
  const storageKey = '0a1b2c3d-1111-4222-8333-444455556666.pdf';
  await User.collection.updateOne({ _id: driver._id }, { $set: { providerDocuments: [{ kind: 'other', description: 'رخصة', storageKey, contentType: 'application/pdf', size: 1, uploadedAt: at }] } });
  const documentId = providerDocumentId((await User.findById(driver._id).select('+providerDocuments').lean()).providerDocuments[0]);
  const person = await h.user('customer', { fullName: 'زبون التأمين' });
  // [method, path, collection, the record, what is said, what moves]
  const cases = [
    ['DELETE', `/admin/drivers/${account}/notes/${record}`, 'AccountNote', { kind: 'driver', subject: account, text: 'حكينا معه' }, 'الملاحظة: حكينا معه', { removedAt: at }],
    ['POST', `/admin/stores/orders/${account}/chat/${record}/remove`, 'StoreOrderChatMessage', { storeOrderId: account, sender: 'store', text: 'كلام', createdAt: at }, 'رسالة من المتجر (', { removedAt: at }],
    ['POST', `/admin/orders/${account}/chat/${record}/remove`, 'OrderChatMessage', { orderId: account, sender: 'provider', imageId: id(), createdAt: at }, 'صورة من السائق (', { removedAt: at }],
    ['POST', `/admin/orders/${account}/offers/${record}/reject`, 'Offer', { orderId: account, price: 15, status: 'pending', createdAt: at }, 'عرض 15.00 ₪ (', { price: 20 }],
    ['DELETE', `/admin/users/${account}/blocks/${record}`, 'AccountBan', { kind: 'phone', key: '0590000009', active: true, createdAt: at }, 'حظر رقم من ', { active: false }],
    ['POST', `/admin/drivers/${account}/name-requests/${record}/approve`, 'DriverNameRequest', { userId: account, name: 'اسم جديد', status: 'pending' }, 'الاسم الجديد: اسم جديد', { status: 'replaced' }],
    ['POST', `/admin/stores/${account}/change-requests/${record}/reject`, 'StoreChangeRequest', { storeId: account, message: 'غيروا الاسم', status: 'pending' }, 'المتجر طلب: غيروا الاسم', { status: 'done' }],
    ['PUT', `/admin/ratings/store/${account}/${record}`, 'StoreRating', { storeId: account, storeOrderId: account, rating: 2 }, 'تقييم 2 من 5 على الطلب #', { hiddenAt: at }],
    ['PUT', `/admin/ratings/driver/${account}/${record}`, 'Rating', { providerId: account, orderId: account, rating: 3 }, 'تقييم 3 من 5 على الطلب #', { hiddenAt: at }],
    ['PUT', `/admin/ratings/customer/${account}/${record}`, 'CustomerRating', { customerId: account, orderId: account, rating: 4 }, 'تقييم 4 من 5 على الطلب #', { hiddenAt: at }],
    ['POST', `/admin/insurance/cases/${record}/decide`, 'InsuranceCase', { customerId: person._id, orderId: account, status: 'open' }, 'على الزبون زبون التأمين', { status: 'waived' }],
    ['POST', `/admin/app-update/${record}/withdraw`, 'AppUpdateNotice', { title: 'نسخة جديدة' }, 'الإشعار «نسخة جديدة»', { withdrawnAt: at }],
    ['PUT', '/admin/reports/RPT-9/holder', 'Report', { reportId: 'RPT-9', status: 'in-review', holderId: account, holderName: 'سمير' }, 'الشكوى RPT-9، هلأ مع سمير', { holderId: record }],
    ['DELETE', `/admin/deleted-accounts/${record}`, 'DeletedAccount', { fullName: 'اسم المحذوف', publicId: '5' }, 'حساب اسم المحذوف (ID 5)', null],
  ];
  for (const [method, path, model, fields, said, moves] of cases) {
    const { collection } = mongoose.model(model);
    // eslint-disable-next-line no-await-in-loop
    await collection.insertOne({ _id: record, ...fields });
    const matched = ruleFor(method, path);
    // eslint-disable-next-line no-await-in-loop
    const part = await partOf(matched);
    assert.ok(part?.text.includes(said), `${method} ${path}: ${part?.text}`);
    // eslint-disable-next-line no-await-in-loop
    const request = { seen: await seenBy(matched, {}), call: {}, createdAt: new Date() };
    // eslint-disable-next-line no-await-in-loop
    assert.equal(await staleBecause(request, matched), '', path);
    if (moves) {
      // eslint-disable-next-line no-await-in-loop
      await collection.updateOne({ _id: record }, { $set: moves });
      // eslint-disable-next-line no-await-in-loop
      assert.match(await staleBecause(request, matched), /تغيّر من بعد ما انطلب/, path);
    }
    // eslint-disable-next-line no-await-in-loop
    await collection.deleteOne({ _id: record });
    // eslint-disable-next-line no-await-in-loop
    assert.match(await staleBecause(request, matched), /ما عاد موجود/, path);
  }
  const tick = ruleFor('PUT', `/admin/drivers/${driver._id}/badge-conditions/rated`);
  assert.equal((await partOf(tick)).text, 'الشرط «قيّم التطبيق»، هلأ مش معلَّم');
  const asked = { seen: await seenBy(tick, {}), call: {}, createdAt: new Date() };
  await User.collection.updateOne({ _id: driver._id }, { $set: { badgeTicks: { rated: { at } } } });
  assert.match(await staleBecause(asked, tick), /تغيّر من بعد ما انطلب/);
  const paper = await partOf(ruleFor('DELETE', `/admin/drivers/documents/${driver._id}/files/${documentId}`));
  assert.match(paper.text, /الوثيقة: .*رخصة/);
  // Another account's note is not read through this one's address.
  await mongoose.model('AccountNote').collection.insertOne({ _id: record, kind: 'driver', subject: id(), text: 'سر' });
  assert.equal((await partOf(ruleFor('DELETE', `/admin/drivers/${account}/notes/${record}`))).text, '');
  assert.deepEqual(PARTS.filter((part) => !ROUTE_RULES.some((rule) => rule.path.includes(part.inPath)) || (part.read && !ALL_PERMISSIONS.includes(part.read))), []);
});

test('sending a group message: with a day and a time it needs the same yes, and so does changing one that waits', async () => {
  const boss = await h.owner();
  await h.user('customer');
  const staff = await h.browserOf(await h.staffAccount(['broadcast.view', 'broadcast.users']));
  const text = { title: 'عرض', body: 'توصيل بنص السعر', audience: 'all' };
  const sendAt = `${isoDay(new Date(Date.now() + 5 * 24 * 60 * 60 * 1000))}T20:00`;
  const url = '/admin/broadcast/users/scheduled';
  const { id: before } = (await staff.post(url, { ...text, sendAt }).expect(201)).body;
  await add(boss, 'POST /admin/broadcast/:target');
  await staff.post('/admin/broadcast/users', text).expect(403);
  const refused = await staff.post(url, { ...text, sendAt }).expect(403);
  assert.equal(refused.body.requestable, true);
  await staff.put(`${url}/${before}`, { ...text, body: 'كلام ثاني', sendAt, seen: 1 }).expect(403);
  assert.deepEqual((await ScheduledBroadcast.find().lean()).map((one) => one.body), [text.body]);

  await staff.post(url, { ...text, title: 'بموافقة', sendAt }, h.askOwner()).expect(202);
  const [waiting] = (await boss.get('/admin/staff-requests?status=pending')).body.requests;
  await boss.post(`/admin/staff-requests/${waiting.id}/approve`).expect(200);
  assert.equal((await ScheduledBroadcast.findOne({ title: 'بموافقة' }).lean()).ownerApproved, true);
  // Taking one back sends nothing: it is his own line on the list.
  await staff.post(`${url}/${before}/cancel`).expect(200);
});
