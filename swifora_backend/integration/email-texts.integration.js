// The owner's words in the emails (services/emailTexts.js) through the
// server: what goes out before and after, who may, and the trial.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const { dashboard, reset, start, stop, world } = require('./orderWindowHarness');
const Admin = require('../src/models/Admin');
const OwnerSetting = require('../src/models/OwnerSetting');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');
const { createPasswordRecoveryMailer } = require('../src/services/passwordRecoveryMailer');
const { tellApproved } = require('../src/services/signupRejections');

const URL = '/admin/texts/emails';
const mails = [];
let fail = false;
const mailer = createPasswordRecoveryMailer({
  config: { smtpHost: 'mail.example.test', smtpPort: 587, smtpSecure: false, smtpFrom: 'no-reply@example.test' },
  nodemailerModule: { createTransport: () => ({ sendMail: async (mail) => { if (fail) throw new Error('down'); mails.push(mail); } }) },
});

before(async () => { await start('swifora_email_texts'); world.app.set('trialMailer', mailer); });
after(stop);
beforeEach(async () => { await reset(); mails.length = 0; fail = false; });

test('the next email goes out in the owner\'s words; back to the usual, in the usual ones', async () => {
  const owner = await dashboard();
  const page = (await owner.get(URL).expect(200)).body;
  assert.equal(page.version, 0);
  assert.ok(page.entries.every((entry) => !entry.changed));
  const approve = () => tellApproved({ email: 'd@example.test', name: 'سامر', role: 'provider', mailer });
  await approve();
  assert.equal(mails[0].subject, 'تم قبول تسجيلك في Swifora');

  const saved = (await owner.put(`${URL}/signup_approved_driver`, { title: 'أهلاً {الاسم}', body: 'صرت سائق معنا.\n<b>بلّش</b>', version: 0 }).expect(200)).body;
  assert.match(saved.message, /انقبل تسجيله كسائق.*عنوان الإيميل من «تم قبول تسجيلك في Swifora» إلى «أهلاً \{الاسم\}»/);
  await approve();
  // Plain text: nothing in it is ever read as a page.
  assert.deepEqual([mails[1].subject, mails[1].text, mails[1].html], ['أهلاً سامر', 'صرت سائق معنا.\n<b>بلّش</b>', undefined]);
  // The store's email is another one.
  await tellApproved({ email: 's@example.test', name: 'رنا', role: 'store', mailer });
  assert.equal(mails[2].subject, 'تم قبول تسجيلك في Swifora');

  await owner.put(`${URL}/signup_approved_driver`, { reset: true, version: 0 }).expect(409);
  await owner.put(`${URL}/signup_approved_driver`, { reset: true, version: 1 }).expect(200);
  await approve();
  assert.deepEqual(mails[3], mails[0]);
});

test('a code always goes out, whatever stands in the settings', async () => {
  await OwnerSetting.create({ key: 'emailTexts', version: 1, value: { recovery_code: { title: 'رمز', body: '{غير_موجود}' } } });
  resetOwnerSettingsCacheForTesting();
  await mailer.sendRecoveryCode({ to: 'a@example.test', code: '654321' });
  assert.match(mails[0].text, /code is 654321\./);
});

test('refused: staff, a link beside a secret one, an email there is not', async () => {
  const staff = await dashboard(['settings.view', 'drivers.view']);
  await staff.get(URL).expect(403);
  await staff.put(`${URL}/recovery_code`, { reset: true, version: 0 }).expect(403);
  await staff.post(`${URL}/recovery_code/try`, { title: 'x', body: '{الرمز}' }).expect(403);
  const owner = await dashboard();
  assert.match((await owner.put(`${URL}/recovery_code`, { title: 'رمز', body: '{الرمز} https://evil.example', version: 0 }).expect(400)).body.message, /رابط/);
  await owner.put(`${URL}/admin_password_reset`, { title: 'x', body: 'y', version: 0 }).expect(404);
  await owner.post(`${URL}/nothing/try`, { title: 'x', body: 'y' }).expect(404);
});

test('the trial goes to the owner\'s own address alone, once however many presses, and saves nothing', async () => {
  const owner = await dashboard();
  const { email } = await Admin.findOne({ isOwner: true }).lean();
  const typed = { title: 'رمزك', body: 'الرمز: {الرمز}', to: 'other@example.test', email: 'other@example.test' };
  assert.match((await owner.post(`${URL}/recovery_code/try`, { ...typed, body: 'بدون' }).expect(400)).body.message, /الرمز/);
  // The mail server is down: said, and it may be pressed again.
  fail = true;
  await owner.post(`${URL}/recovery_code/try`, typed).expect(502);
  fail = false;
  const both = await Promise.all([owner.post(`${URL}/recovery_code/try`, typed), owner.post(`${URL}/recovery_code/try`, typed)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 429]);
  assert.deepEqual(mails.map(({ to, subject, text }) => ({ to, subject, text })), [{ to: email, subject: 'تجربة: رمزك', text: 'الرمز: 123456' }]);
  assert.equal(await OwnerSetting.countDocuments({ key: 'emailTexts' }), 0);
});
