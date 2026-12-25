// «وثائق السائقين» in the dashboard: whose file misses his vehicle or its
// papers (services/vehiclePapers.js), who sent a paper nobody looked at, and
// who has the owner's day or is stopped by it. Only states: no picture is
// opened from here, and a file is seen in the documents window by who may
// (drivers.documents). What waits to be accepted is services/paperReviews.js.
const User = require('../models/User');
const { searchConditions } = require('./accountSearch');
const { daysLeft } = require('./driverLicence');
const { ownPapers } = require('./driverPapers');
const { pageInfo } = require('./listPage');
const { askedView } = require('./paperReviews');
const { primaryPhoneOf } = require('./phoneNumbers');
const { PROVIDER_DOCUMENT_KINDS, PROVIDER_DOCUMENT_LABELS } = require('./providerDocumentStorage');
const { VEHICLE_TYPE_LABELS } = require('./vehicleMatch');
const { PAPER_FIELDS, canSendIt, isWaiting, missingFromFile, neededKinds, owedBy, owedLabels, paperState, papersState } = require('./vehiclePapers');

// «أخرى» is whatever comes: nobody can miss it.
const SHOWN_KINDS = Object.freeze(PROVIDER_DOCUMENT_KINDS.filter((kind) => kind !== 'other'));
const LISTS = Object.freeze(['missing', 'new', 'due', 'frozen']);

/** For the file and the lists: the owner's day of one driver, or null. */
function dueView(driver, now) {
  const due = driver.papersDue;
  if (!due?.day) return null;
  return { day: due.day, daysLeft: daysLeft(due.day, now), by: due.byName || '', told: Boolean(due.toldAt), frozenAt: due.frozenAt || null, asked: owedLabels(due.kinds) };
}

/** For his file: each kind's state, what he sent himself, what waits for review, and his day. */
function papersView(driver, now = new Date()) {
  const needed = neededKinds(driver, now);
  const missing = missingFromFile(driver, now);
  return {
    state: papersState(driver, now),
    vehicle: { type: driver.vehicleType || '', label: VEHICLE_TYPE_LABELS[driver.vehicleType] || '' },
    kinds: SHOWN_KINDS.map((kind) => ({ kind, label: PROVIDER_DOCUMENT_LABELS[kind], required: needed.includes(kind), state: paperState(driver, kind, now) })),
    missing: owedBy(driver, now).length,
    missingLabels: owedLabels(missing),
    sentByHim: ownPapers(driver).length,
    isNew: Boolean(driver.papersNewAt),
    hasPage: canSendIt(driver, missing),
    // The last he sent with his vehicle: waiting, accepted or refused.
    review: driver.papersSent ? askedView(driver.papersSent) : null,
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

/** One page of the list [list]: { rows, counts, waiting, anyRequired, ...paging }. */
async function driverPapersPage({ list = 'missing', search = '', paging, now = new Date() }) {
  const drivers = await User.find(await papersQuery(search))
    .select(`fullName name publicId phoneNumbers phone papersNewAt papersAppAt papersFormAt ${PAPER_FIELDS}`).lean();
  const all = drivers.map((driver) => ({
    id: String(driver._id),
    name: driver.fullName || driver.name || '',
    publicId: driver.publicId || '',
    phone: primaryPhoneOf(driver),
    missing: owedLabels(owedBy(driver, now)),
    // Refused, and not sent again yet.
    refused: papersState(driver, now) === 'refused',
    newAt: driver.papersNewAt || null,
    hasPage: canSendIt(driver, missingFromFile(driver, now)),
    due: dueView(driver, now),
  }));
  const chosen = all.filter(IN_LIST[list]).sort((a, b) => ORDER[list](a, b) || a.id.localeCompare(b.id));
  return {
    rows: chosen.slice(paging.skip, paging.skip + paging.pageSize),
    counts: Object.fromEntries(LISTS.map((key) => [key, all.filter(IN_LIST[key]).length])),
    // How many of them wait for the team, in the page beside this one.
    waiting: drivers.filter(isWaiting).length,
    // The page from before asks whether the owner chose any: every vehicle takes papers now.
    anyRequired: true,
    ...pageInfo(chosen.length, paging),
  };
}

module.exports = { LISTS, driverPapersPage, papersView };
