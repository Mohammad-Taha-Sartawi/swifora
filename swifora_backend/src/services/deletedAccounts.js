// Deleted customer, driver and store accounts (owner decision 2026-12-04;
// stores too since 2026-12-12, as the terms of use promise).
//
// Deleting an account (services/accountDeletion.js) moves it here: the
// users document, the driver's document files, the support chat and the
// commission owed at that moment are kept for DELETED_ACCOUNT_RETENTION_MS,
// shown on the dashboard page "حسابات محذوفة". Staff may restore the account
// (when its email, phone and ID are still free) or delete it for good.
//
// The purge (after the three months, or "حذف نهائي") leaves nothing personal
// on the server: the archive, the document files, order chats, ratings and
// reports about the person, suggestions and ad views are deleted; orders,
// commission payments and driver invoices stay with their amounts and dates
// but without name, phone, address or description, so the platform's figures
// and reports stay right.
const User = require('../models/User');
const Order = require('../models/Order');
const ChatMessage = require('../models/ChatMessage');
const PendingProvider = require('../models/PendingProvider');
const DeletedAccount = require('../models/DeletedAccount');
const OrderChatMessage = require('../models/OrderChatMessage');
const OrderChatImage = require('../models/OrderChatImage');
const Rating = require('../models/Rating');
const GovernorateChange = require('../models/GovernorateChange');
const RepInvoice = require('../models/RepInvoice');
const RepLink = require('../models/RepLink');
const CustomerRating = require('../models/CustomerRating');
const Report = require('../models/Report');
const Feedback = require('../models/Feedback');
const InsuranceCase = require('../models/InsuranceCase');
const AdEventUser = require('../models/AdEventUser');
const DriverInvoice = require('../models/DriverInvoice');
const AccountDeletionRequest = require('../models/AccountDeletionRequest');
const StaffActivity = require('../models/StaffActivity');
const StaffRequest = require('../models/StaffRequest');
const AccountChange = require('../models/AccountChange');
const LegalAcceptance = require('../models/LegalAcceptance');
const LegalAppSeen = require('../models/LegalAppSeen');
const DriverNameRequest = require('../models/DriverNameRequest');
const { forgetFailedMails } = require('./failedMails');
const { forgetTeamRecordsOf } = require('./orderTeamPurge');
const { forgetFormLines, forgetStaffRequestsAbout } = require('./staffRequestPurge');
const { removeOrphanReportNotes } = require('./accountNotes');
const { forgetPicturesOf } = require('./supportImages');
const { emailHolder, identityHold, phoneForms, phoneInUse, phoneKey } = require('./accountIdentity');
const { splitCommission } = require('./commissionLedger');
const { MONTH_DAYS, openPeriod } = require('./billingMonth');
const { canonicalArea } = require('./registrationLocation');
const { deleteProviderDocuments } = require('./providerDocumentStorage');
const Store = require('../models/Store');
const PendingStore = require('../models/PendingStore');
const RejectedSignup = require('../models/RejectedSignup');
const StoreOrder = require('../models/StoreOrder');
const StoreRating = require('../models/StoreRating');
const StoreOrderChatMessage = require('../models/StoreOrderChatMessage');
const StoreOrderChatImage = require('../models/StoreOrderChatImage');
const { noteProblem } = require('./serverProblems');

const DELETED_ACCOUNT_RETENTION_DAYS = 90;
const DELETED_ACCOUNT_RETENTION_MS = DELETED_ACCOUNT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const DELETED_LABEL = 'حساب محذوف';
const SOURCES = new Set(['drivers_page', 'users_page', 'stores_page', 'deletion_request']);

class DeletedAccountRestoreConflict extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function phonesOf(account) {
  return (Array.isArray(account?.phoneNumbers) ? account.phoneNumbers : [])
    .map((phone) => String(phone?.number || '').trim())
    .filter(Boolean);
}

function deletedByOf(admin) {
  if (!admin) return { id: null, name: '', isOwner: false };
  return {
    id: admin.id || admin._id || null,
    name: String(admin.fullName || admin.name || '').slice(0, 100),
    isOwner: admin.isOwner === true,
  };
}

