'use strict';

// A group message's button and time, without a database
// (services/broadcastButton.js, broadcastSending.js, broadcastSchedule.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { wantedButton } = require('../src/services/broadcastButton');
const { readText } = require('../src/services/broadcastSending');
const { AHEAD_DAYS, LATE_LIMIT_MS, wantedMoment } = require('../src/services/broadcastSchedule');
const { ROUTE_RULES, broadcastPermission } = require('../src/services/adminPermissions');

test('the time is read on Palestine\'s clock, from now to 90 days ahead', () => {
  const now = new Date('2026-12-24T10:00:00Z'); // 12:00 there
  assert.equal(wantedMoment('2026-12-24T12:01', now).sendAt.toISOString(), '2026-12-24T10:01:00.000Z');
  assert.match(wantedMoment('2026-12-24T12:00', now).error, /مرق/);
  assert.equal(AHEAD_DAYS, 90);
  assert.ok(wantedMoment('2027-03-24T12:00', now).sendAt);
  assert.match(wantedMoment('2027-03-24T12:01', now).error, /90 يوم/);
  // Summer time: 3 hours ahead of UTC.
  assert.equal(wantedMoment('2026-07-01T20:00', new Date('2026-06-30T00:00:00Z')).sendAt.toISOString(), '2026-07-01T17:00:00.000Z');
  for (const wrong of ['', null, 'x', '2026-02-31T10:00', { $gt: '' }, 5]) assert.match(wantedMoment(wrong, now).error, /اختر اليوم/, String(wrong));
  assert.equal(LATE_LIMIT_MS, 3 * 60 * 60 * 1000);
});

test('a button: none by default, and only what the app may open', async () => {
  assert.deepEqual(await wantedButton({}, 'users'), { link: '', buttonLabel: '' });
  assert.deepEqual(await wantedButton({ link: 'app:my_orders', buttonLabel: ' شوف  طلباتك ' }, 'drivers'), { link: 'app:my_orders', buttonLabel: 'شوف طلباتك' });
  assert.deepEqual(await wantedButton({ link: 'https://example.com/a', buttonLabel: 'افتح' }, 'stores'), { link: 'https://example.com/a', buttonLabel: 'افتح' });
  for (const link of ['http://example.com', 'javascript:alert(1)', 'app:admin', 'store:x', 'data:text/html,x', { $ne: '' }]) {
    assert.ok((await wantedButton({ link, buttonLabel: 'افتح' }, 'users')).error, JSON.stringify(link));
  }
  assert.ok((await wantedButton({ link: 'app:create_order', buttonLabel: 'اطلب' }, 'drivers')).error);
  assert.ok((await wantedButton({ link: 'app:support', buttonLabel: 'ا'.repeat(31) }, 'users')).error);
});

test('the text is checked as it always was', () => {
  assert.deepEqual(readText({ title: ' أ ', body: ' ب ' }), { title: 'أ', body: 'ب' });
  assert.equal(readText({ title: 'أ', body: '' }).error, 'الرجاء إدخال عنوان ونص للرسالة');
});

test('a message for later has the permission and the approval of one for now', () => {
  const rule = (method, path) => ROUTE_RULES.find((row) => row.method === method && row.path === path);
  const send = rule('POST', '/admin/broadcast/:target');
  const later = rule('POST', '/admin/broadcast/:target/scheduled');
  assert.ok(send && later);
  for (const target of ['users', 'drivers', 'stores']) {
    const needed = (row) => (typeof row.permission === 'function' ? row.permission({ target }) : row.permission);
    assert.equal(needed(later), broadcastPermission({ target }));
    assert.equal(needed(later), needed(send));
  }
  assert.equal(later.approval, send.approval);
  assert.equal(rule('POST', '/admin/broadcast/:target/scheduled/:id/seen').permission, 'owner');
});
