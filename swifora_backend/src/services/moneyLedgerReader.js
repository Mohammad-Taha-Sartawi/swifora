// Reads every account's stored money for «حساب المصاري» and plays it
// (services/moneyLedger.js). Nothing is written, and no setting is read: what
// was charged is what its row says.
//
// - Demo accounts («حساب عرض») are left out, with their orders, deleted ones
//   too: their kit (models/DemoKit.js) is never deleted.
// - An account that is gone (deleted) keeps what it paid and was charged;
//   what it still owes is counted apart, as the dashboard's lists of what is
//   owed leave it out. What a deleted driver had settled is read from his
//   copy in «حسابات محذوفة», while it is kept.
// - All is read as it was at one moment, so a payment recorded meanwhile is
//   either whole in it or not in it at all.
const mongoose = require('mongoose');
const AccountActivity = require('../models/AccountActivity');
const CommissionAction = require('../models/CommissionAction');
const CommissionExemption = require('../models/CommissionExemption');
const CommissionPayment = require('../models/CommissionPayment');
const DeletedAccount = require('../models/DeletedAccount');
const DemoKit = require('../models/DemoKit');
const DriverSubscriptionCharge = require('../models/DriverSubscriptionCharge');
const InsuranceEntry = require('../models/InsuranceEntry');
const Order = require('../models/Order');
const Store = require('../models/Store');
const StoreBillingEntry = require('../models/StoreBillingEntry');
const User = require('../models/User');
const { commissionCutoff, commissionDueAt, isCommissionDue } = require('./commissionLedger');
const { agorot, driverEvents, playAccount, storeEvents, time } = require('./moneyLedger');

const BOOKED = ['accepted', 'fulfilling', 'completed'];
const BOOKED_AT = 'commissionBookedAt acceptedAt completedAt createdAt';
const ORDER_FIELDS = `providerId platformCommission commissionVat commissionVatPercent ${BOOKED_AT}`;
// What says how much a driver owes (commissionLedger.js).
const DUE_FIELDS = ['commissionPaid', 'commissionPaidAt', 'commissionAdjustment', 'insuranceDue'];
// The database cannot answer for that one moment (an index was just made).
const NO_SNAPSHOT = new Set([239, 246]);

/** key -> its rows, for [rows] by [field]. */
function grouped(rows, field) {
  const map = new Map();
  rows.forEach((row) => {
    const key = String(row[field]);
    const own = map.get(key);
    if (own) own.push(row);
    else map.set(key, [row]);
  });
  return map;
}

const commissionRow = (order, amount) => ({ at: commissionDueAt(order), amount, vat: order.commissionVat });

/**
 * One query after the other: a session takes one at a time. [only]: the rows
 * of a few accounts and no other ({ drivers, stores, users }: ids, users the
 * drivers and the stores' owners), for the reps' pages (services/reps.js).
 */
