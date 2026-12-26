// The staff activity log: what each dashboard account did, on which record,
// and the record's fields before and after. Written for every change made
// from the dashboard (and a few sensitive reads), never throws.
const mongoose = require('mongoose');
const StaffActivity = require('../models/StaffActivity');
const { formatDateTime, palestineMoment } = require('./displayTime');
const { permissionLabel } = require('./permissionVersions');
const { describeActivity, detailsBesideChanges } = require('./activitySentence');
const { PAY_VIA_LABELS } = require('./paymentMethods');
const { wholePlatform } = require('./placeScope');

const MODELS = {
  driver: 'User',
  user: 'User',
  account: 'User',
  order: 'Order',
  ad: 'Ad',
  broadcast: 'BroadcastMessage',
  scheduledBroadcast: 'ScheduledBroadcast',
  report: 'Report',
  feedback: 'Feedback',
  deletionRequest: 'AccountDeletionRequest',
  deletedAccount: 'DeletedAccount',
  pendingProvider: 'PendingProvider',
  pendingStore: 'PendingStore',
  refusedSignup: 'RejectedSignup',
  storeSection: 'StoreSection',
  store: 'Store',
  storeOrder: 'StoreOrder',
  staff: 'Admin',
  invoice: 'DriverInvoice',
  rep: 'FieldRep',
};

// Shown as "changed" only, never with their values.
const SECRET_FIELDS = new Set([
  'password',
  'adminTotpSecret',
  'adminTotpRecoveryCodeHashes',
  'adminTotpLastStep',
  'googleId',
  'appleId',
  // A rep's private link (models/FieldRep.js).
  'linkToken',
  // A store order's codes: for the store and its driver only.
  'handoverCode',
  'returnCode',
]);

// Bookkeeping that is not a change anyone made on purpose.
const IGNORED_FIELDS = new Set([
  '_id',
  '__v',
  'createdAt',
  'updatedAt',
  'sessionVersion',
  'permissionsVersion',
  'signedIn',
  'signedOutBefore',
  'lastLoginAt',
  'providerDocuments',
  'lastLatitude',
  'lastLongitude',
  'lastLocationUpdate',
  'lastLocationMocked',
  'fakePlace',
  'currentGovernorate',
  'currentGovernorateAt',
  // Told in their own words by their routes (services/accountAccessRoutes.js),
  // and a note the server makes on its own (services/pushResults.js).
  'partialStops',
  'badgeTicks',
  'outsideBan',
  'papersDue',
  'papersNewAt',
  'papersAppAt',
  'papersFormAt',
  'papersSent',
  'signedOutAt',
  'signedOutByName',
  'pushDroppedAt',
  // Which licence notice was sent, and whether the bell still shows it.
  'licenseNoticeStage',
  'licenseNoticeOpen',
  'offerSequence',
  'offerCooldownUntil',
  'frequentItems',
  'messages',
  'images',
  'replies',
  // Who changed or took back a group message and when: the line itself.
  'textVersion',
  'editedAt',
  'editedByName',
  'withdrawnAt',
  'withdrawnByName',
  // A scheduled message: who answers for it is who made the change.
  'version',
  'responsibleId',
  'responsibleName',
  'ownerApproved',
  'messageId',
  'closedAt',
  'problemSeenAt',
  'expireAt',
  // Which app a store's phones run (services/storePickup.js): stamped by the
  // store's own requests, and it holds the phones' keyed hashes, which stay
  // in the store's record only.
  'pickupApp',
  // The same for «بوصّلها أنا» (2026-12-25).
  'ownDeliveryApp',
]);

