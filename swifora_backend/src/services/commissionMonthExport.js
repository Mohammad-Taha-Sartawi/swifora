// The month's platform commission for the accountant: a CSV that opens in
// Excel, downloaded from the commission report in the dashboard
// («تنزيل Excel», GET /admin/api/commission-report/export.csv?month=YYYY-MM).
// One row per driver and one per store that had activity in the month,
// then the drivers' subtotal, the stores' subtotal and the total.
//
// The month is a calendar month in Palestine time (REPORT_TIME_ZONE,
// services/commissionReport.js): from local midnight of its 1st to local
// midnight of the next month's 1st.
//
// The columns (amounts in shekels, two decimals):
//
// النوع        سائق or متجر.
// الاسم، ID    the driver's name and ID; a store's name and its account's ID
//              (as on the store's invoices). A deleted driver: "سائق محذوف".
// الخطة        the plan the month was booked under, read from what was
//              booked: لكل طلب (per order), اشتراك (subscription), both when
//              the plan changed in the month; with nothing booked, the
//              account's plan now (a store may have none: بدون).
// عدد الطلبات
//   driver     the orders booked in the month by the dashboard's own rule
//              (commissionReport: accepted, fulfilling or completed, booked
//              at commissionBookedAt, else acceptedAt, else createdAt): the
//              orders of the on-screen month report, cancelled ones never.
//   store      its orders whose price the customer agreed to in the month
//              and that were sold: not cancelled, the delivery not
//              cancelled, not closed undelivered (expired, goods returned):
//              the cases that take a store's commission off.
// إجمالي العمولة  what the month booked for the platform, VAT included:
//   driver     the platformCommission of those orders (0 on a waived one;
//              the same sum as the on-screen report), plus the
//              subscriptions charged in the month (DriverSubscriptionCharge
//              bookedAt, VAT 0) except one waived with "تصفير" (charged
//              after the driver's last payment and before the reset).
//   store      its commission lines booked in the month (StoreBillingEntry
//              commission, and own_delivery: what it owes for an order it
//              delivered itself, whatever its plan; at in the month, not
//              voided and not given back because the order was not sold
//              after all), plus its subscription months charged in the
//              month (VAT 0).
// ضريبة القيمة المضافة  the VAT inside إجمالي العمولة: the orders'
//              commissionVat, the lines' vat (as on the invoices).
// العمولة قبل الضريبة  إجمالي العمولة − ضريبة القيمة المضافة.
// المدفوع      how much of the month's commission is settled now: paid
//              FOR that month's commission (not paid during the month), by
//              a full payment, as the invoices settle it:
//   driver     an order or a subscription booked at or before the driver's
//              last full payment (commissionCutoff, the same split as the
//              commissions page: services/commissionLedger.js);
//   store      a line closed by a store invoice (invoiceId; only a full
//              payment closes lines).
//              Partial payments, the team's adjustments and the price
//              difference or credit lines of the store ledger belong to
//              the account as a whole, not to a month: they are not spread
//              over months here (the account's statement shows them).
// المتبقي      إجمالي العمولة − المدفوع.
//
// The drivers' subtotal has the on-screen month report's orders, and its
// إجمالي العمولة is the report's total plus the drivers' subscriptions of
// the month (integration/commission-export.integration.js proves it).
const Order = require('../models/Order');
const User = require('../models/User');
const Store = require('../models/Store');
const StoreOrder = require('../models/StoreOrder');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const DriverSubscriptionCharge = require('../models/DriverSubscriptionCharge');
const { bookedInPeriodPipeline, reportTimeZone, zonedMidnight } = require('./commissionReport');
const { commissionCutoff, commissionDueAt } = require('./commissionLedger');
const { money } = require('./displayTime');
const { nameless } = require('./placeScope');
const { SOLD_STORE_ORDER } = require('./storeOrderSales');

// Any month from the first one the platform could have up to this one
// (the dashboard's picker offers this month and the 23 before it).
const FIRST_YEAR = 2024;

const PLAN_LABELS = Object.freeze({
  per_order: 'لكل طلب',
  subscription: 'اشتراك',
  both: 'لكل طلب + اشتراك',
  none: 'بدون',
});

