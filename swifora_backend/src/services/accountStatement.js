// The account statement of a driver or a customer: every movement on the
// account in time order (orders, price offers and what became of them,
// delivery steps, commission payments...), grouped by order, with totals.
//
// Movements come from the activity log (models/AccountActivity.js). For the
// time before the log existed they are rebuilt from the records the system
// already kept (orders, offers, rejections, payments); what those records
// never held (who cancelled, expired offer prices, orders that reached a
// driver) is marked as not recorded.
const mongoose = require('mongoose');
const AccountActivity = require('../models/AccountActivity');
const Order = require('../models/Order');
const Offer = require('../models/Offer');
const RejectedOrder = require('../models/RejectedOrder');
const User = require('../models/User');
const CommissionPayment = require('../models/CommissionPayment');
const CommissionAction = require('../models/CommissionAction');
const PaymentCode = require('../models/PaymentCode');
const DriverInvoice = require('../models/DriverInvoice');
const { splitCommission, commissionDueAt } = require('./commissionLedger');
const { primaryPhoneOf } = require('./phoneNumbers');
const { payText } = require('./paymentMethods');
const { NOT_HIS, hisHere } = require('./placeScope');
const { minutesText } = require('./orderTimes');

const ORDER_TYPE_LABELS = {
  product: 'توصيل منتجات',
  people: 'توصيل ركاب',
  goods: 'نقل بضائع',
};

const ORDER_STATUS_LABELS = {
  pending: 'بانتظار العروض',
  offered: 'وصلته عروض',
  accepted: 'مقبول',
  fulfilling: 'قيد التوصيل',
  completed: 'مكتمل',
  cancelled: 'ملغي',
  expired: 'منتهي',
};

const ACTOR_LABELS = {
  customer: 'الزبون',
  driver: 'السائق',
  admin: 'الإدارة',
  system: 'النظام',
};

const REASON_LABELS = {
  // Why a driver could not deliver (services/deliveryReturns.js).
  customer_unreachable: 'الزبون لا يرد',
  customer_refused: 'الزبون رفض الاستلام',
  item_unavailable: 'الغرض غير متوفر',
  vehicle_breakdown: 'عطل في المركبة',
  other: 'سبب آخر',
  another_driver_selected: 'اختار الزبون سائقاً آخر',
  provider_unavailable: 'قَبِل السائق طلباً آخر',
  order_cancelled: 'أُلغي الطلب',
  order_reset: 'أُعيد إرسال الطلب',
  customer_deleted: 'حُذف حساب الزبون',
  auto_confirmed: 'اكتمل تلقائياً: لم يردّ الزبون على طلب تأكيد الاستلام',
  admin_completed: 'أكملته الإدارة',
  undone_completed: 'كان مسجّل إنه اكتمل بالغلط',
  undone_cancelled: 'كان ملغي بالغلط',
};

const PAYMENT_METHOD_LABELS = {
  manual_admin: 'تأكيد من لوحة التحكم',
  driver_code: 'رمز تأكيد الدفع في التطبيق',
  driver_code_partial: 'دفعة جزئية برمز تأكيد الدفع في التطبيق',
  manual_admin_partial: 'دفعة جزئية من لوحة التحكم',
};

