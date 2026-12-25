'use strict';

// The words of the emails (services/emailTexts.js): the usual ones letter
// for letter, what the owner may write, and his page.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const emails = require('../src/services/emailTexts');
const { createPasswordRecoveryMailer } = require('../src/services/passwordRecoveryMailer');
const { openPage } = require('./pageDom');

const usual = (key) => { const { title, body } = emails.viewOf(key).original; return { title, body }; };
const keys = emails.pageOf({}).entries.map((entry) => entry.key);

test('nothing written: the emails are those of before, letter for letter', async () => {
  const mails = [];
  const mailer = createPasswordRecoveryMailer({
    config: { smtpHost: 'mail.example.test', smtpPort: 587, smtpSecure: false, smtpFrom: 'no-reply@example.test' },
    nodemailerModule: { createTransport: () => ({ sendMail: async (mail) => { mails.push(mail); } }) },
  });
  await mailer.sendRecoveryCode({ to: 'a@example.test', code: '012345' });
  await mailer.sendEmailVerification({ to: 'a@example.test', name: 'رنا', link: 'https://example.test/v?token=$1' });
  await mailer.sendSignupRejected({ to: 'a@example.test', name: '', kind: 'store', reason: 'الشعار مش واضح' });
  assert.deepEqual(mails, [{
    from: 'no-reply@example.test', to: 'a@example.test', subject: 'Swifora password recovery code',
    text: 'Your Swifora password recovery code is 012345.\n\nThis code expires in 10 minutes and can be used only once.\n\nIf you did not request a password reset, ignore this email.',
  }, {
    from: 'no-reply@example.test', to: 'a@example.test', subject: 'أكّد بريدك الإلكتروني في Swifora',
    text: 'مرحباً رنا،\n\nشكراً لتسجيلك في Swifora. لتأكيد أن هذا البريد لك، افتح الرابط التالي:\n\nhttps://example.test/v?token=$1\n\nالرابط صالح لمدة 24 ساعة ويعمل مرة واحدة فقط.\nإن لم تسجّل في Swifora فتجاهل هذه الرسالة.\n\nفريق Swifora',
  }, {
    from: 'no-reply@example.test', to: 'a@example.test', subject: 'طلب التسجيل في Swifora',
    text: 'مرحباً ،\n\nنأسف، لم تتم الموافقة على طلب تسجيل متجرك في Swifora.\nالسبب: الشعار مش واضح\n\nيمكنك التسجيل من جديد من التطبيق بعد معالجة السبب.\n\nفريق Swifora',
  }]);
});

test('every usual text can be saved as it is, and that saves nothing', () => {
  assert.equal(keys.length, 9);
  for (const key of keys) assert.deepEqual(emails.inputOf(key, usual(key)), { value: null }, key);
});

test('the code and the link stay in the text, and out of the subject', () => {
  assert.match(emails.inputOf('recovery_code', { title: 'رمزك', body: 'هاد هو' }).error, /لازم يضل بالنص: \{الرمز\}/);
  assert.match(emails.inputOf('recovery_code', { title: 'رمزك {الرمز}', body: 'هاد هو {الرمز}' }).error, /مش معروف/);
  assert.match(emails.inputOf('email_verification', { title: 'أكّد', body: 'مرحبا {الاسم}' }).error, /\{الرابط\}/);
  assert.match(emails.inputOf('signup_rejected_store', { title: 'طلبك', body: 'ما انقبل' }).error, /\{السبب\}/);
  assert.match(emails.inputOf('password_changed', { title: 'x', body: 'أهلا {الاسم}' }).error, /مش معروف/);
  assert.ok(emails.inputOf('email_verification', { title: 'أهلا {الاسم}', body: 'أكّد: {الرابط}' }).value);
  assert.match(emails.inputOf('support_reply', { title: '', body: '{الرد}' }).error, /فاضي/);
  assert.match(emails.inputOf('support_reply', { title: 'x', body: `{الرد}${'ا'.repeat(2000)}` }).error, /2000/);
});

test('an email with a code or a secret link takes no other link; the others may', () => {
  for (const extra of ['https://evil.example', 'http://1.2.3.4', 'www.example.test', 'swifora.com', 'ｅｖｉｌ．com', 'help@example', 'evil。com']) {
    for (const key of ['recovery_code', 'email_verification', 'deletion_confirmation']) {
      const { title, body } = usual(key);
      assert.match(emails.inputOf(key, { title, body: `${body}\n${extra}` }).error, /رابط/, `${key} ${extra}`);
      assert.match(emails.inputOf(key, { title: `${title} ${extra}`, body }).error, /رابط/, `${key} ${extra}`);
    }
  }
  assert.ok(emails.inputOf('signup_approved_driver', { title: 'أهلا', body: 'نزّل التطبيق: https://example.test/app' }).value);
});

test('a trial has the examples in it and says it is one', () => {
  assert.deepEqual(emails.trialOf('recovery_code', { title: 'رمزك', body: 'الرمز: {الرمز}' }), { subject: 'تجربة: رمزك', text: 'الرمز: 123456' });
  assert.ok(emails.trialOf('recovery_code', { title: 'رمزك', body: 'بدون' }).error);
  for (const key of keys) assert.doesNotMatch(emails.trialOf(key, usual(key)).text, /[{}]/, key);
});

test('the page: the email as it arrives, a trial of what is typed, then the save', async () => {
  const page = openPage({
    files: ['text-settings.js'],
    ids: ['page-email-texts', 'listModal', 'listModalTitle', 'listModalSub', 'listModalContent'],
    answers: async (url, init) => {
      if (init.method === 'POST') return { body: { success: true, message: 'انبعتت تجربة إلى owner@example.test.' } };
      if (init.method === 'PUT') {
        const { title, body } = JSON.parse(init.body);
        return { body: { success: true, version: 1, entry: emails.viewOf('recovery_code', { title, body }) } };
      }
      return { body: { success: true, version: 0, ...emails.pageOf({}) } };
    },
  });
  const section = page.elements['page-email-texts'];
  section.dataset.texts = 'emails';
  const box = Object.assign(page.document.createElement('div'), { className: 'text-settings-body' });
  section.append(box);
  await page.open('email-texts');
  assert.equal(box.querySelectorAll('.text-entry').length, 9);
  assert.equal(page.button('رنّتها مطفية', box), undefined);
  await page.press('نسي كلمة المرور', box);
  const window = page.elements.listModalContent;
  assert.match(window.textContent, /10 دقايق/);
  assert.match(window.querySelector('.text-preview').textContent, /code is 123456/);
  await page.type(window.querySelector('textarea'), 'رمزك {الرمز}');
  await page.press('ابعت تجربة لإيميلي', window);
  assert.deepEqual(page.asked.at(-1), { url: '/admin/texts/emails/recovery_code/try', method: 'POST', body: { title: 'Swifora password recovery code', body: 'رمزك {الرمز}' } });
  assert.match(window.textContent, /انبعتت تجربة إلى owner@example\.test/);
  assert.equal(page.elements.listModal.classList.contains('show'), true);
  await page.submit(window);
  assert.deepEqual(page.asked.at(-1).body, { title: 'Swifora password recovery code', body: 'رمزك {الرمز}', version: 0 });
  assert.match(box.textContent, /رمزك 123456/);
});
