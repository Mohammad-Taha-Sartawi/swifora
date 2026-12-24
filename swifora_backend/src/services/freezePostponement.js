'use strict';

// «أجّل التجميد» (the owner, 2026-12-24): one driver or store that owes the
// platform is not frozen until a chosen day (1 to 30 days from now). One
// frozen for its dues opens again until then. After the day the normal rule
// goes on by itself (the billing sweeps); paying ends it, and the team may
// cancel it. Only that account: the general rule is not touched.
const mongoose = require('mongoose');
const User = require('../models/User');
const Store = require('../models/Store');
const billing = require('./commissionBilling');
const storeBilling = require('./storeBilling');
const { recordActivity } = require('./accountActivity');
const { formatDeadline } = require('./billingMonth');
const { createUserNotification } = require('./mobileNotifications');
const {
  MAX_POSTPONE_DAYS,
  addDays,
  clearPostponement,
  currentDeadline,
  isPostponed,
  postponeDaysOf,
  postponementView,
} = require('./postponement');
const { remainingStops } = require('./remainingStops');
const { isWorthAsking } = require('./wholeShekels');

class PostponementError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SIDES = Object.freeze({
  drivers: {
    path: 'commissionBilling',
    missing: 'السائق غير موجود',
    find: (id) => User.findOne({ _id: id, role: 'provider', deleted: { $ne: true } })
      .select('fullName commissionPlan commissionPaid commissionPaidAt commissionAdjustment insuranceDue commissionBilling isAvailable status licenseExpiresOn papersDue.frozenAt').lean(),
    Model: User,
    stage: billing.billingStage,
    owed: billing.unpaidCommission,
    reopened: billing.unfreezeFields,
    nameOf: (driver) => driver.fullName || '',
    person: (driver) => driver,
    tell: (io, driver, notice) => createUserNotification({ io, userId: driver._id, type: 'commission_due', ...notice })
      .catch((error) => console.error('Postponement notice failed:', error.message)),
  },
  stores: {
    path: 'billing',
    missing: 'المتجر غير موجود',
    find: (id) => Store.findById(id).select('name userId open billing').lean(),
    Model: Store,
    stage: storeBilling.billingStage,
    owed: (store) => storeBilling.balanceOf(store._id),
    reopened: storeBilling.unfreezeFields,
    nameOf: (store) => store.name || '',
    person: (store) => User.findById(store.userId).select('status').lean(),
    tell: (io, store, notice) => storeBilling.notifyStore(io, store, { type: 'store_billing_changed', ...notice }, { pinned: false }),
  },
});

const CHANGED = 'تغيّر حساب هالشخص للتو. حدّث الصفحة وجرّب مرة ثانية.';

/** Reads { mode, days } of a request, or { error }. */
function postponeInput(body = {}) {
  const mode = body.mode === undefined ? 'postpone' : body.mode;
  if (mode === 'cancel') return { mode, days: 0 };
  if (mode !== 'postpone') return { error: 'اختار: تأجيل أو إلغاء التأجيل.' };
  const days = postponeDaysOf(body.days);
  return days ? { mode, days } : { error: `اكتب عدد الأيام من 1 إلى ${MAX_POSTPONE_DAYS}.` };
}

async function load(kind, id) {
  const side = SIDES[kind];
  const account = mongoose.isValidObjectId(id) ? await side.find(id) : null;
  if (!account) throw new PostponementError(404, side.missing);
  return { side, account, state: account[side.path] || {} };
}

/** Writes [set] only while the account's collection is still as it was read. */
async function write({ side, account, state }, set) {
  const field = (name) => `${side.path}.${name}`;
  const unchanged = ['graceEndsAt', 'frozenAt', 'cycleEndsAt', 'clearedEndsAt', 'postponedUntil'];
  const result = await side.Model.updateOne(
    { _id: account._id, ...Object.fromEntries(unchanged.map((name) => [field(name), state[name] || null])) },
    { $set: set },
  );
  if (result.matchedCount === 0) throw new PostponementError(409, CHANGED);
}

/** Why the freeze of this account cannot be put off to [until], or ''. */
async function refusal({ side, account, state }, until, now) {
  if (side.stage(account) === 'off') return 'التحصيل الشهري مش شغّال على هالحساب، فما في تجميد يتأجّل.';
  if (!isWorthAsking(await side.owed(account))) return 'هالحساب ما عليه إشي للمنصة، فما في تجميد يتأجّل.';
  const deadline = currentDeadline(state, now);
  if (deadline === 'later') return 'اللي على هالحساب بينطلب مع الشهر الجاي، فما في تجميد قريب يتأجّل.';
  if (deadline && until <= deadline) {
    return `معه أصلاً وقت لحد ${formatDeadline(deadline)}. اكتب أيام أكثر حتى يتأجّل.`;
  }
  return '';
}