const FIELD_LABELS = {
  fullName: 'الاسم',
  note: 'الملاحظة',
  name: 'الاسم',
  email: 'البريد الإلكتروني',
  phone: 'الهاتف',
  phoneNumbers: 'أرقام الهاتف',
  area: 'المنطقة',
  governorate: 'المحافظة',
  governorateLevel: 'استقبال طلبات المحافظة كاملة',
  publicId: 'رقم الحساب',
  status: 'الحالة',
  serviceTypes: 'أنواع الخدمة',
  licenseType: 'نوع الرخصة',
  licenseNotAvailable: 'لا توجد رخصة',
  vehiclePlate: 'رقم المركبة',
  vehicleType: 'نوع المركبة',
  vehicleKind: 'نوع المركبة المطلوبة',
  isAvailable: 'متاح لاستقبال الطلبات',
  password: 'كلمة المرور',
  commissionPaid: 'العمولة المدفوعة',
  commissionPaidAt: 'آخر دفع للعمولة',
  commissionResetAt: 'آخر تصفير للعمولة',
  commissionAdjustment: 'تعديل يدوي على المستحق',
  commissionDue: 'العمولة المستحقة',
  commissionBilling: 'التحصيل الدوري',
  blockedUntil: 'موقوف حتى',
  freezeReason: 'سبب التجميد',
  frozenByStaffAt: 'تاريخ التجميد',
  frozenUntil: 'التجميد لحد',
  frozenByName: 'مين جمّده',
  licenseExpiresOn: 'تاريخ انتهاء الرخصة',
  directOrdersBlock: 'طلب سائق مباشرة',
  deleted: 'محذوف',
  deletedAt: 'تاريخ الحذف',
  accountVerified: 'شارة الحساب الموثّق',
  accountVerifiedAt: 'تاريخ التوثيق',
  verified: 'تم التحقق',
  crossGovernorateOptIn: 'استقبال طلبات من محافظات أخرى',
  role: 'نوع الحساب',
  // Orders
  providerId: 'السائق',
  customerId: 'الزبون',
  price: 'السعر',
  platformCommission: 'عمولة المنصة',
  providerEarning: 'ربح السائق',
  estimatedTime: 'الوقت المقدّر',
  acceptedAt: 'وقت القبول',
  completedAt: 'وقت الإكمال',
  offerSuspendedUntil: 'موقوف حتى',
  offerWindowExpiredAt: 'انتهاء مدة العروض',
  description: 'الوصف',
  location: 'مكان التسليم',
  pickup: 'مكان الاستلام',
  shopName: 'المحل',
  details: 'تفاصيل الطلب',
  cartNote: 'ملاحظة السلة',
  storeItems: 'أصناف الطلبية',
  sentWider: 'مبعوث لكل سائقين المحافظة',
  dropoff: 'مكان التسليم على الخريطة',
  pickupPoint: 'مكان الاستلام على الخريطة',
  showReason: 'السبب ظهر لأصحاب العلاقة',
  force: 'كمّل بعد التنبيه',
  type: 'النوع',
  kind: 'نوع الوثيقة',
  // Ads
  title: 'العنوان',
  body: 'النص',
  audience: 'الجمهور',
  governorates: 'المحافظات',
  isActive: 'مفعّل',
  startsAt: 'يبدأ',
  endsAt: 'ينتهي',
  showCountdown: 'إظهار العدّاد',
  link: 'الرابط',
  sortOrder: 'الترتيب',
  // Group messages, sent and scheduled.
  image: 'الصورة',
  buttonLabel: 'كلام الزر',
  removePicture: 'شيل الصورة',
  sendAt: 'موعد الإرسال',
  state: 'الحالة',
  // Reports, feedback, requests
  category: 'التصنيف',
  content: 'المحتوى',
  message: 'الرسالة',
  readAt: 'وقت القراءة',
  implemented: 'منفّذ',
  implementedAt: 'وقت التنفيذ',
  approvedAt: 'وقت الموافقة',
  clearedFromProfileAt: 'مُسح من الملف',
  // Staff accounts
  permissions: 'الصلاحيات',
  mustChangePassword: 'يجب تغيير كلمة المرور',
  frozenAt: 'وقت التجميد',
  isOwner: 'مالك',
  timeFormat: 'طريقة عرض الوقت',
  adminTotpEnabled: 'المصادقة الثنائية',
  originalEmail: 'البريد قبل الحذف',
  // Request fields
  reason: 'السبب',
  // «غيّر المحافظة» (services/governorateChanges.js).
  governorateReason: 'سبب تغيير المحافظة',
  leaveRep: 'بيبطّل تابع للمندوب',
  text: 'النص',
  reply: 'الرد',
  newPassword: 'كلمة المرور الجديدة',
  cycleDays: 'أيام الدورة',
  enabled: 'مفعّل',
  // The arrows of the sections page (routes/adminStoreSectionOrder.js).
  rankNow: 'ترتيبه هلأ',
  rankNew: 'ترتيبه الجديد',
  rankPast: 'بيتبدّل مع قسم',
  // A stopped part of the app, and the places list.
  paused: 'موقوف',
  // One thing stopped for one person (services/accountStops.js).
  stopped: 'ممنوع',
  // What the staff member's screen showed, so an old one changes nothing.
  seen: 'آخر حالة كانت على الشاشة',
  place: 'القرية أو المدينة',
  areas: 'القرى والمدن',
  seenName: 'الاسم قبل',
  englishName: 'الاسم بالإنجليزي',
  // The last day of the old driver apps.
  action: 'الإجراء',
  day: 'اليوم',
  tell: 'إشعار للسائقين',
  commissionType: 'نوع العمولة',
  commissionValue: 'قيمة العمولة',
  // A payment recorded by hand (services/paymentMethods.js), and a put-off freeze.
  payVia: 'كيف وصلت الدفعة',
  days: 'عدد الأيام',
  graceDays: 'أيام لدفع الباقي',
  // The company's tax details on invoices (services/companyDetails.js).
  companyName: 'اسم الشركة',
  companyDealerNumber: 'رقم المشتغل المرخص',
  companyAddress: 'عنوان الشركة',
  companyPhone: 'هاتف الفاتورة',
  companyNote: 'ملاحظة الفاتورة',
  companyShowLogo: 'شعار سويفورا على الفاتورة',
  // Money given back to a customer (services/customerRefunds.js), an account
  // left out of the insurance, and how long a payment code works.
  tellCustomer: 'إشعار للزبون',
  exempt: 'مستثنى من التأمين',
  hours: 'عدد الساعات',
  // An item of a store (routes/adminStoreItems.js).
  itemName: 'الصنف',
  categoryName: 'القسم',
  unit: 'وحدة البيع',
  sellBy: 'طريقة البيع',
  optionGroups: 'الخيارات',
};

