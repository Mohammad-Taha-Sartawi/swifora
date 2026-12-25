// Orders from an official store's list (owner 2026-12-15): the customer
// sends a cart (items, quantities, options, notes); the server prices it
// from the store's list. The store confirms it with one tap, may give a
// discount then (three round amounts below the total, or one it types), or
// edits the lines first (an item missing, agreed in the chat). Confirmed at
// the customer's total or less, the order goes straight to preparing; above
// it, the customer agrees first (the usual «priced» step). From there on it
// is an ordinary store order (services/storeOrders.js).
const mongoose = require('mongoose');
const StoreItem = require('../models/StoreItem');
const StoreOrder = require('../models/StoreOrder');
const Store = require('../models/Store');
const { storeText } = require('./storeFields');
const { withDealsAsAllowed } = require('./featureSwitches');
const { activeDeal, priceNow } = require('./storeDealPrice');
const { bookAgreedOrder } = require('./storeBilling');
const { SOLD_STORE_ORDER, STORE_ORDER_NOT_COMPLETED } = require('./storeOrderSales');
const { feeFor } = require('./insurance');
const storeOrders = require('./storeOrders');
const { storeOrderTimes } = require('./storeOrderTimes');

const MAX_LINES = 50;
const MAX_QUANTITY = 50;
// By weight (the owner, 2026-12-18): kilos in quarters, a quarter to 50.
const WEIGHT_STEP = 0.25;
const MAX_WEIGHT = 50;
// «بمبلغ» (the owner, 2026-12-19): an item sold by weight may be ordered
// for an amount («بدي بـ20»): the store weighs that much. From 5 ₪; its
// weight (to the gram) is between 10 grams and [MAX_WEIGHT] kilos.
const MIN_AMOUNT = 5;
const MIN_AMOUNT_WEIGHT = 0.01;
const LINE_NOTE_MAX = 200;
const CART_NOTE_MAX = 300;

class CartError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const bad = (message, code = 'INVALID_CART') => new CartError(400, code, message);
const money = (value) => Math.round(value * 100) / 100;

/** Whether [quantity] fits a line sold [sellBy]: pieces 1–50, kilos in quarters. */
function quantityFits(quantity, sellBy) {
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) return false;
  if (sellBy === 'weight') {
    return quantity >= WEIGHT_STEP && quantity <= MAX_WEIGHT && Number.isInteger(quantity / WEIGHT_STEP);
  }
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_QUANTITY;
}

const quantityError = (sellBy) => bad(
  sellBy === 'weight'
    ? `الوزن من ربع كيلو إلى ${MAX_WEIGHT} كيلو، بالأرباع.`
    : `الكمية من 1 إلى ${MAX_QUANTITY}.`,
  'INVALID_QUANTITY',
);

/** «286 غرام», «1.43 كيلو»: about how much an amount weighs. */
function aboutWeightText(kilos) {
  return kilos < 1 ? `${Math.round(kilos * 1000)} غرام` : `${Math.round(kilos * 100) / 100} كيلو`;
}

/**
 * «1.5 كيلو» or «نص كيلو» for a weight, «بـ20 ₪ (حوالي 286 غرام)» for a
 * weight ordered by [amount], «2 ×» for pieces: the order's text.
 */
function amountText(quantity, sellBy, amount = null) {
  if (sellBy !== 'weight') return `${quantity} ×`;
  if (amount > 0) return `بـ${storeOrders.priceText(amount)} ₪ (حوالي ${aboutWeightText(quantity)})`;
  const named = { 0.25: 'ربع كيلو', 0.5: 'نص كيلو', 0.75: 'ثلاث أرباع كيلو', 1: 'كيلو' };
  return named[quantity] || `${quantity} كيلو`;
}

/**
 * The lines of a cart from what the app sent ([{ itemId, quantity,
 * optionIds, note }]), priced from the store's list now. Every item must be
 * the store's, shown and available; every option group's limits are kept.
 */
