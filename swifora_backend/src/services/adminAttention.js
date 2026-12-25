// What waits for an admin's action: the dashboard's "تحتاج متابعة" page
// (GET /admin/api/attention) and the "يحتاج إلى متابعة" box on the home
// page. Each kind counts exactly what its sidebar badge counts:
//
//   registrations     drivers' sign-ups not approved or rejected yet
//                     (the "طلبات التسجيل" list, /admin/drivers/pending)
//   support           support messages not read yet: unread messages of
//                     open conversations, and unread guest requests
//                     (the support inbox, /api/chat/admin/conversations)
//   driver-reports    reports about drivers still in review or in progress
//   user-reports      reports about customers, the same (/admin/api/stats)
//   deletion-requests account deletion requests waiting for a decision
//   staff-activity    the owner only: staff activity not reviewed yet
//                     (/admin/staff/activity/unseen)
//   staff-requests    the owner only: staff requests (a sensitive action, or
//                     anything their permissions do not allow) waiting for
//                     a decision (/admin/staff-requests)
//   feedback          suggestions not read yet
//   overdue-orders    orders taken by a driver that have taken too long
//                     (services/overdueOrders.js; the orders list, "طوّلت")
//   store-requests    stores' sign-ups not approved or rejected yet
//   store-changes     stores' «اطلب تغيير بيانات المتجر» not answered yet
//   driver-changes    new names of drivers to approve, and numbers they
//                     changed that nobody looked at yet
//   driver-licences   licences that ran out, or will within a month
//                     (services/driverWaiting.js, both)
//   driver-paper-reviews  vehicles with their papers, sent by drivers and waiting
//                     to be accepted or refused (services/paperReviews.js)
//   store-reports     reports about stores still in review or in progress
//   broadcasts-missed the owner only: scheduled group messages that were not
//                     sent (services/broadcastSchedule.js)
//   insurance-cases   orders a customer did not take, waiting for the team's
//                     decision (services/insurance.js; «التأمين ← القضايا»)
//
// A kind is counted only for an account allowed to see it, so the answer
// never tells anyone how many items wait in a section they may not open.
const mongoose = require('mongoose');
const PendingProvider = require('../models/PendingProvider');
const PendingStore = require('../models/PendingStore');
const { pendingRequests: storeChangeRequests } = require('./storeChangeRequests');
const { driverChangesWaiting, driverLicencesWaiting, driverReviewsWaiting } = require('./driverWaiting');
const ChatMessage = require('../models/ChatMessage');
const ContactRequest = require('../models/ContactRequest');
const User = require('../models/User');
const Report = require('../models/Report');
const AccountDeletionRequest = require('../models/AccountDeletionRequest');
const Feedback = require('../models/Feedback');
const StaffRequest = require('../models/StaffRequest');
const StaffActivity = require('../models/StaffActivity');
const Admin = require('../models/Admin');
const Order = require('../models/Order');
const { lateHours, overdueOrdersFilter, overdueSince } = require('./overdueOrders');
const { counted } = require('./arabicCount');
const { adminCan } = require('./adminPermissions');
const { lastWrittenLine } = require('./supportHours');
const { missedWaiting } = require('./broadcastSchedule');
const { PREVIEW_EXPRESSION } = require('./supportImages');
const { DELETED_LABEL } = require('./deletedAccounts');
const { VEHICLE_TYPE_LABELS } = require('./vehicleMatch');

// The newest items shown under each kind; the full list is on its page.
const ITEMS_PER_GROUP = 5;
const PREVIEW_LENGTH = 80;
const OPEN_REPORT_STATUSES = Object.freeze(['in-review', 'in-progress']);

/** Staff activity the owner has not reviewed yet (since [seenAt]). */
function unseenStaffActivityFilter(seenAt) {
  // Opening a page or a record is in the log, but is not news.
  const filter = { actorIsOwner: { $ne: true }, view: { $ne: true } };
  if (seenAt) filter.at = { $gt: seenAt };
  return filter;
}

function preview(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > PREVIEW_LENGTH ? `${value.slice(0, PREVIEW_LENGTH)}…` : value;
}

const ROLE_LABELS = Object.freeze({ provider: 'سائق', customer: 'زبون', store: 'متجر' });
const roleLabel = (role) => ROLE_LABELS[role] || 'زائر';

