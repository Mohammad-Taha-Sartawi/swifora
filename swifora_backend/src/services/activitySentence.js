// The staff activity log in plain words. A log line keeps the name of the
// route it came through ("تجميد أو تفعيل سائق"), which does not say which of
// the two happened. This works out, from what the line saved (the fields
// before and after, what was sent), the exact action on the exact record:
// "تجميد حساب السائق أحمد علي (62014)", with the one fact that matters
// next to it ("السبب: شكوى من زبون", "المبلغ: 38.00 ₪", why it failed).
// Old lines are read the same way: nothing in the database changes.

const ACCOUNT_KINDS = new Set(['driver', 'user', 'account']);

// What each kind of record is called, and the words a route name uses for it.
const SUBJECTS = {
  account: { words: ['سائق', 'مستخدم', 'زبون'], icon: 'user' },
  order: { words: ['طلب'], icon: 'box' },
  ad: { words: ['إعلان'], icon: 'bullhorn' },
  broadcast: { words: ['رسالة جماعية'], icon: 'bullhorn' },
  scheduledBroadcast: { words: ['رسالة جماعية مجدولة'], icon: 'clock' },
  report: { words: ['بلاغ'], icon: 'flag' },
  feedback: { words: ['اقتراح'], icon: 'lightbulb' },
  staff: { words: ['موظف'], icon: 'user-shield' },
  invoice: { words: ['فاتورة'], icon: 'file-invoice' },
  rep: { words: ['مندوب'], icon: 'handshake' },
};

// The groups of the "حسب الحساب" view and its type filter.
const SUBJECT_TYPES = Object.freeze({
  accounts: ['driver', 'user', 'account'],
  orders: ['order'],
  ads: ['ad'],
  reports: ['report', 'feedback'],
  staff: ['staff'],
  other: ['invoice', 'rep', 'broadcast', 'scheduledBroadcast', 'deletionRequest', 'deletedAccount', 'pendingProvider', 'refusedSignup'],
});

// A session of the account itself, a page it opened, a setting of its own:
// hidden unless asked for ("إظهار الدخول وفتح الصفحات"). A wrong password or
// code, a frozen account trying to sign in, a lock-out: always shown.
const QUIET_ACTIONS = Object.freeze([
  'تسجيل دخول',
  'تسجيل دخول من جهاز جديد',
  'تغيير كلمة المرور الخاصة',
  'تفعيل المصادقة الثنائية',
  'تسجيل خروج',
]);

/** Mongo filter for the lines that are not quiet. */
function notQuietFilter() {
  return {
    $nor: [
      { view: true },
      { action: { $in: QUIET_ACTIONS } },
      { permission: { $in: ['self', 'always'] } },
    ],
  };
}

const MAX_NOTE = 140;
const clip = (text) => {
  const value = String(text ?? '').trim();
  return value.length > MAX_NOTE ? `${value.slice(0, MAX_NOTE)}…` : value;
};

const changeOf = (entry, field) => (entry.changes || []).find((change) => change.field === field);
const detailOf = (entry, key) => (entry.details || []).find((detail) => detail.key === key);
const valueOf = (entry, field, key = field) => changeOf(entry, field)?.to ?? detailOf(entry, key)?.value;

/** "ل" + "السائق" = "للسائق". */
function withLam(noun) {
  return noun.startsWith('ال') ? `ل${noun.slice(1)}` : `لـ${noun}`;
}

/**
 * The record a line is about, named the way a sentence needs it:
 * { key, type, noun: 'السائق أحمد علي (62014)', label }. A line about no
 * record (a setting, the whole platform) is about its own action.
 */
