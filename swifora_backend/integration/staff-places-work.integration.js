// A staff member of some governorates at work: the owner's form, orders with
// people from elsewhere, the owner's approvals, alerts, the live support
// page, what he holds, templates and group messages. That no route shows him
// anything else: staff-places.integration.js.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.UPLOAD_ROOT ||= fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-places-'));

const h = require('./staffHarness');
const { ahead, ago, populate, put } = require('./placesWorld');
const Admin = require('../src/models/Admin');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const BroadcastMessage = require('../src/models/BroadcastMessage');
const ChatMessage = require('../src/models/ChatMessage');
const Order = require('../src/models/Order');
const Report = require('../src/models/Report');
const ScheduledBroadcast = require('../src/models/ScheduledBroadcast');
const StaffRequest = require('../src/models/StaffRequest');
const Store = require('../src/models/Store');
const SupportLock = require('../src/models/SupportLock');
const User = require('../src/models/User');
const { ALL_PERMISSIONS } = require('../src/services/adminPermissions');
const { notifyAdmins, resetForTesting, setSenderForTesting } = require('../src/services/adminAlerts');
const { sendDue } = require('../src/services/broadcastSchedule');
const { isoDay } = require('../src/services/displayTime');
const { PERMISSIONS_VERSION } = require('../src/services/permissionVersions');
const { staffToChoose } = require('../src/services/reportHolders');
const { supportRoomOf, toSupport } = require('../src/services/supportLive');

before(() => h.start('swifora_staff_places_work'));
after(h.stop);
beforeEach(async () => {
  await h.clean();
  delete h.world.io.sockets;
  resetForTesting();
});

const NABLUS = { mark: 'نابلسيمميز', digit: '71', governorate: 'نابلس', area: 'Nablus' };
const HEBRON = { mark: 'خليليمميز', digit: '92', governorate: 'الخليل', area: 'Hebron' };
async function twoWorlds() {
  const section = await put('StoreSection', { name: 'قسم مشترك' });
  return { here: await populate({ ...NABLUS, sectionId: section._id }), there: await populate({ ...HEBRON, sectionId: section._id }) };
}
const every = [...ALL_PERMISSIONS];
const limitTo = (boss, account, governorates) => boss.put(`/admin/staff/${account.id}`, { governorates }).expect(200);

