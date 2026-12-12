// Why an account owner asks for the deletion: the server's lists match the
// app's, and the dashboard shows the reason on the request and the archive.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { REASONS, deletionReasonFrom, deletionReasonLabel } = require('../src/services/deletionReasons');

const repo = path.resolve(__dirname, '..', '..');

test('the app offers exactly the reasons the server knows, in each list', () => {
  const dart = fs.readFileSync(path.join(repo, 'lib', 'services', 'account_deletion_service.dart'), 'utf8');
  const listOf = (name) => {
    const body = dart.match(new RegExp(`static const List<String> ${name} = \\[([\\s\\S]*?)\\];`))[1];
    return [...body.matchAll(/'([a-z_]+)'|\bother\b/g)].map((m) => m[1] || 'other');
  };
  assert.deepEqual(listOf('customer'), Object.keys(REASONS.customer));
  assert.deepEqual(listOf('driver'), Object.keys(REASONS.provider));
  assert.deepEqual(listOf('store'), Object.keys(REASONS.store));

  // Every reason has its Arabic and English text in the app.
  const strings = fs.readFileSync(path.join(repo, 'lib', 'services', 'localization_service.dart'), 'utf8');
  for (const [role, list] of [['customer', REASONS.customer], ['provider', REASONS.provider], ['store', REASONS.store]]) {
    for (const [reason, label] of Object.entries(list)) {
      const driverWording = role === 'provider' && ['not_using', 'cost', 'other_app'].includes(reason);
      const storeWording = role === 'store' && ['cost', 'other_app'].includes(reason);
      const key = `delete_reason_${reason}${driverWording ? '_driver' : ''}${storeWording ? '_store' : ''}`;
      const entry = strings.match(new RegExp(`'${key}': \\{\\s*'ar': '([^']+)',\\s*'en': '[^']+'`));
      assert.ok(entry, key);
      assert.equal(entry[1], label, `${key}: the app and the dashboard say the same`);
    }
  }
});

test('a reason is one from the list; "سبب آخر" needs words; none at all is an older app', () => {
  assert.deepEqual(deletionReasonFrom('provider', { reason: 'few_orders', reasonText: '  a   b ' }), { reason: 'few_orders', reasonText: 'a b' });
  assert.deepEqual(deletionReasonFrom('customer', undefined), { reason: '', reasonText: '' });
  assert.deepEqual(deletionReasonFrom('customer', {}), { reason: '', reasonText: '' });
  assert.ok(deletionReasonFrom('customer', { reason: 'few_orders' }).error);
  assert.ok(deletionReasonFrom('customer', { reasonText: 'بلا سبب من القائمة' }).error);
  assert.ok(deletionReasonFrom('customer', { reason: 'other' }).error);
  assert.ok(deletionReasonFrom('customer', { reason: 'cost', reasonText: 'x'.repeat(301) }).error);
  assert.ok(deletionReasonFrom('customer', { reason: 'toString' }).error);
  assert.equal(deletionReasonLabel('provider', 'cost'), 'العمولة أو الاشتراك مرتفع');
  assert.equal(deletionReasonLabel('customer', 'cost'), 'الأسعار مرتفعة');
  assert.equal(deletionReasonLabel('customer', ''), '');
  assert.equal(deletionReasonLabel('store', 'closing'), 'أغلقت المتجر أو توقفت عن البيع');
  assert.ok(deletionReasonFrom('store', { reason: 'service' }).error, 'a customer reason is not a store one');
});

test('the dashboard shows the reason on the requests and the deleted accounts, escaped', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'js', 'main.js'), 'utf8');
  assert.match(main, /<th>سبب الحذف<\/th>/);
  assert.match(main, /<td>\$\{deletionReasonCell\(request\.reasonLabel, request\.reasonText\)\}<\/td>/);
  assert.match(main, /<strong>\$\{escapeHtml\(label \|\| 'سبب آخر'\)\}<\/strong>\$\{text \? `<p>«\$\{escapeHtml\(text\)\}»<\/p>` : ''\}/);
  assert.match(main, /<span class="dacc-reason">[^`]*\$\{escapeHtml\(deletedAccountReason\(account\)\)\}<\/span>/);
});
