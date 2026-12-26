// The rep's own page (views/admin/rep-page.ejs) and its copy button
// (public/js/rep-page.js), on a new phone and on an old one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const time = require('../src/services/displayTime');

const read = (file) => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');
const REP = {
  name: 'سامر عودة', governorate: 'نابلس', active: true, code: 'K7QX-M4RT-9WHD-P3VC', drivers: 12, stores: 3, left: 60, paid: 120,
  driverPercent: 30, storePercent: 20, months: 6, payments: [{ day: '2026-12-01', amount: 70 }],
};
const words = (rep, why = '') => ejs.render(read('views/admin/rep-page.ejs'), { rep: rep && { ...REP, ...rep }, why, time })
  .replace(/<title>.*<\/title>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('his name, what is left, what he took, his code, the two counts and his payments', () => {
  const text = words({});
  for (const part of ['أهلاً سامر ', 'باقي إلك 60.00 ₪', 'أخدت لحد هلأ 120.00 ₪', 'كودك لمحافظة نابلس', REP.code, 'سائقين سجّلوا 12', 'متاجر سجّلت 3', '01/12/2026 70.00 ₪', '30% من السائق و20% من المتجر', 'لمدة 6 شهور']) assert.ok(text.includes(part), part);
});

test('a first name of two words stays whole', () => {
  assert.ok(words({ name: 'عبد الله حسن' }).includes('أهلاً عبد الله '));
  assert.ok(words({ name: 'عبدالله حسن' }).includes('أهلاً عبدالله '));
});

test('a stopped rep has no code to hand out; more than his is said so; a dead link shows nothing', () => {
  const stopped = words({ active: false, code: '', payments: [] });
  assert.ok(stopped.includes('كودك موقوف هلأ') && stopped.includes('لسا ما في دفعات.') && !stopped.includes('انسخ الكود'));
  assert.ok(words({ left: -15 }).includes('أخدت زيادة عن اللي إلك 15.00 ₪'));
  assert.ok(words(null).includes('هالرابط ما عاد يشتغل'));
  assert.match(words(null, 'failed'), /صار خلل عنا.*جرّب كمان شوي/);
  assert.match(words(null, 'busy'), /انفتحت الصفحة مرات كثير.*جرّب كمان شوي/);
});

/** The button of the page; [clipboard] as the phone has it, [old] whether the old way copies. */
function phone({ clipboard, old }) {
  const seen = { copied: [], marked: 0 };
  const parts = { repCopy: { addEventListener: (_, run) => { parts.press = run; } }, repCode: { textContent: ` ${REP.code}\n` }, repCopyText: { textContent: 'انسخ الكود' }, repSaid: { textContent: '' } };
  const document = {
    getElementById: (id) => parts[id],
    createRange: () => ({ selectNodeContents() {} }),
    execCommand: () => { if (old === 'throws') throw new Error('no'); if (old) seen.copied.push('old'); return Boolean(old); },
  };
  const window = { getSelection: () => ({ removeAllRanges: () => { seen.marked = 0; }, addRange: () => { seen.marked = 1; } }) };
  vm.runInNewContext(read('public/js/rep-page.js'), {
    document, window, setTimeout: () => 1, clearTimeout() {},
    navigator: { clipboard: clipboard && { writeText: async (text) => { if (clipboard === 'refuses') throw new Error('no'); seen.copied.push(text); } } },
  });
  return { seen, parts, async press() { parts.press(); await new Promise(setImmediate); } };
}

test('the copy button: the new way, the old way when there is no new one, and by hand when neither works', async () => {
  const fresh = phone({ clipboard: 'works' });
  await fresh.press();
  assert.deepEqual([fresh.seen.copied, fresh.parts.repCopyText.textContent], [[REP.code], 'انتسخ الكود']);
  for (const clipboard of [undefined, 'refuses']) {
    const one = phone({ clipboard, old: true });
    await one.press();
    assert.deepEqual([one.seen.copied, one.parts.repCopyText.textContent, one.seen.marked], [['old'], 'انتسخ الكود', 0]);
  }
  for (const old of [false, 'throws']) {
    const one = phone({ old });
    await one.press();
    assert.deepEqual([one.parts.repCopyText.textContent, one.seen.marked], ['انسخ الكود', 1], 'it stays marked');
    assert.match(one.parts.repSaid.textContent, /اضغط عليه مطوّل/);
  }
});

test('written for old phones, and with nothing the page may not load', () => {
  const code = read('public/js/rep-page.js').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /=>|\?\.|\?\?|`|\b(?:const|let|async|await)\b|catch \{/);
  const page = read('views/admin/rep-page.ejs');
  assert.doesNotMatch(page, /<style|\sstyle=|\son\w+="|https?:\/\/|<script(?![^>]*src=)/);
  // A colour of its own before each var(): an old browser drops the second.
  for (const [line, property] of read('public/css/rep-page.css').matchAll(/([\w-]+): var\(--[\w-]+\)/g)) {
    const rule = read('public/css/rep-page.css').split('\n').find((one) => one.includes(line));
    assert.match(rule, new RegExp(`(?:${property}|${property.replace(/-color$/, '')}): [^;]*#[0-9a-f]{6}`), `${line} in ${rule}`);
  }
});
