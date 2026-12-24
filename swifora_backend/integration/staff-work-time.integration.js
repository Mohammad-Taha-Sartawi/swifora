// A staff member's hours in the dashboard and his last day, through the real
// sign-in, sessions and sweep.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./staffHarness');
const Admin = require('../src/models/Admin');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const Report = require('../src/models/Report');
const StaffRequest = require('../src/models/StaffRequest');
const SupportLock = require('../src/models/SupportLock');
const { isoDay } = require('../src/services/displayTime');
const { hand, staffToChoose } = require('../src/services/reportHolders');
const { runWorkTimeSweep } = require('../src/services/staffWorkTime');

before(() => h.start('swifora_staff_work_time'));
after(h.stop);
beforeEach(h.clean);

const DAY = 24 * 60 * 60 * 1000;
const NONE = { workHours: null, lastWorkDay: '' };
/** Hours on one day only, three days from now: outside them at any time of the test. */
function notNow() {
  const weekday = (new Date(`${isoDay(new Date(Date.now() + 3 * DAY))}T00:00:00Z`).getUTCDay() + 1) % 7;
  return Array.from({ length: 7 }, (_, day) => (day === weekday ? [{ from: '10:00', to: '11:00' }] : []));
}
const save = (boss, account, body) => boss.put(`/admin/staff-access/${account.id}/work-time`, { ...NONE, seen: NONE, ...body });
let made = 0;
/** What [account] has in his hands: a conversation, an open report and a closed one. */
async function holds(account) {
  made += 1;
  await SupportLock.create({ _id: `507f1f77bcf86cd7994390${10 + made}`, adminId: account.id, adminName: account.name });
  const holder = { holderId: account.id, holderName: account.name, holderSince: new Date() };
  const report = (name, status) => Report.create({
    reportId: `RPT-${name}-${made}`, reportType: 'driver', reporter: 'أم أحمد', reportedPublicId: '71000', category: 'تأخير', content: 'تأخر', status, ...holder,
  });
  return Promise.all([report('open', 'in-review'), report('closed', 'resolved')]);
}
/** The names on [reports], and how many conversations are held. */
const held = async (reports) => [
  ...(await Promise.all(reports.map((report) => Report.findById(report._id).lean()))).map((report) => report.holderName || ''),
  await SupportLock.countDocuments(),
];
const locationOf = (answer) => (answer.status === 302 ? answer.headers.location : `${answer.status}`);

test('outside his hours: out at once, refused at the door in words, his conversation free; inside again he works', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['chat.view', 'chat.send']);
  const staff = await h.browserOf(account, { remember: true });
  await staff.get('/admin/chat').expect((res) => assert.notEqual(res.status, 302));
  await SupportLock.create({ _id: '507f1f77bcf86cd799439011', adminId: account.id, adminName: account.name });
  await AdminPushSubscription.create({ adminId: account.id, endpoint: 'https://fcm.googleapis.com/p', keys: { p256dh: 'k', auth: 'a' } });
  h.world.emitted.length = 0;
  h.world.disconnected.length = 0;

  const workHours = notNow();
  await save(boss, account, { workHours }).expect(200);
  assert.ok(h.world.disconnected.includes(`admin:${account.id}`), 'the live connection too');
  assert.deepEqual(h.world.emitted.find(([, event]) => event === 'admin_work_time')[2], { over: 'hours' });
  assert.equal(await SupportLock.countDocuments(), 0);
  assert.ok(h.world.emitted.some(([room, event, data]) => room === 'support' && event === 'support_lock' && data.lock === null));
  assert.equal(await AdminPushSubscription.countDocuments(), 1, 'his phone rings again in his hours');
  const line = await h.logged({ action: 'تغيير دوام موظف باللوحة' });
  assert.deepEqual([line.changes[0].label, line.changes[0].from], ['ساعات الدوام', 'بدون ساعات (بيدخل بأي وقت)']);

  const { res } = await h.signIn(account.email, h.STAFF_PASSWORD);
  assert.equal(res.status, 403);
  assert.match(res.text, /لأنه مش وقت دوامك\. بتقدر تدخل يوم .+ الساعة 10:00 AM/);
  // A wrong password says nothing about his hours.
  assert.equal((await h.signIn(account.email, 'wrong password')).res.status, 401);
  assert.ok(await h.logged({ action: 'محاولة دخول برّا وقت الدوام', actorId: account.id }));

  // His hours changed again: the old session stays over, he signs in anew.
  await save(boss, account, { ...NONE, seen: { workHours, lastWorkDay: '' } }).expect(200);
  assert.equal(locationOf(await staff.get('/admin/chat')), '/admin/login');
  await h.browserOf(account);
});

