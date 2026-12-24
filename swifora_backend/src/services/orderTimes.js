'use strict';

// How long an order waits at each step (the owner, 2026-12-24), in minutes:
//   offerMinutes       a driver's price stays open for the customer
//   resendMinutes      an order with no driver waits for «إعادة الإرسال»
//                      before it closes
//   unansweredMinutes  an order nobody offered on stops waiting for offers
//   confirmMinutes     the customer did not answer «هل وصلك الطلب؟»: the
//                      order completes by itself
// An offer and an order waiting to be resent keep their own end time
// (Offer.expiresAt, Order.offerSuspendedUntil). The two others are judged
// when they run out, so the setting keeps what it was before each change:
// a wait goes by the minutes there were when it began.
const mongoose = require('mongoose');
const { readFresh } = require('./ownerSettings');
const { createLiveSetting } = require('./liveSetting');
const { counted } = require('./arabicCount');
const { wholeNumberSetting } = require('./wholeNumberSetting');

const MINUTE = 60 * 1000;
const setting = wholeNumberSetting('orderTimes', {
  offerMinutes: { label: 'كم بيضل عرض السائق مفتوح', unit: 'minute', min: 1, max: 60, normal: 3 },
  resendMinutes: { label: 'كم بيستنى الطلب «إعادة الإرسال»', unit: 'minute', min: 5, max: 240, normal: 15 },
  unansweredMinutes: { label: 'بعد كم بنوقف نستنى عروض', unit: 'minute', min: 5, max: 240, normal: 30 },
  confirmMinutes: { label: 'بعد كم بيكتمل الطلب لحاله', unit: 'minute', min: 5, max: 240, normal: 15 },
});
// No wait is longer than this, so what was set earlier than it no longer counts.
const LONGEST_MS = 240 * MINUTE;
const HISTORY_KEPT = 50;

/** What is saved: the new minutes, and until when the ones before them held. */
function stored(before, value, now = new Date()) {
  const { unansweredMinutes, confirmMinutes } = before;
  return {
    ...value,
    history: [...(before.history || []), { until: now, unansweredMinutes, confirmMinutes }].slice(-HISTORY_KEPT),
  };
}

const live = createLiveSetting({
  // Without the database a request waits for it many seconds: the last known times instead.
  read: async () => {
    if (mongoose.connection.readyState !== 1) throw new Error('database not connected');
    return (await readFresh(setting.KEY))?.value || setting.DEFAULT;
  },
  fallback: setting.DEFAULT,
});
const orderTimes = live.get;

/** The minutes of [name] there were at [start]. */
function minutesAt(times, name, start) {
  const then = (times.history || []).find((entry) => new Date(start) < new Date(entry.until));
  return (then || times)[name];
}

/**
 * The waits of [name] that are over at [now], as ranges of when they began:
 * [{ from, upTo }], [upTo] a condition of the database ({ $lte } or { $lt }).
 * One range while the owner changed nothing lately.
 */
function endedWaits(times, name, now) {
  const recent = (times.history || []).filter((entry) => new Date(entry.until).getTime() > now.getTime() - LONGEST_MS);
  let from = null;
  return [...recent, { until: null, [name]: times[name] }].flatMap((entry) => {
    const start = from;
    const until = entry.until && new Date(entry.until);
    from = until;
    const cutoff = new Date(now.getTime() - entry[name] * MINUTE);
    if (start && cutoff < start) return [];
    return [{ from: start, upTo: until && until <= cutoff ? { $lt: until } : { $lte: cutoff } }];
  });
}

/** Orders waiting for offers for too long, by when that wait began. */
function unansweredFilter(times, now) {
  const waits = endedWaits(times, 'unansweredMinutes', now).map(({ from, upTo }) => ({
    $and: [
      { $or: [{ sentToDriversAt: upTo }, { sentToDriversAt: null, createdAt: upTo }] },
      { $or: [{ offersWaitFrom: null }, { offersWaitFrom: upTo }] },
      ...(from ? [{
        $or: [
          { sentToDriversAt: { $gte: from } },
          { sentToDriversAt: null, createdAt: { $gte: from } },
          { offersWaitFrom: { $gte: from } },
        ],
      }] : []),
    ],
  }));
  return waits.length === 1 ? waits[0] : { $or: waits };
}

/** Deliveries whose customer was asked to confirm too long ago. */
function unconfirmedSince(times, now) {
  const waits = endedWaits(times, 'confirmMinutes', now)
    .map(({ from, upTo }) => ({ completionRequestedAt: { ...(from ? { $gte: from } : {}), ...upTo } }));
  return waits.length === 1 ? waits[0] : { $or: waits };
}

const minutesText = (minutes) => counted(minutes, 'minute');
/** The time from now that [minutes] end. */
const minutesFrom = (now, minutes) => new Date(now.getTime() + minutes * MINUTE);

module.exports = {
  ...setting,
  minutesAt,
  minutesFrom,
  minutesText,
  orderTimes,
  resetOrderTimesForTesting: live.reset,
  settingSaved: () => orderTimes({ fresh: true }),
  stored,
  unansweredFilter,
  unconfirmedSince,
};