async function linesFromCart(storeId, cart, { allowEmpty = false } = {}) {
  if (!Array.isArray(cart) || (!allowEmpty && cart.length === 0)) throw bad('السلة فارغة.', 'CART_EMPTY');
  if (cart.length > MAX_LINES) throw bad(`السلة تقبل ${MAX_LINES} سطراً على الأكثر.`);
  const ids = cart.map((entry) => entry?.itemId);
  if (ids.some((id) => typeof id !== 'string' || !mongoose.isValidObjectId(id))) throw bad('صنف غير موجود.', 'ITEM_NOT_FOUND');
  const items = await withDealsAsAllowed(await StoreItem.find({ _id: { $in: ids }, storeId }).lean());
  const byId = new Map(items.map((item) => [String(item._id), item]));
  return cart.map((entry) => {
    const item = byId.get(entry.itemId);
    if (!item || item.adminHidden || item.status === 'hidden') {
      throw new CartError(409, 'ITEM_UNAVAILABLE', 'صنف في السلة لم يعد موجوداً في المتجر.', { itemId: entry.itemId });
    }
    if (item.status !== 'available') {
      throw new CartError(409, 'ITEM_UNAVAILABLE', `«${item.name}» نفد من المتجر.`, { itemId: entry.itemId });
    }
    const sellBy = item.sellBy === 'weight' ? 'weight' : 'piece';
    const byAmount = sellBy === 'weight' && entry.amount !== undefined && entry.amount !== null;
    const quantity = entry.quantity;
    if (!byAmount && !quantityFits(quantity, sellBy)) throw quantityError(sellBy);
    const chosen = Array.isArray(entry.optionIds) ? entry.optionIds.map(String) : [];
    if (new Set(chosen).size !== chosen.length) throw bad(`خيار مكرّر في «${item.name}».`, 'INVALID_OPTIONS');
    const options = [];
    let used = 0;
    for (const group of item.optionGroups || []) {
      const picked = group.options.filter((option) => chosen.includes(String(option._id)));
      used += picked.length;
      // Nothing has to be chosen (the owner, 2026-12-17), at most [max].
      if (picked.length > group.max) {
        throw new CartError(409, 'INVALID_OPTIONS', `اختر من «${group.name}» في «${item.name}» من جديد.`, { itemId: entry.itemId });
      }
      for (const option of picked) options.push({ group: group.name, name: option.name, price: option.price });
    }
    // An option that is not this item's (or no longer exists).
    if (used !== chosen.length) {
      throw new CartError(409, 'INVALID_OPTIONS', `خيارات «${item.name}» تغيّرت. اختر من جديد.`, { itemId: entry.itemId });
    }
    const note = entry.note === undefined || entry.note === null || entry.note === ''
      ? ''
      : storeText(entry.note, LINE_NOTE_MAX);
    if (note === null) throw bad(`الملاحظة ${LINE_NOTE_MAX} حرفاً على الأكثر.`);
    // The offer price while the item is on offer (2026-12-17).
    const extras = options.reduce((sum, option) => sum + option.price, 0);
    const unitPrice = money(priceNow(item) + extras);
    const beforeDeal = activeDeal(item) ? { priceBeforeDeal: money(item.price + extras) } : {};
    if (byAmount) return { ...amountLine({ item, entry, unitPrice, options, note }), ...beforeDeal };
    return {
      itemId: item._id,
      name: item.name,
      unit: item.unit || '',
      unitPrice,
      quantity,
      sellBy,
      options,
      note,
      lineTotal: money(unitPrice * quantity),
      ...beforeDeal,
    };
  });
}

/**
 * A line ordered for an amount: the amount is its total, its weight the
 * amount over the price of a kilo (to the gram), for the store to weigh.
 */
