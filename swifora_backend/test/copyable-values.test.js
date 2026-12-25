// Copy marks in the dashboard (the owner, 2026-12-16): which values in a
// line get one (src/public/js/copyable.js PATTERNS) and what each copies.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'js', 'copyable.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('  const PATTERNS = [');
const end = source.indexOf('\n  ];\n', start) + 6;
const PATTERNS = vm.runInNewContext(`${source.slice(start, end)}\nPATTERNS;`);

/** What the first value in [text] copies. */
function firstCopied(text) {
  let best = null;
  for (const pattern of PATTERNS) {
    const match = pattern.re.exec(text);
    if (match && (!best || match.index < best.match.index)) best = { pattern, match };
  }
  if (!best) return null;
  const { pattern, match } = best;
  if (pattern.kind === 'name-id') return [match[1], match[4]];
  if (pattern.group) return match[pattern.group];
  return pattern.kind === 'الرقم' ? match[0].replace(/[\s-]/g, '') : match[0];
}

test('IDs, numbers, emails, codes and the name before an ID are found', () => {
  assert.deepEqual(firstCopied('دانيا حسين ID 744887911506 (مستخدم)'), ['دانيا حسين', '744887911506']);
  assert.equal(firstCopied('ID: 744887911506'), '744887911506');
  assert.equal(firstCopied('رقم الجوال 0599 123 456'), '0599123456');
  assert.equal(firstCopied('+970599123456'), '+970599123456');
  assert.equal(firstCopied('sara.k@gmail.com'), 'sara.k@gmail.com');
  assert.equal(firstCopied('فاتورة SINV-000123'), 'SINV-000123');
  assert.equal(firstCopied('طلب #a1b2c3d4 - أحمد'), 'a1b2c3d4');
  assert.equal(firstCopied('رمز الدفع 04815162'), '04815162');
});

test('an order number is copied whole or not at all, never its digits alone', () => {
  for (const text of ['1dc09132', 'طلب 09132abc · متجر', '6a12345f']) assert.equal(firstCopied(text), null, text);
  assert.equal(firstCopied('طلب 12345678 · متجر'), '12345678');
  // Drawn as a number of its own (quick-access.js): the element is one value.
  const whole = source.match(/const WHOLE = '([^']*)'/)[1].split(', ');
  assert.ok(whole.includes('.qa-order'));
  const quick = fs.readFileSync(path.join(__dirname, '../src/public/js/quick-access.js'), 'utf8');
  assert.match(quick, /const quickOrderNumber = \(id\) => `<bdi dir="ltr" class="qa-order">/);
  assert.match(quick, /class="qa-link qa-order" data-open-order=/);
});

test('money, dates, times and small counts are left alone', () => {
  for (const text of ['12.50 ₪', '1,250.00 ₪', '16/12/2026 10:04 AM', '2026-12-16', '3 طلبات', 'بانتظارك 12']) {
    assert.equal(firstCopied(text), null, text);
  }
});

test('the letters counted under a text box are not a number to copy', () => {
  const from = source.indexOf('  const LETTER_COUNT');
  const { pieces } = vm.runInNewContext(`${source.slice(from, source.indexOf('\n  // The name of the person or store a row', from))}\n({ pieces });`, {
    document: { createTextNode: (text) => ({ text }), createElement: () => ({ dataset: {}, append() {}, setAttribute() {} }) },
  });
  for (const text of ['12095 / 50000', '49,999 / 50,000', ' 0 / 50000 ']) assert.equal(pieces(text).length, 0, text);
  assert.ok(pieces('رقمه 0599123456').length > 0);
});

test('the copy mark copies, the row under it does not open; it loads on every dashboard page', () => {
  assert.match(source, /event\.stopPropagation\(\);\n    copy\(button\);\n  \}, true\);/);
  const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'admin', 'index.ejs'), 'utf8');
  assert.match(page, /<script src="\/js\/copyable\.js\?v=<%= assetVersion %>"><\/script>/);
});