test('what he has is free the same way outside his hours, after his last day, frozen and deleted', async () => {
  const boss = await h.owner();
  const yesterday = isoDay(new Date(Date.now() - DAY));
  const ways = {
    hours: (account) => save(boss, account, { workHours: notNow() }).expect(200),
    'last day': async (account) => {
      await Admin.updateOne({ _id: account.id }, { $set: { lastWorkDay: yesterday } });
      await runWorkTimeSweep({ io: h.world.io });
    },
    frozen: (account) => boss.post(`/admin/staff/${account.id}/freeze`).expect(200),
    deleted: (account) => boss.del(`/admin/staff/${account.id}`).expect(200),
  };
  for (const [name, stop] of Object.entries(ways)) {
    // eslint-disable-next-line no-await-in-loop
    const account = await h.staffAccount(['chat.view', 'chat.send', 'reports.view']);
    // eslint-disable-next-line no-await-in-loop
    const reports = await holds(account);
    // eslint-disable-next-line no-await-in-loop
    assert.deepEqual(await held(reports), [account.name, account.name, 1], name);
    h.world.emitted.length = 0;
    // eslint-disable-next-line no-await-in-loop
    await stop(account);
    // eslint-disable-next-line no-await-in-loop
    assert.deepEqual(await held(reports), ['', account.name, 0], `${name}: a closed report keeps his name`);
    assert.ok(h.world.emitted.some(([room, event, data]) => room === 'support' && event === 'support_lock' && data.lock === null), `${name}: the open pages hear it`);
    // eslint-disable-next-line no-await-in-loop
    assert.ok(!(await staffToChoose()).some((person) => person.id === account.id), `${name}: not offered`);
    // eslint-disable-next-line no-await-in-loop
    await assert.rejects(hand(reports[0].reportId, account.id, { by: { id: 'x' } }), /بوقت دوامه/, name);
  }
  // In his hours he keeps what he has, also after a look at the hours.
  const works = await h.staffAccount(['chat.view', 'reports.view']);
  await save(boss, works, { workHours: Array(7).fill([{ from: '00:00', to: '23:59' }]) });
  const [open] = await holds(works);
  await runWorkTimeSweep({ io: h.world.io, now: new Date(`${isoDay(new Date())}T10:00:00Z`) });
  assert.deepEqual(await held([open]), [works.name, 1]);
});

test('a request that comes in outside his hours is refused and says why; the owner never is', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['orders.view']);
  const staff = await h.browserOf(account);
  await Admin.updateOne({ _id: account.id }, { $set: { workHours: notNow() } });
  assert.equal(locationOf(await staff.get('/admin/orders')), '/admin/login?reason=hours');
  const page = await staff.agent.get('/admin/login?reason=hours').expect(200);
  assert.match(page.text, /خلص وقت دوامك/);

  // Even with hours in the database by mistake.
  await Admin.updateOne({ isOwner: true }, { $set: { workHours: notNow(), lastWorkDay: '2020-01-01' } });
  await boss.get('/admin/staff').expect(200);
  await h.owner();
  const me = String((await Admin.findOne({ isOwner: true }).lean())._id);
  assert.equal((await save(boss, { id: me }, { workHours: notNow() })).status, 409);
});

test('the last day: the sweep ends him, his waiting requests do not run, and a new day brings him back', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['orders.view']);
  const staff = await h.browserOf(account);
  const today = isoDay(new Date());
  await save(boss, account, { lastWorkDay: today }).expect(200);
  await staff.get('/admin/orders').expect(200);
  const waiting = await StaffRequest.create({
    adminId: account.id, kind: 'action', permission: 'users.edit', summary: 'x', call: { method: 'DELETE', path: '/admin/users/507f1f77bcf86cd799439011', body: '{}' },
  });

  const yesterday = isoDay(new Date(Date.now() - DAY));
  await Admin.updateOne({ _id: account.id }, { $set: { lastWorkDay: yesterday } });
  h.world.emitted.length = 0;
  h.world.disconnected.length = 0;
  await runWorkTimeSweep({ io: h.world.io });
  await runWorkTimeSweep({ io: h.world.io });
  assert.deepEqual(h.world.disconnected, [`admin:${account.id}`], 'once');
  assert.deepEqual(h.world.emitted.filter(([, event]) => event === 'admin_work_time').map(([, , data]) => data), [{ over: 'ended' }]);
  assert.equal(locationOf(await staff.get('/admin/orders')), '/admin/login');
  assert.match((await h.signIn(account.email, h.STAFF_PASSWORD)).res.text, /حسابك باللوحة وقف/);
  await boss.post(`/admin/staff-requests/${waiting._id}/approve`);
  assert.equal((await StaffRequest.findById(waiting._id).lean()).status, 'failed');
  const { accounts } = (await boss.get('/admin/staff')).body;
  assert.equal(accounts.find(({ id }) => id === account.id).outsideWork, 'ended');

  await save(boss, account, { lastWorkDay: '', seen: { workHours: null, lastWorkDay: yesterday } }).expect(200);
  await h.browserOf(account);
});

test('refused: nonsense, a form opened before another change, and staff', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['orders.view']);
  assert.equal((await save(boss, account, { workHours: Array(7).fill([]) })).status, 400);
  assert.equal((await save(boss, account, { lastWorkDay: '2020-01-01' })).status, 400);
  const tomorrow = isoDay(new Date(Date.now() + DAY));
  const answers = await Promise.all([1, 2].map(() => save(boss, account, { lastWorkDay: tomorrow })));
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 409]);
  assert.equal((await save(await h.browserOf(account), account, {})).status, 403);
  assert.equal((await save(boss, { id: 'x' }, {})).status, 404);
});
