// Any permission a staff member does not have can be asked of the owner
// (owner, 2026-12-14): «اي صلاحية لم تعطى لموظف ويريد ان يستخدمها يجي طلب
// عند الادمن انو الموظف بدو يعمل كذا وكذا وانا يا بوافق يا برفض».
//
// A change (save, delete, send...): the dashboard tells the staff member
// they lack the permission and offers to send the request; it sends the
// same request again with OWNER_REQUEST_HEADER, and the server keeps that
// exact request (method, address, body) with a readable summary. When the
// owner approves, the server runs it right away as the staff member asked
// it (services/staffRequestRunner.js) and both see the result.
//
// The owner sees everything that will run, before deciding: every field the
// request sends with its full value (a password only as "hidden"), the
// address's own fields, the address itself, and any attached file, which is
// kept with the request (models/StaffRequestFile.js), opened by the owner,
// and sent again with the approved change exactly as it was attached.
//
// Opening a page or a list: the staff member asks to see it; once approved,
// they may read what that permission shows (never change it) for
// VIEW_HOURS.
//
// The owner's own pages (staff accounts, their log, these requests) and the
// sensitive actions of services/staffRequests.js keep their own rules.
const crypto = require('node:crypto');
const multer = require('multer');
const StaffRequest = require('../models/StaffRequest');
const StaffRequestFile = require('../models/StaffRequestFile');
const { alertStaffRequest } = require('./adminAlerts');
const {
  PERMISSION_LABELS,
  ROUTE_RULES,
  adminCan,
} = require('./adminPermissions');
const { PERMISSIONS_VERSION, expandPermissions, permissionLabel } = require('./permissionVersions');
const {
  FIELD_LABELS,
  snapshot,
  targetLabel,
} = require('./staffActivity');
const { partInWords } = require('./requestSubject');
const { placesOfRequest } = require('./routePlaces');
const { seenBy } = require('./staleRequests');

const OWNER_REQUEST_HEADER = 'x-owner-request';
const OWNER_REQUEST_REASON_HEADER = 'x-owner-request-reason';
const VIEW_HOURS = 24;
// An address longer than this is refused (not cut: what runs is what the
// owner saw).
const PATH_MAX = 500;
// Files a request may carry to the owner (each kept in one document).
const FILE_MAX_BYTES = 10 * 1024 * 1024;
const FILES_MAX = 10;
const REASON_MAX = 1000;
// As much as the server reads: what it takes from the staff member it can
// also keep for the owner.
const BODY_MAX = 100 * 1024;
const OPEN_MAX = 30;
const GRANT_CACHE_MS = 15 * 1000;

const DENIED_MESSAGE = 'أنت غير مخوّل للقيام بهذا الإجراء.';