function amountLine({ item, entry, unitPrice, options, note }) {
  const amount = entry.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || money(amount) !== amount || amount < MIN_AMOUNT) {
    throw bad(`المبلغ من ${MIN_AMOUNT} ₪ فما فوق.`, 'INVALID_AMOUNT');
  }
  if (!(unitPrice > 0)) throw bad(`«${item.name}» لا يُطلب بمبلغ.`, 'INVALID_AMOUNT');
  const quantity = Math.round((amount / unitPrice) * 1000) / 1000;
  if (quantity < MIN_AMOUNT_WEIGHT || quantity > MAX_WEIGHT) {
    throw bad(`المبلغ يجب أن يكون لوزن من 10 غرام إلى ${MAX_WEIGHT} كيلو.`, 'INVALID_AMOUNT');
  }
  return {
    itemId: item._id,
    name: item.name,
    unit: item.unit || '',
    unitPrice,
    quantity,
    amount,
    sellBy: 'weight',
    options,
    note,
    lineTotal: amount,
  };
}

const totalOf = (lines) => money(lines.reduce((sum, line) => sum + line.lineTotal, 0));

function cartNoteOf(value) {
  if (value === undefined || value === null || value === '') return '';
  const note = storeText(value, CART_NOTE_MAX);
  if (note === null) throw bad(`ملاحظة الطلب ${CART_NOTE_MAX} حرفاً على الأكثر.`);
  return note;
}

/** The order as text, from its lines: for the driver and older apps. */
function describeCart(lines, note = '') {
  const rows = lines.map((line) => {
    const options = line.options.length ? ` (${line.options.map((option) => option.name).join('، ')})` : '';
    const lineNote = line.note ? ` — ${line.note}` : '';
    return `${amountText(line.quantity, line.sellBy, line.amount)} ${line.name}${options}${lineNote}`;
  });
  if (note) rows.push(`ملاحظة: ${note}`);
  const text = rows.join('\n');
  return text.length <= storeOrders.MAX_DESCRIPTION ? text : `${text.slice(0, storeOrders.MAX_DESCRIPTION - 1)}…`;
}

/**
 * The three amounts the store is offered as a discount (owner 2026-12-15):
 * the round amounts just below [total], by 5 shekels (by 1 under 20 ₪).
 */
function discountOptions(total) {
  if (!(total > 0)) return [];
  const step = total >= 20 ? 5 : 1;
  const first = Math.ceil(total / step) * step - step;
  return [first, first - step, first - 2 * step].filter((amount) => amount > 0);
}

/**
 * The store confirms a cart order at [goodsPrice] (the total, or less: its
 * discount). [seenTotal]: the total on its screen. At the customer's total
 * or less the store starts preparing at once and the commission and
 * insurance are booked; above it (the store added to the order) the customer
 * agrees first. Returns the order, or null when it is not a new cart order.
 */
