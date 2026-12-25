// The squares of «الفلوس» in the order's window: where each shekel goes
// (services/orderSplit.js) and how it is said (js/order-money.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

process.env.JWT_SECRET = 'swifora-order-split-test-jwt-secret-2026-k4';
process.env.SESSION_SECRET = 'swifora-order-split-test-session-secret-2026-m7';

const { orderSplit, pricedByTeam } = require('../src/services/orderSplit');

const context = vm.createContext({
  escapeHtml: (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;'),
  shekels: (value) => `${value} ₪`,
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/public/js/order-money.js'), 'utf8'), context);
/** What a person reads: «label value detail» of each square, then the lines. */
const read = (money, file = {}) => context.orderMoneyHtml({ money, ...file })
  .replace(/<\/small><strong>|<\/strong><span>/g, ' ').replace(/<[^>]+>/g, '\n').split('\n').map((text) => text.trim()).filter(Boolean).slice(1);

const order = (extra) => ({
  providerId: 'd', status: 'completed', price: 20, insuranceFee: 1, platformCommission: 1.16, commissionVat: 0.16, commissionVatPercent: 16,
  providerEarning: 18.84, commissionPlan: 'per_order', ...extra,
});
const shop = (extra) => ({ status: 'ready', goodsPrice: 50, insuranceFee: 1, agreedAt: new Date(), ...extra });
const line = (extra) => ({ amount: 1.16, vat: 0.16, vatPercent: 16, rateType: 'fixed', rateValue: 1, voidedAt: null, creditedAt: null, ...extra });
const withGoods = (extra) => order({ price: 15, providerEarning: 13.84, goodsPrice: 50, storeInsuranceFee: 1, ...extra });

/** Every shekel the customer pays is somebody's. */
function addsUp(split) {
  const agorot = (value) => Math.round(value * 100);
  assert.equal(
    agorot(split.customer.total),
    agorot(split.insurance.total) + agorot(split.commission.total) + agorot(split.customer.oldDebt)
      + agorot(split.driver?.net || 0) + agorot(split.store?.net || 0),
  );
  assert.equal(
    agorot((split.driver?.share || 0) + (split.store?.share || 0)),
    agorot(split.insurance.total) + agorot(split.commission.total),
  );
}

test('no price agreed yet: nothing to show', () => {
  assert.equal(orderSplit({ order: { status: 'pending', price: 0 } }), null);
  assert.equal(orderSplit({ storeOrder: shop({ status: 'priced', agreedAt: null }) }), null);
  assert.equal(context.orderMoneyHtml({ money: null }), '');
});

test('a delivery: the price, our insurance, our commission and the driver’s net', () => {
  const split = orderSplit({ order: order() });
  addsUp(split);
  assert.deepEqual(read(split), [
    'السعر اللي وافق عليه الزبون 20 ₪ مع التأمين بيدفع 21 ₪',
    'تأمين إلنا 1 ₪ صار رصيد للزبون',
    'عمولة إلنا 1.16 ₪ 1 ₪ عمولة + 0.16 ₪ ضريبة',
    'الصافي للسائق 18.84 ₪ 20 ₪ ناقص عمولته',
    'حصتنا من الطلب 2.16 ₪: من السائق 2.16 ₪',
  ]);
  const debt = orderSplit({ order: order({ debtCharge: 5, status: 'accepted' }) });
  addsUp(debt);
  assert.match(read(debt).join('|'), /مع التأمين والدين القديم بيدفع 26 ₪[\s\S]*بينحسب للزبون من دينه القديم أول[\s\S]*دين قديم على الزبون 5 ₪[\s\S]*من السائق 2\.16 ₪/);
  // Five squares, two in a row: the last one takes the whole row.
  assert.match(context.orderMoneyHtml({ money: debt }), /is-wide" data-kind="net"/);
  assert.doesNotMatch(context.orderMoneyHtml({ money: split }), /is-wide/);
  // A store that asked for the driver itself is the one who pays.
  assert.match(read(split, { byStore: { name: 'ورد' } }).join('|'), /وافق عليه المتجر[\s\S]*رصيد للمتجر/);
});

test('no commission: it says why, and the driver keeps the whole price', () => {
  const free = (extra) => {
    const split = orderSplit({ order: order({ platformCommission: 0, providerEarning: 20, ...extra }) });
    addsUp(split);
    return read(split).join('|');
  };
  assert.match(free({ commissionFree: true }), /عمولة إلنا 0 ₪ ما في عمولة على الطلب\|الصافي للسائق 20 ₪ سعر التوصيل كامل[\s\S]*المجانية/);
  assert.match(free({ commissionPlan: 'subscription' }), /اشتراك شهري/);
  assert.match(free({ commissionWaivedAt: new Date(), commissionFree: false }), /انشالت عمولة هالطلب عن السائق/);
  assert.match(free({ insuranceFee: 0, insuranceExempt: true }), /تأمين إلنا 0 ₪ الطلب معفي من التأمين/);
  const bare = free({ insuranceFee: 0 });
  assert.match(bare, /هاد كل اللي بيدفعه[\s\S]*ما في تأمين على الطلب/);
  assert.doesNotMatch(bare, /حصتنا/, 'nothing is ours');
});

test('a store’s order: both commissions, both insurances, both nets', () => {
  const split = orderSplit({ order: withGoods(), storeOrder: shop(), line: line() });
  addsUp(split);
  assert.deepEqual(read(split), [
    'الزبون بيدفع 67 ₪ 50 ₪ بضاعة + 15 ₪ توصيل + 2 ₪ تأمين',
    'تأمين إلنا 2 ₪ 1 ₪ من المتجر + 1 ₪ من السائق. صار رصيد للزبون',
    'عمولة إلنا 2.32 ₪ 1.16 ₪ من المتجر + 1.16 ₪ من السائق. 2 ₪ عمولة + 0.32 ₪ ضريبة',
    'الصافي للمتجر 48.84 ₪ 50 ₪ ناقص عمولته',
    'الصافي للسائق 13.84 ₪ 15 ₪ ناقص عمولته',
    'حصتنا من الطلب 4.32 ₪: من السائق 2.16 ₪ ومن المتجر 2.16 ₪',
  ]);
  // A percentage follows the goods' last price, also after an invoice.
  const later = orderSplit({ order: withGoods({ goodsPrice: 80 }), storeOrder: shop({ goodsPrice: 80 }), line: line({ rateType: 'percent', rateValue: 10, amount: 5.8, invoiceId: 'i' }) });
  addsUp(later);
  assert.equal(later.store.net, 70.72);
});

test('a store’s order before a driver has it: only what is known', () => {
  const split = orderSplit({ storeOrder: shop({ status: 'preparing' }), line: line() });
  addsUp(split);
  const shown = read(split).join('|');
  assert.match(shown, /الزبون بيدفع 51 ₪ 50 ₪ بضاعة \+ 1 ₪ تأمين/);
  assert.match(shown, /لسا ما في سائق/);
  assert.doesNotMatch(shown, /الصافي للسائق/);
});

test('a pickup: the customer pays the store, which owes us the old debt too', () => {
  const split = orderSplit({ storeOrder: shop({ fulfillment: 'pickup', debtCharge: 4 }), line: line() });
  addsUp(split);
  const shown = read(split).join('|');
  assert.match(shown, /الزبون بيدفع للمتجر 55 ₪ 50 ₪ بضاعة \+ 1 ₪ تأمين \+ 4 ₪ دين قديم/);
  assert.match(shown, /حصتنا من الطلب 2\.16 ₪: من المتجر 2\.16 ₪/);
  assert.doesNotMatch(shown, /سائق/);
  // Its status stays «جاهز» when the customer takes it (storePickupFlow.js).
  const credit = (extra) => read(orderSplit({ storeOrder: shop({ fulfillment: 'pickup', ...extra }), line: line() })).join('|');
  assert.match(credit(), /بيصير رصيد للزبون بعد التسليم/);
  assert.match(credit({ handedOverAt: new Date() }), /صار رصيد للزبون/);
  assert.doesNotMatch(credit({ handedOverAt: new Date() }), /بعد التسليم/);
});

test('the store’s commission let off, not booked yet, or none at all', () => {
  const shown = (storeOrder, entry) => {
    const split = orderSplit({ order: withGoods(), storeOrder, line: entry });
    addsUp(split);
    assert.equal(split.store.net, 50);
    return read(split).join('|');
  };
  assert.match(shown(shop({ commissionExemptAt: new Date() }), line({ creditedAt: new Date() })), /انشالت عمولة هالطلب عن المتجر/);
  assert.match(shown(shop({ moneyPending: true }), null), /لسا ما انسجّلت/);
  assert.match(shown(shop(), null), /ما في عمولة على المتجر لهالطلب/);
  assert.match(shown(shop(), line({ voidedAt: new Date() })), /انشالت عمولة هالطلب عن المتجر/);
});

test('an order that did not go through: what it would have been, and nobody owes it', () => {
  const split = orderSplit({ order: withGoods({ status: 'cancelled' }), storeOrder: shop(), line: line({ voidedAt: new Date() }), insuranceLine: { amount: 1, voidedAt: new Date() } });
  addsUp(split);
  const shown = read(split).join('|');
  assert.match(shown, /الصافي للمتجر 48\.84 ₪[\s\S]*الطلب ما تم/);
  assert.doesNotMatch(shown, /حصتنا|لسا محسوب|رصيد للزبون/);
  // The goods stayed with the driver: the store still owes its commission.
  const kept = (entry) => read(orderSplit({ order: withGoods({ status: 'cancelled' }), storeOrder: shop(), line: entry, insuranceLine: { amount: 1 } })).join('|');
  assert.match(kept(line()), /لسا محسوب على المتجر: العمولة والتأمين\./);
  assert.match(kept(null), /لسا محسوب على المتجر: التأمين\./, 'also a store without a commission');
  // Cancelled before its money was booked: it never will be.
  assert.doesNotMatch(read(orderSplit({ storeOrder: shop({ status: 'cancelled', moneyPending: true }) })).join('|'), /لسا ما انسجّلت/);
});

test('a store’s side that is not kept any more is said, never guessed', () => {
  const split = orderSplit({ order: withGoods() });
  assert.equal(split.store, null);
  const shown = read(split).join('|');
  assert.match(shown, /50 ₪ بضاعة[\s\S]*حساب المتجر على هالطلب مش محفوظ/);
  assert.doesNotMatch(shown, /الصافي للمتجر/);
});

test('given back by the driver, then the customer said it arrived: no insurance or debt with the driver', () => {
  const plain = orderSplit({ order: order({ debtCharge: 5 }), answered: true });
  addsUp(plain);
  const shown = read(plain).join('|');
  assert.match(shown, /حصتنا من الطلب 1\.16 ₪: من السائق 1\.16 ₪[\s\S]*ما انحسب على السائق تأمين/);
  assert.doesNotMatch(shown, /رصيد|دين قديم على/);
  // A store's order that had expired first: its lines were taken off.
  const gone = { voidedAt: new Date() };
  const expired = orderSplit({ order: withGoods(), storeOrder: shop(), line: line(gone), insuranceLine: { amount: 1, ...gone }, answered: true });
  addsUp(expired);
  assert.equal(expired.store.share, 0);
  const still = orderSplit({ order: withGoods(), storeOrder: shop(), line: line(), insuranceLine: { amount: 1 }, answered: true });
  addsUp(still);
  assert.equal(still.store.share, 2.16);
});

test('a price the team typed is not said to be the customer’s choice, until he agrees to another', () => {
  const at = (minute) => new Date(Date.UTC(2026, 11, 24, 10, minute));
  const assigned = { type: 'driver_assigned', providerId: 'd', at: at(5) };
  const asks = (acceptedAt, priceChanges = [], events = [assigned]) => pricedByTeam({ order: { providerId: 'd', acceptedAt }, events, priceChanges });
  assert.equal(asks(at(5)), true);
  assert.equal(asks(at(9)), false, 'another driver, accepted by the customer since');
  assert.equal(asks(at(5), [{ by: 'driver', answer: 'agreed', answeredAt: at(7) }]), false);
  assert.equal(asks(at(5), [{ by: 'driver', answer: 'refused', answeredAt: at(7) }]), true);
  assert.equal(asks(at(5), [], []), false);
  assert.equal(asks(at(5), [], [{ ...assigned, providerId: 'other' }]), false);
  const shown = read(orderSplit({ order: order(), byTeam: true })).join('|');
  assert.match(shown, /السعر اللي حطّه فريق سويفورا 20 ₪/);
  assert.doesNotMatch(shown, /وافق عليه/);
});

test('a demo order counts nothing; an old debt is what the delivery says', () => {
  const demo = read(orderSplit({ order: order({ demoKitId: 'k' }) })).join('|');
  assert.match(demo, /حساب عرض/);
  assert.doesNotMatch(demo, /حصتنا/);
  const waiting = orderSplit({ order: { status: 'pending', debtCharge: 0 }, storeOrder: shop({ debtCharge: 5, orderId: 'o' }), line: line() });
  assert.equal(waiting.customer.oldDebt, 0);
});

// ---- «بوصّلها أنا»: the store delivers it itself ----

const ownShop = (extra) => shop({ fulfillment: 'store', storeDeliveryFee: 10, ...extra });

test('an order the store delivers itself: it takes both prices, and owes both commissions', () => {
  const split = orderSplit({ storeOrder: ownShop({ handedOverAt: new Date(), debtCharge: 2 }), line: line({ amount: 5.8, vat: 0.8, rateValue: 5 }), ownLine: line() });
  addsUp(split);
  assert.deepEqual([split.done, split.waitingDriver, split.pickup, split.driver], [true, false, false, null]);
  assert.deepEqual(read(split), [
    'الزبون بيدفع للمتجر 63 ₪ 50 ₪ بضاعة + 10 ₪ توصيل + 1 ₪ تأمين + 2 ₪ دين قديم',
    'تأمين إلنا 1 ₪ انحسب للزبون من دينه القديم أول',
    'عمولة إلنا 6.96 ₪ 5.8 ₪ على البضاعة + 1.16 ₪ على توصيل المتجر. 6 ₪ عمولة + 0.96 ₪ ضريبة',
    'دين قديم على الزبون 2 ₪ بينقبض مع الطلب وبيتسدد من دينه، مش من حصتنا',
    'الصافي للمتجر 53.04 ₪ 50 ₪ بضاعة + 10 ₪ توصيل ناقص عمولته',
    'حصتنا من الطلب 7.96 ₪: من المتجر 7.96 ₪',
  ]);
});

test('its own delivery with no commission on the goods, in the free month, let off, and not received', () => {
  const subscription = orderSplit({ storeOrder: ownShop(), ownLine: line() });
  addsUp(subscription);
  assert.match(read(subscription).join('|'), /0 ₪ على البضاعة \+ 1\.16 ₪ على توصيل المتجر[\s\S]*ما في عمولة على البضاعة/);
  const free = orderSplit({ storeOrder: ownShop(), ownLine: line({ amount: 0, vat: 0, note: 'توصيل بنفسك، طلب #1 (مجاني بالشهر المجاني)' }) });
  addsUp(free);
  assert.match(read(free).join('|'), /الصافي للمتجر 60 ₪ 50 ₪ بضاعة \+ 10 ₪ توصيل، كاملين[\s\S]*شهره المجاني/);
  // The amount itself is 0: not a free month it never had.
  const nothing = read(orderSplit({ storeOrder: ownShop(), ownLine: line({ amount: 0, vat: 0, rateValue: 0 }) })).join('|');
  assert.match(nothing, /ما في عمولة على توصيل المتجر لهالطلب/);
  assert.doesNotMatch(nothing, /شهره المجاني/);
  const off = read(orderSplit({ storeOrder: ownShop({ commissionExemptAt: new Date() }), line: line(), ownLine: line() })).join('|');
  assert.equal(off.match(/انشالت/g).length, 1, 'said once for the two');
  const gone = line({ voidedAt: new Date() });
  const over = orderSplit({ storeOrder: ownShop({ status: 'cancelled', noShowAt: new Date() }), line: gone, ownLine: gone });
  addsUp(over);
  assert.deepEqual([over.over, over.commission.total, over.storeStillOwes.commission], [true, 2.32, false]);
  assert.match(read(over).join('|'), /الطلب ما تم: هاي الأرقام اللي كانت رح تنحسب/);
  // Its line stayed on the account (the void failed, say): it is told.
  assert.equal(orderSplit({ storeOrder: ownShop({ status: 'cancelled' }), line: gone, ownLine: line() }).storeStillOwes.commission, true);
  // A driver's order or a pickup has none of it.
  assert.equal(orderSplit({ storeOrder: shop({ fulfillment: 'pickup' }), line: line() }).commission.ownDelivery, undefined);
});