/**
 * Builds and stores the archive of [userId] before the account is removed.
 * Returns the archive document. Reads the stored account itself (with the
 * fields the callers never load: password hash, documents...).
 */
async function archiveAccount(userId, { deletedBy = null, source = 'other', reason = null, now = new Date() } = {}) {
  const account = await User.collection.findOne({ _id: userId });
  if (!account) return null;

  const [supportMessages, leftoverSignUps] = await Promise.all([
    // Same-moment messages keep the order they were written in.
    ChatMessage.collection.find({ userId }).sort({ createdAt: 1, _id: 1 }).toArray(),
    account.email
      ? PendingProvider.collection.find({ email: account.email }).toArray()
      : [],
  ]);

  // A store's own document: its name, place, plan and ratings, put back on
  // restore.
  const store = account.role === 'store'
    ? await Store.collection.findOne({ userId })
    : null;

  let commissionDue = null;
  if (account.role === 'provider') {
    const orders = await Order.find({
      providerId: userId,
      status: { $in: ['accepted', 'fulfilling', 'completed'] },
    }).select('platformCommission acceptedAt commissionBookedAt completedAt createdAt').lean();
    commissionDue = splitCommission(orders, account).unpaid;
  }

  return DeletedAccount.create({
    userId,
    role: account.role,
    fullName: account.fullName || '',
    email: account.email || '',
    phones: phonesOf(account),
    publicId: account.publicId || '',
    account,
    store,
    storeId: store?._id || null,
    storeName: store?.name || '',
    documents: [
      ...(account.providerDocuments || []),
      // Sent and not decided yet (services/paperReviews.js).
      ...(account.papersSent?.documents || []),
      ...leftoverSignUps.flatMap((signUp) => signUp.providerDocuments || []),
    ],
    supportMessages,
    commissionDue,
    deletedAt: now,
    purgeAt: new Date(now.getTime() + DELETED_ACCOUNT_RETENTION_MS),
    source: SOURCES.has(source) ? source : 'other',
    deletionReason: { label: String(reason?.label || ''), text: String(reason?.text || '') },
    deletedBy: deletedByOf(deletedBy),
  });
}

/**
 * The log's lines about its application, refused, put back or accepted. The
 * application is gone and had another id: found by the name on the line,
 * up to the moment the account was opened. Returns the ids of what staff
 * asked the owner about by the same name, for those requests.
 */
async function forgetApplicationLines(archive) {
  const kept = await DeletedAccount.findById(archive._id).select('account.createdAt storeName fullName').lean();
  const opened = kept?.account?.createdAt;
  const names = [kept?.fullName, kept?.storeName].filter(Boolean);
  if (!opened || !names.length) return [];
  const { targetLabel } = require('./staffActivity');
  const labels = names.flatMap((name) => [
    targetLabel('refusedSignup', { name }), targetLabel('pendingProvider', { fullName: name }), targetLabel('pendingStore', { storeName: name }),
    ...names.map((ownerName) => targetLabel('pendingStore', { storeName: name, ownerName })),
  ]);
  // (The line of its approval is written a moment after.)
  const until = { $lte: new Date(new Date(opened).getTime() + 60 * 1000) };
  await StaffActivity.updateMany(
    { 'target.label': { $in: labels }, at: until },
    { $set: { 'target.label': DELETED_LABEL, message: '', changes: [], details: [] } },
  );
  const asked = await StaffRequest.distinct('target.id', { 'target.label': { $in: labels }, createdAt: until });
  // An application that is still there is another person's of the same name.
  const others = (await Promise.all([PendingProvider, PendingStore, RejectedSignup].map((Model) => Model.distinct('_id', { _id: { $in: asked } })))).flat().map(String);
  return asked.filter((id) => id && !others.includes(String(id)));
}

/** On the staff log's line of a restore: whose account it was (routes/adminDeletedAccounts.js). */
const RESTORED_KEY = 'restoredUserId';

