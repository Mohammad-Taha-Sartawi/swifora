// Dashboard staff permissions. The owner (Admin.isOwner) can do everything
// and is the only one who manages staff accounts and reads their activity
// log. Every other account can do exactly what its permissions list allows.
//
// ROUTE_RULES maps every dashboard request to the permission it needs.
// A request with no rule is refused to everyone but the owner, so a new
// route stays closed until it is added here (test/admin-permissions.test.js
// checks that every route has a rule).

const PERMISSION_GROUPS = Object.freeze([
  {
    key: 'dashboard',
    label: 'الرئيسية',
    permissions: [
      ['dashboard.view', 'عرض أعداد الحسابات والطلبات في الرئيسية'],
      ['dashboard.money', 'رؤية أرباح المنصة والعمولات والمبالغ (من دونها تختفي كل المبالغ من اللوحة)'],
    ],
  },
  {
    key: 'orders',
    label: 'الطلبات',
    permissions: [
      ['orders.view', 'عرض الطلبات وتفاصيلها (ومنها طلبات كل سائق وكل زبون)', 'بيشوف الطلب ومين فيه والسعر والعنوان، بدون ما يقرا شو حكى الزبون والسائق.'],
      ['orders.chat', 'قراءة محادثة الزبون والسائق جوّا الطلب', 'بيقرا الكلام والصور اللي بين الزبون والسائق. كلام خاص، فاعطيها للي بيحل المشاكل بس.'],
      ['orders.cancel', 'إلغاء طلب'],
      ['orders.resend', 'إعادة إرسال طلب'],
      ['orders.complete', 'إكمال طلب لم يؤكده الزبون'],
      ['orders.endSuspension', 'إنهاء إيقاف طلب'],
      ['orders.rejectOffer', 'رفض عرض سعر من سائق'],
      ['orders.driver', 'شيل السائق عن طلب، أو تعيين سائق للطلب بسعر'],
      ['orders.edit', 'تعديل عنوان الطلب ورقم التواصل وملاحظته'],
      ['orders.widen', 'إرسال طلب لكل سائقين المحافظة'],
      ['orders.store_act', 'تنفيذ خطوات الطلب بدل المتجر (قبول، رفض، جاهز)'],
      ['orders.undo', 'ترجيع طلب انلغى أو اكتمل بالغلط (بموافقة المدير كل مرة)'],
      ['orders.chat_remove', 'حذف رسالة أو صورة مسيئة من محادثة الطلب (بتضل نسخة للفريق)'],
      ['orders.codes', 'فك قفل رمز الاستلام أو إرسال رمز جديد لصاحبه (الرمز ما بيظهر للفريق)'],
    ],
  },
  {
    key: 'drivers',
    label: 'السائقون',
    permissions: [
      ['drivers.view', 'عرض قائمة السائقين والبحث فيها'],
      ['drivers.add', 'إضافة سائق'],
      ['drivers.edit', 'تعديل بيانات السائق (الاسم، الهاتف، البريد، المنطقة، الخدمات، الرخصة، ID)'],
      ['drivers.status', 'تجميد وتفعيل السائقين'],
      ['drivers.restrict', 'منع سائق من إشي واحد (المحادثة أو التقييم أو الطلبات برّا محافظته) بدون تجميد، وإرجاعه'],
      ['drivers.signOut', 'تخريج سائق من كل أجهزته'],
      ['drivers.availability', 'تغيير حالة توفر السائق (متاح / غير متاح)'],
      ['drivers.verify', 'منح أو إزالة شارة الحساب الموثّق للسائق، وتعليم شروطها'],
      ['drivers.password', 'تغيير كلمة مرور سائق'],
      ['drivers.documents', 'عرض وثائق السائقين وطلبات التسجيل (الهوية والرخصة والصور)'],
      ['drivers.documentsManage', 'إضافة وحذف وثائق السائقين (صور وملفات PDF)، ومراجعة اللي بعتوه', 'بيقبل أو برفض نوع المركبة والوثائق اللي السائق بعتها من تطبيقه. حتى يشوفها لازم معها «عرض وثائق السائقين».'],
      ['drivers.clearReports', 'مسح الإبلاغات من ملف السائق'],
      ['drivers.delete', 'حذف سائق'],
    ],
  },
  {
    key: 'registrations',
    label: 'طلبات تسجيل السائقين',
    permissions: [
      ['registrations.view', 'عرض طلبات التسجيل الجديدة'],
      ['registrations.approve', 'قبول طلب تسجيل سائق'],
      ['registrations.reject', 'رفض طلب تسجيل سائق، وترجيعه بعد الرفض'],
    ],
  },
  {
    key: 'users',
    label: 'المستخدمون (الزبائن)',
    permissions: [
      ['users.view', 'عرض قائمة المستخدمين والبحث فيها'],
      ['users.add', 'إضافة زبون من اللوحة'],
      ['users.edit', 'تعديل بيانات المستخدم'],
      ['users.status', 'تجميد وتفعيل المستخدمين'],
      ['users.restrict', 'منع زبون من إشي واحد (المحادثة أو التقييم) بدون تجميد، وإرجاعه'],
      ['users.signOut', 'تخريج زبون من كل أجهزته'],
      ['users.verify', 'منح أو إزالة شارة الحساب الموثّق للمستخدم'],
      ['users.password', 'تغيير كلمة مرور مستخدم'],
      ['users.clearReports', 'مسح الإبلاغات من ملف المستخدم'],
      ['users.delete', 'حذف مستخدم'],
    ],
  },
  {
    key: 'deletionRequests',
    label: 'طلبات حذف الحسابات',
    permissions: [
      ['deletionRequests.view', 'عرض طلبات حذف الحسابات'],
      ['deletionRequests.approve', 'الموافقة على طلب حذف حساب', 'الحساب بينحذف فوراً وبيضل بالحسابات المحذوفة 3 شهور.'],
      ['deletionRequests.decline', 'رفض طلب حذف حساب', 'الحساب بيضل زي ما هو، وصاحبه بيوصله الرد.'],
    ],
  },
  {
    key: 'deletedAccounts',
    label: 'الحسابات المحذوفة',
    permissions: [
      ['deletedAccounts.view', 'عرض الحسابات المحذوفة ووثائقها'],
      ['deletedAccounts.restore', 'استرجاع حساب محذوف', 'الحساب بيرجع زي ما كان.'],
      ['deletedAccounts.purge', 'حذف حساب نهائياً', 'بينمسح الاسم والرقم والوثائق للأبد. ما في رجعة.'],
    ],
  },
  {
    key: 'commissions',
    label: 'العمولات والمدفوعات',
    permissions: [
      ['commissions.view', 'عرض صفحة العمولات ومستحقات السائقين'],
      ['commissions.billing', 'تشغيل التحصيل الدوري لسائق وتحديد دورته'],
      ['commissions.settings', 'تغيير نسبة أو مبلغ عمولة المنصة والاشتراك والضريبة', 'بيغيّر كم بتوخد المنصة من كل السائقين والمتاجر.'],
      ['paymentCodes.generate', 'توليد رموز تأكيد الدفع للسائقين'],
      ['customerRefunds.view', 'عرض المبالغ اللي رجّعناها للزبائن'],
      ['customerRefunds.manage', 'تسجيل مبلغ رجع لزبون أو إلغاؤه (بموافقة المدير)'],
    ],
  },
  {
    key: 'statements',
    label: 'كشوف الحساب والفواتير',
    permissions: [
      ['statements.view', 'عرض كشف حساب سائق أو مستخدم وطباعته'],
      ['statements.export', 'تنزيل كشف الحساب Excel'],
      ['invoices.view', 'عرض فواتير السائقين وطباعتها'],
    ],
  },
  {
    key: 'reports',
    label: 'الإبلاغات',
    permissions: [
      ['reports.view', 'عرض الإبلاغات عن السائقين والزبائن والمتاجر'],
      ['reports.reply', 'الرد على بلاغ'],
      ['reports.status', 'تغيير حالة بلاغ'],
      ['reports.delete', 'حذف بلاغ'],
      ['reports.open', 'فتح بلاغ لشكوى وصلت بالتلفون أو واتساب'],
      ['reports.assign', 'تسليم بلاغ لموظف أو أخذه منه'],
    ],
  },
  {
    key: 'communication',
    label: 'الدعم والتواصل',
    permissions: [
      ['chat.view', 'قراءة محادثات الدعم'],
      ['chat.send', 'الرد في محادثات الدعم'],
      ['chat.resolve', 'حل مشكلة في محادثة دعم (تُنقل المحادثة إلى الأرشيف)', 'محادثة وحدة كل مرة.'],
      ['chat.resolveAll', 'حل كل محادثات الدعم المفتوحة مرة وحدة', 'زر «تم الحل للكل»: بيسكّر كل المحادثات المفتوحة بكبسة.'],
      ['broadcast.view', 'عرض أرشيف الرسائل الجماعية'],
      ['broadcast.drivers', 'إرسال رسالة جماعية لكل السائقين', 'بتوصل لكل السائقين مرة وحدة.'],
      ['broadcast.users', 'إرسال رسالة جماعية لكل المستخدمين', 'بتوصل لكل الزبائن مرة وحدة.'],
      ['broadcast.stores', 'إرسال رسالة جماعية لكل المتاجر', 'بتوصل لكل المتاجر مرة وحدة.'],
      ['broadcast.oneDriver', 'إرسال رسالة لسائق واحد من ملفه', 'بتوصل له لحاله.'],
      ['broadcast.oneUser', 'إرسال رسالة لزبون واحد من ملفه', 'بتوصل له لحاله.'],
      ['broadcast.oneStore', 'إرسال رسالة لمتجر واحد من ملفه', 'بتوصل له لحاله.'],
      ['appUpdate.view', 'عرض إشعارات تحديث التطبيق المرسلة'],
      ['appUpdate.send', 'إرسال إشعار تحديث التطبيق للزبائن والسائقين والمتاجر، وإلغاؤه'],
      ['feedback.view', 'قراءة الاقتراحات'],
      ['feedback.manage', 'تعليم الاقتراحات كمقروءة أو منفّذة'],
      ['feedback.reply', 'الرد على اقتراح (بيوصل لصاحبه)'],
    ],
  },
  {
    key: 'ads',
    label: 'الإعلانات',
    permissions: [
      ['ads.view', 'عرض الإعلانات وإحصائياتها'],
      ['ads.create', 'إضافة إعلان'],
      ['ads.edit', 'تعديل إعلان ومؤقّته'],
      ['ads.toggle', 'تشغيل أو إيقاف إعلان'],
      ['ads.delete', 'حذف إعلان'],
    ],
  },
  {
    key: 'stores',
    label: 'المتاجر',
    permissions: [
      ['stores.view', 'عرض المتاجر وطلبات تسجيلها وأقسامها وطلبات الزبائن منها', 'بيشوف المتجر وأصنافه وطلباته، بدون ما يقرا شو حكى الزبون والمتجر.'],
      ['stores.chat', 'قراءة محادثة الزبون والمتجر عن الطلب', 'بيقرا الكلام والصور اللي بين الزبون والمتجر. كلام خاص، فاعطيها للي بيحل المشاكل بس.'],
      ['stores.add', 'إضافة متجر من اللوحة'],
      ['stores.approve', 'قبول طلب تسجيل متجر'],
      ['stores.reject', 'رفض طلب تسجيل متجر، وترجيعه بعد الرفض'],
      ['stores.sections', 'إضافة أقسام المتاجر وتعديلها وترتيبها وحذفها'],
      ['stores.edit', 'تعديل بيانات متجر'],
      ['stores.items', 'إضافة وتعديل وحذف أصناف المتاجر وصورها'],
      ['stores.status', 'تجميد المتاجر وتفعيلها', 'المتجر المجمّد بيوقف عن الشغل لحد ما يتفعّل.'],
      ['stores.close', 'إغلاق متجر مفتوح هلأ', 'زي ما لو صاحبه سكّر: بيرجع يفتح لحاله متى بده.'],
      ['stores.restrict', 'منع متجر من إشي واحد (المحادثة أو التقييم) بدون تجميد، وإرجاعه'],
      ['stores.signOut', 'تخريج متجر من كل أجهزته'],
      ['stores.pin', 'تثبيت متجر أول القائمة عند الزبائن'],
      ['stores.directOrders', 'منع متجر من طلب سائق مباشرة أو السماح له'],
      ['stores.password', 'تغيير كلمة مرور متجر'],
      ['stores.verify', 'منح أو إزالة شارة الحساب الموثّق للمتجر'],
      ['stores.delete', 'حذف متجر'],
      ['stores.catalog', 'مراجعة صور المتاجر (الأصناف والشعار والغلاف) وإخفاء صنف مخالف'],
      ['stores.cancelOrder', 'إلغاء طلب زبون ما زال لدى المتجر'],
      ['stores.pickup', 'تشغيل أو إيقاف «استلام من المحل» لطلبات المتاجر'],
      ['stores.ownDelivery', 'تشغيل أو إيقاف «بوصّلها أنا» (المتجر بيوصّل بنفسه)'],
    ],
  },
  {
    key: 'ratings',
    label: 'التقييمات',
    permissions: [
      ['ratings.hide', 'إخفاء تقييم متجر أو سائق أو زبون وإرجاعه'],
    ],
  },
  {
    key: 'storeBilling',
    label: 'حسابات المتاجر مع المنصة',
    permissions: [
      ['storeBilling.view', 'عرض ما على المتاجر وفواتيرها'],
      ['storeBilling.plan', 'اختيار اشتراك المتجر أو عمولته وتشغيل التحصيل'],
      ['storeBilling.pay', 'تسجيل دفعة من متجر'],
      ['storeBilling.code', 'توليد رمز تأكيد الدفع لمتجر'],
    ],
  },
  {
    key: 'reps',
    label: 'المندوبين',
    permissions: [
      ['reps.view', 'عرض المندوبين ومين جاب كل واحد وفواتيرهم', 'بيشوف مندوبين محافظاته وقديش إلهم، بدون ما يغيّر إشي: الإضافة والنسب والدفعات للمدير بس.'],
    ],
  },
  {
    key: 'areas',
    label: 'المناطق',
    permissions: [
      ['areas.view', 'عرض صفحة المناطق وأسماء المسجلين في كل محافظة والبحث فيها'],
      ['areas.places', 'إضافة قرية أو مدينة وتصليح اسمها'],
    ],
  },
  {
    key: 'settings',
    label: 'إعدادات المنصة',
    permissions: [
      ['settings.view', 'عرض إعدادات المنصة (العمولة والنصوص القانونية)'],
      ['settings.legal', 'تعديل سياسة الخصوصية وشروط الاستخدام'],
      ['settings.maintenance', 'تشغيل أو إيقاف وضع الصيانة (يتوقف التطبيق لكل المستخدمين) وتعديل رسالته', 'بيوقّف التطبيق كله عن كل الناس.'],
      ['settings.pause', 'وقف المتاجر أو الطلبات الجديدة لحالها', 'باقي التطبيق بيضل شغّال.'],
      ['settings.emailConfirmation', 'تحديد موعد إلزام الحسابات القديمة بتأكيد البريد', 'من الموعد، كل حساب قديم ما أكّد بريده بيتصفّح بس.'],
      ['settings.emailLink', 'إرسال رابط تأكيد البريد لحساب واحد', 'من ملف الحساب.'],
      ['settings.company', 'تغيير بيانات الشركة على الفواتير', 'الاسم والعنوان ورقم المشتغل المرخّص، بدون الأسعار.'],
    ],
  },
  {
    key: 'insurance',
    label: 'تأمين الطلبات',
    permissions: [
      ['insurance.view', 'عرض التأمين: محافظ الحسابات وبلاغات عدم الاستلام'],
      ['insurance.decide', 'القرار في بلاغات عدم الاستلام: شطب، أو دين على الزبون، أو تعليق حسابه'],
      ['insurance.credit', 'تعويض زبون من سائق أو متجر، وإرجاع رصيد الزبون'],
      ['insurance.settings', 'تشغيل التأمين أو إيقافه وتغيير مبلغه'],
    ],
  },
].map((group) => Object.freeze({
  key: group.key,
  label: group.label,
  // [key, label, help]: help says in plain words what comes with the tick.
  permissions: Object.freeze(group.permissions.map(([key, label, help = '']) => Object.freeze({ key, label, help }))),
})));

