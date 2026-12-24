// Asking people again to accept the terms (the owner, 2026-12-24).
//
// The owner asks for a version and for roles. From then on whoever did not
// accept that version, or a later one, may open the app and finish what he
// has, but not make a new order, offer on one, or (a store) receive one.
//
// Never for an app that cannot show the window. Such an app is known by what
// it does not say: a request without LEGAL_HEADER is from one, and passes. A
// store receives orders without a request of its own, so it is judged by the
// phone it used last (as in services/oldApps.js): what that phone's
// notification address says (PushToken.legalWindow), or the last time an app
// with the window asked (LegalAppSeen). One person with two phones is thus
// asked on the new one, and works freely on the old one.
//
// A «حساب عرض» is never asked.
const LegalAcceptance = require('../models/LegalAcceptance');
const LegalAppSeen = require('../models/LegalAppSeen');
const LegalVersion = require('../models/LegalVersion');
const PushToken = require('../models/PushToken');
const Store = require('../models/Store');
const User = require('../models/User');
const { PLATFORMS } = require('./appUpdates');
const { LEGAL_TITLES, currentVersion } = require('./legalVersions');
const { pageInfo } = require('./listPage');
const { createLiveSetting } = require('./liveSetting');

const LEGAL_HEADER = 'x-legal-window';
const LEGAL_KEYS = Object.freeze(['terms', 'privacy']);
const REFUSALS = Object.freeze({
  customer: 'غيّرنا الشروط. اقرأها ووافق عليها، وبعدها اعمل طلب جديد. طلباتك اللي ماشية بتكمل عادي.',
  provider: 'غيّرنا الشروط. اقرأها ووافق عليها، وبعدها قدّم على طلب جديد. طلباتك اللي معك بتكمل عادي.',
  store: 'غيّرنا الشروط. اقرأها ووافق عليها، وبعدها اطلب سائق. الطلبات اللي عندك بتكمل عادي.',
});

// role -> { terms: the number to accept at least, privacy: ... }
const required = createLiveSetting({ read: readRequired, fallback: {} });

async function readRequired() {
  const rows = await LegalVersion.find({ 'asks.0': { $exists: true } }).select('key number asks.role').lean();
  const wanted = {};
  for (const { key, number, asks } of rows) {
    for (const { role } of asks) {
      wanted[role] ??= {};
      wanted[role][key] = Math.max(wanted[role][key] || 0, number);
    }
  }
  return wanted;
}

/** The versions [user] still has to accept: { key: number }, usually {}. */
async function owedBy(user) {
  const wanted = (await required.get())[user.role];
  if (!wanted || user.demoKitId) return {};
  const rows = await LegalAcceptance.find({ userId: user._id }).select('key number').lean();
  return Object.fromEntries(Object.entries(wanted)
    .filter(([key, number]) => !rows.some((row) => row.key === key && row.number >= number)));
}

/** The texts [user] is asked to accept now, as they are now. */
async function pendingTexts(user) {
  const owed = await owedBy(user);
  const versions = await Promise.all(LEGAL_KEYS.filter((key) => owed[key]).map(currentVersion));
  return versions.map(({ key, number, content, savedAt }) => ({
    key, number, content, title: LEGAL_TITLES[key], updatedAt: savedAt,
  }));
}

/** Keeps [accepted] ({ terms: number, privacy: number }) once each. */
async function recordAcceptance(userId, accepted, { via, at = new Date(), session = null }) {
  for (const key of LEGAL_KEYS) {
    if (!Number.isInteger(accepted?.[key])) continue;
    const row = { userId, key, number: accepted[key] };
    await LegalAcceptance.updateOne(row, { $setOnInsert: { ...row, at, via } }, { upsert: true, session });
  }
}

/** What a sign-up of now accepts: { terms, privacy, at }, kept with a request until it is approved. */
async function acceptedAtSignUp() {
  const [terms, privacy] = await Promise.all(LEGAL_KEYS.map(currentVersion));
  return { terms: terms.number, privacy: privacy.number, at: new Date() };
}

/** For an account made at once or approved. A request from before has nothing to keep. */
function recordSignUp(userId, accepted, session = null) {
  return accepted ? recordAcceptance(userId, accepted, { via: 'signup', at: accepted.at, session }) : null;
}

/**
 * The person pressed «موافق» on [list]: [{ key, number }], the texts he had on
 * the screen. False when one is not a version.
 */
async function acceptInApp(user, list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > LEGAL_KEYS.length) return false;
  const accepted = {};
  for (const { key, number } of list.map((item) => item || {})) {
    if (!LEGAL_KEYS.includes(key) || !Number.isInteger(number) || !await LegalVersion.exists({ key, number })) return false;
    accepted[key] = number;
  }
  await recordAcceptance(user._id, accepted, { via: 'app' });
  if (user.role === 'store') waitingStores.reset();
  return true;
}

/** An app that has the window was opened by [user]. */
async function sawLegalApp(user) {
  if (user.demoKitId) return;
  await LegalAppSeen.updateOne({ userId: user._id }, { $set: { seenAt: new Date() } }, { upsert: true });
}

/** Why the person of [req] may not take new work now ({ status, body }), or null. */
async function consentRefusal(req) {
  if (req.get(LEGAL_HEADER) !== '1') return null;
  const owed = await owedBy(req.authUser);
  if (Object.keys(owed).length === 0) return null;
  const message = REFUSALS[req.authUser.role];
  return { status: 409, body: { error: message, message, code: 'LEGAL_CONSENT_NEEDED' } };
}

