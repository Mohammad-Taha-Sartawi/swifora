// Driver sales invoices: issued on every commission payment (dashboard
// "paid" or the in-app payment code) for the period since the driver's
// previous payment. See models/DriverInvoice.js.
const DriverInvoice = require('../models/DriverInvoice');
const CommissionPayment = require('../models/CommissionPayment');
const DriverSubscriptionCharge = require('../models/DriverSubscriptionCharge');
const Counter = require('../models/Counter');
const User = require('../models/User');
const Order = require('../models/Order');
const { LEGACY_SETTLED_CUTOFF } = require('./commissionLedger');
const { PARTIAL_METHODS } = require('./paymentMethods');
const {
  accountEntries,
  activityLogStartedAt,
  driverActivitySummary,
  driverOrdersMoney,
  inRange,
  orderView,
  round2,
  shortOrderNumber,
} = require('./accountStatement');
const { primaryPhoneOf } = require('./phoneNumbers');
const { NOT_HIS, hisHere } = require('./placeScope');
const { planOf } = require('./commissionSettings');
const { companyView, getCompanyDetails, invoiceCompany } = require('./companyDetails');

/** The VAT inside the commission of [orders] (waived orders have none). */
function vatOfOrders(orders) {
  return round2(orders.reduce((sum, order) => (
    Number(order.platformCommission) > 0 ? sum + (Number(order.commissionVat) || 0) : sum
  ), 0));
}

async function nextInvoiceNumber() {
  const counter = await Counter.findOneAndUpdate(
    { _id: 'driverInvoice' },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return counter.seq;
}

function invoiceCode(number) {
  return `INV-${String(number).padStart(6, '0')}`;
}

/**
 * Where the paid period starts: the previous payment or reset (from the
 * driver's state before this payment), or the previous invoice, or the
 * account's creation.
 */
async function periodStart(driver, previous) {
  const candidates = [];
  const paidAt = previous?.commissionPaidAt ? new Date(previous.commissionPaidAt) : null;
  if (paidAt && paidAt < LEGACY_SETTLED_CUTOFF) candidates.push(paidAt);
  if (previous?.commissionResetAt) candidates.push(new Date(previous.commissionResetAt));
  const last = await DriverInvoice.findOne({ driverId: driver._id, voidedAt: null, partial: { $ne: true } })
    .sort({ periodTo: -1 })
    .select('periodTo')
    .lean();
  if (last?.periodTo) candidates.push(new Date(last.periodTo));
  if (candidates.length === 0) return driver.createdAt ? new Date(driver.createdAt) : null;
  return new Date(Math.max(...candidates.map((date) => date.getTime())));
}

/**
 * Issues the invoice for a payment. [previous] is the driver's commission
 * state before it (commissionActions.snapshot), [periodTo] the moment the
 * payment settles up to. Never throws: a payment must not fail because its
 * invoice could not be written.
 */
async function issueDriverInvoice({
  driverId,
  previous,
  periodTo,
  paidAmount,
  remaining = 0,
  method = 'manual_admin',
  payVia = '',
  paymentId = null,
  actionId = null,
  adminId = null,
  now = new Date(),
  partial = false,
}) {
  try {
    const driver = await User.findById(driverId)
      .select('fullName name publicId phone phoneNumbers governorate area createdAt role commissionPlan')
      .lean();
    if (!driver) return null;

    const from = await periodStart(driver, previous);
    const to = new Date(periodTo || now);
    // (from, to]: inRange takes [from, to), so shift both ends by 1 ms.
    const range = {
      from: from ? new Date(from.getTime() + 1) : null,
      to: new Date(to.getTime() + 1),
    };

    const { entries, orders } = await accountEntries(driver);
    const period = entries.filter((entry) => inRange(entry.at, range));
    const money = driverOrdersMoney(orders, driver._id, range);
    const customerIds = money.orders.map((order) => order.customerId).filter(Boolean);
    const customers = new Map(
      (await User.find({ _id: { $in: customerIds } }).select('fullName name publicId').lean())
        .map((user) => [String(user._id), user]),
    );
    // Partial payments earlier in the period lowered the adjustment; they
    // are shown on their own line, the rest is a manual change.
    const earlier = await CommissionPayment.find({
      driverId: driver._id,
      method: { $in: PARTIAL_METHODS },
      paidAt: { ...(from ? { $gt: from } : {}), $lte: to },
      ...(paymentId ? { _id: { $ne: paymentId } } : {}),
    }).select('amount').lean();
    const partialPaid = round2(earlier.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0));
    // Subscriptions charged since the period started went into the
    // adjustment; they are shown on their own line too.
    const charges = await DriverSubscriptionCharge.find({
      driverId: driver._id,
      ...(from ? { bookedAt: { $gt: from } } : {}),
    }).select('amount').lean();
    const subscription = round2(charges.reduce((sum, charge) => sum + (Number(charge.amount) || 0), 0));
    const adjustment = round2((Number(previous?.commissionAdjustment) || 0) + partialPaid - subscription);
    // The order insurance he collected for the platform, less what
    // customers' debts paid back to him (services/insurance.js).
    const insurance = round2(Number(previous?.insuranceDue) || 0);
    const vat = vatOfOrders(money.orders);
    const vatPercent = vat > 0
      ? (money.orders.find((order) => Number(order.commissionVatPercent) > 0)?.commissionVatPercent || 0)
      : 0;
    const plan = planOf(driver);
    const logStartedAt = await activityLogStartedAt();
    // Frozen into the invoice: a later change of the details does not
    // rewrite it (services/companyDetails.js).
    const company = await getCompanyDetails();

    const number = await nextInvoiceNumber();
    const invoice = await DriverInvoice.create({
      number,
      code: invoiceCode(number),
      driverId: driver._id,
      driver: {
        name: driver.fullName || driver.name || '',
        publicId: driver.publicId || '',
        phone: primaryPhoneOf(driver),
        governorate: driver.governorate || '',
        area: driver.area || '',
      },
      company,
      issuedAt: now,
      periodFrom: from,
      periodTo: to,
      method,
      payVia,
      paymentId,
      actionId,
      createdBy: adminId || null,
      summary: driverActivitySummary(period, driver._id),
      partialBefore: !logStartedAt || !from || from < logStartedAt ? (logStartedAt || now) : null,
      orders: money.orders.map((order) => {
        const view = orderView(order);
        return {
          orderId: order._id,
          orderNumber: shortOrderNumber(order._id),
          type: view.type,
          typeKey: order.type || '',
          description: view.description.slice(0, 120),
          customerName: customerNameOf(customers.get(String(order.customerId))),
          customerPublicId: customers.get(String(order.customerId))?.publicId || '',
          acceptedAt: order.acceptedAt || order.completedAt || order.createdAt,
          status: view.status,
          statusKey: order.status || '',
          price: round2(order.price),
          commission: round2(order.platformCommission),
          vat: Number(order.platformCommission) > 0 ? round2(order.commissionVat) : 0,
        };
      }),
      gross: money.gross,
      commission: money.commission,
      adjustment,
      insurance,
      plan,
      vat,
      vatPercent: round2(vatPercent),
      subscription,
      partial: partial === true,
      partialPaid,
      totalDue: round2(money.commission + subscription + adjustment + insurance - partialPaid),
      net: money.net,
      paidAmount: round2(paidAmount),
      remaining: round2(remaining),
    });
    return invoice.toObject();
  } catch (error) {
    console.error('Driver invoice failed:', String(error?.message || error).split('\n')[0]);
    return null;
  }
}