const cleanText = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A permission of the catalog (not the owner's own pages, not 'self'). */
function requestablePermission(permission) {
  return typeof permission === 'string' && PERMISSION_LABELS.has(permission);
}

// What a view approval can open: the permissions some page or list (a GET)
// needs.
const VIEW_PERMISSIONS = Object.freeze([...new Set(ROUTE_RULES
  .filter((rule) => rule.method === 'GET' && requestablePermission(rule.permission))
  .map((rule) => rule.permission))]);
const VIEW_SET = new Set(VIEW_PERMISSIONS);

function isChange(method) {
  return !['GET', 'HEAD', 'OPTIONS'].includes(String(method || '').toUpperCase());
}

function isUpload(req) {
  return /multipart\/form-data/i.test(String(req.get?.('content-type') || req.headers?.['content-type'] || ''));
}

function pathOf(req) {
  return String(req.originalUrl || '');
}

function reasonOf(req) {
  const raw = req.get?.(OWNER_REQUEST_REASON_HEADER) || '';
  let text = '';
  try {
    text = decodeURIComponent(String(raw));
  } catch {
    text = '';
  }
  return cleanText(text, REASON_MAX);
}

// ---------------------------------------------------------------
// View approvals: which permissions an account may read, for now.
// ---------------------------------------------------------------
const grantCache = new Map();

function forgetViewGrants(adminId) {
  if (adminId) grantCache.delete(String(adminId));
  else grantCache.clear();
}

/** The permissions the owner let this staff member see, still running. */
async function viewGrantsFor(admin, now = new Date()) {
  if (!admin?.id || admin.isOwner) return [];
  const key = String(admin.id);
  const cached = grantCache.get(key);
  if (cached && cached.until > now.getTime()) return cached.grants;
  const rows = await StaffRequest.find({
    adminId: admin.id,
    kind: 'view',
    status: 'approved',
    approvedUntil: { $gt: now },
  }).select('permission permissionsVersion approvedUntil').lean();
  const grants = [...new Set(rows.flatMap((row) => expandPermissions([row.permission], row.permissionsVersion)).filter((p) => VIEW_SET.has(p)))];
  // Kept until the first approval ends, at most GRANT_CACHE_MS.
  const ends = rows.map((row) => new Date(row.approvedUntil).getTime());
  const until = Math.min(now.getTime() + GRANT_CACHE_MS, ...ends);
  grantCache.set(key, { grants, until });
  if (grantCache.size > 500) grantCache.delete(grantCache.keys().next().value);
  return grants;
}

/** [admin] with its view approvals added to its permissions (reading only). */
async function withViewGrants(admin, now = new Date()) {
  const grants = await viewGrantsFor(admin, now);
  if (!grants.length) return admin;
  const permissions = [...new Set([...(admin.permissions || []), ...grants])];
  return { ...admin, permissions, viewGrants: grants };
}

// ---------------------------------------------------------------
// Keeping the request a staff member asks for.
// ---------------------------------------------------------------

/** The body as JSON text, without the form's token; '' when too large. */
function bodyText(body) {
  if (!body || typeof body !== 'object') return '{}';
  const copy = { ...body };
  delete copy._csrf;
  const text = JSON.stringify(copy);
  return text.length > BODY_MAX ? '' : text;
}

// Field names whose value is not written out: the owner sees that the
// request sets one (a driver's new password), not what it is.
const SECRET_FIELD = /pass|secret|token|otp|twofactor|recovery/i;

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);
}

