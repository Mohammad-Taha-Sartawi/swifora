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
  name: 'سامر عودة', governorate: 'نابلس', active: true, code: 'K7QX-M4RT-9WHD-P3VC', drivers: 12, stores: 3,
  month: '2026-12', thisMonth: 46.5, fromDrivers: 12, fromStores: 34.5, at: '10:45 AM', pastMonths: [{ month: '2026-11', earned: 60 }],
  driverPercent: 30, storePercent: 20, months: 6,
};
const words = (rep, why = '') => ejs.render(read('views/admin/rep-page.ejs'), { rep: rep && { ...REP, ...rep }, why, time })
  .replace(/<title>.*<\/title>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

test('his name, this month until now, his percentages, his code, the two counts and the months before', () => {
  const text = words({});
  for (const part of ['أهلاً سامر ', 'ربحك بشهر 12/2026 لحد هلأ 46.50 ₪', 'مباشر · آخر تحديث 10:45 AM', 'السائقين عدد اللي جبتهم 12 نسبتك 30% ربحك هالشهر 12.00 ₪', 'المتاجر عدد اللي جبتهم 3 نسبتك 20% ربحك هالشهر 34.50 ₪', 'بتستلمه بعد ما يخلص الشهر', 'شهر 11/2026 60.00 ₪', 'كودك لمحافظة نابلس', REP.code, 'لمدة 6 شهور']) assert.ok(text.includes(part), part);
  // The owner, 2026-12-26: not what is left for him nor what he took.
  assert.doesNotMatch(text, /باقي|أخدت|دفعات/);
});

test('a first name of two words stays whole', () => {
  assert.ok(words({ name: 'عبد الله حسن' }).includes('أهلاً عبد الله '));
  assert.ok(words({ name: 'عبدالله حسن' }).includes('أهلاً عبدالله '));
});

test('a stopped rep has no code to hand out; no months before, no list; a dead link shows nothing', () => {
  const stopped = words({ active: false, code: '', pastMonths: [] });
  assert.ok(stopped.includes('كودك موقوف هلأ') && !stopped.includes('الشهور اللي قبل') && !stopped.includes('انسخ الكود'));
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
    assert.match(one.parts.repSaid.textContent, /اكبس عليه مطوّل/);
  }
});

/** The open page: [answers] is what each asking gets, { status, now, code } or null for no answer. */
function openPage(answers) {
  const seen = { asked: 0, reloads: 0, timers: [] };
  const node = (html) => ({ innerHTML: html, className: '' });
  const parts = { repNow: node('old'), repCode: { textContent: REP.code }, repLive: { textContent: 'مباشر' } };
  const document = { hidden: false, getElementById: (id) => parts[id] || null, addEventListener: (_, run) => { document.changed = run; } };
  function XMLHttpRequest() {
    this.open = (method, url) => { assert.deepEqual([method, url], ['GET', '/rep/one']); };
    this.send = () => {
      seen.asked += 1;
      const answer = answers.shift();
      this.status = answer ? answer.status : 0;
      this.response = answer ? { getElementById: (id) => ({ repNow: answer.now && node(answer.now), repCode: answer.code !== '' && { textContent: answer.code || REP.code } }[id] || null) } : null;
      this.onloadend();
    };
  }
  vm.runInNewContext(read('public/js/rep-page.js'), {
    document, XMLHttpRequest, navigator: {}, window: { location: { pathname: '/rep/one', reload: () => { seen.reloads += 1; } } },
    setTimeout: (run, ms) => { seen.timers = [[run, ms]]; return 1; }, clearTimeout: () => { seen.timers = []; },
  });
  return { seen, parts, document, tick: () => { const [[run]] = seen.timers; seen.timers = []; run(); } };
}

test('the figures come again by themselves, wait while the page is hidden, and say when there is no connection', () => {
  const page = openPage([{ status: 200, now: 'first' }, null, { status: 429 }, { status: 200, now: 'second' }]);
  assert.deepEqual([page.seen.asked, page.seen.timers[0][1]], [0, 30000]);
  page.tick();
  assert.equal(page.parts.repNow.innerHTML, 'first');
  for (const _ of [1, 2]) {
    page.tick();
    assert.deepEqual([page.parts.repNow.innerHTML, page.parts.repNow.className], ['first', 'is-off'], 'the last figures stay');
    assert.match(page.parts.repLive.textContent, /ما في اتصال هلأ/);
  }
  page.document.hidden = true;
  page.tick();
  assert.equal(page.seen.asked, 3, 'nobody looks: nothing asked');
  page.document.hidden = false;
  page.document.changed();
  assert.deepEqual([page.seen.asked, page.parts.repNow.innerHTML, page.parts.repNow.className, page.seen.timers.length], [4, 'second', '', 1]);
  assert.equal(page.seen.reloads, 0);
  // A renewed address, and a code that was stopped.
  for (const answer of [{ status: 404 }, { status: 200, now: 'x', code: '' }]) {
    const one = openPage([answer]);
    one.tick();
    assert.equal(one.seen.reloads, 1);
  }
});

test('written for old phones, and with nothing the page may not load', () => {
  const code = read('public/js/rep-page.js').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /=>|\?\.|\?\?|`|\b(?:const|let|async|await)\b|catch \{/);
  const page = read('views/admin/rep-page.ejs');
  assert.doesNotMatch(page, /<style|\sstyle=|\son\w+="|https?:\/\/|<script(?![^>]*src=)/);
  // A colour of its own before each var(): an old browser drops the second.
  for (const [line, property] of read('public/css/rep-page.css').matchAll(/([\w-]+): var\(--[\w-]+\)/g)) {
    const rule = read('public/css/rep-page.css').split('\n').find((one) => one.split(/[;{]\s*/).some((part) => part.startsWith(line)));
    assert.match(rule, new RegExp(`(?:${property}|${property.replace(/-color$/, '')}): [^;]*#[0-9a-f]{6}`), `${line} in ${rule}`);
  }
});