const PERMISSION_LABELS = new Map(
  PERMISSION_GROUPS.flatMap((group) => group.permissions.map((p) => [p.key, p.label])),
);
const ALL_PERMISSIONS = Object.freeze([...PERMISSION_LABELS.keys()]);

/** Known permissions only, each once, in catalog order. */
function normalizePermissions(list) {
  const wanted = new Set((Array.isArray(list) ? list : []).map((key) => String(key)));
  return ALL_PERMISSIONS.filter((key) => wanted.has(key));
}

// `permission`:
//   'self'   - any signed-in account (its own settings, the page itself)
//   'always' - like 'self', and also before a new account changed its
//              temporary password
//   'owner'  - the owner only
//   a key    - that permission (or a function of the path params)
// `approval`: a sensitive action (services/staffRequests.js): the owner
//   does it directly; a staff member who holds `permission` asks the owner
//   first, and may do it once the owner approved that exact action.
// `target`: [kind, param] - the record the request acts on, for the log.
// `log`: also log this GET (documents, statements, exports).
// `quiet`: a change not worth a line in the log (marking a chat read).
const R = (method, path, permission, action, extra = {}) => ({ method, path, permission, action, ...extra });

/** What sending a group message to [target] needs, now or scheduled. */
const broadcastPermission = ({ target }) => ({ drivers: 'broadcast.drivers', stores: 'broadcast.stores' })[target] || 'broadcast.users';

