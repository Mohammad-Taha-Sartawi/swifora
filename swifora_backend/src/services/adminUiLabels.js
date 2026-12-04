// The dashboard's pages and buttons as the staff activity log names them.
// The dashboard (public/js/main.js) tells the server when an account opens
// a page, and when it clicks a page or button it has no permission for;
// only names listed here are logged, with the permission each one needs.
// test/admin-activity-log.test.js keeps these lists in step with main.js
// (PAGE_PERMISSIONS and ACTION_PERMISSIONS there).

// Page id -> [name, permissions (any one opens it; [] = everyone)].
const PAGES = Object.freeze({
  dashboard: ['الرئيسية', []],
  'follow-up': ['تحتاج متابعة', ['registrations.view', 'chat.view', 'reports.view', 'deletionRequests.view', 'feedback.view']],
  orders: ['الطلبات', ['orders.view']],
  commissions: ['العمولات', ['commissions.view']],
  'payment-confirmation': ['تأكيد الدفع', ['paymentCodes.generate']],
  drivers: ['إدارة السائقين', ['drivers.view']],
  'pending-providers': ['طلبات تسجيل السائقين', ['registrations.view']],
  'add-driver': ['إضافة سائق', ['drivers.add']],
  'driver-reports': ['إبلاغات السائقين', ['reports.view']],
  'user-reports': ['إبلاغات المستخدمين', ['reports.view']],
  'broadcast-drivers': ['رسالة للسائقين', ['broadcast.drivers', 'broadcast.view']],
  users: ['إدارة المستخدمين', ['users.view']],
  'broadcast-users': ['رسالة للمستخدمين', ['broadcast.users', 'broadcast.view']],
  'support-chat': ['محادثات الدعم', ['chat.view']],
  feedback: ['الاقتراحات', ['feedback.view']],
  'deletion-requests': ['طلبات حذف الحسابات', ['deletionRequests.view']],
  'deleted-accounts': ['حسابات محذوفة', ['deletedAccounts.view']],
  ads: ['الإعلانات', ['ads.view']],
  'store-requests': ['طلبات تسجيل المتاجر', ['stores.view']],
  stores: ['المتاجر', ['stores.view']],
  'store-sections': ['أقسام المتاجر', ['stores.view']],
  areas: ['المناطق', ['areas.view']],
  settings: ['الإعدادات', []],
  staff: ['حسابات الموظفين', ['owner']],
  'staff-activity': ['سجل الحركات', ['owner']],
});

const byRole = (driver, user) => (role) => (role === 'user' ? user : driver);

