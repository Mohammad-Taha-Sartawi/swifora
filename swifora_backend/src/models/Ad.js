const mongoose = require('mongoose');

const adSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    body: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    images: {
      type: [String],
      default: [],
    },
    audience: {
      type: String,
      // 'all' is customers and drivers, as it was before the stores had ads
      // (the owner, 2026-12-24): an ad never starts to show to stores by itself.
      enum: ['all', 'customers', 'providers', 'stores'],
      default: 'all',
    },
    // Where it shows (the owner, 2026-12-24), by the names of
    // PRIMARY_GOVERNORATES; none is every governorate.
    governorates: {
      type: [String],
      default: [],
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    startsAt: {
      type: Date,
      default: null,
    },
    endsAt: {
      type: Date,
      default: null,
    },
    // Show the "ends in" countdown on the banner (chosen per ad).
    showCountdown: {
      type: Boolean,
      default: false,
    },
    // '' | 'app:<screen>' | 'store:<store id>' | 'https://...' (see services/adPayload.js).
    link: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    sortOrder: {
      type: Number,
      default: 0,
      min: 0,
      max: 9999,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

adSchema.index({
  isActive: 1,
  audience: 1,
  sortOrder: 1,
});
adSchema.index({ startsAt: 1, endsAt: 1 });

module.exports = mongoose.model('Ad', adSchema);
