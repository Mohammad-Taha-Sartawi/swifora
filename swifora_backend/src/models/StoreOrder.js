const mongoose = require('mongoose');

// A customer's order from a store, while it is between the customer and the
// store (docs/stores/requirements.md, "Flow of a store order"):
//   pending   sent to the store, waiting for it to accept and price it;
//   priced    the store wrote the goods price, waiting for the customer;
//   preparing the customer agreed: the store prepares it, no cancelling;
//   ready     the store pressed "جاهز للتسليم": a delivery order was made
//             ([orderId]) and sent to the drivers as any other order, or,
//             for a pickup ([fulfillment]), the customer was told to come;
//             for one the store delivers itself ('store'), it is on its way;
//   refused   the store refused it (before pricing);
//   cancelled the customer cancelled it (before agreeing to the price),
//             the store could not finish it while preparing, or the team
//             cancelled it from the dashboard ([cancelledBy], [cancelReason]);
//   expired   nobody answered in time: the store did not price a new order
//             in its minutes (10), or the customer did not agree to the price
//             within theirs (30) (services/storeOrders.js, expireStoreOrders).
// From "ready" on the order follows the usual delivery flow (Order); a
// pickup has no Order: the store closes it itself (services/storePickupFlow.js).
const STORE_ORDER_STATUSES = Object.freeze([
  'pending', 'priced', 'preparing', 'ready', 'refused', 'cancelled', 'expired',
]);

// One line of an order from an official store's list (owner 2026-12-15),
// as it was when ordered: later changes to the item do not change it.
const cartLineSchema = new mongoose.Schema({
  itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreItem', required: true },
  name: { type: String, required: true, maxlength: 60 },
  unit: { type: String, default: '', maxlength: 20 },
  // The item's price with its chosen options, for one.
  unitPrice: { type: Number, required: true, min: 0 },
  // The same without the offer it was on (services/storeDealPrice.js), for
  // the dashboard's invoice; not kept when there was none.
  priceBeforeDeal: { type: Number, min: 0 },
  // Pieces, or kilos (in quarters) for an item sold by weight; to the gram
  // for a weight ordered by [amount].
  quantity: { type: Number, required: true, min: 0.001 },
  // «بمبلغ» (the owner, 2026-12-19): the shekels a weight was ordered for
  // («بدي بـ20»), the line's total; null for a weight or pieces.
  amount: { type: Number, default: null, min: 0 },
  sellBy: { type: String, enum: ['piece', 'weight'], default: 'piece' },
  options: {
    type: [new mongoose.Schema({
      group: { type: String, required: true, maxlength: 40 },
      name: { type: String, required: true, maxlength: 40 },
      price: { type: Number, default: 0, min: 0 },
    }, { _id: false })],
    default: [],
  },
  note: { type: String, default: '', maxlength: 200 },
  lineTotal: { type: Number, required: true, min: 0 },
}, { _id: false });

const storeOrderSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  // The store's account, so the store's lists need no join.
  storeUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // What the customer wants, written freely ("2 شاورما وبيبسي").
  description: { type: String, required: true, maxlength: 1000 },
  // The number the driver will call, and where to deliver (as on an order).
  phone: { type: String, required: true, maxlength: 30 },
  location: { type: String, required: true, maxlength: 500 },
  // The exact delivery place on the map ({ lat, lng }), or null: goes on
  // the delivery order, for the driver who takes it.
  dropoff: {
    type: new mongoose.Schema(
      { lat: { type: Number, required: true }, lng: { type: Number, required: true } },
      { _id: false },
    ),
    default: null,
  },
  status: { type: String, enum: STORE_ORDER_STATUSES, default: 'pending' },
  // The goods price the store wrote, in shekels. The driver pays it to the
  // store on pick-up; the platform never holds it.
  goodsPrice: { type: Number, default: null },
  // The insurance on top of the goods price (services/insurance.js), set when
  // the store prices the order; and a part of the customer's earlier debt
  // they agreed to pay with it (moved to the delivery order when it is made).
  insuranceFee: { type: Number, default: 0 },
  debtCharge: { type: Number, default: 0 },
  // The store may change its price until it presses "جاهز للتسليم" (the
  // owner, 2026-12-08), for what the customer added in the chat, say.
  // Before the customer agreed the new price simply replaces the old one;
  // after, it waits here for the customer's yes (customerAnswerMinutes), and
  // meanwhile the store cannot press ready. Refused or unanswered, the
  // agreed price stays (services/storeOrders.js, changeStoreOrderPrice).
  pendingGoodsPrice: { type: Number, default: null },
  pendingPriceNote: { type: String, default: '', maxlength: 200 },
  pendingPriceAt: { type: Date, default: null },
  // The last change the price took: the price before it and what the store
  // wrote it was for, shown to both sides.
  previousGoodsPrice: { type: Number, default: null },
  priceNote: { type: String, default: '', maxlength: 200 },
  refuseReason: { type: String, default: '', maxlength: 200 },
  // 'admin': the team refused it for the store (services/storeOrderByTeam.js).
  // Null: the store itself, as every refused order from before 2026-12-24.
  refusedBy: { type: String, enum: ['admin', null], default: null },
  // Who cancelled it, and why (the store and the team must say).
  cancelledBy: { type: String, enum: ['customer', 'store', 'admin', null], default: null },
  cancelReason: { type: String, default: '', maxlength: 200 },
  // The delivery order made when the store pressed "جاهز للتسليم".
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  // «استلام من المحل» (docs/stores/self-pickup-spec.md): the customer takes
  // the order at the store himself. No delivery order is made: ready with
  // orderId null. Orders from before the field are deliveries.
  // «بوصّلها أنا» (the owner, 2026-12-25; services/storePickup.js): the
  // store prices a delivery as one it takes to the customer itself, with its
  // own delivery price ([storeDeliveryFee]): then 'store'. Like a pickup it
  // has no delivery order and the store closes it; the platform books the
  // store a driver's commission on it (storeBilling.js, 'own_delivery').
  fulfillment: { type: String, enum: ['delivery', 'pickup', 'store'], default: 'delivery' },
  storeDeliveryFee: { type: Number, default: null, min: 0 },
  // The customer's app can show a store's own delivery (sent when the order
  // is made): without it the store is not offered «بوصّلها أنا».
  storeDeliveryOk: { type: Boolean, default: undefined },
  // A pickup: the store pressed «تم التسليم» / «الزبون ما إجا», and when it
  // was reminded that the customer has not come yet.
  handedOverAt: { type: Date, default: null },
  noShowAt: { type: Date, default: null },
  pickupReminderAt: { type: Date, default: null },
  // A pickup: when the team was told that the store pressed «جاهز» on it from
  // an app that does not know pickups (once per order, section 3.4).
  pickupOldAppAlertAt: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  // The minutes the store has to answer this order, and the customer to
  // answer the price asked last: the owner's when each question was asked
  // (services/storeOrderTimes.js). Null: the usual 10 and 30.
  storeAnswerMinutes: { type: Number, default: null },
  customerAnswerMinutes: { type: Number, default: null },
  pricedAt: { type: Date, default: null },
  agreedAt: { type: Date, default: null },
  // Agreed, its commission and insurance not booked yet: removed once they
  // are (services/storeBilling.js bookAgreedOrder, storeMoneyRepair.js).
  moneyPending: { type: Boolean, default: undefined },
  readyAt: { type: Date, default: null },
  refusedAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  expiredAt: { type: Date, default: null },
  // The hand-over (services/storeHandover.js): the 4-digit code the store
  // gives the driver at pick-up, wrong codes typed in a row and the pause
  // after too many.
  handoverCode: { type: String, default: null },
  handoverAttempts: { type: Number, default: 0 },
  handoverLockedUntil: { type: Date, default: null },
  // The delivery: picked up, delivered, cancelled by the customer (their
  // reason, one of the order cancel reasons) and when nothing more is left
  // for the store to do.
  pickedUpAt: { type: Date, default: null },
  deliveredAt: { type: Date, default: null },
  deliveryCancelledAt: { type: Date, default: null },
  deliveryCancelReason: { type: String, default: '', maxlength: 50 },
  deliveryClosedAt: { type: Date, default: null },
  // No offer 10 minutes after ready: when everyone was told.
  noDriverAlertAt: { type: Date, default: null },
  // A driver who could not deliver after pick-up brings the goods back;
  // the store confirms it got them.
  returnStartedAt: { type: Date, default: null },
  returnedAt: { type: Date, default: null },
  // The return code (services/storeReturns.js): the store gives it to the
  // driver once it took the goods back; or it refuses them, and they stay
  // with the driver. returnAlertAt: when the team was told it did neither.
  returnCode: { type: String, default: null },
  returnCodeAttempts: { type: Number, default: 0 },
  returnCodeLockedUntil: { type: Date, default: null },
  returnRefusedAt: { type: Date, default: null },
  returnAlertAt: { type: Date, default: null },
  // Who did not answer in time: the store (a new order) or the customer
  // (the price).
  expiredWaitingFor: { type: String, enum: ['store', 'customer', null], default: null },
  // From an official store's list ('cart', owner 2026-12-15) or written
  // freely ('text'). A cart order keeps its lines; [description] is then
  // made from them, for the driver and for older apps.
  kind: { type: String, enum: ['text', 'cart'], default: 'text' },
  items: { type: [cartLineSchema], default: undefined },
  // The cart's note for the store.
  cartNote: { type: String, default: '', maxlength: 300 },
  // The lines' total now (the store may edit the lines before it confirms),
  // and the total the customer sent: the store confirms at most this much
  // without asking the customer again.
  listTotal: { type: Number, default: null },
  customerTotal: { type: Number, default: null },
  // The store's discount when it confirmed (listTotal - goodsPrice).
  discount: { type: Number, default: 0 },
  confirmedAt: { type: Date, default: null },
  editedAt: { type: Date, default: null },
  // «عدّل الطلب» (the owner, 2026-12-20): when the customer last changed
  // it, before the store answered.
  customerEditedAt: { type: Date, default: null },
  // Put back after it ended by mistake (services/orderUndo.js): the times
  // it may wait for an answer are counted from then.
  waitsFrom: { type: Date, default: null },
  // Let off the store's commission (services/commissionExemptions.js); null
  // again when that is undone. Written with it, so the order is not put back
  // (services/orderUndo.js) at the same moment.
  commissionExemptAt: { type: Date, default: undefined },
  // How long the store said it needs to prepare it, in minutes (the owner,
  // 2026-12-18): chosen when it confirms or prices it; counted from when
  // the customer agreed (agreedAt). Null: not said.
  prepMinutes: { type: Number, default: null },
  // Sent by the app with each new order: the same order sent again (a retry
  // after a lost answer) is not a second one.
  clientRequestId: { type: String, default: null, select: false },
});

