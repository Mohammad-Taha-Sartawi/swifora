// Writes the account activity log (models/AccountActivity.js). Called after
// an operation has happened (after its transaction committed), and never
// allowed to make that operation fail: a log write that fails is reported
// on the server console only.
const mongoose = require('mongoose');
const AccountActivity = require('../models/AccountActivity');
const Order = require('../models/Order');

function idOrNull(value) {
  if (!value) return null;
  const raw = value._id || value;
  return mongoose.isValidObjectId(raw) ? raw : null;
}

function amountOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
}

function entryFor(fields) {
  return {
    type: fields.type,
    at: fields.at || new Date(),
    by: fields.by || 'system',
    adminId: idOrNull(fields.adminId),
    orderId: idOrNull(fields.orderId),
    customerId: idOrNull(fields.customerId),
    providerId: idOrNull(fields.providerId),
    offerId: idOrNull(fields.offerId),
    amount: amountOrNull(fields.amount),
    commission: amountOrNull(fields.commission),
    estimatedTime: amountOrNull(fields.estimatedTime),
    reason: String(fields.reason || '').slice(0, 100),
    note: String(fields.note || '').slice(0, 500),
    refId: idOrNull(fields.refId),
    ...(fields.meta ? { meta: fields.meta } : {}),
  };
}

/** Movements about an order name its customer: filled in when missing. */
async function withCustomers(list) {
  const missing = [...new Set(list
    .filter((entry) => entry.orderId && !entry.customerId)
    .map((entry) => String(entry.orderId)))];
  if (missing.length === 0) return list;
  const orders = await Order.find({ _id: { $in: missing } }).select('customerId').lean();
  const customers = new Map(orders.map((order) => [String(order._id), order.customerId]));
  return list.map((entry) => (entry.orderId && !entry.customerId
    ? { ...entry, customerId: customers.get(String(entry.orderId)) || null }
    : entry));
}

/** Records one or more movements. Never throws. */
async function recordActivity(entries) {
  const list = (Array.isArray(entries) ? entries : [entries]).filter(Boolean);
  if (list.length === 0) return;
  // Without a database connection the write would only wait and fail;
  // the operation it describes could not have happened either.
  if (mongoose.connection.readyState !== 1) return;
  try {
    const rows = (await withCustomers(list.map(entryFor))).filter((entry) => entry.type);
    await AccountActivity.insertMany(rows, { ordered: false });
  } catch (error) {
    console.error('Account activity log failed:', String(error?.message || error).split('\n')[0]);
  }
}

const STATUS_LABELS = {
  active: 'نشط',
  inactive: 'مجمّد',
  blocked: 'مجمّد',
  pending: 'قيد المراجعة',
};

function accountStatusLabel(status) {
  return STATUS_LABELS[status] || String(status || '');
}

module.exports = {
  recordActivity,
  accountStatusLabel,
};
