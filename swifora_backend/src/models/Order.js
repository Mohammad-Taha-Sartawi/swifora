const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // A store owner ordering a driver directly (the owner, 2026-12-17): the
  // order is the store account's (customerId), and drivers see the store —
  // its name, section and photo — instead of a customer.
  byStore: {
    type: new mongoose.Schema(
      {
        storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
        name: { type: String, default: '' },
        sectionName: { type: String, default: '' },
        logoUrl: { type: String, default: '' },
      },
      { _id: false },
    ),
    default: null,
  },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  type: { type: String, enum: ['product', 'people', 'goods'], required: true },
  description: { type: String, required: true, maxlength: 2000 },
  phone: { type: String, required: true, maxlength: 30 },
  area: { type: String, default: '' },
  governorate: { type: String, default: '' },
  governorateLevel: { type: Boolean, default: false },
  // Sent to every driver of its governorate, whatever their own scope: a
  // store order nobody offered on in time (services/storeHandover.js).
  sentWider: { type: Boolean, default: false },
  location: { type: String, default: '', maxlength: 500 },
  // The exact delivery place the customer set on the map ({ lat, lng }),
  // or null. Private: never read unless asked for (`+dropoff`); only the
  // customer and the driver whose offer was accepted see it.
  dropoff: {
    type: new mongoose.Schema(
      { lat: { type: Number, required: true }, lng: { type: Number, required: true } },
      { _id: false },
    ),
    default: null,
    select: false,
  },
  // The new order form, one per type (the owner, 2026-12-18). [details] is
  // the customer's own words (what to bring, the goods, a note); null on
  // orders from older apps, which have [description] only. Every order still
  // has [description]: the app writes all of it there for older drivers' apps.
  details: { type: String, default: null, maxlength: 2000 },
  // «عدّل الطلب» (the owner, 2026-12-20): when the customer last changed
  // what it asks for, before any offer.
  contentEditedAt: { type: Date, default: null },
  // People and goods: where from (the written place) and its exact point,
  // private like [dropoff].
  pickup: { type: String, default: '', maxlength: 500 },
  pickupPoint: {
    type: new mongoose.Schema(
      { lat: { type: Number, required: true }, lng: { type: Number, required: true } },
      { _id: false },
    ),
    default: null,
    select: false,
  },
  // People: how many ride (4 means four or more).
  passengers: { type: Number, default: null, min: 1, max: 4 },
  // People: the car the customer requires (the owner, 2026-12-21): public,
  // private or both; null on an older order (read as both). Who gets it:
  // services/vehicleMatch.js.
  vehicleKind: { type: String, enum: ['public', 'private', 'any', null], default: null },
  // Goods: how big, and whether loading help is wanted.
  goodsSize: { type: String, enum: ['small', 'medium', 'large', null], default: null },
  loadingHelp: { type: Boolean, default: null },
  // A product: the shop to buy it from, when the customer named one.
  shopName: { type: String, default: '', maxlength: 100 },
  // An order from another governorate than the customer's own: it goes only
  // to drivers registered in the customer's governorate who are in the
  // order's governorate right now ([targetProviderIds]).
  crossGovernorate: { type: Boolean, default: false },
  customerGovernorate: { type: String, default: '' },
  targetProviderIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  crossGovernorateDispatchedAt: { type: Date, default: null },
  status: {
    type: String,
    enum: ['pending', 'offered', 'accepted', 'fulfilling', 'completed', 'cancelled', 'expired'],
    default: 'pending',
  },
  price: { type: Number, default: 0 },
  providerEarning: { type: Number, default: 0 },
  platformCommission: { type: Number, default: 0 },
  // The driver's plan when the commission was booked ('' before plans),
  // and the VAT inside platformCommission with its percent (per order).
  commissionPlan: { type: String, default: '' },
  commissionVat: { type: Number, default: 0 },
  commissionVatPercent: { type: Number, default: 0 },
  // Taken in the driver's free month (services/freeMonth.js): no
  // commission, also after a new price.
  commissionFree: { type: Boolean, default: false },
  // The driver's own amount it was booked with (services/ownCommission.js),
  // for a new price later; null: the common one.
  commissionOwnRate: { type: Number, default: null },
  // A new price the driver asks for after the customer accepted the offer
  // (until "بدء التوصيل"), waiting for the customer's yes for 30 minutes
  // (services/orderPriceChange.js); then the price it replaced and why.
  pendingPrice: { type: Number, default: null },
  pendingPriceNote: { type: String, default: '', maxlength: 200 },
  pendingPriceAt: { type: Date, default: null },
  previousPrice: { type: Number, default: null },
  priceNote: { type: String, default: '', maxlength: 200 },
  commissionWaivedAt: { type: Date, default: null },
  estimatedTime: { type: Number, default: 0 },
  acceptedAt: { type: Date, default: null },
  // When the commission was booked, when that is not the acceptance: an
  // order the driver returned and the customer then said arrived is booked
  // at that answer (services/deliveryReturns.js), so a payment the driver
  // made in between does not count it as paid.
  commissionBookedAt: { type: Date, default: null },
  fulfillingAt: { type: Date, default: null },
  completionRequestedAt: { type: Date, default: null },
  deliveryConfirmedAt: { type: Date, default: null },
  deliveryRejectedAt: { type: Date, default: null },
  deliveryRejectionReason: { type: String, default: '' },
  // The customer's delivery code (services/deliveryCode.js): given when the
  // delivery starts (product and goods orders), shown to the customer only
  // and typed by the driver to finish. Never selected by default, so the
  // driver's answers do not carry it.
  deliveryCode: { type: String, default: null, select: false },
  deliveryCodeRequired: { type: Boolean, default: false },
  deliveryCodeAttempts: { type: Number, default: 0 },
  deliveryCodeLockedUntil: { type: Date, default: null },
  // When the driver typed the customer's right code (completed with it).
  deliveryCodeConfirmedAt: { type: Date, default: null },
  // The driver said the customer had no code: completed by the customer's
  // confirmation instead. Shown to the team.
  deliveredWithoutCode: { type: Boolean, default: false },
  // Finished without its code: it waits for the customer or the team and
  // never completes by itself (services/codeRequired.js); and when the team
  // was told that the customer has not answered.
  customerMustConfirm: { type: Boolean, default: false },
  unconfirmedAlertAt: { type: Date, default: null },
  offerWindowExpiredAt: { type: Date, default: null },
  offerSuspendedUntil: { type: Date, default: null },
  // The offerSuspendedUntil the customer was told about, so each
  // suspension is told once (services/unansweredOrders.js).
  noDriversNoticeFor: { type: Date, default: null, select: false },
  // When the order was last sent out to the drivers: resent by the customer
  // or the team, or reopened after an acceptance was taken back. Null means
  // never since creation (createdAt). An order with no offer within 30
  // minutes of it ends its offer period (endUnansweredOrders).
  sentToDriversAt: { type: Date, default: null },
  // When the order last went back to waiting for offers because its last
  // offer was gone (ran out, withdrawn, rejected by the team): it gets a
  // fresh UNANSWERED_ORDER_MS from then (services/orderLifecycle.js).
  offersWaitFrom: { type: Date, default: null },
  createdAt: { type: Date, default: Date.now },
  completedAt: { type: Date, default: null },
  // When the driver added «صورة التسليم» (models/DeliveryPhoto.js, kept 30
  // days), or null.
  deliveryPhotoAt: { type: Date, default: null },
  // Who completed an order the customer did not confirm: 'system' when the
  // customer left the delivery confirmation unanswered for 15 minutes,
  // 'admin' from the dashboard (which staff member and why are for the team
  // only). Null when the customer confirmed it.
  completedBy: { type: String, enum: ['system', 'admin', null], default: null },
  completedByAdminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null, select: false },
  completeReason: { type: String, default: '', maxlength: 300, select: false },
  // Set when the customer or the dashboard cancels the order. Which staff
  // member and why are for the team only: not selected by default, so the
  // apps never receive them.
  cancelledAt: { type: Date, default: null },
  // 'store': the store confirmed it got back goods a driver could not deliver.
  cancelledBy: { type: String, enum: ['customer', 'admin', 'store', null], default: null },
  cancelledByAdminId: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null, select: false },
  cancelReason: { type: String, default: '', maxlength: 300, select: false },
  // An order from a store (the stores feature): made when the store pressed
  // "جاهز للتسليم" (StoreOrder). The driver pays the store [goodsPrice] on
  // pick-up and takes it from the customer with the delivery price.
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreOrder', default: null },
  // An order of a «حساب عرض» kit (models/DemoKit.js): only its kit's driver
  // sees it. Null for every real order.
  demoKitId: { type: mongoose.Schema.Types.ObjectId, ref: 'DemoKit', default: null, index: true },
  storeName: { type: String, default: '' },
  goodsPrice: { type: Number, default: null },
  // What the customer asked the store for, on its own (the driver's card
  // shows it apart from the store and the price; the description keeps all).
  storeItems: { type: String, default: '', maxlength: 2000 },
  // The insurance (services/insurance.js; the owner, 2026-12-13). On top of
  // the driver's [price]: [insuranceFee], set when the offer is accepted, and
  // [debtCharge], a part of an earlier debt the customer agreed to pay with
  // this order. On a store's order, [storeInsuranceFee] is on top of
  // [goodsPrice]: the driver pays the store both. The customer pays the driver
  // all of it; the driver owes the platform the insurance and the debt.
  insuranceFee: { type: Number, default: 0 },
  // Accepted while its customer or its store is left out of the insurance
  // (services/insurance.js): no fee, and no compensation for the driver.
  insuranceExempt: { type: Boolean, default: false },
  debtCharge: { type: Number, default: 0 },
  storeInsuranceFee: { type: Number, default: 0 },
  // When the delivered order's insurance was booked (once).
  insuranceSettledAt: { type: Date, default: null },
  // Sent by the app with each new order and kept until it is created: the
  // same order sent again (a retry after a lost answer) is not a second one.
  clientRequestId: { type: String, default: null, select: false },
});

orderSchema.index({ providerId: 1, status: 1, createdAt: -1 });
orderSchema.index({ area: 1, status: 1 });
orderSchema.index({ governorate: 1, status: 1, governorateLevel: 1 });
orderSchema.index({ customerId: 1, createdAt: -1 });
// The orders of a period: made in it (services/platformReport.js), and
// booked in it (services/commissionReport.js bookedInPeriodFilter).
orderSchema.index({ createdAt: 1 });
orderSchema.index({ acceptedAt: 1 });
orderSchema.index({ commissionBookedAt: 1 });
orderSchema.index(
  { customerId: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $type: 'string' } } },
);
orderSchema.index({ targetProviderIds: 1, status: 1 }, { partialFilterExpression: { crossGovernorate: true } });
// The 30-second sweeps (index.js, services/orderLifecycle.js) go straight to
// the orders that wait for them instead of reading every order (2026-12-18
// audit): deliveries left to confirm, offers paused or unanswered.
orderSchema.index({ status: 1, completionRequestedAt: 1 });
orderSchema.index({ status: 1, offerSuspendedUntil: 1 });
orderSchema.index({ status: 1, sentToDriversAt: 1 });

module.exports = mongoose.model('Order', orderSchema);