const VALUE_LABELS = {
  // نوع المركبة (services/vehicleMatch.js).
  ...require('./vehicleMatch').VEHICLE_TYPE_LABELS,
  postpone: 'تأجيل',
  stop: 'إيقاف',
  start: 'تشغيل',
  active: 'نشط',
  inactive: 'مجمّد',
  blocked: 'مجمّد',
  pending: 'قيد الانتظار',
  offered: 'وصلته عروض',
  accepted: 'مقبول',
  fulfilling: 'قيد التوصيل',
  completed: 'مكتمل',
  cancelled: 'ملغي',
  expired: 'منتهي',
  provider: 'سائق',
  customer: 'زبون',
  // Commission plans (driver and store billing).
  per_order: 'عمولة لكل طلب',
  commission: 'عمولة لكل طلب',
  subscription: 'اشتراك شهري',
  none: 'بلا رسوم',
  percent: 'نسبة مئوية',
  fixed: 'مبلغ ثابت',
  // Yes / no sent as text by a form (the owner, 2026-12-21: «true» and
  // «false» meant nothing to him).
  true: 'نعم',
  false: 'لا',
  // A store item's state and how it is sold.
  available: 'متوفر',
  sold_out: 'نفد',
  hidden: 'مخفي',
  piece: 'بالحبة',
  weight: 'بالوزن',
  // An ad's audience.
  all: 'الكل',
  customers: 'الزبائن',
  providers: 'السائقين',
  stores: 'أصحاب المتاجر',
  waiting: 'بتستنى موعدها',
  missed: 'ما انبعتت',
  verified: 'الموثّقين',
  unverified: 'غير الموثّقين',
  // Requests and reports.
  approved: 'تمت الموافقة',
  declined: 'مرفوض',
  rejected: 'مرفوض',
  'in-review': 'قيد المراجعة',
  'in-progress': 'قيد المعالجة',
  resolved: 'تم الحل',
  // Driver document kinds (services/providerDocumentStorage.js).
  driver_license: 'رخصة القيادة',
  identity_document: 'الهوية الشخصية',
  vehicle_license: 'رخصة المركبة',
  personal_photo: 'صورة شخصية',
  other: 'أخرى',
};

const MAX_TEXT = 300;

function clip(text) {
  const value = String(text ?? '');
  return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
}

function display(value, field) {
  if (value === undefined || value === null || value === '') return '—';
  if (value instanceof Date) return formatDateTime(value, '24h');
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  if (typeof value === 'number') return String(value);
  if (mongoose.isValidObjectId(value) && typeof value === 'object') return String(value);
  if (field === 'permissions' && Array.isArray(value)) {
    return clip(value.map((key) => permissionLabel(key) || key).join('، ')) || '—';
  }
  if (field === 'phoneNumbers' && Array.isArray(value)) {
    return clip(value.map((phone) => phone?.number || '').filter(Boolean).join('، ')) || '—';
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    if (value.every((item) => item === null || typeof item !== 'object')) {
      return clip(value.map((item) => VALUE_LABELS[item] || item).join('، '));
    }
    return clip(JSON.stringify(value));
  }
  // Without its empty parts, which read as «—» anyway: a longer one is cut,
  // and then nobody can read which part changed.
  if (typeof value === 'object') return clip(JSON.stringify(value, (key, part) => part ?? undefined));
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) {
    // Without a zone it is what a form sent: Palestine's clock.
    const date = palestineMoment(text) || new Date(text);
    if (!Number.isNaN(date.getTime())) return formatDateTime(date, '24h');
  }
  return clip(VALUE_LABELS[text] || text);
}

function comparable(value) {
  if (value === undefined || value === null || value === '') return '';
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}

// A new record: these say nothing the action does not already say.
const CREATION_SKIPPED = new Set(['role', 'timeFormat', 'isOwner']);

function emptyValue(value) {
  return value === false || value === 0 || comparable(value) === '' || (Array.isArray(value) && value.length === 0);
}

// A deleted record: what it was (who or what went), each field "حُذف".
const DELETION_FIELDS = ['fullName', 'name', 'title', 'publicId', 'email', 'phone', 'phoneNumbers',
  'role', 'status', 'governorate', 'area', 'price', 'content'];

function deletionChanges(before) {
  const changes = DELETION_FIELDS
    .filter((field) => !emptyValue(before[field]))
    .map((field) => ({ field, label: FIELD_LABELS[field] || field, from: display(before[field], field), to: 'حُذف' }));
  return changes.length ? changes : [{ field: '', label: 'السجل', from: 'موجود', to: 'حُذف' }];
}

