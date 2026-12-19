const mongoose = require('mongoose');

// "A new version of the app is out": sent from the dashboard once the
// version is in the store (routes/adminAppUpdate.js). The apps ask on start
// whether their own version is older (routes/appUpdate.js) and offer the
// store; a mandatory notice keeps an older version from being used until
// it is updated. A withdrawn notice no longer counts (sent by mistake, or
// the version was pulled from the store).
const appUpdateNoticeSchema = new mongoose.Schema({
  platform: {
    type: String,
    // iPhone since 2026-12-18 (sent apart: Apple approves a version later).
    enum: ['android', 'ios'],
    default: 'android',
  },
  // The store's version code (Android versionCode = the app's build number).
  versionCode: { type: Number, required: true, min: 1 },
  mandatory: { type: Boolean, default: false },
  title: { type: String, required: true, maxlength: 150 },
  body: { type: String, required: true, maxlength: 1000 },
  recipientCount: { type: Number, default: 0 },
  sentAt: { type: Date, default: Date.now },
  sentBy: { type: String, default: '' },
  withdrawnAt: { type: Date, default: null },
  withdrawnBy: { type: String, default: '' },
});

appUpdateNoticeSchema.index({ platform: 1, versionCode: -1 });
appUpdateNoticeSchema.index({ sentAt: -1 });

module.exports = mongoose.model('AppUpdateNotice', appUpdateNoticeSchema);