/** A value in full, as the owner reads it (nothing cut). */
function fullValue(value, key) {
  if (value === undefined || value === null || value === '') return '(فارغ)';
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) {
    if (!value.length) return '(فارغ)';
    if (key === 'permissions') return value.map((p) => permissionLabel(p) || String(p)).join('، ');
    if (value.every((item) => item === null || typeof item !== 'object')) return value.map(String).join('، ');
    return JSON.stringify(value);
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * Every field [body] sends, inner ones by their path, each with its whole
 * value: [{ key, label, value }]. Nothing is left out.
 */
function completeFields(body, prefix = []) {
  if (!plainObject(body)) return [];
  const fields = [];
  for (const [key, value] of Object.entries(body)) {
    const path = [...prefix, key];
    if (plainObject(value) && Object.keys(value).length) {
      fields.push(...completeFields(value, path));
    } else {
      const name = path.join('.');
      const label = FIELD_LABELS[key];
      fields.push({
        key: name,
        label: label ? `${label} (${name})` : name,
        value: SECRET_FIELD.test(key) ? '(مخفية: يحدّدها الموظف)' : fullValue(value, key),
      });
    }
  }
  return fields;
}

/** The address's own fields (?a=b), which the request sends too. */
function queryFields(path) {
  const at = String(path || '').indexOf('?');
  if (at < 0) return [];
  return [...new URLSearchParams(path.slice(at + 1))].map(([key, value]) => ({
    key: `?${key}`,
    label: `في العنوان: ${key}`,
    value: SECRET_FIELD.test(key) ? '(مخفية: يحدّدها الموظف)' : (value || '(فارغ)'),
  }));
}

function fileSize(bytes) {
  const size = Number(bytes) || 0;
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} ميغابايت`;
  if (size >= 1024) return `${Math.ceil(size / 1024)} كيلوبايت`;
  return `${size} بايت`;
}

/**
 * What the request does, in words the owner reads, with everything it
 * sends: { target, details: { action, fields, files, call }, summary }.
 */
async function describeAction(matched, body, permission, {
  admin = null, method = '', path = '', files = [],
} = {}) {
  const rule = matched?.rule;
  const action = rule?.action || permissionLabel(permission);
  const [kind, param] = rule?.target || [];
  const id = kind && param !== 'created' ? String(matched.params?.[param] || '') : '';
  let target = { kind: '', id: null, label: '' };
  if (kind && id) {
    const record = await snapshot(kind, id);
    const label = targetLabel(kind, record, id);
    target = { kind, id: record?._id || null, label };
  }
  // Which item, note or offer of it, said before what is sent.
  const part = admin ? await partInWords(matched, admin, body) : '';
  const fields = [
    ...(part ? [{ key: 'part', label: 'بالتحديد', value: part }] : []),
    ...completeFields(body),
    ...queryFields(path),
  ];
  const shownFiles = files.map((file) => ({
    field: file.field, name: file.name, type: file.type, size: file.size, sha256: file.sha256,
  }));
  const listed = [
    ...fields.map((field) => `${field.label}: ${field.value}`),
    ...shownFiles.map((file) => `ملف مرفق: ${file.name} (${file.type}، ${fileSize(file.size)})`),
  ];
  const head = target.label ? `${action}: ${target.label}` : action;
  const summary = `${head}${listed.length ? ` (${listed.join('، ')})` : ''}.`;
  return {
    target,
    details: { action, fields, files: shownFiles, call: { method, path } },
    summary,
  };
}

async function tooMany(admin) {
  const open = await StaffRequest.countDocuments({ adminId: admin.id, status: 'pending' });
  return open >= OPEN_MAX;
}

const readAttachedFiles = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: FILE_MAX_BYTES,
    files: FILES_MAX,
    fields: 100,
    fieldSize: BODY_MAX,
    parts: 120,
  },
}).any();

/** Reads a form with files (multipart) into req.body and req.files. */
function readUpload(req, res) {
  return new Promise((resolve) => {
    readAttachedFiles(req, res, (error) => resolve(error || null));
  });
}

function uploadErrorMessage(error) {
  if (error?.code === 'LIMIT_FILE_SIZE') {
    return `الملف المرفق أكبر من ${FILE_MAX_BYTES / (1024 * 1024)} ميغابايت، فلا يمكن إرساله للمدير.`;
  }
  if (error?.code === 'LIMIT_FILE_COUNT') return `لا يمكن إرسال أكثر من ${FILES_MAX} ملفات للمدير في طلب واحد.`;
  return 'تعذّرت قراءة الملفات المرفقة، فلم يُرسَل الطلب للمدير.';
}

/**
 * Keeps the change this request makes, with any file it attaches, for the
 * owner to approve: { request, existing } or { error: message }. [byRule]:
 * the staff member has the permission, but the action is on the owner's
 * list (services/approvalRules.js): then it also keeps what it was asked over.
 */
async function captureAction(req, res, { matched, permission, byRule = false }) {
  const admin = req.adminUser;
  const method = String(req.method || '').toUpperCase();
  const path = pathOf(req);
  if (path.length > PATH_MAX) return { error: 'عنوان هذا الطلب أطول من المسموح، فلا يمكن إرساله للمدير.' };
  let files = [];
  if (isUpload(req)) {
    const error = await readUpload(req, res);
    if (error) return { error: uploadErrorMessage(error) };
    files = (Array.isArray(req.files) ? req.files : []).map((file) => ({
      field: cleanText(file.fieldname, 100),
      name: cleanText(file.originalname, 200) || 'ملف',
      type: cleanText(file.mimetype, 100) || 'application/octet-stream',
      size: Number(file.size) || file.buffer?.length || 0,
      sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
      data: file.buffer,
    }));
  }
  const body = bodyText(req.body);
  if (!body) return { error: 'هذا الطلب أكبر من أن يُرسَل للمدير.' };
  const fileKey = files.map((file) => `${file.field}:${file.sha256}`).join(',');
  const open = await StaffRequest.findOne({
    adminId: admin.id,
    kind: 'action',
    status: 'pending',
    'call.method': method,
    'call.path': path,
    'call.body': body,
    'details.fileKey': fileKey,
  });
  if (open) return { request: open, existing: true };
  if (await tooMany(admin)) {
    return { error: `لديك ${OPEN_MAX} طلباً بانتظار قرار المدير. انتظر قراره أو ألغِ بعضها أولاً.` };
  }
  const described = await describeAction(matched, JSON.parse(body), permission, {
    admin, method, path, files,
  });
  const asked = { kind: 'action', target: described.target, call: { method, path, body } };
  const request = await StaffRequest.create({
    ...asked,
    places: await placesOfRequest(asked, matched),
    adminId: admin.id,
    adminName: admin.fullName || '',
    adminEmail: admin.email || '',
    ...(byRule ? { byRule, seen: await seenBy(matched, JSON.parse(body)) } : {}),
    permission,
    permissionsVersion: PERMISSIONS_VERSION,
    details: { ...described.details, upload: files.length > 0, fileKey },
    summary: described.summary,
    reason: reasonOf(req),
  });
  if (files.length) {
    try {
      const saved = await StaffRequestFile.insertMany(files.map((file) => ({ requestId: request._id, ...file })));
      const withIds = described.details.files.map((file, index) => ({ ...file, id: String(saved[index]._id) }));
      await StaffRequest.updateOne({ _id: request._id }, { $set: { 'details.files': withIds } });
      request.details = { ...request.details, files: withIds };
    } catch (error) {
      console.error('Staff request files not kept:', String(error?.message || error).split('\n')[0]);
      await StaffRequest.deleteOne({ _id: request._id });
      return { error: 'تعذّر حفظ الملفات المرفقة، فلم يُرسَل الطلب للمدير.' };
    }
  }
  return { request, existing: false };
}

/** The files kept with a request, for its run (data included). */
async function requestFiles(requestId) {
  return StaffRequestFile.find({ requestId }).sort({ _id: 1 }).lean();
}

/** Drops the files of a request that ran, was refused or withdrawn. */
async function forgetRequestFiles(requestId) {
  try {
    await StaffRequestFile.deleteMany({ requestId });
  } catch (error) {
    console.error('Staff request files not removed:', String(error?.message || error).split('\n')[0]);
  }
}

/** A staff member asks to see what [permission] shows. */
async function createViewRequest(admin, input = {}) {
  const permission = String(input.permission || '');
  if (!VIEW_SET.has(permission)) {
    return { error: 'لا يمكن طلب هذه الصلاحية.', status: 400 };
  }
  if (adminCan(admin, permission)) return { error: 'لديك هذه الصلاحية.', status: 400 };
  if ((await viewGrantsFor(admin)).includes(permission)) {
    return { error: 'وافق المدير على عرضها لك. أعد تحميل الصفحة.', status: 409 };
  }
  const page = cleanText(input.page, 80);
  const open = await StaffRequest.findOne({ adminId: admin.id, kind: 'view', status: 'pending', permission });
  if (open) return { request: open, existing: true };
  if (await tooMany(admin)) {
    return { error: `لديك ${OPEN_MAX} طلباً بانتظار قرار المدير. انتظر قراره أو ألغِ بعضها أولاً.`, status: 429 };
  }
  const request = await StaffRequest.create({
    adminId: admin.id,
    adminName: admin.fullName || '',
    adminEmail: admin.email || '',
    kind: 'view',
    permission,
    permissionsVersion: PERMISSIONS_VERSION,
    details: { page },
    summary: `عرض ${page ? `صفحة «${page}»: ` : ''}${permissionLabel(permission)} (للقراءة فقط، لمدة ${VIEW_HOURS} ساعة).`,
    reason: cleanText(input.reason, REASON_MAX),
  });
  return { request, existing: false };
}

// ---------------------------------------------------------------
// The answer to a request the account may not make.
// ---------------------------------------------------------------
function refuse(req, res, status, message, code, extra = {}) {
  res.set('Cache-Control', 'no-store');
  const wantsPage = req.method === 'GET'
    && typeof req.accepts === 'function'
    && req.accepts(['json', 'html']) === 'html';
  if (wantsPage) {
    return res
      .status(status)
      .type('html')
      .send(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>غير مسموح</title><body><p>${message}</p></body></html>`);
  }
  // The screens read one or the other.
  return res.status(status).json({ success: false, message, error: message, code, ...extra });
}

