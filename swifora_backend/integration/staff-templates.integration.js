// «قوالب الصلاحيات» through the real routes: the owner's own templates, what
// they may never hold, and the accounts they never touch.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./staffHarness');
const Admin = require('../src/models/Admin');

before(() => h.start('swifora_staff_templates'));
after(h.stop);
beforeEach(h.clean);

const list = async (boss) => (await boss.get('/admin/staff').expect(200)).body;
const own = (body) => body.templates.filter((template) => !template.ready);

test('four ready ones at first, and the owner saves, renames, changes and deletes his own', async () => {
  const boss = await h.owner();
  const first = await list(boss);
  assert.deepEqual(first.templates.map((t) => [t.name, t.ready]), [['دعم', true], ['محاسب', true], ['متابعة طلبات', true], ['مراجعة تسجيلات', true]]);
  const { permissionsVersion } = first;

  const saved = await boss.post('/admin/staff-templates', { name: ' دعم  المسا ', permissions: ['stores.view', 'chat.view'], permissionsVersion }).expect(200);
  const { id } = saved.body;
  assert.deepEqual(own(saved.body), [{ id, name: 'دعم المسا', permissions: ['stores.view', 'chat.view'], ready: false }]);

  // An account made from it stays as it is when the template changes or goes.
  const account = await boss.post('/admin/staff', {
    fullName: 'موظف', email: 'one@example.test', permissions: own(saved.body)[0].permissions, permissionsVersion,
  }).expect(200);
  await boss.put(`/admin/staff-templates/${id}`, { name: 'دعم الليل' }).expect(200);
  const changed = await boss.put(`/admin/staff-templates/${id}`, { permissions: ['orders.view'], permissionsVersion }).expect(200);
  assert.deepEqual(own(changed.body), [{ id, name: 'دعم الليل', permissions: ['orders.view'], ready: false }]);
  assert.match((await h.logged({ action: 'تغيير قالب صلاحيات' })).message, /«دعم الليل»: فيه 1 صلاحية \(كان 2\)/);
  await boss.del(`/admin/staff-templates/${id}`).expect(200);
  assert.deepEqual(own(await list(boss)), []);
  assert.deepEqual([...(await Admin.findById(account.body.account.id).lean()).permissions], ['stores.view', 'chat.view']);
  assert.equal((await boss.del(`/admin/staff-templates/${id}`)).status, 404);
});

test('refused: the owner\'s own things, nothing ticked, a taken name, a ready one, and staff', async () => {
  const boss = await h.owner();
  const { permissionsVersion } = await list(boss);
  const post = (body) => boss.post('/admin/staff-templates', { name: 'قالب', permissionsVersion, ...body });
  for (const permissions of [['owner'], ['chat.view', 'owner'], ['self'], ['nothing.known'], [], 'chat.view']) {
    assert.equal((await post({ permissions })).status, 400, JSON.stringify(permissions));
  }
  assert.equal((await post({ name: 'د', permissions: ['chat.view'] })).status, 400);
  assert.equal((await post({ name: 'دعم', permissions: ['chat.view'] })).status, 409);
  assert.equal((await boss.put('/admin/staff-templates/support', { name: 'غيره' })).status, 404);
  assert.deepEqual(own(await list(boss)), []);

  const staff = await h.browserOf(await h.staffAccount(['chat.view']));
  for (const answer of [
    await staff.post('/admin/staff-templates', { name: 'قالب', permissions: ['chat.view'] }),
    await staff.del('/admin/staff-templates/support'),
  ]) assert.equal(answer.status, 403);
});

test('two saved at once are both kept, and one name is kept once', async () => {
  const boss = await h.owner();
  const post = (name) => boss.post('/admin/staff-templates', { name, permissions: ['chat.view'], permissionsVersion: 2 });
  const answers = await Promise.all([post('واحد'), post('اثنين'), post('واحد')]);
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 200, 409]);
  assert.deepEqual(own(await list(boss)).map((template) => template.name).sort(), ['اثنين', 'واحد']);
});