/**
 * Removes everything personal left of [archive] (a DeletedAccount, lean or
 * not) and then the archive itself. Safe to run again after a failure: the
 * archive goes last, so the next sweep finishes the job.
 */
async function purgeDeletedAccount(archive) {
  const userId = archive.userId;
  const publicId = String(archive.publicId || '');

  // Files first: once the archive is gone nothing points at them any more.
  for (const document of archive.documents || []) {
    try {
      await deleteProviderDocuments([document]);
    } catch (error) {
      console.error('Deleted account document not removed:', error.code || error.message);
      throw error;
    }
  }

  // Log entries about the account, its archive and its deletion request.
  const deletionRequests = await AccountDeletionRequest.distinct('_id', { userId });
  const logTargets = [userId, archive._id, ...deletionRequests].map(String);
  // Deleted and restored before: the lines about that archive name it too.
  logTargets.push(...await StaffActivity.distinct('target.id', { details: { $elemMatch: { key: RESTORED_KEY, value: String(userId) } } }));

  // Applications of the same person the team refused (30 days at most), and
  // the names in the log's lines about the one it was accepted with.
  const refusals = await RejectedSignup.distinct('_id', {
    $or: [{ email: archive.email || null }, { phone: { $in: (archive.phones || []).flatMap((phone) => phoneForms(phoneKey(phone))) } }],
  });
  logTargets.push(...refusals.map(String));
  const applications = await forgetApplicationLines(archive);

  // The reports about it and the ones it sent, its suggestions and its
  // insurance cases: what the team did and asked about those names it as
  // well. (The log knows a report by its number.)
  const [reports, suggestions, cases] = await Promise.all([
    Report.find({ $or: [{ reportedUserId: userId }, { reporterId: userId }] }).select('reportId').lean(),
    Feedback.distinct('_id', { userId }),
    InsuranceCase.distinct('_id', { $or: [{ customerId: userId }, { providerId: userId }, { storeUserId: userId }] }),
  ]);
  const sent = [...reports.map((report) => report._id), ...suggestions].map(String);
  logTargets.push(...sent, ...reports.map((report) => report.reportId));

  // Its shop, when it is a store's account.
  const stores = archive.role === 'store' ? await DeletedAccount.distinct('storeId', { _id: archive._id }) : [];

  // Before the reports about it go: their pictures, and what the team did
  // and asked about them, are found through them.
  await Promise.all([
    forgetPicturesOf(userId),
    forgetStaffRequestsAbout([...sent, ...cases, ...refusals, ...applications], [archive.email, ...(archive.phones || [])]),
    forgetFormLines(userId, archive),
    // The staff log keeps what was done, not to whom.
    StaffActivity.updateMany(
      { 'target.id': { $in: logTargets } },
      { $set: { 'target.label': DELETED_LABEL, message: '', changes: [], details: [] } },
    ),
  ]);

  const steps = [
    // Orders stay for the platform's figures, without who and where.
    Order.updateMany(
      { customerId: userId },
      { $set: { phone: '', location: '', description: '—', deliveryRejectionReason: '' } },
    ),
    // A store's order holds the same number and address. None is still open:
    // an account with one is not deleted (services/accountDeletion.js).
    StoreOrder.updateMany({ customerId: userId }, { $set: { phone: '', location: '', dropoff: null } }),
    OrderChatMessage.deleteMany({ $or: [{ customerId: userId }, { providerId: userId }] }),
    OrderChatImage.deleteMany({ $or: [{ customerId: userId }, { providerId: userId }] }),
    // Ratings about the person go; the ones they gave others keep the
    // number (it counts in the other person's average) without the comment.
    Rating.deleteMany({ providerId: userId }),
    Rating.updateMany({ customerId: userId }, { $set: { comment: '', hiddenReason: '' } }),
    CustomerRating.deleteMany({ customerId: userId }),
    CustomerRating.updateMany({ providerId: userId }, { $set: { comment: '', hiddenReason: '' } }),
    Report.deleteMany({ reportedUserId: userId }),
    Report.updateMany({ reporterId: userId }, { $set: { reporter: DELETED_LABEL } }),
    Feedback.deleteMany({ userId }),
    // The names and phones it had before (services/accountChanges.js).
    AccountChange.deleteMany({ userId }),
    // Which terms it accepted, and when (services/legalConsent.js).
    LegalAcceptance.deleteMany({ userId }),
    LegalAppSeen.deleteMany({ userId }),
    DriverNameRequest.deleteMany({ userId }),
    // Where it was before, why, and which rep it left. The rep keeps his
    // share of it; an account deleted for good has no name on his page.
    GovernorateChange.deleteMany({ userId }),
    RepLink.updateMany({ userId, side: 'driver' }, { $set: { name: DELETED_LABEL, publicId: '' } }),
    RepLink.updateMany({ userId, ended: { $ne: null } }, { $set: { 'ended.reason': '' } }),
    // It is his no more, from the day it was deleted.
    RepLink.updateMany({ userId, open: true }, { $set: { open: false, until: archive.deletedAt, ended: { why: 'deleted', to: '', reason: '', byName: '' } } }),
    RepInvoice.updateMany(
      { 'rows.accountId': userId },
      { $set: { 'rows.$[row].name': DELETED_LABEL, 'rows.$[row].publicId': '' } },
      { arrayFilters: [{ 'row.accountId': userId }] },
    ),
    AdEventUser.deleteMany({ userId }),
    RejectedSignup.deleteMany({ _id: { $in: refusals } }),
    // A mail that did not reach it after it was deleted (services/failedMails.js).
    forgetFailedMails(archive.email),
    DriverInvoice.updateMany(
      { driverId: userId },
      {
        $set: {
          'driver.name': DELETED_LABEL,
          'driver.publicId': '',
          'driver.phone': '',
          'driver.area': '',
          'driver.governorate': '',
        },
      },
    ),
    AccountDeletionRequest.updateMany(
      { userId },
      { $set: { fullName: DELETED_LABEL, email: '', publicId: '' } },
    ),
  ];
  if (archive.role === 'store') {
    // The store's ratings and its chats with customers about orders go; its
    // orders, bills and invoices stay under the store's name (a business,
    // not a person).
    steps.push(
      StoreRating.deleteMany({ storeUserId: userId }),
      StoreOrderChatMessage.deleteMany({ storeUserId: userId }),
      StoreOrderChatImage.deleteMany({ storeUserId: userId }),
      // Why it was not allowed to order drivers itself, to write in chats or
      // to rate, as the team wrote it (services/storeDirectOrders.js,
      // accountStops.js): those lines are about the store.
      StaffActivity.updateMany(
        { 'target.id': { $in: stores.map(String) }, permission: { $in: ['stores.directOrders', 'stores.restrict'] } },
        { $set: { message: '', changes: [], details: [] } },
      ),
    );
  }
  if (publicId) {
    // The customer's name on drivers' invoices.
    steps.push(DriverInvoice.updateMany(
      { 'orders.customerPublicId': publicId },
      { $set: { 'orders.$[o].customerName': DELETED_LABEL, 'orders.$[o].customerPublicId': '' } },
      { arrayFilters: [{ 'o.customerPublicId': publicId }] },
    ));
  }
  await Promise.all(steps);
  // The team's notes and actions on its orders, and what staff asked the
  // owner about it (services/orderTeamPurge.js).
  await forgetTeamRecordsOf(userId, { stores, records: [archive._id, ...deletionRequests] });

  if (archive.role === 'store') {
    // A store approved before pictures were dropped may still have one.
    const kept = await DeletedAccount.findById(archive._id).select('+store').lean();
    if (kept?.store?.logoUrl) {
      const { deleteStoreImage } = require('./storeImages');
      await deleteStoreImage(kept.store.logoUrl).catch(() => {});
    }
    // Its list of items, their pictures, its logo and cover (the official
    // store, 2026-12-15).
    if (kept?.store?._id) {
      const { deleteStoreCatalog } = require('./storeCatalog');
      await deleteStoreCatalog(kept.store._id, { logo: kept.store.logo, cover: kept.store.cover }).catch(() => {});
    }
  }

  await DeletedAccount.deleteOne({ _id: archive._id });
}