/** The fields that differ between two snapshots of a record. */
function diffRecords(before, after) {
  if (!before && !after) return [];
  if (before && !after) return deletionChanges(before);
  const old = before || {};
  const keys = new Set([...Object.keys(old), ...Object.keys(after)]);
  const changes = [];
  for (const field of keys) {
    if (IGNORED_FIELDS.has(field)) continue;
    if (comparable(old[field]) === comparable(after[field])) continue;
    // A new record lists what it was created with, not every default.
    if (!before && (SECRET_FIELDS.has(field) || CREATION_SKIPPED.has(field) || emptyValue(after[field]))) continue;
    const label = FIELD_LABELS[field] || field;
    if (SECRET_FIELDS.has(field)) {
      if (field === 'password') changes.push({ field, label, from: '', to: 'تم التغيير' });
      continue;
    }
    changes.push({ field, label, from: before ? display(old[field], field) : '—', to: display(after[field], field) });
  }
  return changes.slice(0, 40);
}

function modelFor(kind) {
  const name = MODELS[kind];
  if (!name) return null;
  try {
    return mongoose.model(name);
  } catch {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    return require(`../models/${name}`);
  }
}

/** The record as it is now (lean), with its password hash for comparison. */
async function snapshot(kind, id) {
  const Model = modelFor(kind);
  if (!Model || !id) return null;
  // Reports are addressed by their number ("RPT-…"), not their database id.
  if (kind === 'report' && !mongoose.isValidObjectId(id)) {
    try {
      return await Model.findOne({ reportId: String(id) }).lean();
    } catch {
      return null;
    }
  }
  if (!mongoose.isValidObjectId(id)) return null;
  const selectSecrets = ['User', 'Admin', 'PendingProvider'].includes(Model.modelName)
    ? '+password'
    : '';
  try {
    const query = Model.findById(id);
    if (selectSecrets) query.select(selectSecrets);
    return await query.lean();
  } catch {
    return null;
  }
}

/**
 * A guest's conversation from «تواصل معنا» (no account): "زائر: محمد (0599…)",
 * so the log says who, not «المستخدم».
 */
async function guestLabel(id) {
  const raw = String(id || '').slice('contact:'.length);
  let guest = null;
  if (mongoose.isValidObjectId(raw)) {
    try {
      guest = await mongoose.model('ContactRequest').findById(raw).select('name phone email').lean();
    } catch {
      guest = null;
    }
  }
  if (!guest) return 'زائر: بدون حساب';
  const reach = guest.phone || guest.email;
  return `زائر: ${guest.name || 'بدون اسم'}${reach ? ` (${reach})` : ''}`;
}

/** A short name for the record ("أحمد (80012)", "طلب #1c7d5828"). */
function targetLabel(kind, record, id) {
  const short = String(id || record?._id || '').slice(-8);
  if (!record) return short ? `#${short}` : '';
  if (kind === 'pendingStore') {
    return `طلب تسجيل متجر: ${record.storeName || ''}${record.ownerName ? ` (صاحبه ${record.ownerName})` : ''}`.trim();
  }
  if (kind === 'refusedSignup') return `طلب مرفوض: ${record.storeName || record.name || record.email || ''}`.trim();
  if (kind === 'pendingProvider') return `طلب تسجيل سائق: ${record.fullName || record.email || ''}`.trim();
  if (kind === 'staff') return `${record.fullName || ''} (${record.originalEmail || record.email || ''})`;
  if (kind === 'order') return `طلب #${short}`;
  if (kind === 'invoice') return record.code || `#${short}`;
  if (kind === 'report') {
    const about = { driver: 'سائق', store: 'متجر' }[record.reportType] || 'زبون';
    // Of an account, [reporter] is its id: nothing anybody reads.
    const from = record.reporter && !mongoose.isObjectIdOrHexString(record.reporter) ? ` من ${record.reporter}` : '';
    const category = record.category ? ` (${record.category})` : '';
    return `بلاغ عن ${about}${from}${category}`;
  }
  if (kind === 'feedback') return `اقتراح من ${record.fullName || ''}`.trim();
  if (kind === 'ad') return record.title ? `إعلان: ${record.title}` : `إعلان #${short}`;
  if (kind === 'broadcast' || kind === 'scheduledBroadcast') {
    const to = { drivers: 'للسائقين', users: 'للزبائن', stores: 'للمتاجر' }[record.target] || '';
    return `رسالة جماعية${kind === 'broadcast' ? '' : ' مجدولة'} ${to}: «${record.title || ''}»`;
  }
  if (kind === 'rep') return `مندوب: ${record.name || ''}`.trim();
  if (kind === 'store') return `متجر: ${record.name || ''}`.trim();
  const name = record.fullName || record.name || record.email || '';
  const role = record.role === 'provider' ? 'سائق' : record.role === 'customer' ? 'زبون' : '';
  const publicId = record.publicId ? ` (${record.publicId})` : '';
  return `${role ? `${role}: ` : ''}${name}${publicId}`.trim() || `#${short}`;
}

// Never shown: secrets, and the browser's notification address and keys
// (meaningless to a person), and what the screen showed before a press.
const HIDDEN_DETAIL = /^seen(Status|VehicleType)?$|^submission$|pass|token|secret|otp|csrf|twofactor|recovery|endpoint|keys|subscription|p256dh|^auth$/i;

// «kind» of a payment, which is a document's kind elsewhere.
const PAYMENT_KINDS = { full: 'كل اللي عليه', partial: 'جزء منه' };

