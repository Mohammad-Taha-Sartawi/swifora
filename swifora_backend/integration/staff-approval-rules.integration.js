// «شو بده موافقتك» through the real routes: an action the owner added
// becomes a request his yes runs once, one he took off goes straight, and
// what already waits keeps its rule.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./staffHarness');
const Admin = require('../src/models/Admin');
const StaffRequest = require('../src/models/StaffRequest');
const User = require('../src/models/User');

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
