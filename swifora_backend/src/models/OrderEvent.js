// What the dashboard team did on an order (a delivery order or a store's
// order): took the driver off, gave it a driver, changed its details, sent
// it to the whole governorate, did the store's step for it. Its own collection, so nothing of it ever
// reaches the apps with the order.
const mongoose = require('mongoose');

const ORDER_EVENT_KINDS = Object.freeze(['order', 'storeOrder']);
const ORDER_EVENT_TYPES = Object.freeze([
  'driver_removed', 'driver_assigned', 'edited', 'widened',
  // The store's own step, done for it (services/storeOrderByTeam.js).
  'store_accepted', 'store_refused', 'store_ready',
  // A locked code opened, or a new one given (services/orderCodes.js).
  'code_unlocked', 'code_renewed',
  // Something taken out of its chat (services/chatRemoval.js).
  'message_removed',
  // A cancellation or a completion taken back (services/orderUndo.js).
  'undone',
]);

const orderEventSchema = new mongoose.Schema({
  kind: { type: String, enum: ORDER_EVENT_KINDS, required: true },
  // The Order or the StoreOrder.
  subject: { type: mongoose.Schema.Types.ObjectId, required: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  type: { type: String, enum: ORDER_EVENT_TYPES, required: true },
  at: { type: Date, default: Date.now },
  // The name as it was then: the line still says who after the staff
  // account is renamed or removed.
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  adminName: { type: String, default: '' },
  // The driver given the order, or taken off it, and the one replaced.
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  previousProviderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  price: { type: Number, default: null },
  previousPrice: { type: Number, default: null },
  reason: { type: String, default: '', maxlength: 300 },
  // Which of the order's codes: never its digits.
  code: { type: String, enum: ['', 'delivery', 'handover', 'return'], default: '' },
  // An undo: what it was before it, and what it went back to.
  undone: { type: String, enum: ['', 'completed', 'cancelled'], default: '' },
  undoneTo: { type: String, default: '' },
  // When, by whom and why it had ended: the order itself no longer says.
  ended: {
    at: { type: Date, default: null },
    by: { type: String, default: '' },
    reason: { type: String, default: '' },
  },
  // An edit: each field with what it was and what it became.
  changes: {
    type: [new mongoose.Schema({
      field: { type: String, required: true },
      from: { type: String, default: '', maxlength: 2000 },
      to: { type: String, default: '', maxlength: 2000 },
    }, { _id: false })],
    default: [],
  },
});

orderEventSchema.index({ kind: 1, subject: 1, at: 1 });
orderEventSchema.index({ customerId: 1 });

const OrderEvent = mongoose.model('OrderEvent', orderEventSchema);
OrderEvent.KINDS = ORDER_EVENT_KINDS;

module.exports = OrderEvent;