function subjectOf(entry) {
  const kind = String(entry.target?.kind || '');
  const id = String(entry.target?.id || '');
  const label = String(entry.target?.label || '').trim();
  // Older lines kept a bare "#1c7d5828" when the record was gone.
  const named = label && !/^#[a-z0-9-]{4,}$/i.test(label) && !/^[a-f0-9]{24}$/i.test(label);
  if (!kind || !id) {
    return { key: `topic:${entry.action || ''}`, type: 'topic', noun: '', label: String(entry.action || '') };
  }
  const type = ACCOUNT_KINDS.has(kind) ? 'account' : kind;
  let noun = '';
  if (named) {
    if (type === 'account') {
      const match = label.match(/^(سائق|زبون|مستخدم|زائر):\s*(.+)$/);
      if (match?.[1] === 'زائر') noun = `الزائر ${match[2]} (بدون حساب)`;
      else if (match) noun = `${match[1] === 'سائق' ? 'السائق' : match[1] === 'زبون' ? 'الزبون' : 'المستخدم'} ${match[2]}`;
      else noun = `${kind === 'driver' ? 'السائق' : 'الحساب'} ${label}`;
    } else if (type === 'order') {
      noun = label.replace(/^طلب/, 'الطلب');
    } else if (type === 'ad') {
      noun = label.startsWith('إعلان: ') ? `الإعلان «${label.slice('إعلان: '.length)}»` : label.replace(/^إعلان/, 'الإعلان');
    } else if (type === 'report') {
      noun = label.replace(/^بلاغ/, 'البلاغ');
    } else if (type === 'feedback') {
      noun = label.replace(/^اقتراح/, 'الاقتراح');
    } else if (type === 'staff') {
      noun = `الموظف ${label}`;
    } else if (type === 'invoice') {
      noun = `الفاتورة ${label}`;
    } else {
      noun = label;
    }
  } else if (type === 'account') {
    // A guest's conversation from «تواصل معنا» (no account).
    if (id.startsWith('contact:')) noun = 'زائر (بدون حساب)';
    else noun = kind === 'driver' ? 'السائق' : 'المستخدم';
  }
  return { key: id, type, noun, label: noun || label };
}

/** "حذف سائق" about the driver Ahmad: "حذف السائق أحمد علي (62014)". */
function actionOn(action, subject) {
  if (!subject.noun) return action;
  const words = SUBJECTS[subject.type]?.words || [];
  for (const word of words) {
    if (action.endsWith(` ${word}`)) return `${action.slice(0, -word.length - 1)} ${subject.noun}`;
  }
  return `${action}: ${subject.noun}`;
}

const isYes = (value) => value === 'نعم' || value === 'true' || value === true;

function money(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  // Lines written before 2026-12-23 hold «38 شيكل».
  const amount = Number(text.replace(/شيكل|₪|,/g, ''));
  return Number.isFinite(amount) ? `${amount.toFixed(2)} ₪` : text;
}

