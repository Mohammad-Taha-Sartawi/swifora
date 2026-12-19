const mongoose = require('mongoose');

// The monthly subscription of a driver on the subscription plan
// (services/commissionSettings.js), charged when a cycle ends
// (services/commissionBilling.js runBillingSweep). The amount is added to
// what the driver owes through commissionAdjustment; this record says what
// it was for, so the invoice shows it on its own line (VAT 0).
const driverSubscriptionChargeSchema = new mongoose.Schema({
  driverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  amount: { type: Number, required: true, min: 0 },
  periodFrom: { type: Date, required: true },
  periodTo: { type: Date, required: true },
  bookedAt: { type: Date, default: Date.now },
});

// One charge per cycle.
driverSubscriptionChargeSchema.index({ driverId: 1, periodFrom: 1 }, { unique: true });
driverSubscriptionChargeSchema.index({ driverId: 1, bookedAt: 1 });

module.exports = mongoose.model('DriverSubscriptionCharge', driverSubscriptionChargeSchema);
