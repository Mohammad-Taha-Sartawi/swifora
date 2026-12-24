const Notification = require('../models/Notification');
const { createUserNotification } = require('./mobileNotifications');
const { formatDateTime } = require('./displayTime');

/**
 * Freezing an account from the dashboard ("تجميد") and activating it again.
 *
 * The staff member may give a reason (optional, typed or picked from the
 * suggestions). The account keeps it while frozen: the card shows it and
 * the login refusal tells the user.
 *
 * Both notices are 'account_status' notifications: they wait in the
 * notifications list and reach the phone as a push. Activation settles the
 * freeze notice, so an old one does not show again either.
 *
 * An app that is open when the account is frozen gets 'account_frozen'
 * ({ title, message }) just before the connection is closed, and shows it
 * in its red window (the owner, 2026-12-16), as it does when a frozen
 * account tries to sign in ('state' of the refusal).
 *
 * A freeze may be for some days (services/timedFreeze.js): the same words
 * then say until when.
 */

const FREEZE_REASON_MAX = 300;
const FROZEN_TITLE = 'تم تجميد حسابك';
const ACTIVATED_TITLE = 'تم تفعيل حسابك';
const REACTIVATED = 'تم إعادة تفعيل حسابك.';
const ACTIVATED_MESSAGE = `${REACTIVATED} يمكنك الآن استخدام التطبيق بشكل طبيعي.`;
const SUPPORT_SENTENCE = 'للاستفسار تواصل مع فريق الدعم.';

/** The reason as stored: one line, trimmed; `error` when it is too long. */
function normalizeFreezeReason(value) {
  if (value === undefined || value === null) return { reason: '' };
  if (typeof value !== 'string') return { error: 'سبب التجميد غير صالح.' };
  const reason = value.replace(/\s+/g, ' ').trim();
  if (reason.length > FREEZE_REASON_MAX) {
    return { error: `سبب التجميد طويل: ${FREEZE_REASON_MAX} حرف كحد أقصى.` };
  }
  return { reason };
}

/** What the user reads: in the notice and when a login is refused. [until]: when it ends by itself. */
function frozenMessage(reason, until = null) {
  const text = String(reason || '').trim();
  const frozen = until
    ? `تم تجميد حسابك لحد ${formatDateTime(until)}، وبعدها بيرجع يشتغل لحاله.`
    : 'تم تجميد حسابك.';
  return text
    ? `${frozen} السبب: ${text.replace(/[.。]+$/, '')}. ${SUPPORT_SENTENCE}`
    : `${frozen} ${SUPPORT_SENTENCE}`;
}

/** Why a login is refused: deleted, frozen (with the reason) or else. */
function inactiveAccountMessage(user) {
  if (user?.deleted) return 'تم حذف هذا الحساب. يرجى إنشاء حساب جديد.';
  if (['blocked', 'inactive'].includes(user?.status)) return frozenMessage(user.freezeReason, user.frozenUntil);
  // Signed up from a blocked phone or number (services/accountBans.js).
  if (user?.status === 'pending' && user.reviewHold) {
    return 'حسابك قيد المراجعة من قبل الإدارة. ستتمكن من تسجيل الدخول بعد الموافقة عليه.';
  }
  return 'هذا الحساب غير نشط حالياً.';
}

/** Which refusal it is, for the app's window: deleted, frozen, review or inactive. */
function inactiveAccountState(user) {
  if (user?.deleted) return 'deleted';
  if (['blocked', 'inactive'].includes(user?.status)) return 'frozen';
  if (user?.status === 'pending' && user.reviewHold) return 'review';
  return 'inactive';
}

/**
 * The fields a status change sets. [until]: when the freeze ends by itself
 * (null: it does not); [admin]: who froze, for the account's file.
 */
function freezeFields(status, reason, { until = null, admin = null, now = new Date() } = {}) {
  return status === 'blocked'
    ? {
      freezeReason: reason || '',
      frozenByStaffAt: now,
      frozenUntil: until,
      frozenByName: String(admin?.fullName || admin?.email || '').slice(0, 120),
    }
    : { freezeReason: '', frozenByStaffAt: null, frozenUntil: null, frozenByName: '' };
}

/**
 * The freeze of an account for its file: since when, until when, and by whom; null when it is not frozen.
 * [canChange]: its end can be changed. An 'inactive' account (a stopped «حساب
 * عرض», or one from before) is opened by hand only.
 */
function freezeView(user) {
  if (!['blocked', 'inactive'].includes(user?.status)) return null;
  return {
    at: user.frozenByStaffAt || null,
    until: user.frozenUntil || null,
    by: user.frozenByName || '',
    canChange: user.status === 'blocked',
  };
}

/**
 * Old freeze notices (this kind, and the earlier 'broadcast' ones) stop
 * being pinned, count as read and as seen, so they never pop up later.
 */
async function settleFreezeNotices(userId, now = new Date()) {
  if (!userId) return;
  await Notification.updateMany(
    {
      userId,
      title: FROZEN_TITLE,
      type: { $in: ['account_status', 'broadcast'] },
    },
    [{
      $set: {
        pinned: false,
        read: true,
        acknowledgedAt: { $ifNull: ['$acknowledgedAt', now] },
      },
    }],
    // An update pipeline (Mongoose 9 asks for it by name).
    { updatePipeline: true },
  );
}

/**
 * Tells the user: the notice in the list, a push and the unread count.
 * [activated]: what he reads when his account is open again.
 */
async function notifyAccountStatus({ io, userId, status, reason = '', until = null, activated = ACTIVATED_MESSAGE }) {
  if (status === 'active') {
    await settleFreezeNotices(userId);
    return createUserNotification({
      io,
      userId,
      type: 'account_status',
      title: ACTIVATED_TITLE,
      body: activated,
    });
  }
  // The open app: why, before the dashboard closes the connection.
  if (io && userId) {
    io.to(`user:${userId}`).emit('account_frozen', { title: FROZEN_TITLE, message: frozenMessage(reason, until) });
  }
  return createUserNotification({
    io,
    userId,
    type: 'account_status',
    title: FROZEN_TITLE,
    body: frozenMessage(reason, until),
  });
}

module.exports = {
  ACTIVATED_MESSAGE,
  ACTIVATED_TITLE,
  FREEZE_REASON_MAX,
  FROZEN_TITLE,
  REACTIVATED,
  freezeFields,
  freezeView,
  frozenMessage,
  inactiveAccountMessage,
  inactiveAccountState,
  normalizeFreezeReason,
  notifyAccountStatus,
  settleFreezeNotices,
};