/**
 * Puts the freeze off to [days] from now. A freeze for the dues is lifted; an
 * account not told to pay yet keeps its month, and is told with the new day.
 */
async function postponeFreeze(kind, id, days, { admin = null, io = null, now = new Date() } = {}) {
  const loaded = await load(kind, id);
  const { side, account, state } = loaded;
  const until = addDays(now, days);
  const refused = await refusal(loaded, until, now);
  if (refused) throw new PostponementError(409, refused);
  const wasFrozen = Boolean(state.frozenAt);
  const told = wasFrozen || Boolean(state.graceEndsAt);
  const field = (name) => `${side.path}.${name}`;
  await write(loaded, {
    ...(told ? {
      [field('graceEndsAt')]: until,
      [field('frozenAt')]: null,
      [field('lastReminderAt')]: now,
      ...side.reopened(account),
    } : {}),
    [field('postponedUntil')]: until,
    // Put off again: the day it would have been frozen on stays the first.
    [field('postponedFrom')]: (isPostponed(state, now) ? state.postponedFrom : state.graceEndsAt) || null,
    [field('postponedAt')]: now,
    [field('postponedBy')]: mongoose.isValidObjectId(admin?.id) ? admin.id : null,
    [field('postponedByName')]: admin?.fullName || '',
  });
  if (kind === 'drivers') {
    const line = { at: now, by: 'admin', adminId: admin?.id || null, providerId: account._id };
    await recordActivity([
      { ...line, type: 'billing_postponed', note: `لحد ${formatDeadline(until)}` },
      wasFrozen && { ...line, type: 'billing_unfrozen' },
    ]);
  }
  // Only the freeze for the dues is lifted here: what else stops him stays.
  const person = wasFrozen ? await side.person(account) : null;
  const unfrozen = person?.status === 'active';
  const left = person ? remainingStops(person, now) : [];
  await side.tell(io, account, {
    title: 'تأجّل موعد الدفع',
    body: [
      `${unfrozen ? 'فتحنا حسابك من جديد، و' : ''}تأجّل موعد دفع مستحقات المنصة لحد ${formatDeadline(until)}. ادفع قبلها حتى ما يتجمّد حسابك.`,
      ...left,
    ].join(' '),
  });
  return { name: side.nameOf(account), until, unfrozen };
}

/**
 * Cancels it: the account goes back to the day it had. When that day has
 * passed (or it was frozen) the next sweep freezes it, as if never put off.
 */
async function cancelPostponement(kind, id, { admin = null, io = null, now = new Date() } = {}) {
  const loaded = await load(kind, id);
  const { side, account, state } = loaded;
  if (!isPostponed(state, now)) throw new PostponementError(409, 'ما في تأجيل على هالحساب.');
  const field = (name) => `${side.path}.${name}`;
  const told = Boolean(state.graceEndsAt);
  const before = state.postponedFrom ? new Date(state.postponedFrom) : now;
  const deadline = before > now ? before : now;
  await write(loaded, {
    ...clearPostponement(side.path),
    ...(told ? { [field('graceEndsAt')]: deadline, [field('lastReminderAt')]: now } : {}),
  });
  if (kind === 'drivers') {
    await recordActivity({
      type: 'billing_postpone_cancelled', at: now, by: 'admin', adminId: admin?.id || null, providerId: account._id,
    });
  }
  const freezesNow = told && deadline <= now;
  await side.tell(io, account, {
    title: 'انلغى تأجيل موعد الدفع',
    body: freezesNow
      ? 'انلغى تأجيل دفع مستحقات المنصة. ادفع هلأ حتى ما يتجمّد حسابك.'
      : `انلغى تأجيل دفع مستحقات المنصة${told ? `: ادفع قبل ${formatDeadline(deadline)}` : ''}.`,
  });
  return { name: side.nameOf(account), freezesNow, deadline: told && !freezesNow ? deadline : null };
}

module.exports = {
  MAX_POSTPONE_DAYS,
  PostponementError,
  cancelPostponement,
  postponeFreeze,
  postponeInput,
  postponementView,
};