async function readRows(session, only = null) {
  const all = (Model, filter, fields) => Model.find(filter).select(fields).session(session).lean();
  const among = (who, field) => (only ? { [field]: { $in: only[who] } } : {});
  const demo = await all(User, { demoKitId: { $ne: null } }, '_id');
  const kits = await all(DemoKit, {}, 'customerId providerId storeUserId storeId');
  const drivers = await all(User, { ...among('drivers', '_id'), role: 'provider', demoKitId: null }, `deleted ${DUE_FIELDS.join(' ')}`);
  const deleted = await all(DeletedAccount, { ...among('drivers', 'userId'), role: 'provider' }, `userId ${DUE_FIELDS.map((field) => `account.${field}`).join(' ')}`);
  const stores = await all(Store, among('stores', '_id'), 'userId');
  const orders = await all(Order, { ...among('drivers', 'providerId'), status: { $in: BOOKED }, platformCommission: { $gt: 0 }, demoKitId: null }, ORDER_FIELDS);
  const payments = await all(CommissionPayment, among('drivers', 'driverId'), 'driverId amount paidAt');
  const charges = await all(DriverSubscriptionCharge, among('drivers', 'driverId'), 'driverId amount vat bookedAt periodFrom periodTo');
  const resets = await all(CommissionAction, { ...among('drivers', 'driverId'), type: 'reset', undoneAt: null }, 'driverId at previous.commissionAdjustment orders');
  const forgiven = resets.flatMap((reset) => reset.orders.map((row) => row.orderId));
  const forgivenOrders = forgiven.length ? await all(Order, { _id: { $in: forgiven } }, ORDER_FIELDS) : [];
  const changes = await all(AccountActivity, { ...among('drivers', 'providerId'), type: 'commission_adjusted' }, 'providerId at amount meta');
  const lines = await all(StoreBillingEntry, { ...among('stores', 'storeId'), voidedAt: null }, 'storeId kind amount vat vatPercent at storeOrderId note adminId periodFrom periodTo');
  const exemptions = await all(CommissionExemption, { side: 'store', active: true }, 'creditId');
  const insurance = await all(InsuranceEntry, { ...among('users', 'accountId'), role: { $in: ['provider', 'store'] }, kind: { $in: ['collected', 'charged', 'compensation'] }, state: 'settled' }, 'accountId role kind amount at orderId byPlatform');
  const played = {
    demo: new Set([...demo.map((user) => user._id), ...kits.flatMap((kit) => [kit.customerId, kit.providerId, kit.storeUserId, kit.storeId])].map(String)),
    drivers, deleted, stores, orders, payments, charges, resets, forgivenOrders, changes, lines, exemptions, insurance,
  };
  if (only) return played;
  const givenBack = await all(InsuranceEntry, { role: 'customer', kind: 'refund', state: 'settled' }, 'accountId amount at');
  // What customers have in their wallets now (insurance.walletsOverview).
  const wallets = await InsuranceEntry.aggregate([
    { $match: { role: 'customer', state: 'settled', kind: { $ne: 'collected' } } },
    { $group: { _id: '$accountId', balance: { $sum: '$amount' } } },
    { $match: { balance: { $gt: 0 } } },
  ]).session(session);
  return { ...played, givenBack, wallets };
}

async function readAtOnce(only = null) {
  const session = await mongoose.startSession({ snapshot: true });
  try {
    return await readRows(session, only);
  } catch (error) {
    if (!NO_SNAPSHOT.has(error?.code)) throw error;
    return await readRows(null, only);
  } finally {
    await session.endSession();
  }
}

/** The insurance movement written with a store's adjustment line: same moment, same amount. */
function insuranceFinder(entries) {
  const key = (at, cents) => `${time(at)}|${cents}`;
  const byKey = new Map();
  entries.filter((entry) => entry.role === 'store').forEach((entry) => {
    const own = key(entry.at, agorot(entry.amount));
    byKey.set(own, [...(byKey.get(own) || []), entry]);
  });
  // The account's side is the other way round: a compensation is less owed.
  return (line) => byKey.get(key(line.at, -agorot(line.amount)))?.shift() || null;
}

/** What each driver's page says he owes, in agorot (commissionLedger.js). */
function driverDue(driver, orders) {
  return orders.reduce(
    (sum, order) => (isCommissionDue(order, driver) ? sum + agorot(order.platformCommission) : sum),
    agorot((Number(driver.commissionAdjustment) || 0) + (Number(driver.insuranceDue) || 0)),
  );
}