/** Purges every archive past its date. Returns how many were purged. */
async function purgeExpiredDeletedAccounts({ now = new Date() } = {}) {
  const due = await DeletedAccount.find({ purgeAt: { $lte: now } })
    .select('userId role publicId documents email phones')
    .lean();
  let purged = 0;
  for (const archive of due) {
    try {
      await purgeDeletedAccount(archive);
      purged += 1;
    } catch (error) {
      noteProblem(error, { source: 'deleted accounts' });
      console.error('Deleted account not purged:', error.message);
    }
  }
  return purged;
}

const PURGE_SWEEP_MS = 60 * 60 * 1000;
let purgeTimer = null;

/** Runs the purge now and then every hour while [isConnected]. */
function startDeletedAccountsPurge({ isConnected = () => true } = {}) {
  if (purgeTimer) return;
  const sweep = async () => {
    if (!isConnected()) return;
    try {
      const purged = await purgeExpiredDeletedAccounts();
      if (purged) console.log(`Deleted accounts purged: ${purged}`);
      // Reports past their year are removed by MongoDB; their notes here.
      await removeOrphanReportNotes();
    } catch (error) {
      noteProblem(error, { source: 'deleted accounts round' });
      console.error('Deleted accounts purge failed:', error.message);
    }
  };
  purgeTimer = setInterval(sweep, PURGE_SWEEP_MS);
  purgeTimer.unref?.();
  setTimeout(sweep, 5000).unref?.();
}

