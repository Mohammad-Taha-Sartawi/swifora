// Account deletion requests sent from the apps, reviewed in the dashboard.
//
// Each request shows what the admins check before approving: for a driver
// the platform commission still unpaid, for a customer the orders not
// finished yet, for a store its open orders and fees owed (and for both, orders being delivered right now, which
// block the deletion). Approving deletes the account: it moves to
// "حسابات محذوفة" for three months (accountDeletion.js); a request the user
// withdrew stays listed as cancelled. Declining keeps the account and tells
// its owner why (a notification, and the app's deletion page), so they can
// settle it and send a new request (audit 2026-12-10: there was no decline).
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const AccountDeletionRequest = require('../models/AccountDeletionRequest');
const { deletionReasonLabel } = require('../services/deletionReasons');
const User = require('../models/User');
const Order = require('../models/Order');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const DeletedAccount = require('../models/DeletedAccount');
const { toInternational } = require('../services/signupContact');
const { primaryPhoneOf } = require('../services/phoneNumbers');
const storeBilling = require('../services/storeBilling');
const { activeStoreOrders, storeOrdersOutWithDriver } = require('../services/storeDeletion');
const { splitCommission } = require('../services/commissionLedger');
const { isWorthAsking } = require('../services/wholeShekels');
const { customerDebt } = require('../services/insurance');
const { canSeeMoney } = require('../services/moneyVisibility');
const { createUserNotification } = require('../services/mobileNotifications');
const { notificationExpiry } = require('../services/notificationWindow');
const {
  deleteAccount,
  AccountDeletionBlockedError,
} = require('../services/accountDeletion');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

const { pageRequest, pageInfo } = require('../services/listPage');

/**
 * What the admins need to decide on [request]'s account. Without
 * "رؤية أرباح المنصة" ([moneyVisible] false) only whether the driver still
 * owes commission, not how much.
 */
async function accountCheck(request, moneyVisible = true) {
  const user = await User.findOne({ _id: request.userId, deleted: { $ne: true } }).lean();
  if (!user) return { accountExists: false };
  if (request.role === 'store') return storeCheck(user, moneyVisible);

  const own = request.role === 'provider' ? { providerId: user._id } : { customerId: user._id };
  const [openOrders, inProgressOrders] = await Promise.all([
    Order.countDocuments({ ...own, status: { $in: ['pending', 'offered'] } }),
    Order.countDocuments({ ...own, status: { $in: ['accepted', 'fulfilling'] } }),
  ]);
  const check = { accountExists: true, openOrders, inProgressOrders };
  if (request.role === 'customer') {
    // Store orders being prepared or delivered block it too (accountDeletion.js).
    // [storePickupsInProgress]: those of them that are «استلام من المحل»:
    // nothing is on its way, the customer goes to the store for them.
    const storeOrdersOpen = {
      customerId: user._id,
      $or: [{ status: 'preparing' }, { status: 'ready', deliveryClosedAt: null }],
    };
    [check.storeOrdersInProgress, check.storePickupsInProgress] = await Promise.all([
      StoreOrder.countDocuments(storeOrdersOpen),
      StoreOrder.countDocuments({ ...storeOrdersOpen, fulfillment: 'pickup' }),
    ]);
    // An insurance debt blocks it until paid or forgiven (the owner, 2026-12-23).
    const debt = await customerDebt(user._id);
    check.hasInsuranceDebt = isWorthAsking(debt);
    if (moneyVisible) check.insuranceDebt = debt;
  }
  if (request.role === 'provider') {
    const orders = await Order.find({
      providerId: user._id,
      status: { $in: ['accepted', 'fulfilling', 'completed'] },
    }).select('platformCommission acceptedAt commissionBookedAt completedAt createdAt').lean();
    const unpaid = splitCommission(orders, user).unpaid;
    // Under one shekel never blocks (services/wholeShekels.js).
    check.hasUnpaidCommission = isWorthAsking(unpaid);
    if (moneyVisible) check.unpaidCommission = unpaid;
  }
  return check;
}

/**
 * A store: orders still with it and goods out with a driver (both block the
 * deletion), and what it owes the platform (blocks it too).
 */
