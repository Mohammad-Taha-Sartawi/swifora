const { CITIES_BY_GOVERNORATE } = require('./palestineCities');
const placeRegistry = require('./placeRegistry');

const PRIMARY_GOVERNORATES = [
  'القدس',
  'رام الله والبيرة',
  'الخليل',
  'نابلس',
  'بيت لحم',
  'أريحا',
  'سلفيت',
  'جنين',
  'طولكرم',
  'قلقيلية',
  'طوباس',
  'غزة',
  'خان يونس',
  'رفح',
  'دير البلح',
  'شمال غزة',
];

// Canonical governorates plus aliases used by older accounts. The four
// interior governorates are only shown in the areas report when data exists.
const GOVERNORATE_DEFINITIONS = [
  {
    name: 'القدس',
    aliases: ['Jerusalem (Quds)', 'Jerusalem'],
  },
  {
    name: 'رام الله والبيرة',
    aliases: ['رام الله', 'Ramallah'],
  },
  { name: 'الخليل', aliases: ['Hebron'] },
  { name: 'نابلس', aliases: ['Nablus'] },
  { name: 'بيت لحم', aliases: ['Bethlehem'] },
  { name: 'أريحا', aliases: ['Jericho'] },
  { name: 'سلفيت', aliases: ['Salfit'] },
  { name: 'جنين', aliases: ['Jenin'] },
  { name: 'طولكرم', aliases: ['Tulkarm'] },
  { name: 'قلقيلية', aliases: ['Qalqilya'] },
  { name: 'طوباس', aliases: ['Tubas'] },
  { name: 'غزة', aliases: ['Gaza'] },
  { name: 'خان يونس', aliases: ['Khan Yunis'] },
  { name: 'رفح', aliases: ['Rafah'] },
  { name: 'دير البلح', aliases: ['Deir El Balah', 'Deir al-Balah'] },
  { name: 'شمال غزة', aliases: ['North Gaza'] },
  { name: 'حيفا', aliases: ['Haifa'] },
  { name: 'عكا', aliases: ['Acre'] },
  { name: 'الناصرة', aliases: ['Nazareth'] },
  { name: 'يافا', aliases: ['Jaffa'] },
];

// The main cities whose name in the list is not a spelling of their
// governorate («غزة» and «Gaza City»). شمال غزة has no city of its name.
const MAIN_CITY = Object.freeze({
  القدس: 'East Jerusalem',
  غزة: 'Gaza City',
});

const aliasToGovernorate = new Map();

for (const definition of GOVERNORATE_DEFINITIONS) {
  aliasToGovernorate.set(
    definition.name.toLowerCase(),
    definition.name,
  );
  for (const alias of definition.aliases) {
    aliasToGovernorate.set(
      alias.trim().toLowerCase(),
      definition.name,
    );
  }
}

function normalizeValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function canonicalGovernorate(value) {
  const normalized = normalizeValue(value);
  if (!normalized) return '';
  return aliasToGovernorate.get(normalized.toLowerCase()) || '';
}

/** Every stored spelling of a canonical governorate (the key first). */
function governorateAliases(key) {
  const definition = GOVERNORATE_DEFINITIONS.find((d) => d.name === key);
  return definition ? [definition.name, ...definition.aliases] : (key ? [key] : []);
}

function governorateKey(record = {}) {
  return (
    canonicalGovernorate(record.governorate)
    || canonicalGovernorate(record.area)
    || placeRegistry.governorateOfArea(normalizeValue(record.area))
    || normalizeValue(record.governorate)
    || ''
  );
}

function legacyAreasForGovernorate(governorate) {
  const canonical =
    canonicalGovernorate(governorate) || normalizeValue(governorate);
  if (!canonical) return [];

  return [
    canonical,
    ...(CITIES_BY_GOVERNORATE[canonical] || []),
    ...placeRegistry.changedAreas(canonical),
  ];
}

/**
 * The value to store for a chosen place: an old name of a place the owner
 * renamed (an app that still has the old list) becomes its name today;
 * anything else stays as it was sent. The governorate's own name («من نابلس
 * نفسها») is never an old name of its city: accounts and orders stand on it.
 */
function canonicalArea(governorate, area) {
  const canonical = canonicalGovernorate(governorate) || normalizeValue(governorate);
  const place = normalizeValue(area);
  const own = canonicalGovernorate(place);
  if (own && (!canonical || own === canonical)) return place;
  return placeRegistry.currentArea(canonical, place);
}

/**
 * The one name of a town wherever two places are compared: its value today,
 * and for a governorate's main city the governorate's own name, whether it
 * was stored as «من نابلس نفسها» («نابلس») or from the list («Nablus»).
 * '' without a place. What builds on it is in services/samePlace.js.
 */
function townKey(governorate, area) {
  const place = canonicalArea(governorate, area);
  const main = canonicalGovernorate(place);
  if (main) return main;
  return Object.keys(MAIN_CITY).find((name) => canonicalArea(name, MAIN_CITY[name]) === place) || place;
}

/** Every value the main city of [governorate] may be stored by. */
function mainCityNames(governorate) {
  const listed = MAIN_CITY[governorate];
  if (!listed) return governorateAliases(governorate);
  const today = canonicalArea(governorate, listed);
  return [...new Set([
    ...governorateAliases(governorate), listed, today, ...placeRegistry.oldNames(governorate, today),
  ])];
}