/** What the request sent, without passwords, codes or tokens. */
function requestDetails(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const details = [];
  for (const key of Object.keys(body).slice(0, 30)) {
    if (HIDDEN_DETAIL.test(key) || key === 'code') continue;
    const value = body[key];
    if (value === undefined || value === null || value === '') continue;
    if (key === 'kind' && Object.hasOwn(PAYMENT_KINDS, value)) {
      details.push({ key, label: 'كم دفع', value: PAYMENT_KINDS[value] });
      continue;
    }
    if (key === 'payVia' && Object.hasOwn(PAY_VIA_LABELS, value)) {
      details.push({ key, label: FIELD_LABELS.payVia, value: PAY_VIA_LABELS[value] });
      continue;
    }
    let text;
    if (key === 'permissions' && Array.isArray(value)) text = display(value, 'permissions');
    else if (typeof value === 'object') text = clip(JSON.stringify(value));
    else text = display(value, key);
    details.push({ key, label: FIELD_LABELS[key] || key, value: text });
  }
  return details;
}

/** The id of a record a request created, from its JSON response. */
function createdId(body) {
  if (!body || typeof body !== 'object') return '';
  const candidates = [
    body.id,
    body._id,
    body.driver?._id,
    body.driver?.id,
    body.user?._id,
    body.account?.id,
    body.admin?.id,
    body.staff?.id,
  ];
  const found = candidates.find((value) => value && mongoose.isValidObjectId(String(value)));
  return found ? String(found) : '';
}

/** Writes one log line. Never throws. */
// Told about every staff (not owner) entry: the owner's badge and alert.
let activityListener = null;

function onStaffActivity(fn) {
  activityListener = typeof fn === 'function' ? fn : null;
}

// A repeat within this time of the line's last one is counted on it.
const REPEAT_COUNT_MS = 5 * 60 * 1000;

/** Counts [entry] on the same account's line for the same thing, if recent. */
async function countedAsRepeat(entry) {
  if (!entry.repeatKey || !entry.actorId) return false;
  const at = entry.at instanceof Date ? entry.at : new Date(entry.at || Date.now());
  const since = new Date(at.getTime() - REPEAT_COUNT_MS);
  const line = await StaffActivity.findOneAndUpdate(
    { actorId: entry.actorId, repeatKey: entry.repeatKey, $or: [{ lastAt: { $gte: since } }, { at: { $gte: since } }] },
    { $inc: { repeats: 1 }, $max: { lastAt: at } },
    { sort: { at: -1 } },
  );
  return Boolean(line);
}

async function saveActivity(entry) {
  if (await countedAsRepeat(entry)) return;
  const saved = await StaffActivity.create(entry);
  // Opening a page or a record is logged but alerts nobody.
  if (activityListener && saved.actorIsOwner !== true && saved.view !== true) {
    try {
      activityListener(saved);
    } catch {
      // The log entry is saved whatever the listener does.
    }
  }
}

// Lines that could not be written yet (the database was away or failed):
// kept, oldest first, and written as soon as it is back (the owner,
// 2026-12-21: «ما تضيع حركات نهائيا»).
const MAX_WAITING = 5000;
const waiting = [];
let flushing = false;

async function flushWaiting() {
  if (flushing || mongoose.connection.readyState !== 1) return;
  flushing = true;
  try {
    while (waiting.length && mongoose.connection.readyState === 1) {
      const entry = waiting[0];
      // eslint-disable-next-line no-await-in-loop
      await saveActivity(entry);
      waiting.shift();
    }
  } catch (error) {
    console.error('Staff activity log: waiting lines not written yet:', String(error?.message || error).split('\n')[0]);
    setTimeout(flushWaiting, 5000).unref?.();
  } finally {
    flushing = false;
  }
}

mongoose.connection.on('connected', () => { flushWaiting(); });

function keepForLater(entry) {
  if (waiting.length >= MAX_WAITING) waiting.shift();
  waiting.push(entry);
  setTimeout(flushWaiting, 5000).unref?.();
}

async function recordStaffActivity(entry) {
  const line = { ...entry, at: entry.at || new Date() };
  if (mongoose.connection.readyState !== 1) {
    keepForLater(line);
    return;
  }
  try {
    await saveActivity(line);
    // A line that waited is written as soon as writing works again.
    if (waiting.length) flushWaiting();
  } catch (error) {
    console.error('Staff activity log failed, kept to write again:', String(error?.message || error).split('\n')[0]);
    keepForLater(line);
  }
}

// The lines being written now: a request is answered before its line is.
const writing = new Set();

function keepUntilWritten(line) {
  writing.add(line);
  const done = () => writing.delete(line);
  line.then(done, done);
}

/** Once the lines of the requests answered until now are written (or kept to write again). */
async function linesWrittenForTesting() {
  while (writing.size) await Promise.allSettled([...writing]);
}

function waitingForTesting() {
  return waiting;
}

function actorFields(admin) {
  return {
    actorId: admin?.id && mongoose.isValidObjectId(admin.id) ? admin.id : null,
    actorName: admin?.fullName || '',
    actorEmail: admin?.email || '',
    actorIsOwner: admin?.isOwner === true,
  };
}

