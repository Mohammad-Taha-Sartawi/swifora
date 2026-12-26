// «خطة الدفع» at the top of a driver's and a store's file (the owner,
// 2026-12-21: «الشارة فوق بس»): a label beside the state, from the plan the
// driver or the store picked when it signed up (or moved to).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const stores = read('src/routes/adminStores.js');

function fnIn(source, name) {
  const match = source.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

function chipOf() {
  const context = { escapeHtml: (v) => String(v).replace(/</g, '&lt;') };
  vm.runInNewContext(`${fnIn(main, 'accountChip')}\n${fnIn(main, 'paymentPlanChip')}\nthis.chip = paymentPlanChip;`, context);
  return context.chip;
}

test('each plan reads as the owner said it', () => {
  const chip = chipOf();
  assert.match(chip('per_order'), /كيف بيدفعلنا: عمولة على كل طلب</);
  assert.match(chip('commission'), /كيف بيدفعلنا: عمولة على كل طلب</);
  assert.match(chip('subscription'), /كيف بيدفعلنا: اشتراك شهري</);
  assert.match(chip('none'), /كيف بيدفعلنا: ما بيدفع إشي</);
  assert.match(chip('subscription', 'per_order'), /اشتراك شهري، ومن الشهر الجاي على كل طلب/);
  assert.match(chip('per_order'), /data-tone="info"/);
  assert.match(chip('per_order'), /fa-wallet/);
});

test('no label when the plan is not known', () => {
  const chip = chipOf();
  assert.equal(chip(undefined), '');
  assert.equal(chip(''), '');
  assert.equal(chip('something'), '');
});

test('the label is first in the driver\'s and the store\'s header', () => {
  assert.match(main, /const chips = \[\n    paymentPlanChip\(driver\.commissionBilling\?\.plan, driver\.commissionBilling\?\.pendingPlan\),\n    accountStatusChip\(driver\.status\),/);
  assert.match(main, /chips: \[paymentPlanChip\(store\.paymentPlan\?\.plan, store\.paymentPlan\?\.pendingPlan\), accountStatusChip\(store\.status\)/);
  assert.match(stores, /paymentPlan: \(\(\) => \{\n\s+const state = storeBilling\.billingState\(store\);\n\s+return \{ plan: state\.plan, pendingPlan: state\.pendingPlan \};/);
});

test('no page text shows its own code: ${…} only inside backticks', () => {
  const plain = main.split('\n').filter((line) => /(\? |: |\(|= |\+ )'<[^`']*\$\{/.test(line));
  assert.deepEqual(plain.map((line) => line.trim().slice(0, 120)), []);
});
