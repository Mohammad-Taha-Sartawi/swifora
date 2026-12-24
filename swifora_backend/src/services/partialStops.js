// One thing stopped for one person, without freezing him (the owner,
// 2026-12-24): «المحادثة» of his orders, or giving ratings. The rest of the
// app stays as it is, reading old messages too, and the support chat is never
// one of them. Kept on the account (User.partialStops), and read with it on
// every request (middleware/auth.js): a stop for some days is over at its
// minute with nothing to run. Changing one: services/accountStops.js.
const { formatDateTime } = require('./displayTime');
const { reasonForStaff } = require('./moneyVisibility');

const STOPS = Object.freeze({
  chat: {
    name: 'المحادثة',
    code: 'CHAT_STOPPED',
    // What the app shows in the conversation, and what the notice says.
    refused: 'المحادثة بالطلبات موقوفة عنك',
    stillAllowed: 'بتقدر تقرأ الرسائل وتتصل بالطرف الثاني.',
    // Its notices, and their titles from before noticeKey (accountStops.js).
    notices: { stopped: 'chat_stopped', back: 'chat_back', backFrozen: 'chat_back_frozen' },
    oldTitles: ['وقفت عنك المحادثة', 'رجعت لك المحادثة'],
    // The answers to the staff member.
    nowStopped: 'المحادثة صارت ممنوعة',
    nowBack: 'المحادثة رجعت مسموحة',
  },
  rating: {
    name: 'التقييم',
    code: 'RATING_STOPPED',
    refused: 'التقييم موقوف عنك',
    stillAllowed: 'طلباتك ماشية عادي بدون تقييم.',
    notices: { stopped: 'rating_stopped', back: 'rating_back', backFrozen: 'rating_back_frozen' },
    oldTitles: ['وقف عنك التقييم', 'رجع لك التقييم'],
    nowStopped: 'التقييم صار ممنوع',
    nowBack: 'التقييم رجع مسموح',
  },
});
const STOP_KEYS = Object.freeze(Object.keys(STOPS));
const SUPPORT = 'للاستفسار تواصل مع فريق الدعم.';

const isOver = (stop, now) => Boolean(stop.until) && new Date(stop.until) <= now;

/** The stop of [what] on [user] that still holds, or null. */
function activeStop(user, what, now = new Date()) {
  const stop = user?.partialStops?.[what];
  return stop?.at && !isOver(stop, now) ? stop : null;
}

/** «المحادثة بالطلبات موقوفة عنك لحد …. السبب: …», as the person reads it. */
function stopText(what, stop) {
  const { لحد_متى: until, السبب_بجملة: reason } = stopParts(stop);
  const words = STOPS[what];
  return [`${words.refused}${until ? ` ${until}` : ''}.`, reason, words.stillAllowed, SUPPORT].filter(Boolean).join(' ');
}

/** What the notice of a stop names. */
function stopParts({ until = null, reason = '' }) {
  return {
    لحد_متى: until ? `لحد ${formatDateTime(until)}` : '',
    السبب_بجملة: reason ? `السبب: ${reason.replace(/[.。]+$/, '')}.` : '',
  };
}

/** What is still stopped, in a short sentence each: for «رجع حسابك» notices. */
function partialStopSentences(user, now = new Date()) {
  return STOP_KEYS.filter((what) => activeStop(user, what, now)).map((what) => {
    const { until } = user.partialStops[what];
    return `بس ${STOPS[what].refused.replace(' عنك', ' لسا عنك')}${until ? ` لحد ${formatDateTime(until)}` : ''}.`;
  });
}

/**
 * Express middleware after `auth`: refuses [what] to somebody it is stopped
 * for. Both `error` and `message`: the ratings read the first, the chat the second.
 */
function refuseStopped(what) {
  return (req, res, next) => {
    const stop = activeStop(req.authUser, what);
    if (!stop) return next();
    const text = stopText(what, stop);
    return res.status(403).json({ code: STOPS[what].code, error: text, message: text });
  };
}

/** For the account's file: { at, until, reason, by, on } of each, or null when never stopped. */
function stopsView(user, { now, seesMoney }) {
  return Object.fromEntries(STOP_KEYS.map((what) => {
    const stop = user?.partialStops?.[what];
    return [what, stop?.at ? {
      at: stop.at,
      until: stop.until || null,
      reason: reasonForStaff(stop.reason || '', seesMoney),
      by: stop.byName || '',
      on: !isOver(stop, now),
    } : null];
  }));
}

module.exports = {
  STOPS,
  STOP_KEYS,
  activeStop,
  partialStopSentences,
  refuseStopped,
  stopParts,
  stopText,
  stopsView,
};
