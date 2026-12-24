// An action the owner added to «شو بده موافقتك» waits for his yes, and what
// it is about may change meanwhile: the order got another driver, somebody
// saved the same form. Then his yes runs nothing: the staff member asks
// again over what is there now.
const crypto = require('node:crypto');
const StaffActivity = require('../models/StaffActivity');
const { FIELD_LABELS, snapshot } = require('./staffActivity');

// Looked at whatever the action sends: a record that moved on.
const STATE_FIELDS = Object.freeze(['status', 'deleted', 'providerId', 'deliveryOrderId', 'frozenUntil', 'isActive', 'implemented']);
// Sent under another name than the record has.
const RECORD_NAMES = Object.freeze({ phone: 'phoneNumbers' });
const SECRET = /pass|secret|token|otp|recovery/i;

const print = (value) => crypto.createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);

const recordOf = (matched) => {
  const [kind, param] = matched?.rule?.target || [];
  return kind && param !== 'created' ? snapshot(kind, matched.params?.[param]) : null;
};

/** What the action was asked over, [body] being what it sends: { field: print }, or null without a record. */
async function seenBy(matched, body) {
  const record = await recordOf(matched);
  if (!record) return null;
  const sent = Object.keys(body || {}).map((key) => (record[key] === undefined && RECORD_NAMES[key]) || key);
  return Object.fromEntries([...new Set([...STATE_FIELDS, ...sent])]
    .filter((field) => field in record && !SECRET.test(field))
    .map((field) => [field, print(record[field])]));
}

/** Why [request] is stale, in the owner's words, or '' when it may run. */
async function staleBecause(request, matched) {
  if (request.seen) {
    const record = await recordOf(matched);
    if (!record) return 'اللي انطلب عليه هالإجراء ما عاد موجود، فما تنفّذ إشي.';
    const moved = [...new Set([...Object.keys(request.seen), ...STATE_FIELDS.filter((field) => field in record)])]
      .filter((field) => (request.seen[field] || print(null)) !== print(record[field]))
      .map((field) => FIELD_LABELS[field] || field);
    if (moved.length) return `تغيّر من بعد ما انطلب: ${moved.join('، ')}. ما تنفّذ إشي، وبيقدر الموظف يطلبه من جديد.`;
  }
  // The same form or setting saved by somebody since then.
  const { method, path } = request.call || {};
  const saved = ['PUT', 'DELETE'].includes(method) && await StaffActivity.exists({
    // (202: a request that was only sent to the owner.)
    method, path: String(path).split('?')[0], success: true, denied: false, statusCode: { $ne: 202 }, at: { $gt: request.createdAt },
  });
  return saved ? 'حدا من الفريق عمل نفس الإجراء من بعد ما انطلب. ما تنفّذ إشي، وبيقدر الموظف يطلبه من جديد.' : '';
}

module.exports = { seenBy, staleBecause };