// Button (data-admin-action) -> [what it does, the permission it needs;
// a function gets the button's first argument].
const ACTIONS = Object.freeze({
  activateDriver: ['تفعيل سائق', 'drivers.status'],
  freezeDriver: ['تجميد سائق', 'drivers.status'],
  activateUser: ['تفعيل مستخدم', 'users.status'],
  freezeUser: ['تجميد مستخدم', 'users.status'],
  approveProvider: ['قبول طلب تسجيل سائق', 'registrations.approve'],
  rejectProvider: ['رفض طلب تسجيل سائق', 'registrations.reject'],
  changeDriverPassword: ['تغيير كلمة مرور سائق', 'drivers.password'],
  changeUserPassword: ['تغيير كلمة مرور مستخدم', 'users.password'],
  deleteDriver: ['حذف سائق', 'drivers.delete'],
  deleteUser: ['حذف مستخدم', 'users.delete'],
  deleteReport: ['حذف بلاغ', 'reports.delete'],
  deleteAd: ['حذف إعلان', 'ads.delete'],
  editAd: ['تعديل إعلان', 'ads.edit'],
  approveStoreRequest: ['قبول طلب تسجيل متجر', 'stores.approve'],
  rejectStoreRequest: ['رفض طلب تسجيل متجر', 'stores.reject'],
  editStoreSection: ['تعديل قسم متاجر', 'stores.sections'],
  deleteStoreSection: ['حذف قسم متاجر', 'stores.sections'],
  toggleAdCountdown: ['تشغيل أو إيقاف عدّاد إعلان', 'ads.edit'],
  toggleAd: ['تفعيل أو إيقاف إعلان', 'ads.toggle'],
  loadAdStats: ['فتح إحصائيات إعلان', 'ads.view'],
  showAdDaily: ['فتح إحصائيات إعلان اليومية', 'ads.view'],
  markPaid: ['تسجيل دفع مستحقات سائق', 'commissions.pay'],
  openPaymentCodeWindow: ['فتح نافذة تأكيد الدفع لسائق', 'paymentCodes.generate'],
  resetAllCommissions: ['تصفير عمولات كل السائقين', 'commissions.resetAll'],
  resetDriverCommission: ['تصفير عمولة سائق', 'commissions.reset'],
  undoCommissionAction: ['التراجع عن دفع أو تصفير', 'commissions.undo'],
  undoResetAll: ['التراجع عن تصفير كل العمولات', 'commissions.undo'],
  openChat: ['فتح محادثة دعم', 'chat.view'],
  sendChatMessage: ['إرسال رد في محادثة دعم', 'chat.send'],
  openAccountStatement: ['فتح كشف حساب', 'statements.view'],
  openAccountActivity: ['فتح سجل الحركات على حساب', 'owner'],
  openDriverInvoices: ['فتح فواتير سائق', 'invoices.view'],
  openDriverReports: ['فتح إبلاغات سائق', 'reports.view'],
  viewReportDetail: ['فتح تفاصيل بلاغ', 'reports.view'],
  openInlineDriverEdit: ['تعديل بيانات سائق', 'drivers.edit'],
  openEditUser: ['تعديل بيانات مستخدم', 'users.edit'],
  openOrderDetails: ['فتح تفاصيل طلب', 'orders.view'],
  viewDriverOrdersViaDB: ['فتح طلبات سائق', 'orders.view'],
  viewUserOrdersViaDB: ['فتح طلبات مستخدم', 'orders.view'],
  openReplyModal: ['الرد على بلاغ', 'reports.reply'],
  sendReply: ['إرسال رد على بلاغ', 'reports.reply'],
  resolveReport: ['تغيير حالة بلاغ', 'reports.status'],
  approveDeletionRequest: ['الموافقة على حذف حساب', 'deletionRequests.approve'],
  openDeletedAccount: ['فتح تفاصيل حساب محذوف', 'deletedAccounts.view'],
  loadMoreDeletedAccounts: ['عرض المزيد من الحسابات المحذوفة', 'deletedAccounts.view'],
  loadMoreDeletedAccountOrders: ['عرض المزيد من طلبات حساب محذوف', 'deletedAccounts.view'],
  restoreDeletedAccount: ['استرجاع حساب محذوف', 'deletedAccounts.manage'],
  purgeDeletedAccount: ['حذف حساب نهائياً', 'deletedAccounts.manage'],
  openFeedbackDetail: ['فتح اقتراح', 'feedback.view'],
  toggleFeedbackImplemented: ['تعليم اقتراح كمنفّذ', 'feedback.manage'],
  markAllFeedbackRead: ['تعليم كل الاقتراحات كمقروءة', 'feedback.manage'],
  adminCancelOrder: ['إلغاء طلب', 'orders.cancel'],
  adminCompleteOrder: ['إكمال طلب', 'orders.complete'],
  adminEndSuspension: ['إنهاء إيقاف طلب', 'orders.endSuspension'],
  adminRejectOffer: ['رفض عرض سعر', 'orders.rejectOffer'],
  adminResendOrder: ['إعادة إرسال طلب للسائقين', 'orders.resend'],
  toggleDriverAvailability: ['تغيير توفّر سائق', 'drivers.availability'],
  viewDocuments: ['فتح وثائق سائق', 'drivers.documents'],
  viewPendingProviderDocuments: ['فتح وثائق طلب تسجيل', 'drivers.documents'],
  uploadDriverDocument: ['رفع وثيقة لسائق', 'drivers.documentsManage'],
  deleteDriverDocument: ['حذف وثيقة سائق', 'drivers.documentsManage'],
  selectDriverFromList: ['فتح سائق من القائمة', 'drivers.view'],
  selectUserFromList: ['فتح مستخدم من القائمة', 'users.view'],
  selectGovernorate: ['فتح محافظة في المناطق', 'areas.view'],
  clearProfileReports: ['مسح الإبلاغات من ملف حساب', byRole('drivers.clearReports', 'users.clearReports')],
  toggleAccountVerified: ['تغيير شارة الحساب الموثّق', byRole('drivers.verify', 'users.verify')],
  sendBroadcast: ['إرسال رسالة جماعية', (target) => (target === 'users' ? 'broadcast.users' : 'broadcast.drivers')],
  openListModal: ['فتح قائمة', (kind) => ({
    drivers: 'drivers.view',
    users: 'users.view',
    commissionReport: 'dashboard.money',
    payouts: 'commissions.view',
  })[kind] || 'owner'],
  goToListPage: ['الانتقال لصفحة أخرى من قائمة', (list) => ({
    orders: 'orders.view',
    drivers: 'drivers.view',
    users: 'users.view',
    driversModal: 'drivers.view',
    invoices: 'invoices.view',
    feedback: 'feedback.view',
    'deletion-requests': 'deletionRequests.view',
    'broadcast-drivers': 'broadcast.view',
    'broadcast-users': 'broadcast.view',
    chat: 'chat.view',
  })[list] || 'owner'],
  openFollowUpList: ['فتح قائمة من تحتاج متابعة', (key) => ({
    registrations: 'registrations.view',
    support: 'chat.view',
    'driver-reports': 'reports.view',
    'user-reports': 'reports.view',
    'deletion-requests': 'deletionRequests.view',
    'staff-activity': 'owner',
    feedback: 'feedback.view',
  })[key] || 'owner'],
  openFollowUpChat: ['فتح محادثة من تحتاج متابعة', 'chat.view'],
});

/** The permission button [action] needs with argument [arg], or null. */
function actionPermission(action, arg) {
  const entry = ACTIONS[action];
  if (!entry) return null;
  const [, permission] = entry;
  return typeof permission === 'function' ? permission(arg) : permission;
}

module.exports = {
  ACTIONS,
  PAGES,
  actionPermission,
};
