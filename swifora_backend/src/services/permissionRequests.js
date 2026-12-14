// Any permission a staff member does not have can be asked of the owner
// (owner, 2026-12-14): «اي صلاحية لم تعطى لموظف ويريد ان يستخدمها يجي طلب
// عند الادمن انو الموظف بدو يعمل كذا وكذا وانا يا بوافق يا برفض».
//
// A change (save, delete, send...): the dashboard tells the staff member
// they lack the permission and offers to send the request; it sends the
// same request again with OWNER_REQUEST_HEADER, and the server keeps that
// exact request (method, address, body) with a readable summary. When the
// owner approves, the server runs it right away as the staff member asked
// it (services/staffRequestRunner.js) and both see the result. A change
// that uploads a file cannot be kept: once approved, the staff member does
// it again, once, within APPROVAL_HOURS.
//
// Opening a page or a list: the staff member asks to see it; once approved,
// they may read what that permission shows (never change it) for
// VIEW_HOURS.
//
// The owner's own pages (staff accounts, their log, these requests) and the
// sensitive actions of services/staffRequests.js keep their own rules.
const StaffRequest = require('../models/StaffRequest');
const {
  PERMISSION_LABELS,
  ROUTE_RULES,
  adminCan,
} = require('./adminPermissions');
const {
  readableDetails,
  requestDetails,
  snapshot,
  targetLabel,
} = require('./staffActivity');

const OWNER_REQUEST_HEADER = 'x-owner-request';
const OWNER_REQUEST_REASON_HEADER = 'x-owner-request-reason';
const VIEW_HOURS = 24;
const UPLOAD_HOURS = 24;
const REASON_MAX = 1000;
const BODY_MAX = 50000;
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

function permissionLabel(permission) {
  return PERMISSION_LABELS.get(permission) || permission || '';
}

function isChange(method) {
  return !['GET', 'HEAD', 'OPTIONS'].includes(String(method || '').toUpperCase());
}

function isUpload(req) {
  return /multipart\/form-data/i.test(String(req.get?.('content-type') || req.headers?.['content-type'] || ''));
}

function pathOf(req) {
  return String(req.originalUrl || '').slice(0, 500);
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
  }).select('permission approvedUntil').lean();
  const grants = [...new Set(rows.map((row) => row.permission).filter((p) => VIEW_SET.has(p)))];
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

/** What the request does, in words the owner reads. */
async function describeAction(matched, body, permission) {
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
  const fields = readableDetails(requestDetails(body));
  if (body && Object.keys(body).some((key) => /pass/i.test(key))) {
    fields.push({ label: 'كلمة المرور الجديدة', value: '(مخفية)' });
  }
  const parts = [action];
  if (target.label) parts[0] = `${action}: ${target.label}`;
  const listed = fields.slice(0, 12).map((field) => `${field.label}: ${field.value}`).join('، ');
  const summary = `${parts[0]}${listed ? ` (${listed})` : ''}.`;
  return { target, details: { action, fields: fields.slice(0, 12) }, summary };
}

async function tooMany(admin) {
  const open = await StaffRequest.countDocuments({ adminId: admin.id, status: 'pending' });
  return open >= OPEN_MAX;
}

/**
 * Keeps the change this request makes, for the owner to approve:
 * { request, existing } or { error: message }.
 */
async function captureAction(req, { matched, permission }) {
  const admin = req.adminUser;
  const upload = isUpload(req);
  const body = upload ? '' : bodyText(req.body);
  if (!upload && !body) return { error: 'هذا الطلب أكبر من أن يُرسَل للمدير.' };
  const method = String(req.method || '').toUpperCase();
  const path = pathOf(req);
  const open = await StaffRequest.findOne({
    adminId: admin.id, kind: 'action', status: 'pending', 'call.method': method, 'call.path': path, 'call.body': body,
  });
  if (open) return { request: open, existing: true };
  if (await tooMany(admin)) {
    return { error: `لديك ${OPEN_MAX} طلباً بانتظار قرار المدير. انتظر قراره أو ألغِ بعضها أولاً.` };
  }
  const described = await describeAction(matched, upload ? {} : JSON.parse(body), permission);
  const request = await StaffRequest.create({
    adminId: admin.id,
    adminName: admin.fullName || '',
    adminEmail: admin.email || '',
    kind: 'action',
    permission,
    target: described.target,
    details: { ...described.details, upload },
    call: { method, path, body },
    summary: described.summary,
    reason: reasonOf(req),
  });
  return { request, existing: false };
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
    details: { page },
    summary: `عرض ${page ? `صفحة «${page}»: ` : ''}${permissionLabel(permission)} (للقراءة فقط، لمدة ${VIEW_HOURS} ساعة).`,
    reason: cleanText(input.reason, REASON_MAX),
  });
  return { request, existing: false };
}