function requestFields(req) {
  return {
    method: String(req.method || '').toUpperCase().slice(0, 10),
    path: String(req.originalUrl || '').split('?')[0].slice(0, 300),
    ip: String(req.ip || '').slice(0, 100),
    userAgent: String(req.get?.('user-agent') || '').slice(0, 300),
  };
}

/**
 * Logs a dashboard request once its response is sent: [matched] is the
 * route rule (services/adminPermissions.js), [before] the record before.
 */
function logOnFinish(req, res, {
  matched, permission, before, denied = false, asked = false,
}) {
  // The moment the action reached the server, to the second (the owner,
  // 2026-12-21: «التوقيت يكون دقيق جدا»), not when the line was written.
  const startedAt = new Date();
  const reading = req.method === 'GET';
  // A page that reloads or polls the same record, or a refused attempt the
  // screen makes again on its own: counted on one line (repeats), never
  // dropped (services/staffActivity.js recordStaffActivity).
  const repeatKey = (reading || denied) && !asked
    ? [matched?.rule?.action || req.path, denied ? 'denied' : 'read', JSON.stringify(matched?.params || {})].join('|')
    : '';
  let responseBody = null;
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    responseBody = body;
    return originalJson(body);
  };
  // Written once: when the answer is sent, or when the browser goes away
  // before it (the action may still have happened).
  let written = false;
  // Whole records, whoever the staff member is: the log is the owner's.
  const write = () => wholePlatform(async () => {
    if (written) return;
    written = true;
    const cutOff = !res.writableFinished;
    const { rule, params } = matched || { rule: null, params: {} };
    const [ruleKind, param] = rule?.target || [];
    let kind = ruleKind;
    let id = '';
    if (kind) id = param === 'created' ? createdId(responseBody) : String(params[param] || '');
    // An address about one account or all of them: the route says which
    // (routes/adminDriverPapers.js).
    if (req.activityTarget) [kind, id] = req.activityTarget;
    const ok = res.statusCode < 400 && responseBody?.success !== false;
    let after = null;
    // After a change: the record as it is now. After a read: its name.
    // (A failed look-up still leaves the line, without the record's fields.)
    if (kind && id) after = await Promise.resolve(snapshot(kind, id)).catch(() => null);
    // A deleted account's archive goes away when it is restored, and a
    // request to sign up when it is accepted or refused: not a change to list
    // (the line says what happened, «حُذف» on each field confused the owner).
    const gone = !after && ['pendingStore', 'pendingProvider', 'refusedSignup'].includes(kind);
    // A part of the record kept elsewhere (an item of a store): the route
    // says what changed, { changes, details } (routes/adminStoreItems.js).
    const story = ok && !denied ? req.activityStory : null;
    const changes = story?.changes || (denied || req.method === 'GET' || kind === 'deletedAccount' || gone
      ? []
      : await withAccountNames(diffRecords(before, after)).catch(() => diffRecords(before, after)));
    const record = after || before;
    const message = typeof responseBody?.message === 'string'
      ? responseBody.message
      : typeof responseBody?.error === 'string' ? responseBody.error : '';
    const details = story ? [...story.details] : req.method === 'GET' ? [] : requestDetails(req.body);
    // What came of it beside the record's own changes, as the route knows it
    // (the rep an account left: services/governorateChanges.js).
    if (ok && !denied && req.activityMore) details.push(...req.activityMore);
    // A team note that was removed: what it said (services/accountNotes.js).
    if (ok && !denied && req.method === 'DELETE' && typeof responseBody?.note === 'string') {
      details.push({ key: 'note', label: FIELD_LABELS.note, value: clip(responseBody.note) });
    }
    // «مسح الجوالات القديمة» (routes/adminStores.js): how many were cleared.
    if (ok && !denied && Number.isInteger(responseBody?.clearedPhones)) {
      details.push({ key: 'clearedPhones', label: 'عدد الجوالات الممسوحة', value: String(responseBody.clearedPhones) });
    }
    // The money a payment or a reset moved, as the server counted it.
    if (ok && !denied && Number.isFinite(responseBody?.amount)) {
      details.push({ key: 'amount', label: 'المبلغ', value: `${responseBody.amount.toFixed(2)} ₪` });
    }
    // Done with the owner's approval (services/staffRequests.js).
    // (req.staffRun: a request the owner approved, services/permissionRequests.js.)
    const grant = req.staffGrant || req.staffRun;
    if (grant) {
      details.push({
        key: 'approval',
        label: 'بموافقة المدير',
        value: clip(`وافق ${grant.decidedByName || 'المدير'} على طلب الموظف: ${grant.summary}${grant.reason ? ` السبب: ${grant.reason}` : ''}`),
      });
    }
    await recordStaffActivity({
      ...actorFields(req.adminUser),
      ...requestFields(req),
      at: startedAt,
      // Another period of the same file is another line.
      ...(repeatKey ? { repeatKey: story?.details.length ? `${repeatKey}|${JSON.stringify(details)}` : repeatKey } : {}),
      action: rule?.action || 'عملية غير معروفة',
      permission: typeof permission === 'string' ? permission : '',
      target: kind
        ? { kind, id, label: id.startsWith('contact:') ? await guestLabel(id) : targetLabel(kind, record, id) }
        : { kind: '', id: '', label: '' },
      changes,
      details,
      statusCode: res.statusCode,
      success: ok && !denied,
      denied,
      // Opening a record (an order, a report, a conversation): no alert.
      view: reading && !denied && rule?.view === true,
      message: clip(message || (cutOff ? 'انقطع الاتصال قبل ما يوصل الرد للموظف' : '')),
    });
  });
  res.on('finish', () => keepUntilWritten(write()));
  // The browser went away before the answer: the route may still be at work,
  // so the line is written a little later, with what it did.
  res.on('close', () => {
    if (!res.writableFinished) setTimeout(write, 3000).unref?.();
  });
}

