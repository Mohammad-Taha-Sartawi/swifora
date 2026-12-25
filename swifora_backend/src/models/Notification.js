const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  type: { type: String, enum: ['new_offer', 'offer_accepted', 'offer_not_selected', 'driver_taken', 'order_pending', 'new_order', 'offer_submitted', 'order_completed', 'delivery_confirmation', 'delivery_confirmed', 'delivery_rejected', 'new_rating', 'customer_rated', 'report_reply', 'broadcast', 'order_cancelled', 'order_no_offers', 'order_no_drivers', 'delivery_returned', 'delivery_issue', 'store_billing_changed', 'store_closed', 'store_catalog', 'account_deletion_declined', 'acceptance_revoked', 'commission_due', 'commission_frozen', 'commission_confirmed', 'account_status', 'order_resent',
    // The team changed the order's address, number or notes
    // (services/orderEdit.js): shown as a message, opens no screen.
    'order_edited',
    // The owner asks to accept the new terms (services/legalNotices.js).
    'legal_update',
    // A driver who has not opened the app for 22 hours (services/driverPresence.js).
    'availability_expiring',
    // The team's answer on a store's «اطلب تغيير بيانات المتجر».
    'store_change_request',
    // The team's answer to a suggestion (services/feedbackReplies.js): the
    // whole text, opens no screen.
    'feedback_reply',
    // Orders from stores (StoreOrder): the store's side, then the customer's.
    'store_new_order', 'store_order_agreed', 'store_order_confirmed', 'store_order_edited', 'store_order_customer_edited', 'store_order_cancelled',
    'store_order_priced', 'store_order_refused', 'store_order_ready',
    'store_order_expired', 'store_order_expired_store', 'store_new_rating',
    // The store or the team ended the customer's order (the customer's).
    'store_order_cancelled_customer',
    // The store changed its price after the customer agreed, and the answer.
    'store_order_price_change', 'store_order_price_accepted', 'store_order_price_refused',
    // The hand-over (services/storeHandover.js).
    'store_driver_accepted', 'store_driver_released', 'store_order_picked_up',
    'store_order_delivered', 'store_delivery_cancelled', 'store_goods_returning',
    'store_order_no_driver', 'store_order_waiting_driver',
    // «استلام من المحل»: the customer's (ready, handed over, did not come),
    // then the store's reminder.
    'store_pickup_ready', 'store_pickup_done', 'store_pickup_no_show', 'store_pickup_waiting',
    // «بوصّلها أنا»: the store left with the customer's order.
    'store_delivery_on_way',
    'store_own_delivery_waiting',
    // The store's account with the platform (services/storeBilling.js).
    'store_billing_due', 'store_billing_frozen', 'store_billing_confirmed',
    // A driver changed the price: their live offer, or after the customer
    // accepted it (waiting for the customer's answer), and the answer.
    'offer_price_changed', 'order_price_change', 'order_price_accepted', 'order_price_refused'], required: true },
  title: { type: String, required: true },
  body: { type: String, required: true },
  read: { type: Boolean, default: false },
  pinned: { type: Boolean, default: false },
  // When the user confirmed the pop-up of a broadcast message. The message
  // itself stays pinned in the notifications list until it expires.
  acknowledgedAt: { type: Date, default: null },
  // Deleted by the TTL index below. 30 days unless set shorter (pinned
  // messages, account notices): the screen never shows anything older
  // (services/notificationWindow.js), so nothing is kept longer either.
  expireAt: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
  createdAt: { type: Date, default: Date.now },
  // Several quick changes told in one notification (the team editing one
  // item of a store, services/storeItemNotices.js): what it is about, and
  // the changes its text is written from. Never sent to the apps.
  groupKey: { type: String, select: false },
  groupFacts: { type: [mongoose.Schema.Types.Mixed], default: undefined, select: false },
  // Which automatic notice it is (services/noticeRegistry.js): the owner may
  // reword it, so its title does not say. The apps get it as `notice`.
  noticeKey: { type: String, select: false },
  // The dashboard message this is a copy of, and the version of its text
  // (services/broadcastDelivery.js). Never sent to the apps.
  broadcastId: { type: mongoose.Schema.Types.ObjectId, select: false },
  broadcastVersion: { type: Number, select: false },
  // A dashboard message's picture and button (models/BroadcastMessage.js):
  // sent to the apps; the ones from before leave them out.
  image: { type: String },
  link: { type: String },
  buttonLabel: { type: String },
});

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, read: 1 });
notificationSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
// Only the copies of dashboard messages. $exists, not $type: MongoDB does not
// use a $type index for a plain { broadcastId } query.
notificationSchema.index({ broadcastId: 1 }, { partialFilterExpression: { broadcastId: { $exists: true } } });

module.exports = mongoose.model('Notification', notificationSchema);