const mongoose = require('mongoose');

// A name or a phone of a driver, a customer or a store owner before and after
// it changed, when, and by whom (services/accountChanges.js): «الأسماء
// والأرقام القديمة» in the file. Removed with the account.
const accountChangeSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // phone: one number in place of another. phoneAdded / phoneRemoved: a number
  // came or went. mainPhone: another of the account's numbers became the main.
  field: { type: String, enum: ['name', 'phone', 'phoneAdded', 'phoneRemoved', 'mainPhone'], required: true },
  from: { type: String, default: '', maxlength: 200 },
  to: { type: String, default: '', maxlength: 200 },
  at: { type: Date, default: Date.now },
  by: { type: String, enum: ['self', 'team'], required: true },
  // Who of the team made it, or approved the driver's own new name.
  adminName: { type: String, default: '', maxlength: 120 },
  // A driver changed his own number and the team has not looked yet.
  unseen: { type: Boolean, default: false },
});

accountChangeSchema.index({ userId: 1, at: -1 });
accountChangeSchema.index({ at: -1 }, { partialFilterExpression: { unseen: true } });

module.exports = mongoose.model('AccountChange', accountChangeSchema);