// What each movement is called, from the point of view of the account the
// statement is for ("driver" or "customer").
const TYPE_LABELS = {
  order_created: { customer: 'إنشاء طلب', driver: 'إنشاء الطلب من الزبون' },
  order_received: { customer: 'وصل الطلب إلى سائق', driver: 'وصل الطلب للسائق' },
  order_resent: { customer: 'إعادة إرسال الطلب', driver: 'أُعيد إرسال الطلب' },
  order_cancelled: { customer: 'إلغاء الطلب', driver: 'أُلغي الطلب' },
  order_expired: { customer: 'انتهت مدة الطلب دون قبول', driver: 'انتهت مدة الطلب' },
  offer_sent: { customer: 'وصل عرض سعر من سائق', driver: 'إرسال عرض سعر' },
  offer_withdrawn: { customer: 'سحب السائق عرضه', driver: 'سحب عرض السعر' },
  offer_expired: { customer: 'انتهت صلاحية عرض سائق', driver: 'انتهت صلاحية عرض السعر' },
  offer_accepted: { customer: 'قبول عرض سعر', driver: 'قبول الزبون لعرض السعر' },
  offer_not_selected: { customer: 'عرض سائق لم يُختر', driver: 'لم يُقبل عرض السعر' },
  offer_cancelled: { customer: 'إلغاء عرض سائق', driver: 'أُلغي عرض السعر' },
  offer_rejected_by_admin: { customer: 'رفضت الإدارة عرض سائق', driver: 'رفضت الإدارة عرض السعر' },
  order_rejected_by_driver: { customer: 'رفض سائق الطلب', driver: 'رفض الطلب' },
  acceptance_revoked: { customer: 'إلغاء قبول العرض', driver: 'ألغى الزبون قبول العرض' },
  driver_removed_by_team: { customer: 'أزالت الإدارة السائق عن الطلب', driver: 'أزالتك الإدارة عن الطلب قبل الاستلام' },
  delivery_returned: { customer: 'أعاد السائق الطلب لعدم قدرته على التوصيل', driver: 'إعادة الطلب: لا أستطيع التوصيل' },
  delivery_issue_reported: { customer: 'أبلغ السائق عن مشكلة في التوصيل', driver: 'الإبلاغ عن مشكلة في التوصيل' },
  delivery_started: { customer: 'بدأ السائق التوصيل', driver: 'بدء التوصيل' },
  completion_requested: { customer: 'طلب السائق تأكيد الاستلام', driver: 'طلب تأكيد الاستلام' },
  delivery_confirmed: { customer: 'تأكيد الاستلام', driver: 'أكد الزبون الاستلام' },
  delivery_rejected: { customer: 'رفض تأكيد الاستلام', driver: 'رفض الزبون تأكيد الاستلام' },
  order_completed: { customer: 'اكتمل الطلب', driver: 'اكتمل الطلب' },
  order_undone: { customer: 'رجّعت الإدارة الطلب', driver: 'رجّعت الإدارة الطلب' },
  commission_paid: { driver: 'دفع عمولة المنصة' },
  commission_reset: { driver: 'تصفير عمولة المنصة (إعفاء)' },
  commission_undone: { driver: 'تراجع عن عملية على العمولة' },
  commission_adjusted: { driver: 'تعديل العمولة المستحقة يدوياً' },
  commission_exempted: { driver: 'إعفاء طلب من العمولة' },
  commission_exempt_undone: { driver: 'تراجع عن إعفاء طلب من العمولة' },
  commission_rate_changed: { driver: 'تغيير عمولته على الطلب' },
  customer_refund: { customer: 'رجّعنا مبلغ للزبون على حساب سويفورا' },
  customer_refund_cancelled: { customer: 'إلغاء تسجيل مبلغ رجع للزبون' },
  payment_code_generated: { driver: 'توليد رمز تأكيد الدفع' },
  billing_frozen: { driver: 'تجميد الخدمة لعدم دفع العمولة' },
  billing_unfrozen: { driver: 'رفع تجميد الخدمة' },
  billing_postponed: { driver: 'تأجيل تجميد الخدمة' },
  billing_postpone_cancelled: { driver: 'إلغاء تأجيل التجميد' },
  account_status_changed: { customer: 'تغيير حالة الحساب', driver: 'تغيير حالة الحساب' },
  paper_sent: { driver: 'رفع وثيقة من التطبيق' },
  papers_accepted: { driver: 'قبول المركبة ووثائقها' },
  papers_refused: { driver: 'رفض الوثائق اللي بعتها' },
  papers_stopped: { driver: 'وقف الطلبات الجديدة: وثائق ناقصة' },
  papers_stop_ended: { driver: 'انتهاء وقف الوثائق' },
  store_order_refused: { customer: 'مخالفة: رفض استلام طلبية متجر', driver: 'رفض الزبون استلام طلبية متجر' },
};