/** Voids the invoice of an undone payment. */
async function voidInvoiceForAction(actionId, adminId = null) {
  if (!actionId) return;
  await DriverInvoice.updateMany(
    { actionId, voidedAt: null },
    { $set: { voidedAt: new Date(), voidedBy: adminId || null } },
  );
}

const SUMMARY_LABELS = [
  ['received', 'طلبات وصلت إليه'],
  ['offersSent', 'عروض أسعار أرسلها'],
  ['accepted', 'طلبات قُبل عرضه فيها (استلمها)'],
  ['completed', 'طلبات أكمل توصيلها'],
  ['rejectedByDriver', 'طلبات رفضها'],
  ['notSelected', 'عروض لم تُقبل (اختار الزبون غيره)'],
  ['offersExpired', 'عروض انتهت مدة قبولها'],
  ['offersWithdrawn', 'عروض سحبها'],
  ['offersCancelled', 'عروض أُلغيت (إلغاء الطلب أو إعادة إرساله)'],
  ['revoked', 'طلبات ألغى الزبون قبولها'],
  ['cancelledAfterAcceptance', 'طلبات أُلغيت بعد قبولها'],
];

function customerNameOf(user) {
  return user ? (user.fullName || user.name || '') : '';
}

/**
 * What an invoice shows beyond what was stored when it was issued:
 * - driverVerified: whether the driver's account is verified now (the
 *   "موثّق" mark beside the driver's name);
 * - the customer's ID of every order line: invoices issued before the ID
 *   was kept have only the name, so the ID is looked up through the order;
 * - the company's tax details: those frozen in it when issued, else the
 *   current ones (invoices issued before them), else none.
 * For a staff member of some governorates an order of another one keeps its
 * money, without its customer and words (services/placeScope.js).
 */