async function registrations() {
  const [count, items] = await Promise.all([
    PendingProvider.countDocuments({}),
    PendingProvider.find({}).sort({ createdAt: -1 }).limit(ITEMS_PER_GROUP)
      .select('fullName governorate area createdAt papers').lean(),
  ]);
  return {
    count,
    items: items.map((item) => ({
      id: String(item._id),
      title: item.fullName || '',
      // His vehicle, when he sent it with its papers (services/signupPapers.js).
      detail: [[item.governorate, item.area].filter(Boolean).join(' - '), VEHICLE_TYPE_LABELS[item.papers?.vehicleType]].filter(Boolean).join(' · '),
      papers: Boolean(item.papers),
      at: item.createdAt || null,
    })),
  };
}

async function storeRequests() {
  const [count, items] = await Promise.all([
    PendingStore.countDocuments({}),
    PendingStore.find({}).sort({ createdAt: -1 }).limit(ITEMS_PER_GROUP)
      .select('storeName ownerName governorate area createdAt').lean(),
  ]);
  return {
    count,
    items: items.map((item) => ({
      id: String(item._id),
      title: item.storeName || item.ownerName || '',
      detail: [item.ownerName, [item.governorate, item.area].filter(Boolean).join(' - ')].filter(Boolean).join(' · '),
      at: item.createdAt || null,
    })),
  };
}

async function storeChanges() {
  const requests = await storeChangeRequests();
  return {
    count: requests.length,
    items: requests.slice(-ITEMS_PER_GROUP).reverse().map((request) => ({
      id: request.id,
      storeId: request.storeId,
      title: request.storeName,
      detail: request.message.length > 80 ? `${request.message.slice(0, 80)}…` : request.message,
      at: request.createdAt,
    })),
  };
}

async function insuranceCases() {
  const InsuranceCase = require('../models/InsuranceCase');
  const User = require('../models/User');
  const { isOwnDeliveryCase } = require('./insurance');
  const filter = { status: 'open' };
  const [count, cases] = await Promise.all([
    InsuranceCase.countDocuments(filter),
    InsuranceCase.find(filter).sort({ reportedAt: -1 }).limit(ITEMS_PER_GROUP).select('orderId storeOrderId customerId reason reportedAt').lean(),
  ]);
  const customers = await User.find({ _id: { $in: cases.map((c) => c.customerId) } }).select('fullName').lean();
  const names = new Map(customers.map((u) => [String(u._id), u.fullName || '']));
  const reasons = { customer_refused: 'الزبون رفض الاستلام', customer_unreachable: 'الزبون لا يرد' };
  return {
    count,
    items: cases.map((c) => ({
      id: String(c._id),
      orderId: String(c.orderId),
      // Only of an order the store delivered itself: it has no delivery.
      ...(isOwnDeliveryCase(c) ? { storeOrderId: String(c.storeOrderId) } : {}),
      title: `${names.get(String(c.customerId)) || 'زبون'} · طلب #${String(c.orderId).slice(-8)}`,
      detail: reasons[c.reason] || c.reason || '',
      at: c.reportedAt,
    })),
  };
}

async function support() {
  const unreadFilter = { resolvedAt: null, sender: 'user', read: false };
  const guestFilter = { resolved: false, read: { $ne: true } };
  const [messages, guests, conversations, guestItems] = await Promise.all([
    ChatMessage.countDocuments(unreadFilter),
    ContactRequest.countDocuments(guestFilter),
    ChatMessage.aggregate([
      { $match: unreadFilter },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$userId',
          unread: { $sum: 1 },
          lastText: { $first: PREVIEW_EXPRESSION },
          lastTime: { $first: '$createdAt' },
        },
      },
      { $sort: { lastTime: -1 } },
      { $limit: ITEMS_PER_GROUP },
    ]),
    ContactRequest.find(guestFilter).sort({ lastMessageAt: -1, createdAt: -1 }).limit(ITEMS_PER_GROUP)
      .select('name text messages lastMessageAt createdAt').lean(),
  ]);
  const people = await User.find({ _id: { $in: conversations.map((c) => c._id) } })
    .select('fullName publicId role').lean();
  const byId = new Map(people.map((user) => [String(user._id), user]));
  const items = [
    ...conversations.map((conversation) => {
      const user = byId.get(String(conversation._id));
      return {
        id: String(conversation._id),
        title: user?.fullName || 'حساب غير معروف',
        publicId: user?.publicId || '',
        role: user?.role || '',
        detail: `${roleLabel(user?.role)} · ${conversation.unread} رسالة غير مقروءة: ${preview(conversation.lastText)}`,
        at: conversation.lastTime,
      };
    }),
    ...guestItems.map((contact) => {
      const last = lastWrittenLine(contact.messages);
      return {
        id: `contact:${contact._id}`,
        title: contact.name || 'زائر',
        publicId: '',
        role: 'guest',
        detail: `زائر · ${preview(last ? last.text : contact.text)}`,
        at: contact.lastMessageAt || last?.createdAt || contact.createdAt,
      };
    }),
  ]
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, ITEMS_PER_GROUP);
  return { count: messages + guests, items };
}