// Movements of the driver's own money, shown apart from the orders.
const FINANCIAL_TYPES = new Set([
  'commission_paid',
  'commission_reset',
  'commission_undone',
  'commission_adjusted',
  'commission_exempted',
  'commission_exempt_undone',
  'commission_rate_changed',
  'customer_refund',
  'customer_refund_cancelled',
  'payment_code_generated',
  'billing_frozen',
  'billing_unfrozen',
  'billing_postponed',
  'billing_postpone_cancelled',
  'account_status_changed',
  'paper_sent',
  'papers_accepted',
  'papers_refused',
  'papers_stopped',
  'papers_stop_ended',
]);

function idString(value) {
  if (!value) return '';
  return String(value._id || value);
}

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function shortOrderNumber(orderId) {
  const id = idString(orderId);
  return id ? `#${id.slice(-8)}` : '';
}

function entryKey(entry) {
  // An offer the dashboard turned down was stored like any closed offer.
  const type = entry.type === 'offer_rejected_by_admin' ? 'offer_cancelled' : entry.type;
  return [
    type,
    idString(entry.orderId),
    idString(entry.providerId),
    idString(entry.refId),
  ].join('|');
}

function inRange(at, range) {
  const time = new Date(at).getTime();
  if (Number.isNaN(time)) return false;
  if (range.from && time < range.from.getTime()) return false;
  if (range.to && time >= range.to.getTime()) return false;
  return true;
}

/** The first movement ever logged: before it, statements are rebuilt. */
async function activityLogStartedAt() {
  const first = await AccountActivity.findOne({}).sort({ at: 1 }).select('at').lean();
  return first?.at || null;
}

// ---------------------------------------------------------------------------
// Rebuilding movements from the records kept before the log existed.
// ---------------------------------------------------------------------------

function offerEntries(offer, order) {
  const base = {
    orderId: offer.orderId,
    offerId: offer._id,
    customerId: order?.customerId,
    providerId: offer.providerId,
    amount: offer.price,
    estimatedTime: offer.estimatedTime,
    source: 'record',
  };
  const entries = [{ ...base, type: 'offer_sent', at: offer.createdAt, by: 'driver' }];
  if (offer.status === 'accepted' && order?.acceptedAt) {
    entries.push({
      ...base,
      type: 'offer_accepted',
      at: order.acceptedAt,
      by: 'customer',
      commission: order.platformCommission,
    });
  }
  if (offer.status === 'rejected') {
    const at = offer.rejectedAt || offer.createdAt;
    if (offer.rejectionReason === 'another_driver_selected') {
      entries.push({
        ...base,
        type: 'offer_not_selected',
        at,
        by: 'customer',
        reason: offer.rejectionReason,
        meta: offer.competingPrice ? { chosenPrice: offer.competingPrice } : undefined,
      });
    } else {
      entries.push({
        ...base,
        type: 'offer_cancelled',
        at,
        by: offer.rejectionReason ? 'system' : 'admin',
        reason: offer.rejectionReason || '',
        timeUnknown: !offer.rejectedAt,
      });
    }
  }
  return entries;
}