//
// [storeDeliveryFee] (a number): «بوصّلها أنا» (the owner, 2026-12-25), the
// store delivers it itself for that price (the caller checked it may). The
// customer never saw that price: then they agree first, whatever the total.
async function confirmCartOrder({
  io, storeUserId, storeOrderId, goodsPrice, seenTotal = null, prepMinutes = null, storeDeliveryFee = null,
}) {
  await storeOrders.expireStoreOrders({ io, match: { _id: storeOrderId } });
  const current = await StoreOrder.findOne({ _id: storeOrderId, storeUserId, status: 'pending', kind: 'cart' }).lean();
  if (!current) return null;
  if (seenTotal != null && seenTotal !== current.listTotal) {
    throw new CartError(409, 'CART_CHANGED', 'تغيّر الطلب، حدّث الصفحة.');
  }
  if (!(goodsPrice > 0) || goodsPrice > current.listTotal) {
    throw bad('المبلغ يجب أن يكون أكثر من 0 وليس أكثر من مجموع الطلب.', 'INVALID_GOODS_PRICE');
  }
  const now = new Date();
  const { fee: insuranceFee } = await feeFor(current);
  const own = storeDeliveryFee != null;
  const straight = !own && goodsPrice <= current.customerTotal;
  const { customerMinutes } = await storeOrderTimes();
  const updated = await StoreOrder.findOneAndUpdate(
    {
      _id: current._id,
      storeUserId,
      status: 'pending',
      listTotal: current.listTotal,
      ...(own ? { fulfillment: { $in: ['delivery', null] }, storeDeliveryOk: true } : {}),
    },
    {
      $set: {
        ...(own ? { fulfillment: 'store', storeDeliveryFee } : {}),
        status: straight ? 'preparing' : 'priced',
        goodsPrice,
        discount: money(current.listTotal - goodsPrice),
        insuranceFee,
        pricedAt: now,
        customerAnswerMinutes: customerMinutes,
        confirmedAt: now,
        prepMinutes,
        ...(straight ? { agreedAt: now, moneyPending: true } : {}),
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  if (straight) await bookAgreedOrder(updated);
  const store = await Store.findById(updated.storeId).select('name').lean();
  const storeName = store?.name || 'المتجر';
  const price = storeOrders.priceText(goodsPrice);
  const parts = {
    المتجر: storeName,
    السعر: price,
    التوصيل: own ? storeOrders.priceText(storeDeliveryFee) : '',
    تأمين: insuranceFee > 0 ? `وتأمين ${storeOrders.priceText(insuranceFee)} ₪` : '',
    الخصم: updated.discount > 0 ? `(خصم ${storeOrders.priceText(updated.discount)} ₪ من المتجر)` : '',
    موعد_الجاهزية: prepMinutes ? `، جاهز تقريباً خلال ${prepMinutes} دقيقة` : '',
  };
  storeOrders.emitChanged(io, updated);
  storeOrders.notify(io, straight ? {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_confirmed',
    notice: 'store_order_confirmed',
    parts,
  } : {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_priced',
    notice: own ? 'store_cart_priced_own' : 'store_cart_priced',
    parts,
  });
  return updated;
}

/**
 * The store edits a new cart order before confirming it (an item missing,
 * agreed with the customer in the chat): [keep] the existing lines it keeps
 * ([{ index, quantity }], a line left out is removed) and [add] items from
 * its list (as the customer's cart). The customer is told.
 */
async function editCartOrder({ io, storeUserId = null, customerId = null, storeOrderId, keep, add, seenTotal = null, note }) {
  // The store, or the customer before the store answered (the owner,
  // 2026-12-20): then their total is the new one, and the store is told.
  const byCustomer = Boolean(customerId);
  const owner = byCustomer ? { customerId } : { storeUserId };
  await storeOrders.expireStoreOrders({ io, match: { _id: storeOrderId } });
  const current = await StoreOrder.findOne({ _id: storeOrderId, ...owner, status: 'pending', kind: 'cart' }).lean();
  if (!current) return null;
  if (seenTotal != null && seenTotal !== current.listTotal) {
    throw new CartError(409, 'CART_CHANGED', 'تغيّر الطلب، حدّث الصفحة.');
  }
  if (!Array.isArray(keep)) throw bad('الأصناف غير صحيحة.');
  const seen = new Set();
  const kept = keep.map((entry) => {
    const line = Number.isInteger(entry?.index) ? current.items[entry.index] : null;
    if (!line || seen.has(entry.index)) throw bad('الأصناف غير صحيحة.');
    seen.add(entry.index);
    const quantity = entry.quantity;
    // A line ordered for an amount stays as it is unless its weight changed.
    if (line.amount > 0 && quantity === line.quantity) return line;
    if (!quantityFits(quantity, line.sellBy)) throw quantityError(line.sellBy);
    return { ...line, quantity, amount: null, lineTotal: money(line.unitPrice * quantity) };
  });
  const added = add === undefined || add === null ? [] : await linesFromCart(current.storeId, add, { allowEmpty: true });
  const lines = [...kept, ...added];
  if (lines.length === 0) throw bad('لا يبقى الطلب فارغاً. إن لم يتوفر شيء منه فارفضه.', 'CART_EMPTY');
  if (lines.length > MAX_LINES) throw bad(`الطلب يقبل ${MAX_LINES} سطراً على الأكثر.`);
  const listTotal = totalOf(lines);
  // The customer may change the order's note too ([note] given).
  const cartNote = byCustomer && note !== undefined ? cartNoteOf(note) : current.cartNote;
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: current._id, ...owner, status: 'pending', listTotal: current.listTotal },
    {
      $set: {
        items: lines,
        listTotal,
        description: describeCart(lines, cartNote),
        ...(byCustomer ? { cartNote, customerTotal: listTotal, customerEditedAt: new Date() } : { editedAt: new Date() }),
      },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  storeOrders.emitChanged(io, updated);
  if (byCustomer) {
    storeOrders.notify(io, {
      userId: updated.storeUserId,
      storeOrder: updated,
      type: 'store_order_customer_edited',
      notice: 'store_order_customer_edited_list',
      parts: { المبلغ: storeOrders.priceText(listTotal), الطلبية: updated.description },
    });
    return updated;
  }
  const store = await Store.findById(updated.storeId).select('name').lean();
  storeOrders.notify(io, {
    userId: updated.customerId,
    storeOrder: updated,
    type: 'store_order_edited',
    notice: 'store_list_edited',
    parts: {
      المتجر: store?.name || 'المتجر',
      المبلغ: storeOrders.priceText(listTotal),
      بنطلب_موافقتك: listTotal > updated.customerTotal ? 'إذا أكّده المتجر بهذا السعر بنطلب موافقتك.' : '',
    },
  });
  return updated;
}

/**
 * This month (Palestine time) for the store's home: orders customers agreed
 * to and their goods, without those cancelled (also by the customer once
 * with a driver), left with no driver or brought back, and its five items ordered most (by quantity, from its list's orders).
 */
async function monthFigures(storeUserId, period) {
  const match = {
    storeUserId,
    agreedAt: { $gte: period.from, $lt: period.to },
    ...SOLD_STORE_ORDER,
  };
  const [totals, top] = await Promise.all([
    StoreOrder.aggregate([
      { $match: match },
      { $group: { _id: null, n: { $sum: 1 }, sales: { $sum: { $ifNull: ['$goodsPrice', 0] } } } },
    ]),
    StoreOrder.aggregate([
      { $match: { ...match, kind: 'cart' } },
      { $unwind: '$items' },
      { $group: { _id: '$items.itemId', name: { $last: '$items.name' }, quantity: { $sum: '$items.quantity' } } },
      { $sort: { quantity: -1, name: 1 } },
      { $limit: 5 },
    ]),
  ]);
  return {
    monthOrders: totals[0]?.n || 0,
    monthSales: money(totals[0]?.sales || 0),
    topItems: top.map((row) => ({ itemId: String(row._id), name: row.name, quantity: row.quantity })),
  };
}

/**
 * «مبيعاتي» (the owner, 2026-12-18): for [period] ({ from, to }), what
 * [monthFigures] says (orders agreed, sales: the goods prices agreed,
 * without delivery or insurance, its top items) and the orders that did
 * not go through: refused, cancelled (before or while delivered), expired
 * or brought back.
 */
async function salesFigures(storeUserId, period) {
  const [figures, missed] = await Promise.all([
    monthFigures(storeUserId, period),
    StoreOrder.countDocuments({
      storeUserId,
      createdAt: { $gte: period.from, $lt: period.to },
      ...STORE_ORDER_NOT_COMPLETED,
    }),
  ]);
  return {
    from: period.from,
    to: period.to,
    orders: figures.monthOrders,
    sales: figures.monthSales,
    notCompleted: missed,
    topItems: figures.topItems,
  };
}

function sendCartError(res, err) {
  if (!(err instanceof CartError)) return false;
  res.status(err.status).json({ error: err.message, message: err.message, code: err.code, ...err.extra });
  return true;
}

module.exports = {
  CartError,
  MAX_LINES,
  MAX_QUANTITY,
  MIN_AMOUNT,
  MAX_WEIGHT,
  WEIGHT_STEP,
  amountText,
  cartNoteOf,
  confirmCartOrder,
  describeCart,
  salesFigures,
  discountOptions,
  editCartOrder,
  linesFromCart,
  monthFigures,
  quantityFits,
  sendCartError,
  totalOf,
};
