// SMS to sign-ups from the owner's phone (services/signupSms.js): numbers,
// the gateway's passphrase encryption, the texts and the request sent.
const { afterEach, test } = require('node:test');
const assert = require('node:assert/strict');

const crypto = require('node:crypto');

const sms = require('../src/services/signupSms');

// What the phone does with an encrypted field (the gateway's format).
function decryptField(value, passphrase) {
  const [, , iterationsPart, saltPart, dataPart] = String(value).split('$');
  const iterations = Number(String(iterationsPart).replace('i=', ''));
  const salt = Buffer.from(saltPart, 'base64');
  const key = crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha1');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, salt);
  return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64')), decipher.final()]).toString('utf8');
}

const ENV_KEYS = ['SMS_GATEWAY_USER', 'SMS_GATEWAY_PASSWORD', 'SMS_GATEWAY_PASSPHRASE', 'SMS_GATEWAY_URL'];
const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  sms.setSmsFetchForTests(null);
});

test('numbers go out in international form: 059 and 056 Palestinian, other 05X Israeli', () => {
  assert.equal(sms.toInternational('0599123456'), '+970599123456');
  assert.equal(sms.toInternational('056 912 3456'), '+970569123456');
  assert.equal(sms.toInternational('0521234567'), '+972521234567');
  assert.equal(sms.toInternational('+972599123456'), '+972599123456');
  assert.equal(sms.toInternational('00970599123456'), '+970599123456');
  assert.equal(sms.toInternational('٠٥٩٩١٢٣٤٥٦'), '+970599123456');
  assert.equal(sms.toInternational('022981234'), '');
  assert.equal(sms.toInternational(''), '');
});

test('the passphrase encryption is the gateway format and comes back', () => {
  const value = sms.encryptField('مرحبا +970599123456', 'secret pass', { iterations: 1000 });
  const parts = value.split('$');
  assert.equal(parts.length, 5);
  assert.equal(parts[1], 'aes-256-cbc/pbkdf2-sha1');
  assert.equal(parts[2], 'i=1000');
  assert.equal(Buffer.from(parts[3], 'base64').length, 16);
  assert.equal(decryptField(value, 'secret pass'), 'مرحبا +970599123456');
  assert.throws(() => decryptField(value, 'wrong pass'));
});

test('the texts say who, and a refusal carries its reason clipped', () => {
  assert.match(sms.signupSmsText({ role: 'provider', outcome: 'approved' }), /كسائق/);
  assert.match(sms.signupSmsText({ role: 'store', outcome: 'approved' }), /متجرك/);
  const refused = sms.signupSmsText({ role: 'provider', outcome: 'rejected', reason: 'الصورة غير واضحة' });
  assert.match(refused, /السبب: الصورة غير واضحة\./);
  const long = sms.signupSmsText({ role: 'store', outcome: 'rejected', reason: 'س'.repeat(300) });
  assert.ok(long.length < 220);
  assert.match(long, /…/);
});

test('nothing goes out without the phone set up', async () => {
  delete process.env.SMS_GATEWAY_USER;
  delete process.env.SMS_GATEWAY_PASSWORD;
  let called = false;
  sms.setSmsFetchForTests(async () => { called = true; return { ok: true }; });
  assert.equal(sms.smsConfigured(), false);
  assert.deepEqual(await sms.sendSms({ phone: '0599123456', text: 'x' }), { sent: false, reason: 'not-configured' });
  assert.equal(called, false);
});

test('the gateway gets the text and the number, with basic auth', async () => {
  process.env.SMS_GATEWAY_USER = 'user1';
  process.env.SMS_GATEWAY_PASSWORD = 'pass1';
  delete process.env.SMS_GATEWAY_PASSPHRASE;
  delete process.env.SMS_GATEWAY_URL;
  const calls = [];
  sms.setSmsFetchForTests(async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 202 };
  });
  assert.deepEqual(await sms.sendSms({ phone: '0599123456', text: 'أهلاً' }), { sent: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, sms.DEFAULT_URL);
  assert.equal(calls[0].options.headers.Authorization, `Basic ${Buffer.from('user1:pass1').toString('base64')}`);
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    textMessage: { text: 'أهلاً' },
    phoneNumbers: ['+970599123456'],
  });
});

test('with a passphrase the text and the number travel encrypted', async () => {
  process.env.SMS_GATEWAY_USER = 'user1';
  process.env.SMS_GATEWAY_PASSWORD = 'pass1';
  process.env.SMS_GATEWAY_PASSPHRASE = 'phone secret';
  let body = null;
  sms.setSmsFetchForTests(async (url, options) => {
    body = JSON.parse(options.body);
    return { ok: true, status: 202 };
  });
  assert.deepEqual(await sms.sendSms({ phone: '0521234567', text: 'تجربة' }), { sent: true });
  assert.equal(body.isEncrypted, true);
  assert.equal(decryptField(body.textMessage.text, 'phone secret'), 'تجربة');
  assert.equal(decryptField(body.phoneNumbers[0], 'phone secret'), '+972521234567');
});

test('a gateway that fails or does not answer is reported, never thrown', async () => {
  process.env.SMS_GATEWAY_USER = 'user1';
  process.env.SMS_GATEWAY_PASSWORD = 'pass1';
  delete process.env.SMS_GATEWAY_PASSPHRASE;
  sms.setSmsFetchForTests(async () => ({ ok: false, status: 401 }));
  assert.deepEqual(await sms.sendSms({ phone: '0599123456', text: 'x' }), { sent: false, reason: 'gateway', status: 401 });
  sms.setSmsFetchForTests(async () => { throw new Error('timeout'); });
  assert.deepEqual(await sms.sendSms({ phone: '0599123456', text: 'x' }), { sent: false, reason: 'gateway' });
  assert.deepEqual(await sms.sendSms({ phone: '123', text: 'x' }), { sent: false, reason: 'bad-number' });
});
