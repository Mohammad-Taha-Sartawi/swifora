// What the team wrote about the orders of an account whose archive is
// purged (services/deletedAccounts.js): the notes go, and what it did and
// the price changes stay as figures, without words, numbers or addresses,
// in the staff log too.
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const OrderEvent = require('../models/OrderEvent');
const OrderPriceChange = require('../models/OrderPriceChange');
const StaffActivity = require('../models/StaffActivity');
const { removeNotesOf, removeOrphanReportNotes } = require('./accountNotes');

async function forgetTeamRecordsOf(userId) {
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
