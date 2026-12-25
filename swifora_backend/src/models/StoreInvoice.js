const mongoose = require('mongoose');

// A store's invoice, issued with each payment (services/storeBilling.js): the
// lines it settles (commissions per order, subscriptions, adjustments since
// the previous invoice), what was due, what was paid and what is left.
const lineSchema = new mongoose.Schema({
  kind: { type: String, required: true },
  at: { type: Date, required: true },
  amount: { type: Number, required: true },
  description: { type: String, default: '' },
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, default: null },
  goodsPrice: { type: Number, default: null },
  // The VAT inside [amount].
  vat: { type: Number, default: 0 },
}, { _id: false });

// One order of the period (the owner, 2026-12-18: like the driver's
// invoice): agreed with the customer in the period, what it sold and what
// the platform took on it.
const invoiceOrderSchema = new mongoose.Schema({
  storeOrderId: { type: mongoose.Schema.Types.ObjectId, default: null },
  orderNumber: { type: String, default: '' },
  agreedAt: { type: Date, default: null },
  // The name is for the dashboard only; the store's copy shows the ID.
  customerName: { type: String, default: '' },
  customerPublicId: { type: String, default: '' },
  statusKey: { type: String, default: '' },
  goodsPrice: { type: Number, default: 0 },
  commission: { type: Number, default: 0 },
  vat: { type: Number, default: 0 },
  insurance: { type: Number, default: 0 },
  // «بوصّلها أنا»: what the store owed for delivering it itself (with VAT).
  ownDelivery: { type: Number, default: 0 },
}, { _id: false });

const storeInvoiceSchema = new mongoose.Schema({
  number: { type: Number, required: true, unique: true },
  code: { type: String, required: true },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  store: {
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
  issuedAt: { type: Date, default: Date.now },
  periodFrom: { type: Date, default: null },
  periodTo: { type: Date, default: null },
  method: { type: String, default: '' },
  payVia: { type: String, enum: ['', 'cash', 'transfer', 'wallet'], default: '' },
  paymentId: { type: mongoose.Schema.Types.ObjectId, default: null },
  lines: { type: [lineSchema], default: [] },
  // The period's activity and its orders (services/storeBilling.js
  // invoiceActivity); absent on invoices issued before 2026-12-18.
  summary: { type: mongoose.Schema.Types.Mixed, default: null },
  orders: { type: [invoiceOrderSchema], default: [] },
  goodsTotal: { type: Number, default: 0 },
  // The store's plan when issued and the VAT of the lines (0 on the
  // subscription): the invoice shows it on its own line.
  plan: { type: String, default: '' },
  vatPercent: { type: Number, default: 0 },
  vatTotal: { type: Number, default: 0 },
  // Owed before this payment, paid now, left after it.
  totalDue: { type: Number, default: 0 },
  paidAmount: { type: Number, default: 0 },
  remaining: { type: Number, default: 0 },
  partial: { type: Boolean, default: false },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  // Its payment was undone (services/storePaymentUndo.js).
  voidedAt: { type: Date, default: null },
  voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
});

storeInvoiceSchema.index({ storeId: 1, issuedAt: -1 });

module.exports = mongoose.model('StoreInvoice', storeInvoiceSchema);
