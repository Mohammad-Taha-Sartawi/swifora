// «وثائق السائقين» in the dashboard: who misses a required paper, who sent
// one nobody looked at, and who has the owner's day or is stopped by it. Only
// states: no picture is opened from here, and a file is seen in the documents
// window by who may (drivers.documents).
const User = require('../models/User');
const { searchConditions } = require('./accountSearch');
const { daysLeft } = require('./driverLicence');
const { PAPER_FIELDS, REQUIRABLE, labelsOf, missingPapers, ownPapers, paperState, requiredKinds, requiredOf } = require('./driverPapers');
const { pageInfo } = require('./listPage');
const { primaryPhoneOf } = require('./phoneNumbers');

const LISTS = Object.freeze(['missing', 'new', 'due', 'frozen']);

/** For the file and the lists: the owner's day of one driver, or null. */
function dueView(driver, now) {
  const due = driver.papersDue;
  if (!due?.day) return null;
  return { day: due.day, daysLeft: daysLeft(due.day, now), by: due.byName || '', told: Boolean(due.toldAt), frozenAt: due.frozenAt || null, asked: labelsOf(due.kinds) };
}

/** For his file: each kind's state, what he sent himself, and his day. */
async function papersView(driver, now = new Date()) {
  const required = requiredOf(driver, await requiredKinds());
  return {
    kinds: REQUIRABLE.map((kind) => ({ kind, label: labelsOf([kind])[0], required: required.includes(kind), state: paperState(driver, kind, now) })),
    missing: missingPapers(driver, required, now).length,
    sentByHim: ownPapers(driver).length,
    isNew: Boolean(driver.papersNewAt),
    hasPage: Boolean(driver.papersAppAt),
    due: dueView(driver, now),
  };
}

/** The real drivers the lists are about. */
async function papersQuery(search) {
  const query = { role: 'provider', status: 'active', deleted: { $ne: true }, demoKitId: null };
  const conditions = search ? await searchConditions(search) : null;
  if (conditions) query.$and = [conditions.any];
  return query;
}

const IN_LIST = Object.freeze({
  missing: (row) => row.missing.length > 0,
  new: (row) => Boolean(row.newAt),
  due: (row) => Boolean(row.due),
  frozen: (row) => Boolean(row.due?.frozenAt),
});
const ORDER = Object.freeze({
  missing: (a, b) => a.name.localeCompare(b.name, 'ar'),
  new: (a, b) => new Date(b.newAt) - new Date(a.newAt),
  due: (a, b) => a.due.day.localeCompare(b.due.day),
  frozen: (a, b) => new Date(b.due.frozenAt) - new Date(a.due.frozenAt),
});

/** One page of the list [list]: { rows, counts, anyRequired, ...paging }. */
async function driverPapersPage({ list = 'missing', search = '', paging, now = new Date() }) {
  const required = await requiredKinds();
  const drivers = await User.find(await papersQuery(search))
    .select(`fullName name publicId phoneNumbers phone papersNewAt papersAppAt ${PAPER_FIELDS}`).lean();
  const all = drivers.map((driver) => ({
    id: String(driver._id),
    name: driver.fullName || driver.name || '',
    publicId: driver.publicId || '',
    phone: primaryPhoneOf(driver),
    missing: labelsOf(missingPapers(driver, required, now)),
    newAt: driver.papersNewAt || null,
    hasPage: Boolean(driver.papersAppAt),
    due: dueView(driver, now),
  }));
  const chosen = all.filter(IN_LIST[list]).sort((a, b) => ORDER[list](a, b) || a.id.localeCompare(b.id));
  return {
    rows: chosen.slice(paging.skip, paging.skip + paging.pageSize),
    counts: Object.fromEntries(LISTS.map((key) => [key, all.filter(IN_LIST[key]).length])),
    anyRequired: required.length > 0,
    ...pageInfo(chosen.length, paging),
  };
}

module.exports = { LISTS, driverPapersPage, papersView };