/** Tests: forget the lines still waiting to be written. */
function forgetRecentForTesting() {
  waiting.length = 0;
}

// Fields that hold an account id: shown with the account's name.
const ACCOUNT_FIELDS = new Set(['providerId', 'customerId']);
const OBJECT_ID = /^[a-f0-9]{24}$/i;

/** Replaces account ids in [changes] by "سائق: الاسم (ID)". */
async function withAccountNames(changes) {
  const ids = new Set();
  for (const change of changes) {
    if (!ACCOUNT_FIELDS.has(change.field)) continue;
    [change.from, change.to].forEach((value) => { if (OBJECT_ID.test(value)) ids.add(value); });
  }
  if (ids.size === 0) return changes;
  let names = new Map();
  try {
    const User = modelFor('user');
    const accounts = await User.find({ _id: { $in: [...ids] } }).select('fullName role publicId').lean();
    names = new Map(accounts.map((account) => [String(account._id), targetLabel('user', account, account._id)]));
  } catch {
    // Without names the ids are shown as "حساب محذوف" below.
  }
  const named = (value) => (OBJECT_ID.test(value) ? names.get(value) || 'حساب محذوف' : value);
  return changes.map((change) => (ACCOUNT_FIELDS.has(change.field)
    ? { ...change, from: named(change.from), to: named(change.to) }
    : change));
}

// ---------------------------------------------------------------
// The log as the owner reads it: one plain sentence per action, no codes.
// ---------------------------------------------------------------