// ---------------------------------------------------------------
// A change with a file: approved, the staff member does it again once.
// ---------------------------------------------------------------
async function claimUploadGrant(admin, req, now = new Date()) {
  return StaffRequest.findOneAndUpdate(
    {
      adminId: admin.id,
      kind: 'action',
      status: 'approved',
      'details.upload': true,
      'call.method': String(req.method || '').toUpperCase(),
      'call.path': pathOf(req),
      approvedUntil: { $gt: now },
    },
    { $set: { status: 'using' } },
    { sort: { decidedAt: 1 }, returnDocument: 'after' },
  );
}

/** Uses the grant once the response says it worked; otherwise keeps it. */
function finishUploadGrant(res, grant) {
  let body = null;
  const originalJson = res.json.bind(res);
  res.json = (value) => {
    body = value;
    return originalJson(value);
  };
  let settled = false;
  // 'close' too: an answer sent before the upload was read ends that way.
  const settle = () => {
    if (settled) return;
    settled = true;
    const ok = res.writableFinished && res.statusCode < 400 && body?.success !== false;
    const message = typeof body?.message === 'string' ? body.message.slice(0, 500) : '';
    StaffRequest.updateOne(
      { _id: grant._id, status: 'using' },
      ok
        ? { $set: { status: 'used', usedAt: new Date(), result: { ok: true, statusCode: res.statusCode, message } } }
        : { $set: { status: 'approved' } },
    ).catch((error) => {
      console.error('Staff upload approval update failed:', String(error?.message || error).split('\n')[0]);
    });
  };
  res.on('finish', settle);
  res.on('close', settle);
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
  return res.status(status).json({ success: false, message, code, ...extra });
}

/** Whether a staff member may send this refused request to the owner. */
function canAskOwner(req, { matched, permission }) {
  const admin = req.adminUser;
  if (!admin || admin.isOwner || req.staffRun) return false;
  if (admin.mustChangePassword || admin.mustSetupTwoFactor) return false;
  if (!requestablePermission(permission)) return false;
  // The sensitive actions have their own request (services/staffRequests.js).
  if (matched?.rule?.approval) return false;
  if (!isChange(req.method)) return VIEW_SET.has(permission);
  return true;
}

/**
 * Refuses a request the account has no permission for. A staff member may
 * ask the owner instead: the answer says so (requestable), and the same
 * request sent again with OWNER_REQUEST_HEADER is kept for the owner.
 * [message]: the refusal, when not the usual one.
 */
async function denyOrAsk(req, res, { matched, permission, message = DENIED_MESSAGE }) {
  const requestable = canAskOwner(req, { matched, permission });
  const change = isChange(req.method);
  if (requestable && change && req.get?.(OWNER_REQUEST_HEADER) === '1') {
    const { request, existing, error } = await captureAction(req, { matched, permission });
    if (error) return refuse(req, res, 400, error, 'OWNER_REQUEST_INVALID');
    const tell = req.app?.get?.('io');
    if (!existing && tell) {
      try {
        tell.to('owners').emit('staff_requests', {});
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
    permissionLabel: permissionLabel(permission),
    action: matched?.rule?.action || '',
  } : {});
}

module.exports = {
  DENIED_MESSAGE,
  OWNER_REQUEST_HEADER,
  OWNER_REQUEST_REASON_HEADER,
  UPLOAD_HOURS,
  VIEW_HOURS,
  VIEW_PERMISSIONS,
  canAskOwner,
  captureAction,
  claimUploadGrant,
  createViewRequest,
  denyOrAsk,
  describeAction,
  finishUploadGrant,
  forgetViewGrants,
  isChange,
  permissionLabel,
  refuse,
  requestablePermission,
  viewGrantsFor,
  withViewGrants,
};
