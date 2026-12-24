// The order window's repairs without a database: who may do them, what the
// team sees of a code, what the apps read of a removed message, and the
// drawing (js/order-fixes.js). With real routes:
// integration/order-window-fixes.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET ||= 'swifora-order-fixes-test-jwt-secret-2026-k4';
process.env.SESSION_SECRET ||= 'swifora-order-fixes-test-session-secret-2026-m7';

const { requiredPermission, ruleFor } = require('../src/services/adminPermissions');
const { codesView } = require('../src/services/orderCodes');
const { publicMessage } = require('../src/services/chatMessageView');

const ID = '507f1f77bcf86cd799439011';
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

test('each repair has its own permission and names its order in the log', () => {
  const expected = [
    ['/admin/orders/:id/codes/delivery/unlock', 'orders.codes', 'order'],
    ['/admin/orders/:id/codes/delivery/renew', 'orders.codes', 'order'],
    ['/admin/orders/:id/undo', 'orders.undo', 'order'],
    ['/admin/stores/orders/:id/undo', 'orders.undo', 'storeOrder'],
    ['/admin/orders/:id/chat/:id/remove', 'orders.chat_remove', 'order'],
    ['/admin/stores/orders/:id/chat/:id/remove', 'orders.chat_remove', 'storeOrder'],
  ];
  for (const [url, permission, kind] of expected) {
    const matched = ruleFor('POST', url.replaceAll(':id', ID));
    assert.equal(requiredPermission(matched), permission, url);
    assert.deepEqual(matched.rule.target, [kind, 'id'], url);
  }
});

test('the codes in use now, with their lock and without their digits', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const later = new Date('2026-12-24T12:09:00Z');
  const order = { status: 'fulfilling', deliveryCodeRequired: true, deliveryCode: '1234', deliveryCodeLockedUntil: later };
  assert.deepEqual(codesView(order, null, now), [{ which: 'delivery', name: 'رمز الاستلام', to: 'للزبون', lockedUntil: later }]);
  assert.equal(codesView({ ...order, byStore: { name: 'متجر' } }, null, now)[0].to, 'للمتجر');
  assert.equal(codesView({ ...order, deliveryCodeLockedUntil: now }, null, now)[0].lockedUntil, null, 'over by itself');
  assert.deepEqual(codesView({ ...order, status: 'completed' }, null, now), []);
  assert.deepEqual(codesView(null, {}, now), []);
  const storeOrder = { status: 'ready', handoverCode: '5678' };
  assert.deepEqual(codesView({ status: 'accepted' }, storeOrder, now).map((code) => code.which), ['handover']);
  assert.deepEqual(codesView({ status: 'accepted' }, { ...storeOrder, pickedUpAt: now }, now), []);
  const back = { ...storeOrder, pickedUpAt: now, returnStartedAt: now, returnCode: '9999' };
  assert.deepEqual(codesView({ status: 'fulfilling' }, back, now).map((code) => code.which), ['return']);
  assert.deepEqual(codesView({ status: 'fulfilling' }, { ...back, returnedAt: now }, now), []);
});

test('a removed message is a neutral line without its picture; the others read as always', () => {
  const message = { _id: ID, sender: 'customer', text: 'كلام', imageId: 'i1', createdAt: 1 };
  assert.deepEqual(publicMessage(message), { _id: ID, sender: 'customer', text: 'كلام', imageId: 'i1', readAt: null, createdAt: 1 });
  const removed = publicMessage({ ...message, removedAt: new Date(), removedReason: 'شتيمة', removedByName: 'سامي' });
  assert.deepEqual([removed.text, removed.imageId, removed.removed], ['حذف فريق سويفورا هذه الرسالة.', null, true]);
  assert.doesNotMatch(JSON.stringify(removed), /شتيمة|سامي|كلام/);
});