/** Whether a staff member may send this refused request to the owner. */
function canAskOwner(req, { matched, permission, byRule = false }) {
  const admin = req.adminUser;
  if (!admin || admin.isOwner || req.staffRun) return false;
  if (admin.mustChangePassword || admin.mustSetupTwoFactor) return false;
  if (!requestablePermission(permission)) return false;
  // The sensitive actions have their own request (services/staffRequests.js).
  if (matched?.rule?.approval && !byRule) return false;
  if (!isChange(req.method)) return VIEW_SET.has(permission);
  return true;
}

/**
 * Refuses a request the account has no permission for. A staff member may
 * ask the owner instead: the answer says so (requestable), and the same
 * request sent again with OWNER_REQUEST_HEADER is kept for the owner.
 * [message]: the refusal, when not the usual one. [byRule]: as captureAction.
 */
async function denyOrAsk(req, res, {
  matched, permission, message = DENIED_MESSAGE, byRule = false,
}) {
  const requestable = canAskOwner(req, { matched, permission, byRule });
  const change = isChange(req.method);
  if (requestable && change && req.get?.(OWNER_REQUEST_HEADER) === '1') {
    const { request, existing, error } = await captureAction(req, res, { matched, permission, byRule });
    if (error) return refuse(req, res, 400, error, 'OWNER_REQUEST_INVALID');
    // The log says what was asked, not that it happened.
    if (byRule) req.activityStory = { changes: [], details: [] };
    const tell = req.app?.get?.('io');
    if (!existing) {
      // The owner hears of it at once: the open dashboard, and the phone.
      alertStaffRequest(request);
      try {
        tell?.to('owners').emit('staff_requests', { created: true });
      } catch {
        // The owner's page catches up on its next load.
      }
    }
    return res.status(202).json({
      success: true,
      code: 'OWNER_REQUEST_SENT',
      existing,
      request: { id: String(request._id), summary: request.summary, status: request.status },
      message: existing
        ? `طلب مكرر (ما زال بانتظار المدير): ${request.summary}`
        : `طلب من المدير: ${request.summary}${request.reason ? ` السبب: ${request.reason}` : ''}`,
    });
  }
  return refuse(req, res, 403, message, 'ADMIN_PERMISSION_DENIED', requestable ? {
    requestable: true,
    change,
    permission,
    // The permission he lacks; by the owner's list he has it.
    permissionLabel: byRule ? '' : permissionLabel(permission),
    action: matched?.rule?.action || '',
  } : {});
}

module.exports = {
  DENIED_MESSAGE,
  OWNER_REQUEST_HEADER,
  OWNER_REQUEST_REASON_HEADER,
  FILE_MAX_BYTES,
  PATH_MAX,
  VIEW_HOURS,
  VIEW_PERMISSIONS,
  canAskOwner,
  captureAction,
  completeFields,
  createViewRequest,
  denyOrAsk,
  describeAction,
  forgetRequestFiles,
  forgetViewGrants,
  isChange,
  permissionLabel,
  refuse,
  requestFiles,
  requestablePermission,
  viewGrantsFor,
  withViewGrants,
};
