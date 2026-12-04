// Review finding 15 (2026-12-04), the parts that live in the page itself.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'js', 'main.js'), 'utf8');

test('opening a suggestion marks it read only for an account allowed to', () => {
  // An account that may only read was refused, and logged as refused, on
  // every suggestion it opened.
  assert.match(main, /if \(item\.status === 'new' && adminCan\('feedback\.manage'\)\) \{\s*try \{\s*const res = await adminFetch\(`\/admin\/feedback\/\$\{encodeURIComponent\(id\)\}\/read`/);
});

test('the payment confirmation names the driver and the amount', () => {
  assert.match(main, /async function markPaid\(driverId, driverName = '', amount = ''\)/);
  assert.match(main, /adminConfirm\(`تأكيد أن السائق\$\{who\}\$\{due\}؟ ستصدر فاتورة بالمبلغ\.`\)/);
  assert.doesNotMatch(main, /هل أنت متأكد من تحديد السائق كمدفوع؟/);
  // Every "paid" button sends both.
  const buttons = main.match(/data-admin-action="markPaid"[^>]*>/g) || [];
  assert.equal(buttons.length, 2);
  for (const button of buttons) {
    assert.match(button, /data-admin-arg-count="3"/);
    assert.match(button, /data-admin-arg-2="\$\{escapeHtml\(driver\.name \|\| ''\)\}" data-admin-arg-3="\$\{escapeHtml\(String\(driver\.commission\)\)\}"/);
  }
  assert.match(main, /accountActionButton\('markPaid', \[id, driver\.fullName \|\| driver\.name \|\| '', commission\]/);
});

test('the settings page loads the commission card for an account that may change it', () => {
  assert.match(main, /\} else if \(adminCan\('commissions\.settings'\)\) \{\s*loadCommissionSettings\(\);/);
});
