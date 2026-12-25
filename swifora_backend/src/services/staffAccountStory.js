// What the owner changed on a staff account, for the staff log
// (services/staffActivity.js reads req.activityStory): the permissions that
// were added and the ones taken away by name, where the whole list before
// and after would be cut before anybody could see the difference.
const { permissionLabel, permissionsOf } = require('./permissionVersions');

const { limitOf, placesText, sameGovernorates } = require('./staffPlaces');

const named = (keys) => keys.map(permissionLabel).join('، ');

/** [before] and [after]: the account's record; [more]: changes told by their own parts. */
function staffAccountStory(before, after, more = []) {
  const changes = [];
  if (before.fullName !== after.fullName) {
    changes.push({ field: 'fullName', label: 'الاسم', from: before.fullName, to: after.fullName });
  }
  const [had, has] = [permissionsOf(before), permissionsOf(after)];
  const added = has.filter((key) => !had.includes(key));
  const taken = had.filter((key) => !has.includes(key));
  if (added.length) changes.push({ field: 'permissions.added', label: 'صلاحيات انضافت', from: '—', to: named(added) });
  if (taken.length) changes.push({ field: 'permissions.taken', label: 'صلاحيات انشالت', from: named(taken), to: '—' });
  if (!sameGovernorates(before.governorates, after.governorates)) {
    changes.push({ field: 'governorates', label: 'محافظات شغله', from: placesText(limitOf(before)), to: placesText(limitOf(after)) });
  }
  return { changes: [...changes, ...more], details: [] };
}

module.exports = { staffAccountStory };
