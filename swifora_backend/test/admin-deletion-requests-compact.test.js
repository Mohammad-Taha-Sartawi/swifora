// طلبات الحذف, short (the owner, 2026-12-21): who / why / when / state, the
// phone under the email, «تفاصيل» opening the account's file (or its deleted
// file), no «احذف» while a driver or a store still owes or has orders
// running, and a refusal with an SMS or WhatsApp message.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');

/** The source of each named top-level function in [source]. */
function functions(source, names) {
  return names.map((name) => {
    const start = source.search(new RegExp(`\\n(?:async )?function ${name}\\(`));
    assert.ok(start >= 0, name);
    return source.slice(start, source.indexOf('\n}\n', start) + 3);
  }).join('\n');
}

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function listHelpers() {
  const main = read('src/public/js/main.js');
  const kinds = main.match(/const DELETION_FILE_KINDS = [^\n]+\n/)[0];
  const source = kinds + functions(main, ['deletionStatusBadge', 'deletionBlockers', 'deletionNotes', 'deletionFileButton', 'deletionStateHtml', 'deletionFileBoxHtml']);
  return new Function('escapeHtml', 'adminActionCapability', 'formatDisplayDate', 'formatDisplayTime',
    `${source}\nreturn { deletionBlockers, deletionStateHtml, deletionFileBoxHtml, deletionFileButton };`)(
    escapeHtml, 'cap', () => '21/12/2026', () => '2:51 PM');
}

const driver = (extra = {}) => ({
  id: 'r1', role: 'provider', status: 'pending', publicId: '1', fullName: 'سائق', liveAccount: true,
  accountExists: true, hasUnpaidCommission: false, inProgressOrders: 0, openOrders: 0, ...extra,
});

test('a driver who owes: «تفاصيل» and «رفض», no «احذف»; once paid «احذف» is back', () => {
  const { deletionBlockers, deletionStateHtml } = listHelpers();
  const owes = driver({ hasUnpaidCommission: true, unpaidCommission: 120, inProgressOrders: 1 });
  assert.deepEqual(deletionBlockers(owes).map((b) => b.label), ['عليه 120 ₪ عمولة', '1 طلب قيد التنفيذ']);
  const html = deletionStateHtml(owes);
  assert.doesNotMatch(html, /data-admin-action="approveDeletionRequest"/);
  assert.match(html, /data-deletion-file="r1">تفاصيل</);
  assert.match(html, /data-admin-action="declineDeletionRequest"/);
  assert.match(html, /<ul class="deletion-blockers"><li>عليه 120 ₪ عمولة<\/li><li>1 طلب قيد التنفيذ<\/li><\/ul>/);

  const clear = deletionStateHtml(driver());
  assert.match(clear, /data-admin-action="approveDeletionRequest"[^>]*>احذف</);
  assert.doesNotMatch(clear, /deletion-blockers/);

  // Without «رؤية أرباح المنصة»: that he owes, not how much.
  assert.equal(deletionBlockers(driver({ hasUnpaidCommission: true }))[0].label, 'عليه عمولة');
});

test('a store that owes or has orders out, and a customer with an order on its way, are blocked too', () => {
  const { deletionBlockers } = listHelpers();
  const store = { ...driver({ role: 'store' }), hasUnpaidFees: true, unpaidFees: 50, storeActiveOrders: 2, storeOpenDeliveries: 1 };
  assert.deepEqual(deletionBlockers(store).map((b) => b.key), ['fees', 'store-orders', 'store-deliveries']);
  const customer = driver({ role: 'customer', storeOrdersInProgress: 1 });
  assert.deepEqual(deletionBlockers(customer).map((b) => b.key), ['store-orders']);
  // Closed requests block nothing.
  assert.deepEqual(deletionBlockers({ ...store, status: 'approved' }), []);
});

test('«تفاصيل»: the live file, the deleted file kept 3 months, or «انمسح نهائياً»', () => {
  const { deletionStateHtml, deletionFileButton } = listHelpers();
  const deleted = driver({ status: 'approved', liveAccount: false, deletedAccountId: 'abc' });
  assert.match(deletionStateHtml(deleted), /data-admin-action="openDeletedAccount"[^>]*data-admin-arg-1="abc">تفاصيل</);
  assert.match(deletionStateHtml(deleted), />انحذف</);
  assert.match(deletionFileButton({ ...deleted, deletedAccountId: null }), /انمسح نهائياً/);
  const declined = driver({ status: 'declined', declineReason: 'عليك عمولة' });
  assert.match(deletionStateHtml(declined), /مرفوض[\s\S]*data-deletion-file="r1"[\s\S]*السبب: عليك عمولة/);
});

