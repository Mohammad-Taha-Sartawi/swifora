// Whether two places are one town, everywhere the server asks it: which
// drivers get an order, the live rooms, the counts, the group messages, the
// stops and the dashboard's filters. All of it stands on townKey
// (services/registrationLocation.js).
//
// A governorate's main city is stored by two values: «نابلس» for who chose
// «من نابلس نفسها» and «Nablus» for who chose the city in the list. Installed
// apps go on sending and showing both, so what is stored stays as it is and
// both are read as one here (the owner, 2026-12-24). Two villages of the same
// name in two governorates («Burqa») are never one.
const { CITIES_BY_GOVERNORATE } = require('./palestineCities');
const placeRegistry = require('./placeRegistry');
const {
  PRIMARY_GOVERNORATES, canonicalGovernorate, governorateAliases, legacyAreasForGovernorate, mainCityNames, townKey,
} = require('./registrationLocation');

const shippedTwice = new Map();
for (const [governorate, places] of Object.entries(CITIES_BY_GOVERNORATE)) {
  for (const place of places) shippedTwice.set(place, [...(shippedTwice.get(place) || []), governorate]);
}

/** The governorates that share the name [key], or [] when it is one town only. */
function governoratesSharing(key) {
  const governorates = shippedTwice.get(key) || [];
  return governorates.length > 1 ? governorates : [];
}

/** Every value a town may be stored by, its key first. */
function townNames(governorate, area) {
  const key = townKey(governorate, area);
  if (!key) return [];
  if (canonicalGovernorate(key)) return [...new Set([key, ...mainCityNames(canonicalGovernorate(key))])];
  return [key, ...placeRegistry.oldNames(canonicalGovernorate(governorate), key)];
}

/** The stated governorate of a record; '' when it carries none we know. */
const stated = (record) => canonicalGovernorate(record?.governorate);

/** The records ({ governorate, area }) in the same town as [record], or null when it has none. */
function townFilter(record = {}) {
  const names = townNames(record.governorate, record.area);
  if (names.length === 0) return null;
  const filter = { area: names.length === 1 ? names[0] : { $in: names } };
  if (stated(record) && governoratesSharing(names[0]).length > 0) {
    filter.governorate = { $in: [...governorateAliases(stated(record)), '', null] };
  }
  return filter;
}

/** Whether two records ({ governorate, area }) are in the same town. */
function sameTown(a = {}, b = {}) {
  const key = townKey(a.governorate, a.area);
  if (!key || key !== townKey(b.governorate, b.area)) return false;
  return governoratesSharing(key).length === 0 || !stated(a) || !stated(b) || stated(a) === stated(b);
}

/** The live rooms of a town, for the drivers who hear of it and for what is sent to it. */
function townRooms(record = {}) {
  const key = townKey(record.governorate, record.area);
  if (!key) return [];
  const sharing = governoratesSharing(key);
  if (sharing.length === 0) return [`area:${key}`];
  return (stated(record) ? [stated(record)] : sharing).map((governorate) => `area:${governorate}/${key}`);
}

/**
 * Records from before the governorate was kept beside the place, by the
 * place alone: the conditions for all of [governorate]. A name another
 * governorate has too counts only when the record says no other governorate.
 */
function placesOfGovernorate(governorate) {
  const names = [...new Set([...legacyAreasForGovernorate(governorate), ...governorateAliases(governorate)])];
  const shared = names.filter((name) => governoratesSharing(name).length > 0);
  return [
    { area: { $in: names.filter((name) => !shared.includes(name)) } },
    ...(shared.length > 0 ? [{ area: { $in: shared }, governorate: { $in: ['', null] } }] : []),
  ];
}

/**
 * Every place name that can only mean [governorate]: a village name that
 * another governorate has too («Burqa»), or that the owner added in two, says
 * nothing alone.
 */
function namesOnlyIn(governorate) {
  const namesOf = (one) => [...legacyAreasForGovernorate(one), ...governorateAliases(one), ...mainCityNames(one)];
  const elsewhere = new Set(PRIMARY_GOVERNORATES.filter((other) => other !== governorate).flatMap(namesOf));
  return [...new Set(namesOf(governorate))].filter((name) => name && !elsewhere.has(name));
}

/**
 * [order] for [driver]'s app: a town he is in too is named as his account
 * names it. Installed apps compare the two words, and would warn him that
 * an order of his own city is outside it.
 */
function inDriversWords(driver, order) {
  return driver?.area && driver.area !== order?.area && sameTown(driver, order) ? { ...order, area: driver.area } : order;
}

module.exports = {
  inDriversWords, namesOnlyIn, placesOfGovernorate, sameTown, townFilter, townNames, townRooms,
};
