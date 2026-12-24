'use strict';

// How long a store order waits (the owner, 2026-12-24): the minutes the store
// has to answer a new order, the minutes the customer has to agree to a
// price, and the preparation times the store chooses from. The owner sets
// them (services/ownerSettings.js). An order keeps the minutes it started
// with (StoreOrder.storeAnswerMinutes, customerAnswerMinutes): a change is
// for the next orders and the next prices.
const { ownerValue } = require('./ownerSettings');

const KEY = 'storeOrderTimes';
// The figures from before the setting (owner decisions, 2026-12-07 and
// 2026-12-18), and what a stored order without its own minutes means.
const STORE_ANSWER_MINUTES = 10;
const CUSTOMER_ANSWER_MINUTES = 30;
const PREP_MINUTES = Object.freeze([10, 15, 20, 30, 45, 60]);
const DEFAULT = Object.freeze({
  storeMinutes: STORE_ANSWER_MINUTES,
  customerMinutes: CUSTOMER_ANSWER_MINUTES,
  prepChoices: PREP_MINUTES,
});

// What the owner may choose: a slip like 1 or 300 is caught.
const LIMITS = Object.freeze({
  storeMinutes: Object.freeze({ min: 3, max: 120 }),
  customerMinutes: Object.freeze({ min: 5, max: 240 }),
  prep: Object.freeze({ min: 5, max: 180 }),
});
const MAX_PREP_CHOICES = 8;
// Times once offered, kept so that an app still showing them is not refused.
const MAX_PAST_CHOICES = 60;
const MINUTE = 60 * 1000;

const numberOf = (value) => (typeof value === 'string' && value.trim() ? Number(value.trim()) : value);
const wholeIn = (value, { min, max }) => Number.isInteger(value) && value >= min && value <= max;

/** «10 دقائق», «30 دقيقة» (the owner sets none under 3). */
const minutesText = (minutes) => `${minutes} ${minutes <= 10 ? 'دقائق' : 'دقيقة'}`;

/** What the owner typed, checked: { value } or { error }. */
function parse(body = {}) {
  const value = {};
  for (const [field, name] of [['storeMinutes', 'مهلة رد المتجر'], ['customerMinutes', 'مهلة موافقة الزبون']]) {
    const minutes = numberOf(body[field]);
    const { min, max } = LIMITS[field];
    if (!wholeIn(minutes, LIMITS[field])) return { error: `${name}: رقم صحيح بالدقايق من ${min} إلى ${max}.` };
    value[field] = minutes;
  }
  if (!Array.isArray(body.prepChoices)) return { error: 'اكتب أوقات التحضير.' };
  const prepChoices = body.prepChoices.map(numberOf)
    .filter((minutes) => minutes !== '' && minutes !== null && minutes !== undefined);
  if (prepChoices.length < 1 || prepChoices.length > MAX_PREP_CHOICES) {
    return { error: `اكتب من وقت واحد إلى ${MAX_PREP_CHOICES} أوقات تحضير.` };
  }
  if (!prepChoices.every((minutes) => wholeIn(minutes, LIMITS.prep))) {
    return { error: `أوقات التحضير أرقام صحيحة بالدقايق من ${LIMITS.prep.min} إلى ${LIMITS.prep.max}.` };
  }
  if (prepChoices.some((minutes, index) => index > 0 && minutes <= prepChoices[index - 1])) {
    return { error: 'رتّب أوقات التحضير من الأقل للأكثر، وبدون تكرار.' };
  }
  return { value: { ...value, prepChoices } };
}

/** [next] as it is stored over [before]: with the times offered until now. */
function carry(before, next) {
  const past = [...new Set([...(before.pastPrepChoices || []), ...before.prepChoices])]
    .filter((minutes) => !PREP_MINUTES.includes(minutes));
  return { ...next, pastPrepChoices: past.slice(-MAX_PAST_CHOICES) };
}

function changes(from, to) {
  const list = (value) => value.prepChoices.join('، ');
  return [
    { label: 'مهلة رد المتجر', from: minutesText(from.storeMinutes), to: minutesText(to.storeMinutes) },
    { label: 'مهلة موافقة الزبون', from: minutesText(from.customerMinutes), to: minutesText(to.customerMinutes) },
    { label: 'أوقات التحضير بالدقايق', from: list(from), to: list(to) },
  ].filter((change) => change.from !== change.to);
}

/** { storeMinutes, customerMinutes, prepChoices } as they are now. */
async function storeOrderTimes() {
  const { storeMinutes, customerMinutes, prepChoices } = (await ownerValue(KEY)) || DEFAULT;
  return { storeMinutes, customerMinutes, prepChoices };
}

/**
 * The preparation time a store sent: null when none, undefined when it was
 * never one of the choices. Older apps always offer PREP_MINUTES, and one
 * open since before a change offers the choices of then: both are taken.
 */
async function prepMinutesOf(value) {
  if (value === undefined || value === null || value === '') return null;
  const minutes = Number(value);
  const saved = (await ownerValue(KEY)) || DEFAULT;
  return [PREP_MINUTES, saved.prepChoices, saved.pastPrepChoices || []].some((list) => list.includes(minutes))
    ? minutes
    : undefined;
}

/** The minutes the store has on [storeOrder], and its customer on a price. */
const storeMinutesOf = (storeOrder) => storeOrder.storeAnswerMinutes ?? STORE_ANSWER_MINUTES;
const customerMinutesOf = (storeOrder) => storeOrder.customerAnswerMinutes ?? CUSTOMER_ANSWER_MINUTES;

/**
 * When a question asked [at] began to wait (ms): an order put back after it
 * ended by mistake (services/orderUndo.js) is counted from then.
 */
const waitStart = (storeOrder, at) => Math.max(new Date(at).getTime(), new Date(storeOrder.waitsFrom || 0).getTime());

/**
 * The filter of a question asked at [askedField] whose own minutes (or the
 * [usual] ones) are over at [now], counted as waitStart does. The plain
 * comparison is for the index: no question is over before the [shortest]
 * time the owner may set.
 */
function timeOver(askedField, minutesField, { usual, shortest, now }) {
  return {
    [askedField]: { $ne: null, $lte: new Date(now.getTime() - shortest * MINUTE) },
    $expr: {
      $lte: [
        { $add: [{ $max: [`$${askedField}`, '$waitsFrom'] }, { $multiply: [{ $ifNull: [`$${minutesField}`, usual] }, MINUTE] }] },
        now,
      ],
    },
  };
}

const storeTimeOver = (now) => timeOver('createdAt', 'storeAnswerMinutes', {
  usual: STORE_ANSWER_MINUTES, shortest: LIMITS.storeMinutes.min, now,
});
/** [askedField]: pricedAt, or pendingPriceAt for a change of an agreed price. */
const customerTimeOver = (askedField, now) => timeOver(askedField, 'customerAnswerMinutes', {
  usual: CUSTOMER_ANSWER_MINUTES, shortest: LIMITS.customerMinutes.min, now,
});

module.exports = {
  CUSTOMER_ANSWER_MINUTES,
  DEFAULT,
  KEY,
  LIMITS,
  PREP_MINUTES,
  carry,
  changes,
  customerMinutesOf,
  customerTimeOver,
  minutesText,
  parse,
  prepMinutesOf,
  storeMinutesOf,
  storeOrderTimes,
  storeTimeOver,
  waitStart,
};