test('the box on top of the file: what blocks it, «رفض الحذف وابعتله رسالة», and «احذف» only when clear', () => {
  const { deletionFileBoxHtml } = listHelpers();
  const blocked = deletionFileBoxHtml(driver({ hasUnpaidCommission: true, unpaidCommission: 120, reasonLabel: 'لم أعد أعمل' }));
  assert.match(blocked, /طلب حذف حسابه · بانتظار قرارك/);
  assert.match(blocked, /السبب: لم أعد أعمل/);
  assert.match(blocked, /data-admin-action="declineDeletionRequest"[^>]*>رفض الحذف وابعتله رسالة</);
  assert.doesNotMatch(blocked, /approveDeletionRequest/);
  const clear = deletionFileBoxHtml(driver());
  assert.match(clear, /ما عليه إشي، بتقدر تحذفه/);
  assert.match(clear, /data-admin-action="approveDeletionRequest"[^>]*>احذف الحساب</);
});

test('the refusal: what blocks it is picked, and the ready message says how to settle it', () => {
  const main = read('src/public/js/main.js');
  const message = read('src/public/js/signup-message.js');
  const kinds = main.match(/const DELETION_FILE_KINDS = [^\n]+\n/)[0];
  const source = kinds + functions(main, ['deletionBlockers']) + functions(message, ['signupRejectionText', 'deletionRefusalReasons', 'deletionRefusalMessages']);
  const { deletionRefusalReasons, deletionRefusalMessages, signupRejectionText } = new Function(
    `${source}\nreturn { deletionRefusalReasons, deletionRefusalMessages, signupRejectionText };`)();

  const request = driver({ fullName: 'Hamode', hasUnpaidCommission: true, unpaidCommission: 120, inProgressOrders: 1 });
  const reasons = deletionRefusalReasons(request);
  assert.deepEqual(reasons.filter((r) => r.picked).map((r) => r.text), ['عليك 120 ₪ عمولة للمنصة', 'عندك 1 طلب لسّا قيد التنفيذ']);
  assert.equal(reasons.at(-1).picked, false);

  const reason = signupRejectionText(reasons.filter((r) => r.picked).map((r) => r.text), '');
  assert.equal(reason, 'عليك 120 ₪ عمولة للمنصة، وعندك 1 طلب لسّا قيد التنفيذ');
  const messages = deletionRefusalMessages(request, reason, reasons.filter((r) => r.picked).map((r) => r.fix));
  assert.deepEqual(messages.map((m) => m.label), ['مع طريقة السداد', 'قصيرة', 'اتصل فينا', 'رسالة من عندي']);
  assert.equal(messages[0].text, 'أهلاً Hamode، ما قدرنا نحذف حسابك بسويفورا لأنه عليك 120 ₪ عمولة للمنصة، وعندك 1 طلب لسّا قيد التنفيذ. ادفع العمولة وخذ «رمز تأكيد الدفع»، وكمّل الطلبات اللي معك، وبعدها ابعت طلب الحذف من جديد من التطبيق. لأي سؤال ردّ على هالرسالة.');
  assert.equal(messages.at(-1).text, '');
  // Nothing blocking: no steps message.
  assert.deepEqual(deletionRefusalMessages(request, 'بدنا نحكي معك', []).map((m) => m.label), ['قصيرة', 'اتصل فينا', 'رسالة من عندي']);
});

test('wiring: the decline opens the refusal, the file opens with the box, the server sends the phone', () => {
  const main = read('src/public/js/main.js');
  assert.match(main, /function declineDeletionRequest\(requestId\) \{\n  const request = deletionRequestsById\.get\(requestId\);\n  if \(!request\) return;\n  showDeletionRefusal\(request, async \(reason\) => \{/);
  assert.match(main, /await window\.openAccountPopup\(kind, request\.publicId\);/);
  assert.match(main, /holder\.innerHTML = deletionFileBoxHtml\(request\);\n  container\.prepend\(holder\.firstElementChild\);/);
  assert.match(main, /<th>صاحب الحساب<\/th><th>السبب<\/th><th>الوقت<\/th><th>الحالة<\/th>/);
  assert.match(main, /<i class="fas fa-phone" aria-hidden="true"><\/i> <bdi dir="ltr">\$\{escapeHtml\(request\.phone\)\}<\/bdi>/);

  const quick = read('src/public/js/quick-access.js');
  assert.match(quick, /try \{ return Promise\.resolve\(spec\.open\(id\)\)\.catch\(failed\); \}/);

  const message = read('src/public/js/signup-message.js');
  // The message opens on the phone only after the server refused it.
  assert.match(message, /answer = await decline\(reason\);[\s\S]*if \(!answer\?\.success\) \{[\s\S]*close\(\);\n    if \(channel === 'whatsapp' && tab\)/);
  assert.match(message, /if \(event\.target === overlay\) close\(\);/);

  const route = read('src/routes/adminDeletionRequests.js');
  assert.match(route, /phoneInternational: toInternational\(contact\.phone\),/);
  assert.match(route, /code: 'DRIVER_OWES_COMMISSION'/);
});
