// Who to message after the team accepts or refuses a sign-up (the owner,
// 2026-12-16): the dashboard opens a message box with ready texts, and the
// owner sends one from their own phone (SMS or WhatsApp) — no phone app or
// gateway on the server (public/js/signup-message.js).
//
// The answer carries the name and the number as signed up, and the number in
// international form for the links (sms:, wa.me); empty if it is not a
// mobile number from here.

/**
 * A mobile number in international form (+970… or +972…), or ''.
 * 059 and 056 are Palestinian (+970); other 05X are Israeli networks (+972).
 * Accepts +970/+972, a leading 00, spaces and dashes, and Arabic digits.
 */
function toInternational(value) {
  const digits = String(value || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[^\d+]/g, '')
    .replace(/^00/, '+');
  let match = /^\+(970|972)(5\d{8})$/.exec(digits);
  if (match) return `+${match[1]}${match[2]}`;
  match = /^0(5\d{8})$/.exec(digits);
  if (!match) return '';
  const national = match[1];
  const palestinian = national.startsWith('59') || national.startsWith('56');
  return `+${palestinian ? '970' : '972'}${national}`;
}

/** The contact the dashboard's message box needs. */
function signupContact({ name, phone, role, outcome, reason = '' }) {
  return {
    name: String(name || '').trim(),
    phone: String(phone || '').trim(),
    international: toInternational(phone),
    role,
    outcome,
    ...(outcome === 'rejected' ? { reason: String(reason || '') } : {}),
  };
}

module.exports = { signupContact, toInternational };
