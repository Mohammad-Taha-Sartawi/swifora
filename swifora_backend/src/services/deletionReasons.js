// Why a customer, a driver or a store asks to delete their account: picked from a
// list in the app (screens/account_deletion_screen.dart has the same keys),
// with a few words of their own. Shown to the dashboard team on the request
// and, once approved, on the deleted account.
const REASON_TEXT_MAX = 300;

const REASONS = Object.freeze({
  customer: Object.freeze({
    not_using: 'لم أعد أستخدم التطبيق',
    cost: 'الأسعار مرتفعة',
    service: 'التوصيل بطيء أو الخدمة غير جيدة',
    other_app: 'أستخدم تطبيقاً آخر',
    privacy: 'مخاوف على خصوصيتي وبياناتي',
    new_account: 'سأنشئ حساباً جديداً',
    other: 'سبب آخر',
  }),
  provider: Object.freeze({
    not_using: 'لم أعد أعمل في التوصيل',
    few_orders: 'الطلبات قليلة',
    cost: 'العمولة أو الاشتراك مرتفع',
    other_app: 'أعمل مع تطبيق آخر',
    bad_experience: 'تجربة سيئة مع الزبائن',
    privacy: 'مخاوف على خصوصيتي وبياناتي',
    new_account: 'سأنشئ حساباً جديداً',
    other: 'سبب آخر',
  }),
  store: Object.freeze({
    closing: 'أغلقت المتجر أو توقفت عن البيع',
    few_orders: 'الطلبات قليلة',
    cost: 'الرسوم أو الاشتراك مرتفع',
    other_app: 'أعمل مع تطبيق آخر',
    hard_to_use: 'التطبيق صعب الاستخدام',
    privacy: 'مخاوف على خصوصيتي وبياناتي',
    new_account: 'سأنشئ حساباً جديداً',
    other: 'سبب آخر',
  }),
});

/**
 * The reason to save from the app's request body. An app from before the
 * reasons existed sends none: the request is still taken, without one.
 * Returns { reason, reasonText } or { error } (Arabic, for the app).
 */
function deletionReasonFrom(role, body) {
  const list = REASONS[role] || {};
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  const rawText = typeof body?.reasonText === 'string' ? body.reasonText : '';
  const reasonText = rawText.replace(/\s+/g, ' ').trim();
  if (!reason && !reasonText) return { reason: '', reasonText: '' };
  if (!Object.hasOwn(list, reason)) return { error: 'اختر سبب حذف الحساب من القائمة.' };
  if (reasonText.length > REASON_TEXT_MAX) return { error: `اكتب السبب في ${REASON_TEXT_MAX} حرف أو أقل.` };
  if (reason === 'other' && !reasonText) return { error: 'اكتب سبب حذف الحساب.' };
  return { reason, reasonText };
}

/** "الطلبات قليلة", "سبب آخر"; '' when none was given. */
function deletionReasonLabel(role, reason) {
  return (REASONS[role] && REASONS[role][reason]) || '';
}

module.exports = {
  REASONS,
  REASON_TEXT_MAX,
  deletionReasonFrom,
  deletionReasonLabel,
};
