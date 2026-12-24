// The permissions split on 2026-12-24, through the real routes: an account
// from before can do what it did, with the requests and approvals it had;
// an account saved since holds only what is ticked.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./staffHarness');
const Admin = require('../src/models/Admin');
const DeletedAccount = require('../src/models/DeletedAccount');
const Order = require('../src/models/Order');
const StaffRequest = require('../src/models/StaffRequest');
const { forgetViewGrants } = require('../src/services/permissionRequests');

before(() => h.start('swifora_staff_permission_split'));
after(h.stop);
beforeEach(h.clean);

async function anOrder() {
  const [customer, driver] = [await h.user('customer'), await h.user('provider')];
  return Order.create({ type: 'product',
    customerId: customer._id, providerId: driver._id, description: 'كتاب', location: 'الشارع', phone: '0590000011', area: 'Al-Bireh',
    governorate: 'رام الله والبيرة', serviceType: 'product', status: 'accepted', price: 20,
  });
}

async function archived(name) {
  const user = await h.user('customer', { fullName: name });
  return { user, archive: async () => DeletedAccount.findOne({ userId: user._id }).lean() };
}

test('an account from before keeps both halves; saved again it holds what is ticked', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['deletedAccounts.view', 'deletedAccounts.manage', 'orders.view']);
  const staff = await h.browserOf(account);
  const order = await anOrder();
  const seen = await staff.get(`/admin/orders/${order._id}`).expect(200);
  assert.equal(seen.body.chatHidden, false);
  const [one, two] = [await archived('الأول'), await archived('الثاني')];
  for (const { user } of [one, two]) await boss.del(`/admin/users/${user._id}`).expect(200);
  await staff.post(`/admin/deleted-accounts/${(await one.archive())._id}/restore`).expect(200);
  await staff.del(`/admin/deleted-accounts/${(await two.archive())._id}`).expect(200);

  // The owner's page shows both ticked, and saves one of them.
  const { accounts, permissionsVersion } = (await boss.get('/admin/staff').expect(200)).body;
  const ticks = accounts.find(({ id }) => id === account.id).permissions;
  assert.deepEqual(ticks, ['orders.view', 'orders.chat', 'deletedAccounts.view', 'deletedAccounts.restore', 'deletedAccounts.purge']);
  await boss.put(`/admin/staff/${account.id}`, {
    permissions: ticks.filter((key) => !['orders.chat', 'deletedAccounts.purge'].includes(key)), permissionsVersion,
  }).expect(200);
  const three = await archived('الثالث');
  await boss.del(`/admin/users/${three.user._id}`).expect(200);
  const { _id } = await three.archive();
  const refused = await staff.del(`/admin/deleted-accounts/${_id}`).expect(403);
  assert.equal(refused.body.permission, 'deletedAccounts.purge');
  await staff.post(`/admin/deleted-accounts/${_id}/restore`).expect(200);
  const hidden = await staff.get(`/admin/orders/${order._id}`).expect(200);
  assert.deepEqual([hidden.body.chatHidden, hidden.body.chat], [true, []]);
  // The log names what was taken, not two long lists.
  const line = await h.logged({ action: 'تعديل حساب موظف وصلاحياته' });
  assert.deepEqual(line.changes.map((change) => [change.label, change.from, change.to]), [
    ['صلاحيات انشالت', 'قراءة محادثة الزبون والسائق جوّا الطلب، حذف حساب نهائياً', '—'],
  ]);
});

test('a new account gets only what is ticked; a page opened before the split means what it meant', async () => {
  const boss = await h.owner();
  const { permissionsVersion } = (await boss.get('/admin/staff')).body;
  const add = (email, body) => boss.post('/admin/staff', { fullName: 'موظف جديد', email, ...body }).expect(200);
  const fresh = await add('new@example.test', { permissions: ['stores.view'], permissionsVersion });
  assert.deepEqual(fresh.body.account.permissions, ['stores.view']);
  const oldPage = await add('old@example.test', { permissions: ['stores.view'] });
  assert.deepEqual(oldPage.body.account.permissions, ['stores.view', 'stores.chat']);
  assert.equal(await Admin.countDocuments({ permissionsVersion }), 2);
});

test('a request that waited and an approval already given still work', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['deletedAccounts.view']);
  const staff = await h.browserOf(account);
  const order = await anOrder();
  // As they were kept the day before: the old names, and no version.
  const person = await archived('الرابع');
  await boss.del(`/admin/users/${person.user._id}`).expect(200);
  const { _id } = await person.archive();
  const waiting = await StaffRequest.create({
    adminId: account.id, kind: 'action', permission: 'deletedAccounts.manage', summary: 'استرجاع حساب', call: { method: 'POST', path: `/admin/deleted-accounts/${_id}/restore`, body: '{}' },
  });
  const [shown] = (await boss.get('/admin/staff-requests')).body.requests;
  assert.equal(shown.permissionLabel, 'استرجاع حساب محذوف أو حذفه نهائياً');
  await boss.post(`/admin/staff-requests/${waiting._id}/approve`).expect(200);
  assert.equal((await StaffRequest.findById(waiting._id).lean()).status, 'used');
  assert.equal(await person.archive(), null, 'the account is back');

  const view = (extra) => StaffRequest.create({
    adminId: account.id, kind: 'view', permission: 'orders.view', status: 'approved', approvedUntil: new Date(Date.now() + 3600000), ...extra,
  });
  const given = await view();
  forgetViewGrants();
  assert.equal((await staff.get(`/admin/orders/${order._id}`).expect(200)).body.chatHidden, false);
  // One given since opens the order, not its chat; that is asked for apart.
  await StaffRequest.deleteOne({ _id: given._id });
  await view({ permissionsVersion: 2 });
  forgetViewGrants();
  assert.equal((await staff.get(`/admin/orders/${order._id}`).expect(200)).body.chatHidden, true);
  await staff.post('/admin/staff-requests', { kind: 'view', permission: 'orders.chat', page: 'محادثة الطلب' }).expect(200);
  const asked = await StaffRequest.findOne({ status: 'pending' }).lean();
  assert.deepEqual([asked.permission, asked.permissionsVersion], ['orders.chat', 2]);
  await boss.post(`/admin/staff-requests/${asked._id}/approve`).expect(200);
  assert.equal((await staff.get(`/admin/orders/${order._id}`).expect(200)).body.chatHidden, false);
});
