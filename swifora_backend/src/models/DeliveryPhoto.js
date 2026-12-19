const mongoose = require('mongoose');

// «صوّر التسليم» (the owner, 2026-12-18): the driver's optional photo of the
// goods where they left them, before «تم التوصيل». One per order (a new
// one replaces it). Kept in the database (not a public folder): only the
// order's customer, that driver and the team see it, and MongoDB removes
// it 30 days later (expiresAt).
const deliveryPhotoSchema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  providerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  contentType: { type: String, enum: ['image/jpeg', 'image/png'], required: true },
  data: { type: Buffer, required: true, select: false },
  size: { type: Number, required: true },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
});

deliveryPhotoSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('DeliveryPhoto', deliveryPhotoSchema);
