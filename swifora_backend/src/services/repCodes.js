// The reps' codes (the owner, 2026-12-25): 16 characters the system makes,
// from letters and digits that no eye takes for another (no 0 O 1 I L), so
// nobody guesses one (31^16). Shown in groups of four, and typed any way:
// small letters, spaces, dashes.
const crypto = require('node:crypto');
const FieldRep = require('../models/FieldRep');
const { governorateKey } = require('./registrationLocation');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 16;
const TYPED_MAX = 64;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const makeCode = () => Array.from({ length: LENGTH }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
/** The secret of a private link: 256 random bits. */
const makeToken = () => crypto.randomBytes(32).toString('base64url');
const isToken = (value) => typeof value === 'string' && TOKEN.test(value);

/** «K7QX-M4RT-9WHD-P3VC» */
const shownCode = (code) => String(code || '').match(/.{1,4}/g)?.join('-') || '';

/** What was typed as the code is kept, or '' when it cannot be one. Direction marks a copy may bring go too. */
function typedCode(value) {
  if (typeof value !== 'string' || value.length > TYPED_MAX) return '';
  const code = value.replace(/[\s\-‐-―−_.\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').toUpperCase();
  return code.length === LENGTH && [...code].every((char) => ALPHABET.includes(char)) ? code : '';
}

/** Whether a sign-up came with a code at all. */
const hasCode = (value) => typeof value === 'string' && value.trim() !== '';

const refusal = (code, error, extra = {}) => ({ problem: { error, code, ...extra } });

/**
 * The rep whose code is [value], for an account of [place] ({ governorate,
 * area }): { rep }, or { problem: { error, code } } for whoever is signing up.
 * A stopped rep's code is answered like one that does not exist.
 */
async function repOfCode(value, place) {
  const code = typedCode(value);
  const rep = code ? await FieldRep.findOne({ code, stoppedAt: null }).lean() : null;
  if (!rep) return refusal('REP_CODE_INVALID', 'كود المندوب مش صحيح. تأكد منه، أو كمّل بدونه.');
  const governorate = governorateKey(place);
  if (!governorate) return refusal('REP_CODE_NEEDS_PLACE', 'اختار محافظتك أول، وبعدها اكتب كود المندوب.');
  if (governorate !== rep.governorate) {
    return refusal('REP_CODE_OTHER_GOVERNORATE', `هالكود لمحافظة ${rep.governorate}. امسحه وكمّل بدونه.`, { governorate: rep.governorate });
  }
  return { rep };
}

module.exports = {
  ALPHABET, hasCode, isToken, makeCode, makeToken, repOfCode, shownCode, typedCode,
};
