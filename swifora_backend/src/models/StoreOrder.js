const mongoose = require('mongoose');

// A customer's order from a store, while it is between the customer and the
// store (docs/stores/requirements.md, "Flow of a store order"):
//   pending   sent to the store, waiting for it to accept and price it;
//   priced    the store wrote the goods price, waiting for the customer;
//   preparing the customer agreed: the store prepares it, no cancelling;
//   ready     the store pressed "جاهز للتسليم": a delivery order was made
//             ([orderId]) and sent to the drivers as any other order;
//   refused   the store refused it (before pricing);
//   cancelled the customer cancelled it (before agreeing to the price);
//   expired   nobody answered in time: the store did not price a new order
//             within 10 minutes, or the customer did not agree to the price
//             within 30 (services/storeOrders.js, expireStoreOrders).
// From "ready" on the order follows the usual delivery flow (Order).
const STORE_ORDER_STATUSES = Object.freeze([
  'pending', 'priced', 'preparing', 'ready', 'refused', 'cancelled', 'expired',
]);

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
  status: { type: String, enum: STORE_ORDER_STATUSES, default: 'pending' },
  // The goods price the store wrote, in shekels. The driver pays it to the
  // store on pick-up; the platform never holds it.
  goodsPrice: { type: Number, default: null },
  refuseReason: { type: String, default: '', maxlength: 200 },
  // The delivery order made when the store pressed "جاهز للتسليم".
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  createdAt: { type: Date, default: Date.now },
  pricedAt: { type: Date, default: null },
  agreedAt: { type: Date, default: null },
  readyAt: { type: Date, default: null },
  refusedAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  expiredAt: { type: Date, default: null },
  // Who did not answer in time: the store (a new order) or the customer
  // (the price).
  expiredWaitingFor: { type: String, enum: ['store', 'customer', null], default: null },
  // Sent by the app with each new order: the same order sent again (a retry
  // after a lost answer) is not a second one.
  clientRequestId: { type: String, default: null, select: false },
});

storeOrderSchema.index({ storeUserId: 1, status: 1, createdAt: -1 });
storeOrderSchema.index({ customerId: 1, createdAt: -1 });
// The sweep that ends orders nobody answered in time.
storeOrderSchema.index({ status: 1, createdAt: 1 });
storeOrderSchema.index({ status: 1, pricedAt: 1 });
storeOrderSchema.index(
  { customerId: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } },
);

const StoreOrder = mongoose.model('StoreOrder', storeOrderSchema);
StoreOrder.STATUSES = STORE_ORDER_STATUSES;

module.exports = StoreOrder;