// Route names that hide which of two things happened, or leave out the one
// fact that matters. Each returns { what, note, icon } or null (then the
// line reads as its route name).
const EXACT = {
  'تجميد أو تفعيل سائق': freezeOrActivate,
  'تجميد أو تفعيل مستخدم': freezeOrActivate,
  'تغيير توفر سائق': (entry, subject) => {
    const on = valueOf(entry, 'isAvailable', 'available');
    if (on === undefined) return null;
    return isYes(on)
      ? { what: `تشغيل استقبال الطلبات عند ${subject.noun || 'السائق'}`, icon: 'toggle-on' }
      : { what: `إيقاف استقبال الطلبات عند ${subject.noun || 'السائق'}`, icon: 'toggle-off' };
  },
  'تغيير شارة توثيق سائق': verifiedBadge,
  'تغيير شارة توثيق مستخدم': verifiedBadge,
  'تسجيل دفع مستحقات سائق': (entry, subject) => ({
    what: `تسجيل دفع مستحقات ${subject.noun || 'سائق'}`,
    note: [
      detailOf(entry, 'amount') && `المبلغ: ${money(detailOf(entry, 'amount').value)}`,
      detailOf(entry, 'payVia')?.value,
    ].filter(Boolean).join(' · '),
    icon: 'money-bill-wave',
  }),
  // The server's answer says from what to what, or until when.
  'تغيير رقم وطريقة الدفع': asAnswered,
  'تسجيل مصروف أو سحب أو زيادة': asAnswered,
  'تعديل مصروف أو سحب أو زيادة': asAnswered,
  'إلغاء مصروف أو سحب أو زيادة': asAnswered,
  'إرجاع مصروف أو سحب أو زيادة': asAnswered,
  'تغيير حصص الشركاء': asAnswered,
  'إضافة مندوب': asAnswered,
  'تعديل مندوب': asAnswered,
  'توقيف مندوب': asAnswered,
  'تشغيل مندوب': asAnswered,
  'تجديد رابط مندوب': asAnswered,
  'إضافة حساب لمندوب': asAnswered,
  'شيل حساب عن مندوب': asAnswered,
  'تسجيل دفعة لمندوب': asAnswered,
  'التراجع عن دفعة لمندوب': asAnswered,
  'إصدار فاتورة لمندوب': asAnswered,
  'تغيير محافظة سائق': asAnswered,
  'تغيير محافظة متجر': asAnswered,
  'تعديل مصروف كل شهر': asAnswered,
  'وقف مصروف كل شهر': asAnswered,
  'تسكير شهر بحساب المصاري': asAnswered,
  'فتح شهر مسكّر بحساب المصاري': asAnswered,
  'تنزيل حساب المصاري إكسل': withPeriod,
  'طباعة حساب المصاري': withPeriod,
  'تغيير أقل سعر توصيل وأزرار الأسعار': asAnswered,
  'تغيير الأيام المجانية للجداد': asAnswered,
  'تغيير عدد مرات الرفض قبل التجميد': asAnswered,
  'تغيير مهل طلبات المتاجر': asAnswered,
  'تغيير دوام الدعم': asAnswered,
  'تغيير مهل الطلب': asAnswered,
  'إضافة قالب صلاحيات': asAnswered,
  'تغيير دوام موظف باللوحة': asAnswered,
  'تغيير تنبيهات حساب باللوحة': asAnswered,
  'تسجيل خروج جهاز من اللوحة': asAnswered,
  'تسجيل خروج كل الأجهزة من اللوحة': asAnswered,
  'تغيير قالب صلاحيات': asAnswered,
  'حذف قالب صلاحيات': asAnswered,
  'تغيير شو بده موافقة المدير': asAnswered,
  'ترجيع قائمة الموافقات للعادي': asAnswered,
  'استثناء موظف من موافقة المدير': asAnswered,
  'تغيير متى الطلب بيعتبر طوّل': asAnswered,
  'تغيير حد «لا أستطيع التوصيل»': asAnswered,
  'وقف أو تشغيل ميزة بالتطبيق': asAnswered,
  'تعليم عطل إنه انحلّ': asAnswered,
  'إعادة إرسال بريد ما وصل': asAnswered,
  'طلب موافقة الكل على الشروط': asAnswered,
  'وقف طلب الموافقة على الشروط': asAnswered,
  'تأجيل تجميد سائق أو إلغاء التأجيل': asAnswered,
  'تأجيل تجميد متجر أو إلغاء التأجيل': asAnswered,
  'تغيير مدة تجميد سائق': asAnswered,
  'تغيير مدة تجميد مستخدم': asAnswered,
  'تغيير مدة تجميد متجر': asAnswered,
  'تغيير تاريخ انتهاء رخصة سائق': asAnswered,
  'منع سائق من المحادثة أو إرجاعها': oneThing,
  'منع سائق من التقييم أو إرجاعه': oneThing,
  'منع زبون من المحادثة أو إرجاعها': oneThing,
  'منع زبون من التقييم أو إرجاعه': oneThing,
  'منع متجر من المحادثة أو إرجاعها': oneThing,
  'منع متجر من التقييم أو إرجاعه': oneThing,
  'تصفير عمولة سائق': (entry, subject) => ({
    what: `تصفير عمولة ${subject.noun || 'سائق'}`,
    note: detailOf(entry, 'amount') ? `المبلغ: ${money(detailOf(entry, 'amount').value)}` : '',
    icon: 'rotate-left',
  }),
  'تشغيل أو إيقاف وضع الصيانة': (entry) => onOrOff(entry, 'وضع الصيانة'),
  'وقف أو تشغيل المتاجر مؤقتاً': (entry) => pausedOrBack(entry, 'المتاجر في التطبيق'),
  'وقف أو تشغيل الطلبات الجديدة مؤقتاً': (entry) => pausedOrBack(entry, 'الطلبات الجديدة'),
  'وقف أو تشغيل نوع طلبات': (entry) => saidByServer(entry, '', 'circle-pause'),
  'وقف الطلبات في محافظة أو قرية': (entry) => saidByServer(entry, '', 'ban'),
  'فتح الطلبات في محافظة أو قرية': (entry) => saidByServer(entry, '', 'toggle-on'),
  'تغيير موعد رمز الاستلام': (entry) => saidByServer(entry, 'موعد رمز الاستلام: ', 'clock'),
  'إضافة قرية أو مدينة': (entry) => placeNamed(entry, 'إضافة'),
  'تصليح اسم قرية أو مدينة': (entry) => placeNamed(entry, 'تصليح اسم'),
  'تشغيل أو إيقاف المتاجر في التطبيق': (entry) => onOrOff(entry, 'المتاجر في التطبيق'),
  // The server's answer names the driver and the amount (routes/adminCommissions.js).
  'التراجع عن دفع أو تصفير': (entry) => {
    const message = String(entry.message || '');
    if (entry.success === false || entry.denied || !message.startsWith('تم التراجع عن ')) return null;
    return { what: message.slice('تم '.length), icon: 'rotate-left' };
  },
  'تجميد أو تفعيل متجر': freezeOrActivate,
  'تثبيت متجر أول القائمة': pinned,
  'إلغاء تثبيت متجر أول القائمة': pinned,
  'منع متجر من طلب سائق مباشرة': directOrders('منع', 'من طلب', 'ban'),
  'السماح لمتجر بطلب سائق مباشرة': directOrders('السماح ل', 'بطلب', 'truck'),
  'إخفاء أو إرجاع تقييم متجر': ratingHidden,
  'إخفاء أو إرجاع تقييم سائق': ratingHidden,
  'إخفاء أو إرجاع تقييم زبون': ratingHidden,
  'إضافة صنف لمتجر': storeItem('إضافة', 'plus', 'لأصناف'),
  'تعديل صنف لمتجر': storeItem('تعديل', 'pen'),
  'تغيير صنف لمتجر إلى «نفد» أو «متوفر»': storeItem('تغيير حالة', 'pen'),
  'حذف صنف لمتجر': storeItem('حذف', 'trash'),
  'إضافة صورة لصنف متجر': storeItem('إضافة صورة إلى', 'plus'),
  'حذف صورة لصنف متجر': storeItem('حذف صورة', 'trash'),
  'تغيير الصورة الرئيسية لصنف متجر': storeItem('تغيير الصورة الرئيسية لـ', 'pen'),
  'تشغيل أو إيقاف إعلان': (entry, subject) => {
    const on = valueOf(entry, 'isActive');
    if (on === undefined) return null;
    const ad = subject.noun || 'الإعلان';
    return isYes(on) ? { what: `تشغيل ${ad}`, icon: 'toggle-on' } : { what: `إيقاف ${ad}`, icon: 'toggle-off' };
  },
  'قبول طلب متجر بدل المتجر': forStore('قبول', 'check'),
  'رفض طلب متجر بدل المتجر': forStore('رفض', 'xmark'),
  'تجهيز طلب متجر بدل المتجر': forStore('كبس «جاهز» على', 'box'),
  'تعيين سائق لطلب': (entry, subject) => {
    const driver = changeOf(entry, 'providerId');
    if (!driver || entry.success === false) return null;
    const replaced = driver.from && driver.from !== '—' ? `بدل ${driver.from}` : '';
    return {
      what: `تعيين ${driver.to} ${withLam(subject.noun || 'الطلب')}`,
      note: [replaced, reasonNote(entry)].filter(Boolean).join('، '),
      icon: 'user-plus',
    };
  },
  'شيل السائق عن طلب': (entry, subject) => {
    const driver = changeOf(entry, 'providerId');
    if (!driver || entry.success === false) return null;
    return { what: `شيل ${driver.from} عن ${subject.noun || 'الطلب'}`, note: reasonNote(entry), icon: 'user-minus' };
  },
  'تغيير عمولة المنصة': (entry) => {
    const value = detailOf(entry, 'value')?.value;
    if (value === undefined) return null;
    const type = detailOf(entry, 'type')?.value;
    return {
      what: `تغيير عمولة المنصة إلى ${type === 'percent' ? `${value}%` : `${money(value)} لكل طلب`}`,
      icon: 'percent',
    };
  },
};