function orderEntries(order) {
  const base = {
    orderId: order._id,
    customerId: order.customerId,
    providerId: order.providerId,
    source: 'record',
  };
  const priced = order.providerId
    ? { amount: order.price, commission: order.platformCommission }
    : {};
  const entries = [{
    ...base,
    providerId: null,
    type: 'order_created',
    at: order.createdAt,
    by: 'customer',
    meta: { orderType: order.type, area: order.area, governorate: order.governorate },
  }];
  if (order.providerId && order.acceptedAt) {
    entries.push({ ...base, ...priced, type: 'offer_accepted', at: order.acceptedAt, by: 'customer' });
  }
  if (order.fulfillingAt) {
    entries.push({ ...base, ...priced, type: 'delivery_started', at: order.fulfillingAt, by: 'driver' });
  }
  if (order.completionRequestedAt) {
    entries.push({ ...base, ...priced, type: 'completion_requested', at: order.completionRequestedAt, by: 'driver' });
  }
  if (order.deliveryRejectedAt) {
    entries.push({
      ...base,
      ...priced,
      type: 'delivery_rejected',
      at: order.deliveryRejectedAt,
      by: 'customer',
      note: order.deliveryRejectionReason || '',
    });
  }
  if (order.deliveryConfirmedAt) {
    entries.push({ ...base, ...priced, type: 'delivery_confirmed', at: order.deliveryConfirmedAt, by: 'customer' });
  } else if (order.status === 'completed' && order.completedAt) {
    entries.push({ ...base, ...priced, type: 'order_completed', at: order.completedAt, by: order.completedBy || 'driver' });
  }
  if (order.status === 'cancelled') {
    // Who cancelled and when were never stored before the log.
    entries.push({
      ...base,
      ...priced,
      type: 'order_cancelled',
      at: order.completionRequestedAt || order.fulfillingAt || order.acceptedAt || order.createdAt,
      by: null,
      timeUnknown: true,
    });
  }
  if (order.status === 'expired') {
    entries.push({
      ...base,
      providerId: null,
      type: 'order_expired',
      at: order.offerSuspendedUntil || order.createdAt,
      by: 'system',
      timeUnknown: !order.offerSuspendedUntil,
    });
  }
  return entries;
}

async function driverMoneyRecords(driverId) {
  const [payments, actions, codes] = await Promise.all([
    CommissionPayment.find({ driverId }).lean(),
    CommissionAction.find({ driverId }).lean(),
    PaymentCode.find({ driverId }).select('amount createdAt expiresAt usedAt cancelledAt').lean(),
  ]);
  const entries = [];
  for (const payment of payments) {
    entries.push({
      type: 'commission_paid',
      at: payment.paidAt,
      // Paid by the driver with an app code, in full or in part.
      by: ['driver_code', 'driver_code_partial'].includes(payment.method) ? 'driver' : 'admin',
      providerId: driverId,
      amount: payment.amount,
      refId: payment._id,
      reason: payment.method,
      ...(payment.payVia ? { note: payText(payment) } : {}),
      source: 'record',
    });
  }
  for (const action of actions) {
    if (action.type === 'reset') {
      entries.push({
        type: 'commission_reset',
        at: action.at,
        by: 'admin',
        providerId: driverId,
        amount: action.amount,
        refId: action._id,
        meta: { orders: action.orders?.length || 0 },
        source: 'record',
      });
    }
    if (action.undoneAt) {
      entries.push({
        type: 'commission_undone',
        at: action.undoneAt,
        by: 'admin',
        providerId: driverId,
        amount: action.amount,
        refId: action._id,
        reason: action.type,
        source: 'record',
      });
    }
  }
  for (const code of codes) {
    entries.push({
      type: 'payment_code_generated',
      at: code.createdAt,
      by: 'admin',
      providerId: driverId,
      amount: code.amount,
      refId: code._id,
      meta: { expiresAt: code.expiresAt, usedAt: code.usedAt, cancelledAt: code.cancelledAt },
      source: 'record',
    });
  }
  return entries;
}

