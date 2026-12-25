// Deletion of a customer, driver or store account from the dashboard.
//
// The account moves to "حسابات محذوفة" (services/deletedAccounts.js): the
// account document, its support chat and the driver's document files are
// kept there for three months, then purged. It leaves `users` at once, with
// its push tokens, notifications, password-recovery requests and pending
// offers, so the email, phone and public ID are free to register again.
//
// Orders, ratings, reports and commission payments are business records and
// stay; the purge removes the personal details from them. An account with an
// order in progress (accepted or being delivered) is not deleted: that order
// would lose its customer or driver mid-way. Nor is a customer whose order
// at a store is being prepared or delivered: the store could not finish it.
// A store order not agreed yet is cancelled, and the store told. A store is
// not deleted while an order is still with it or it owes the platform
// (services/storeDeletion.js); its stores document goes to the archive too.
const User = require('../models/User');
const StoreOrder = require('../models/StoreOrder');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const PushToken = require('../models/PushToken');
const Notification = require('../models/Notification');
const BroadcastRecipient = require('../models/BroadcastRecipient');
const ChatMessage = require('../models/ChatMessage');
const PendingProvider = require('../models/PendingProvider');
const PendingStore = require('../models/PendingStore');
const RejectedSignup = require('../models/RejectedSignup');
const Store = require('../models/Store');
const StoreItem = require('../models/StoreItem');
const PasswordRecoveryChallenge = require('../models/PasswordRecoveryChallenge');
const RejectedOrder = require('../models/RejectedOrder');
const SupportAutoReply = require('../models/SupportAutoReply');
const SupportVoice = require('../models/SupportVoice');
const DeletedAccount = require('../models/DeletedAccount');
const DriverNameRequest = require('../models/DriverNameRequest');
const { archiveAccount } = require('./deletedAccounts');
const { dropFiles, noteLoose } = require('./looseFiles');
const { reopenIfNoLiveOffer } = require('./orderLifecycle');
const { CUSTOMER_DELETED_REASON } = require('./orderState');
const { storeDeletionBlock } = require('./storeDeletion');
const { customerDebt } = require('./insurance');
const { isWorthAsking } = require('./wholeShekels');
const { forgetFailedMails } = require('./failedMails');

const IN_PROGRESS_STATUSES = ['accepted', 'fulfilling'];
const OPEN_ORDER_STATUSES = ['pending', 'offered'];

class AccountDeletionBlockedError extends Error {
  constructor(message, activeOrders, code = 'ACCOUNT_HAS_ACTIVE_ORDERS') {
    super(message);
    this.code = code;
    this.activeOrders = activeOrders;
  }
}

/**
 * Why a customer with [count] store orders not finished yet cannot be
 * deleted; [pickups] of them are «استلام من المحل», which nobody delivers:
 * the customer takes them at the store. With no pickup: the words as they
 * always were.
 */
function storeOrdersBlockMessage(count, pickups = 0) {
  if (pickups > 0 && pickups >= count) {
    return `لا يمكن حذف الحساب لأن لديه ${count} طلب استلام من المحل لم يستلمه بعد. يستلمه من المتجر أولاً، أو يلغيه المتجر أو الإدارة.`;
  }
  if (pickups > 0) {
    return `لا يمكن حذف الحساب لأن لديه ${count} طلب من متجر قيد التحضير أو التوصيل أو بانتظار استلامه من المحل. انتظر حتى ينتهي أو يلغيه المتجر أو الإدارة.`;
  }
  return `لا يمكن حذف الحساب لأن لديه ${count} طلب من متجر قيد التحضير أو التوصيل. انتظر حتى ينتهي أو يلغيه المتجر أو الإدارة.`;
}

/**
 * Deletes [user] (a User document of role customer, provider or store): archives it
 * in DeletedAccount, then removes it and its sign-in data. Throws
 * AccountDeletionBlockedError while an order is in progress. [deletedBy] is
 * the staff member (req.adminUser), [source] where it was deleted from
 * (drivers_page, users_page, stores_page, deletion_request). Returns a summary.
 */
async function deleteAccount(user, { io = null, deletedBy = null, source = 'other', reason = null } = {}) {
  if (!user || !['customer', 'provider', 'store'].includes(user.role)) {
    throw new Error('Only customer, driver and store accounts can be deleted here.');
  }

  if (user.role === 'store') {
    const store = await Store.findOne({ userId: user._id }).lean();
    if (store) {
      const block = await storeDeletionBlock(store);
      if (block) throw new AccountDeletionBlockedError(block.message, block.count, block.code);
    }
  }

  const ownOrders = user.role === 'provider'
    ? { providerId: user._id }
    : { customerId: user._id };

  const activeOrders = user.role === 'store' ? 0 : await Order.countDocuments({
    ...ownOrders,
    status: { $in: IN_PROGRESS_STATUSES },
  });
  if (activeOrders > 0) {
    throw new AccountDeletionBlockedError(
      `لا يمكن حذف الحساب لأن لديه ${activeOrders} طلب قيد التنفيذ. أنهِ الطلب أو ألغِه أولاً.`,
      activeOrders,
    );
  }
  if (user.role === 'customer') {
    const open = {
      customerId: user._id,
      $or: [{ status: 'preparing' }, { status: 'ready', deliveryClosedAt: null }],
    };
    const [storeOrders, pickups] = await Promise.all([
      StoreOrder.countDocuments(open),
      StoreOrder.countDocuments({ ...open, fulfillment: 'pickup' }),
    ]);
    if (storeOrders > 0) {
      throw new AccountDeletionBlockedError(storeOrdersBlockMessage(storeOrders, pickups), storeOrders);
    }
    // An insurance debt would vanish with the account, and the driver or
    // store it is for would never be paid (the owner, 2026-12-23).
    const debt = await customerDebt(user._id);
    if (isWorthAsking(debt)) {
      throw new AccountDeletionBlockedError(
        `لا يمكن حذف الحساب لأن على الزبون دين تأمين ${debt.toFixed(2)} ₪. خليه يدفعه مع طلب، أو اشطبه من صفحة التأمين، أو ارفض الطلب وابعتله السبب.`,
        0,
        'CUSTOMER_OWES_INSURANCE',
      );
    }
  }

  // Kept first: if this fails nothing is deleted.
  const archive = await archiveAccount(user._id, { deletedBy, source, reason });
  if (!archive) {
    throw new Error('Account not found.');
  }

  try {
    return await removeAccount(user, { io, archive });
  } catch (error) {
    // Still in `users`: drop the copy so a retry does not leave two.
    if (await User.exists({ _id: user._id })) {
      await DeletedAccount.deleteOne({ _id: archive._id }).catch(() => {});
    }
    throw error;
  }
}