/** "وقف المتاجر في التطبيق" or "تشغيل ...", from what was sent. */
function pausedOrBack(entry, thing) {
  const paused = valueOf(entry, 'paused');
  if (paused === undefined) return null;
  return isYes(paused)
    ? { what: `وقف ${thing}`, icon: 'toggle-off' }
    : { what: `تشغيل ${thing}`, icon: 'toggle-on' };
}

/** The first sentence of the server's answer: it names the place, or the new day. */
function saidByServer(entry, prefix, icon) {
  const said = String(entry.message || '').split(/\.(?:\s|$)/)[0];
  if (!said || entry.success === false || entry.denied) return null;
  return { what: `${prefix}${said}`, icon };
}

/** The place's name and its governorate, from what was sent. */
function placeNamed(entry, done) {
  const name = detailOf(entry, 'name')?.value;
  if (!name) return null;
  const governorate = detailOf(entry, 'governorate')?.value;
  return { what: `${done} قرية أو مدينة: «${name}»`, note: governorate ? `المحافظة: ${governorate}` : '', icon: 'map-location-dot' };
}

function reasonNote(entry) {
  const reason = detailOf(entry, 'reason')?.value;
  return reason ? `السبب: ${clip(reason)}` : '';
}

/** "تثبيت متجر الزيتون أول القائمة", with its last day, or its end. */
function pinned(entry, subject) {
  const until = changeOf(entry, 'pin');
  if (!until || !subject.label) return null;
  const store = subject.label.replace(/^متجر: /, 'متجر ');
  const before = /\d/.test(until.from) ? `كان لحد ${until.from}` : '';
  if (!/\d/.test(until.to)) return { what: `إلغاء تثبيت ${store} أول القائمة`, note: before, icon: 'rotate-left' };
  return { what: `تثبيت ${store} أول القائمة`, note: `لحد ${until.to}${before && ` (${before})`}`, icon: 'thumbtack' };
}

