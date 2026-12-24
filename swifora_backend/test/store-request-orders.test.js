// An order a store asked for itself (Order.byStore) is not the customer's:
// its mark in the lists, and the story of what happened on it (the owner,
// 2026-12-24). With real routes: integration/order-window-fixes.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET ||= 'swifora-store-request-test-jwt-secret-2026-k4';
process.env.SESSION_SECRET ||= 'swifora-store-request-test-session-secret-2026-m7';

const OrderPriceChange = require('../src/models/OrderPriceChange');
const { orderMoments } = require('../src/services/orderTimeline');
const { priceChangesOf } = require('../src/services/orderPriceHistory');

const at = new Date('2026-12-24T10:00:00Z');
const order = {
  _id: '507f1f77bcf86cd799439011', createdAt: at, acceptedAt: at, completionRequestedAt: at, deliveryConfirmedAt: at, cancelledAt: at, cancelledBy: 'customer', price: 20,
};
const byStore = { storeId: '507f1f77bcf86cd799439012', name: '<b>ياسمين</b>' };
const story = (extra) => orderMoments({ ...order, ...extra }, { customer: 'سامي', driver: 'رامي' }).map((row) => row.text).join('\n');

test('the story says «الزبون» for a customer, and the store for its own order', () => {
  const customers = story({});
  assert.match(customers, /أرسل الزبون سامي الطلب/);
  assert.match(customers, /أكّد الزبون الاستلام/);
  assert.match(customers, /انلغى الطلب من الزبون/);
  const stores = story({ byStore });
  assert.match(stores, /أرسل المتجر «<b>ياسمين<\/b>» الطلب/);
  assert.match(stores, /طلب السائق من المتجر تأكيد الاستلام/);
  assert.match(stores, /انلغى الطلب من المتجر/);
  assert.doesNotMatch(stores, /الزبون/);
});

test('a price change is answered by who asked for the order', async (t) => {
  t.mock.method(OrderPriceChange, 'find', () => ({ sort: () => ({ lean: async () => [{ stage: 'delivery', oldPrice: 20, newPrice: 25, askedAt: at, answer: 'agreed' }] }) }));
  assert.equal((await priceChangesOf('order', { ...order, byStore }))[0].answerText, 'وافق المتجر');
  assert.equal((await priceChangesOf('order', order))[0].answerText, 'وافق الزبون');
});

test('the mark: «طلب متجر» with the store’s name that opens its file, as text', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/public/js/quick-access.js'), 'utf8').replace(/\r\n/g, '\n');
  const context = vm.createContext({ escapeHtml: (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`) });
  vm.runInContext(source.slice(0, source.indexOf('(function quickAccess()')), context);
  assert.equal(context.storeRequestMark({}), '');
  const mark = context.storeRequestMark({ byStore });
  assert.match(mark, /طلب متجر/);
  assert.match(mark, /data-open-account="store:507f1f77bcf86cd799439012"/);
  assert.doesNotMatch(mark, /<b>ياسمين/);
});

test('the window’s own lines about who receives it name the store too', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');
  const fn = (name) => source.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'))[0];
  const context = vm.createContext({ escapeHtml: String, adminOrderDate: () => 'وقت' });
  vm.runInContext([fn('adminDeliveryCodeRow'), fn('adminOrderEnding')].join('\n'), context);
  const cases = [{ deliveryCodeConfirmedAt: 1 }, { deliveredWithoutCode: true }, { deliveryCodeRequired: true }, { customerMustConfirm: true, status: 'fulfilling' }];
  for (const row of cases) {
    assert.match(context.adminDeliveryCodeRow(row), /الزبون/);
    const own = context.adminDeliveryCodeRow({ ...row, byStore });
    assert.match(own, /المتجر/);
    assert.doesNotMatch(own, /الزبون/);
  }
  assert.match(context.adminOrderEnding({ completedBy: 'system', byStore }), /لم يردّ المتجر/);
});
