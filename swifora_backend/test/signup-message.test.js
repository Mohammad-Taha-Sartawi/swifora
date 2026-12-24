// The message after accepting or refusing a sign-up (the owner, 2026-12-16):
// ready texts the owner picks, edits or replaces, sent from their own phone
// (sms: or WhatsApp). Runs signup-message.js's own code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { signupContact, toInternational } = require('../src/services/signupContact');
const { readyTextsPage } = require('./readyTextsPage');

const root = path.join(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'src/public/js/signup-message.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src/public/js/main.js'), 'utf8');
const view = fs.readFileSync(path.join(root, 'src/views/admin/index.ejs'), 'utf8');

function page(saved) {
  const context = readyTextsPage(saved);
  vm.createContext(context);
  vm.runInContext(script, context);
  return context;
}

test('numbers become international: 059 and 056 are +970, other 05X +972', () => {
  assert.equal(toInternational('0599123456'), '+970599123456');
  assert.equal(toInternational('056-912 3456'), '+970569123456');
  assert.equal(toInternational('0521234567'), '+972521234567');
  assert.equal(toInternational('00970599123456'), '+970599123456');
  assert.equal(toInternational('+972 52 123 4567'), '+972521234567');
  assert.equal(toInternational('٠٥٩٩١٢٣٤٥٦'), '+970599123456');
  assert.equal(toInternational('022951234'), '');
  assert.equal(toInternational(''), '');
});

test('the contact: the reason only for a refusal', () => {
  assert.deepEqual(signupContact({ name: ' رنا ', phone: '0599123456', role: 'store', outcome: 'approved', reason: 'x' }), {
    name: 'رنا', phone: '0599123456', international: '+970599123456', role: 'store', outcome: 'approved',
  });
  assert.equal(signupContact({ name: 'رنا', phone: '1', role: 'provider', outcome: 'rejected', reason: 'السبب' }).reason, 'السبب');
});

test('an accepted driver: ready texts with the name and how to start, the last one empty to write', () => {
  const { signupMessageChoices } = page();
  const choices = signupMessageChoices({ name: 'أحمد', role: 'provider', outcome: 'approved' });
  assert.ok(choices.length >= 3);
  assert.match(choices[0].text, /^أهلاً أحمد، تمت الموافقة على تسجيلك كسائق في سويفورا/);
  assert.match(choices[0].text, /استقبال الطلبات/);
  assert.match(choices[1].text, /^مبروك أحمد!/);
  assert.ok(choices.some((choice) => choice.text.includes('https://play.google.com/store/apps/details?id=com.swifora.app')));
  assert.deepEqual({ ...choices.at(-1) }, { label: 'رسالة من عندي', text: '' });
  for (const choice of choices) assert.ok(choice.label);
});

test('an accepted store, and no name: still a proper greeting', () => {
  const { signupMessageChoices } = page();
  const choices = signupMessageChoices({ name: '', role: 'store', outcome: 'approved' });
  assert.match(choices[0].text, /^أهلاً، تمت الموافقة على متجرك/);
  assert.match(choices[1].text, /^مبروك! متجرك صار فعّال/);
});

test('a refusal carries the reason, once, without a doubled full stop', () => {
  const { signupMessageChoices } = page();
  const choices = signupMessageChoices({ name: 'سامي', role: 'store', outcome: 'rejected', reason: 'الموقع غير صحيح.' });
  assert.match(choices[0].text, /لم تتم الموافقة على طلب تسجيل متجرك في سويفورا\. السبب: الموقع غير صحيح\. تقدر تسجّل من جديد/);
  assert.match(choices[1].text, /بحاجة لتعديل: الموقع غير صحيح\./);
  assert.equal(choices.at(-1).text, '');
  const driver = signupMessageChoices({ name: 'سامي', role: 'provider', outcome: 'rejected', reason: 'x' });
  assert.match(driver[0].text, /طلب تسجيلك كسائق/);
});

test('the links open the owner\'s phone with the number and the text; none for a number from elsewhere', () => {
  const { signupMessageLinks } = page();
  const links = signupMessageLinks({ international: '+970599123456' }, 'أهلاً & مرحبا');
  const body = encodeURIComponent('أهلاً & مرحبا');
  assert.equal(links.sms, `sms:+970599123456?&body=${body}`);
  assert.equal(links.whatsapp, `https://wa.me/970599123456?text=${body}`);
  assert.deepEqual({ ...signupMessageLinks({ international: '' }, 'x') }, { sms: '', whatsapp: '' });
  assert.deepEqual({ ...signupMessageLinks({ international: '+12025550123' }, 'x') }, { sms: '', whatsapp: '' });
});