/** "منع متجر الزيتون من طلب سائق مباشرة", with why; or allowing it. */
function directOrders(verb, rest, icon) {
  return (entry, subject) => {
    if (!subject.label) return null;
    const store = subject.label.replace(/^متجر: /, 'متجر ');
    return { what: `${verb}${verb.endsWith('ل') ? '' : ' '}${store} ${rest} سائق مباشرة`, note: reasonNote(entry), icon };
  };
}

/** "إخفاء تقييم 1 من 5 للسائق أحمد", with its order and why. */
function ratingHidden(entry, subject) {
  const change = changeOf(entry, 'ratingHidden');
  if (!change || !subject.noun) return null;
  const hides = change.to === 'مخفي';
  return {
    what: `${hides ? 'إخفاء' : 'إرجاع'} تقييم ${detailOf(entry, 'stars')?.value || ''} ${withLam(subject.noun.replace(/^متجر: /, 'متجر '))}`,
    note: [`الطلب ${detailOf(entry, 'orderNumber')?.value || ''}`, reasonNote(entry)].filter(Boolean).join('، '),
    icon: hides ? 'eye-slash' : 'rotate-left',
  };
}

/** The store's step done for it (services/storeOrderByTeam.js), on which order. */
function forStore(verb, icon) {
  return (entry) => {
    const store = detailOf(entry, 'storeName')?.value;
    if (!store) return null;
    const price = detailOf(entry, 'goodsPrice')?.value;
    return {
      what: `${verb} طلب ${entry.target?.label || ''} بدل متجر ${store}`,
      note: price ? `ثمن البضاعة: ${money(price)}` : reasonNote(entry),
      icon,
    };
  };
}

/** The file or the print of a period of «حساب المصاري»: which one. */
function withPeriod(entry) {
  const period = detailOf(entry, 'period')?.value;
  return period ? { what: `${entry.action} — ${period}`, icon: 'file-arrow-down' } : null;
}