async function storeCheck(user, moneyVisible) {
  const store = await Store.findOne({ userId: user._id }).lean();
  if (!store) return { accountExists: true, storeActiveOrders: 0, storeOpenDeliveries: 0, hasUnpaidFees: false };
  const [storeActiveOrders, storeOpenDeliveries, owed] = await Promise.all([
    activeStoreOrders(store),
    storeOrdersOutWithDriver(store),
    storeBilling.balanceOf(store._id),
  ]);
  const check = {
    accountExists: true,
    storeName: store.name || '',
    storeActiveOrders,
    storeOpenDeliveries,
    hasUnpaidFees: isWorthAsking(owed),
  };
  if (moneyVisible) check.unpaidFees = Math.max(0, owed);
  return check;
}

/**
 * The phone of each request's account (the owner, 2026-12-21: under the
 * email, to copy or message), from the account, or from «حسابات محذوفة»
 * while it is kept there; and that deleted file's id, for «تفاصيل».
 */
async function contactsOf(requests) {
  const userIds = requests.map((request) => request.userId).filter(Boolean);
  if (userIds.length === 0) return new Map();
  const [live, deleted] = await Promise.all([
    User.find({ _id: { $in: userIds }, deleted: { $ne: true } }).select('phoneNumbers phone').lean(),
    DeletedAccount.find({ userId: { $in: userIds } }).select('userId phones deletedAt').sort({ deletedAt: -1 }).lean(),
  ]);
  const contacts = new Map();
  for (const account of deleted) {
    const key = String(account.userId);
    if (!contacts.has(key)) contacts.set(key, { phone: account.phones?.[0] || '', deletedAccountId: account._id.toString() });
  }
  for (const user of live) {
    // A live account wins: its file opens, not an old deleted copy.
    contacts.set(String(user._id), { phone: primaryPhoneOf(user), deletedAccountId: null, live: true });
  }
  return contacts;
}

