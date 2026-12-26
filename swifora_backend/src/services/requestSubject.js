// The part of a record an action is about, when the address names one inside
// it: which item of the store, which note, which offer. A request for the
// owner's yes (services/permissionRequests.js) says it in words, since «إخفاء
// صنف من قائمة متجر» alone does not say which, and is stale when that part
// changed meanwhile (services/staleRequests.js).
//
// It is said only to a staff member who may see it: what he asks for is
// read back to him. Nothing here names a person other than the one the
// request is about, so deleting that account for good clears it
// (services/staffRequestPurge.js).
const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const AccountBan = require('../models/AccountBan');
const AccountNote = require('../models/AccountNote');
const AppUpdateNotice = require('../models/AppUpdateNotice');
const DeletedAccount = require('../models/DeletedAccount');
const DriverNameRequest = require('../models/DriverNameRequest');
const InsuranceCase = require('../models/InsuranceCase');
const Offer = require('../models/Offer');
const OrderChatMessage = require('../models/OrderChatMessage');
const Report = require('../models/Report');
const StoreChangeRequest = require('../models/StoreChangeRequest');
const StoreItem = require('../models/StoreItem');
const StoreOrderChatMessage = require('../models/StoreOrderChatMessage');
const User = require('../models/User');
const { adminCan, requiredPermission } = require('./adminPermissions');
const { HAND_CONDITIONS } = require('./badgeConditions');
const { formatDateTime } = require('./displayTime');
const { findProviderDocumentById, providerDocumentLabel } = require('./providerDocumentStorage');
const { KINDS: RATINGS } = require('./ratingVisibility');

const TEXT_MAX = 300;
const shekels = (value) => `${(Number(value) || 0).toFixed(2)} ₪`;
const orderNumber = (id) => `#${String(id).slice(-8).toUpperCase()}`;

const chatMessage = (inPath, Model, order, read, senders) => ({
  inPath,
  read,
  find: (params) => Model.findOne({ _id: params.messageId, [order]: params.id }).lean(),
  // Which message, not its words: those go when the chat expires.
  say: (message) => `${message.imageId ? 'صورة' : 'رسالة'} ${senders[message.sender] || ''} (${formatDateTime(message.createdAt)})`,
  // (Not who read it: that changes by itself.)
  state: (message) => [message.removedAt],
});

const rating = (kind) => ({
  inPath: `/admin/ratings/${kind}/`,
  find: (params) => RATINGS[kind].model.findOne({ _id: params.id, [RATINGS[kind].rated]: params.account }).lean(),
  // Without what was written with it: that is the rater's.
  say: (row) => `تقييم ${row.rating} من 5 على الطلب ${orderNumber(row[RATINGS[kind].order])}`,
  state: (row) => [row.rating, row.hiddenAt],
});