/** The line as the server answered it: «تأجّل تجميد السائق أحمد لحد …». */
function asAnswered(entry) {
  const message = String(entry.message || '');
  if (entry.success === false || entry.denied || !message) return null;
  return { what: message.replace(/\.$/, ''), icon: entry.action.startsWith('تأجيل') ? 'hourglass-half' : 'pen' };
}

/** «منع السائق أحمد (62014) من المحادثة», until when and why (services/accountAccessRoutes.js). */
function oneThing(entry, subject) {
  const change = (entry.changes || []).find((item) => String(item.field).startsWith('stop.'));
  if (!change || !subject.noun) return null;
  const who = subject.noun.replace(/^متجر: /, 'متجر ');
  if (change.to === 'مسموح') {
    return { what: `إرجاع ${change.label} ${withLam(who)}`, note: `كان ${change.from}`, icon: 'rotate-left' };
  }
  return { what: `منع ${who} من ${change.label}`, note: [change.to, reasonNote(entry)].filter(Boolean).join('، '), icon: 'ban' };
}

/** An item of a store (routes/adminStoreItems.js): «كعك» at «مخبز الأمل». */
function storeItem(verb, icon, where = 'من أصناف') {
  return (entry, subject) => {
    const name = detailOf(entry, 'itemName')?.value;
    if (!name || !subject.label) return null;
    return {
      what: `${verb} «${name}» ${where} ${subject.label.replace(/^متجر: /, 'متجر ')}`,
      note: changesNote(entry.changes || []),
      icon,
    };
  };
}

/** "تشغيل وضع الصيانة" or "إيقاف وضع الصيانة", from what was sent. */
function onOrOff(entry, thing) {
  const on = valueOf(entry, 'enabled');
  if (on === undefined) return null;
  return isYes(on)
    ? { what: `تشغيل ${thing}`, icon: 'toggle-on' }
    : { what: `إيقاف ${thing}`, icon: 'toggle-off' };
}

function freezeOrActivate(entry, subject) {
  const status = valueOf(entry, 'status');
  if (status === undefined) return null;
  const who = subject.noun || 'الحساب';
  const account = who.startsWith('ال') ? `حساب ${who}` : who;
  if (status === 'نشط' || status === 'active') {
    const reason = changeOf(entry, 'freezeReason')?.from;
    return {
      what: `تفعيل ${account}`,
      note: reason && reason !== '—' ? `كان مجمّداً بسبب: ${reason}` : '',
      icon: 'lock-open',
    };
  }
  const reason = valueOf(entry, 'freezeReason', 'reason');
  const until = changeOf(entry, 'frozenUntil')?.to;
  return {
    what: `تجميد ${account}`,
    note: [
      reason && reason !== '—' ? `السبب: ${reason}` : '',
      until && until !== '—' ? `لحد ${until}` : '',
    ].filter(Boolean).join('، '),
    icon: 'lock',
  };
}

function verifiedBadge(entry, subject) {
  const on = valueOf(entry, 'accountVerified', 'verified');
  if (on === undefined) return null;
  const who = subject.noun || 'الحساب';
  return isYes(on)
    ? { what: `منح شارة التوثيق ${withLam(who)}`, icon: 'circle-check' }
    : { what: `إزالة شارة التوثيق عن ${who}`, icon: 'circle-xmark' };
}

function iconFor(action) {
  if (/^(حذف|مسح|سحب)/.test(action)) return 'trash';
  if (/^(إضافة|إنشاء|رفع)/.test(action)) return 'plus';
  if (/^(تعديل|تغيير)/.test(action)) return 'pen';
  if (/^(فتح|عرض|قراءة|معاينة|البحث)/.test(action)) return 'eye';
  if (/^رد/.test(action)) return 'reply';
  if (/^(إلغاء|رفض)/.test(action)) return 'xmark';
  if (/^(قبول|الموافقة|إكمال)/.test(action)) return 'check';
  if (/^محاولة دخول|^إيقاف الدخول/.test(action)) return 'triangle-exclamation';
  if (/دخول|خروج/.test(action)) return 'right-to-bracket';
  if (/كلمة المرور|المصادقة/.test(action)) return 'key';
  return 'circle-dot';
}

