// Who a group message from the dashboard reaches: the role, «موثّق» or not
// (the owner, 2026-12-22), and since 2026-12-24 where: everyone, one
// governorate, or chosen villages and cities of it.
//
// Each one's place is what matching goes by already: a customer's saved
// place, a store's own place, a driver's work area. A driver who takes the
// orders of the whole governorate works in each of its places too
// (services/driverRooms.js), so a message to one of them reaches him.
const Store = require('../models/Store');
const User = require('../models/User');
const { PlaceError, wantedGovernorate } = require('./placeChanges');
const { placesHere } = require('./placeScope');
const { stoppablePlaces } = require('./placeStops');
const { PRIMARY_GOVERNORATES, governorateKey, townKey } = require('./registrationLocation');

// By the dashboard's target (stores: audit 2026-12-10).
const BROADCAST_AUDIENCES = Object.freeze({
  drivers: { role: 'provider', label: 'سائق', to: 'للسائقين' },
  users: { role: 'customer', label: 'مستخدم', to: 'للزبائن' },
  stores: { role: 'store', label: 'متجر', to: 'للمتاجر' },
});

// Who among them: «موثّق» is the blue badge an admin gives an account
// (User.accountVerified).
const BROADCAST_GROUPS = Object.freeze({
  all: { filter: {}, label: '' },
  verified: { filter: { accountVerified: true }, label: 'موثّق' },
  unverified: { filter: { accountVerified: { $ne: true } }, label: 'غير موثّق' },
});

const EVERYWHERE = Object.freeze({ governorate: '', areas: [] });

/** The accounts a group message reaches: active, not deleted, of [role]. */
function recipientsFilter(role, audience = 'all') {
  // Active accounts only: not deleted, and not frozen from the dashboard
  // (they cannot open the app). A driver frozen for unpaid commission
  // keeps an active account and is included.
  return { role, deleted: { $ne: true }, status: 'active', ...BROADCAST_GROUPS[audience].filter };
}

/**
 * The place the dashboard chose, checked: { governorate, areas }. Nothing
 * chosen is everywhere; a governorate without places is all of it. Throws
 * PlaceError with the words for the person.
 */
async function wantedPlaces({ governorate: chosen, areas } = {}) {
  const nothing = (value) => value === undefined || value === null || value === '';
  const list = nothing(areas) ? [] : areas;
  if (!Array.isArray(list)) throw new PlaceError('اختر القرى والمدن من القائمة.');
  if (nothing(chosen)) {
    // Places without their governorate: never sent to everyone instead.
    if (list.length > 0) throw new PlaceError('اختر المحافظة أول، بعدين القرى والمدن.');
    return { ...EVERYWHERE };
  }
  const governorate = wantedGovernorate(chosen);
  if (list.length === 0) return { governorate, areas: [] };
  const known = new Set((await stoppablePlaces(governorate)).map((place) => townKey(governorate, place.name)));
  const wanted = [];
  for (const area of list) {
    const key = typeof area === 'string' ? townKey(governorate, area) : '';
    if (!known.has(key)) throw new PlaceError('في قرية أو مدينة مش موجودة بهالمحافظة. حدّث الصفحة واختر من جديد.');
    if (!wanted.includes(key)) wanted.push(key);
  }
  return { governorate, areas: wanted };
}

/** Whether [record] ({ governorate, area }) is in the chosen place. */
function isInPlaces(record, { governorate, areas }) {
  if (!governorate) return true;
  if (governorateKey(record) !== governorate) return false;
  return areas.length === 0
    || record.governorateLevel === true
    || areas.includes(townKey(governorate, record.area || ''));
}

/** The accounts of [target] in the chosen place, verified or not. */
async function accountsIn(target, audience, place) {
  const { role } = BROADCAST_AUDIENCES[target];
  const users = await User.find(recipientsFilter(role, audience))
    .select('_id accountVerified governorate area governorateLevel')
    .lean();
  if (!place.governorate) return users;
  if (role !== 'store') return users.filter((user) => isInPlaces(user, place));
  // A store is where its page says it is, not where its owner signed up.
  const stores = new Map((await Store.find({}).select('userId governorate area').lean())
    .map((store) => [String(store.userId), store]));
  return users.filter((user) => isInPlaces(stores.get(String(user._id)) || user, place));
}

/** How many each choice reaches: { all, verified, unverified }. */
async function broadcastCounts(target, place) {
  const accounts = await accountsIn(target, 'all', place);
  const verified = accounts.filter((account) => account.accountVerified === true).length;
  return { all: accounts.length, verified, unverified: accounts.length - verified };
}

/** Every governorate with its places, by the names of today: [{ name, places: [{ key, name }] }]. */
async function placesToChoose() {
  // A staff member of some governorates writes to those only.
  return Promise.all((placesHere() || PRIMARY_GOVERNORATES).map(async (governorate) => ({
    name: governorate,
    places: (await stoppablePlaces(governorate))
      .map((place) => ({ key: townKey(governorate, place.name), name: place.native || place.name }))
      .sort((a, b) => Number(b.key === governorate) - Number(a.key === governorate) || a.name.localeCompare(b.name, 'ar')),
  })));
}

/** «نابلس: بيتا، حوارة», «محافظة نابلس», or '' for everywhere, by the names of today. */
async function placesText({ governorate = '', areas = [] } = {}) {
  if (!governorate) return '';
  if (!areas?.length) return `محافظة ${governorate}`;
  const names = new Map((await stoppablePlaces(governorate))
    .map((place) => [townKey(governorate, place.name), place.native || place.name]));
  return `${governorate}: ${areas.map((area) => names.get(townKey(governorate, area)) || area).join('، ')}`;
}

module.exports = {
  BROADCAST_AUDIENCES,
  BROADCAST_GROUPS,
  accountsIn,
  broadcastCounts,
  isInPlaces,
  placesText,
  placesToChoose,
  wantedPlaces,
};
