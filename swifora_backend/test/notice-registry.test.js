'use strict';

// Every notice the server sends by itself is a line of one list
// (services/noticeRegistry.js; the owner, 2026-12-24), so that he can read
// and reword all of them. A notice written anywhere else fails here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { GROUPS, NOTICES, PARTS } = require('../src/services/noticeRegistry');
const { originalWords } = require('../src/services/noticeTexts');
const { partsIn } = require('../src/services/textParts');

const SRC = path.join(__dirname, '..', 'src');
const files = fs.readdirSync(SRC, { recursive: true })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.js') && !file.startsWith('public/') && file !== 'services/noticeRegistry.js')
  .map((file) => ({ file, text: fs.readFileSync(path.join(SRC, file), 'utf8').replace(/\r\n/g, '\n') }));

/** The text between the bracket that opens at [start] and the one that closes it. */
function inside(text, start) {
  let depth = 0;
  for (let at = start; at < text.length; at += 1) {
    if ('([{'.includes(text[at])) depth += 1;
    if (')]}'.includes(text[at])) depth -= 1;
    if (depth === 0) return text.slice(start + 1, at);
  }
  return text.slice(start);
}

function calls(name) {
  const found = [];
  for (const { file, text } of files) {
    for (const match of text.matchAll(new RegExp(`(?<!function )\\b${name}\\(`, 'g'))) {
      found.push({ file, args: inside(text, match.index + match[0].length - 1) });
    }
  }
  return found;
}

const examples = (parts) => Object.fromEntries(parts.map((name) => [name, PARTS[name][1]]));

test('the phones are rung, and the lines of the app written, in these files only', () => {
  const users = (pattern) => files.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();
  // Words a person of the team writes, a notice of the list (rung again in the
  // words it was sent with: orderRings), and the push itself.
  assert.deepEqual(users(/\bsendPushTo(User|Users|Tokens)\b/), [
    'routes/adminAppUpdate.js',
    'services/broadcastDelivery.js',
    'services/mobileNotifications.js',
    'services/noticePush.js',
    'services/orderRings.js',
    'services/pushNotifications.js',
  ]);
  // Nothing is shown by this one.
  assert.deepEqual(users(/\bsendDataPushToUsers\b/), ['services/crossGovernorate.js', 'services/pushNotifications.js']);
  assert.deepEqual(users(/\bNotification\.(create|insertMany|bulkWrite)\b|new Notification\(/), [
    'services/broadcastDelivery.js', 'services/mobileNotifications.js',
  ]);
});

test('no caller writes words of its own', () => {
  const senders = ['createUserNotification', 'pushNotice', 'pushNoticeToTokens', 'tellStore', 'notifyStore', 'notifyUser', 'notify', 'tell']
    .flatMap(calls);
  assert.ok(senders.length > 100, String(senders.length));
  for (const { file, args } of senders) {
    if (['services/adminAlerts.js', 'services/backupStatus.js', 'services/serverHealth.js'].includes(file)) continue; // the team's own alerts
    assert.doesNotMatch(args, /(^|[^\w.])(title|body)\s*[:,]/, `${file}: ${args.slice(0, 200)}`);
  }
});

test('every notice that is sent is in the list, and every one in the list is sent', () => {
  const written = new Set();
  const known = (key, file) => {
    assert.ok(Object.hasOwn(NOTICES, key), `${file}: '${key}' is not in services/noticeRegistry.js`);
    written.add(key);
  };
  for (const { file, text } of files) {
    // `notice: 'key'`, or a choice between keys; a value it is compared with is no key.
    for (const match of text.matchAll(/\bnotice: ([^\n]+(?:\n\s+[?:][^\n]*)*)/g)) {
      const value = match[1].replace(/[!=]== '[^']*'/g, '').split(/\bparts\b|\bdata: |, now/)[0];
      for (const [, key] of value.matchAll(/'([a-z_]+)'/g)) known(key, file);
    }
  }
  const named = files.map(({ text }) => text).join('\n');
  const missing = Object.keys(NOTICES).filter((key) => !written.has(key) && !named.includes(`'${key}'`));
  assert.deepEqual(missing, []);
});

test('each line of the list is whole: who, when, words, and parts that are known', () => {
  const used = new Set();
  for (const [key, notice] of Object.entries(NOTICES)) {
    assert.ok(GROUPS[notice.who], key);
    for (const field of ['when', 'title', 'body']) assert.ok(notice[field]?.trim(), `${key}: ${field}`);
    assert.ok(notice.title.length <= 100 && notice.body.length <= 600, `${key}: the owner could not save it as it is`);
    const parts = partsIn(notice.title, notice.body);
    parts.forEach((name) => { assert.ok(PARTS[name], `${key}: {${name}}`); used.add(name); });
    for (const name of [...notice.need, ...(notice.long ? [notice.long] : [])]) assert.ok(parts.includes(name), `${key}: ${name}`);
    assert.ok([undefined, 'push', 'app'].includes(notice.only), key);
  }
  assert.deepEqual(Object.keys(PARTS).filter((name) => !used.has(name)), []);
  assert.ok(Object.keys(NOTICES).length > 70);
});

test('orders, codes, money, freezes and the safety of the account cannot be switched off', () => {
  for (const key of [
    'new_order', 'new_order_from_store', 'store_new_order', 'store_new_order_list', 'delivery_started_code', 'order_code_renewed',
    'account_frozen', 'account_open', 'driver_dues', 'driver_dues_frozen', 'store_dues', 'store_dues_frozen', 'driver_paid', 'store_paid',
    'refusal_warning', 'licence_expired', 'licence_week', 'email_changed', 'signup_approved_driver', 'signup_approved_store',
    'signup_refused_driver', 'signup_refused_store', 'offer_accepted', 'insurance_charged', 'deletion_refused', 'availability_expiring',
  ]) assert.equal(NOTICES[key].lock, true, key);
});

test('the usual words are those of 2026-12-24, letter by letter', () => {
  const now = Object.fromEntries(Object.entries(NOTICES).map(([key, notice]) => [
    key, originalWords(key, examples(partsIn(notice.title, notice.body))),
  ]));
  const file = path.join(__dirname, 'notice-registry.snapshot.json');
  assert.deepEqual(now, JSON.parse(fs.readFileSync(file, 'utf8')));
});
