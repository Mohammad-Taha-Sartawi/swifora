// The driver's earnings history (سجل الأرباح): the last 12 months, and one
// month's days, each with its orders, the driver's earnings and the
// platform commission.
//
// Counted exactly like GET /api/provider/stats: Palestine days and months
// (reportPeriod / zonedMidnight), orders booked when the customer accepted
// the offer (bookedInPeriodFilter: commissionBookedAt, else acceptedAt, else
// createdAt), statuses accepted/fulfilling/completed, earnings from
// providerEarning and commission from platformCommission (its VAT inside;
// 0 on the subscription plan). So the current month here equals the month
// on the home screen.
//
// One aggregation per request: the driver's booked orders in the range,
// bucketed by local-midnight boundaries computed here (so Mongo's own time
// zone data never decides which day an order falls on).
const mongoose = require('mongoose');
const Order = require('../models/Order');
const User = require('../models/User');
const { reportPeriod, bookedInPeriodFilter, zonedMidnight } = require('./commissionReport');
const { commissionCutoff } = require('./commissionLedger');

const HISTORY_MONTHS = 12;
const BOOKED_STATUSES = ['accepted', 'fulfilling', 'completed'];

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** year/month moved by [delta] months. */
function shiftMonth(year, month, delta) {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Sums the driver's booked orders into the buckets [boundaries[i],
 * boundaries[i + 1]); returns a Map from the bucket's start (ms) to its
 * figures.
 */
async function bucketTotals(driver, boundaries) {
  const cutoff = commissionCutoff(driver);
  const amount = { $ifNull: ['$platformCommission', 0] };
  // The same "due" moment as splitCommission (commissionLedger.js).
  const dueAt = {
    $ifNull: ['$commissionBookedAt', { $ifNull: ['$acceptedAt', { $ifNull: ['$completedAt', '$createdAt'] }] }],
  };
  const rows = await Order.aggregate([
    {
      $match: {
        providerId: new mongoose.Types.ObjectId(String(driver._id)),
        status: { $in: BOOKED_STATUSES },
        ...bookedInPeriodFilter({ from: boundaries[0], to: boundaries[boundaries.length - 1] }),
      },
    },
    {
      $project: {
        status: 1,
        providerEarning: 1,
        platformCommission: 1,
        commissionVat: 1,
        dueAt,
        bookedAt: { $ifNull: ['$commissionBookedAt', { $ifNull: ['$acceptedAt', '$createdAt'] }] },
      },
    },
    {
      $bucket: {
        groupBy: '$bookedAt',
        boundaries,
        default: 'outside',
        output: {
          orders: { $sum: 1 },
          completedOrders: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          earnings: { $sum: '$providerEarning' },
          commission: { $sum: amount },
          // The VAT inside the commission (as the driver's invoices count it).
          commissionVat: {
            $sum: { $cond: [{ $gt: [amount, 0] }, { $ifNull: ['$commissionVat', 0] }, 0] },
          },
          // Not yet paid: booked after the driver's last payment.
          commissionDue: {
            $sum: {
              $cond: [
                { $or: [{ $eq: ['$dueAt', null] }, { $gt: ['$dueAt', cutoff] }] },
                amount,
                0,
              ],
            },
          },
        },
      },
    },
  ]);
  const byStart = new Map();
  for (const row of rows) {
    if (row._id instanceof Date) byStart.set(row._id.getTime(), row);
  }
  return byStart;
}

function figures(row) {
  return {
    orders: row?.orders || 0,
    completedOrders: row?.completedOrders || 0,
    earnings: roundMoney(row?.earnings),
    commission: roundMoney(row?.commission),
    commissionVat: roundMoney(row?.commissionVat),
    commissionDue: Math.max(0, roundMoney(row?.commissionDue)),
  };
}

async function loadDriver(driverId) {
  return User.findById(driverId).select('commissionPaid commissionPaidAt').lean();
}

/** The last 12 months (this month first), empty months included. */
async function monthsHistory(driverId, now = new Date()) {
  const current = reportPeriod('month', now);
  const { timeZone } = current;
  const months = [];
  for (let back = HISTORY_MONTHS - 1; back >= 0; back -= 1) {
    months.push(shiftMonth(current.year, current.month, -back));
  }
  const boundaries = months.map(({ year, month }) => zonedMidnight(year, month, 1, timeZone));
  boundaries.push(current.to);

  const driver = await loadDriver(driverId);
  if (!driver) return null;
  const totals = await bucketTotals(driver, boundaries);

  return {
    timeZone,
    months: months
      .map(({ year, month }, index) => ({
        key: `${year}-${pad2(month)}`,
        year,
        month,
        from: boundaries[index],
        to: boundaries[index + 1],
        ...figures(totals.get(boundaries[index].getTime())),
      }))
      .reverse(),
  };
}

/**
 * Parses "YYYY-MM" into one of the last 12 months, or null when it is not
 * one of them.
 */
function historyMonth(value, now = new Date()) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(value || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const current = reportPeriod('month', now);
  const back = (current.year * 12 + current.month) - (year * 12 + month);
  if (back < 0 || back >= HISTORY_MONTHS) return null;
  return { year, month };
}

/** One month's totals and its days that had orders (latest first). */
async function monthDays(driverId, { year, month }, now = new Date()) {
  const { timeZone } = reportPeriod('month', now);
  const count = daysInMonth(year, month);
  const boundaries = [];
  for (let day = 1; day <= count; day += 1) {
    boundaries.push(zonedMidnight(year, month, day, timeZone));
  }
  const next = shiftMonth(year, month, 1);
  boundaries.push(zonedMidnight(next.year, next.month, 1, timeZone));

  const driver = await loadDriver(driverId);
  if (!driver) return null;
  const totals = await bucketTotals(driver, boundaries);

  const days = [];
  const sum = {};
  for (let day = 1; day <= count; day += 1) {
    const row = totals.get(boundaries[day - 1].getTime());
    if (!row) continue;
    for (const field of ['orders', 'completedOrders', 'earnings', 'commission', 'commissionVat', 'commissionDue']) {
      sum[field] = (sum[field] || 0) + (Number(row[field]) || 0);
    }
    days.push({
      date: `${year}-${pad2(month)}-${pad2(day)}`,
      year,
      month,
      day,
      from: boundaries[day - 1],
      to: boundaries[day],
      ...figures(row),
    });
  }

  return {
    timeZone,
    key: `${year}-${pad2(month)}`,
    year,
    month,
    from: boundaries[0],
    to: boundaries[boundaries.length - 1],
    totals: figures(sum),
    days: days.reverse(),
  };
}

module.exports = {
  HISTORY_MONTHS,
  monthsHistory,
  historyMonth,
  monthDays,
};
