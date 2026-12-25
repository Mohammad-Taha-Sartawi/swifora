// Who gets a staff alert, decided in one place (services/alertRecipients.js),
// and the sounds of the open dashboard (js/alert-wishes.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET ||= 'swifora-alert-recipients-test-jwt-secret-2026-u1';
process.env.SESSION_SECRET ||= 'swifora-alert-recipients-test-session-secret-2026-u2';

const { KINDS, KIND_PERMISSIONS } = require('../src/services/adminAlerts');
const { ALL_PERMISSIONS, adminCan } = require('../src/services/adminPermissions');
const { CRITICAL_KINDS, hears } = require('../src/services/alertRecipients');
const { palestineMoment } = require('../src/services/displayTime');
const { alertSettingsChanges, alertSettingsOf, dashboardAlertsOf, parseAlertSettings } = require('../src/services/staffAlertSettings');

const src = path.join(__dirname, '..', 'src');
const read = (file) => fs.readFileSync(path.join(src, file), 'utf8');
const at = (time, day = '2026-12-24') => palestineMoment(`${day}T${time}`);
const rings = (admin, kind, now = at('12:00')) => hears(admin, kind, KIND_PERMISSIONS[kind], now);
const owner = (extra = {}) => ({ isOwner: true, permissions: [], ...extra });
const staff = (permissions, extra = {}) => ({ isOwner: false, permissions, permissionsVersion: 2, ...extra });
const NIGHT = { from: '22:00', to: '07:00' };

test('nothing chosen: every kind its permissions allow, at any hour, as before', () => {
  const accounts = [owner(), staff([]), staff(['chat.view', 'orders.view']), staff(ALL_PERMISSIONS)];
  for (const admin of accounts) {
    for (const kind of Object.keys(KINDS)) {
      for (const now of [at('03:00'), at('12:00')]) assert.equal(rings(admin, kind, now), adminCan(admin, KIND_PERMISSIONS[kind]), kind);
    }
  }
});

test('a kind turned off, quiet hours over midnight, and hours of work', () => {
  const admin = staff(['chat.view', 'orders.view'], { alertsOff: ['support'], quietHours: NIGHT });
  assert.equal(rings(admin, 'support'), false);
  assert.equal(rings(admin, 'delivery-unconfirmed'), true);
  for (const [time, expected] of [['21:59', true], ['22:00', false], ['03:00', false], ['06:59', false], ['07:00', true]]) {
    assert.equal(rings(admin, 'delivery-unconfirmed', at(time)), expected, time);
  }
  assert.equal(rings(admin, 'test', at('03:00')), true, 'the one he pressed himself');
  const works = staff(['chat.view'], { workHours: Array(7).fill([{ from: '08:00', to: '16:00' }]) });
  assert.deepEqual([rings(works, 'support', at('09:00')), rings(works, 'support', at('17:00'))], [true, false]);
  assert.equal(rings(staff(['chat.view'], { lastWorkDay: '2026-12-23' }), 'support'), false);
  assert.equal(rings(staff(['chat.view'], { quietHours: { ...NIGHT, critical: true } }), 'server-health'), false);
});

test('the server in trouble wakes the owner, unless he said twice that it should not', () => {
  const kinds = CRITICAL_KINDS.filter((kind) => KINDS[kind]);
  assert.ok(kinds.includes('server-health') && kinds.includes('password-reset'));
  for (const kind of kinds) {
    assert.equal(rings(owner({ quietHours: NIGHT }), kind, at('03:00')), true, kind);
    assert.equal(rings(owner({ quietHours: { ...NIGHT, critical: true } }), kind, at('03:00')), false, kind);
  }
  assert.equal(rings(owner({ quietHours: NIGHT }), 'support', at('03:00')), false);
  const risky = (admin, body) => parseAlertSettings(admin, { off: [], quietHours: null, ...body }).risky;
  assert.equal(risky(owner(), { off: ['support'] }), false);
  assert.equal(risky(owner(), { off: ['server-health'] }), true);
  assert.equal(risky(owner({ alertsOff: ['server-health'] }), { off: ['server-health'] }), false, 'said already');
  assert.equal(risky(owner(), { quietHours: { ...NIGHT, critical: true } }), true);
});

