// What the team wrote about the orders of an account whose archive is
// purged (services/deletedAccounts.js): the notes go, and what it did and
// the price changes stay as figures, without words, numbers or addresses.
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const OrderEvent = require('../models/OrderEvent');
const OrderPriceChange = require('../models/OrderPriceChange');
const { removeNotesOf, removeOrphanReportNotes } = require('./accountNotes');

async function forgetTeamRecordsOf(userId) {
  const [orders, storeOrders] = await Promise.all([
    Order.distinct('_id', { $or: [{ customerId: userId }, { providerId: userId }] }),
    StoreOrder.distinct('_id', { $or: [{ customerId: userId }, { storeUserId: userId }] }),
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
      { $set: { reason: '', 'changes.$[].from': '', 'changes.$[].to': '' } },
    ),
    OrderPriceChange.updateMany(
      { $or: [{ customerId: userId }, { askedBy: userId }] },
      { $set: { note: '' } },
    ),
  ]);
  // The reports about the account went with it.
  await removeOrphanReportNotes();
}

module.exports = { forgetTeamRecordsOf };
