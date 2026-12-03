// The staff activity log: what each dashboard account did, on which record,
// and the record's fields before and after. Written for every change made
// from the dashboard (and a few sensitive reads), never throws.
const mongoose = require('mongoose');
const StaffActivity = require('../models/StaffActivity');
const { formatDateTime } = require('./displayTime');
const { PERMISSION_LABELS } = require('./adminPermissions');

const MODELS = {
  driver: 'User',
  user: 'User',
  account: 'User',
  order: 'Order',
  ad: 'Ad',
  report: 'Report',
  feedback: 'Feedback',
  deletionRequest: 'AccountDeletionRequest',
  pendingProvider: 'PendingProvider',
  staff: 'Admin',
  invoice: 'DriverInvoice',
};

// Shown as "changed" only, never with their values.
const SECRET_FIELDS = new Set([
  'password',
  'adminTotpSecret',
  'adminTotpRecoveryCodeHashes',
  'adminTotpLastStep',
  'googleId',
]);

// Bookkeeping that is not a change anyone made on purpose.
const IGNORED_FIELDS = new Set([
  '_id',
  '__v',
  'createdAt',
  'updatedAt',
  'sessionVersion',
  'lastLoginAt',
  'providerDocuments',
  'lastLatitude',
  'lastLongitude',
  'lastLocationUpdate',
  'lastLocationMocked',
  'currentGovernorate',
  'currentGovernorateAt',
  'offerSequence',
  'offerCooldownUntil',
  'frequentItems',
  'messages',
  'images',
  'replies',
]);

const FIELD_LABELS = {
  fullName: 'الاسم',
  name: 'الاسم',
  email: 'البريد الإلكتروني',
  phone: 'الهاتف',
  phoneNumbers: 'أرقام الهاتف',
  area: 'المنطقة',
  governorate: 'المحافظة',
  governorateLevel: 'استقبال طلبات المحافظة كاملة',
  publicId: 'ID',
  status: 'الحالة',
  serviceTypes: 'أنواع الخدمة',
  licenseType: 'نوع الرخصة',
  licenseNotAvailable: 'لا توجد رخصة',
  isAvailable: 'متاح لاستقبال الطلبات',
  password: 'كلمة المرور',
  commissionPaid: 'العمولة المدفوعة',
  commissionPaidAt: 'آخر دفع للعمولة',
  commissionResetAt: 'آخر تصفير للعمولة',
  commissionAdjustment: 'تعديل يدوي على المستحق',
  commissionDue: 'العمولة المستحقة',
  commissionBilling: 'التحصيل الدوري',
  blockedUntil: 'موقوف حتى',
  deleted: 'محذوف',
  deletedAt: 'تاريخ الحذف',
  accountVerified: 'شارة الحساب الموثّق',
  accountVerifiedAt: 'تاريخ التوثيق',
  verified: 'تم التحقق',
  complaints: 'الإبلاغات',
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
  type: 'النوع',
  // Ads
  title: 'العنوان',
  body: 'النص',
  audience: 'الجمهور',
  isActive: 'مفعّل',
  startsAt: 'يبدأ',
  endsAt: 'ينتهي',
  showCountdown: 'إظهار العدّاد',
  link: 'الرابط',
  sortOrder: 'الترتيب',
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
  text: 'النص',
  reply: 'الرد',
  newPassword: 'كلمة المرور الجديدة',
  cycleDays: 'أيام الدورة',
  enabled: 'مفعّل',
  commissionType: 'نوع العمولة',
  commissionValue: 'قيمة العمولة',
};

const VALUE_LABELS = {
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
    return clip(value.map((key) => PERMISSION_LABELS.get(key) || key).join('، ')) || '—';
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
  if (typeof value === 'object') return clip(JSON.stringify(value));
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) {
    const date = new Date(text);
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

/** The fields that differ between two snapshots of a record. */
function diffRecords(before, after) {
  if (!before && !after) return [];
  if (before && !after) return [{ field: '', label: 'السجل', from: 'موجود', to: 'حُذف' }];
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
  if (!Model || !id || !mongoose.isValidObjectId(id)) return null;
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

/** A short name for the record ("أحمد (80012)", "طلب #1c7d5828"). */
function targetLabel(kind, record, id) {
  const short = String(id || record?._id || '').slice(-8);
  if (!record) return short ? `#${short}` : '';
  if (kind === 'staff') return `${record.fullName || ''} (${record.originalEmail || record.email || ''})`;
  if (kind === 'order') return `طلب #${short}`;
  if (kind === 'invoice') return record.code || `#${short}`;
  if (kind === 'report') return `بلاغ #${short}`;
  if (kind === 'feedback') return `اقتراح من ${record.fullName || ''}`.trim();
  if (kind === 'ad') return record.title ? `إعلان: ${record.title}` : `إعلان #${short}`;
  const name = record.fullName || record.name || record.email || '';
  const role = record.role === 'provider' ? 'سائق' : record.role === 'customer' ? 'زبون' : '';
  const publicId = record.publicId ? ` (${record.publicId})` : '';
  return `${role ? `${role}: ` : ''}${name}${publicId}`.trim() || `#${short}`;
}

const HIDDEN_DETAIL = /pass|token|secret|otp|csrf|twofactor|recovery/i;

/** What the request sent, without passwords, codes or tokens. */
function requestDetails(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  const details = [];
  for (const key of Object.keys(body).slice(0, 30)) {
    if (HIDDEN_DETAIL.test(key) || key === 'code') continue;
    const value = body[key];
    if (value === undefined || value === null || value === '') continue;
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

async function recordStaffActivity(entry) {
  try {
    if (mongoose.connection.readyState !== 1) return;
    const saved = await StaffActivity.create(entry);
    if (activityListener && saved.actorIsOwner !== true) {
      try {
        activityListener(saved);
      } catch {
        // The log entry is saved whatever the listener does.
      }
    }
  } catch (error) {
    console.error('Staff activity log failed:', String(error?.message || error).split('\n')[0]);
  }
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
function logOnFinish(req, res, { matched, permission, before, denied = false }) {
  let responseBody = null;
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    responseBody = body;
    return originalJson(body);
  };
  res.on('finish', async () => {
    const { rule, params } = matched || { rule: null, params: {} };
    const [kind, param] = rule?.target || [];
    let id = '';
    if (kind) id = param === 'created' ? createdId(responseBody) : String(params[param] || '');
    const ok = res.statusCode < 400 && responseBody?.success !== false;
    let after = null;
    // After a change: the record as it is now. After a read: its name.
    if (kind && id) after = await snapshot(kind, id);
    const changes = denied || req.method === 'GET' ? [] : diffRecords(before, after);
    const record = after || before;
    const message = typeof responseBody?.message === 'string'
      ? responseBody.message
      : typeof responseBody?.error === 'string' ? responseBody.error : '';
    await recordStaffActivity({
      ...actorFields(req.adminUser),
      ...requestFields(req),
      at: new Date(),
      action: rule?.action || 'عملية غير معروفة',
      permission: typeof permission === 'string' ? permission : '',
      target: kind ? { kind, id, label: targetLabel(kind, record, id) } : { kind: '', id: '', label: '' },
      changes,
      details: req.method === 'GET' ? [] : requestDetails(req.body),
      statusCode: res.statusCode,
      success: ok && !denied,
      denied,
      message: clip(message),
    });
  });
}

module.exports = {
  FIELD_LABELS,
  actorFields,
  diffRecords,
  display,
  logOnFinish,
  onStaffActivity,
  recordStaffActivity,
  requestDetails,
  requestFields,
  snapshot,
  targetLabel,
};
