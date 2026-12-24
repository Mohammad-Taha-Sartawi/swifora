// The owner's times and limits of an order (2026-12-24): until he changes
// them everything is as before, and a wait already running keeps its minutes.
const test = require('node:test');
const assert = require('node:assert/strict');

const { counted } = require('../src/services/arabicCount');
const times = require('../src/services/orderTimes');
const late = require('../src/services/overdueOrders');
const limit = require('../src/services/cannotDeliverLimit');

const MINUTE = 60 * 1000;
const now = new Date('2026-12-24T12:00:00Z');
const ago = (minutes) => new Date(now.getTime() - minutes * MINUTE);

test('the numbers with their words', () => {
  assert.deepEqual([1, 2, 3, 10, 11, 15, 30].map((n) => counted(n, 'minute')),
    ['دقيقة', 'دقيقتين', '3 دقائق', '10 دقائق', '11 دقيقة', '15 دقيقة', '30 دقيقة']);
  assert.equal(limit.limitText(limit.DEFAULT), '3 مرات خلال 7 أيام');
});

test('never set: the numbers of always, and the same question to the database', () => {
  assert.deepEqual({ ...times.DEFAULT }, { offerMinutes: 3, resendMinutes: 15, unansweredMinutes: 30, confirmMinutes: 15 });
  assert.deepEqual({ ...late.DEFAULT }, { acceptedHours: 6, fulfillingHours: 3 });
  assert.deepEqual({ ...limit.DEFAULT }, { times: 3, days: 7 });
  assert.deepEqual(times.unconfirmedSince(times.DEFAULT, now), { completionRequestedAt: { $lte: ago(15) } });
  assert.deepEqual(times.unansweredFilter(times.DEFAULT, now), {
    $and: [
      { $or: [{ sentToDriversAt: { $lte: ago(30) } }, { sentToDriversAt: null, createdAt: { $lte: ago(30) } }] },
      { $or: [{ offersWaitFrom: null }, { offersWaitFrom: { $lte: ago(30) } }] },
    ],
  });
});

test('only whole numbers within the ranges are taken, and the change is told in words', () => {
  const ok = { offerMinutes: '5', resendMinutes: 15, unansweredMinutes: ' 45 ', confirmMinutes: '15' };
  assert.deepEqual(times.parse(ok).value, { offerMinutes: 5, resendMinutes: 15, unansweredMinutes: 45, confirmMinutes: 15 });
  for (const bad of ['0', '61', '2.5', '-3', '', 'abc', null, undefined, NaN, [], {}, '٣']) {
    assert.match(times.parse({ ...ok, offerMinutes: bad }).error, /من 1 إلى 60/, String(bad));
  }
  assert.match(times.parse({}).error, /رقم صحيح/);
  assert.match(late.parse({ acceptedHours: 73, fulfillingHours: 3 }).error, /من 1 إلى 72/);
  assert.match(limit.parse({ times: 0, days: 7 }).error, /من 1 إلى 20/);
  assert.deepEqual(times.changes(times.DEFAULT, times.parse(ok).value), [
    { label: 'كم بيضل عرض السائق مفتوح', from: '3 دقائق', to: '5 دقائق' },
    { label: 'بعد كم بنوقف نستنى عروض', from: '30 دقيقة', to: '45 دقيقة' },
  ]);
});

/** Which of [starts] (minutes ago) the filter of confirmations takes. */
function ended(setting, starts) {
  const filter = times.unconfirmedSince(setting, now);
  const ranges = (filter.$or || [filter]).map((part) => part.completionRequestedAt);
  const holds = (at, { $gte, $lt, $lte }) => (!$gte || at >= $gte) && (!$lt || at < $lt) && (!$lte || at <= $lte);
  return starts.filter((minutes) => ranges.some((range) => holds(ago(minutes), range)));
}

test('a wait that began before a change ends by the minutes it began with', () => {
  // 15 until 20 minutes ago, then 40.
  const longer = times.stored(times.DEFAULT, { ...times.DEFAULT, confirmMinutes: 40 }, ago(20));
  assert.deepEqual(ended(longer, [5, 19, 21, 30]), [21, 30]);
  assert.deepEqual(ended(longer, [39, 41]), [39, 41]);
  assert.equal(times.minutesAt(longer, 'confirmMinutes', ago(21)), 15);
  assert.equal(times.minutesAt(longer, 'confirmMinutes', ago(19)), 40);
  // 40 until 10 minutes ago, then 5: the earlier one still waits its 40.
  const shorter = times.stored({ ...times.DEFAULT, confirmMinutes: 40 }, { ...times.DEFAULT, confirmMinutes: 5 }, ago(10));
  assert.deepEqual(ended(shorter, [4, 6, 9, 11, 39, 41]), [6, 9, 41]);
  // Changed twice: each stretch by its own minutes.
  const twice = times.stored(longer, { ...times.DEFAULT, confirmMinutes: 5 }, ago(8));
  assert.deepEqual(ended(twice, [4, 6, 10, 19, 21]), [6, 21]);
  // A change from long ago leaves one plain range.
  const old = times.stored(times.DEFAULT, { ...times.DEFAULT, confirmMinutes: 20 }, ago(600));
  assert.deepEqual(times.unconfirmedSince(old, now), { completionRequestedAt: { $lte: ago(20) } });
});

test('without a database the times are the usual ones, at once', async () => {
  times.resetOrderTimesForTesting();
  assert.equal(await times.orderTimes(), times.DEFAULT);
});