/** Every account played: { side, id, gone, due, movements, owed, waiting }. */
function playAll(rows) {
  const { demo } = rows;
  const accounts = [];

  const driverById = new Map([
    ...rows.deleted.map((copy) => [String(copy.userId), { ...copy.account, deleted: true }]),
    ...rows.drivers.map((driver) => [String(driver._id), driver]),
  ]);
  const orders = grouped(rows.orders, 'providerId');
  const payments = grouped(rows.payments, 'driverId');
  const charges = grouped(rows.charges, 'driverId');
  const resets = grouped(rows.resets, 'driverId');
  const changes = grouped(rows.changes, 'providerId');
  const insurance = grouped(rows.insurance.filter((entry) => entry.role === 'provider'), 'accountId');
  const orderById = new Map(rows.forgivenOrders.map((order) => [String(order._id), order]));
  const driverIds = new Set([orders, payments, charges, resets, changes, insurance].flatMap((map) => [...map.keys()]));
  // An amount with nothing behind it (an old account): still seen.
  rows.drivers.forEach((driver) => { if (driver.commissionAdjustment || driver.insuranceDue) driverIds.add(String(driver._id)); });
  driverIds.forEach((id) => {
    if (demo.has(id) || id === 'undefined' || id === 'null') return;
    const driver = driverById.get(id);
    const own = orders.get(id) || [];
    const events = driverEvents({
      orders: own.map((order) => commissionRow(order, order.platformCommission)),
      resets: (resets.get(id) || []).map((reset) => ({
        at: reset.at,
        adjustment: reset.previous?.commissionAdjustment,
        orders: reset.orders.map((row) => {
          const order = orderById.get(String(row.orderId));
          return order ? commissionRow(order, row.amount) : { at: reset.at, amount: row.amount, vat: 0 };
        }),
      })),
      charges: charges.get(id),
      insurance: insurance.get(id),
      changes: (changes.get(id) || []).filter((row) => row.meta).map((row) => ({ at: row.at, from: row.meta.from, to: row.meta.to ?? row.amount, by: row.meta.by })),
      payments: payments.get(id),
    });
    const gone = !driver || driver.deleted === true;
    const due = driver ? driverDue(driver, own) : null;
    accounts.push({ side: 'driver', id, gone, due, ...playAccount(events, { due, settledUntil: driver ? time(commissionCutoff(driver)) : null }) });
  });

  const ownerOf = new Map(rows.stores.map((store) => [String(store._id), String(store.userId)]));
  const insuranceOf = insuranceFinder(rows.insurance);
  const exemptions = new Set(rows.exemptions.map((row) => String(row.creditId)));
  grouped(rows.lines, 'storeId').forEach((lines, id) => {
    if (demo.has(id) || demo.has(ownerOf.get(id))) return;
    const gone = !ownerOf.has(id);
    const due = gone ? null : lines.reduce((sum, line) => sum + agorot(line.amount), 0);
    accounts.push({ side: 'store', id, gone, due, ...playAccount(storeEvents(lines, { insuranceOf, exemptions }), { due }) });
  });
  return accounts;
}

/** The VAT percents written on what was charged: [16], or none. */
function vatPercents(rows) {
  const percents = { commission: new Set(), subscription: new Set() };
  rows.orders.forEach((order) => { if (order.commissionVat > 0) percents.commission.add(order.commissionVatPercent); });
  rows.lines.forEach((line) => {
    // A store's own delivery is commission too (moneyLedger.js storeEvents).
    const kind = line.kind === 'own_delivery' ? 'commission' : line.kind;
    if (line.vat > 0 && percents[kind]) percents[kind].add(line.vatPercent);
  });
  return Object.fromEntries(Object.entries(percents).map(([kind, set]) => [kind, [...set].filter(Boolean).sort((a, b) => a - b)]));
}

/**
 * The platform's whole money, in agorot:
 *   accounts     every account played
 *   movements    { side, col, at, row, net, vat } of all of them
 *   givenBack    insurance paid back to customers in cash: { at, amount }
 *   wallets      what customers have in their wallets now
 *   vatPercents  { commission: [16], subscription: [] }
 */
async function readMoneyLedger() {
  const rows = await readAtOnce();
  const { demo } = rows;
  const accounts = playAll(rows);
  const movements = [];
  accounts.forEach((account) => account.movements.forEach((move) => {
    move.side = account.side;
    movements.push(move);
  }));
  return {
    accounts,
    movements,
    givenBack: rows.givenBack.filter((row) => !demo.has(String(row.accountId))).map((row) => ({ at: time(row.at), amount: -agorot(row.amount) })),
    wallets: rows.wallets.filter((row) => !demo.has(String(row._id))).reduce((sum, row) => sum + agorot(row.balance), 0),
    vatPercents: vatPercents(rows),
  };
}

/** The accounts of [only] (readRows) alone, played. */
const readAccounts = async (only) => (only.users.length === 0 ? [] : playAll(await readAtOnce(only)));

module.exports = { playAll, readAccounts, readMoneyLedger, readRows };
