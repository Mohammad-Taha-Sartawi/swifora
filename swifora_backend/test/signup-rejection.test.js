// A refused sign-up is told why (services/signupRejections.js): the reason
// the team writes, the email that carries it, and the sign-in message.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPasswordRecoveryMailer } = require('../src/services/passwordRecoveryMailer');
const {
  rejectionReasonFrom,
  rejectionMessage,
  recordRejection,
  tellApproved,
} = require('../src/services/signupRejections');

function fakeMailer() {
  const mails = [];
  const mailer = createPasswordRecoveryMailer({
    config: {
      smtpHost: 'mail.swifora.com', smtpPort: 587, smtpSecure: false,
      smtpFrom: 'no-reply@swifora.com', smtpUser: '', smtpPass: '',
    },
    nodemailerModule: { createTransport: () => ({ sendMail: async (m) => { mails.push(m); } }) },
  });
  return { mailer, mails };
}

test('the team must write a reason, tidied, of 3 to 300 letters', () => {
  assert.ok(rejectionReasonFrom({}).error);
  assert.ok(rejectionReasonFrom({ reason: '  a ' }).error);
  assert.ok(rejectionReasonFrom({ reason: 'x'.repeat(301) }).error);
  assert.deepEqual(rejectionReasonFrom({ reason: '  الصور   غير واضحة ' }), { reason: 'الصور غير واضحة' });
});

test('the sign-in message says it was refused, why, and that signing up again is allowed', () => {
  const message = rejectionMessage('الصور غير واضحة');
  assert.match(message, /تم رفض طلب تسجيلك/);
  assert.match(message, /السبب: الصور غير واضحة/);
  assert.match(message, /التسجيل من جديد/);
});

test('the reason is emailed to a driver and to a store owner, in Arabic', async () => {
  const { mailer, mails } = fakeMailer();
  const driver = await recordRejection({
    pending: { email: 'driver@example.test', fullName: 'سائق' },
    role: 'provider',
    reason: 'الرخصة منتهية',
    mailer,
  });
  const store = await recordRejection({
    pending: { email: 'store@example.test', ownerName: 'صاحب المتجر' },
    role: 'store',
    reason: 'خارج مناطق الخدمة',
    mailer,
  });
  assert.equal(driver.emailed, true);
  assert.equal(store.emailed, true);
  assert.equal(mails[0].to, 'driver@example.test');
  assert.match(mails[0].text, /طلب تسجيلك كسائق/);
  assert.match(mails[0].text, /السبب: الرخصة منتهية/);
  assert.match(mails[1].text, /مرحباً صاحب المتجر/);
  assert.match(mails[1].text, /طلب تسجيل متجرك/);
});

test('a failed email is not an error: signing in still says why', async () => {
  const mailer = { sendSignupRejected: async () => { throw new Error('SMTP down'); } };
  const result = await recordRejection({ pending: { email: 'x@example.test' }, role: 'store', reason: 'سبب', mailer });
  assert.equal(result.emailed, false);
});

test('an accepted driver or store is told by email that they can sign in', async () => {
  const { mailer, mails } = fakeMailer();
  assert.equal(await tellApproved({ email: 'd@example.test', name: 'سامر', role: 'provider', mailer }), true);
  assert.equal(await tellApproved({ email: 's@example.test', name: 'صاحب المتجر', role: 'store', mailer }), true);
  assert.equal(mails[0].to, 'd@example.test');
  assert.equal(mails[0].subject, 'تم قبول تسجيلك في Swifora');
  assert.match(mails[0].text, /مرحباً سامر/);
  assert.match(mails[0].text, /طلب تسجيلك كسائق/);
  assert.match(mails[0].text, /استقبال الطلبات/);
  assert.match(mails[1].text, /طلب تسجيل متجرك/);
  assert.match(mails[1].text, /افتح متجرك/);

  // No email, or mail down: nothing breaks.
  assert.equal(await tellApproved({ email: '', role: 'store', mailer }), false);
  const down = { sendSignupApproved: async () => { throw new Error('SMTP down'); } };
  assert.equal(await tellApproved({ email: 'x@example.test', role: 'provider', mailer: down }), false);
});