/** Of [ids], those whose phone used last can show the window (a Set of strings). */
async function canShowWindow(ids) {
  const [phones, seen] = await Promise.all([
    PushToken.aggregate([
      { $match: { platform: { $in: PLATFORMS }, userId: { $in: ids } } },
      { $sort: { updatedAt: -1, _id: -1 } },
      { $group: { _id: '$userId', updatedAt: { $first: '$updatedAt' }, legalWindow: { $first: '$legalWindow' } } },
    ]),
    LegalAppSeen.find({ userId: { $in: ids } }).lean(),
  ]);
  const phoneOf = new Map(phones.map((phone) => [String(phone._id), phone]));
  const can = new Set(phones.filter((phone) => phone.legalWindow === true).map((phone) => String(phone._id)));
  for (const { userId, seenAt } of seen) {
    const phone = phoneOf.get(String(userId));
    if (!phone || seenAt >= phone.updatedAt) can.add(String(userId));
  }
  return can;
}

/** The accounts of [role] that are asked: active, not deleted, not «حساب عرض». */
const askedFilter = (role) => ({ role, status: 'active', deleted: { $ne: true }, demoKitId: null });

/** Of [ids], those who accepted [key] of at least [number], with what they accepted last. */
async function acceptedOf(ids, key, number) {
  const rows = await LegalAcceptance.find({ userId: { $in: ids }, key, number: { $gte: number } }).sort({ number: 1 }).lean();
  return new Map(rows.map((row) => [String(row.userId), row]));
}

// The stores (their accounts' ids) that do not receive orders until they accept.
const waitingStores = createLiveSetting({ read: readWaitingStores, fallback: new Set() });

async function readWaitingStores() {
  const wanted = (await required.get()).store;
  if (!wanted) return new Set();
  const ids = await User.find(askedFilter('store')).distinct('_id');
  const accepted = await Promise.all(Object.entries(wanted).map(([key, number]) => acceptedOf(ids, key, number)));
  const owing = ids.filter((id) => accepted.some((rows) => !rows.has(String(id))));
  return canShowWindow(owing);
}

const storesWaiting = () => waitingStores.get();

/** After the owner asked or took it back. */
function resetLegalConsent() {
  required.reset();
  waitingStores.reset();
}

/**
 * «مين وافق ومين لسا» for [key] and [role]: { number, counts, rows, ...paging }.
 * [state]: accepted, waiting (his app can show it) or old (it cannot, or he
 * did not open the app). Null when that role was not asked.
 */
async function consentPage({ key, role, state, paging }) {
  const number = (await required.get({ fresh: true }))[role]?.[key];
  if (!number) return null;
  const users = await User.find(askedFilter(role)).select('_id').sort({ _id: 1 }).lean();
  const ids = users.map((user) => user._id);
  const accepted = await acceptedOf(ids, key, number);
  const can = await canShowWindow(ids.filter((id) => !accepted.has(String(id))));
  const stateOf = (id) => (accepted.has(String(id)) ? 'accepted' : can.has(String(id)) ? 'waiting' : 'old');
  const counts = { accepted: 0, waiting: 0, old: 0 };
  ids.forEach((id) => { counts[stateOf(id)] += 1; });
  const chosen = ids.filter((id) => stateOf(id) === state);
  const page = chosen.slice(paging.skip, paging.skip + paging.pageSize);
  const [people, stores] = await Promise.all([
    User.find({ _id: { $in: page } }).select('fullName publicId').lean(),
    role === 'store' ? Store.find({ userId: { $in: page } }).select('userId name').lean() : [],
  ]);
  const byId = new Map(people.map((user) => [String(user._id), user]));
  const storeOf = new Map(stores.map((store) => [String(store.userId), store]));
  return {
    number,
    counts,
    rows: page.filter((id) => byId.has(String(id))).map((id) => {
      const store = storeOf.get(String(id));
      const row = accepted.get(String(id));
      return {
        // What its file opens by: a store's file is kept by the store's own id.
        fileId: String(store?._id || id),
        name: store?.name || byId.get(String(id)).fullName || '',
        publicId: byId.get(String(id)).publicId || '',
        accepted: row ? { number: row.number, at: row.at, via: row.via } : null,
      };
    }),
    ...pageInfo(chosen.length, paging),
  };
}

/** For the file of [user] ({ _id, role, demoKitId }): each text with what he accepted last, and what he still owes. */
async function personConsent(user) {
  const [rows, owed] = await Promise.all([
    LegalAcceptance.find({ userId: user._id }).sort({ number: -1 }).lean(),
    owedBy(user),
  ]);
  return LEGAL_KEYS.map((key) => {
    const last = rows.find((row) => row.key === key);
    return {
      title: LEGAL_TITLES[key],
      accepted: last ? { number: last.number, at: last.at, via: last.via } : null,
      owes: owed[key] || null,
    };
  });
}

module.exports = {
  LEGAL_HEADER,
  LEGAL_KEYS,
  acceptInApp,
  acceptedAtSignUp,
  acceptedOf,
  askedFilter,
  consentPage,
  consentRefusal,
  pendingTexts,
  personConsent,
  recordSignUp,
  resetLegalConsent,
  sawLegalApp,
  storesWaiting,
};
