// Permanent deletion of a customer or driver account from the dashboard.
//
// The account document and its personal data are removed from the database:
// push tokens, notifications, support chat, password-recovery requests,
// pending offers and (for drivers) the uploaded licence/ID files. The email,
// phone and public ID are therefore free to register again.
//
// Orders, ratings, reports and commission payments are business records and
// stay; they keep the old account id, which the dashboard shows as a deleted
// account. An account with an order in progress (accepted or being delivered)
// is not deleted: that order would lose its customer or driver mid-way.
const User = require('../models/User');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const PushToken = require('../models/PushToken');
const Notification = require('../models/Notification');
const ChatMessage = require('../models/ChatMessage');
const PendingProvider = require('../models/PendingProvider');
const PasswordRecoveryChallenge = require('../models/PasswordRecoveryChallenge');
const RejectedOrder = require('../models/RejectedOrder');
const { deleteProviderDocuments } = require('./providerDocumentStorage');
const { reopenIfNoLiveOffer } = require('./orderLifecycle');

const IN_PROGRESS_STATUSES = ['accepted', 'fulfilling'];
const OPEN_ORDER_STATUSES = ['pending', 'offered'];

class AccountDeletionBlockedError extends Error {
  constructor(message, activeOrders) {
    super(message);
    this.code = 'ACCOUNT_HAS_ACTIVE_ORDERS';
    this.activeOrders = activeOrders;
  }
}

/**
 * Deletes [user] (a User document of role customer or provider) and its
 * personal data. Throws AccountDeletionBlockedError while an order is in
 * progress. Returns a summary of what was removed.
 */
async function permanentlyDeleteAccount(user, { io = null } = {}) {
  if (!user || !['customer', 'provider'].includes(user.role)) {
    throw new Error('Only customer and driver accounts can be deleted here.');
  }

  const ownOrders = user.role === 'provider'
    ? { providerId: user._id }
    : { customerId: user._id };

  const activeOrders = await Order.countDocuments({
    ...ownOrders,
    status: { $in: IN_PROGRESS_STATUSES },
  });
  if (activeOrders > 0) {
    throw new AccountDeletionBlockedError(
      `لا يمكن حذف الحساب لأن لديه ${activeOrders} طلب قيد التنفيذ. أنهِ الطلب أو ألغِه أولاً.`,
      activeOrders,
    );
  }

  let cancelledOrders = 0;
  if (user.role === 'customer') {
    // Open requests would otherwise stay visible to drivers forever.
    const result = await Order.updateMany(
      { customerId: user._id, status: { $in: OPEN_ORDER_STATUSES } },
      { $set: { status: 'cancelled' } },
    );
    cancelledOrders = result.modifiedCount || 0;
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

  // The document lists are not loaded by default (select: false), so the
  // callers' copy of the account never had them and the files (ID, licences,
  // photo) stayed on disk. Read them here, whatever the caller loaded.
  const [stored, leftoverSignUps] = await Promise.all([
    user.role === 'provider'
      ? User.findById(user._id).select('+providerDocuments').lean()
      : null,
    PendingProvider.find({ email: user.email }).select('+providerDocuments').lean(),
  ]);
  const documentFiles = [
    ...(stored?.providerDocuments || []),
    ...leftoverSignUps.flatMap((signUp) => signUp.providerDocuments || []),
  ];

  await Promise.all([
    PushToken.deleteMany({ userId: user._id }),
    Notification.deleteMany({ userId: user._id }),
    ChatMessage.deleteMany({ userId: user._id }),
    PasswordRecoveryChallenge.deleteOne({ _id: user._id }),
    RejectedOrder.deleteMany({ providerId: user._id }),
    // A leftover sign-up request with the same email would block a new one.
    PendingProvider.deleteMany({ email: user.email }),
  ]);

  await User.deleteOne({ _id: user._id });

  // After the record is gone (a failure leaves at worst a file with no
  // record, never a record pointing at a missing file), one by one: a file
  // that cannot be removed must not keep the others.
  for (const document of documentFiles) {
    try {
      await deleteProviderDocuments([document]);
    } catch (error) {
      console.error('Driver document file not removed on account deletion:', error.code || error.message);
    }
  }

  return { cancelledOrders, removedOffers };
}

module.exports = {
  permanentlyDeleteAccount,
  AccountDeletionBlockedError,
};