async function invoiceDetails(invoice) {
  const driver = invoice?.driverId
    ? await User.findById(invoice.driverId).select('accountVerified').lean()
    : null;
  const withDriver = {
    ...invoice,
    driverVerified: driver?.accountVerified === true,
    company: await invoiceCompany(invoice),
  };
  const kept = Array.isArray(invoice?.orders) ? invoice.orders : [];
  const hisOrder = await hisHere('order', kept.map((line) => line.orderId));
  const lines = kept.map((line) => (hisOrder(line.orderId)
    ? line
    : { ...line, orderId: null, customerName: NOT_HIS.order, customerPublicId: '', description: '' }));
  const missing = lines.filter((line) => !line.customerPublicId && line.orderId);
  if (!missing.length) return { ...withDriver, orders: lines };
  const orders = await Order.find({ _id: { $in: missing.map((line) => line.orderId) } })
    .select('customerId').lean();
  const customerOf = new Map(orders.map((order) => [String(order._id), String(order.customerId)]));
  const users = await User.find({ _id: { $in: [...new Set(customerOf.values())] } })
    .select('publicId').lean();
  const idOf = new Map(users.map((user) => [String(user._id), user.publicId || '']));
  return {
    ...withDriver,
    orders: lines.map((line) => (line.customerPublicId || !line.orderId
      ? line
      : { ...line, customerPublicId: idOf.get(customerOf.get(String(line.orderId))) || '' })),
  };
}

/**
 * The invoice as the app and the printable page show it. The driver's copy
 * names each customer by ID only (privacy); the dashboard passes
 * { names: true } to show the name with the ID.
 */
function invoiceView(invoice, { names = false } = {}) {
  // The company's tax details: absent while there are none.
  const company = companyView(invoice.company);
  return {
    id: String(invoice._id),
    number: invoice.number,
    code: invoice.code,
    issuedAt: invoice.issuedAt,
    periodFrom: invoice.periodFrom,
    periodTo: invoice.periodTo,
    method: invoice.method,
    payVia: invoice.payVia || '',
    ...(company ? { company } : {}),
    driver: invoice.driver,
    driverVerified: invoice.driverVerified === true,
    summary: invoice.summary,
    summaryRows: SUMMARY_LABELS.map(([key, label]) => ({
      key,
      label,
      value: Number(invoice.summary?.[key]) || 0,
    })),
    partialBefore: invoice.partialBefore,
    orders: (invoice.orders || []).map((order) => ({
      orderId: order.orderId ? String(order.orderId) : '',
      orderNumber: order.orderNumber,
      type: order.type,
      typeKey: order.typeKey || '',
      description: order.description,
      ...(names ? { customerName: order.customerName || '' } : {}),
      customerPublicId: order.customerPublicId || '',
      acceptedAt: order.acceptedAt,
      status: order.status,
      statusKey: order.statusKey || '',
      price: order.price,
      commission: order.commission,
      vat: round2(order.vat),
      net: round2(order.price - order.commission),
    })),
    gross: invoice.gross,
    commission: invoice.commission,
    // The plan, the VAT inside the commission (per order; 0 on the
    // subscription) and the subscriptions charged in the period.
    plan: invoice.plan || 'per_order',
    commissionBeforeVat: round2((invoice.commission || 0) - (invoice.vat || 0)),
    vat: round2(invoice.vat),
    vatPercent: round2(invoice.vatPercent),
    subscription: round2(invoice.subscription),
    adjustment: invoice.adjustment,
    insurance: round2(invoice.insurance),
    // «دفعات سابقة»: paid in part before this payment, already taken off
    // [totalDue] (commission + subscription + adjustment + insurance less it).
    partialPaid: round2(invoice.partialPaid),
    totalDue: invoice.totalDue,
    net: invoice.net,
    paidAmount: invoice.paidAmount,
    remaining: invoice.remaining,
    voided: Boolean(invoice.voidedAt),
    voidedAt: invoice.voidedAt,
  };
}

/** A line of an invoice list. */
function invoiceListItem(invoice) {
  return {
    id: String(invoice._id),
    code: invoice.code,
    issuedAt: invoice.issuedAt,
    periodFrom: invoice.periodFrom,
    periodTo: invoice.periodTo,
    ordersCount: Array.isArray(invoice.orders) ? invoice.orders.length : 0,
    gross: invoice.gross,
    commission: invoice.commission,
    paidAmount: invoice.paidAmount,
    method: invoice.method,
    payVia: invoice.payVia || '',
    voided: Boolean(invoice.voidedAt),
  };
}

module.exports = {
  SUMMARY_LABELS,
  invoiceCode,
  issueDriverInvoice,
  voidInvoiceForAction,
  invoiceView,
  invoiceListItem,
  invoiceDetails,
};
