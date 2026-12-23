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
  // The commissions table and the payouts list open the payment-code window
  // instead (owner, 2026-12-12): the driver confirms the amount with the code.
  assert.equal((main.match(/data-admin-action="markPaid"/g) || []).length, 0);
  const codeButtons = main.match(/class="action-btn pay-now"[^>]*data-admin-action="openPaymentCodeWindow" data-admin-arg-count="1"/g) || [];
  assert.equal(codeButtons.length, 2);
  assert.match(main, /accountActionButton\('markPaid', \[id, driver\.fullName \|\| driver\.name \|\| '', commission\]/);
});

test('the commission card loads for an account that may read or change it', () => {
  assert.match(main, /'commission-amount': \['settings\.view', 'commissions\.settings'\],/);
  assert.match(main, /if \(page === 'commission-amount'\) loadCommissionSettings\(\);/);
});