test('the window: buttons for a locked code, and a removed message with who and why, as text', async () => {
  const listeners = [];
  const calls = [];
  class Element {}
  const context = vm.createContext({
    Element, escapeHtml, adminCan: (permission) => permission === 'orders.undo', window: { orderWindowDone: (...args) => calls.push(['done', ...args]) },
    document: { addEventListener: (_type, run) => listeners.push(run) },
    formatDisplayDateTime: () => 'وقت',
    adminConfirm: async () => true,
    adminPrompt: async () => ' شتيمة ',
    adminAlert: (text) => calls.push(['alert', text]),
    viewStoreOrderChat: (id) => calls.push(['chat', id]),
    adminFetch: async (url, options) => { calls.push([url, options.body]); return { ok: true, json: async () => ({ message: 'تم' }) }; },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/public/js/order-fixes.js'), 'utf8'), context);
  const code = { which: 'delivery', name: 'رمز الاستلام', to: 'للزبون', lockedUntil: null };
  assert.equal(context.orderCodesHtml({ codes: [] }), '');
  assert.doesNotMatch(context.orderCodesHtml({ orderId: ID, codes: [code] }), /فك القفل/);
  assert.match(context.orderCodesHtml({ orderId: ID, codes: [{ ...code, lockedUntil: 'x' }] }), /فك القفل[\s\S]*ابعت للزبون رمز جديد/);
  const removed = context.chatRemovalHtml('order', ID, { id: 'm1', removedAt: 'x', removedByName: '<b>', removedReason: '<i>' });
  assert.match(removed, /محذوفة من عند الطرفين/);
  assert.doesNotMatch(removed, /<b>|<i>|data-remove-message/);
  assert.match(context.chatRemovalHtml('order', ID, { id: 'm1' }), /data-remove-message="m1"/);

  const press = async (selector, dataset) => {
    const button = Object.assign(new Element(), { dataset });
    button.closest = (asked) => (asked === selector ? button : null);
    listeners.forEach((run) => run({ target: button }));
    await new Promise((resolve) => { setImmediate(resolve); });
  };
  await press('[data-order-code]', { orderCode: 'delivery', codeWork: 'renew', codeOrder: ID });
  assert.deepEqual(calls.splice(0), [[`/admin/orders/${ID}/codes/delivery/renew`, undefined], ['done', ID, 'تم']]);
  // «رجّع الطلب»: what will happen is read and shown, then that plan is sent.
  assert.equal(context.orderUndoHtml({ undo: null }), '');
  assert.match(context.orderUndoHtml({ undo: { kind: 'order', id: ID, undone: 'cancelled' } }), /انلغى بالغلط؟ رجّعه/);
  // Not a dead end for staff who may not ask for it.
  context.adminCan = (permission) => permission === 'orders.view';
  assert.equal(context.orderUndoHtml({ undo: { kind: 'order', id: ID, undone: 'cancelled' } }), '');
  const plan = { undone: 'cancelled', key: 'k1', notes: ['بيرجع مع نفس السائق.'] };
  context.adminFetch = async (url, options) => {
    calls.push([url, options?.body]);
    return { ok: true, json: async () => (options ? { message: 'رجع' } : { plan }) };
  };
  context.adminPrompt = async (text) => { calls.push(['asked', text]); return ' غلط '; };
  context.askOwnerFirst = async (kind, match) => { calls.push([kind, match.actionId]); return false; };
  const undo = { orderUndo: ID, undoKind: 'storeOrder' };
  await press('[data-order-undo]', undo);
  const asked = calls.splice(0);
  assert.match(asked[2][1], /نفس السائق/);
  assert.deepEqual([asked[0][0], asked[1], ...asked.slice(3)], [
    `/admin/stores/orders/${ID}/undo`, ['storeOrderUndo', 'k1'],
    [`/admin/stores/orders/${ID}/undo`, '{"key":"k1","reason":"غلط"}'], ['done', ID, 'رجع'],
  ]);
  // Waiting for the owner, or not possible: nothing is sent.
  context.askOwnerFirst = async () => true;
  await press('[data-order-undo]', { ...undo, undoKind: 'order' });
  assert.equal(calls.splice(0).length, 1);
  context.adminFetch = async () => ({ ok: false, json: async () => ({ message: 'مرّ يوم' }) });
  await press('[data-order-undo]', undo);
  assert.deepEqual(calls.splice(0), [['alert', 'مرّ يوم']]);
  context.adminPrompt = async () => ' شتيمة ';
  context.adminFetch = async (url, options) => { calls.push([url, options.body]); return { ok: true, json: async () => ({ message: 'تم' }) }; };
  await press('[data-remove-message]', { removeMessage: 'm1', chatKind: 'storeOrder', chatOrder: ID });
  assert.deepEqual(calls.splice(0), [[`/admin/stores/orders/${ID}/chat/m1/remove`, '{"reason":"شتيمة"}'], ['alert', 'تم'], ['chat', ID]]);
});