async function rebuiltEntries(role, userId) {
  if (role === 'provider') {
    const [offers, rejections, assigned] = await Promise.all([
      Offer.find({ providerId: userId }).lean(),
      RejectedOrder.find({ providerId: userId }).lean(),
      Order.find({ providerId: userId }).lean(),
    ]);
    const orderIds = new Set([
      ...offers.map((offer) => idString(offer.orderId)),
      ...rejections.map((rejection) => idString(rejection.orderId)),
    ]);
    for (const order of assigned) orderIds.delete(idString(order._id));
    const others = orderIds.size > 0
      ? await Order.find({ _id: { $in: [...orderIds] } }).lean()
      : [];
    const orders = new Map([...assigned, ...others].map((order) => [idString(order._id), order]));
    const entries = [];
    for (const order of orders.values()) {
      const own = idString(order.providerId) === idString(userId);
      for (const entry of orderEntries(order)) {
        // The order's own steps concern this driver only once assigned to
        // them; its creation is shown so the order has a starting point.
        // That one is the customer's log entry, so a driver always gets it
        // from the order itself: exact, not "rebuilt".
        if (entry.type === 'order_created') entries.push({ ...entry, providerId: null, source: 'order' });
        else if (own) entries.push({ ...entry, providerId: entry.providerId || null });
      }
    }
    for (const offer of offers) entries.push(...offerEntries(offer, orders.get(idString(offer.orderId))));
    for (const rejection of rejections) {
      // The team took him off it: the log says so ('driver_removed_by_team').
      if (rejection.reason === 'released_by_team') continue;
      const order = orders.get(idString(rejection.orderId));
      entries.push({
        type: rejection.reason === 'offer_expired' ? 'offer_expired' : 'order_rejected_by_driver',
        at: rejection.createdAt,
        by: rejection.reason === 'offer_expired' ? 'system' : 'driver',
        orderId: rejection.orderId,
        customerId: order?.customerId,
        providerId: userId,
        source: 'record',
      });
    }
    entries.push(...await driverMoneyRecords(userId));
    return { entries, orders };
  }

  const orders = await Order.find({ customerId: userId }).lean();
  const byId = new Map(orders.map((order) => [idString(order._id), order]));
  const offers = orders.length > 0
    ? await Offer.find({ orderId: { $in: orders.map((order) => order._id) } }).lean()
    : [];
  const entries = [];
  for (const order of orders) entries.push(...orderEntries(order));
  for (const offer of offers) entries.push(...offerEntries(offer, byId.get(idString(offer.orderId))));
  return { entries, orders: byId };
}

// ---------------------------------------------------------------------------
// The statement.
// ---------------------------------------------------------------------------

/**
 * All movements of the account (logged and rebuilt), oldest first. A rebuilt
 * movement is dropped when the log already has the same one.
 */
