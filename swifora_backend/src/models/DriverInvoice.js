const mongoose = require('mongoose');

// A sales invoice given to a driver when they pay the platform commission:
// what they worked in the period since their previous payment, what it
// earned, the commission and what they paid. Issued automatically on every
// payment (dashboard "paid" or the in-app payment code), numbered in one
// sequence (INV-000001), never edited; undoing the payment voids it.
const invoiceOrderSchema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  orderNumber: { type: String, default: '' },
  type: { type: String, default: '' },
  typeKey: { type: String, default: '' },
  description: { type: String, default: '' },
  // The name is for the dashboard only; the driver's copy shows the ID.
  customerName: { type: String, default: '' },
  customerPublicId: { type: String, default: '' },
  acceptedAt: { type: Date, default: null },
  status: { type: String, default: '' },
  statusKey: { type: String, default: '' },
  price: { type: Number, default: 0 },
  commission: { type: Number, default: 0 },
  vat: { type: Number, default: 0 },
}, { _id: false });

const driverInvoiceSchema = new mongoose.Schema({
  number: { type: Number, required: true, unique: true },
  code: { type: String, required: true },
  driverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  driver: {
    name: { type: String, default: '' },
    publicId: { type: String, default: '' },
    phone: { type: String, default: '' },
    governorate: { type: String, default: '' },
    area: { type: String, default: '' },
  },
  // The company's tax details when issued (services/companyDetails.js);
  // empty on invoices issued before them, which show the current ones.
  company: {
    name: { type: String, default: '' },
    dealerNumber: { type: String, default: '' },
    address: { type: String, default: '' },
    // How it looks: absent unless set when it was issued.
    phone: { type: String, default: undefined },
    note: { type: String, default: undefined },
    showLogo: { type: Boolean, default: undefined },
  },
  issuedAt: { type: Date, required: true },
  periodFrom: { type: Date, default: null },
  periodTo: { type: Date, required: true },
  method: { type: String, default: 'manual_admin' },
  payVia: { type: String, enum: ['', 'cash', 'transfer', 'wallet'], default: '' },
  paymentId: { type: mongoose.Schema.Types.ObjectId, default: null },
  actionId: { type: mongoose.Schema.Types.ObjectId, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, default: null },
  // Activity in the period (see services/accountStatement.js).
  summary: {
    received: { type: Number, default: 0 },
    offersSent: { type: Number, default: 0 },
    accepted: { type: Number, default: 0 },
    notSelected: { type: Number, default: 0 },
    offersExpired: { type: Number, default: 0 },
    offersWithdrawn: { type: Number, default: 0 },
    offersCancelled: { type: Number, default: 0 },
    rejectedByDriver: { type: Number, default: 0 },
    revoked: { type: Number, default: 0 },
    completed: { type: Number, default: 0 },
    cancelledAfterAcceptance: { type: Number, default: 0 },
  },
  // Some activity of the period happened before the activity log started.
  partialBefore: { type: Date, default: null },
  orders: [invoiceOrderSchema],
  gross: { type: Number, default: 0 },
  commission: { type: Number, default: 0 },
  adjustment: { type: Number, default: 0 },
  // The order insurance collected for the platform (services/insurance.js).
  insurance: { type: Number, default: 0 },
  // The driver's plan when issued, the VAT inside [commission] (per-order
  // plan) and the subscriptions charged in the period (VAT 0).
  plan: { type: String, default: '' },
  vat: { type: Number, default: 0 },
  vatPercent: { type: Number, default: 0 },
  subscription: { type: Number, default: 0 },
  // Partial payments made earlier in the period (each has its own invoice);
  // a partial invoice does not close the period.
  partial: { type: Boolean, default: false },
  partialPaid: { type: Number, default: 0 },
  totalDue: { type: Number, default: 0 },
  net: { type: Number, default: 0 },
  paidAmount: { type: Number, default: 0 },
  remaining: { type: Number, default: 0 },
  voidedAt: { type: Date, default: null },
  voidedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
});

driverInvoiceSchema.index({ driverId: 1, issuedAt: -1 });
driverInvoiceSchema.index({ actionId: 1 });

module.exports = mongoose.model('DriverInvoice', driverInvoiceSchema);