const HEADER = Object.freeze([
  'النوع',
  'الاسم',
  'ID',
  'الخطة',
  'عدد الطلبات',
  'العمولة قبل الضريبة (₪)',
  'ضريبة القيمة المضافة (₪)',
  'إجمالي العمولة (₪)',
  'المدفوع (₪)',
  'المتبقي (₪)',
]);

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function currentMonth(now = new Date(), timeZone = reportTimeZone()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit',
  }).formatToParts(now);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value);
  return { year: get('year'), month: get('month') };
}

/**
 * { year, month } from "YYYY-MM", or null when it is not a month, before
 * FIRST_YEAR or after the current month (Palestine time).
 */
function parseReportMonth(value, now = new Date()) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(typeof value === 'string' ? value.trim() : '');
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const current = currentMonth(now);
  if (year < FIRST_YEAR) return null;
  if (year * 12 + month > current.year * 12 + current.month) return null;
  return { year, month };
}

/** The month [from, to) in the report time zone. */
function monthPeriod({ year, month }, timeZone = reportTimeZone()) {
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  return {
    year,
    month,
    timeZone,
    from: zonedMidnight(year, month, 1, timeZone),
    to: zonedMidnight(next.year, next.month, 1, timeZone),
  };
}

function monthKey({ year, month }) {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function planLabel(perOrder, subscription, fallback) {
  if (perOrder && subscription) return PLAN_LABELS.both;
  if (subscription) return PLAN_LABELS.subscription;
  if (perOrder) return PLAN_LABELS.per_order;
  return PLAN_LABELS[fallback] || PLAN_LABELS.none;
}

/** A row's money from its parts: { total, vat, paid } → the five columns. */
function moneyColumns({ total, vat, paid }) {
  const sum = round2(total);
  const tax = round2(vat);
  const settled = round2(paid);
  return {
    commissionBeforeVat: round2(sum - tax),
    vat: tax,
    total: sum,
    paid: settled,
    remaining: round2(sum - settled),
  };
}

// ------------------------------------------------------------------
// Drivers
// ------------------------------------------------------------------

async function driverRows(period) {
  const [orderGroups, charges] = await Promise.all([
    Order.aggregate([
      ...bookedInPeriodPipeline(period),
      {
        $group: {
          _id: '$providerId',
          orders: { $sum: 1 },
          commission: { $sum: '$platformCommission' },
          // What the paid split needs of each order (services/commissionLedger.js).
          items: {
            $push: {
              platformCommission: '$platformCommission',
              commissionVat: '$commissionVat',
              commissionPlan: '$commissionPlan',
              commissionBookedAt: '$commissionBookedAt',
              acceptedAt: '$acceptedAt',
              completedAt: '$completedAt',
              createdAt: '$createdAt',
            },
          },
        },
      },
    ]),
    DriverSubscriptionCharge.find({ bookedAt: { $gte: period.from, $lt: period.to } })
      .select('driverId amount bookedAt')
      .lean(),
  ]);

  const ids = new Set([
    ...orderGroups.map((group) => String(group._id)),
    ...charges.map((charge) => String(charge.driverId)),
  ]);
  const drivers = await User.find({ _id: { $in: [...ids] } })
    .select('fullName publicId commissionPlan commissionPaid commissionPaidAt commissionResetAt')
    .lean();
  const driverOf = new Map(drivers.map((driver) => [String(driver._id), driver]));
  const groupOf = new Map(orderGroups.map((group) => [String(group._id), group]));
  const chargesOf = new Map();
  charges.forEach((charge) => {
    const key = String(charge.driverId);
    if (!chargesOf.has(key)) chargesOf.set(key, []);
    chargesOf.get(key).push(charge);
  });

  return [...ids].map((id) => {
    const driver = driverOf.get(id) || null;
    const group = groupOf.get(id) || { orders: 0, commission: 0, items: [] };
    const cutoff = commissionCutoff(driver);
    const resetAt = driver?.commissionResetAt ? new Date(driver.commissionResetAt) : null;

    let vat = 0;
    let paid = 0;
    let perOrder = false;
    let onSubscription = false;
    group.items.forEach((order) => {
      const amount = Number(order.platformCommission) || 0;
      if (amount > 0) vat += Number(order.commissionVat) || 0;
      const dueAt = commissionDueAt(order);
      if (dueAt && new Date(dueAt) <= cutoff) paid += amount;
      if (order.commissionPlan === 'subscription') onSubscription = true;
      else perOrder = true;
    });

    // Subscriptions charged in the month, without one waived by a reset.
    let subscription = 0;
    (chargesOf.get(id) || []).forEach((charge) => {
      const bookedAt = new Date(charge.bookedAt);
      onSubscription = true;
      if (bookedAt > cutoff && resetAt && bookedAt <= resetAt) return;
      const amount = Number(charge.amount) || 0;
      subscription += amount;
      if (bookedAt <= cutoff) paid += amount;
    });

    const orderCommission = round2(group.commission);
    return {
      kind: 'driver',
      id,
      name: driver ? (driver.fullName || '') : nameless('سائق محذوف', 'سائق من محافظة ثانية'),
      publicId: driver?.publicId || '',
      plan: planLabel(perOrder, onSubscription, driver?.commissionPlan || 'per_order'),
      orders: group.orders,
      // Kept apart for the totals check against the on-screen report.
      orderCommission,
      subscription: round2(subscription),
      ...moneyColumns({ total: orderCommission + subscription, vat, paid }),
    };
  });
}

// ------------------------------------------------------------------
// Stores
// ------------------------------------------------------------------

/** The store orders agreed in the month that were sold, per store. */
function soldStoreOrdersPipeline(period) {
  return [
    {
      $match: {
        agreedAt: { $gte: period.from, $lt: period.to },
        ...SOLD_STORE_ORDER,
      },
    },
    { $group: { _id: '$storeId', orders: { $sum: 1 } } },
  ];
}

async function storeRows(period) {
  const [lineGroups, orderGroups] = await Promise.all([
    StoreBillingEntry.aggregate([
      {
        $match: {
          kind: { $in: ['commission', 'own_delivery', 'subscription'] },
          at: { $gte: period.from, $lt: period.to },
          voidedAt: null,
          creditedAt: null,
        },
      },
      {
        $group: {
          _id: { storeId: '$storeId', kind: '$kind' },
          total: { $sum: '$amount' },
          vat: { $sum: '$vat' },
          paid: { $sum: { $cond: [{ $ne: [{ $ifNull: ['$invoiceId', null] }, null] }, '$amount', 0] } },
        },
      },
    ]),
    StoreOrder.aggregate(soldStoreOrdersPipeline(period)),
  ]);

  const byStore = new Map();
  const entryOf = (storeId) => {
    const key = String(storeId);
    if (!byStore.has(key)) {
      byStore.set(key, { orders: 0, total: 0, vat: 0, paid: 0, perOrder: false, subscription: false });
    }
    return byStore.get(key);
  };
  lineGroups.forEach((group) => {
    const entry = entryOf(group._id.storeId);
    entry.total += Number(group.total) || 0;
    entry.vat += group._id.kind === 'subscription' ? 0 : Number(group.vat) || 0;
    entry.paid += Number(group.paid) || 0;
    // Its own deliveries are charged on every plan, so they say nothing of it.
    if (group._id.kind === 'commission') entry.perOrder = true;
    else if (group._id.kind === 'subscription') entry.subscription = true;
  });
  orderGroups.forEach((group) => {
    entryOf(group._id).orders = group.orders;
  });

  const stores = await Store.find({ _id: { $in: [...byStore.keys()] } })
    .select('name userId billing.plan')
    .lean();
  const storeOf = new Map(stores.map((store) => [String(store._id), store]));
  const owners = await User.find({ _id: { $in: stores.map((store) => store.userId).filter(Boolean) } })
    .select('publicId')
    .lean();
  const ownerIdOf = new Map(owners.map((owner) => [String(owner._id), owner.publicId || '']));
  const currentPlan = { commission: 'per_order', subscription: 'subscription' };

  return [...byStore.entries()].map(([id, entry]) => {
    const store = storeOf.get(id) || null;
    return {
      kind: 'store',
      id,
      name: store ? store.name : 'متجر محذوف',
      publicId: store ? ownerIdOf.get(String(store.userId)) || '' : '',
      plan: planLabel(entry.perOrder, entry.subscription, currentPlan[store?.billing?.plan] || 'none'),
      orders: entry.orders,
      ...moneyColumns(entry),
    };
  });
}

// ------------------------------------------------------------------
// The report and its rows
// ------------------------------------------------------------------

function byCommissionThenName(a, b) {
  return b.total - a.total || b.orders - a.orders || a.name.localeCompare(b.name, 'ar') || a.id.localeCompare(b.id);
}

/** The sum of rows, each column rounded as the on-screen report rounds. */
function sumRows(rows) {
  const sum = (key) => round2(rows.reduce((total, row) => total + (Number(row[key]) || 0), 0));
  return {
    orders: rows.reduce((total, row) => total + (row.orders || 0), 0),
    commissionBeforeVat: sum('commissionBeforeVat'),
    vat: sum('vat'),
    total: sum('total'),
    paid: sum('paid'),
    remaining: sum('remaining'),
  };
}

/** The month's rows and totals for { year, month }. */
async function commissionMonthReport(monthInfo) {
  const period = monthPeriod(monthInfo);
  const [drivers, stores] = await Promise.all([driverRows(period), storeRows(period)]);
  drivers.sort(byCommissionThenName);
  stores.sort(byCommissionThenName);
  const driverTotals = sumRows(drivers);
  return {
    month: monthKey(period),
    year: period.year,
    timeZone: period.timeZone,
    from: period.from,
    to: period.to,
    drivers,
    stores,
    totals: {
      drivers: {
        ...driverTotals,
        orderCommission: round2(drivers.reduce((total, row) => total + row.orderCommission, 0)),
        subscription: round2(drivers.reduce((total, row) => total + row.subscription, 0)),
      },
      stores: sumRows(stores),
      all: sumRows([...drivers, ...stores]),
    },
  };
}

/**
 * What the platform booked in any [period] ({ from, to }), by the rules of
 * the month's sheet above: the drivers' orders and subscriptions, and the
 * stores' commission and subscriptions. For «تقرير المنصة».
 */
async function platformIncome(period) {
  const [drivers, stores] = await Promise.all([driverRows(period), storeRows(period)]);
  const driverOrders = round2(drivers.reduce((total, row) => total + row.orderCommission, 0));
  const driverSubscriptions = round2(drivers.reduce((total, row) => total + row.subscription, 0));
  const storesTotal = sumRows(stores).total;
  return {
    driverOrders, driverSubscriptions, stores: storesTotal, total: round2(driverOrders + driverSubscriptions + storesTotal),
  };
}

function moneyCells(row) {
  return [
    money(row.commissionBeforeVat),
    money(row.vat),
    money(row.total),
    money(row.paid),
    money(row.remaining),
  ];
}

/** The CSV's rows (header, accounts, subtotals, total) for a month's report. */
function commissionCsvRows(report) {
  const accountRow = (row) => [
    row.kind === 'store' ? 'متجر' : 'سائق',
    row.name,
    row.publicId,
    row.plan,
    String(row.orders),
    ...moneyCells(row),
  ];
  const totalRow = (label, totals) => [label, '', '', '', String(totals.orders), ...moneyCells(totals)];
  return [
    [...HEADER],
    ...report.drivers.map(accountRow),
    ...report.stores.map(accountRow),
    totalRow('إجمالي السائقين', report.totals.drivers),
    totalRow('إجمالي المتاجر', report.totals.stores),
    totalRow('الإجمالي', report.totals.all),
  ];
}

/**
 * The lines under the total, only in a month that has any: what was given
 * back to customers with the net after it, and the commission let off.
 */
function extraCsvRows(report, { refunds, exempted }) {
  // Under «المجموع», the column the totals stand in.
  const line = (label, count, amount) => [label, '', '', '', count, '', '', money(amount), '', ''];
  const letOff = round2(exempted.drivers + exempted.stores);
  return [
    ...(refunds.total > 0 ? [
      line('مبالغ رجّعناها لزبائن', '', -refunds.total),
      line('الصافي بعد المبالغ الراجعة', '', report.totals.all.total - refunds.total),
    ] : []),
    ...(letOff > 0 ? [line('عمولات أعفينا منها (مش بالمجموع)', String(exempted.orders), letOff)] : []),
  ];
}

function exportFileName(report) {
  return `swifora-commission-${report.month}.csv`;
}

module.exports = {
  HEADER,
  PLAN_LABELS,
  commissionCsvRows,
  commissionMonthReport,
  exportFileName,
  extraCsvRows,
  monthPeriod,
  parseReportMonth,
  planLabel,
  platformIncome,
  sumRows,
};