/**
 * The papers a driver sent after his copy was made and before his account was
 * [removed]: nothing holds them any more, so they leave the disk.
 */
async function dropLatePapers(removed, archive) {
  const kept = new Set((archive.documents || []).map((document) => document.storageKey));
  const late = [...(removed?.providerDocuments || []), ...(removed?.papersSent?.documents || [])]
    .filter((document) => !kept.has(document.storageKey));
  // The account is gone by now: this must not say that its deletion failed.
  await noteLoose(late).catch((error) => console.error('Late papers not written down:', error.message));
  await dropFiles(late);
}

async function removeAccount(user, { io, archive }) {
  let cancelledOrders = 0;
  if (user.role === 'customer') {
    // Open requests would otherwise stay visible to drivers forever.
    const result = await Order.updateMany(
      { customerId: user._id, status: { $in: OPEN_ORDER_STATUSES } },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledBy: 'customer',
          cancelReason: CUSTOMER_DELETED_REASON,
        },
      },
    );
    cancelledOrders = result.modifiedCount || 0;
    // Orders at a store not agreed yet: cancelled, and the store told.
    const { cancelStoreOrdersOfDeletedCustomer } = require('./storeOrders');
    cancelledOrders += await cancelStoreOrdersOfDeletedCustomer({ io, customerId: user._id });
    await Offer.updateMany(
      {
        orderId: {
          $in: await Order.distinct('_id', { customerId: user._id, status: 'cancelled' }),
        },
        status: 'pending',
      },
      { $set: { status: 'rejected', rejectionReason: 'customer_deleted' } },
    );
  }

  let removedOffers = 0;
  if (user.role === 'provider') {
    const offeredOrderIds = await Offer.distinct('orderId', {
      providerId: user._id,
      status: 'pending',
    });
    removedOffers = (await Offer.deleteMany({ providerId: user._id, status: 'pending' }))
      .deletedCount || 0;
    // Orders that had only this driver's offer go back to 'pending'.
    for (const orderId of offeredOrderIds) {
      await reopenIfNoLiveOffer(orderId).catch(() => {});
    }
  }

  if (io) {
    try {
      io.to(`user:${user._id}`).emit('account_deleted', {});
    } finally {
      io.in(`user:${user._id}`).disconnectSockets(true);
    }
  }

  await Promise.all([
    PushToken.deleteMany({ userId: user._id }),
    Notification.deleteMany({ userId: user._id }),
    // He left: no longer among those who did not read a group message.
    BroadcastRecipient.deleteMany({ userId: user._id }),
    ChatMessage.deleteMany({ userId: user._id }),
    // Who the owner spoke as in their open support chat (services/supportVoice.js).
    SupportVoice.deleteMany({ userId: user._id }),
    // A new name still waiting for the team.
    DriverNameRequest.deleteMany({ userId: user._id, status: 'pending' }),
    SupportAutoReply.deleteOne({ _id: String(user._id) }),
    PasswordRecoveryChallenge.deleteOne({ _id: user._id }),
    // An email it was never sent (services/failedMails.js).
    forgetFailedMails(user.email),
    RejectedOrder.deleteMany({ providerId: user._id }),
    // A leftover sign-up request with the same email would block a new one.
    PendingProvider.deleteMany({ email: user.email }),
    user.role === 'store' ? PendingStore.deleteMany({ email: user.email }) : null,
    // An older refused sign-up of his keeps his name and phone.
    RejectedSignup.deleteMany({ email: user.email }),
  ]);
  // The store leaves the customers' lists; its copy is in the archive.
  if (user.role === 'store') {
    // Its items wait with the archive, but its offers end now: nothing
    // could show or remove them once the store is gone (the owner,
    // 2026-12-20).
    const store = await Store.findOne({ userId: user._id }).select('_id').lean();
    if (store) await StoreItem.updateMany({ storeId: store._id, deal: { $ne: null } }, { $set: { deal: null } });
    await Store.deleteOne({ userId: user._id });
  }

  // Last: until then a failed deletion can simply be tried again.
  const removed = await User.findOneAndDelete({ _id: user._id }).select('+providerDocuments +papersSent').lean();
  await dropLatePapers(removed, archive);

  // The document files stay on disk with the archive until it is purged.
  return { cancelledOrders, removedOffers };
}

module.exports = {
  deleteAccount,
  AccountDeletionBlockedError,
  storeOrdersBlockMessage,
};
