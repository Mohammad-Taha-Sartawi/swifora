// The «ابدأ العدّ من صفر» line under «إجمالي العمولات المدفوعة»: what each
// account sees. The numbers are covered by integration/paid-counter.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.resolve(__dirname, '../src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');
const source = main.match(/function paidCounterLine\(data\) \{\n[\s\S]*?\n\}\n/)[0];

function lineFor(isOwner) {
  return new Function(
    'adminCan', 'escapeHtml', 'shekels', 'formatDisplayDateTime', 'adminActionCapability',
    `${source}; return paidCounterLine;`,
  )(() => isOwner, String, (value) => `${Number(value).toFixed(2)} ₪`, () => 'TIME', 'cap');
}

const started = { version: 3, at: '2026-12-23T20:00:00Z', amount: 18, drivers: 1 };

test('the owner sees the button only when there is something to start over', () => {
  const line = lineFor(true);
  assert.match(line({ totalPaid: 18, paidCounterStart: null }), /startPaidCounter[\s\S]*ابدأ العدّ من صفر/);
  assert.doesNotMatch(line({ totalPaid: 18, paidCounterStart: null }), /undoPaidCounter/);
  assert.equal(line({ totalPaid: 0, paidCounterStart: null }), '');
});

test('after it, the line says since when, the old number, and offers it back', () => {
  const html = lineFor(true)({ totalPaid: 0, paidCounterStart: started });
  assert.match(html, /العدّ من TIME<br>وكان قبلها 18\.00 ₪/);
  assert.match(html, /undoPaidCounter[\s\S]*data-admin-arg-1="3" data-admin-arg-2="18"/);
  assert.doesNotMatch(html, /startPaidCounter/);
});

test('staff see since when it counts, without buttons', () => {
  const html = lineFor(false)({ totalPaid: 4, paidCounterStart: started });
  assert.match(html, /العدّ من TIME/);
  assert.doesNotMatch(html, /<button/);
  assert.equal(lineFor(false)({ totalPaid: 18, paidCounterStart: null }), '');
});

test('both buttons ask first and are wired to owner-only actions', () => {
  assert.match(main, /async function startPaidCounter\([^)]*\) \{\n  if \(!await adminConfirm\(/);
  assert.match(main, /async function undoPaidCounter\([^)]*\) \{\n  if \(!await adminConfirm\(/);
  assert.match(main, /startPaidCounter: 'owner',\n  undoPaidCounter: 'owner',/);
  assert.match(main, /const adminActionHandlers = Object\.freeze\(\{[\s\S]*?startPaidCounter,\n  undoPaidCounter,/);
});