/** Who sent each of [reports]: a function of the report. What is kept in it is his account's id. */
async function reportSenders(reports) {
  const people = await User.find({ _id: { $in: reports.map((report) => report.reporterId).filter(Boolean) } }).select('fullName').lean();
  const names = new Map(people.map((user) => [String(user._id), user.fullName]));
  return ({ reporterId, reporter }) => names.get(String(reporterId))
    || (reporterId || mongoose.isObjectIdOrHexString(reporter) ? DELETED_LABEL : reporter || '');
}

function reports(reportType) {
  return async () => {
    const filter = { reportType, status: { $in: OPEN_REPORT_STATUSES } };
    const [count, items] = await Promise.all([
      Report.countDocuments(filter),
      Report.find(filter).sort({ createdAt: -1 }).limit(ITEMS_PER_GROUP)
        .select('reportId reporterId reporter reportedPublicId category content createdAt').lean(),
    ]);
    const senderOf = await reportSenders(items);
    return {
      count,
      items: items.map((report) => ({
        id: String(report.reportId),
        title: `${report.category || 'بلاغ'} — ID ${report.reportedPublicId || ''}`,
        detail: `من ${senderOf(report)}: ${preview(report.content)}`,
        at: report.createdAt || null,
      })),
    };
  };
}

async function deletionRequests() {
  const filter = { status: 'pending' };
  const [count, items] = await Promise.all([
    AccountDeletionRequest.countDocuments(filter),
    AccountDeletionRequest.find(filter).sort({ requestedAt: -1 }).limit(ITEMS_PER_GROUP)
      .select('fullName role publicId requestedAt').lean(),
  ]);
  return {
    count,
    items: items.map((request) => ({
      id: String(request._id),
      title: request.fullName || '',
      detail: `${roleLabel(request.role)}${request.publicId ? ` · ID ${request.publicId}` : ''}`,
      at: request.requestedAt || null,
    })),
  };
}

async function staffActivity(adminUser) {
  const owner = await Admin.findById(adminUser.id).select('staffActivitySeenAt').lean();
  const filter = unseenStaffActivityFilter(owner?.staffActivitySeenAt || null);
  const [count, items] = await Promise.all([
    StaffActivity.countDocuments(filter),
    StaffActivity.find(filter).sort({ at: -1, _id: -1 }).limit(ITEMS_PER_GROUP)
      .select('actorName action target at denied success').lean(),
  ]);
  return {
    count,
    items: items.map((entry) => ({
      id: String(entry._id),
      title: entry.actorName || '',
      detail: [entry.action, entry.target?.label].filter(Boolean).join(': '),
      at: entry.at || null,
    })),
  };
}

async function staffRequests() {
  const filter = { status: 'pending' };
  const [count, items] = await Promise.all([
    StaffRequest.countDocuments(filter),
    StaffRequest.find(filter).sort({ createdAt: 1 }).limit(ITEMS_PER_GROUP)
      .select('adminName summary createdAt').lean(),
  ]);
  return {
    count,
    items: items.map((request) => ({
      id: String(request._id),
      title: request.adminName || 'موظف',
      detail: request.summary || '',
      at: request.createdAt || null,
    })),
  };
}

const FEEDBACK_CATEGORY_LABELS = Object.freeze({ suggestion: 'اقتراح', improvement: 'تحسين', feedback: 'ملاحظة' });

async function feedback() {
  const filter = { status: 'new' };
  const [count, items] = await Promise.all([
    Feedback.countDocuments(filter),
    Feedback.find(filter).sort({ createdAt: -1 }).limit(ITEMS_PER_GROUP)
      .select('fullName role category message createdAt').lean(),
  ]);
  return {
    count,
    items: items.map((item) => ({
      id: String(item._id),
      title: item.fullName || '',
      detail: `${roleLabel(item.role)} · ${FEEDBACK_CATEGORY_LABELS[item.category] || ''}: ${preview(item.message)}`,
      at: item.createdAt || null,
    })),
  };
}

