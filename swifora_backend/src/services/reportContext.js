// «بلّغ» from where it happened (the owner, 2026-12-18): a customer reports
// a store from its page or one of its items, or the driver or the store of
// an order; a driver reports the customer or the store of an order. The
// app sends where it came from instead of an ID; the server finds who it is
// about and keeps the order or the item with the report, so the team opens
// it from there.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const Store = require('../models/Store');
const StoreItem = require('../models/StoreItem');

class ReportContextError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const NOT_YOURS = 'هذا الطلب مش إلك.';
const NOBODY = 'ما في حساب نبلّغ عنه من هون.';

const idOf = (value) => (value ? String(value) : '');
const validId = (value) => typeof value === 'string' && mongoose.isValidObjectId(value);

/** Whether the request says where the report came from. */
function hasReportContext(body) {
  return ['orderId', 'storeOrderId', 'itemId', 'storeId'].some((key) => validId(body?.[key]));
}

/**
 * Who [reportType] ('driver', 'user' or 'store') is about, from the order,
 * the store order, the item or the store in [body], and what the report
 * keeps of it: { targetUserId, orderId, storeOrderId, itemId, itemName }.
 * An order must be the reporter's own (as customer, driver or store).
 */
async function resolveReportContext(reporterId, reportType, body) {
  const me = idOf(reporterId);
  if (validId(body.itemId) || validId(body.storeId)) {
    if (reportType !== 'store') throw new ReportContextError(NOBODY);
    let item = null;
    let storeId = body.storeId;
    if (validId(body.itemId)) {
      item = await StoreItem.findById(body.itemId).select('storeId name').lean();
      if (!item) throw new ReportContextError('الصنف غير موجود.', 404);
      storeId = idOf(item.storeId);
    }
    const store = await Store.findById(storeId).select('userId').lean();
    if (!store) throw new ReportContextError('المتجر غير موجود.', 404);
    return {
      targetUserId: idOf(store.userId),
      itemId: item ? item._id : null,
      itemName: item ? item.name : '',
    };
  }

  let order = null;
  let storeOrder = null;
  if (validId(body.storeOrderId)) {
    storeOrder = await StoreOrder.findById(body.storeOrderId).select('customerId storeUserId orderId').lean();
    if (!storeOrder) throw new ReportContextError('الطلب غير موجود.', 404);
    if (storeOrder.orderId) order = await Order.findById(storeOrder.orderId).select('customerId providerId storeOrderId').lean();
  } else if (validId(body.orderId)) {
    order = await Order.findById(body.orderId).select('customerId providerId storeOrderId').lean();
    if (!order) throw new ReportContextError('الطلب غير موجود.', 404);
    if (order.storeOrderId) storeOrder = await StoreOrder.findById(order.storeOrderId).select('customerId storeUserId orderId').lean();
  } else {
    throw new ReportContextError(NOBODY);
  }

  // A store's delivery is ordered by the store's account: the customer is
  // the store order's.
  const customer = storeOrder ? idOf(storeOrder.customerId) : idOf(order?.customerId);
  const people = new Set([customer, idOf(order?.providerId), idOf(storeOrder?.storeUserId), idOf(order?.customerId)].filter(Boolean));
  if (!people.has(me)) throw new ReportContextError(NOT_YOURS, 403);
  const targetUserId = {
    driver: idOf(order?.providerId),
    user: customer,
    store: idOf(storeOrder?.storeUserId),
  }[reportType];
  if (!targetUserId || targetUserId === me) throw new ReportContextError(NOBODY);
  return {
    targetUserId,
    orderId: order ? order._id : null,
    storeOrderId: storeOrder ? storeOrder._id : null,
  };
}

module.exports = { ReportContextError, hasReportContext, resolveReportContext };
