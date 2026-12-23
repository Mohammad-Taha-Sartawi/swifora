const { reportPeriod } = require('./commissionReport');

const ORDER_TYPES = ['product', 'people', 'goods'];

/**
 * Dashboard order counters use Palestine's day and month, as the commission
 * figures beside them (services/commissionReport.js), not the server's clock
 * (UTC): an order after midnight is today's.
 */
function orderStatBoundaries(now = new Date()) {
  return {
    startOfToday: reportPeriod('today', now).from,
    startOfMonth: reportPeriod('month', now).from,
  };
}

/**
 * Normalizes aggregation rows to a complete { today, month } map for every
 * order type, so the dashboard always receives all three counters.
 */
function normalizeOrderTypeCounts(rows = []) {
  const counts = {};
  for (const type of ORDER_TYPES) {
    counts[type] = { today: 0, month: 0, accepted: 0, notAccepted: 0 };
  }

  for (const row of rows) {
    if (!ORDER_TYPES.includes(row._id)) {
      continue;
    }

    const month = Number(row.month) || 0;
    const accepted = Math.min(Number(row.accepted) || 0, month);

    counts[row._id] = {
      today: Number(row.today) || 0,
      month,
      accepted,
      notAccepted: month - accepted,
    };
  }

  return counts;
}

module.exports = {
  ORDER_TYPES,
  orderStatBoundaries,
  normalizeOrderTypeCounts,
};