function stopDeletedAccountsPurge() {
  clearInterval(purgeTimer);
  purgeTimer = null;
}

/**
 * The archived store as it goes back: closed until its owner opens it, and
 * with a new billing month from now when its last one ended while it was
 * deleted (nothing was owed when it was deleted, and the months it was gone
 * are not charged).
 */
function restoredStore(store, now = new Date()) {
  return { ...store, open: false, billing: restoredBilling(store.billing, now) };
}

/**
 * The archived driver as it goes back: like a store, with a new month from
 * now when its last one ended while it was deleted, so the months it was
 * gone are not charged (the owner, 2026-12-23).
 */
function restoredDriver(driver, now = new Date()) {
  if (!driver.commissionBilling) return driver;
  return { ...driver, commissionBilling: restoredBilling(driver.commissionBilling, now) };
}

function restoredBilling(kept, now) {
  const billing = { ...(kept || {}) };
  if (billing.cycleEndsAt && new Date(billing.cycleEndsAt) <= now) {
    Object.assign(billing, openPeriod(now, Number(billing.cycleDays) || MONTH_DAYS));
    billing.graceEndsAt = null;
    billing.lastReminderAt = null;
  }
  return billing;
}

/** Its village's name may have been fixed since («القرى والمدن»): the name today. */
function withPlaceToday(record) {
  return record.area ? { ...record, area: canonicalArea(record.governorate, record.area) } : record;
}

/**
 * Puts the archived account back in `users` as it was, with its documents
 * and support chat (and a store's own document). Refused when its email, a phone number, its ID or its
 * Google sign-in is used by another account now. Earlier sign-ins on the
 * phone stop working (the session version moves on).
 */
async function restoreDeletedAccount(archiveId) {
  const hold = identityHold();
  try {
    return await restoreHolding(archiveId, hold);
  } finally {
    await hold.release();
  }
}

