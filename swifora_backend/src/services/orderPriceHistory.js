// Every price change a driver or a store asked for on an order: kept as it
// happens (models/OrderPriceChange.js) and listed for the dashboard's order
// window. The order holds only the last one, so changes from before the
// history are shown from what the order still has.
const OrderPriceChange = require('../models/OrderPriceChange');
const { minutesText } = require('./storeOrderTimes');

// How long the customer has to answer (orderPriceChange.js), unless the
// change says otherwise (a store's: storeOrders.js).
const ANSWER_MINUTES = 30;
const MINUTE = 60 * 1000;
const minutesOf = (row) => row.answerMinutes ?? ANSWER_MINUTES;
/** The changes whose time to answer was not over at [now]. */
const stillOpenAt = (now) => ({
  $expr: { $gt: [{ $add: ['$askedAt', { $multiply: [{ $ifNull: ['$answerMinutes', ANSWER_MINUTES] }, MINUTE] }] }, now] },
});

const ANSWER_LABELS = Object.freeze({
  waiting: 'بانتظار جواب الزبون',
  direct: 'صار هو السعر فوراً (قبل موافقة الزبون على أي سعر)',
  agreed: 'وافق الزبون',
  refused: 'رفض الزبون، وضل السعر القديم',
  replaced: 'انكتب سعر ثاني بداله قبل ما يجاوب الزبون',
  cancelled: 'لغى الزبون الطلب بسببه',
  closed: 'سقط لأن الطلب مشي أو تغيّر قبل ما يجاوب الزبون',
  applied: 'صار هو السعر',
});
const answerText = (row, answer) => (answer === 'expired'
  ? `ما جاوب الزبون خلال ${minutesText(minutesOf(row))}، وضل السعر القديم`
  : ANSWER_LABELS[answer]);

/** Never lets a failed line stop the price change itself. */
async function quietly(work) {
  try {
    await work();
  } catch (error) {
    console.error('Price history failed:', error.message);
  }
}

/**
 * [change]: { kind, subject, customerId, stage, askedBy, oldPrice, newPrice,
 * note, askedAt, answerMinutes, answer }. One still waiting is over: the newer took its place.
 */
function priceChangeAsked(change) {
  return quietly(async () => {
    const { kind, subject, askedAt } = change;
    await OrderPriceChange.updateMany(
      { kind, subject, answer: 'waiting', ...stillOpenAt(askedAt) },
      { $set: { answer: 'replaced', answeredAt: askedAt } },
    );
    await OrderPriceChange.create(change);
  });
}

/** The customer's answer to the change asked at [askedAt]. */
function priceChangeAnswered({ kind, subject, askedAt, answer }) {
  return quietly(() => OrderPriceChange.updateOne(
    { kind, subject, askedAt, answer: 'waiting' },
    { $set: { answer, answeredAt: new Date() } },
  ));
}

/**
 * The order left [askedBy] (a driver, or the store) or ended: his
 * change nobody answered yet fell with it. Written now, because once its
 * time is over it would read as a customer who did not answer.
 */
function priceChangeDropped({ kind, subject, askedBy }) {
  return quietly(async () => {
    const now = new Date();
    await OrderPriceChange.updateMany(
      { kind, subject, askedBy: askedBy || null, answer: 'waiting', ...stillOpenAt(now) },
      { $set: { answer: 'closed', answeredAt: now } },
    );
  });
}

const same = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

/** What an order from before the history still says of its last change. */
function fromStoredFields(current, known) {
  const found = [];
  const base = { stage: current.stage, askedBy: current.askedBy };
  // Open again without a driver, a delivery has no price: nothing "became" it.
  const hasPrice = current.kind !== 'order' || (current.askedBy && Number(current.price) > 0);
  if (hasPrice && current.previous != null && !known.some((row) => same(row.newPrice, current.price) && same(row.oldPrice, current.previous))) {
    found.push({ ...base, oldPrice: current.previous, newPrice: current.price, note: current.note || '', askedAt: null, answer: 'applied' });
  }
  if (current.pending != null && current.pendingAt
    && !known.some((row) => new Date(row.askedAt).getTime() === new Date(current.pendingAt).getTime())) {
    found.push({ ...base, oldPrice: current.price, newPrice: current.pending, note: current.pendingNote || '', askedAt: current.pendingAt, answerMinutes: current.answerMinutes, answer: 'waiting' });
  }
  return found;
}

/** The order's own fields, named alike for a delivery and a store's order. */
function currentOf(kind, doc) {
  return kind === 'order' ? {
    kind, stage: 'order', askedBy: doc.providerId || null, waitingStatus: 'accepted', status: doc.status,
    price: doc.price, previous: doc.previousPrice, note: doc.priceNote,
    pending: doc.pendingPrice, pendingNote: doc.pendingPriceNote, pendingAt: doc.pendingPriceAt,
  } : {
    kind, stage: 'goods', askedBy: doc.storeUserId || null, waitingStatus: 'preparing', status: doc.status,
    price: doc.goodsPrice, previous: doc.previousGoodsPrice, note: doc.priceNote,
    pending: doc.pendingGoodsPrice, pendingNote: doc.pendingPriceNote, pendingAt: doc.pendingPriceAt,
    answerMinutes: doc.customerAnswerMinutes,
  };
}

/** What became of a change nobody answered. */
function answerNow(row, current, now) {
  if (row.answer !== 'waiting') return row.answer;
  if (now - new Date(row.askedAt) >= minutesOf(row) * MINUTE) return 'expired';
  const open = current.status === current.waitingStatus && current.pendingAt
    && new Date(current.pendingAt).getTime() === new Date(row.askedAt).getTime();
  return open ? 'waiting' : 'closed';
}

/**
 * The price changes of an order ([kind] 'order' or 'storeOrder', [doc] as
 * stored), oldest first.
 */
async function priceChangesOf(kind, doc, { now = new Date() } = {}) {
  const current = currentOf(kind, doc);
  const rows = await OrderPriceChange.find({ kind, subject: doc._id }).sort({ askedAt: 1, _id: 1 }).lean();
  return [...rows, ...fromStoredFields(current, rows)]
    .sort((a, b) => new Date(a.askedAt || 0) - new Date(b.askedAt || 0))
    .map((row) => {
      const answer = answerNow(row, current, now);
      return {
        stage: row.stage,
        by: row.stage === 'goods' ? 'store' : 'driver',
        askedBy: row.askedBy ? String(row.askedBy) : null,
        oldPrice: row.oldPrice,
        newPrice: row.newPrice,
        note: row.note || '',
        askedAt: row.askedAt,
        answer,
        // A store's own order: the store is the one who answers.
        answerText: doc.byStore ? answerText(row, answer).replaceAll('الزبون', 'المتجر') : answerText(row, answer),
        answeredAt: row.answeredAt || (answer === 'expired' ? new Date(new Date(row.askedAt).getTime() + minutesOf(row) * MINUTE) : null),
      };
    });
}

module.exports = { priceChangeAnswered, priceChangeAsked, priceChangeDropped, priceChangesOf };
