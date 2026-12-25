// «كل المحافظات» or only some of them, for a staff member (the owner,
// 2026-12-25, item 111): Admin.governorates, empty = all of them, as before.
// Here: what the list means and which record is in it. What each request
// does with it is in services/placeScope.js and services/routePlaces.js.
//
// A record's place is its governorate; one from before the governorate was
// kept has the place alone, and counts only when that name is of one
// governorate. Anything else is known to nobody but the owner and who has
// all the governorates.
const { PRIMARY_GOVERNORATES, canonicalGovernorate, governorateAliases } = require('./registrationLocation');
const { registryVersion } = require('./placeRegistry');
const { namesOnlyIn } = require('./samePlace');

const ALL_PLACES = 'كل المحافظات';

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * The governorates [admin] works on, or null for all of them (the owner, and
 * who was never limited). A name we do not know still limits: to nothing.
 */
function limitOf(admin) {
  if (!admin || admin.isOwner === true) return null;
  const kept = Array.isArray(admin.governorates) ? admin.governorates.filter(Boolean) : [];
  if (kept.length === 0) return null;
  const known = new Set(kept.map(canonicalGovernorate));
  return PRIMARY_GOVERNORATES.filter((name) => known.has(name));
}

/**
 * What the form sends → { governorates } or { error }. All of them picked one
 * by one is «كل المحافظات».
 */
function cleanGovernorates(list) {
  if (list === undefined || list === null) return { governorates: [] };
  if (!Array.isArray(list)) return { error: 'المحافظات مش صحيحة.' };
  const names = list.map(canonicalGovernorate);
  if (names.some((name) => !PRIMARY_GOVERNORATES.includes(name))) return { error: 'في محافظة مش معروفة. اختار من القائمة.' };
  const picked = PRIMARY_GOVERNORATES.filter((name) => names.includes(name));
  return { governorates: picked.length === PRIMARY_GOVERNORATES.length ? [] : picked };
}

/** The same governorates, whatever their order. */
const sameGovernorates = (a, b) => [...(a || [])].sort().join('|') === [...(b || [])].sort().join('|');

/** «نابلس، جنين», or «كل المحافظات». */
const placesText = (limit) => (limit && limit.length > 0 ? limit.join('، ') : ALL_PLACES);

let names = { version: -1, of: new Map() };
/** namesOnlyIn, worked out once until the owner changes the places. */
function ownNames(governorate) {
  if (names.version !== registryVersion()) names = { version: registryVersion(), of: new Map() };
  if (!names.of.has(governorate)) names.of.set(governorate, namesOnlyIn(governorate));
  return names.of.get(governorate);
}

/** The records of [limit]'s governorates. [prefix]: where they keep the place ('account.'). */
function placeCondition(limit, prefix = '') {
  return {
    $or: [
      { [`${prefix}governorate`]: { $in: limit.flatMap(governorateAliases) } },
      { [`${prefix}governorate`]: { $in: ['', null] }, [`${prefix}area`]: { $in: limit.flatMap(ownNames) } },
    ],
  };
}

/** The one governorate of a record, by the same rule as placeCondition; '' when nobody knows. */
function governorateOf(record) {
  const written = record?.governorate;
  if (written) return PRIMARY_GOVERNORATES.find((name) => governorateAliases(name).includes(written)) || '';
  const area = record?.area;
  return (area && PRIMARY_GOVERNORATES.find((name) => ownNames(name).includes(area))) || '';
}

/** Whether [record] is in [limit] (null: everywhere). */
const inPlaces = (limit, record) => limit === null || limit.includes(governorateOf(record));

/** The governorate of a form's place: written as people write it, not yet as it is stored. */
const governorateOfForm = (form) => governorateOf({
  governorate: canonicalGovernorate(form?.governorate) || text(form?.governorate), area: text(form?.area),
});

/** Whether a form's place is one of [limit]'s. */
const choosesPlaceIn = (limit, form) => limit === null || limit.includes(governorateOfForm(form));

module.exports = {
  ALL_PLACES, choosesPlaceIn, cleanGovernorates, governorateOf, governorateOfForm, inPlaces, limitOf, placeCondition, placesText, sameGovernorates,
};