async function accountEntries(user) {
  const role = user.role === 'provider' ? 'provider' : 'customer';
  const field = role === 'provider' ? 'providerId' : 'customerId';
  const logged = await AccountActivity.find({ [field]: user._id }).sort({ at: 1, _id: 1 }).lean();
  const rebuilt = await rebuiltEntries(role, user._id);

  // For a driver, only movements that concern them (the log stores the
  // customer on driver movements too, and the other way round).
  const mine = (entry) => role !== 'provider' || !entry.providerId
    || idString(entry.providerId) === idString(user._id);

  const loggedKeys = new Set(logged.map(entryKey));
  const seen = new Set();
  const entries = logged.map((entry) => ({ ...entry, source: 'log' }));
  for (const entry of rebuilt.entries) {
    if (!entry.at || !mine(entry)) continue;
    const key = entryKey(entry);
    if (loggedKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    entries.push(entry);
  }
  entries.sort((a, b) => new Date(a.at) - new Date(b.at));
  return {
    role,
    entries: role === 'provider' ? entries : collapseReceived(entries),
    orders: rebuilt.orders,
  };
}

/**
 * On a customer's statement, one line per sending of an order ("reached 12
 * drivers") instead of one per driver.
 */
function collapseReceived(entries) {
  const result = [];
  const groups = new Map();
  for (const entry of entries) {
    if (entry.type !== 'order_received') {
      result.push(entry);
      continue;
    }
    const second = Math.floor(new Date(entry.at).getTime() / 1000);
    const key = `${idString(entry.orderId)}|${second}`;
    if (groups.has(key)) {
      groups.get(key).meta.count += 1;
      continue;
    }
    const grouped = { ...entry, providerId: null, meta: { count: 1 } };
    groups.set(key, grouped);
    result.push(grouped);
  }
  return result;
}

async function namesFor(ids) {
  const unique = [...new Set(ids.filter(Boolean).map(idString))]
    .filter((id) => mongoose.isValidObjectId(id));
  if (unique.length === 0) return new Map();
  const users = await User.find({ _id: { $in: unique } })
    .select('fullName name publicId role')
    .lean();
  return new Map(users.map((user) => [idString(user._id), {
    name: user.fullName || user.name || '',
    publicId: user.publicId || '',
    role: user.role,
  }]));
}

function entryView(entry, perspective, names, payments, hisOrder) {
  // Another governorate's order, for a staff member of some of them: the line
  // and its money stay, without its people and words (services/placeScope.js).
  const elsewhere = Boolean(entry.orderId) && !hisOrder(entry.orderId);
  const labels = TYPE_LABELS[entry.type] || {};
  const otherId = perspective === 'driver' ? entry.customerId : entry.providerId;
  const other = otherId ? names.get(idString(otherId)) : null;
  const details = [];
  if (entry.reason && REASON_LABELS[entry.reason]) {
    // It was 15 minutes until the owner could choose (services/orderTimes.js).
    const within = entry.reason === 'auto_confirmed' ? ` خلال ${minutesText(entry.meta?.waitedMinutes || 15)}` : '';
    details.push(`${REASON_LABELS[entry.reason]}${within}`);
  }
  if (entry.type === 'commission_paid' && PAYMENT_METHOD_LABELS[entry.reason]) {
    details.push(PAYMENT_METHOD_LABELS[entry.reason]);
  }
  if (entry.type === 'commission_paid' && entry.refId && !payments.has(idString(entry.refId))) {
    details.push('تم التراجع عن هذه الدفعة');
  }
  if (entry.type === 'commission_undone') {
    details.push(entry.reason === 'reset' ? 'تراجع عن تصفير' : 'تراجع عن دفعة');
  }
  if (entry.type === 'order_received' && entry.meta?.count) details.push(`عدد السائقين: ${entry.meta.count}`);
  if (entry.meta?.chosenPrice) details.push(`السعر المختار: ${round2(entry.meta.chosenPrice).toFixed(2)} ₪`);
  if (entry.type === 'commission_reset' && entry.meta?.orders) details.push(`عدد الطلبات: ${entry.meta.orders}`);
  if (entry.type === 'commission_adjusted' && entry.meta) {
    details.push(`من ${round2(entry.meta.from).toFixed(2)} إلى ${round2(entry.meta.to).toFixed(2)} ₪`);
  }
  if (entry.type === 'store_order_refused' && entry.meta?.count) {
    details.push(`المخالفة رقم ${entry.meta.count}`);
  }
  if (entry.type === 'account_status_changed' && entry.meta) {
    details.push(`${entry.meta.from || '—'} ← ${entry.meta.to || '—'}`);
    if (entry.meta.reason) details.push(`السبب: ${entry.meta.reason}`);
  }
  if (entry.estimatedTime) details.push(`الوقت المقدّر: ${entry.estimatedTime} دقيقة`);
  if (entry.note && !elsewhere) details.push(entry.note);
  if (entry.undoneAt) details.push('تراجعت الإدارة عنه بعدها');
  if (entry.timeUnknown) details.push('الوقت الدقيق غير مسجل');
  if (entry.type === 'order_cancelled' && !entry.by) details.push('الجهة الملغية غير مسجلة (قبل بدء السجل)');
  if (entry.type === 'offer_expired' && entry.source === 'record') details.push('السعر غير مسجل (قبل بدء السجل)');

  return {
    at: entry.at,
    type: entry.type,
    label: labels[perspective] || labels.driver || labels.customer || entry.type,
    by: entry.by ? ACTOR_LABELS[entry.by] || entry.by : 'غير مسجل',
    orderId: idString(entry.orderId),
    orderNumber: shortOrderNumber(entry.orderId),
    other: elsewhere ? NOT_HIS.order : other
      ? `${other.name}${other.publicId ? ` (${other.publicId})` : ''}`
      : (otherId ? 'حساب محذوف' : ''),
    amount: entry.amount === null || entry.amount === undefined ? null : round2(entry.amount),
    commission: entry.commission === null || entry.commission === undefined ? null : round2(entry.commission),
    details: details.join(' · '),
    rebuilt: entry.source === 'record',
  };
}

/** Without the ends the team took back (services/orderUndo.js). */
function countOf(entries, type) {
  return entries.filter((entry) => entry.type === type && !entry.undoneAt).length;
}

/**
 * The driver's activity totals over [entries] (already limited to a period):
 * the numbers an invoice and a statement show.
 */
function driverActivitySummary(entries, driverId) {
  const own = (entry) => idString(entry.providerId) === idString(driverId);
  const list = entries.filter(own);
  return {
    received: countOf(list, 'order_received'),
    offersSent: countOf(list, 'offer_sent'),
    accepted: countOf(list, 'offer_accepted'),
    notSelected: countOf(list, 'offer_not_selected'),
    offersExpired: countOf(list, 'offer_expired'),
    offersWithdrawn: countOf(list, 'offer_withdrawn'),
    offersCancelled: countOf(list, 'offer_cancelled') + countOf(list, 'offer_rejected_by_admin'),
    rejectedByDriver: countOf(list, 'order_rejected_by_driver'),
    revoked: countOf(list, 'acceptance_revoked'),
    completed: countOf(list, 'delivery_confirmed') + countOf(list, 'order_completed'),
    cancelledAfterAcceptance: countOf(list.filter((entry) => entry.providerId), 'order_cancelled'),
  };
}

function customerActivitySummary(entries) {
  const cancelled = entries.filter((entry) => entry.type === 'order_cancelled' && !entry.undoneAt);
  return {
    ordersCreated: countOf(entries, 'order_created'),
    offersReceived: countOf(entries, 'offer_sent'),
    accepted: countOf(entries, 'offer_accepted'),
    revoked: countOf(entries, 'acceptance_revoked'),
    completed: countOf(entries, 'delivery_confirmed') + countOf(entries, 'order_completed'),
    cancelledByCustomer: cancelled.filter((entry) => entry.by === 'customer').length,
    cancelledByAdmin: cancelled.filter((entry) => entry.by === 'admin').length,
    cancelledUnknown: cancelled.filter((entry) => !entry.by).length,
    expired: countOf(entries, 'order_expired'),
  };
}

/**
 * Orders a driver worked in the period, counted the way the platform
 * commission is (on acceptance), with their money.
 */
function driverOrdersMoney(orders, driverId, range) {
  const worked = [...orders.values()].filter((order) =>
    idString(order.providerId) === idString(driverId)
    && ['accepted', 'fulfilling', 'completed'].includes(order.status)
    && inRange(commissionDueAt(order), range));
  const gross = round2(worked.reduce((sum, order) => sum + (Number(order.price) || 0), 0));
  const commission = round2(worked.reduce((sum, order) => sum + (Number(order.platformCommission) || 0), 0));
  return {
    orders: worked.sort((a, b) => new Date(commissionDueAt(a)) - new Date(commissionDueAt(b))),
    gross,
    commission,
    net: round2(gross - commission),
  };
}

function orderView(order) {
  if (!order) return null;
  return {
    orderId: idString(order._id),
    orderNumber: shortOrderNumber(order._id),
    type: ORDER_TYPE_LABELS[order.type] || order.type || '',
    description: String(order.description || '').slice(0, 300),
    area: order.area || '',
    governorate: order.governorate || '',
    status: ORDER_STATUS_LABELS[order.status] || order.status || '',
    statusKey: order.status,
    createdAt: order.createdAt,
    acceptedAt: order.acceptedAt,
    completedAt: order.completedAt,
    price: order.providerId ? round2(order.price) : null,
    commission: order.providerId ? round2(order.platformCommission) : null,
    providerId: idString(order.providerId),
    customerId: idString(order.customerId),
  };
}

function accountView(user) {
  return {
    id: idString(user._id),
    role: user.role === 'provider' ? 'driver' : 'customer',
    name: user.fullName || user.name || '',
    publicId: user.publicId || user.userId || '',
    phone: primaryPhoneOf(user),
    email: user.email || '',
    governorate: user.governorate || '',
    area: user.area || '',
    createdAt: user.createdAt || null,
  };
}

/**
 * The statement of [user] for [range] ({ from, to }: Dates or null).
 */
async function buildStatement(user, range = {}) {
  const { role, entries, orders } = await accountEntries(user);
  const perspective = role === 'provider' ? 'driver' : 'customer';
  const period = entries.filter((entry) => inRange(entry.at, range));
  const logStartedAt = await activityLogStartedAt();

  const ids = [];
  for (const entry of period) ids.push(entry.customerId, entry.providerId);
  const names = await namesFor(ids);
  const hisOrder = await hisHere('order', period.map((entry) => entry.orderId));
  const payments = role === 'provider'
    ? new Set((await CommissionPayment.find({ driverId: user._id }).select('_id').lean()).map((p) => idString(p._id)))
    : new Set();

  // Orders, each with its movements; then the money movements.
  const blocks = new Map();
  const financial = [];
  for (const entry of period) {
    const view = entryView(entry, perspective, names, payments, hisOrder);
    if (!entry.orderId || FINANCIAL_TYPES.has(entry.type)) {
      financial.push(view);
      continue;
    }
    const key = idString(entry.orderId);
    if (!blocks.has(key)) {
      const order = orderView(orders.get(key)) || { orderId: key, orderNumber: shortOrderNumber(key) };
      blocks.set(key, { order: hisOrder(key) ? order : { ...order, description: '' }, entries: [] });
    }
    blocks.get(key).entries.push(view);
  }

  const result = {
    account: accountView(user),
    perspective,
    range: { from: range.from || null, to: range.to || null },
    generatedAt: new Date(),
    logStartedAt,
    // The period starts before the log: some movements were rebuilt.
    partial: !logStartedAt || !range.from || range.from < logStartedAt,
    orders: [...blocks.values()],
    financial,
    entries: period.map((entry) => entryView(entry, perspective, names, payments, hisOrder)),
  };

  if (role === 'provider') {
    const money = driverOrdersMoney(orders, user._id, range);
    const paid = round2((await CommissionPayment.find({ driverId: user._id }).lean())
      .filter((payment) => inRange(payment.paidAt, range))
      .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0));
    const current = splitCommission(
      await Order.find({ providerId: user._id, status: { $in: ['accepted', 'fulfilling', 'completed'] } })
        .select('platformCommission acceptedAt commissionBookedAt completedAt createdAt')
        .lean(),
      user,
    );
    const invoices = await DriverInvoice.find({ driverId: user._id })
      .sort({ issuedAt: -1 })
      .select('number code issuedAt paidAmount voidedAt periodFrom periodTo')
      .lean();
    result.summary = driverActivitySummary(period, user._id);
    result.money = {
      gross: money.gross,
      commission: money.commission,
      net: money.net,
      paid,
      currentDue: current.unpaid,
    };
    result.invoices = invoices
      .filter((invoice) => inRange(invoice.issuedAt, range))
      .map((invoice) => ({
        id: idString(invoice._id),
        code: invoice.code,
        issuedAt: invoice.issuedAt,
        paidAmount: round2(invoice.paidAmount),
        voided: Boolean(invoice.voidedAt),
      }));
  } else {
    const spent = [...orders.values()].filter((order) =>
      order.status === 'completed' && inRange(order.completedAt || order.acceptedAt, range));
    result.summary = customerActivitySummary(period);
    result.money = {
      spent: round2(spent.reduce((sum, order) => sum + (Number(order.price) || 0), 0)),
      completedOrders: spent.length,
    };
  }
  return result;
}

module.exports = {
  ORDER_TYPE_LABELS,
  TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  accountEntries,
  activityLogStartedAt,
  buildStatement,
  driverActivitySummary,
  driverOrdersMoney,
  inRange,
  orderView,
  accountView,
  shortOrderNumber,
  round2,
};