storeOrderSchema.index({ storeUserId: 1, status: 1, createdAt: -1 });
// What the stores sold in a period, one of them or all
// (services/storeSalesReport.js, storeCart.js monthFigures).
storeOrderSchema.index({ storeUserId: 1, agreedAt: 1 });
storeOrderSchema.index({ agreedAt: 1 });
storeOrderSchema.index({ createdAt: 1 });
storeOrderSchema.index({ customerId: 1, createdAt: -1 });
// A customer's open order at a store: one at a time (openStoreOrderOf).
storeOrderSchema.index({ customerId: 1, storeId: 1, status: 1 });
// The sweep that ends orders nobody answered in time.
storeOrderSchema.index({ status: 1, createdAt: 1 });
storeOrderSchema.index({ status: 1, pricedAt: 1 });
// The sweep that tells everyone when no driver offered in time.
storeOrderSchema.index({ status: 1, noDriverAlertAt: 1, readyAt: 1 });
storeOrderSchema.index({ orderId: 1 });
storeOrderSchema.index({ moneyPending: 1 }, { partialFilterExpression: { moneyPending: true } });
// The pickup sweep (services/storePickupFlow.js, runPickupSweep): the open
// pickups by readyAt, and the ones closed as not sold in the last 48 hours.
storeOrderSchema.index(
  { status: 1, deliveryClosedAt: 1, readyAt: 1 },
  { partialFilterExpression: { fulfillment: 'pickup' }, name: 'pickup_sweep' },
);
// The same sweep for the store's own deliveries («بوصّلها أنا»).
storeOrderSchema.index(
  { status: 1, deliveryClosedAt: 1, readyAt: 1 },
  { partialFilterExpression: { fulfillment: 'store' }, name: 'store_delivery_sweep' },
);
storeOrderSchema.index(
  { customerId: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } },
);

const StoreOrder = mongoose.model('StoreOrder', storeOrderSchema);
StoreOrder.STATUSES = STORE_ORDER_STATUSES;

module.exports = StoreOrder;