const OVERDUE_STATUS_LABELS = Object.freeze({
  accepted: 'مقبول ولم يبدأ',
  fulfilling: 'قيد التوصيل',
});

const personLabel = (user) => (user
  ? `${user.fullName || ''}${user.publicId ? ` (ID ${user.publicId})` : ''}`
  : 'غير معروف');

/** The longest-waiting first: they need a call the most. */
async function overdueOrders() {
  const filter = await overdueOrdersFilter();
  const { acceptedHours, fulfillingHours } = await lateHours();
  const [count, orders] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter).sort({ acceptedAt: 1, _id: 1 }).limit(ITEMS_PER_GROUP)
      .select('status description acceptedAt fulfillingAt completionRequestedAt customerMustConfirm customerId providerId byStore')
      .populate('customerId', 'fullName publicId')
      .populate('providerId', 'fullName publicId')
      .lean(),
  ]);
  return {
    count,
    hint: `مقبولة منذ ${counted(acceptedHours, 'hour')} ولم تبدأ، أو قيد التوصيل منذ ${counted(fulfillingHours, 'hour')}، أو سُلّمت بدون رمز والزبون ما أكّد`,
    items: orders.map((order) => ({
      id: String(order._id),
      title: `طلب ${String(order._id).slice(-8)} — ${order.customerMustConfirm && order.completionRequestedAt ? 'سُلّم بدون رمز والزبون ما أكّد' : OVERDUE_STATUS_LABELS[order.status] || order.status}: ${preview(order.description)}`,
      detail: `السائق: ${personLabel(order.providerId)} · ${order.byStore ? `طلب متجر: ${order.byStore.name}` : `الزبون: ${personLabel(order.customerId)}`}`,
      at: overdueSince(order),
    })),
  };
}

// The kinds in the order of the home page cards, with the permission that
// opens each one's page.
const ATTENTION_GROUPS = Object.freeze([
  { key: 'registrations', permission: 'registrations.view', load: registrations },
  { key: 'support', permission: 'chat.view', load: support },
  { key: 'driver-reports', permission: 'reports.view', load: reports('driver') },
  { key: 'user-reports', permission: 'reports.view', load: reports('user') },
  { key: 'deletion-requests', permission: 'deletionRequests.view', load: deletionRequests },
  { key: 'staff-activity', permission: 'owner', load: staffActivity },
  { key: 'staff-requests', permission: 'owner', load: staffRequests },
  { key: 'feedback', permission: 'feedback.view', load: feedback },
  { key: 'overdue-orders', permission: 'orders.view', load: overdueOrders },
  { key: 'store-requests', permission: 'stores.view', load: storeRequests },
  { key: 'store-changes', permission: 'stores.view', load: storeChanges },
  { key: 'driver-changes', permission: 'drivers.view', load: driverChangesWaiting },
  { key: 'driver-licences', permission: 'drivers.view', load: driverLicencesWaiting },
  { key: 'driver-paper-reviews', permission: 'drivers.documentsManage', load: driverReviewsWaiting },
  { key: 'store-reports', permission: 'reports.view', load: reports('store') },
  { key: 'insurance-cases', permission: 'insurance.view', load: insuranceCases },
  { key: 'broadcasts-missed', permission: 'owner', load: () => missedWaiting(ITEMS_PER_GROUP) },
].map((group) => Object.freeze(group)));

/**
 * { groups: [{ key, count, items, hint? }], total } for [adminUser]: only the
 * kinds this account may see are counted (the others are not even read).
 */
async function attentionSummary(adminUser) {
  const allowed = ATTENTION_GROUPS.filter((group) => adminCan(adminUser, group.permission));
  const groups = await Promise.all(allowed.map(async (group) => {
    const { count, items, hint } = await group.load(adminUser);
    return { key: group.key, count, items, ...(hint ? { hint } : {}) };
  }));
  return {
    groups,
    total: groups.reduce((sum, group) => sum + group.count, 0),
  };
}

module.exports = {
  ATTENTION_GROUPS,
  ITEMS_PER_GROUP,
  attentionSummary,
  unseenStaffActivityFilter,
};
