// What the team wrote about the orders of an account whose archive is
// purged (services/deletedAccounts.js): the notes go, and what it did and
// the price changes stay as figures, without words, numbers or addresses,
// in the staff log too. So do a commission given up and the money given back,
// with what a staff member asked the owner about them or the account.
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const OrderEvent = require('../models/OrderEvent');
const OrderPriceChange = require('../models/OrderPriceChange');
const CommissionExemption = require('../models/CommissionExemption');
const CustomerRefund = require('../models/CustomerRefund');
const StaffActivity = require('../models/StaffActivity');
const StaffRequest = require('../models/StaffRequest');
const StaffRequestFile = require('../models/StaffRequestFile');
const { removeNotesOf, removeOrphanReportNotes } = require('./accountNotes');
const { KINDS } = require('./moneyApprovals');

// What staff ask the owner about an order or its money, in words with names.
const ASKED = Object.freeze([...Object.keys(KINDS), 'orderUndo', 'storeOrderUndo']);

/**
 * Any other change staff asked the owner for (services/permissionRequests.js)
 * on one of [targets]: kept as asked and decided, without what it said, sent
 * or attached. One still waiting has nothing left to change: withdrawn.
 */
async function forgetAskedActions(targets) {
  const about = { kind: 'action', 'target.id': { $in: targets } };
  await StaffRequest.updateMany({ ...about, status: 'pending' }, { $set: { status: 'cancelled' } });
  await StaffRequestFile.deleteMany({ requestId: { $in: await StaffRequest.distinct('_id', about) } });
  await StaffRequest.updateMany(about, {
    $set: {
      reason: '', summary: '', decisionNote: '', 'target.label': '', 'call.body': '', 'details.fields': [], 'details.files': [], result: null,
    },
  });
}

/** [stores]: the account's shop, when it is a store's. */
async function forgetTeamRecordsOf(userId, stores = []) {
  const [orders, storeOrders, drivenOnce] = await Promise.all([
    Order.distinct('_id', { $or: [{ customerId: userId }, { providerId: userId }] }),
    StoreOrder.distinct('_id', { $or: [{ customerId: userId }, { storeUserId: userId }] }),
    // An order a driver was taken off does not hold him any more.
    OrderEvent.distinct('subject', { kind: 'order', $or: [{ providerId: userId }, { previousProviderId: userId }] }),
  ]);
  await Promise.all([
    removeNotesOf('order', orders),
    removeNotesOf('storeOrder', storeOrders),
    OrderEvent.updateMany(
      {
        $or: [
          { customerId: userId }, { providerId: userId }, { previousProviderId: userId },
          { kind: 'storeOrder', subject: { $in: storeOrders } },
        ],
      },
      { $set: { reason: '', 'ended.reason': '', 'changes.$[].from': '', 'changes.$[].to': '' } },
    ),
    OrderPriceChange.updateMany(
      { $or: [{ customerId: userId }, { askedBy: userId }] },
      { $set: { note: '' } },
    ),
    CommissionExemption.updateMany(
      { $or: [{ driverId: userId }, { subject: { $in: [...orders, ...storeOrders] } }] },
      { $set: { reason: '' } },
    ),
    CustomerRefund.updateMany(
      { $or: [{ customerId: userId }, { orderId: { $in: orders } }, { storeOrderId: { $in: storeOrders } }] },
      { $set: { reason: '' } },
    ),
    StaffRequest.updateMany(
      { kind: { $in: ASKED }, 'target.id': { $in: [userId, ...orders, ...storeOrders, ...drivenOnce] } },
      { $set: { reason: '', summary: '', decisionNote: '', 'target.label': '', 'details.note': '' } },
    ),
    forgetAskedActions([userId, ...stores, ...orders, ...storeOrders]),
    // The staff log writes these against the order, not the account.
    StaffActivity.updateMany(
      { 'target.id': { $in: [...orders, ...storeOrders, ...drivenOnce].map(String) } },
      { $set: { message: '', changes: [], details: [] } },
    ),
  ]);
  // The reports about the account went with it.
  await removeOrphanReportNotes();
}

module.exports = { forgetTeamRecordsOf };