async function restoreHolding(archiveId, hold) {
  const archive = await DeletedAccount.findById(archiveId).select('+account +store').lean();
  if (!archive) {
    throw new DeletedAccountRestoreConflict('NOT_FOUND', 'الحساب المحذوف غير موجود.');
  }
  const account = archive.account;
  const phones = phonesOf(account);

  // One email and one number, one account (services/accountIdentity.js).
  await hold.take({ email: account.email, phones });
  const [sameId, sameEmail, takenPhones, samePublicId, sameGoogle, sameApple] = await Promise.all([
    User.exists({ _id: account._id }),
    account.email ? emailHolder(account.email, { exceptUserId: account._id }) : null,
    Promise.all(phones.map(async (phone) => (
      await phoneInUse(phone, { exceptUserId: account._id }) ? phone : null
    ))),
    account.publicId ? User.exists({ publicId: account.publicId }) : null,
    account.googleId ? User.exists({ googleId: account.googleId }) : null,
    account.appleId ? User.exists({ appleId: account.appleId }) : null,
  ]);
  if (sameId) {
    throw new DeletedAccountRestoreConflict('ALREADY_RESTORED', 'هذا الحساب موجود الآن (تم استرجاعه من قبل).');
  }
  if (sameEmail) {
    throw new DeletedAccountRestoreConflict('EMAIL_TAKEN', `لا يمكن الاسترجاع: البريد ${account.email} مستخدم في حساب آخر الآن.`);
  }
  const taken = takenPhones.find(Boolean);
  if (taken) {
    throw new DeletedAccountRestoreConflict('PHONE_TAKEN', `لا يمكن الاسترجاع: رقم الهاتف ${taken} مستخدم في حساب آخر الآن.`);
  }
  if (samePublicId) {
    throw new DeletedAccountRestoreConflict('ID_TAKEN', `لا يمكن الاسترجاع: رقم الحساب ${account.publicId} مستخدم في حساب آخر الآن.`);
  }
  if (sameGoogle) {
    throw new DeletedAccountRestoreConflict('GOOGLE_TAKEN', 'لا يمكن الاسترجاع: حساب Google نفسه مربوط بحساب آخر الآن.');
  }
  if (sameApple) {
    throw new DeletedAccountRestoreConflict('APPLE_TAKEN', 'لا يمكن الاسترجاع: حساب Apple نفسه مربوط بحساب آخر الآن.');
  }

  try {
    await User.collection.insertOne({
      ...withPlaceToday(account.role === 'provider' ? restoredDriver(account) : account),
      deleted: false,
      sessionVersion: (Number(account.sessionVersion) || 0) + 1,
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw new DeletedAccountRestoreConflict('TAKEN', 'لا يمكن الاسترجاع: بيانات هذا الحساب مستخدمة في حساب آخر الآن.');
    }
    throw error;
  }

  if (account.role === 'store' && archive.store) {
    try {
      await Store.collection.insertOne(withPlaceToday(restoredStore(archive.store)));
    } catch (error) {
      // Without its store the account is no use: take it back out.
      await User.collection.deleteOne({ _id: account._id }).catch(() => {});
      throw error;
    }
    // A subscription month starting now is charged as any other.
    const { chargeStoreSubscription } = require('./storeBilling');
    await chargeStoreSubscription(archive.store._id)
      .catch((error) => console.error('Restored store month not charged:', error.message));
  }

  if (account.role === 'provider') {
    const { chargeSubscription } = require('./commissionBilling');
    await chargeSubscription(account._id)
      .catch((error) => console.error('Restored driver month not charged:', error.message));
  }

  if (archive.supportMessages?.length) {
    try {
      await ChatMessage.collection.insertMany(archive.supportMessages, { ordered: false });
    } catch (error) {
      if (error?.code !== 11000) console.error('Support chat not restored:', error.message);
    }
  }
  await DeletedAccount.deleteOne({ _id: archive._id });
  return { userId: account._id, role: account.role, fullName: account.fullName || '' };
}

module.exports = {
  DELETED_ACCOUNT_RETENTION_DAYS,
  DELETED_ACCOUNT_RETENTION_MS,
  DELETED_LABEL,
  DeletedAccountRestoreConflict,
  RESTORED_KEY,
  archiveAccount,
  purgeDeletedAccount,
  purgeExpiredDeletedAccounts,
  restoreDeletedAccount,
  restoredDriver,
  restoredStore,
  startDeletedAccountsPurge,
  stopDeletedAccountsPurge,
};