const ROUTE_RULES = Object.freeze([
  // The dashboard page and the account's own settings.
  R('GET', '/admin', 'always', 'فتح لوحة التحكم'),
  R('PUT', '/admin/api/preferences', 'self', 'تغيير طريقة عرض الوقت'),
  // Ready replies in support chats: used by whoever answers, managed by the owner.
  R('GET', '/admin/api/quick-replies', 'chat.send', 'عرض الردود الجاهزة بالدعم', { quiet: true }),
  R('POST', '/admin/api/quick-replies', 'owner', 'إضافة رد جاهز للدعم'),
  R('PUT', '/admin/api/quick-replies/:id', 'owner', 'تعديل رد جاهز للدعم'),
  R('DELETE', '/admin/api/quick-replies/:id', 'owner', 'حذف رد جاهز للدعم'),
  R('GET', '/admin/push/config', 'self', 'إعداد التنبيهات'),
  R('POST', '/admin/push/subscriptions', 'self', 'تفعيل التنبيهات على جهاز', { quiet: true }),
  R('DELETE', '/admin/push/subscriptions', 'self', 'إيقاف التنبيهات على جهاز'),
  R('POST', '/admin/push/test', 'self', 'تجربة التنبيهات'),
  // What the account opened, and what it tried without the permission
  // (routes/adminActivity.js logs these itself).
  R('POST', '/admin/activity/page', 'self', 'فتح صفحة', { quiet: true }),
  R('POST', '/admin/activity/attempt', 'self', 'محاولة بدون صلاحية', { quiet: true }),
  // The areas page: who is registered in each governorate.
  R('GET', '/admin/areas', 'areas.view', 'عرض المناطق'),
  R('GET', '/admin/areas/accounts', 'areas.view', 'عرض المسجلين في محافظة'),
  R('GET', '/admin/areas/search', 'areas.view', 'البحث في المناطق'),
  // «القرى والمدن»: every form with a list of places reads the catalog;
  // stopping the work in a place is the owner's alone.
  R('GET', '/admin/places/catalog', 'self', 'عرض قائمة القرى والمدن'),
  R('GET', '/admin/places', 'areas.view', 'عرض القرى والمدن'),
  R('POST', '/admin/places', 'areas.places', 'إضافة قرية أو مدينة'),
  R('PUT', '/admin/places', 'areas.places', 'تصليح اسم قرية أو مدينة'),
  R('PUT', '/admin/places/stop', 'owner', 'وقف الطلبات في محافظة أو قرية'),
  R('PUT', '/admin/places/open', 'owner', 'فتح الطلبات في محافظة أو قرية'),

  // Home page. The counters on it are filtered by permission in the route.
  R('GET', '/admin/api/stats', 'self', 'عرض الإحصائيات'),
  // "تحتاج متابعة": each kind is counted only for an account allowed to see
  // it (services/adminAttention.js).
  R('GET', '/admin/api/attention', 'self', 'عرض ما يحتاج متابعة'),
  R('GET', '/admin/api/commission-report', 'dashboard.money', 'عرض تقرير العمولة'),
  // The month's report for the accountant: whoever sees the report (the
  // platform's money), logged as the statements' downloads are.
  R('GET', '/admin/api/commission-report/export.csv', 'dashboard.money', 'تنزيل تقرير العمولة الشهري Excel', { log: true }),
  R('GET', '/admin/api/top-driver', 'dashboard.money', 'عرض أفضل سائق'),
  // The amounts in both only with dashboard.money; the second answers only
  // who has dashboard.view, checked in the route as the figures above are
  // (that permission is never asked for: services/permissionRequests.js).
  R('GET', '/admin/api/store-sales', 'stores.view', 'عرض مبيعات المتاجر'),
  R('GET', '/admin/api/platform-report', 'self', 'عرض تقرير المنصة'),

  // Maintenance mode: every account reads it (the banner at the top of the
  // dashboard); switching it and its message need settings.maintenance.
  R('GET', '/admin/maintenance', 'self', 'عرض حالة وضع الصيانة'),
  R('PUT', '/admin/maintenance', 'settings.maintenance', 'تشغيل أو إيقاف وضع الصيانة'),
  R('PUT', '/admin/maintenance/stores', 'settings.pause', 'وقف أو تشغيل المتاجر مؤقتاً'),
  R('PUT', '/admin/maintenance/orders', 'settings.pause', 'وقف أو تشغيل الطلبات الجديدة مؤقتاً'),
  R('PUT', '/admin/maintenance/types/:type', 'owner', 'وقف أو تشغيل نوع طلبات'),
  R('PUT', '/admin/maintenance/features/:feature', 'owner', 'وقف أو تشغيل ميزة بالتطبيق'),
  // The last day of the old driver apps (services/codeDeadlineSettings.js).
  R('GET', '/admin/code-deadline', 'owner', 'عرض موعد رمز الاستلام'),
  R('PUT', '/admin/code-deadline', 'owner', 'تغيير موعد رمز الاستلام'),
  // «المندوبين» (routes/adminReps.js): every change is the owner's.
  R('GET', '/admin/reps', 'reps.view', 'عرض المندوبين'),
  R('POST', '/admin/reps', 'owner', 'إضافة مندوب', { target: ['rep', 'created'] }),
  R('GET', '/admin/reps/:id', 'reps.view', 'عرض مندوب ومين جاب'),
  R('PUT', '/admin/reps/:id', 'owner', 'تعديل مندوب', { target: ['rep', 'id'] }),
  R('POST', '/admin/reps/:id/stop', 'owner', 'توقيف مندوب', { target: ['rep', 'id'] }),
  R('POST', '/admin/reps/:id/start', 'owner', 'تشغيل مندوب', { target: ['rep', 'id'] }),
  R('POST', '/admin/reps/:id/link', 'owner', 'تجديد رابط مندوب', { target: ['rep', 'id'] }),
  R('GET', '/admin/reps/:id/candidates', 'owner', 'البحث عن حساب لمندوب'),
  R('POST', '/admin/reps/:id/accounts', 'owner', 'إضافة حساب لمندوب', { target: ['rep', 'id'] }),
  R('POST', '/admin/reps/:id/accounts/:linkId/remove', 'owner', 'شيل حساب عن مندوب', { target: ['rep', 'id'] }),
  R('POST', '/admin/reps/:id/payments', 'owner', 'تسجيل دفعة لمندوب', { target: ['rep', 'id'] }),
  R('POST', '/admin/reps/:id/payments/:paymentId/undo', 'owner', 'التراجع عن دفعة لمندوب', { target: ['rep', 'id'] }),
  R('GET', '/admin/reps/:id/statement', 'reps.view', 'عرض كشف مندوب'),
  R('GET', '/admin/reps/:id/statement.xlsx', 'reps.view', 'تنزيل كشف مندوب إكسل', { log: true, target: ['rep', 'id'] }),
  R('GET', '/admin/reps/:id/statement/print', 'reps.view', 'طباعة كشف مندوب', { log: true, target: ['rep', 'id'] }),
  R('GET', '/admin/reps/:id/invoices', 'reps.view', 'عرض فواتير مندوب'),
  R('POST', '/admin/reps/:id/invoices', 'owner', 'إصدار فاتورة لمندوب', { target: ['rep', 'id'] }),
  R('GET', '/admin/reps/:id/invoices/:invoiceId', 'reps.view', 'فتح فاتورة مندوب'),
  R('GET', '/admin/reps/:id/invoices/:invoiceId/export.xlsx', 'reps.view', 'تنزيل فاتورة مندوب إكسل', { log: true, target: ['rep', 'id'] }),
  R('GET', '/admin/reps/:id/invoices/:invoiceId/print', 'reps.view', 'طباعة فاتورة مندوب', { log: true, target: ['rep', 'id'] }),
  // «حساب المصاري» (routes/adminMoneyAccount.js).
  R('GET', '/admin/money-account', 'owner', 'عرض حساب المصاري'),
  R('POST', '/admin/money-account/entries', 'owner', 'تسجيل مصروف أو سحب أو زيادة'),
  R('PUT', '/admin/money-account/entries/:id', 'owner', 'تعديل مصروف أو سحب أو زيادة'),
  R('POST', '/admin/money-account/entries/:id/cancel', 'owner', 'إلغاء مصروف أو سحب أو زيادة'),
  R('POST', '/admin/money-account/entries/:id/restore', 'owner', 'إرجاع مصروف أو سحب أو زيادة'),
  R('PUT', '/admin/money-account/share', 'owner', 'تغيير حصص الشركاء'),
  R('PUT', '/admin/money-account/rules/:id', 'owner', 'تعديل مصروف كل شهر'),
  R('POST', '/admin/money-account/rules/:id/stop', 'owner', 'وقف مصروف كل شهر'),
  R('POST', '/admin/money-account/months/:month/close', 'owner', 'تسكير شهر بحساب المصاري'),
  R('POST', '/admin/money-account/months/:month/open', 'owner', 'فتح شهر مسكّر بحساب المصاري'),
  R('GET', '/admin/money-account/export.xlsx', 'owner', 'تنزيل حساب المصاري إكسل', { log: true }),
  R('GET', '/admin/money-account/print', 'owner', 'طباعة حساب المصاري', { log: true }),
  // The owner's money settings (routes/adminMoneySettings.js).
  R('GET', '/admin/money-settings/payment-contact', 'owner', 'عرض رقم وطريقة الدفع'),
  R('PUT', '/admin/money-settings/payment-contact', 'owner', 'تغيير رقم وطريقة الدفع'),
  R('GET', '/admin/money-settings/offer-pricing', 'owner', 'عرض أقل سعر توصيل'),
  R('PUT', '/admin/money-settings/offer-pricing', 'owner', 'تغيير أقل سعر توصيل وأزرار الأسعار'),
  R('GET', '/admin/money-settings/free-days', 'owner', 'عرض الأيام المجانية للجداد'),
  R('PUT', '/admin/money-settings/free-days', 'owner', 'تغيير الأيام المجانية للجداد'),
  R('GET', '/admin/money-settings/payment-code-hours', 'owner', 'عرض مدة رمز الدفع'),
  R('PUT', '/admin/money-settings/payment-code-hours', 'owner', 'تغيير مدة رمز الدفع'),
  R('GET', '/admin/money-settings/refusal-limit', 'owner', 'عرض عدد مرات الرفض قبل التجميد'),
  R('PUT', '/admin/money-settings/refusal-limit', 'owner', 'تغيير عدد مرات الرفض قبل التجميد'),
  R('GET', '/admin/money-settings/store-times', 'owner', 'عرض مهل طلبات المتاجر'),
  R('PUT', '/admin/money-settings/store-times', 'owner', 'تغيير مهل طلبات المتاجر'),
  R('GET', '/admin/money-settings/support-hours', 'owner', 'عرض دوام الدعم'),
  R('PUT', '/admin/money-settings/support-hours', 'owner', 'تغيير دوام الدعم'),
  R('GET', '/admin/money-settings/support-names', 'owner', 'عرض أسماء الدعم'),
  R('PUT', '/admin/money-settings/support-names', 'owner', 'تغيير أسماء الدعم وجملة النهاية'),
  R('GET', '/admin/money-settings/contact-links', 'owner', 'عرض روابط «تواصل معنا»'),
  R('PUT', '/admin/money-settings/contact-links', 'owner', 'تغيير روابط «تواصل معنا»'),
  R('GET', '/admin/money-settings/order-times', 'owner', 'عرض مهل الطلب'),
  R('PUT', '/admin/money-settings/order-times', 'owner', 'تغيير مهل الطلب'),
  R('GET', '/admin/money-settings/late-orders', 'owner', 'عرض متى الطلب بيعتبر طوّل'),
  R('PUT', '/admin/money-settings/late-orders', 'owner', 'تغيير متى الطلب بيعتبر طوّل'),
  R('GET', '/admin/money-settings/cannot-deliver-limit', 'owner', 'عرض حد «لا أستطيع التوصيل»'),
  R('PUT', '/admin/money-settings/cannot-deliver-limit', 'owner', 'تغيير حد «لا أستطيع التوصيل»'),
  // The owner's texts (routes/adminTexts.js).
  R('GET', '/admin/texts/notices', 'owner', 'عرض نصوص الإشعارات التلقائية'),
  R('PUT', '/admin/texts/notices/:key', 'owner', 'تغيير نص إشعار تلقائي أو رنّته'),
  R('GET', '/admin/texts/emails', 'owner', 'عرض نصوص الإيميلات'),
  R('PUT', '/admin/texts/emails/:key', 'owner', 'تغيير نص إيميل'),
  R('POST', '/admin/texts/emails/:key/try', 'owner', 'تجربة إيميل على بريده'),
  // The ready reasons and messages (routes/adminReadyTexts.js).
  R('GET', '/admin/ready-texts', 'self', 'الأسباب والرسائل الجاهزة', { quiet: true }),
  R('GET', '/admin/ready-texts/manage', 'owner', 'عرض قوائم الأسباب والرسائل الجاهزة'),
  R('PUT', '/admin/ready-texts/:list', 'owner', 'تغيير قائمة أسباب أو رسائل جاهزة'),
  R('GET', '/admin/money-settings/ad-display', 'owner', 'عرض سرعة وعدد الإعلانات'),
  R('PUT', '/admin/money-settings/ad-display', 'owner', 'تغيير سرعة وعدد الإعلانات'),
  R('GET', '/admin/server-health', 'owner', 'عرض مساحة السيرفر وموارده', { quiet: true }),
  R('GET', '/admin/server-health/alerts', 'owner', 'تنبيهات السيرفر', { quiet: true }),
  R('GET', '/admin/server-health/backup', 'owner', 'حالة النسخ الاحتياطي', { quiet: true }),
  R('GET', '/admin/problems', 'owner', 'عرض الأعطال', { quiet: true }),
  R('POST', '/admin/problems/server/:id/solved', 'owner', 'تعليم عطل إنه انحلّ'),
  R('POST', '/admin/problems/mails/:id/resend', 'owner', 'إعادة إرسال بريد ما وصل'),
  R('GET', '/admin/legal-versions', 'owner', 'عرض نسخ الشروط والخصوصية', { quiet: true }),
  R('GET', '/admin/legal-versions/:key/people', 'owner', 'عرض مين وافق على الشروط', { quiet: true }),
  R('GET', '/admin/legal-versions/:key/:number', 'owner', 'قراءة نسخة من الشروط', { quiet: true }),
  R('POST', '/admin/legal-versions/:key/ask', 'owner', 'طلب موافقة الكل على الشروط'),
  R('POST', '/admin/legal-versions/:key/stop-asking', 'owner', 'وقف طلب الموافقة على الشروط'),

  // Old accounts' email confirmation (routes/adminEmailConfirmation.js).
  R('GET', '/admin/email-confirmation', 'settings.view', 'عرض تأكيد بريد الحسابات القديمة'),
  R('PUT', '/admin/email-confirmation', 'settings.emailConfirmation', 'تحديد موعد إلزام الحسابات القديمة بتأكيد البريد'),
  R('POST', '/admin/email-confirmation/send/:id', 'settings.emailLink', 'إرسال رابط تأكيد البريد إلى حساب', { target: ['account', 'id'] }),
  R('POST', '/admin/email-confirmation/message-link/:id', 'settings.emailLink', 'تجهيز رابط تأكيد البريد لإرساله برسالة (SMS أو واتساب)', { target: ['account', 'id'] }),
  // «حساب عرض» (routes/adminDemoKits.js): the owner only.
  R('GET', '/admin/demo-kits', 'owner', 'عرض حسابات العرض'),
  R('POST', '/admin/demo-kits', 'owner', 'إنشاء حساب عرض'),
  R('POST', '/admin/demo-kits/:id/stop', 'owner', 'إيقاف حساب عرض'),
  R('POST', '/admin/demo-kits/:id/start', 'owner', 'تشغيل حساب عرض'),
  R('POST', '/admin/demo-kits/:id/extend', 'owner', 'تمديد حساب عرض'),
  R('POST', '/admin/demo-kits/:id/password', 'owner', 'تغيير كلمة سر حساب عرض'),
  R('GET', '/admin/insurance/settings', 'insurance.view', 'عرض إعداد التأمين'),
  R('PUT', '/admin/insurance/settings', 'insurance.settings', 'تشغيل أو إيقاف التأمين وتغيير مبلغه'),
  R('GET', '/admin/insurance/cases', 'insurance.view', 'عرض بلاغات عدم الاستلام'),
  R('GET', '/admin/insurance/accounts/:id', 'insurance.view', 'عرض تأمين حساب', { target: ['account', 'id'] }),
  R('POST', '/admin/insurance/cases/:id/decide', 'insurance.decide', 'القرار في بلاغ عدم استلام'),
  R('POST', '/admin/insurance/customers/:id/credit', 'insurance.credit', 'تعويض زبون من سائق أو متجر', { target: ['account', 'id'] }),
  R('GET', '/admin/insurance/wallets', 'insurance.view', 'عرض كل محافظ التأمين'),
  R('POST', '/admin/insurance/cases/:id/forgive', 'insurance.decide', 'شطب باقي دين تأمين عن زبون'),
  R('POST', '/admin/insurance/accounts/:id/compensate', 'insurance.credit', 'تعويض سائق أو متجر من المنصة', { target: ['account', 'id'], approval: 'insuranceCompensate' }),
  R('POST', '/admin/insurance/customers/:id/refund', 'insurance.credit', 'إرجاع رصيد التأمين لزبون', { target: ['account', 'id'], approval: 'insuranceRefund' }),
  R('PUT', '/admin/insurance/accounts/:id/exemption', 'owner', 'استثناء حساب من التأمين أو إرجاعه', { target: ['account', 'id'] }),
  // Money given back to a customer on the platform's account (a record).
  R('GET', '/admin/customer-refunds/:customerId', 'customerRefunds.view', 'عرض المبالغ اللي رجعت لزبون', { target: ['account', 'customerId'] }),
  R('POST', '/admin/customer-refunds/:customerId', 'customerRefunds.manage', 'تسجيل مبلغ رجع لزبون', { target: ['account', 'customerId'], approval: 'customerRefund' }),
  R('POST', '/admin/customer-refunds/:customerId/:id/cancel', 'customerRefunds.manage', 'إلغاء تسجيل مبلغ رجع لزبون', { target: ['account', 'customerId'], approval: 'customerRefundCancel' }),
  // One order let off its commission: the driver's, or a store's.
  R('POST', '/admin/commission-exemptions/order/:id', 'commissions.view', 'إعفاء طلب من عمولة السائق', { target: ['order', 'id'], approval: 'commissionExempt' }),
  R('POST', '/admin/commission-exemptions/storeOrder/:id', 'commissions.view', 'إعفاء طلب من عمولة المتجر', { target: ['storeOrder', 'id'], approval: 'commissionExempt' }),
  R('POST', '/admin/commission-exemptions/order/:id/undo', 'commissions.view', 'التراجع عن إعفاء طلب من عمولة السائق', { target: ['order', 'id'], approval: 'commissionExemptUndo' }),
  R('POST', '/admin/commission-exemptions/storeOrder/:id/undo', 'commissions.view', 'التراجع عن إعفاء طلب من عمولة المتجر', { target: ['storeOrder', 'id'], approval: 'commissionExemptUndo' }),

  // Platform settings.
  // settings.view or commissions.settings: checked in the route.
  R('GET', '/admin/api/commission-settings', 'self', 'عرض إعداد العمولة'),
  R('PUT', '/admin/api/commission-settings', 'commissions.settings', 'تغيير عمولة المنصة'),
  R('GET', '/admin/api/commission-plan-settings', 'self', 'عرض خطط العمولة'),
  R('GET', '/admin/api/order-lookup', 'orders.view', 'البحث عن طلب برقمه'),
  R('PUT', '/admin/api/commission-plan-settings', 'commissions.settings', 'تغيير خطط العمولة والضريبة'),
  // The company's tax details on invoices, beside the VAT (which moves money).
  R('GET', '/admin/api/company-details', 'self', 'عرض بيانات الشركة على الفواتير'),
  R('PUT', '/admin/api/company-details', 'settings.company', 'تغيير بيانات الشركة على الفواتير'),
  R('GET', '/admin/api/legal/:key', 'settings.view', 'عرض نص قانوني'),
  R('PUT', '/admin/api/legal/:key', 'settings.legal', 'تعديل نص قانوني'),

  // Account statements and invoices.
  R('GET', '/admin/account-reports/invoices', 'invoices.view', 'عرض فواتير سائق'),
  R('GET', '/admin/account-reports/invoices/:id', 'invoices.view', 'فتح فاتورة', { log: true, target: ['invoice', 'id'] }),
  R('GET', '/admin/account-reports/:kind/:id', 'statements.view', 'فتح كشف حساب', { log: true, target: ['account', 'id'] }),
  R('GET', '/admin/account-reports/:kind/:id/export.csv', 'statements.export', 'تنزيل كشف حساب Excel', { log: true, target: ['account', 'id'] }),

  // Ads.
  // Team notes on a file: whoever may open the file reads and adds them; a
  // note is removed by its writer or the owner (services/accountNotes.js).
  R('GET', '/admin/drivers/:id/notes', 'drivers.view', 'عرض ملاحظات الفريق على سائق'),
  R('GET', '/admin/drivers/:id/notes/archive', 'drivers.view', 'عرض أرشيف الملاحظات على سائق'),
  R('POST', '/admin/drivers/:id/notes', 'drivers.view', 'كتابة ملاحظة على سائق', { target: ['driver', 'id'] }),
  R('DELETE', '/admin/drivers/:id/notes/:noteId', 'drivers.view', 'حذف ملاحظة عن سائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/users/:id/notes', 'users.view', 'عرض ملاحظات الفريق على زبون'),
  R('GET', '/admin/users/:id/notes/archive', 'users.view', 'عرض أرشيف الملاحظات على زبون'),
  R('POST', '/admin/users/:id/notes', 'users.view', 'كتابة ملاحظة على زبون', { target: ['user', 'id'] }),
  R('DELETE', '/admin/users/:id/notes/:noteId', 'users.view', 'حذف ملاحظة عن زبون', { target: ['user', 'id'] }),
  R('GET', '/admin/stores/:id/notes', 'stores.view', 'عرض ملاحظات الفريق على متجر'),
  R('GET', '/admin/stores/:id/notes/archive', 'stores.view', 'عرض أرشيف الملاحظات على متجر'),
  R('POST', '/admin/stores/:id/notes', 'stores.view', 'كتابة ملاحظة على متجر', { target: ['store', 'id'] }),
  R('DELETE', '/admin/stores/:id/notes/:noteId', 'stores.view', 'حذف ملاحظة عن متجر', { target: ['store', 'id'] }),
  // A file's phones and blocks: whoever may open the file sees them; lifting
  // a block or approving a held account is part of freezing and activating
  // (services/accountBans.js).
  R('GET', '/admin/drivers/:id/devices', 'drivers.view', 'عرض أجهزة سائق'),
  R('DELETE', '/admin/drivers/:id/blocks/:blockId', 'drivers.status', 'رفع حظر جهاز أو رقم عن سائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/users/:id/devices', 'users.view', 'عرض أجهزة زبون'),
  R('DELETE', '/admin/users/:id/blocks/:blockId', 'users.status', 'رفع حظر جهاز أو رقم عن زبون', { target: ['user', 'id'] }),
  R('GET', '/admin/stores/:id/devices', 'stores.view', 'عرض أجهزة متجر'),
  R('DELETE', '/admin/stores/:id/blocks/:blockId', 'stores.status', 'رفع حظر جهاز أو رقم عن متجر', { target: ['store', 'id'] }),
  // His app and notifications, one thing stopped for him, and signing him out
  // of every phone (services/accountAccessRoutes.js).
  // The file's other parts (services/accountFileParts.js).
  // «غيّر المحافظة» (services/governorateRoutes.js).
  R('GET', '/admin/drivers/:id/governorate', 'drivers.view', 'عرض محافظة سائق وتغييراتها'),
  R('PUT', '/admin/drivers/:id/governorate', 'drivers.edit', 'تغيير محافظة سائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/stores/:id/governorate', 'stores.view', 'عرض محافظة متجر وتغييراتها'),
  R('PUT', '/admin/stores/:id/governorate', 'stores.edit', 'تغيير محافظة متجر', { target: ['store', 'id'] }),
  R('GET', '/admin/drivers/:id/parts', 'drivers.view', 'عرض أقسام ملف سائق'),
  R('GET', '/admin/stores/:id/parts', 'stores.view', 'عرض أقسام ملف متجر'),
  R('PUT', '/admin/drivers/:id/badge-conditions/:key', 'drivers.verify', 'تعليم شرط من شروط الشارة الزرقاء', { target: ['driver', 'id'] }),
  R('POST', '/admin/drivers/:id/outside/off', 'drivers.restrict', 'تسكير الطلبات برّا المحافظة لسائق', { target: ['driver', 'id'] }),
  R('PUT', '/admin/drivers/:id/outside/ban', 'drivers.restrict', 'منع سائق من الطلبات برّا محافظته', { target: ['driver', 'id'] }),
  R('DELETE', '/admin/drivers/:id/outside/ban', 'drivers.restrict', 'السماح لسائق بالطلبات برّا محافظته', { target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/fake-places', 'drivers.view', 'عرض السائقين اللي بعتوا مكان وهمي'),
  R('GET', '/admin/drivers/outside', 'drivers.view', 'عرض السائقين اللي بياخدوا طلبات برّا محافظتهم'),
  R('GET', '/admin/drivers/:id/access', 'drivers.view', 'عرض تطبيق سائق وإشعاراته'),
  R('POST', '/admin/drivers/:id/sign-out', 'drivers.signOut', 'تخريج سائق من كل أجهزته', { target: ['driver', 'id'] }),
  R('PUT', '/admin/drivers/:id/stops/chat', 'drivers.restrict', 'منع سائق من المحادثة أو إرجاعها', { target: ['driver', 'id'] }),
  R('PUT', '/admin/drivers/:id/stops/rating', 'drivers.restrict', 'منع سائق من التقييم أو إرجاعه', { target: ['driver', 'id'] }),
  R('GET', '/admin/users/:id/access', 'users.view', 'عرض تطبيق زبون وإشعاراته'),
  R('POST', '/admin/users/:id/sign-out', 'users.signOut', 'تخريج زبون من كل أجهزته', { target: ['user', 'id'] }),
  R('PUT', '/admin/users/:id/stops/chat', 'users.restrict', 'منع زبون من المحادثة أو إرجاعها', { target: ['user', 'id'] }),
  R('PUT', '/admin/users/:id/stops/rating', 'users.restrict', 'منع زبون من التقييم أو إرجاعه', { target: ['user', 'id'] }),
  R('GET', '/admin/stores/:id/access', 'stores.view', 'عرض تطبيق متجر وإشعاراته'),
  R('POST', '/admin/stores/:id/sign-out', 'stores.signOut', 'تخريج متجر من كل أجهزته', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/stops/chat', 'stores.restrict', 'منع متجر من المحادثة أو إرجاعها', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/stops/rating', 'stores.restrict', 'منع متجر من التقييم أو إرجاعه', { target: ['store', 'id'] }),
  // Everybody who is stopped: the route shows the kinds of accounts this
  // account may see, and names money only to who may see it
  // (routes/adminStoppedAccounts.js).
  R('GET', '/admin/stopped-accounts', 'self', 'عرض المجمّدين والمحظورين'),
  // Papers of drivers (routes/adminDriverPapers.js): the day and what is
  // required are the owner's.
  R('GET', '/admin/driver-papers', 'drivers.view', 'عرض وثائق السائقين الناقصة'),
  R('GET', '/admin/driver-papers/required', 'drivers.view', 'عرض الوثائق المطلوبة'),
  R('PUT', '/admin/driver-papers/required', 'owner', 'تغيير الوثائق المطلوبة من السائقين (متوقف)'),
  // What drivers sent with their vehicle (services/paperReviews.js).
  R('GET', '/admin/driver-papers/reviews', 'drivers.documents', 'عرض وثائق السائقين اللي بتستنى مراجعة'),
  R('GET', '/admin/driver-papers/reviews/:id', 'drivers.documents', 'فتح وثائق بعتها سائق للمراجعة', { log: true, target: ['driver', 'id'] }),
  R('GET', '/admin/driver-papers/reviews/:id/files/:documentId', 'drivers.documents', 'عرض صورة من وثائق بعتها سائق'),
  R('POST', '/admin/driver-papers/reviews/:id/accept', 'drivers.documentsManage', 'قبول مركبة سائق ووثائقها', { target: ['driver', 'id'] }),
  R('POST', '/admin/driver-papers/reviews/:id/refuse', 'drivers.documentsManage', 'رفض وثائق سائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/driver-papers/due/preview', 'owner', 'معاينة موعد الوثائق'),
  R('POST', '/admin/driver-papers/due', 'owner', 'تحديد موعد لوثائق السائقين'),
  R('POST', '/admin/driver-papers/due/cancel', 'owner', 'إلغاء موعد وثائق السائقين'),
  R('POST', '/admin/driver-papers/:id/seen', 'drivers.documents', 'مشاهدة وثائق رفعها سائق', { target: ['driver', 'id'] }),
  // Refused sign-ups (routes/adminRefusedSignups.js): the page shows the kinds
  // this account may see; who may refuse one may put it back.
  R('GET', '/admin/refused-signups', 'self', 'عرض طلبات الانضمام المرفوضة'),
  R('POST', '/admin/refused-signups/drivers/:id/return', 'registrations.reject', 'ترجيع طلب سائق مرفوض', { target: ['refusedSignup', 'id'] }),
  R('POST', '/admin/refused-signups/stores/:id/return', 'stores.reject', 'ترجيع طلب متجر مرفوض', { target: ['refusedSignup', 'id'] }),

  R('GET', '/admin/ads/stats', 'ads.view', 'عرض إحصائيات الإعلانات'),
  R('GET', '/admin/ads/stats/:id', 'ads.view', 'عرض إحصائيات إعلان'),
  R('GET', '/admin/ads/stores', 'ads.view', 'عرض المتاجر لربطها بإعلان'),
  R('GET', '/admin/ads', 'ads.view', 'عرض الإعلانات'),
  R('POST', '/admin/ads', 'ads.create', 'إضافة إعلان'),
  R('PUT', '/admin/ads/:id', 'ads.edit', 'تعديل إعلان', { target: ['ad', 'id'] }),
  R('PUT', '/admin/ads/:id/countdown', 'ads.edit', 'تعديل مؤقّت إعلان', { target: ['ad', 'id'] }),
  R('PUT', '/admin/ads/:id/status', 'ads.toggle', 'تشغيل أو إيقاف إعلان', { target: ['ad', 'id'] }),
  R('DELETE', '/admin/ads/:id', 'ads.delete', 'حذف إعلان', { target: ['ad', 'id'] }),

  // Stores.
  R('GET', '/admin/stores/sections', 'stores.view', 'عرض أقسام المتاجر'),
  R('POST', '/admin/stores/sections', 'stores.sections', 'إضافة قسم متاجر'),
  R('PUT', '/admin/stores/sections/:id', 'stores.sections', 'تعديل قسم متاجر', { target: ['storeSection', 'id'] }),
  R('DELETE', '/admin/stores/sections/:id', 'stores.sections', 'حذف قسم متاجر', { target: ['storeSection', 'id'] }),
  R('PUT', '/admin/stores/sections/:id/order', 'stores.sections', 'تغيير ترتيب قسم متاجر', { target: ['storeSection', 'id'] }),
  R('GET', '/admin/stores/requests', 'stores.view', 'عرض طلبات تسجيل المتاجر'),
  R('POST', '/admin/stores/requests/:id/approve', 'stores.approve', 'قبول طلب تسجيل متجر', { target: ['pendingStore', 'id'] }),
  R('DELETE', '/admin/stores/requests/:id/reject', 'stores.reject', 'رفض طلب تسجيل متجر', { target: ['pendingStore', 'id'] }),
  R('GET', '/admin/stores', 'stores.view', 'عرض المتاجر'),
  R('POST', '/admin/stores', 'stores.add', 'إضافة متجر', { target: ['store', 'created'] }),
  R('GET', '/admin/stores/orders', 'stores.view', 'عرض طلبات المتاجر'),
  // «استلام من المحل» (services/storePickup.js): before the '/admin/stores/:id' rules.
  R('GET', '/admin/stores/pickup', 'stores.view', 'عرض إعداد الاستلام من المحل'),
  R('GET', '/admin/stores/section-kinds', 'stores.view', 'عرض أنواع أقسام المتاجر'),
  R('PUT', '/admin/stores/pickup', 'stores.pickup', 'تشغيل أو إيقاف الاستلام من المحل'),
  R('GET', '/admin/stores/own-delivery', 'stores.view', 'عرض إعداد توصيل المتجر بنفسه'),
  R('PUT', '/admin/stores/own-delivery', 'stores.ownDelivery', 'تشغيل أو إيقاف توصيل المتجر بنفسه'),
  R('GET', '/admin/stores/billing', 'storeBilling.view', 'عرض حسابات المتاجر مع المنصة'),
  R('GET', '/admin/stores/:id/billing', 'storeBilling.view', 'فتح حساب متجر مع المنصة', { target: ['store', 'id'] }),
  // The free month waives the platform's money: like the money actions, a
  // staff member asks the owner every time (the owner, 2026-12-19).
  R('PUT', '/admin/stores/free-month', 'stores.view', 'تعديل الشهر المجاني لكل المتاجر', { approval: 'storesFreeMonthAll' }),
  R('PUT', '/admin/stores/:id/free-month', 'stores.view', 'تعديل الشهر المجاني لمتجر', { target: ['store', 'id'], approval: 'storeFreeMonth' }),
  // «أجّل التجميد»: like the money actions, a staff member asks every time.
  R('PUT', '/admin/stores/:id/freeze-postponement', 'storeBilling.view', 'تأجيل تجميد متجر أو إلغاء التأجيل', { target: ['store', 'id'], approval: 'storePostpone' }),
  R('PUT', '/admin/stores/:id/billing', 'storeBilling.plan', 'تغيير اشتراك متجر أو عمولته أو تحصيله', { target: ['store', 'id'] }),
  R('POST', '/admin/stores/:id/billing/payments', 'storeBilling.pay', 'تسجيل دفعة من متجر', { target: ['store', 'id'], approval: 'storePay' }),
  R('POST', '/admin/stores/:id/billing/payments/:paymentId/undo', 'storeBilling.pay', 'التراجع عن دفعة متجر', { target: ['store', 'id'], approval: 'storePayUndo' }),
  R('POST', '/admin/stores/:id/billing/unlock-code', 'storeBilling.code', 'فك قفل رمز الدفع لمتجر', { target: ['store', 'id'] }),
  R('POST', '/admin/stores/:id/billing/adjustments', 'storeBilling.view', 'تعديل ما على متجر', { target: ['store', 'id'], approval: 'storeAdjust' }),
  R('POST', '/admin/stores/:id/billing/code', 'storeBilling.code', 'توليد رمز تأكيد دفع لمتجر', { target: ['store', 'id'], approval: 'storeCode' }),
  R('GET', '/admin/stores/:id/billing/invoices/:invoiceId', 'storeBilling.view', 'فتح فاتورة متجر', { target: ['store', 'id'] }),
  R('GET', '/admin/stores/:id/billing/invoices/:invoiceId/print', 'storeBilling.view', 'طباعة فاتورة متجر', { log: true, target: ['store', 'id'] }),
  R('POST', '/admin/stores/orders/:id/cancel', 'stores.cancelOrder', 'إلغاء طلب زبون من متجر', { target: ['storeOrder', 'id'] }),
  R('GET', '/admin/stores/orders/:id/file', 'stores.view', 'عرض ملف طلب متجر', { quiet: true }),
  R('PUT', '/admin/stores/orders/:id/details', 'orders.edit', 'تعديل تفاصيل طلب متجر', { target: ['storeOrder', 'id'] }),
  R('POST', '/admin/stores/orders/:id/accept', 'orders.store_act', 'قبول طلب متجر بدل المتجر', { target: ['storeOrder', 'id'] }),
  R('POST', '/admin/stores/orders/:id/refuse', 'orders.store_act', 'رفض طلب متجر بدل المتجر', { target: ['storeOrder', 'id'] }),
  R('POST', '/admin/stores/orders/:id/ready', 'orders.store_act', 'تجهيز طلب متجر بدل المتجر', { target: ['storeOrder', 'id'] }),
  R('GET', '/admin/stores/orders/:id/notes', 'stores.view', 'عرض ملاحظات طلب متجر'),
  R('GET', '/admin/stores/orders/:id/notes/archive', 'stores.view', 'عرض أرشيف ملاحظات طلب متجر'),
  R('POST', '/admin/stores/orders/:id/notes', 'stores.view', 'إضافة ملاحظة على طلب متجر', { target: ['storeOrder', 'id'] }),
  R('DELETE', '/admin/stores/orders/:id/notes/:noteId', 'stores.view', 'حذف ملاحظة من طلب متجر', { target: ['storeOrder', 'id'] }),
  R('GET', '/admin/stores/orders/:id/undo', 'orders.undo', 'عرض شو بيصير لو رجع طلب متجر', { quiet: true }),
  R('POST', '/admin/stores/orders/:id/undo', 'orders.undo', 'ترجيع طلب متجر انتهى بالغلط', { target: ['storeOrder', 'id'], approval: 'storeOrderUndo' }),
  R('POST', '/admin/stores/orders/:id/chat/:messageId/remove', 'orders.chat_remove', 'حذف رسالة من محادثة طلب متجر', { target: ['storeOrder', 'id'] }),
  R('GET', '/admin/stores/orders/:id/chat', 'stores.chat', 'قراءة محادثة طلب متجر', { log: true, view: true }),
  R('GET', '/admin/stores/orders/:id/chat/images/:imageId', 'stores.chat', 'فتح صورة من محادثة طلب متجر'),
  R('GET', '/admin/stores/image-reviews', 'stores.view', 'عرض صور المتاجر بانتظار المراجعة'),
  R('GET', '/admin/stores/:id/image-reviews', 'stores.view', 'عرض صور متجر بانتظار المراجعة', { target: ['store', 'id'] }),
  R('GET', '/admin/stores/:id/catalog', 'stores.view', 'عرض قائمة أصناف متجر', { target: ['store', 'id'] }),
  R('POST', '/admin/stores/:id/images/review', 'stores.catalog', 'الموافقة على صورة متجر أو رفضها', { target: ['store', 'id'] }),
  R('POST', '/admin/stores/:id/images/approve-all', 'stores.catalog', 'الموافقة على كل صور متجر مرة وحدة', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/catalog/items/:itemId/hidden', 'stores.catalog', 'إخفاء صنف من قائمة متجر أو إظهاره', { target: ['store', 'id'] }),
  // «أصناف المتجر» changed by the team (routes/adminStoreItems.js).
  R('POST', '/admin/store-items/:id/categories', 'stores.items', 'إضافة قسم لقائمة أصناف متجر', { target: ['store', 'id'] }),
  R('POST', '/admin/store-items/:id/items', 'stores.items', 'إضافة صنف لمتجر', { target: ['store', 'id'] }),
  R('PUT', '/admin/store-items/:id/items/:itemId', 'stores.items', 'تعديل صنف لمتجر', { target: ['store', 'id'] }),
  R('PUT', '/admin/store-items/:id/items/:itemId/status', 'stores.items', 'تغيير صنف لمتجر إلى «نفد» أو «متوفر»', { target: ['store', 'id'] }),
  R('DELETE', '/admin/store-items/:id/items/:itemId', 'stores.items', 'حذف صنف لمتجر', { target: ['store', 'id'] }),
  R('POST', '/admin/store-items/:id/items/:itemId/pictures', 'stores.items', 'إضافة صورة لصنف متجر', { target: ['store', 'id'] }),
  R('DELETE', '/admin/store-items/:id/items/:itemId/pictures', 'stores.items', 'حذف صورة لصنف متجر', { target: ['store', 'id'] }),
  R('PUT', '/admin/store-items/:id/items/:itemId/pictures/main', 'stores.items', 'تغيير الصورة الرئيسية لصنف متجر', { target: ['store', 'id'] }),
  R('GET', '/admin/stores/deals', 'stores.view', 'عرض خصومات وعروض المتاجر'),
  R('GET', '/admin/stores/change-requests', 'stores.view', 'عرض طلبات تغيير بيانات المتاجر'),
  R('DELETE', '/admin/stores/:id/catalog/items/:itemId/deal', 'stores.catalog', 'إزالة عرض صنف من خصومات وعروض المتاجر', { target: ['store', 'id'] }),
  R('GET', '/admin/stores/:id', 'stores.view', 'فتح ملف متجر', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/profile', 'stores.edit', 'تعديل بيانات متجر', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/images/:kind', 'stores.edit', 'تغيير صورة متجر أو غلافه', { target: ['store', 'id'] }),
  R('DELETE', '/admin/stores/:id/images/:kind', 'stores.edit', 'حذف صورة متجر أو غلافه', { target: ['store', 'id'] }),
  R('POST', '/admin/stores/:id/change-requests/:requestId/reject', 'stores.edit', 'رفض طلب تغيير بيانات متجر', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/status', 'stores.status', 'تجميد أو تفعيل متجر', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/freeze-end', 'stores.status', 'تغيير مدة تجميد متجر', { target: ['store', 'id'] }),
  R('GET', '/admin/stores/:id/changes', 'stores.view', 'عرض أسماء صاحب متجر وأرقامه القديمة'),
  R('PUT', '/admin/stores/:id/close', 'stores.close', 'إغلاق متجر مفتوح', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/pin', 'stores.pin', 'تثبيت متجر أول القائمة', { target: ['store', 'id'] }),
  R('DELETE', '/admin/stores/:id/pin', 'stores.pin', 'إلغاء تثبيت متجر أول القائمة', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/direct-orders-block', 'stores.directOrders', 'منع متجر من طلب سائق مباشرة', { target: ['store', 'id'] }),
  R('DELETE', '/admin/stores/:id/direct-orders-block', 'stores.directOrders', 'السماح لمتجر بطلب سائق مباشرة', { target: ['store', 'id'] }),
  // One rating, by whose it is (routes/adminRatings.js).
  R('PUT', '/admin/ratings/store/:account/:id', 'ratings.hide', 'إخفاء أو إرجاع تقييم متجر', { target: ['store', 'account'] }),
  R('PUT', '/admin/ratings/driver/:account/:id', 'ratings.hide', 'إخفاء أو إرجاع تقييم سائق', { target: ['driver', 'account'] }),
  R('PUT', '/admin/ratings/customer/:account/:id', 'ratings.hide', 'إخفاء أو إرجاع تقييم زبون', { target: ['user', 'account'] }),
  R('DELETE', '/admin/stores/:id/pickup-app/old-phones', 'stores.edit', 'مسح الجوالات القديمة لمتجر (استلام من المحل)', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/account-verified', 'stores.verify', 'تغيير شارة توثيق متجر', { target: ['store', 'id'] }),
  R('PUT', '/admin/stores/:id/password', 'stores.password', 'تغيير كلمة مرور متجر', { target: ['store', 'id'] }),
  R('DELETE', '/admin/stores/:id', 'stores.delete', 'حذف متجر', { target: ['store', 'id'] }),

  // Broadcast messages.
  R('POST', '/admin/broadcast/:target', broadcastPermission, 'إرسال رسالة جماعية', { approvalName: 'إرسال رسالة جماعية، هلأ أو بموعد' }),
  // One with a day and a time (services/broadcastSchedule.js): as sending now,
  // and on the owner's list of approvals with it (approvalWith), since it goes by itself.
  R('GET', '/admin/broadcast/scheduled/:target', 'broadcast.view', 'عرض الرسائل الجماعية المجدولة'),
  R('POST', '/admin/broadcast/:target/scheduled', broadcastPermission, 'جدولة رسالة جماعية', { approvalWith: 'POST /admin/broadcast/:target' }),
  R('PUT', '/admin/broadcast/:target/scheduled/:id', broadcastPermission, 'تعديل رسالة جماعية مجدولة', { target: ['scheduledBroadcast', 'id'], approvalWith: 'POST /admin/broadcast/:target' }),
  R('POST', '/admin/broadcast/:target/scheduled/:id/cancel', broadcastPermission, 'إلغاء رسالة جماعية مجدولة', { target: ['scheduledBroadcast', 'id'] }),
  R('POST', '/admin/broadcast/:target/scheduled/:id/seen', 'owner', 'الاطلاع على رسالة مجدولة ما انبعتت', { target: ['scheduledBroadcast', 'id'] }),
  // The names of those who did not read it yet: whoever may see that list of accounts.
  R('GET', '/admin/broadcast/:target/messages/:id/unread', (params) => ({ drivers: 'drivers.view', stores: 'stores.view' })[params.target] || 'users.view', 'عرض مين لسا ما قرأ رسالة جماعية'),
  R('GET', '/admin/broadcast/archive/:target', 'broadcast.view', 'عرض أرشيف الرسائل الجماعية'),
  // Names only, for the lists of a message's and an ad's form.
  R('GET', '/admin/broadcast/places', 'self', 'قائمة المحافظات والقرى لاختيار المكان'),
  R('GET', '/admin/broadcast/counts/:target', 'broadcast.view', 'عدد الموثّقين وغير الموثّقين قبل الرسالة الجماعية'),
  // The stores the button of a message can open, by name.
  R('GET', '/admin/broadcast/stores', 'broadcast.view', 'قائمة المتاجر لزر الرسالة الجماعية'),
  // A sent message changed or taken back (2026-12-24): whoever may send it.
  R('PUT', '/admin/broadcast/:target/messages/:id', broadcastPermission, 'تعديل نص رسالة جماعية', { target: ['broadcast', 'id'] }),
  R('POST', '/admin/broadcast/:target/messages/:id/withdraw', broadcastPermission, 'سحب رسالة جماعية', { target: ['broadcast', 'id'] }),
  // The same message to one account, from its page (owner 2026-12-16).
  R('POST', '/admin/broadcast/:target/to/:userId', (params) => ({ drivers: 'broadcast.oneDriver', stores: 'broadcast.oneStore' })[params.target] || 'broadcast.oneUser', 'إرسال رسالة لحساب واحد', { target: ['account', 'userId'] }),
  R('GET', '/admin/broadcast/to/:userId', 'broadcast.view', 'عرض الرسائل المرسلة لحساب'),
  R('GET', '/admin/app-update', 'appUpdate.view', 'عرض إشعارات تحديث التطبيق'),
  R('GET', '/admin/app-update/old-apps', 'appUpdate.view', 'عرض مين لسا على نسخة قديمة من التطبيق'),
  R('POST', '/admin/app-update', 'appUpdate.send', 'إرسال إشعار تحديث التطبيق'),
  R('POST', '/admin/app-update/:id/withdraw', 'appUpdate.send', 'إلغاء إشعار تحديث التطبيق'),

  // Support chat.
  R('GET', '/admin/chat/messages/:type/:id', 'chat.view', 'قراءة محادثة دعم', { log: true, view: true, target: ['account', 'id'] }),
  // The support inbox lives under /api/chat/admin (routes/chat.js).
  R('GET', '/api/chat/admin/conversations', 'chat.view', 'عرض محادثات الدعم'),
  R('GET', '/api/chat/admin/messages/:userId', 'chat.view', 'قراءة محادثة دعم', { log: true, view: true, target: ['account', 'userId'] }),
  R('GET', '/api/chat/admin/images/:imageId', 'chat.view', 'عرض صورة من محادثة دعم'),
  R('POST', '/api/chat/admin/messages/:userId/read', 'chat.view', 'تعليم محادثة كمقروءة', { quiet: true }),
  R('POST', '/api/chat/admin/reply/:userId', 'chat.send', 'رد في محادثة دعم', { target: ['account', 'userId'] }),
  // Who the owner speaks as in a conversation (services/supportVoice.js).
  R('GET', '/api/chat/admin/voice/:userId', 'owner', 'عرض باسم مين بترد بمحادثة دعم', { quiet: true }),
  R('PUT', '/api/chat/admin/voice/:userId', 'owner', 'تغيير باسم مين بترد بمحادثة دعم', { target: ['account', 'userId'] }),
  // One employee at a time answers a conversation (services/supportLock.js).
  R('GET', '/api/chat/admin/lock/:userId', 'chat.view', 'معرفة مين بيرد بمحادثة دعم', { quiet: true }),
  R('POST', '/api/chat/admin/lock/:userId/take', 'owner', 'استلام محادثة دعم من موظف', { target: ['account', 'userId'] }),
  R('POST', '/api/chat/admin/lock/:userId/release', 'chat.send', 'تسليم محادثة دعم ليرد عليها غيره', { target: ['account', 'userId'] }),
  R('DELETE', '/api/chat/admin/resolve/:userId', 'chat.resolve', 'حل مشكلة ونقل المحادثة إلى الأرشيف', { target: ['account', 'userId'] }),
  R('POST', '/api/chat/admin/resolve-all', 'chat.resolveAll', 'حل كل محادثات الدعم المفتوحة دفعة واحدة'),
  R('GET', '/api/chat/admin/archive', 'chat.view', 'عرض أرشيف محادثات الدعم'),
  R('GET', '/api/chat/admin/archive/:key', 'chat.view', 'فتح محادثة مؤرشفة'),
  R('POST', '/admin/chat/send/:type/:id', 'chat.send', 'رد في محادثة دعم', { target: ['account', 'id'] }),

  // Commissions.
  R('GET', '/admin/commissions', 'commissions.view', 'عرض العمولات'),
  R('PUT', '/admin/commissions/own-rate/:id', 'owner', 'تغيير العمولة الخاصة لسائق', { target: ['driver', 'id'] }),
  R('PUT', '/admin/commissions/reset-all', 'owner', 'تصفير عمولات كل السائقين'),
  R('PUT', '/admin/commissions/reset/:id', 'commissions.view', 'تصفير عمولة سائق', { target: ['driver', 'id'], approval: 'commissionReset' }),
  R('PUT', '/admin/commissions/pay/:id', 'commissions.view', 'تسجيل دفع مستحقات سائق', { target: ['driver', 'id'], approval: 'commissionPay' }),
  R('POST', '/admin/commissions/undo/:actionId', 'commissions.view', 'التراجع عن دفع أو تصفير', { approval: 'commissionUndo' }),
  R('POST', '/admin/commissions/undo-batch/:batchId', 'owner', 'التراجع عن تصفير كل السائقين'),
  R('POST', '/admin/commissions/paid-counter/start', 'owner', 'بدء عدّ العمولات المدفوعة من صفر'),
  R('POST', '/admin/commissions/paid-counter/undo', 'owner', 'التراجع عن بدء عدّ العمولات المدفوعة من صفر'),
  // Requests to the owner for those, and for anything else an account has
  // no permission for (services/staffRequests.js, permissionRequests.js).
  R('GET', '/admin/staff-requests', 'owner', 'عرض طلبات الموظفين'),
  R('GET', '/admin/staff-requests/count', 'owner', 'عدد طلبات الموظفين', { quiet: true }),
  R('GET', '/admin/staff-requests/mine', 'self', 'عرض طلباتي للمدير'),
  R('POST', '/admin/staff-requests', 'self', 'طلب موافقة المدير'),
  R('GET', '/admin/staff-requests/:id/files', 'owner', 'عرض ملفات طلب موظف', { quiet: true }),
  R('GET', '/admin/staff-requests/:id/files/:fileId', 'owner', 'فتح ملف مرفق بطلب موظف'),
  R('POST', '/admin/staff-requests/:id/approve', 'owner', 'قبول طلب موظف'),
  R('POST', '/admin/staff-requests/:id/reject', 'owner', 'رفض طلب موظف'),
  R('POST', '/admin/staff-requests/:id/cancel', 'self', 'إلغاء طلب للمدير'),

  // Payment confirmation codes.
  R('GET', '/admin/payment-confirmation/driver', 'paymentCodes.generate', 'البحث عن سائق لتأكيد الدفع'),
  R('GET', '/admin/payment-confirmation/:id', 'paymentCodes.generate', 'فتح نافذة تأكيد الدفع لسائق', { target: ['driver', 'id'] }),
  R('POST', '/admin/payment-confirmation/:id/code', 'paymentCodes.generate', 'توليد رمز تأكيد دفع', { target: ['driver', 'id'], approval: 'driverCode' }),
  R('POST', '/admin/payment-confirmation/:id/unlock-code', 'paymentCodes.generate', 'فك قفل رمز الدفع لسائق', { target: ['driver', 'id'] }),

  // Account deletion requests.
  R('GET', '/admin/deletion-requests', 'deletionRequests.view', 'عرض طلبات حذف الحسابات'),
  R('POST', '/admin/deletion-requests/:id/approve', 'deletionRequests.approve', 'الموافقة على حذف حساب', { target: ['deletionRequest', 'id'] }),
  R('POST', '/admin/deletion-requests/:id/decline', 'deletionRequests.decline', 'رفض طلب حذف حساب', { target: ['deletionRequest', 'id'] }),

  // Deleted accounts, kept three months (routes/adminDeletedAccounts.js).
  // Deleting for good names nobody in the log: it is written after the
  // purge has removed the name everywhere else.
  R('GET', '/admin/deleted-accounts', 'deletedAccounts.view', 'عرض الحسابات المحذوفة'),
  R('GET', '/admin/deleted-accounts/:id', 'deletedAccounts.view', 'فتح تفاصيل حساب محذوف', { log: true, view: true, target: ['deletedAccount', 'id'] }),
  R('GET', '/admin/deleted-accounts/:id/orders', 'deletedAccounts.view', 'عرض طلبات حساب محذوف'),
  R('GET', '/admin/deleted-accounts/:id/documents/:documentId', 'deletedAccounts.view', 'فتح وثيقة حساب محذوف', { log: true, view: true, target: ['deletedAccount', 'id'] }),
  R('POST', '/admin/deleted-accounts/:id/restore', 'deletedAccounts.restore', 'استرجاع حساب محذوف', { target: ['deletedAccount', 'id'] }),
  R('DELETE', '/admin/deleted-accounts/:id', 'deletedAccounts.purge', 'حذف حساب نهائياً'),

  // Drivers (same order as routes/adminDrivers.js).
  R('PUT', '/admin/drivers/:id/availability', 'drivers.availability', 'تغيير توفر سائق', { target: ['driver', 'id'] }),
  // The free month: a staff member asks the owner every time (as above).
  R('PUT', '/admin/drivers/free-month', 'drivers.view', 'تعديل الشهر المجاني لكل السائقين', { approval: 'driversFreeMonthAll' }),
  R('PUT', '/admin/drivers/:id/free-month', 'drivers.view', 'تعديل الشهر المجاني لسائق', { target: ['driver', 'id'], approval: 'driverFreeMonth' }),
  R('PUT', '/admin/drivers/:id/freeze-postponement', 'commissions.view', 'تأجيل تجميد سائق أو إلغاء التأجيل', { target: ['driver', 'id'], approval: 'driverPostpone' }),
  R('PUT', '/admin/drivers/:id/commission-billing', 'commissions.billing', 'تغيير التحصيل الدوري لسائق', { target: ['driver', 'id'] }),
  R('PUT', '/admin/drivers/:id/account-verified', 'drivers.verify', 'تغيير شارة توثيق سائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/:id/reports', 'reports.view', 'عرض إبلاغات سائق'),
  // His licence's day, what customers said of him, his new name and numbers
  // (routes/adminDriverFile.js).
  R('GET', '/admin/drivers/licences', 'drivers.view', 'عرض رخص السائقين اللي خلصت أو قرّبت'),
  R('POST', '/admin/drivers/licences/seen', 'drivers.view', 'شيل تنبيهات رخص السائقين'),
  R('PUT', '/admin/drivers/:id/licence', 'drivers.edit', 'تغيير تاريخ انتهاء رخصة سائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/:id/ratings', 'drivers.view', 'عرض تقييمات سائق'),
  R('GET', '/admin/drivers/:id/cannot-deliver', 'drivers.view', 'عرض عدّاد «لا أستطيع التوصيل» لسائق'),
  R('POST', '/admin/drivers/:id/cannot-deliver/restart', 'drivers.status', 'تصفير عدّاد «لا أستطيع التوصيل» لسائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/waiting', 'drivers.view', 'عرض عدد تغييرات السائقين والرخص', { quiet: true }),
  R('GET', '/admin/drivers/changes', 'drivers.view', 'عرض أسماء السائقين وأرقامهم الجديدة'),
  R('POST', '/admin/drivers/changes/seen', 'drivers.view', 'شيل تنبيهات أرقام السائقين الجديدة'),
  R('POST', '/admin/drivers/:id/name-requests/:requestId/approve', 'drivers.edit', 'الموافقة على اسم سائق جديد', { target: ['driver', 'id'] }),
  R('POST', '/admin/drivers/:id/name-requests/:requestId/reject', 'drivers.edit', 'رفض اسم سائق جديد', { target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/:id/changes', 'drivers.view', 'عرض أسماء سائق وأرقامه القديمة'),
  R('GET', '/admin/drivers', 'drivers.view', 'عرض السائقين'),
  R('GET', '/admin/drivers/search', 'drivers.view', 'البحث عن سائق'),
  R('POST', '/admin/drivers/:id/profile-reports/clear', 'drivers.clearReports', 'مسح إبلاغات ملف سائق', { target: ['driver', 'id'] }),
  R('POST', '/admin/drivers', 'drivers.add', 'إضافة سائق', { target: ['driver', 'created'] }),
  R('PUT', '/admin/drivers/:id/profile', 'drivers.edit', 'تعديل بيانات سائق', { target: ['driver', 'id'] }),
  R('PUT', '/admin/drivers/:id/status', 'drivers.status', 'تجميد أو تفعيل سائق', { target: ['driver', 'id'] }),
  R('PUT', '/admin/drivers/:id/freeze-end', 'drivers.status', 'تغيير مدة تجميد سائق', { target: ['driver', 'id'] }),
  R('PUT', '/admin/drivers/:id/password', 'drivers.password', 'تغيير كلمة مرور سائق', { target: ['driver', 'id'] }),
  R('DELETE', '/admin/drivers/:id', 'drivers.delete', 'حذف سائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/pending/:id/documents', 'drivers.documents', 'فتح وثائق طلب تسجيل', { log: true, target: ['pendingProvider', 'id'] }),
  R('GET', '/admin/drivers/pending/:id/documents/:kind', 'drivers.documents', 'فتح وثيقة طلب تسجيل', { log: true, target: ['pendingProvider', 'id'] }),
  R('GET', '/admin/drivers/pending/:id/documents/files/:documentId', 'drivers.documents', 'عرض صورة من وثائق طلب تسجيل'),
  R('GET', '/admin/drivers/documents/:id', 'drivers.documents', 'فتح وثائق سائق', { log: true, target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/documents/:id/:kind', 'drivers.documents', 'فتح وثيقة سائق', { log: true, target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/documents/:id/files/:documentId', 'drivers.documents', 'فتح وثيقة سائق', { log: true, target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/documents/:id/files/:documentId/preview', 'drivers.documents', 'معاينة صورة وثيقة سائق'),
  R('POST', '/admin/drivers/documents/:id', 'drivers.documentsManage', 'رفع وثيقة لسائق', { target: ['driver', 'id'] }),
  R('POST', '/admin/drivers/documents/:id/files/:documentId/show', 'drivers.documentsManage', 'إظهار صورة سائق للزبون', { target: ['driver', 'id'] }),
  R('DELETE', '/admin/drivers/documents/:id/files/:documentId', 'drivers.documentsManage', 'حذف وثيقة سائق', { target: ['driver', 'id'] }),
  R('GET', '/admin/drivers/pending', 'registrations.view', 'عرض طلبات التسجيل'),
  R('POST', '/admin/drivers/pending/:id', 'registrations.approve', 'إدخال وثائق طلب تسجيل (متوقف)'),
  R('POST', '/admin/drivers/pending/:id/approve', 'registrations.approve', 'قبول طلب تسجيل سائق', { target: ['pendingProvider', 'id'] }),
  R('DELETE', '/admin/drivers/pending/:id/reject', 'registrations.reject', 'رفض طلب تسجيل سائق', { target: ['pendingProvider', 'id'] }),

  // Feedback.
  R('GET', '/admin/feedback', 'feedback.view', 'عرض الاقتراحات'),
  R('PUT', '/admin/feedback/:id/read', 'feedback.manage', 'تعليم اقتراح كمقروء', { target: ['feedback', 'id'] }),
  R('PUT', '/admin/feedback/:id/implemented', 'feedback.manage', 'تعليم اقتراح كمنفّذ', { target: ['feedback', 'id'] }),
  R('PUT', '/admin/feedback/:id/reply', 'feedback.reply', 'رد على اقتراح', { target: ['feedback', 'id'] }),
  R('POST', '/admin/feedback/read-all', 'feedback.manage', 'تعليم كل الاقتراحات كمقروءة'),

  // Orders.
  R('GET', '/admin/orders', 'orders.view', 'عرض الطلبات'),
  R('GET', '/admin/orders/:id', 'orders.view', 'عرض تفاصيل طلب', { log: true, view: true, target: ['order', 'id'] }),
  // The order window (routes/adminOrderTeam.js). The driver's place is asked
  // for every 20 seconds while the map is open: no line in the log.
  R('GET', '/admin/orders/:id/file', 'orders.view', 'عرض ملف طلب', { quiet: true }),
  R('GET', '/admin/orders/:id/location', 'orders.view', 'عرض مكان سائق طلب على الخريطة', { quiet: true }),
  R('GET', '/admin/orders/:id/drivers', 'orders.driver', 'البحث عن سائق لطلب'),
  R('POST', '/admin/orders/:id/driver/remove', 'orders.driver', 'شيل السائق عن طلب', { target: ['order', 'id'] }),
  R('POST', '/admin/orders/:id/driver/assign', 'orders.driver', 'تعيين سائق لطلب', { target: ['order', 'id'] }),
  R('PUT', '/admin/orders/:id/details', 'orders.edit', 'تعديل تفاصيل طلب', { target: ['order', 'id'] }),
  R('POST', '/admin/orders/:id/widen', 'orders.widen', 'إرسال طلب لكل سائقين المحافظة', { target: ['order', 'id'] }),
  R('GET', '/admin/orders/:id/undo', 'orders.undo', 'عرض شو بيصير لو رجع طلب', { quiet: true }),
  R('POST', '/admin/orders/:id/undo', 'orders.undo', 'ترجيع طلب انتهى بالغلط', { target: ['order', 'id'], approval: 'orderUndo' }),
  R('POST', '/admin/orders/:id/chat/:messageId/remove', 'orders.chat_remove', 'حذف رسالة من محادثة طلب', { target: ['order', 'id'] }),
  R('POST', '/admin/orders/:id/codes/:code/unlock', 'orders.codes', 'فك قفل رمز طلب', { target: ['order', 'id'] }),
  R('POST', '/admin/orders/:id/codes/:code/renew', 'orders.codes', 'إرسال رمز جديد لطلب', { target: ['order', 'id'] }),
  R('GET', '/admin/orders/:id/notes', 'orders.view', 'عرض ملاحظات طلب'),
  R('GET', '/admin/orders/:id/notes/archive', 'orders.view', 'عرض أرشيف ملاحظات طلب'),
  R('POST', '/admin/orders/:id/notes', 'orders.view', 'إضافة ملاحظة على طلب', { target: ['order', 'id'] }),
  R('DELETE', '/admin/orders/:id/notes/:noteId', 'orders.view', 'حذف ملاحظة من طلب', { target: ['order', 'id'] }),
  R('GET', '/admin/orders/:id/chat-images/:imageId', 'orders.chat', 'عرض صورة من محادثة طلب'),
  R('GET', '/admin/orders/:id/delivery-photo', 'orders.view', 'عرض صورة التسليم لطلب'),
  R('POST', '/admin/orders/:id/cancel', 'orders.cancel', 'إلغاء طلب', { target: ['order', 'id'] }),
  R('POST', '/admin/orders/:id/resend', 'orders.resend', 'إعادة إرسال طلب', { target: ['order', 'id'] }),
  R('POST', '/admin/orders/:id/complete', 'orders.complete', 'إكمال طلب', { target: ['order', 'id'] }),
  R('POST', '/admin/orders/:id/end-suspension', 'orders.endSuspension', 'إنهاء إيقاف طلب', { target: ['order', 'id'] }),
  R('POST', '/admin/orders/:id/offers/:offerId/reject', 'orders.rejectOffer', 'رفض عرض سعر', { target: ['order', 'id'] }),

  // Reports.
  // One the team opens, and who on the team has it.
  R('GET', '/admin/reports/find/kinds', 'reports.open', 'فتح نموذج بلاغ جديد'),
  R('GET', '/admin/reports/find/people', 'reports.open', 'البحث عن حساب لفتح بلاغ'),
  R('GET', '/admin/reports/find/staff', 'reports.assign', 'عرض الموظفين لتسليم بلاغ'),
  R('POST', '/admin/reports', 'reports.open', 'فتح بلاغ', { target: ['report', 'created'] }),
  R('PUT', '/admin/reports/:id/holder', 'reports.assign', 'تسليم بلاغ لموظف', { target: ['report', 'id'] }),
  R('DELETE', '/admin/reports/:id/holder', 'reports.assign', 'أخذ بلاغ من موظف', { target: ['report', 'id'] }),
  R('POST', '/admin/reports/:id/holder/mine', 'reports.view', 'استلام بلاغ لمتابعته', { target: ['report', 'id'] }),
  R('DELETE', '/admin/reports/:id/holder/mine', 'reports.view', 'إرجاع بلاغ كان معه', { target: ['report', 'id'] }),
  R('GET', '/admin/reports/:type', 'reports.view', 'عرض الإبلاغات'),
  // Team notes on a report (services/accountNotes.js).
  R('GET', '/admin/reports/:id/notes', 'reports.view', 'عرض ملاحظات بلاغ'),
  R('GET', '/admin/reports/:id/notes/archive', 'reports.view', 'عرض أرشيف ملاحظات بلاغ'),
  R('POST', '/admin/reports/:id/notes', 'reports.view', 'إضافة ملاحظة على بلاغ', { target: ['report', 'id'] }),
  R('DELETE', '/admin/reports/:id/notes/:noteId', 'reports.view', 'حذف ملاحظة من بلاغ', { target: ['report', 'id'] }),
  R('GET', '/admin/reports/detail/:id', 'reports.view', 'عرض تفاصيل بلاغ', { log: true, view: true, target: ['report', 'id'] }),
  R('GET', '/admin/reports/images/:imageId', 'reports.view', 'عرض صورة من بلاغ'),
  R('POST', '/admin/reports/reply/:id', 'reports.reply', 'رد على بلاغ', { target: ['report', 'id'] }),
  R('PUT', '/admin/reports/:id/status', 'reports.status', 'تغيير حالة بلاغ', { target: ['report', 'id'] }),
  R('DELETE', '/admin/reports/:id', 'reports.delete', 'حذف بلاغ', { target: ['report', 'id'] }),

  // Users (customers).
  R('GET', '/admin/users', 'users.view', 'عرض المستخدمين'),
  R('POST', '/admin/users', 'users.add', 'إضافة زبون', { target: ['user', 'created'] }),
  R('GET', '/admin/users/search', 'users.view', 'البحث عن مستخدم'),
  R('POST', '/admin/users/:id/profile-reports/clear', 'users.clearReports', 'مسح إبلاغات ملف مستخدم', { target: ['user', 'id'] }),
  R('PUT', '/admin/users/:id/profile', 'users.edit', 'تعديل بيانات مستخدم', { target: ['user', 'id'] }),
  R('PUT', '/admin/users/:id/account-verified', 'users.verify', 'تغيير شارة توثيق مستخدم', { target: ['user', 'id'] }),
  R('GET', '/admin/users/:id/store-refusals', 'users.view', 'عرض رفض زبون لطلبيات المتاجر'),
  R('POST', '/admin/users/:id/store-refusals/restart', 'users.status', 'بدء عدّ رفض الطلبيات من صفر', { target: ['user', 'id'] }),
  R('PUT', '/admin/users/:id/status', 'users.status', 'تجميد أو تفعيل مستخدم', { target: ['user', 'id'] }),
  R('PUT', '/admin/users/:id/freeze-end', 'users.status', 'تغيير مدة تجميد مستخدم', { target: ['user', 'id'] }),
  R('GET', '/admin/users/:id/changes', 'users.view', 'عرض أسماء مستخدم وأرقامه القديمة'),
  R('PUT', '/admin/users/:id/password', 'users.password', 'تغيير كلمة مرور مستخدم', { target: ['user', 'id'] }),
  R('DELETE', '/admin/users/:id', 'users.delete', 'حذف مستخدم', { target: ['user', 'id'] }),

  // Staff accounts and their activity log: the owner only.
  R('GET', '/admin/staff', 'owner', 'عرض حسابات الموظفين'),
  R('GET', '/admin/staff/activity', 'owner', 'عرض سجل الحركات'),
  R('GET', '/admin/staff/activity/subjects', 'owner', 'عرض سجل الحركات حسب الحساب'),
  R('GET', '/admin/staff/activity/unseen', 'owner', 'عدد الحركات الجديدة'),
  R('POST', '/admin/staff/activity/seen', 'owner', 'قراءة الحركات الجديدة', { quiet: true }),
  R('POST', '/admin/staff', 'owner', 'إنشاء حساب موظف', { target: ['staff', 'created'] }),
  R('PUT', '/admin/staff/:id', 'owner', 'تعديل حساب موظف وصلاحياته', { target: ['staff', 'id'] }),
  R('POST', '/admin/staff/:id/freeze', 'owner', 'تجميد حساب موظف', { target: ['staff', 'id'] }),
  R('POST', '/admin/staff/:id/unfreeze', 'owner', 'إلغاء تجميد حساب موظف', { target: ['staff', 'id'] }),
  R('POST', '/admin/staff/:id/reset-password', 'owner', 'إعادة تعيين كلمة مرور موظف', { target: ['staff', 'id'] }),
  R('DELETE', '/admin/staff/:id', 'owner', 'حذف حساب موظف', { target: ['staff', 'id'] }),
  R('PUT', '/admin/staff-access/:id/work-time', 'owner', 'تغيير دوام موظف باللوحة', { target: ['staff', 'id'] }),
  R('PUT', '/admin/staff-access/:id/alerts', 'owner', 'تغيير تنبيهات حساب باللوحة', { target: ['staff', 'id'] }),
  R('GET', '/admin/staff-access/:id/devices', 'owner', 'عرض أجهزة موظف', { target: ['staff', 'id'], quiet: true }),
  R('DELETE', '/admin/staff-access/:id/devices/:device', 'owner', 'تسجيل خروج جهاز من اللوحة', { target: ['staff', 'id'] }),
  R('DELETE', '/admin/staff-access/:id/devices', 'owner', 'تسجيل خروج كل الأجهزة من اللوحة', { target: ['staff', 'id'] }),
  R('POST', '/admin/staff-templates', 'owner', 'إضافة قالب صلاحيات'),
  R('PUT', '/admin/staff-templates/:id', 'owner', 'تغيير قالب صلاحيات'),
  R('DELETE', '/admin/staff-templates/:id', 'owner', 'حذف قالب صلاحيات'),
  R('GET', '/admin/approval-rules', 'owner', 'عرض شو بده موافقة المدير'),
  R('PUT', '/admin/approval-rules', 'owner', 'تغيير شو بده موافقة المدير'),
  R('POST', '/admin/approval-rules/reset', 'owner', 'ترجيع قائمة الموافقات للعادي'),
  R('PUT', '/admin/approval-rules/staff/:id', 'owner', 'استثناء موظف من موافقة المدير', { target: ['staff', 'id'] }),
].map((rule) => {
  const names = [];
  const pattern = rule.path
    .replace(/[.]/g, '\\.')
    .replace(/:([A-Za-z]+)/g, (_, name) => {
      names.push(name);
      return '([^/]+)';
    });
  return Object.freeze({ ...rule, regex: new RegExp(`^${pattern}/?$`, 'i'), names });
}));

/** The first rule for this request (method + full path), with its params. */
function ruleFor(method, fullPath) {
  const verb = String(method || '').toUpperCase() === 'HEAD' ? 'GET' : String(method || '').toUpperCase();
  const path = String(fullPath || '').split('?')[0];
  for (const rule of ROUTE_RULES) {
    if (rule.method !== verb) continue;
    const match = rule.regex.exec(path);
    if (!match) continue;
    const params = {};
    rule.names.forEach((name, index) => {
      try {
        params[name] = decodeURIComponent(match[index + 1]);
      } catch {
        params[name] = match[index + 1];
      }
    });
    return { rule, params };
  }
  return null;
}

/** The permission a matched rule asks for ('self', 'owner', a key...). */
function requiredPermission(matched) {
  if (!matched) return 'owner';
  const { permission } = matched.rule;
  return typeof permission === 'function' ? permission(matched.params) : permission;
}

// Everything about money: an account without one of these never sees the
// amounts behind it (the dashboard hides them, the server leaves them out).
// Every other page and button stays visible and says "غير مخوّل" when used.
const MONEY_PERMISSIONS = Object.freeze(ALL_PERMISSIONS.filter((key) => key === 'dashboard.money'
  || key.startsWith('commissions.')
  || key.startsWith('statements.')
  || key === 'invoices.view'
  || key === 'paymentCodes.generate'
  || key.startsWith('customerRefunds.')
  || key.startsWith('storeBilling.')
  || key.startsWith('insurance.')
  || key.startsWith('reps.')));

/** Whether this admin (req.adminUser) holds [permission]. */
function adminCan(adminUser, permission) {
  if (!adminUser) return false;
  if (adminUser.isOwner === true) return true;
  if (permission === 'self' || permission === 'always') return true;
  if (permission === 'owner') return false;
  return Array.isArray(adminUser.permissions) && adminUser.permissions.includes(permission);
}

module.exports = {
  ALL_PERMISSIONS,
  broadcastPermission,
  MONEY_PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSION_LABELS,
  ROUTE_RULES,
  adminCan,
  normalizePermissions,
  requiredPermission,
  ruleFor,
};
