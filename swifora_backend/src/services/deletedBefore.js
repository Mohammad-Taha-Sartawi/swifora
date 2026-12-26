// A join request of someone whose driver or store account was deleted a short
// while ago (models/DeletedAccount.js): signing up again is a way around the
// governorate only the team changes (services/governorateChanges.js), so
// whoever reads the request is told where he was and when it was deleted.
const DeletedAccount = require('../models/DeletedAccount');
const { phoneForms, phoneKey } = require('./accountIdentity');
const { isoDay } = require('./displayTime');
const { placesHere, wholePlatform } = require('./placeScope');
const { governorateOf } = require('./staffPlaces');

const FIELDS = 'role email phones deletedAt account.governorate account.area store.governorate store.area';

/** By the id of each of [requests] ({ _id, email, phone }): { role, governorate, day } of its last deleted account, when it had one. */
async function deletedBefore(requests) {
  if (requests.length === 0) return new Map();
  const phonesOf = (request) => phoneForms(phoneKey(request.phone));
  const archives = await wholePlatform(() => DeletedAccount.find({
    role: { $in: ['provider', 'store'] },
    $or: [
      { email: { $in: requests.map((request) => request.email).filter(Boolean) } },
      { phones: { $in: requests.flatMap(phonesOf) } },
    ],
  }).select(FIELDS).sort({ deletedAt: -1 }).lean());
  const his = placesHere();
  return new Map(requests.flatMap((request) => {
    const phones = new Set(phonesOf(request));
    const last = archives.find((archive) => (request.email && archive.email === request.email) || (archive.phones || []).some((phone) => phones.has(phone)));
    if (!last) return [];
    const governorate = governorateOf(last.role === 'store' ? last.store : last.account);
    // Another governorate is not named to who works on some only.
    const told = !his || his.includes(governorate) ? governorate : 'ثانية';
    return [[String(request._id), { role: last.role, governorate: told, day: isoDay(last.deletedAt) }]];
  }));
}

module.exports = { deletedBefore };
