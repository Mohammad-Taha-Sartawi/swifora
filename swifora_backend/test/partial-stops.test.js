// One thing stopped for one person: when it holds, what he reads, and what
// each route does about it (services/partialStops.js). And how his file reads
// what became of his notifications (services/accountAccess.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { STOPS, activeStop, partialStopSentences, refuseStopped, stopText, stopsView } = require('../src/services/partialStops');
const { appView, pushStateOf } = require('../src/services/accountAccess');
const { describeActivity } = require('../src/services/activitySentence');
const { formatDateTime } = require('../src/services/displayTime');

const NOW = new Date('2027-03-10T10:00:00Z');
const later = (hours) => new Date(NOW.getTime() + hours * 60 * 60 * 1000);
const stopped = (what, fields = {}) => ({ partialStops: { [what]: { at: later(-5), until: null, reason: 'كلام غير لائق', byName: 'سعاد', ...fields } } });

test('nobody is stopped until the team stops him; a stop for some days ends at its minute', () => {
  for (const user of [undefined, null, {}, { partialStops: {} }, { partialStops: { chat: {} } }]) {
    assert.equal(activeStop(user, 'chat', NOW), null);
  }
  assert.ok(activeStop(stopped('chat'), 'chat', NOW));
  assert.equal(activeStop(stopped('chat'), 'rating', NOW), null, 'one thing, not the other');
  assert.ok(activeStop(stopped('chat', { until: later(1) }), 'chat', NOW));
  assert.equal(activeStop(stopped('chat', { until: NOW }), 'chat', NOW), null);
});

test('the words: what, until when, why, and what he still can', () => {
  const until = later(48);
  const text = stopText('chat', { until, reason: 'كلام غير لائق.' });
  assert.equal(text, `المحادثة بالطلبات موقوفة عنك لحد ${formatDateTime(until)}. السبب: كلام غير لائق. بتقدر تقرأ الرسائل وتتصل بالطرف الثاني. للاستفسار تواصل مع فريق الدعم.`);
  assert.match(stopText('rating', { reason: 'تقييمات مش صحيحة' }), /^التقييم موقوف عنك\. السبب: تقييمات مش صحيحة\./);
  assert.deepEqual(partialStopSentences({}, NOW), []);
  assert.deepEqual(partialStopSentences(stopped('rating'), NOW), ['بس التقييم موقوف لسا عنك.']);
});

test('the refusal: 403 with the Arabic text in both fields old apps read', () => {
  const answer = {};
  const res = { status(code) { answer.code = code; return this; }, json(body) { answer.body = body; return this; } };
  let passed = 0;
  refuseStopped('chat')({ authUser: {} }, res, () => { passed += 1; });
  assert.equal(passed, 1);
  refuseStopped('chat')({ authUser: { partialStops: { chat: { at: new Date(), until: null, reason: 'سبب' } } } }, res, () => { passed += 1; });
  assert.equal(passed, 1);
  assert.equal(answer.code, 403);
  assert.equal(answer.body.code, STOPS.chat.code);
  assert.equal(answer.body.error, answer.body.message);
  assert.match(answer.body.error, /السبب: سبب\./);
});

test('every route that sends a chat message or a rating asks first; reading and the support chat do not', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '../src/routes', file), 'utf8');
  const posts = (file) => [...read(file).matchAll(/router\.post\(\s*'([^']+)',([^\n]*)/g)];
  for (const file of ['orderChat.js', 'storeOrderChat.js']) {
    const sending = posts(file);
    assert.ok(sending.length > 0);
    for (const [, url, rest] of sending) assert.match(rest, /refuseStopped\('chat'\)/, `${file} ${url}`);
    assert.doesNotMatch(read(file).match(/router\.get\([^\n]*/g).join('\n'), /refuseStopped/);
  }
  for (const file of ['orders.js', 'storeOrders.js']) {
    const rating = posts(file).filter(([, url]) => /rating$/.test(url));
    assert.ok(rating.length > 0);
    for (const [, url, rest] of rating) assert.match(rest, /refuseStopped\('rating'\)/, `${file} ${url}`);
  }
  assert.doesNotMatch(read('chat.js'), /refuseStopped/);
});

test('his file: null for never stopped, off when its days are over', () => {
  assert.deepEqual(stopsView({}, { now: NOW, seesMoney: true }), { chat: null, rating: null });
  const view = stopsView(stopped('chat', { until: later(-1) }), { now: NOW, seesMoney: true });
  assert.deepEqual([view.chat.on, view.chat.by, view.rating], [false, 'سعاد', null]);
  assert.equal(stopsView(stopped('rating'), { now: NOW, seesMoney: true }).rating.on, true);
});

test('notifications: none, dropped, registered, reached and failed', () => {
  const at = later(-1);
  assert.deepEqual(pushStateOf([], null), { state: 'none', at: null });
  assert.deepEqual(pushStateOf([], at), { state: 'dropped', at });
  assert.deepEqual(pushStateOf([{}], at), { state: 'registered', at: null }, 'a phone from before results were kept');
  assert.deepEqual(pushStateOf([{ lastSentAt: at }], null), { state: 'ok', at });
  assert.deepEqual(pushStateOf([{ lastSentAt: later(-9), lastFailedAt: at }], null), { state: 'failed', at });
  // One of his phones took it after another one failed.
  assert.equal(pushStateOf([{ lastFailedAt: later(-3) }, { lastSentAt: at }], null).state, 'ok');
});

test('the app: newest, old, or unknown without a phone', () => {
  const builds = { android: 3202, ios: 16 };
  assert.deepEqual(appView({ platform: 'android', appBuild: 3202 }, builds), { state: 'new', platform: 'android', build: 3202, newest: 3202 });
  assert.equal(appView({ platform: 'ios', appBuild: 9 }, builds).state, 'old');
  assert.deepEqual(appView(undefined, builds), { state: 'unknown', platform: '', build: null, newest: null });
});

test('the staff log: who was stopped from what, until when and why, and given back', () => {
  const line = (fields) => ({ success: true, denied: false, view: false, changes: [], details: [], ...fields });
  const target = { kind: 'driver', id: '64b000000000000000000001', label: 'سائق: أحمد علي (62014)' };
  const change = (from, to) => [{ field: 'stop.chat', label: 'المحادثة', from, to }];
  const action = 'منع سائق من المحادثة أو إرجاعها';
  const stoppedLine = describeActivity(line({
    action, target, changes: change('مسموح', 'ممنوع لحد 5/3'), details: [{ key: 'reason', label: 'السبب', value: 'كلام غير لائق' }],
  }));
  assert.equal(stoppedLine.headline, 'منع السائق أحمد علي (62014) من المحادثة');
  assert.match(stoppedLine.note, /ممنوع لحد 5\/3.*كلام غير لائق/);
  const back = describeActivity(line({ action, target, changes: change('ممنوع لحد 5/3', 'مسموح') }));
  assert.match(back.headline, /^إرجاع المحادثة للسائق أحمد علي/);
  assert.match(describeActivity(line({ action: 'تخريج سائق من كل أجهزته', target })).headline, /أحمد علي/);
});
