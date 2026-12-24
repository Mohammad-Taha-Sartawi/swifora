// A store's order as an invoice (services/orderInvoice.js) and how the order
// window draws it (js/order-invoice.js): only the figures the order holds.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET = 'swifora-order-invoice-test-jwt-secret-2026-k4';
process.env.SESSION_SECRET = 'swifora-order-invoice-test-session-secret-2026-m7';

const { orderInvoice } = require('../src/services/orderInvoice');

const context = vm.createContext({
  escapeHtml: (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;'),
  shekels: (value) => `${value} ₪`,
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/public/js/order-invoice.js'), 'utf8'), context);
/** What a person reads: the rows as "label value". */
const read = (invoice) => context.orderInvoiceHtml(invoice).replace(/<\/span><strong>/g, ' ').replace(/<[^>]+>/g, '\n').split('\n').map((text) => text.trim()).filter(Boolean);

const line = (extra) => ({ name: 'كعك', unit: '', unitPrice: 5, quantity: 2, amount: null, sellBy: 'piece', options: [], note: '', lineTotal: 10, ...extra });
const storeOrder = (extra) => ({ status: 'preparing', kind: 'cart', items: [line()], listTotal: 10, discount: 0, goodsPrice: 10, insuranceFee: 0, debtCharge: 0, ...extra });

test('no lines on the order: no invoice', () => {
  assert.equal(orderInvoice({ storeOrder: null }), null);
  assert.equal(orderInvoice({ storeOrder: { status: 'ready', kind: 'text', description: '2 شاورما', goodsPrice: 40 } }), null);
  assert.equal(orderInvoice({ storeOrder: storeOrder({ items: [] }) }), null);
});

test('a plain order: its line and the goods, nothing else', () => {
  assert.deepEqual(read(orderInvoice({ storeOrder: storeOrder(), seesMoney: true })), [
    'فاتورة الطلبية', 'كعك', '10 ₪', 'الكمية: 2 · سعر الواحد: 5 ₪', 'ثمن البضاعة 10 ₪',
  ]);
});

test('offers, the store’s discount and a later price: the figures add up', () => {
  const invoice = orderInvoice({ storeOrder: storeOrder({
    items: [line({ priceBeforeDeal: 8, unit: 'علبة', options: [{ group: 'الحشوة', name: 'تمر', price: 1 }], note: 'بدون سكر' }), line({ name: 'زعتر', sellBy: 'weight', amount: 20, quantity: 0.5, unitPrice: 40, lineTotal: 20 })],
    listTotal: 30, discount: 5, goodsPrice: 28,
  }) });
  assert.deepEqual([invoice.beforeDeals, invoice.dealDiscount, invoice.itemsTotal, invoice.storeDiscount, invoice.priceChange, invoice.goods], [36, 6, 30, 5, 3, 28]);
  const shown = read(invoice).join('|');
  assert.match(shown, /الحشوة: تمر \(\+1 ₪\)\|الكمية: 2 علبة · سعر الواحد: 5 ₪\|8 ₪\|عرض\|ملاحظة: بدون سكر/);
  assert.match(shown, /الوزن: بـ20 ₪ \(حوالي 500 غرام\) · سعر الكيلو: 40 ₪/);
  assert.match(shown, /الأصناف قبل العروض 36 ₪\|خصم العروض - 6 ₪\|مجموع الأصناف 30 ₪\|خصم من المتجر - 5 ₪\|المتجر زاد السعر بعدها 3 ₪\|ثمن البضاعة 28 ₪/);
  const lowered = read(orderInvoice({ storeOrder: storeOrder({ goodsPrice: 8 }) })).join('|');
  assert.match(lowered, /المتجر نزّل السعر بعدها - 2 ₪\|ثمن البضاعة 8 ₪/);
});

test('waiting for the store: its items and no price yet', () => {
  const shown = read(orderInvoice({ storeOrder: storeOrder({ status: 'pending', goodsPrice: null, cartNote: 'بسرعة' }) })).join('|');
  assert.match(shown, /مجموع الأصناف 10 ₪\|ملاحظة الزبون: بسرعة\|المتجر لسا ما أكّد السعر/);
  assert.doesNotMatch(shown, /ثمن البضاعة/);
});

test('a pickup: what the customer pays the store; a delivery: with its price once a driver has it', () => {
  const pickup = orderInvoice({ storeOrder: storeOrder({ fulfillment: 'pickup', insuranceFee: 1, debtCharge: 4 }) });
  assert.match(read(pickup).join('|'), /التأمين 1 ₪\|دين قديم على الزبون 4 ₪\|الزبون بيدفع للمتجر 15 ₪/);
  const order = { providerId: 'd', price: 20, goodsPrice: 10, insuranceFee: 1, storeInsuranceFee: 1, debtCharge: 0, status: 'accepted' };
  assert.match(read(orderInvoice({ storeOrder: storeOrder(), order, seesMoney: true })).join('|'), /التأمين 2 ₪\|التوصيل 20 ₪\|المجموع على الزبون 32 ₪/);
  assert.equal(orderInvoice({ storeOrder: storeOrder(), order }).charges, null, 'without the money permission');
  assert.equal(orderInvoice({ storeOrder: storeOrder(), order: { ...order, providerId: null }, seesMoney: true }).charges, null);
});

test('an order that is over: nobody is waited for, and a pickup’s total is what it would have been', () => {
  const shown = (extra) => read(orderInvoice({ storeOrder: storeOrder(extra) })).join('|');
  assert.doesNotMatch(shown({ status: 'refused', goodsPrice: null }), /لسا ما أكّد/);
  assert.match(shown({ status: 'cancelled', fulfillment: 'pickup' }), /الطلب ملغي: هاي الأرقام اللي كانت رح تنحسب/);
  assert.doesNotMatch(shown({ status: 'ready', fulfillment: 'pickup' }), /ملغي/);
});

test('what people wrote is drawn as text', () => {
  const html = context.orderInvoiceHtml(orderInvoice({ storeOrder: storeOrder({ cartNote: '<img>', items: [line({ name: '<script>', note: '<b>', options: [{ name: '<i>', price: 0 }] })] }) }));
  assert.doesNotMatch(html, /<script|<img|<b>|<i>/);
});