test('the form: all by default, some of them, and what the owner, the staff log and his page say', async () => {
  const boss = await h.owner();
  const listed = (await boss.get('/admin/staff').expect(200)).body;
  assert.ok(listed.governorates.includes('نابلس') && listed.governorates.length > 10);
  const add = (name, extra) => boss.post('/admin/staff', { fullName: name, email: `${name.length}@example.test`, permissions: ['orders.view'], permissionsVersion: PERMISSIONS_VERSION, ...extra });
  assert.deepEqual((await add('من صفحة قديمة').expect(200)).body.account.governorates, []);
  assert.deepEqual((await add('من نابلس وجنين بس', { governorates: ['جنين', 'Nablus'] }).expect(200)).body.account.governorates.sort(), ['جنين', 'نابلس'].sort());
  assert.equal((await add('غلط', { governorates: ['مكان مش موجود'] })).status, 400);
  assert.equal(await Admin.countDocuments({ fullName: 'غلط' }), 0);

  const account = await h.staffAccount(['orders.view', 'ads.view', 'ads.create'], { permissionsVersion: PERMISSIONS_VERSION });
  const everywhere = await h.browserOf(account);
  assert.doesNotMatch(everywhere.html, /<p class="places-(line|note)"/);
  assert.match(everywhere.html, /حساب بسويفورا/);
  await limitTo(boss, account, ['نابلس']);
  const [[room, event]] = h.world.emitted.filter(([, name]) => name === 'admin_permissions_changed');
  assert.deepEqual([room, event], [`admin:${account.id}`, 'admin_permissions_changed'], 'his open pages load again');
  const story = await h.logged({ 'changes.label': 'محافظات شغله' });
  assert.deepEqual(story.changes.map(({ label, from, to }) => [label, from, to]), [['محافظات شغله', 'كل المحافظات', 'نابلس']]);

  const page = (await everywhere.agent.get('/admin').expect(200)).text;
  assert.match(page, /<p class="places-line">[\s\S]{0,90}بتشتغل على: نابلس<\/p>/);
  assert.match(page, /data-admin-places="نابلس"/);
  assert.match(page, /<p class="places-note">[\s\S]{0,90}لمحافظاتك بس: نابلس<\/p>/);
  assert.match(page, /حساب بمحافظاتك/);
  assert.match(page, /data-admin-permissions="orders\.view ads\.view"/, 'without what is for the whole platform');
  assert.doesNotMatch(page, /staff-places\.js/, 'the choice is the owner\'s');
  assert.match(boss.html, /staff-places\.js/);
  assert.match(boss.html, /ما إله محافظة معروفة ما بيظهرله/);

  // A change that says nothing of them leaves them; the owner's own account has none.
  await boss.put(`/admin/staff/${account.id}`, { fullName: 'اسم جديد' }).expect(200);
  assert.deepEqual([...(await Admin.findById(account.id).lean()).governorates], ['نابلس']);
  await Admin.updateOne({ isOwner: true }, { $set: { governorates: ['نابلس'] } });
  await boss.get('/admin/staff').expect(200);
  // Back to all of them.
  await limitTo(boss, account, []);
  assert.doesNotMatch((await everywhere.agent.get('/admin')).text, /places-line"/);
});

test('it counts from his next request, on a page that is already open', async () => {
  const { here, there } = await twoWorlds();
  const boss = await h.owner();
  const account = await h.staffAccount(['orders.view', 'users.view']);
  const his = await h.browserOf(account);
  await his.get(`/admin/orders/${there.ids.order}/file`).expect(200);
  await limitTo(boss, account, ['نابلس']);
  const gone = await his.get(`/admin/orders/${there.ids.order}/file`).expect(404);
  // As for an id nobody has.
  assert.deepEqual((await his.get('/admin/orders/507f1f77bcf86cd799439011/file').expect(404)).body, gone.body);
  await his.get(`/admin/orders/${here.ids.order}/file`).expect(200);
});

test('an order of his shows its people wherever they live; their own files stay closed', async () => {
  const { here, there } = await twoWorlds();
  // A customer and a driver of Hebron in an order of Nablus.
  await Order.updateOne({ _id: here.ids.order }, { $set: { customerId: there.ids.user, providerId: there.ids.driver } });
  // And his own driver in an order of Hebron.
  await Order.updateOne({ _id: there.ids.order }, { $set: { providerId: here.ids.driver, description: 'طلب بالخليل بعيد' } });
  const [his, all] = [await h.browserOf(await h.staffAccount(every, { governorates: ['نابلس'] })), await h.browserOf(await h.staffAccount(every))];

  const file = (await his.get(`/admin/orders/${here.ids.order}/file`).expect(200)).text;
  assert.ok(file.includes(`زبون ${HEBRON.mark}`) && file.includes(`سائق ${HEBRON.mark}`));
  const listed = (await his.get(`/admin/orders?id=${here.ids.order}`).expect(200)).text;
  assert.ok(listed.includes(`زبون ${HEBRON.mark}`));
  for (const address of [`/admin/drivers/${there.ids.driver}/parts`, `/admin/users/${there.ids.user}/notes`, `/admin/chat/messages/user/${there.ids.user}`,
    `/admin/account-reports/customer/${there.ids.user}`, `/api/chat/admin/messages/${there.ids.user}`]) {
    // eslint-disable-next-line no-await-in-loop
    await his.get(address).expect(404);
  }
  assert.doesNotMatch((await his.get(`/admin/drivers/search?id=${there.publicId.driver}`)).text, new RegExp(HEBRON.mark));

  // His driver: the money is over all his orders, the orders of Hebron are not listed.
  const due = async (page) => (await page.get(`/admin/drivers/search?id=${here.publicId.driver}`).expect(200)).body;
  const [mine, whole] = [await due(his), await due(all)];
  assert.equal(JSON.stringify(mine).includes('طلب بالخليل بعيد'), false);
  assert.deepEqual([mine.driver?.commissionDue ?? mine.commissionDue, mine.driver?.dueCommission], [whole.driver?.commissionDue ?? whole.commissionDue, whole.driver?.dueCommission]);
  await his.get(`/admin/orders/${there.ids.order}/file`).expect(404);

  // Only his drivers may be put on his order.
  const drivers = (await his.get(`/admin/orders/${here.ids.waiting}/drivers`).expect(200)).text;
  assert.ok(!drivers.includes(HEBRON.mark));
  await his.post(`/admin/orders/${here.ids.waiting}/driver/assign`, { driverId: there.ids.blocked, reason: 'سبب' }).expect(404);
});

test('something with no known governorate is for those of all the governorates only', async () => {
  const { here } = await twoWorlds();
  await User.collection.updateOne({ _id: (await User.findById(here.ids.user))._id }, { $set: { governorate: '', area: '' } });
  await put('ContactRequest', { name: 'زائر مش معروف', email: 'v@example.test', text: 'سؤال', accessTokenHash: 'x', expiresAt: ahead(5) });
  const [his, all] = [await h.browserOf(await h.staffAccount(every, { governorates: ['نابلس'] })), await h.browserOf(await h.staffAccount(every))];
  await his.get(`/admin/users/${here.ids.user}/notes`).expect(404);
  await all.get(`/admin/users/${here.ids.user}/notes`).expect(200);
  assert.doesNotMatch((await his.get('/admin/users')).text, new RegExp(`زبون ${NABLUS.mark}`));
  assert.doesNotMatch((await his.get('/api/chat/admin/conversations')).text, /زائر/);
  assert.match((await all.get('/api/chat/admin/conversations')).text, /زائر/);
  // The area alone is enough when the governorate was never written.
  await User.collection.updateOne({ publicId: here.publicId.user }, { $set: { area: 'Nablus' } });
  await his.get(`/admin/users/${here.ids.user}/notes`).expect(200);
});

test('a yes of the owner does not open another governorate: asked before he was limited, or after', async () => {
  const { here, there } = await twoWorlds();
  const boss = await h.owner();
  const account = await h.staffAccount(['drivers.view', 'commissions.view', 'commissions.reset', 'users.view']);
  const his = await h.browserOf(account);
  const freeze = (world, headers) => his.put(`/admin/drivers/${world.ids.driver}/status`, { status: 'blocked', reason: 'شكاوى' }, headers);
  const ask = (world) => his.post('/admin/staff-requests', { kind: 'commissionReset', targetId: world.ids.driver, reason: 'لازم نصفّر حسابه' });

  // Before: two of Hebron waiting, one sensitive one already approved, and a page he may see for a day.
  const waits = (await freeze(there, h.askOwner('لازم')).expect(202)).body.request.id;
  const near = (await freeze(here, h.askOwner('لازم')).expect(202)).body.request.id;
  const money = (await ask(there).expect(200)).body.request.id;
  await boss.post(`/admin/staff-requests/${money}/approve`).expect(200);
  await limitTo(boss, account, ['نابلس']);

  const names = (await his.get('/admin/staff-requests/mine').expect(200)).text;
  assert.ok(!names.includes(HEBRON.mark) && names.includes(NABLUS.mark), 'his list is of his governorates');
  await his.put(`/admin/commissions/reset/${there.ids.driver}`).expect(404);
  h.world.emitted.length = 0;
  const late = await boss.post(`/admin/staff-requests/${waits}/approve`).expect(200);
  assert.equal(late.body.request.status, 'failed');
  assert.equal((await User.findById(there.ids.driver).lean()).status, 'active');
  assert.deepEqual(h.world.emitted.filter(([room]) => room === `admin:${account.id}`).filter(([, , data]) => JSON.stringify(data).includes(HEBRON.mark)), []);
  // What is of his still runs.
  assert.equal((await boss.post(`/admin/staff-requests/${near}/approve`).expect(200)).body.request.status, 'used');
  assert.equal((await User.findById(here.ids.driver).lean()).status, 'blocked');

  // After: it does not reach the owner.
  const count = await StaffRequest.countDocuments();
  await ask(there).expect(404);
  await freeze(there, h.askOwner('لازم')).expect(404);
  await his.post('/admin/staff-requests', { kind: 'driversFreeMonthAll', targetId: 'all', reason: 'شهر للكل' }).expect(403);
  await his.put('/admin/maintenance', { stopped: true }, h.askOwner('لازم')).expect(403);
  assert.equal(await StaffRequest.countDocuments(), count);
  // A page the owner opens for him is of his governorates too.
  const view = (await his.get('/admin/feedback').expect(403)).body;
  assert.equal(view.requestable, true);
  await StaffRequest.create({ adminId: account.id, adminName: 'x', kind: 'view', permission: 'feedback.view', permissionsVersion: PERMISSIONS_VERSION, summary: 'x', status: 'approved', approvedUntil: ahead(1), decidedAt: ago(0) });
  require('../src/services/permissionRequests').forgetViewGrants();
  const suggestions = (await his.get('/admin/feedback').expect(200)).text;
  assert.ok(suggestions.includes(NABLUS.mark) && !suggestions.includes(HEBRON.mark));
});

test('alerts: a limited member hears of his governorates only, on a browser registered before', async () => {
  const { here, there } = await twoWorlds();
  const boss = await h.owner();
  const [all, limited, other] = [await h.staffAccount(every), await h.staffAccount(every), await h.staffAccount(every, { governorates: ['جنين'] })];
  for (const [name, account] of Object.entries({ all, limited, other })) {
    // eslint-disable-next-line no-await-in-loop
    await AdminPushSubscription.create({ adminId: account.id, endpoint: `https://fcm.googleapis.com/${name}`, keys: { p256dh: 'k', auth: 'a' } });
  }
  let sent = [];
  setSenderForTesting(async (subscription) => { sent.push(subscription.endpoint.split('/').pop()); });
  const told = async (kind, about, now = Date.now()) => { sent = []; await notifyAdmins(kind, { about, now }); return sent.sort(); };
  assert.deepEqual(await told('driver-report', [['account', there.ids.driver]]), ['all', 'limited'], 'before he was limited');
  await limitTo(boss, limited, ['نابلس']);
  resetForTesting();
  setSenderForTesting(async (subscription) => { sent.push(subscription.endpoint.split('/').pop()); });
  const now = Date.now();
  assert.deepEqual(await told('driver-report', [['account', there.ids.driver]], now), ['all']);
  // One of his a moment later is not hidden behind the one he was not told of.
  assert.deepEqual(await told('driver-report', [['account', here.ids.driver]], now + 1000), ['limited']);
  assert.deepEqual(await told('delivery-unconfirmed', [['order', here.ids.order]], now), ['all', 'limited']);
  assert.deepEqual(await told('support', [], now), ['all'], 'about nobody known');
});

test('the live support page: each dashboard hears of its governorates, and changes room when he is limited', async () => {
  const { here, there } = await twoWorlds();
  const boss = await h.owner();
  const account = await h.staffAccount(['chat.view', 'chat.send']);
  const room = supportRoomOf({ governorates: ['نابلس'] });
  assert.equal(supportRoomOf({ governorates: [] }), 'support');
  h.world.io.sockets = { adapter: { rooms: new Map([['support', 1], [room, 1], [supportRoomOf({ governorates: ['الخليل'] }), 1]]) } };
  const heard = async (key) => {
    h.world.emitted.length = 0;
    await toSupport(h.world.io, key, 'support_message', { userId: key });
    return h.world.emitted.map(([to]) => to).sort();
  };
  assert.deepEqual(await heard(here.ids.user), ['support', room]);
  assert.deepEqual(await heard(there.ids.user), ['support', supportRoomOf({ governorates: ['الخليل'] })]);
  assert.deepEqual(await heard('contact:507f1f77bcf86cd799439011'), ['support']);

  const moves = [];
  const { in: inRoom } = h.world.io;
  h.world.io.in = (name) => ({ ...inRoom(name), socketsJoin: (to) => moves.push([name, 'join', to]), socketsLeave: (to) => moves.push([name, 'leave', to]) });
  try {
    await limitTo(boss, account, ['نابلس']);
  } finally {
    h.world.io.in = inRoom;
  }
  assert.deepEqual(moves.filter(([, what]) => what === 'join'), [[`admin:${account.id}`, 'join', room]]);
  assert.ok(moves.some(([, what, to]) => what === 'leave' && to === 'support'));
});

test('what he holds is free when it is not his any more, and he is not offered it', async () => {
  const { here, there } = await twoWorlds();
  const boss = await h.owner();
  const account = await h.staffAccount(['chat.view', 'chat.send', 'reports.view', 'reports.assign']);
  const mate = await h.browserOf(await h.staffAccount(every));
  for (const world of [here, there]) {
    // eslint-disable-next-line no-await-in-loop
    await SupportLock.create({ _id: world.ids.user, adminId: account.id, adminName: account.name });
    // eslint-disable-next-line no-await-in-loop
    await Report.updateOne({ reportId: world.ids.report }, { $set: { holderId: account.id, holderName: account.name, holderSince: new Date() } });
  }
  await limitTo(boss, account, ['نابلس']);
  assert.deepEqual((await SupportLock.find().lean()).map((lock) => String(lock._id)), [here.ids.user]);
  const holder = async (world) => (await Report.findOne({ reportId: world.ids.report }).lean()).holderName;
  assert.deepEqual([await holder(here), await holder(there)], [account.name, null]);
  const offered = async (world) => (await staffToChoose(world.ids.report)).some((person) => person.id === account.id);
  assert.deepEqual([await offered(here), await offered(there)], [true, false]);
  await mate.put(`/admin/reports/${there.ids.report}/holder`, { to: account.id, holderId: account.id, adminId: account.id, seen: '' }).expect(400);
  const his = await h.browserOf(account);
  await his.post(`/admin/reports/${there.ids.report}/holder/mine`, { seen: '' }).expect(404);
  assert.equal(await holder(there), null);
});

test('a template carries the governorates when he wants, or says nothing of them', async () => {
  const boss = await h.owner();
  const save = (name, extra) => boss.post('/admin/staff-templates', { name, permissions: ['chat.view'], permissionsVersion: PERMISSIONS_VERSION, ...extra });
  await save('دعم الشمال', { governorates: ['نابلس', 'جنين'] }).expect(200);
  await save('دعم وبس').expect(200);
  assert.equal((await save('غلط', { governorates: ['مش موجودة'] })).status, 400);
  const own = (await boss.get('/admin/staff')).body.templates.filter((template) => !template.ready);
  assert.deepEqual(own.map(({ name, governorates }) => [name, governorates && [...governorates].sort()]), [['دعم الشمال', ['نابلس', 'جنين'].sort()], ['دعم وبس', undefined]]);
  // New ticks take the governorates said with them.
  await boss.put(`/admin/staff-templates/${own[0].id}`, { permissions: ['orders.view'], permissionsVersion: PERMISSIONS_VERSION }).expect(200);
  const changed = (await boss.get('/admin/staff')).body.templates.find((template) => template.id === own[0].id);
  assert.equal(changed.governorates, undefined);
});

test('group messages: to one of his governorates, now, later, and after he is limited', async () => {
  await twoWorlds();
  const boss = await h.owner();
  const account = await h.staffAccount(every);
  const his = await h.browserOf(account);
  const text = { title: 'تنبيه', body: 'نص الرسالة هون.' };
  const day = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await BroadcastMessage.deleteMany({});
  await ScheduledBroadcast.deleteMany({});
  // Asked for while he had all of them.
  const later = (body) => his.post('/admin/broadcast/drivers/scheduled', { ...text, sendAt: `${day}T12:00`, ...body });
  const early = [(await later({ title: 'للكل' }).expect(201)).body.id, (await later({ title: 'لنابلس', governorate: 'نابلس' }).expect(201)).body.id];
  await limitTo(boss, account, ['نابلس']);

  const send = (body) => his.post('/admin/broadcast/drivers', { ...text, ...body });
  assert.equal((await send({})).status, 400);
  assert.equal((await send({ governorate: 'الخليل' })).status, 400);
  assert.match((await send({})).body.message, /من محافظاتك بس: نابلس/);
  assert.equal((await later({})).status, 400);
  // The same form with a picture.
  const token = his.html.match(/<meta name="csrf-token" content="([^"]+)">/)[1];
  const upload = await his.agent.post('/admin/broadcast/drivers').set('x-csrf-token', token).set('Accept', 'application/json').field('title', text.title).field('body', text.body);
  assert.equal(upload.status, 400, upload.text);
  assert.equal(await BroadcastMessage.countDocuments(), 0);
  const ok = await send({ governorate: 'نابلس' });
  assert.ok(ok.status < 300, ok.text);
  assert.deepEqual((await BroadcastMessage.find().lean()).map((message) => message.governorate), ['نابلس']);

  await sendDue({ io: h.world.io, now: () => new Date(Date.now() + 50 * 60 * 60 * 1000 - 24 * 60 * 60 * 1000 + 60 * 1000) });
  const states = Object.fromEntries((await ScheduledBroadcast.find({ _id: { $in: early } }).lean()).map((message) => [message.title, message.state]));
  assert.notEqual(states['للكل'], 'sent');
  assert.equal(await BroadcastMessage.countDocuments({ title: 'للكل' }), 0);
});

