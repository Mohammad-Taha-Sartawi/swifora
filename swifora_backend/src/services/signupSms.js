// SMS to drivers and stores when the team accepts or refuses their sign-up
// (the owner, 2026-12-16: many never came back, as nothing told them).
//
//  * The messages leave from an Android phone running «SMS Gateway for
//    Android» (github.com/capcom6/android-sms-gateway), in its cloud mode:
//    the server posts to its API, the phone sends the SMS from its SIM.
//  * Its login and password, and an optional passphrase (the app's
//    encryption: the text and the number travel encrypted), are in the
//    server's environment: SMS_GATEWAY_USER, SMS_GATEWAY_PASSWORD,
//    SMS_GATEWAY_PASSPHRASE; SMS_GATEWAY_URL for a private server.
//  * The owner switches it on and off in the dashboard's settings (key
//    'signupSms', off by default), and may send a test message.
//  * Sending never holds up an approval: it is not awaited, and a failure
//    is only logged (the email and the app still tell them).
const crypto = require('node:crypto');
const AppFeature = require('../models/AppFeature');

const KEY = 'signupSms';
const DEFAULT_URL = 'https://api.sms-gate.app/3rdparty/v1/messages';
const TIMEOUT_MS = 15 * 1000;
const PBKDF2_ITERATIONS = 75000;
// A refusal's reason in the SMS: SMS in Arabic is 70 letters a part.
const REASON_MAX = 80;

let fetchOverride = null;

/** Tests: the fetch used to reach the gateway (null: the real one). */
function setSmsFetchForTests(fn) {
  fetchOverride = fn;
}

function gatewayConfig(env = process.env) {
  const user = String(env.SMS_GATEWAY_USER || '').trim();
  const password = String(env.SMS_GATEWAY_PASSWORD || '').trim();
  if (!user || !password) return null;
  const url = String(env.SMS_GATEWAY_URL || '').trim() || DEFAULT_URL;
  const passphrase = String(env.SMS_GATEWAY_PASSPHRASE || '');
  return { user, password, url, passphrase };
}

/** Whether the phone's login is set on the server. */
function smsConfigured() {
  return Boolean(gatewayConfig());
}

/**
 * The number in international form for the gateway: 059 and 056 are
 * Palestinian (+970), the other 05X networks Israeli (+972). '' when it is
 * not a mobile number the app accepts.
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

/**
 * The app's passphrase encryption (docs.sms-gate.app/privacy/encryption):
 * AES-256-CBC, the key from PBKDF2-SHA1 of the passphrase with a random
 * 16-byte salt, which is also the IV.
 */
function encryptField(text, passphrase, { iterations = PBKDF2_ITERATIONS, salt = crypto.randomBytes(16) } = {}) {
  const key = crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha1');
  const cipher = crypto.createCipheriv('aes-256-cbc', key, salt);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return `$aes-256-cbc/pbkdf2-sha1$i=${iterations}$${salt.toString('base64')}$${data.toString('base64')}`;
}

/** { enabled, updatedAt } (off when it was never switched on). */
async function signupSmsState() {
  const doc = await AppFeature.findOne({ key: KEY }).select('enabled updatedAt').lean();
  return { enabled: doc?.enabled === true, updatedAt: doc?.updatedAt || null };
}

async function setSignupSms(enabled) {
  const doc = await AppFeature.findOneAndUpdate(
    { key: KEY },
    { $set: { enabled: enabled === true, updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return { enabled: doc.enabled === true, updatedAt: doc.updatedAt };
}

/**
 * Sends [text] to [phone] through the phone: { sent: true } or
 * { sent: false, reason } ('not-configured', 'bad-number', 'gateway').
 */
async function sendSms({ phone, text }) {
  const config = gatewayConfig();
  if (!config) return { sent: false, reason: 'not-configured' };
  const number = toInternational(phone);
  if (!number) return { sent: false, reason: 'bad-number' };
  const encrypt = Boolean(config.passphrase);
  const body = {
    textMessage: { text: encrypt ? encryptField(text, config.passphrase) : text },
    phoneNumbers: [encrypt ? encryptField(number, config.passphrase) : number],
    ...(encrypt ? { isEncrypted: true } : {}),
  };
  const auth = Buffer.from(`${config.user}:${config.password}`).toString('base64');
  try {
    const res = await (fetchOverride || fetch)(config.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error('Signup SMS not sent: the gateway answered', res.status);
      return { sent: false, reason: 'gateway', status: res.status };
    }
    return { sent: true };
  } catch (error) {
    console.error('Signup SMS not sent:', String(error?.name || error?.message || error).split('\n')[0]);
    return { sent: false, reason: 'gateway' };
  }
}

function clip(text, max) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** The SMS a driver ('provider') or a store gets on the team's answer. */
function signupSmsText({ role, outcome, reason = '' }) {
  const store = role === 'store';
  if (outcome === 'approved') {
    return store
      ? 'سويفورا: تمت الموافقة على متجرك ✅ ادخل للتطبيق بنفس البريد وكلمة المرور، وافتح متجرك لتستقبل الطلبات.'
      : 'سويفورا: تمت الموافقة على تسجيلك كسائق ✅ ادخل للتطبيق بنفس البريد وكلمة المرور، وشغّل «استقبال الطلبات».';
  }
  const why = clip(reason, REASON_MAX);
  return `سويفورا: نعتذر، لم تتم الموافقة على ${store ? 'طلب متجرك' : 'طلب تسجيلك'}.${why ? ` السبب: ${why}.` : ''} تقدر تسجّل من جديد بعد معالجته.`;
}

/**
 * Tells a sign-up of the team's answer by SMS, when the owner switched it
 * on and the phone is set up. Never throws; route handlers do not wait.
 */
async function tellSignupBySms({ phone, role, outcome, reason = '' }) {
  try {
    if (!phone || !smsConfigured()) return { sent: false, reason: 'not-configured' };
    const { enabled } = await signupSmsState();
    if (!enabled) return { sent: false, reason: 'off' };
    return await sendSms({ phone, text: signupSmsText({ role, outcome, reason }) });
  } catch (error) {
    console.error('Signup SMS failed:', String(error?.message || error).split('\n')[0]);
    return { sent: false, reason: 'error' };
  }
}

module.exports = {
  KEY,
  DEFAULT_URL,
  encryptField,
  sendSms,
  setSignupSms,
  setSmsFetchForTests,
  signupSmsState,
  signupSmsText,
  smsConfigured,
  tellSignupBySms,
  toInternational,
};