/** "Chrome على Windows" from a browser's user agent; '' when unknown. */
function deviceName(userAgent) {
  const ua = String(userAgent || '');
  if (!ua) return '';
  let browser = '';
  if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/SamsungBrowser\//.test(ua)) browser = 'متصفح سامسونج';
  else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';
  else if (/Chrome\/|CriOS\//.test(ua)) browser = 'Chrome';
  else if (/Safari\//.test(ua)) browser = 'Safari';
  let system = '';
  if (/iPad/.test(ua)) system = 'iPad';
  else if (/iPhone/.test(ua)) system = 'iPhone';
  else if (/Android/.test(ua)) system = /Mobile/.test(ua) ? 'هاتف أندرويد' : 'جهاز أندرويد';
  else if (/Windows/.test(ua)) system = 'Windows';
  else if (/Mac OS X|Macintosh/.test(ua)) system = 'Mac';
  else if (/Linux/.test(ua)) system = 'Linux';
  if (browser && system) return `${browser} على ${system}`;
  return browser || system;
}

const ARABIC = /[؀-ۿ]/;
const LOOKS_LIKE_CODE = /^[[{]|^[a-f0-9]{24}$|^https?:\/\//i;

/** Details a person can read: Arabic-labelled, no ids, lists or links. */
function readableDetails(details = []) {
  return details
    .filter((detail) => ARABIC.test(String(detail.label || '')))
    .filter((detail) => !HIDDEN_DETAIL.test(String(detail.key || '')))
    .filter((detail) => detail.key === 'link' || !LOOKS_LIKE_CODE.test(String(detail.value || '').trim()))
    .map((detail) => ({ label: detail.label, value: detail.value }));
}

// The parts of a record's inner object (a driver's "التحصيل الدوري", a
// store's billing, a place), by name. Parts not named here are bookkeeping.
const NESTED_LABELS = {
  plan: 'الخطة',
  pendingPlan: 'الخطة القادمة',
  subscriptionAmount: 'مبلغ الاشتراك',
  commissionType: 'نوع العمولة',
  commissionValue: 'قيمة العمولة',
  enabled: 'التحصيل مفعّل',
  cycleDays: 'أيام الشهر',
  cycleStartedAt: 'بداية الشهر',
  cycleEndsAt: 'نهاية الشهر',
  clearedEndsAt: 'مدفوع لنهاية شهر',
  graceEndsAt: 'نهاية مهلة الدفع',
  postponedUntil: 'التجميد مؤجّل حتى',
  frozenAt: 'وقت التجميد',
  lastReminderAt: 'آخر تذكير',
  codeFailures: 'محاولات رمز دفع خاطئة',
  codeLockedUntil: 'رمز الدفع مقفل حتى',
  address: 'العنوان',
  lat: 'خط العرض',
  lng: 'خط الطول',
  latitude: 'خط العرض',
  longitude: 'خط الطول',
};

// Order timers the server moves on its own: not something anyone changed.
const HIDDEN_CHANGES = new Set(['offerWindowExpiredAt', 'offerSuspendedUntil']);

function parsedObject(text) {
  const value = String(text ?? '').trim();
  if (!value.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** An inner object's change as one row per named part that differs. */
function expandedChange(change) {
  const before = parsedObject(change.from);
  const after = parsedObject(change.to);
  if (!before && !after) return null;
  const rows = [];
  for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    const label = NESTED_LABELS[key];
    if (!label) continue;
    const from = before ? display(before[key], key) : '—';
    const to = after ? display(after[key], key) : '—';
    if (from !== to) rows.push({ label, from, to });
  }
  return rows;
}

/**
 * Changes a person can read, each with its value before and after: ids
 * left in older entries are hidden, an inner object is opened into its
 * parts, and a value that did not really change is left out.
 */
function readableChanges(changes = []) {
  const plain = (value) => (OBJECT_ID.test(String(value || '')) ? 'حساب آخر' : String(value ?? ''));
  const looksLikeCode = (value) => /^[[{]/.test(value.trim());
  const rows = [];
  for (const change of changes) {
    if (HIDDEN_CHANGES.has(change.field)) continue;
    // Older deletions: "السجل: موجود ← حُذف" (the headline already says it).
    if (!change.field && change.label === 'السجل') continue;
    if (!ARABIC.test(String(change.label || ''))) continue;
    const expanded = expandedChange(change);
    if (expanded) {
      rows.push(...expanded);
      continue;
    }
    const from = plain(change.from);
    const to = plain(change.to);
    if (looksLikeCode(from) || looksLikeCode(to)) {
      rows.push({ label: change.label, from: '—', to: 'تغيّرت' });
      continue;
    }
    if (from === to) continue;
    rows.push({ label: change.label, from, to });
  }
  return rows;
}

/**
 * One entry as the owner reads it: [sentence] says what happened
 * ("فتح صفحة الطلبات", "حاول: حذف سائق — غير مخوّل"), [target] on whom,
 * [needs] the permission a refused attempt lacked; [headline], [note],
 * [icon], [tone] and [subject] say it exactly (services/activitySentence.js).
 */
function presentActivity(entry) {
  const action = String(entry.action || 'عملية غير معروفة');
  const label = String(entry.target?.label || '');
  const target = label && !OBJECT_ID.test(label.replace(/^#/, '')) && !/^#[a-z0-9-]{4,}$/i.test(label)
    ? label
    : '';
  let sentence = action;
  if (entry.denied) sentence = `حاول: ${action} — غير مخوّل`;
  else if (entry.success === false) sentence = `${action} — لم ينجح`;
  const needs = entry.denied && entry.permission
    ? permissionLabel(entry.permission)
    : '';
  return {
    sentence,
    target,
    needs,
    ...describeActivity(entry, { needs }),
    changes: readableChanges(entry.changes),
    // What was sent, without what the changes already say.
    details: readableDetails(detailsBesideChanges(entry)),
    device: deviceName(entry.userAgent),
  };
}

/** How long a line stays in the log, in seconds (the model's TTL index). */
function staffActivityKeepSeconds() {
  const ttl = StaffActivity.schema.indexes().find(([keys]) => keys.at === -1);
  return ttl[1].expireAfterSeconds;
}

/**
 * Gives the log's existing TTL index the model's time (a database made when
 * lines were kept two years). Without this, createIndexes would refuse the
 * changed index. False when there is nothing to change (no log yet, or the
 * time is already right). The app's database account may not run collMod
 * (live, 2026-12-12): the old index is then dropped, and createIndexes makes
 * it again with the new time.
 */
async function applyStaffActivityRetention() {
  const seconds = staffActivityKeepSeconds();
  let indexes;
  try {
    indexes = await StaffActivity.collection.indexes();
  } catch (error) {
    if (error?.codeName === 'NamespaceNotFound' || error?.code === 26) return false;
    throw error;
  }
  const ttl = indexes.find((index) => index.key?.at === -1 && Object.keys(index.key).length === 1);
  if (!ttl || ttl.expireAfterSeconds === seconds) return false;
  try {
    await StaffActivity.db.db.command({
      collMod: StaffActivity.collection.collectionName,
      index: { keyPattern: { at: -1 }, expireAfterSeconds: seconds },
    });
  } catch (error) {
    if (error?.codeName !== 'Unauthorized' && error?.code !== 13) throw error;
    await StaffActivity.collection.dropIndex(ttl.name);
  }
  return true;
}

module.exports = {
  applyStaffActivityRetention,
  createdId,
  staffActivityKeepSeconds,
  FIELD_LABELS,
  actorFields,
  deviceName,
  diffRecords,
  display,
  logOnFinish,
  forgetRecentForTesting,
  linesWrittenForTesting,
  waitingForTesting,
  onStaffActivity,
  presentActivity,
  readableDetails,
  recordStaffActivity,
  requestDetails,
  requestFields,
  snapshot,
  targetLabel,
};
