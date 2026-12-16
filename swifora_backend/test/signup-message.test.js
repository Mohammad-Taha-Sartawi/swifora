// The message after accepting or refusing a sign-up (the owner, 2026-12-16):
// ready texts the owner picks, edits or replaces, sent from their own phone
// (sms: or WhatsApp). Runs signup-message.js's own code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { signupContact, toInternational } = require('../src/services/signupContact');

const root = path.join(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'src/public/js/signup-message.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src/public/js/main.js'), 'utf8');
const view = fs.readFileSync(path.join(root, 'src/views/admin/index.ejs'), 'utf8');

function page() {
  const context = {};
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
  assert.equal((main.match(/showSignupMessage\(data\.message, data\.contact\)/g) || []).length, 4);
  assert.match(view, /<script src="\/js\/signup-message\.js\?v=<%= assetVersion %>"><\/script>/);
  // The refusal's reason keeps its letters; only spaces are collapsed.
  assert.match(main, /String\(answer\)\.replace\(\/\\s\+\/g, ' '\)\.trim\(\)/);
});