test('only the kinds its permissions allow are offered and taken; nonsense is refused', () => {
  const admin = staff(['chat.view']);
  assert.deepEqual(alertSettingsOf(admin).kinds.map((kind) => kind.kind).sort(), ['login-lockout-self', 'new-device-self', 'support']);
  assert.ok(alertSettingsOf(owner()).kinds.every((kind) => kind.title && !/-self$|^test$/.test(kind.kind)));
  for (const body of [
    { off: ['server-health'] }, { off: 'support' }, {}, { off: [], quietHours: { from: '22:00' } }, { off: [], quietHours: { from: '10:00', to: '10:00' } },
    { off: [], quietHours: { from: '25:00', to: '07:00' } }, { off: [{ $ne: 1 }] },
  ]) assert.ok(parseAlertSettings(admin, body).error, JSON.stringify(body));
  // Off for a section he lost: still off when he gets it back.
  assert.deepEqual(parseAlertSettings(staff(['chat.view'], { alertsOff: ['feedback'] }), { off: ['support'] }).value.alertsOff, ['feedback', 'support']);
  assert.deepEqual(alertSettingsChanges({}, { alertsOff: ['support'], quietHours: NIGHT }).map((change) => [change.label, change.from, change.to]), [
    ['تنبيهات انطفت', '—', 'رسالة دعم جديدة'], ['ساعات الهدوء', 'بدون', 'من 22:00 لـ 07:00'],
  ]);
});

test('every alert goes through the one place', () => {
  const files = fs.readdirSync(src, { recursive: true }).filter((file) => file.endsWith('.js') && !file.includes('public'));
  const sending = files.filter((file) => /AdminPushSubscription\.find\(/.test(read(file))).map((file) => file.replace(/\\/g, '/')).sort();
  // The list of devices (adminDevices) and a device's own page (adminPush) read it; adminAlerts sends.
  assert.deepEqual(sending, ['routes/adminPush.js', 'services/adminAlerts.js', 'services/adminDevices.js']);
  assert.match(read('services/adminAlerts.js'), /await recipientsOf\(kind, KIND_PERMISSIONS\[kind\] \|\| 'owner'/);
});

test('the open dashboard follows the same choices, and says nothing new when none were made', () => {
  const page = (wishes, time) => {
    const listeners = {};
    const context = {
      document: { querySelector: () => ({ content: JSON.stringify(wishes) }), addEventListener: (type, run) => { listeners[type] = run; } },
      palestineParts: () => ({ hour: Number(time.slice(0, 2)), minute: Number(time.slice(3)) }),
    };
    vm.runInNewContext(read('public/js/alert-wishes.js'), context);
    return { rings: (name) => vm.runInNewContext(`alertRings(${JSON.stringify(name)})`, context), listeners };
  };
  assert.deepEqual(dashboardAlertsOf(staff(['chat.view'])), { offPages: [], quiet: null, loudPages: [] });
  assert.equal(page({}, '03:00').rings('support-chat'), true);
  // A report handed to him leads to the three pages: it is not what a new one rings for.
  const noReports = staff(['reports.view'], { alertsOff: ['driver-report', 'user-report', 'store-report'] });
  assert.deepEqual(dashboardAlertsOf(noReports).offPages, ['driver-reports', 'user-reports', 'store-reports']);
  assert.deepEqual(dashboardAlertsOf(staff(['reports.view'], { alertsOff: ['report-given'] })).offPages, []);
  const wishes = dashboardAlertsOf(owner({ alertsOff: ['support', 'driver-name-change'], quietHours: NIGHT }));
  assert.deepEqual(wishes.offPages, ['support-chat'], 'a new number still rings on the drivers\' changes');
  const noon = page(wishes, '12:00');
  assert.deepEqual(['support-chat', 'driver-changes'].map(noon.rings), [false, true]);
  const night = page(wishes, '23:30');
  assert.deepEqual(['driver-changes', 'server-health'].map(night.rings), [false, true]);
  night.listeners['admin:alert-wishes']({ detail: { offPages: [], quiet: null, loudPages: [] } });
  assert.equal(night.rings('driver-changes'), true);
  const main = read('public/js/main.js');
  assert.match(main, /const fresh = arrived\.filter\(\(source\) => alertRings\(source\.page\)\);/);
});