// [read]: the permission that shows it; none: the action's own. [words]: what
// the address says otherwise than by a record's id. [say] also gets what the
// action sends.
const PARTS = Object.freeze([
  {
    // (The team's own form, /admin/store-items, sends the name and the version.)
    inPath: '/catalog/items/:itemId',
    read: 'stores.view',
    find: (params) => StoreItem.findOne({ _id: params.itemId, storeId: params.id }).lean(),
    say: (item) => `الصنف «${item.name}» (${shekels(item.price)})`,
    // (Not its place in the list: moving another item changes it.)
    state: ({ updatedAt, sortOrder, ...item }) => [item],
  },
  {
    inPath: '/notes/:noteId',
    find: (params) => AccountNote.findOne({ _id: params.noteId, subject: params.id }).lean(),
    say: (note) => `الملاحظة: ${note.text}`,
    state: (note) => [note.removedAt],
  },
  chatMessage('/stores/orders/:id/chat/:messageId', StoreOrderChatMessage, 'storeOrderId', 'stores.chat', { customer: 'من الزبون', store: 'من المتجر' }),
  chatMessage('/admin/orders/:id/chat/:messageId', OrderChatMessage, 'orderId', 'orders.chat', { customer: 'من الزبون', provider: 'من السائق' }),
  {
    inPath: '/offers/:offerId',
    read: 'orders.view',
    find: (params) => Offer.findOne({ _id: params.offerId, orderId: params.id }).lean(),
    say: (offer) => `عرض ${shekels(offer.price)} (${formatDateTime(offer.createdAt)})`,
    state: (offer) => [offer.status, offer.price],
  },
  {
    inPath: '/blocks/:blockId',
    find: (params) => AccountBan.findById(params.blockId).lean(),
    // (The number itself may be another account's.)
    say: (ban) => `حظر ${ban.kind === 'phone' ? 'رقم' : 'جهاز'} من ${formatDateTime(ban.createdAt)}`,
    state: (ban) => [ban.active],
  },
  {
    inPath: '/files/:documentId',
    read: 'drivers.documents',
    find: async (params) => {
      // Also one that waits for the review (services/paperReviews.js), or came with a sign-up.
      const holder = await User.findOne({ _id: params.id, role: 'provider' }).select('+providerDocuments +papersSent').lean()
        || await PendingProvider.findById(params.id).select('+providerDocuments').lean();
      return findProviderDocumentById([...(holder?.providerDocuments || []), ...(holder?.papersSent?.documents || [])], params.documentId);
    },
    say: (document) => `الوثيقة: ${providerDocumentLabel(document)}`,
    state: () => [],
  },
  {
    inPath: '/name-requests/:requestId',
    read: 'drivers.view',
    find: (params) => DriverNameRequest.findOne({ _id: params.requestId, userId: params.id }).lean(),
    say: (asked) => `الاسم الجديد: ${asked.name}`,
    state: (asked) => [asked.status, asked.name],
  },
  {
    inPath: '/change-requests/:requestId',
    read: 'stores.view',
    find: (params) => StoreChangeRequest.findOne({ _id: params.requestId, storeId: params.id }).lean(),
    say: (asked) => `المتجر طلب: ${asked.message}`,
    state: (asked) => [asked.status],
  },
  {
    // Whose hands the report is in, and whom it goes to: by name.
    inPath: '/reports/:id/holder',
    read: 'reports.view',
    words: ['id'],
    find: (params) => Report.findOne({ reportId: String(params.id) }).select('reportId status holderId holderName').lean(),
    say: async (report, { to } = {}) => {
      const next = mongoose.isValidObjectId(to) ? await Admin.findById(to).select('fullName').lean() : null;
      return `الشكوى ${report.reportId}، هلأ ${report.holderName ? `مع ${report.holderName}` : 'مش مع حدا'}${next ? `، وبدها تصير مع ${next.fullName}` : ''}`;
    },
    state: (report) => [report.status, report.holderId],
  },
  {
    inPath: '/badge-conditions/:key',
    read: 'drivers.view',
    words: ['key'],
    find: async ({ id, key }) => {
      if (!Object.hasOwn(HAND_CONDITIONS, key)) return null;
      const driver = await User.findOne({ _id: id, role: 'provider', deleted: { $ne: true } }).select('badgeTicks').lean();
      return driver && { label: HAND_CONDITIONS[key], at: driver.badgeTicks?.[key]?.at || null };
    },
    say: ({ label, at }) => `الشرط «${label}»، هلأ ${at ? 'معلَّم' : 'مش معلَّم'}`,
    state: ({ at }) => [at],
  },
  rating('store'),
  rating('driver'),
  rating('customer'),
  {
    inPath: '/insurance/cases/:id',
    read: 'insurance.view',
    find: (params) => InsuranceCase.findById(params.id).populate('customerId', 'fullName publicId').lean(),
    say: (row) => `شكوى الطلب ${orderNumber(row.orderId)} على الزبون ${row.customerId?.fullName || 'محذوف'}`,
    state: (row) => [row.status, row.total, row.paid],
  },
  {
    inPath: '/app-update/:id',
    read: 'appUpdate.view',
    find: (params) => AppUpdateNotice.findById(params.id).lean(),
    say: (notice) => `الإشعار «${notice.title}»`,
    state: (notice) => [notice.withdrawnAt],
  },
  {
    // The rule names nobody, for the log's sake; the owner must know whom.
    inPath: '/deleted-accounts/:id',
    only: 'DELETE',
    read: 'deletedAccounts.view',
    find: (params) => DeletedAccount.findById(params.id).select('fullName publicId').lean(),
    say: (archive) => `حساب ${archive.fullName}${archive.publicId ? ` (ID ${archive.publicId})` : ''}`,
    state: () => [],
  },
]);

/** The part [matched] is about as it is now: { found, text, state, read }, or null when there is none. */
async function partOf(matched, body = {}) {
  const { rule, params = {} } = matched || {};
  const part = rule && PARTS.find((one) => rule.path.includes(one.inPath) && (!one.only || one.only === rule.method));
  if (!part) return null;
  const ids = Object.entries(params).filter(([name]) => name !== 'documentId' && !part.words?.includes(name)).map(([, value]) => value);
  const record = ids.every((value) => mongoose.isValidObjectId(value)) ? await part.find(params) : null;
  const text = record ? String(await part.say(record, body || {})).slice(0, TEXT_MAX) : '';
  return { found: Boolean(record), text, state: record ? part.state(record) : [], read: part.read };
}

/** What [admin] asks about exactly, in words; '' when there is no part, or he may not see it. */
async function partInWords(matched, admin, body) {
  const part = await partOf(matched, body);
  return part && adminCan(admin, part.read || requiredPermission(matched)) ? part.text : '';
}

module.exports = { PARTS, partInWords, partOf };