test('the dashboard opens the box after each acceptance and refusal, and loads the script', () => {
  // 4 acceptances and refusals, and the account card's «تأكيد عبر رسالة» (2026-12-16).
  assert.equal((main.match(/showSignupMessage\(data\.message, data\.contact\)/g) || []).length, 5);
  assert.match(view, /<script src="\/js\/signup-message\.js\?v=<%= assetVersion %>"><\/script>/);
  // The refusal's reason keeps its letters; only spaces are collapsed.
  assert.match(main, /String\(answer\)\.replace\(\/\\s\+\/g, ' '\)\.trim\(\)/);
});

// The email confirmation link by message, when the email does not arrive
// (the owner, 2026-12-16).
test('an approval whose email is not confirmed offers the link first, and says both ways', () => {
  const { signupMessageChoices, signupMessageHint } = page();
  const link = 'https://api.swifora.com/verify-email?token=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const contact = { name: 'رنا', role: 'store', outcome: 'approved', confirmLink: link };
  const choices = signupMessageChoices(contact);
  assert.equal(choices[0].label, 'ترحيب مع رابط تأكيد البريد');
  assert.ok(choices[0].text.includes(link));
  assert.equal(choices.length, 5);
  assert.equal(choices.at(-1).text, '');
  assert.match(signupMessageHint(contact), /عبر البريد[\s\S]*عبر رسالة/);
  // Confirmed already: no link and the usual texts.
  const plain = signupMessageChoices({ ...contact, confirmLink: '' });
  assert.equal(plain.length, 4);
  assert.ok(plain.every((choice) => !choice.text.includes('verify-email')));
  assert.doesNotMatch(signupMessageHint({ ...contact, confirmLink: '' }), /عبر رسالة/);
});

test('the card\'s confirm-by-message box: the link in every ready text, never a bad one', () => {
  const { signupMessageChoices, signupMessageHint } = page();
  const link = 'https://api.swifora.com/verify-email?token=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const choices = signupMessageChoices({ name: 'سامي', role: 'provider', outcome: 'confirm', confirmLink: link });
  assert.equal(choices.map((c) => c.label).join('|'), 'رابط التأكيد|قصيرة|رسالة من عندي');
  assert.ok(choices.slice(0, 2).every((c) => c.text.includes(link)));
  assert.match(signupMessageHint({ outcome: 'confirm' }), /لا تحذفه/);
  const bad = signupMessageChoices({ outcome: 'confirm', confirmLink: 'javascript:alert(1)' });
  assert.equal(bad.length, 1);
  assert.equal(bad[0].text, '');
});

// The refusal: ready reasons like the acceptance's ready texts (the owner,
// 2026-12-20: «ضيف مثلا انه الاسم مش مزبوط عدة خيارات»).
test('a refusal offers ready reasons for its kind, a wrong name among them', () => {
  const { signupRejectReasons } = page();
  const driver = signupRejectReasons('provider');
  const store = signupRejectReasons('store');
  assert.ok(driver.length >= 6 && store.length >= 6);
  assert.ok(driver.some((reason) => /الاسم/.test(reason.text) && /الهوية/.test(reason.text)));
  assert.ok(driver.some((reason) => /رخصة/.test(reason.text)));
  assert.ok(store.some((reason) => /اسم المتجر/.test(reason.text)));
  assert.ok(store.some((reason) => /الخريطة/.test(reason.text)));
  assert.ok(!store.some((reason) => /رخصة/.test(reason.text)));
  for (const reason of [...driver, ...store]) {
    assert.ok(reason.label && reason.text.length >= 3 && reason.text.length <= 120);
  }
});

test('the picked reasons and the added line make one reason, no doubled stops', () => {
  const { signupRejectionText } = page();
  assert.equal(signupRejectionText(['الاسم مش مزبوط', 'صورة الهوية مش واضحة'], '  والرخصة   منتهية. '), 'الاسم مش مزبوط، وصورة الهوية مش واضحة، والرخصة منتهية');
  assert.equal(signupRejectionText([], 'سبب'), 'سبب');
  assert.equal(signupRejectionText([], '   '), '');
});

test('after a refusal: as many ready texts as after an acceptance, each with the reason', () => {
  const { signupMessageChoices } = page();
  const choices = signupMessageChoices({ name: 'سامي', role: 'provider', outcome: 'rejected', reason: 'الاسم مش مزبوط' });
  assert.equal(choices.length, 6);
  assert.equal(choices.at(-1).text, '');
  for (const choice of choices.slice(0, -1)) assert.ok(choice.text.includes('الاسم مش مزبوط'), choice.label);
  assert.ok(choices.some((choice) => choice.text.includes('https://play.google.com/store/apps/details?id=com.swifora.app')));
});

test('the dashboard asks the refusal with the ready reasons, the kind passed', () => {
  assert.match(main, /askRejectionReason\('طلب هذا السائق', 'provider'\)/);
  assert.match(main, /askRejectionReason\('طلب هذا المتجر', 'store'\)/);
  assert.match(main, /askSignupRejection\(\{ role, what \}\)/);
});
