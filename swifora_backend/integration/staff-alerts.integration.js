// The kinds of alerts and the quiet hours of each account, from the owner's
// page to what is really sent to the browsers.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./staffHarness');
const Admin = require('../src/models/Admin');
const AdminPushSubscription = require('../src/models/AdminPushSubscription');
const { notifyAdmins, resetForTesting, setSenderForTesting } = require('../src/services/adminAlerts');
const { palestineMoment, isoDay } = require('../src/services/displayTime');

before(() => h.start('swifora_staff_alerts'));
after(h.stop);
let sent = [];
beforeEach(async () => {
  await h.clean();
  resetForTesting();
  sent = [];
  setSenderForTesting(async (subscription, payload) => { sent.push([subscription.endpoint.split('/').pop(), JSON.parse(payload).kind]); });
});

const phone = (adminId, name) => AdminPushSubscription.create({ adminId, endpoint: `https://fcm.googleapis.com/${name}`, keys: { p256dh: 'k', auth: 'a' } });
const NONE = { off: [], quietHours: null };
const save = (boss, id, body, seen = NONE) => boss.put(`/admin/staff-access/${id}/alerts`, { ...NONE, ...body, seen });
async function alertAt(kind, time, options = {}) {
  resetForTesting();
  setSenderForTesting(async (subscription, payload) => { sent.push([subscription.endpoint.split('/').pop(), JSON.parse(payload).kind]); });
  sent = [];
  await notifyAdmins(kind, { now: palestineMoment(`${isoDay(new Date())}T${time}`).getTime(), ...options });
  return sent.map(([who]) => who).sort();
}

test('each account hears what was ticked for it, outside its quiet hours', async () => {
  const boss = await h.owner();
  const me = String((await Admin.findOne({ isOwner: true }).lean())._id);
  const [one, two] = [await h.staffAccount(['chat.view', 'orders.view']), await h.staffAccount(['chat.view'])];
  await Promise.all([phone(me, 'owner'), phone(one.id, 'one'), phone(two.id, 'two')]);
  assert.deepEqual(await alertAt('support', '12:00'), ['one', 'owner', 'two'], 'as today');

  await save(boss, one.id, { off: ['support'] }).expect(200);
  const quiet = { from: '22:00', to: '07:00', critical: false };
  await save(boss, two.id, { quietHours: quiet }).expect(200);
  assert.deepEqual(await alertAt('support', '12:00'), ['owner', 'two']);
  assert.deepEqual(await alertAt('support', '23:00'), ['owner']);
  assert.deepEqual(await alertAt('delivery-unconfirmed', '12:00'), ['one', 'owner']);
  assert.deepEqual(h.world.emitted.filter(([, event]) => event === 'admin_alert_wishes').map(([room, , data]) => [room, data]), [
    [`admin:${one.id}`, { offPages: ['support-chat'], quiet: null, loudPages: [] }],
    [`admin:${two.id}`, { offPages: [], quiet: { from: '22:00', to: '07:00' }, loudPages: [] }],
  ]);
  // The page he opens later knows too.
  const staff = await h.browserOf(one);
  assert.match(staff.html, /<meta name="admin-alerts" content="[^"]*support-chat/);
  // Back to normal.
  await save(boss, one.id, {}, { off: ['support'], quietHours: null }).expect(200);
  assert.deepEqual(await alertAt('support', '12:00'), ['one', 'owner', 'two']);
  assert.match((await h.logged({ action: 'تغيير تنبيهات حساب باللوحة', message: /رجعت/ })).message, /رسالة دعم جديدة/);
});

test('the owner: the server\'s trouble needs a second yes, and rings at night until then', async () => {
  const boss = await h.owner();
  const me = String((await Admin.findOne({ isOwner: true }).lean())._id);
  await phone(me, 'owner');
  const quiet = { from: '22:00', to: '07:00', critical: false };
  await save(boss, me, { quietHours: quiet }).expect(200);
  assert.deepEqual(await alertAt('support', '02:00'), []);
  assert.deepEqual(await alertAt('server-health', '02:00'), ['owner']);
  const seen = { off: [], quietHours: quiet };
  const warned = await save(boss, me, { off: ['server-health'], quietHours: quiet }, seen);
  assert.deepEqual([warned.status, warned.body.code], [409, 'SURE']);
  assert.match(warned.body.message, /السيرفر قرّب يوقف/);
  assert.deepEqual(await alertAt('server-health', '12:00'), ['owner'], 'nothing changed yet');
  await save(boss, me, { off: ['server-health'], quietHours: quiet, sure: true }, seen).expect(200);
  assert.deepEqual(await alertAt('server-health', '12:00'), []);
});

test('refused: a kind that is not his, an old form, a double press, and staff', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['chat.view']);
  assert.equal((await save(boss, account.id, { off: ['server-health'] })).status, 400);
  assert.equal((await save(boss, account.id, { off: ['support'] }, { off: ['support'], quietHours: null })).status, 409);
  const answers = await Promise.all([1, 2].map(() => save(boss, account.id, { off: ['support'] })));
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 409]);
  assert.equal((await save(await h.browserOf(account), account.id, {})).status, 403);
});
