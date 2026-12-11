// The stores (تسوّق) on/off switch, set by the owner in the dashboard. Off
// until switched on: the app then offers no store sign-up and no تسوّق, and
// the store sign-up is refused.
const AppFeature = require('../models/AppFeature');

const STORES = 'stores';

async function storesEnabled() {
  const feature = await AppFeature.findOne({ key: STORES }).select('enabled').lean();
  return feature?.enabled === true;
}

async function setStoresEnabled(enabled) {
  const feature = await AppFeature.findOneAndUpdate(
    { key: STORES },
    { $set: { enabled: enabled === true, updatedAt: new Date() } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean();
  return feature.enabled === true;
}

module.exports = { storesEnabled, setStoresEnabled };
