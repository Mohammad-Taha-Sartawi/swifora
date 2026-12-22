// The dashboard's alerts are heard (2026-12-22). Kinds with no number in the
// menu (the server's disk, a store order without a driver, a sign-in from a
// new device, «تجربة التنبيه»...) were dropped without a sign while the
// dashboard was open in front of the user; and on an iPhone the sound never
// came back after a call or the lock screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8').replace(/\r\n/g, '\n');
const main = read('public/js/main.js');
const worker = read('public/admin-sw.js');
const alerts = require('../src/services/adminAlerts');

const CHROME = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; rv:145.0) Gecko/20100101 Firefox/145.0';

/** What the service worker shows for a push of [data]. */
async function pushed(data, { watching = true, userAgent = CHROME } = {}) {
  const listeners = {};
  const shown = [];
  const self = {
    addEventListener: (name, listener) => { listeners[name] = listener; },
    skipWaiting: () => {},
    navigator: { userAgent },
    clients: {
      claim: () => {},
      matchAll: async () => [{ focused: watching, visibilityState: watching ? 'visible' : 'hidden' }],
    },
    registration: { showNotification: async (title, options) => { shown.push({ title, ...options }); } },
  };
  vm.runInNewContext(worker, { self, Set, URL });
  let work;
  listeners.push({ data: { json: () => data }, waitUntil: (promise) => { work = promise; } });
  await work;
  return shown;
}

const shownByDashboard = [...worker.match(/SHOWN_BY_DASHBOARD = new Set\(\[([\s\S]*?)\]\)/)[1].matchAll(/'([a-z-]+)'/g)]
  .map((match) => match[1]);

test('an alert with nothing on screen always shows, also over the open dashboard', async () => {
  for (const kind of ['server-health', 'store-no-driver', 'new-device', 'login-lockout', 'account-review', 'new-customer', 'test']) {
    const shown = await pushed({ kind, title: 'تنبيه', body: 'نص', page: 'dashboard', tag: `t-${kind}` });
    assert.equal(shown.length, 1, kind);
    assert.equal(shown[0].silent, false);
  }
});

test('an alert the open dashboard shows by its number is not doubled; away from it, it shows', async () => {
  assert.equal((await pushed({ kind: 'support', title: 'رسالة' })).length, 0);
  assert.equal((await pushed({ kind: 'support', title: 'رسالة' }, { watching: false })).length, 1);
  assert.equal((await pushed({ kind: 'support', title: 'رسالة' }, { userAgent: FIREFOX })).length, 1);
});

test('the worker leaves to the dashboard only kinds it has a number for', () => {
  const pages = new Set([...main.match(/const ALERT_SOURCES = \[([\s\S]*?)\n\];/)[1].matchAll(/page: '([a-z-]+)'/g)]
    .map((match) => match[1]));
  assert.ok(shownByDashboard.length > 5);
  for (const kind of shownByDashboard) {
    assert.ok(alerts.KINDS[kind], `${kind} is sent by the server`);
    assert.ok(pages.has(alerts.KINDS[kind].page), `${kind} has a number in the menu`);
  }
});

function fnIn(name) {
  const match = main.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

/** playAlertSound() with a stand-in for the browser's audio. */
function speaker(state) {
  const audio = { state, currentTime: 0, destination: {}, notes: 0, resumes: 0 };
  const param = () => ({ value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  audio.createGain = () => ({ gain: param(), connect: (to) => to });
  audio.createOscillator = () => ({ frequency: param(), connect: (to) => to, start: () => { audio.notes += 1; }, stop() {} });
  audio.resume = () => {
    audio.resumes += 1;
    return new Promise((resolve) => { audio.allow = () => { audio.state = 'running'; resolve(); }; });
  };
  const clock = { now: 1_000_000 };
  const context = {
    audio,
    window: { AudioContext: function AudioContext() { return audio; } },
    adminAlertState: { audio: null, lastSoundAt: 0 },
    Date: { now: () => clock.now },
  };
  vm.createContext(context);
  vm.runInContext([
    main.match(/const ALERT_SOUND_GAP_MS = \d+;/)[0],
    main.match(/const ALERT_SOUND_LATE_MS = \d+;/)[0],
    fnIn('alertAudioContext'), fnIn('playAlertSound'), fnIn('chimeOn'),
  ].join('\n'), context);
  return { audio, clock, play: () => vm.runInContext('playAlertSound()', context) };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the chime plays; two alerts together make one', () => {
  const { audio, clock, play } = speaker('running');
  play();
  play();
  assert.equal(audio.notes, 2, 'one chime of two notes');
  clock.now += 3001;
  play();
  assert.equal(audio.notes, 4);
});

test('a sound the phone took away («interrupted») is asked for again, then heard', async () => {
  const { audio, play } = speaker('interrupted');
  play();
  assert.equal(audio.resumes, 1);
  assert.equal(audio.notes, 0);
  audio.allow();
  await settle();
  assert.equal(audio.notes, 2);
});

test('alerts held back for long are not all played at the first click', async () => {
  const { audio, clock, play } = speaker('suspended');
  play();
  clock.now += 60_000;
  audio.allow();
  await settle();
  assert.equal(audio.notes, 0);
});

test('every touch may bring the sound back, not only the first; «صوت التنبيه» off is obeyed', () => {
  const setUp = main.slice(main.indexOf('const unlockAudio'), main.indexOf('const back = () =>'));
  assert.match(setUp, /ctx\.state !== 'running'/);
  assert.doesNotMatch(setUp, /once: true/);
  assert.match(fnIn('onStaffRequests'), /readAlertSettings\(\)\.sound\) playAlertSound\(\)/);
});

test('staff who may see the stores hear about a store asking to change its details', () => {
  assert.equal(alerts.KIND_PERMISSIONS['store-change'], 'stores.view');
});