function isValidAreaForGovernorate(governorate, area) {
  const canonical =
    canonicalGovernorate(governorate) || normalizeValue(governorate);
  const normalizedArea = normalizeValue(area);

  if (!canonical || !normalizedArea) return false;

  // The "governorate itself" option stores the canonical governorate name.
  if (
    normalizedArea === canonical
    || canonicalGovernorate(normalizedArea) === canonical
  ) {
    return true;
  }

  const cities = CITIES_BY_GOVERNORATE[canonical] || [];
  return cities.includes(normalizedArea) || placeRegistry.isChangedPlace(canonical, normalizedArea);
}

/**
 * Resolves the governorate and the village/city for a registered account.
 * New accounts store both; legacy accounts stored only one `area` value, so
 * a governorate-looking area is treated as the governorate itself.
 */
function resolveRegistrationLocation(record = {}) {
  const rawGovernorate = normalizeValue(record.governorate);
  const rawArea = normalizeValue(record.area);
  const governorateFromField = canonicalGovernorate(rawGovernorate);
  const governorateFromArea = canonicalGovernorate(rawArea);
  const governorate =
    governorateFromField
    || governorateFromArea
    || rawGovernorate
    || 'غير محدد';

  const town = canonicalGovernorate(townKey(governorate, rawArea));
  const areaIsGovernorate = Boolean(rawArea)
    && (
      town
        ? town === (governorateFromField || governorate)
        : rawArea === governorate || rawArea === rawGovernorate
    );

  return {
    governorate,
    city: areaIsGovernorate ? 'من المحافظة نفسها' : (rawArea || 'غير محدد'),
    area: rawArea,
  };
}

function accountEntry(record) {
  return {
    id:
      record?._id?.toString?.()
      || record?.id?.toString?.()
      || '',
    fullName: record?.fullName || record?.name || 'غير محدد',
    publicId: record?.publicId || '',
    // For the search box on the areas page.
    email: record?.email || '',
    phones: [
      ...(record?.phoneNumbers || []).map((entry) => entry && entry.number),
      record?.phone,
    ].filter(Boolean),
  };
}

function emptyGroup() {
  return {
    totalDrivers: 0,
    totalUsers: 0,
    cities: new Map(),
  };
}

/**
 * The drivers and customers of each governorate and its villages. [drivers]
 * and [users] are accounts, or with { accounts: false } places with how many
 * are registered in each ({ governorate, area, count }), without the names.
 */
function buildGovernorateStats(drivers = [], users = [], { accounts = true } = {}) {
  const groups = new Map();

  for (const name of PRIMARY_GOVERNORATES) {
    groups.set(name, emptyGroup());
  }

  const ensureGroup = (name) => {
    if (!groups.has(name)) {
      groups.set(name, emptyGroup());
    }
    return groups.get(name);
  };

  const addRecord = (record, countKey, cityKey, accountsKey) => {
    const location = resolveRegistrationLocation(record);
    const group = ensureGroup(location.governorate);
    const count = accounts ? 1 : record.count;
    group[countKey] += count;

    const cityName = location.city || 'غير محدد';
    if (!group.cities.has(cityName)) {
      group.cities.set(cityName, {
        drivers: 0,
        users: 0,
        driverAccounts: [],
        userAccounts: [],
      });
    }
    const city = group.cities.get(cityName);
    city[cityKey] += count;
    if (accounts) city[accountsKey].push(accountEntry(record));
  };

  for (const driver of drivers) {
    addRecord(driver, 'totalDrivers', 'drivers', 'driverAccounts');
  }
  for (const user of users) {
    addRecord(user, 'totalUsers', 'users', 'userAccounts');
  }

  const stats = {};
  for (const [name, group] of groups.entries()) {
    const cities = [...group.cities.entries()]
      .map(([cityName, counts]) => ({
        name: cityName,
        drivers: counts.drivers,
        users: counts.users,
        total: counts.drivers + counts.users,
        ...(accounts ? { driverAccounts: counts.driverAccounts, userAccounts: counts.userAccounts } : {}),
      }))
      .sort(
        (a, b) =>
          b.total - a.total
          || a.name.localeCompare(b.name, 'ar'),
      );

    stats[name] = {
      totalDrivers: group.totalDrivers,
      totalUsers: group.totalUsers,
      total: group.totalDrivers + group.totalUsers,
      cities,
    };
  }

  const primaryIndex = new Map(
    PRIMARY_GOVERNORATES.map((name, index) => [name, index]),
  );
  const governorateOrder = Object.keys(stats).sort((a, b) => {
    const byTotal = stats[b].total - stats[a].total;
    if (byTotal !== 0) return byTotal;

    const aIndex = primaryIndex.has(a) ? primaryIndex.get(a) : 999;
    const bIndex = primaryIndex.has(b) ? primaryIndex.get(b) : 999;
    if (aIndex !== bIndex) return aIndex - bIndex;

    return a.localeCompare(b, 'ar');
  });

  return { stats, governorateOrder };
}

module.exports = {
  accountEntry,
  PRIMARY_GOVERNORATES,
  canonicalArea,
  canonicalGovernorate,
  governorateAliases,
  governorateKey,
  legacyAreasForGovernorate,
  mainCityNames,
  townKey,
  isValidAreaForGovernorate,
  resolveRegistrationLocation,
  buildGovernorateStats,
};
