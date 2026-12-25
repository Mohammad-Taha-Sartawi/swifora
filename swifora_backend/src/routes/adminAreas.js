const { sendInternalServerError } = require('../security/errorResponse');
const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { findAccounts } = require('../services/accountSearch');
const { placesHere } = require('../services/placeScope');
const {
  accountEntry,
  buildGovernorateStats,
  resolveRegistrationLocation,
} = require('../services/registrationLocation');

// Everyone registered; the «حساب عرض» accounts are not people.
const REGISTERED = Object.freeze({
  role: { $in: ['provider', 'customer'] },
  deleted: { $ne: true },
  demoKitId: null,
});
const SEARCH_LIMIT = 50;

/** How many accounts of each role hold each (governorate, area) as stored. */
function countPlaces() {
  return User.aggregate([
    { $match: REGISTERED },
    { $group: { _id: { role: '$role', governorate: '$governorate', area: '$area' }, count: { $sum: 1 } } },
    { $project: { _id: 0, role: '$_id.role', governorate: '$_id.governorate', area: '$_id.area', count: 1 } },
  ]);
}

const ofRole = (rows, role) => rows.filter((row) => row.role === role);

// The numbers of every governorate and its villages; the names come when a
// governorate is opened (below).
router.get('/', async (req, res) => {
  try {
    const places = await countPlaces();
    const { stats, governorateOrder } = buildGovernorateStats(
      ofRole(places, 'provider'), ofRole(places, 'customer'), { accounts: false },
    );
    const total = (role) => ofRole(places, role).reduce((sum, row) => sum + row.count, 0);
    // The empty lines of the other governorates say nothing to a staff
    // member of some of them.
    const limit = placesHere();
    const his = (name) => !limit || limit.includes(name);
    res.json({
      stats: Object.fromEntries(Object.entries(stats).filter(([name]) => his(name))),
      governorateOrder: governorateOrder.filter(his),
      totalDrivers: total('provider'),
      totalUsers: total('customer'),
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// Who is registered in one governorate, under each of its villages.
router.get('/accounts', async (req, res) => {
  try {
    const governorate = String(req.query.governorate || '').slice(0, 100);
    // An account may hold it written another way (an old one only has the
    // area): the pairs as stored that mean this governorate.
    const pairs = (await countPlaces())
      .filter((place) => resolveRegistrationLocation(place).governorate === governorate)
      .map((place) => ({ role: place.role, governorate: place.governorate ?? null, area: place.area ?? null }));
    const accounts = pairs.length
      ? await User.find({ ...REGISTERED, $or: pairs })
        .select('role fullName name publicId email phone phoneNumbers.number governorate area').lean()
      : [];
    const { stats } = buildGovernorateStats(ofRole(accounts, 'provider'), ofRole(accounts, 'customer'));
    res.json({
      governorate,
      stats: stats[governorate] || { totalDrivers: 0, totalUsers: 0, total: 0, cities: [] },
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// The page's search box: where a driver or customer is registered.
router.get('/search', async (req, res) => {
  try {
    const { accounts, more } = await findAccounts(User, REGISTERED, req.query.q, { limit: SEARCH_LIMIT });
    res.json({
      hits: accounts.map((account) => {
        const { governorate, city } = resolveRegistrationLocation(account);
        return { gov: governorate, city, role: account.role, account: accountEntry(account) };
      }),
      more,
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

module.exports = router;
