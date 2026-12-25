const mongoose = require('mongoose');

// A feature the owner switches on or off from the dashboard (first: the
// stores, key 'stores'; then maintenance mode, key 'maintenance'; «استلام من
// المحل» for store orders, key 'storePickup', services/storePickup.js). A
// feature with no document is off. A stopped part of the app has its own
// document: keys 'pauseStores' and 'pauseOrders' (services/appPauses.js),
// 'offOrderChat' and its like for one feature (services/featureSwitches.js),
// and 'stopTypePeople' and its like for one kind of order
// (services/typeStops.js).
const appFeatureSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  enabled: { type: Boolean, default: false },
  // Maintenance mode: the owner's message shown in the app ('' = the
  // default one, services/maintenance.js).
  message: { type: String, default: '', maxlength: 300 },
  // Maintenance and stopped parts: from when and until when (null = from
  // the switch, until switched back; services/pauseWindow.js).
  startsAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },
  // A kind of order stopped in some governorates only (none: everywhere).
  governorates: { type: [String], default: undefined },
  // Old accounts' email confirmation: the day from which an old account that
  // has not confirmed only browses (services/oldAccountsEmail.js).
  deadline: { type: Date, default: null },
  // The order insurance: the shekels added to each price (services/
  // insurance.js; null = the default).
  amount: { type: Number, default: null },
  updatedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('AppFeature', appFeatureSchema);