/** "الهاتف: 0599888777 (كان 0599123456)", at most two. */
function changesNote(changes) {
  const readable = changes.filter((change) => change.label && change.field !== '');
  if (!readable.length) return '';
  const shown = readable.slice(0, 2).map((change) => {
    const before = change.from && change.from !== '—' ? ` (كان ${change.from})` : '';
    return `${change.label}: ${change.to}${before}`;
  });
  const more = readable.length - shown.length;
  return clip(`${shown.join('، ')}${more > 0 ? `، و${more} ${more === 1 ? 'تغيير آخر' : 'تغييرات أخرى'}` : ''}`);
}

// What was sent, kept next to what changed: the rest is either in the
// changes or was sent unchanged.
const KEPT_WITH_CHANGES = new Set(['amount', 'reply', 'text', 'message', 'content', 'body', 'governorateReason', 'leftRep']);
const DETAIL_FIELDS = { reason: 'freezeReason', day: 'licenseExpiresOn', available: 'isAvailable', verified: 'accountVerified' };

/** The details worth showing under the changes (keys kept). */
function detailsBesideChanges(entry) {
  const details = entry.details || [];
  const changes = entry.changes || [];
  if (!changes.length) return details;
  const changed = new Set(changes.map((change) => change.field));
  return details.filter((detail) => {
    const field = DETAIL_FIELDS[detail.key] || detail.key;
    if (changed.has(field)) return false;
    return KEPT_WITH_CHANGES.has(detail.key) || (detail.key === 'reason' && !changed.has('freezeReason'));
  });
}

const ARABIC = /[؀-ۿ]/;

/**
 * The line as the owner reads it:
 * - headline: the exact action on the exact record;
 * - note: the fact that matters (reason, amount, why it failed, what it
 *   lacked, what changed);
 * - icon, tone ('ok', 'failed', 'denied', 'view') and subject (for the
 *   "حسب الحساب" view).
 */
function describeActivity(entry, { needs = '' } = {}) {
  const action = String(entry.action || 'عملية غير معروفة');
  const subject = subjectOf(entry);
  const exact = EXACT[action] ? EXACT[action](entry, subject) : null;
  const what = exact?.what || actionOn(action, subject);
  const tone = entry.denied ? 'denied' : entry.success === false ? 'failed' : entry.view ? 'view' : 'ok';
  let note = exact?.note || '';
  const message = String(entry.message || '');
  // Sent to the owner, who has not answered yet (services/permissionRequests.js).
  const asked = entry.statusCode === 202 && tone === 'ok';
  if (asked) {
    note = clip(message);
  } else if (tone === 'denied') {
    note = needs ? `ليس لديه صلاحية: ${needs}` : 'هذا للمدير فقط';
  } else if (tone === 'failed') {
    note = message && ARABIC.test(message) ? `السبب: ${clip(message)}` : 'لم ينجح';
  } else if (!note && !exact && !/^(إنشاء|إضافة)/.test(action)) {
    // An exact sentence already says what changed ("تجميد حساب …"), and
    // a new record has no "before".
    note = changesNote(entry.changes || []);
    if (!note) {
      const sent = detailsBesideChanges(entry).find((detail) => ARABIC.test(String(detail.label || '')) && detail.value);
      if (sent && KEPT_WITH_CHANGES.has(sent.key)) note = clip(`${sent.label}: ${sent.value}`);
    }
  }
  return {
    headline: asked ? `طلب موافقة المدير: ${what}` : tone === 'denied' ? `حاول: ${what}` : tone === 'failed' ? `${what} — لم ينجح` : what,
    note,
    icon: asked ? 'hand' : tone === 'denied' ? 'ban' : exact?.icon || iconFor(action),
    tone,
    subject: { key: subject.key, type: subject.type, label: subject.label },
  };
}

module.exports = {
  QUIET_ACTIONS,
  SUBJECT_TYPES,
  describeActivity,
  detailsBesideChanges,
  notQuietFilter,
  subjectOf,
};