test('a report from the team is about his accounts and from them', async () => {
  const { here, there } = await twoWorlds();
  const his = await h.browserOf(await h.staffAccount(every, { governorates: ['نابلس'] }));
  const people = async (q) => (await his.get(`/admin/reports/find/people?q=${q}&type=driver`)).text;
  assert.ok(!(await people(there.publicId.driver)).includes(HEBRON.mark));
  const count = await Report.countDocuments();
  for (const body of [{ aboutId: there.ids.driver }, { aboutId: here.ids.driver, fromId: there.ids.user }]) {
    // eslint-disable-next-line no-await-in-loop
    await his.post('/admin/reports', { type: 'driver', category: 'الابلاغ عن سائق', content: 'نص بلاغ من الفريق', cameBy: 'phone', ...body }).expect(400);
  }
  assert.equal(await Report.countDocuments(), count);
});

test('a new account and a change of place stay in his governorates; the reports say whose they are', async () => {
  const { here } = await twoWorlds();
  const his = await h.browserOf(await h.staffAccount(every, { governorates: ['نابلس'] }));
  const total = await User.countDocuments();
  const wrong = await his.post('/admin/users', { fullName: 'زبون جديد', phone: '0599123456', governorate: 'الخليل', area: 'Hebron', password: 'Olive!Hill2026' }).expect(400);
  assert.match(wrong.body.message, /محافظاتك بس: نابلس/);
  assert.equal(await User.countDocuments(), total);
  await his.put(`/admin/stores/${here.ids.store}/profile`, { governorate: 'الخليل', area: 'Hebron' }).expect(400);
  assert.equal((await Store.findById(here.ids.store).lean()).governorate, 'نابلس');
  const sheet = `/admin/api/commission-report/export.csv?month=${isoDay(new Date()).slice(0, 7)}`;
  const file = (await his.get(sheet).expect(200)).text;
  assert.match(file, /محافظات هذا الملف.*نابلس/);
  const all = await h.browserOf(await h.staffAccount(every));
  assert.doesNotMatch((await all.get(sheet).expect(200)).text, /محافظات هذا الملف/);
});

test('a line sent to support reaches the account and the team, and his answer is only to his', async () => {
  const { here, there } = await twoWorlds();
  const his = await h.browserOf(await h.staffAccount(['chat.view', 'chat.send'], { governorates: ['نابلس'] }));
  const count = await ChatMessage.countDocuments();
  await his.post(`/api/chat/admin/reply/${there.ids.user}`, { text: 'مرحبا' }).expect(404);
  await his.post(`/admin/chat/send/user/${there.ids.user}`, { text: 'مرحبا', message: 'مرحبا' }).expect(404);
  assert.equal(await ChatMessage.countDocuments(), count);
  const answered = await his.post(`/api/chat/admin/reply/${here.ids.user}`, { text: 'مرحبا' });
  assert.ok(answered.status < 300, answered.text);
});
