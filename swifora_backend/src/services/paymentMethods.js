'use strict';

// How a payment the team records by hand reached the platform, and the note
// written with it (the owner, 2026-12-24). A payment without them (older
// ones, one confirmed with a code) says nothing more than it did.
const PAY_VIA_LABELS = Object.freeze({ cash: 'كاش', transfer: 'تحويل', wallet: 'محفظة' });
const PAY_NOTE_MAX = 300;

// The driver's part payments: they lower what he owes without closing the
// period, so the dues and the invoices show them on their own line.
const MANUAL_PARTIAL = 'manual_admin_partial';
const PARTIAL_METHODS = Object.freeze(['driver_code_partial', MANUAL_PARTIAL]);

/** { payVia, note } of a request, or { error }. */
function paymentExtras(body = {}) {
  const payVia = body.payVia === undefined || body.payVia === null ? '' : body.payVia;
  if (payVia !== '' && !Object.hasOwn(PAY_VIA_LABELS, payVia)) return { error: 'اختار طريقة الدفع: كاش أو تحويل أو محفظة.' };
  if (body.note !== undefined && body.note !== null && typeof body.note !== 'string') return { error: 'نص الملاحظة غير صحيح.' };
  const note = String(body.note || '').replace(/\s+/g, ' ').trim();
  if (note.length > PAY_NOTE_MAX) return { error: `الملاحظة ${PAY_NOTE_MAX} حرف كحد أقصى.` };
  return { payVia, note };
}

/** «كاش · وصلت مع أحمد», or ''. */
function payText({ payVia, note } = {}) {
  return [PAY_VIA_LABELS[payVia] || '', note || ''].filter(Boolean).join(' · ');
}

module.exports = {
  MANUAL_PARTIAL,
  PARTIAL_METHODS,
  PAY_NOTE_MAX,
  PAY_VIA_LABELS,
  payText,
  paymentExtras,
};
