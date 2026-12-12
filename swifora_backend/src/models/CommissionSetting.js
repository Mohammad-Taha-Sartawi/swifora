const mongoose = require('mongoose');

const commissionSettingSchema = new mongoose.Schema({
  key: {
    type: String,
    unique: true,
    default: 'platform',
  },
  type: {
    type: String,
    enum: ['fixed', 'percent'],
    default: 'fixed',
  },
  value: {
    type: Number,
    default: 1,
    min: 0,
  },
  // The two plans a driver or a store picks at sign-up (the owner,
  // 2026-12-09): per order (type/value above, plus VAT) or a monthly
  // subscription (VAT 0). Changed in the dashboard's settings.
  subscriptionAmount: {
    type: Number,
    default: 149,
    min: 0,
  },
  // Value added tax added on top of the per-order commission, in percent.
  vatPercent: {
    type: Number,
    default: 16,
    min: 0,
    max: 100,
  },
  // Show the "commission due" card (with "pay now") on the driver's home
  // screen in the app. On by default.
  showDriverCommissionCard: {
    type: Boolean,
    default: true,
  },
  // The company's tax details on every invoice (services/companyDetails.js).
  // Empty: invoices show none of them.
  companyName: { type: String, default: '' },
  companyDealerNumber: { type: String, default: '' },
  companyAddress: { type: String, default: '' },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

module.exports = mongoose.model('CommissionSetting', commissionSettingSchema);