router.get('/', async (req, res) => {
  try {
    // Open requests first, newest first within each group, one page at a
    // time (the order is decided in the database so every page follows it).
    const paging = pageRequest(req.query);
    const [requests, total] = await Promise.all([
      AccountDeletionRequest.aggregate([
        { $addFields: { openFirst: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } } },
        { $sort: { openFirst: -1, requestedAt: -1, _id: -1 } },
        { $skip: paging.skip },
        { $limit: paging.pageSize },
      ]),
      AccountDeletionRequest.countDocuments({}),
    ]);
    const contacts = await contactsOf(requests);
    const rows = await Promise.all(requests.map(async (request) => {
      const contact = contacts.get(String(request.userId)) || {};
      return {
      id: request._id.toString(),
      role: request.role,
      via: request.via || 'app',
      fullName: request.fullName,
      email: request.email,
      publicId: request.publicId,
      reason: request.reason || '',
      reasonLabel: deletionReasonLabel(request.role, request.reason),
      reasonText: request.reasonText || '',
      status: request.status,
      requestedAt: request.requestedAt,
      cancelledAt: request.cancelledAt,
      approvedAt: request.approvedAt,
      declinedAt: request.declinedAt || null,
      declineReason: request.declineReason || '',
      phone: contact.phone || '',
      phoneInternational: toInternational(contact.phone),
      liveAccount: Boolean(contact.live),
      deletedAccountId: contact.deletedAccountId || null,
      ...(request.status === 'pending' ? await accountCheck(request, canSeeMoney(req.adminUser)) : {}),
      };
    }));
    res.json({ success: true, requests: rows, ...pageInfo(total, paging) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.post('/:id/approve', async (req, res) => {
  try {
    const request = await AccountDeletionRequest.findById(req.params.id);
    if (!request) return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
    if (request.status === 'cancelled') {
      return res.json({ success: false, code: 'REQUEST_CANCELLED', message: 'ألغى صاحب الحساب هذا الطلب.' });
    }
    if (request.status === 'declined') {
      return res.json({ success: false, code: 'REQUEST_CLOSED', message: 'رُفض هذا الطلب من قبل، ويستطيع صاحب الحساب إرسال طلب جديد.' });
    }
    if (request.status !== 'pending') {
      return res.json({ success: false, code: 'REQUEST_CLOSED', message: 'تمت الموافقة على هذا الطلب من قبل.' });
    }

    const user = await User.findOne({ _id: request.userId, deleted: { $ne: true } });
    if (user && request.role === 'provider') {
      // A driver who still owes commission is not deleted (the owner,
      // 2026-12-21): the request is declined with the amount instead.
      const check = await accountCheck(request, canSeeMoney(req.adminUser));
      if (check.hasUnpaidCommission) {
        const amount = check.unpaidCommission !== undefined ? ` ${check.unpaidCommission} ₪` : '';
        return res.json({
          success: false,
          code: 'DRIVER_OWES_COMMISSION',
          message: `لا يمكن حذف الحساب لأن على السائق عمولة${amount} للمنصة. استلمها وسجّلها، أو ارفض الطلب وابعتله السبب.`,
        });
      }
    }
    if (user) {
      // Throws while an order is being delivered (handled below).
      await deleteAccount(user, {
        io: req.app.get('io'),
        deletedBy: req.adminUser,
        source: 'deletion_request',
        reason: { label: deletionReasonLabel(request.role, request.reason), text: request.reasonText || '' },
      });
    }

    // Only if the user did not withdraw it meanwhile.
    const updated = await AccountDeletionRequest.findOneAndUpdate(
      { _id: request._id, status: 'pending' },
      { $set: { status: 'approved', approvedAt: new Date(), approvedBy: req.adminUser?.id || null } },
      { returnDocument: 'after' },
    );
    if (!updated && user) {
      // Withdrawn at the same moment, but the account is already gone.
      await AccountDeletionRequest.updateOne(
        { _id: request._id },
        { $set: { status: 'approved', approvedAt: new Date(), approvedBy: req.adminUser?.id || null } },
      );
    }
    res.json({
      success: true,
      message: `تم حذف حساب ${request.fullName || ''} ونُقل إلى «حسابات محذوفة» لمدة 3 أشهر`.replace(/\s+/g, ' ').trim(),
    });
  } catch (err) {
    if (err instanceof AccountDeletionBlockedError) {
      return res.json({ success: false, code: err.code, message: err.message });
    }
    sendInternalServerFailure(res, err);
  }
});

router.post('/:id/decline', async (req, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.replace(/\s+/g, ' ').trim() : '';
    if (reason.length < 3 || reason.length > 300) {
      return res.status(400).json({
        success: false,
        code: 'DECLINE_REASON_REQUIRED',
        message: 'اكتب سبب الرفض (من 3 إلى 300 حرف): يصل إلى صاحب الحساب.',
      });
    }
    // Only an open request (not one withdrawn or approved meanwhile).
    const request = await AccountDeletionRequest.findOneAndUpdate(
      { _id: req.params.id, status: 'pending' },
      { $set: { status: 'declined', declinedAt: new Date(), declinedBy: req.adminUser?.id || null, declineReason: reason } },
      { returnDocument: 'after' },
    ).lean();
    if (!request) {
      const current = await AccountDeletionRequest.findById(req.params.id).select('status').lean();
      if (!current) return res.status(404).json({ success: false, message: 'الطلب غير موجود' });
      return res.json({
        success: false,
        code: 'REQUEST_CLOSED',
        message: current.status === 'cancelled' ? 'ألغى صاحب الحساب هذا الطلب.' : 'هذا الطلب لم يعد قيد المراجعة.',
      });
    }

    const io = req.app.get('io');
    await createUserNotification({
      io,
      userId: request.userId,
      type: 'account_deletion_declined',
      title: 'طلب حذف حسابك',
      body: `لم تتم الموافقة على طلب حذف حسابك. السبب: ${reason}. حسابك ما زال فعّالاً، ويمكنك إرسال طلب جديد بعد معالجة السبب أو التواصل مع الدعم.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});
    io?.to(`user:${request.userId}`).emit('account_changed', {});
    res.json({ success: true, message: `رُفض طلب حذف حساب ${request.fullName || ''}، ووصل السبب إلى صاحبه.`.replace(/\s+/g, ' ') });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
