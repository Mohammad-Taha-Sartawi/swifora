// What happened on an order and when, oldest first: for the dashboard's
// order window, and for a report's incident file (services/reportIncident.js),
// which tells the same story of the order the report is about.
const User = require('../models/User');
const AccountActivity = require('../models/AccountActivity');
const DeliveryReturn = require('../models/DeliveryReturn');
const Report = require('../models/Report');
const { DELIVERY_CODE_LOCK_MS } = require('./deliveryCode');
const { HANDOVER_LOCK_MS } = require('./storeHandover');
const { CUSTOMER_CANCEL_REASONS } = require('./orderLifecycle');
const { formatTime } = require('./displayTime');
const { EDIT_LABELS } = require('./orderEdit');
const { isPickup, isStoreDelivery, storeDeliveryFeeOf } = require('./storePickup');

const RETURN_REASONS = Object.freeze({
  customer_unreachable: 'الزبون لا يرد',
  customer_refused: 'الزبون رفض الاستلام',
  item_unavailable: 'الغرض غير متوفر',
  vehicle_breakdown: 'عطل في المركبة',
  other: 'سبب آخر',
});
const CANCELLED_BY = Object.freeze({ customer: 'الزبون', admin: 'فريق سويفورا', store: 'المتجر' });
// Two records of the same moment are not written in the same millisecond.
const SAME_MOMENT_MS = 5 * 1000;

const shortText = (text, max = 120) => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};
/** Who made a delivery order: a customer, or a store for itself (services/storeRequester.js). */
const makerOf = (order) => (order?.byStore ? 'المتجر' : 'الزبون');
const shekels = (value) => `${Math.round(Number(value) * 100) / 100} ₪`;
const withName = (label, name) => (name ? `${label} ${name}` : label);
const lockStart = (lockedUntil, lockMs) => (lockedUntil ? new Date(new Date(lockedUntil).getTime() - lockMs) : null);

/** The steps stored on a delivery order: [{ at, text, kind }]. */
function orderMoments(order, { customer = '', driver = '' } = {}) {
  const moments = [];
  const add = (at, text, kind = 'order') => { if (at) moments.push({ at, text, kind }); };
  const maker = makerOf(order);
  const name = order.byStore ? `«${order.byStore.name}»` : customer;
  const cancelledBy = order.cancelledBy === 'customer' ? maker : CANCELLED_BY[order.cancelledBy];
  add(order.createdAt, `أرسل ${withName(maker, name)} الطلب`);
  if (order.sentToDriversAt && order.createdAt
    && new Date(order.sentToDriversAt) - new Date(order.createdAt) > 60 * 1000) {
    add(order.sentToDriversAt, 'انبعت الطلب للسائقين من جديد');
  }
  add(order.acceptedAt, `انقبل عرض السائق${driver ? ` ${driver}` : ''}${order.price ? ` بسعر ${order.price} ₪` : ''}`);
  add(order.fulfillingAt, 'استلم السائق الطلب وبلّش التوصيل');
  add(order.completionRequestedAt, `طلب السائق من ${maker} تأكيد الاستلام`);
  add(order.deliveryConfirmedAt, `أكّد ${maker} الاستلام`);
  add(order.deliveryRejectedAt, `رفض ${maker} تأكيد الاستلام`);
  add(order.completedAt, 'اكتمل الطلب');
  add(order.cancelledAt, `انلغى الطلب${cancelledBy ? ` من ${cancelledBy}` : ''}${order.cancelReason ? ` (السبب: ${order.cancelReason})` : ''}`);
  return moments;
}

/** The times a driver said he cannot deliver it. */
async function returnMoments(orderId, nameOf) {
  const returns = await DeliveryReturn.find({ orderId }).sort({ createdAt: 1 }).lean();
  return returns.map((item) => ({
    at: item.createdAt,
    text: `أبلغ السائق${nameOf(item.providerId) ? ` ${nameOf(item.providerId)}` : ''} إنه ما بقدر ${item.stage === 'after_start' ? 'يكمّل التوصيل' : 'ياخد الطلب'} (السبب: ${RETURN_REASONS[item.reason] || item.reason}${item.reasonNote ? ` — «${shortText(item.reasonNote)}»` : ''})`,
    kind: 'problem',
  }));
}

/** Who complained, in a report the team opened for somebody without an account. */
const teamReporter = (report) => (report.madeByTeam && !report.reporterId ? report.reporter : '');

/** Every report about the order. */
function reportsOf(orderId) {
  return Report.find({ $or: [{ orderId }, { content: { $regex: String(orderId) } }] })
    .select('reportId category reporterId reporter madeByTeam createdAt content').lean();
}

/** Codes, the delivery photo and the customer's own edit, from the order. */
function extraMoments(order) {
  const moments = [];
  const add = (at, text, kind = 'order') => { if (at) moments.push({ at, text, kind }); };
  const maker = makerOf(order);
  add(order.contentEditedAt, `عدّل ${maker} الطلب`);
  add(order.deliveryPhotoAt, 'حط السائق صورة التسليم');
  add(order.deliveryCodeConfirmedAt, 'كتب السائق رمز الاستلام الصحيح');
  if (order.deliveryCodeLockedUntil) {
    add(
      lockStart(order.deliveryCodeLockedUntil, DELIVERY_CODE_LOCK_MS),
      `انكتب رمز الاستلام غلط كذا مرة، وتوقّفت كتابته لحد ${formatTime(order.deliveryCodeLockedUntil)}`,
      'problem',
    );
  }
  if (order.deliveredWithoutCode === true) {
    add(order.completionRequestedAt || order.completedAt, `قال السائق إنه ${maker} ما معه رمز الاستلام`, 'problem');
  }
  add(order.unconfirmedAlertAt, `${maker} ما أكّد الاستلام، وانبعت تنبيه للفريق`, 'problem');
  return moments;
}

/** The steps stored on a store's order (its own part, and the hand-over). */
function storeOrderMoments(storeOrder, { customer = '', store = '', sentWiderByItself = false } = {}) {
  const moments = [];
  const add = (at, text, kind = 'order', type = undefined) => { if (at) moments.push({ at, text, kind, type }); };
  const from = CANCELLED_BY[storeOrder.cancelledBy];
  // «بوصّلها أنا»: the store takes it to the customer, with no driver.
  const own = isStoreDelivery(storeOrder);
  add(storeOrder.createdAt, `${withName('بعت الزبون', customer)} الطلب ${store ? `لمتجر ${store}` : 'للمتجر'}`);
  add(storeOrder.customerEditedAt, 'عدّل الزبون الطلبية قبل جواب المتجر');
  add(storeOrder.editedAt, 'عدّل المتجر الأصناف');
  if (storeOrder.pricedAt) add(storeOrder.pricedAt, `سعّر المتجر الطلبية${storeOrder.goodsPrice != null ? ` (السعر هلأ ${shekels(storeOrder.goodsPrice)})` : ''}${own ? `، وبيوصّلها بنفسه بـ${shekels(storeDeliveryFeeOf(storeOrder))}` : ''}`, 'order', 'store_accepted');
  add(storeOrder.agreedAt, 'صار الاتفاق على السعر وبلّش المتجر يجهّز');
  add(storeOrder.readyAt, (isPickup(storeOrder) && 'الطلبية جاهزة ليستلمها الزبون من المحل')
    || (own && 'جهّز المتجر الطلبية وطلع يوصّلها بنفسه')
    || 'جهّز المتجر الطلبية وانبعتت للسائقين', 'order', 'store_ready');
  if (sentWiderByItself) add(storeOrder.noDriverAlertAt, 'ما وصل عرض من سائق، فانبعتت لحالها لكل سائقين المحافظة');
  if (storeOrder.handoverLockedUntil) {
    add(
      lockStart(storeOrder.handoverLockedUntil, HANDOVER_LOCK_MS),
      `كتب السائق رمز المتجر غلط كذا مرة، وتوقّفت كتابته لحد ${formatTime(storeOrder.handoverLockedUntil)}`,
      'problem',
    );
  }
  if (!storeOrder.orderId) add(storeOrder.pickedUpAt, 'انسلّمت الطلبية');
  add(storeOrder.handedOverAt, own ? 'وصّل المتجر الطلبية للزبون' : 'استلم الزبون طلبيته من المحل');
  add(storeOrder.noShowAt, own ? 'سجّل المتجر إنه الزبون ما استلم الطلبية' : 'سجّل المتجر إنه الزبون ما إجا', 'problem');
  add(storeOrder.returnStartedAt, 'السائق راجع بالبضاعة للمتجر', 'problem');
  add(storeOrder.returnedAt, 'رجعت البضاعة للمتجر');
  add(storeOrder.returnRefusedAt, 'رفض المتجر يرجّع البضاعة، وضلت مع السائق', 'problem');
  add(storeOrder.refusedAt, `رفض المتجر الطلبية${storeOrder.refuseReason ? ` (السبب: ${storeOrder.refuseReason})` : ''}`, 'order', 'store_refused');
  if (!storeOrder.noShowAt) {
    add(storeOrder.cancelledAt, `انلغت الطلبية${from ? ` من ${from}` : ''}${storeOrder.cancelReason ? ` (السبب: ${storeOrder.cancelReason})` : ''}`);
  }
  if (storeOrder.deliveryCancelReason) {
    add(storeOrder.deliveryCancelledAt, `سبب إلغاء الزبون بعد التجهيز: ${CUSTOMER_CANCEL_REASONS[storeOrder.deliveryCancelReason] || storeOrder.deliveryCancelReason}`);
  }
  add(storeOrder.expiredAt, storeOrder.expiredWaitingFor === 'customer'
    ? 'ما وافق الزبون على السعر بالوقت، فانتهت الطلبية'
    : 'ما جاوب المتجر بالوقت، فانتهت الطلبية');
  return moments;
}

/** The order's code an event is about: orderCodes.js loads the order flow, so late. */
const codeName = (event) => require('./orderCodes').CODES[event.code]?.name || 'رمز';
// Where an undone order went back to.
const UNDONE_TO = Object.freeze({
  pending: 'ينتظر سائق', accepted: 'مقبول', fulfilling: 'بالطريق', priced: 'ينتظر جواب الزبون على السعر', preparing: 'قيد التحضير', ready: 'جاهز للاستلام',
});
// «بوصّلها أنا»: ready is on its way with the store.
const undoneTo = (to, ownDelivery) => (ownDelivery && to === 'ready' ? 'بالطريق مع المتجر' : UNDONE_TO[to] || '');

const LOGGED = Object.freeze([
  'order_received', 'order_resent', 'order_expired', 'offer_sent', 'offer_withdrawn', 'offer_expired',
  'offer_accepted', 'offer_cancelled', 'offer_rejected_by_admin', 'order_rejected_by_driver',
  'acceptance_revoked', 'store_order_refused',
]);

/** The offers and what became of them, from the account activity log. */
function loggedMoments(rows, nameOf, maker) {
  const moments = [];
  const received = new Map();
  for (const row of rows) {
    const driver = withName('السائق', nameOf(row.providerId));
    const price = row.amount ? ` (${shekels(row.amount)})` : '';
    const add = (text, kind = 'order') => moments.push({ at: row.at, text, kind, type: row.type });
    if (row.type === 'order_received') {
      // One sending is logged with one time, whatever the drivers it reached.
      const sending = new Date(row.at).getTime();
      const group = received.get(sending) || { at: row.at, count: 0 };
      group.count += 1;
      received.set(sending, group);
    } else if (row.type === 'offer_sent') {
      if (row.by === 'driver') add(`وصل عرض من ${driver}${price}`);
    } else if (row.type === 'offer_withdrawn') add(`سحب ${driver} عرضه${price}`);
    else if (row.type === 'offer_expired') add(`خلص وقت عرض ${driver}${price}`);
    else if (row.type === 'offer_accepted') add(`قبل ${maker} عرض ${driver}${price}`);
    else if (row.type === 'offer_cancelled') add(`انلغى عرض ${driver}${price}${row.reason === 'provider_unavailable' ? ' لأنه أخد طلب ثاني' : ''}`);
    else if (row.type === 'offer_rejected_by_admin') add(`رفض فريق سويفورا عرض ${driver}${price}`, 'team');
    else if (row.type === 'order_rejected_by_driver') add(`رفض ${driver} الطلب`);
    else if (row.type === 'acceptance_revoked') add(`لغى ${maker} قبول عرض ${driver}${price}`);
    else if (row.type === 'order_resent') add(row.by === 'admin' ? 'بعت فريق سويفورا الطلب للسائقين من جديد' : `بعت ${maker} الطلب للسائقين من جديد`, row.by === 'admin' ? 'team' : 'order');
    else if (row.type === 'order_expired') add(row.by === 'admin' ? 'أنهى فريق سويفورا انتظار الطلب' : 'انتهت مدة الطلب بدون سائق');
    else if (row.type === 'store_order_refused') add('انسجّلت على الزبون مخالفة رفض طلبية متجر', 'problem');
  }
  for (const { at, count } of received.values()) {
    moments.push({ at, text: `وصل الطلب للسائقين (عددهم ${count})`, kind: 'order', type: 'order_received' });
  }
  return moments;
}

/** One edited field: what it was and what it became. */
function changeText({ field, from, to }) {
  return `${EDIT_LABELS[field] || field}: من «${shortText(from) || 'فاضي'}» إلى «${shortText(to) || 'فاضي'}»`;
}

/**
 * What the team did on it (models/OrderEvent.js). [withValues]: an edit with
 * what each field was and became, which may be a number or an address; without
 * them, the names of the fields alone. [ownDelivery]: the store delivers it.
 */
function eventMoment(event, nameOf, { withValues = true, ownDelivery = false } = {}) {
  const who = event.adminName ? `فريق سويفورا (${event.adminName})` : 'فريق سويفورا';
  const driver = withName('السائق', nameOf(event.providerId));
  const reason = event.reason ? ` (السبب: ${event.reason})` : '';
  const text = {
    driver_removed: () => `شال ${who} ${driver} عن الطلب${reason}`,
    driver_assigned: () => (event.previousProviderId
      ? `بدّل ${who} ${withName('السائق', nameOf(event.previousProviderId))} وعيّن ${driver} بسعر ${shekels(event.price)}${reason}`
      : `عيّن ${who} ${driver} بسعر ${shekels(event.price)}${reason}`),
    edited: () => `عدّل ${who} الطلب. ${event.changes.map((change) => (withValues ? changeText(change) : EDIT_LABELS[change.field] || change.field)).join('، ')}`,
    widened: () => `بعت ${who} الطلب لكل سائقين المحافظة`,
    store_accepted: () => `قبل ${who} الطلبية بدل المتجر بثمن بضاعة ${shekels(event.price)}`,
    store_refused: () => `رفض ${who} الطلبية بدل المتجر${reason}`,
    store_ready: () => `كبس ${who} «جاهز» بدل المتجر`,
    code_unlocked: () => `انقفل ${codeName(event)} من كثر المحاولات الغلط، وفتحه ${who}`,
    code_renewed: () => `بعت ${who} ${codeName(event)} جديد، والقديم ما عاد يزبط`,
    message_removed: () => `حذف ${who} رسالة من محادثة الطلب${reason}`,
    undone: () => `تراجع ${who} عن ${event.undone === 'completed' ? 'اكتمال' : 'إلغاء'} الطلب${event.undoneTo ? `، ورجع ${undoneTo(event.undoneTo, ownDelivery)}${event.providerId ? ` مع ${driver}` : ''}` : ''}${reason}`,
  }[event.type];
  return { at: event.at, text: text(), kind: 'team', type: event.type };
}

/** The end an undo took back, where it happened: the order itself forgot it. */
function endedMoments(event, maker = 'الزبون') {
  if (event.type !== 'undone' || !event.ended?.at) return [];
  const { at, by, reason } = event.ended;
  if (event.undone === 'completed') return [{ at, text: 'اكتمل الطلب', kind: 'order' }];
  const who = by === 'customer' ? maker : CANCELLED_BY[by];
  return [{ at, text: `${event.kind === 'storeOrder' ? 'انلغت الطلبية' : 'انلغى الطلب'}${who ? ` من ${who}` : ''}${reason ? ` (السبب: ${reason})` : ''}`, kind: 'order' }];
}

function priceMoments(changes) {
  return changes.flatMap((change) => {
    const by = change.by === 'store' ? 'المتجر' : 'السائق';
    const prices = `من ${shekels(change.oldPrice)} إلى ${shekels(change.newPrice)}${change.note ? ` («${shortText(change.note)}»)` : ''}`;
    if (!change.askedAt) return [];
    const asked = { at: change.askedAt, kind: 'price', text: `${change.answer === 'direct' ? 'غيّر' : 'طلب'} ${by} ${change.answer === 'direct' ? 'السعر' : 'تغيير السعر'} ${prices}` };
    return change.answeredAt ? [asked, { at: change.answeredAt, kind: 'price', text: `تغيير السعر إلى ${shekels(change.newPrice)}: ${change.answerText}` }] : [asked];
  });
}

const near = (a, b) => Math.abs(new Date(a) - new Date(b)) < SAME_MOMENT_MS;

/** [moments] without the lines another record of the same step already tells. */
function withoutRepeats(moments, order, events) {
  const assigned = events.filter((event) => event.type === 'driver_assigned');
  const resent = moments.filter((moment) => ['order_resent', 'acceptance_revoked', 'driver_removed', 'driver_assigned'].includes(moment.type));
  return moments.filter((moment) => {
    // The store's step the team did for it: told once, with who did it.
    if (moment.kind !== 'team' && events.some((event) => event.type === moment.type && near(event.at, moment.at))) return false;
    const acceptance = moment.type === 'offer_accepted' || (moment.at === order?.acceptedAt && !moment.type);
    if (acceptance && assigned.some((event) => near(event.at, moment.at))) return false;
    // The acceptance still in force is told from the order itself.
    if (moment.type === 'offer_accepted' && order?.acceptedAt && near(order.acceptedAt, moment.at)) return false;
    if (moment.at === order?.sentToDriversAt && !moment.type) return !resent.some((other) => near(other.at, moment.at));
    return true;
  });
}

/** Map<id, "name (ID)"> of the accounts the lines name. */
async function namesOf(ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const users = await User.find({ _id: { $in: unique } }).select('fullName publicId').lean();
  return new Map(users.map((user) => [
    String(user._id),
    [user.fullName, user.publicId && `(${user.publicId})`].filter(Boolean).join(' '),
  ]));
}

/**
 * The whole story of an order: [order] (a delivery), [storeOrder] (a
 * store's), or both. [events]: the team's (orderEvents.eventsOf);
 * [editsElsewhere]: the edits kept on a delivery that is not this staff
 * member's: told without their values;
 * [priceChanges]: orderPriceHistory.priceChangesOf of both;
 * [withReports]: for staff who may open the reports.
 */
async function orderTimeline({ order = null, storeOrder = null, storeName = '', events = [], editsElsewhere = [], priceChanges = [], withReports = false }) {
  const [logged, reports] = order ? await Promise.all([
    AccountActivity.find({ orderId: order._id, type: { $in: LOGGED } })
      .sort({ at: 1 }).select('type at by reason amount providerId').lean(),
    withReports ? reportsOf(order._id) : [],
  ]) : [[], []];
  const names = await namesOf([
    (order || storeOrder).customerId,
    order?.providerId,
    ...logged.filter((row) => row.type !== 'order_received').map((row) => row.providerId),
    ...events.flatMap((event) => [event.providerId, event.previousProviderId]),
    ...reports.map((report) => report.reporterId),
  ]);
  const nameOf = (id) => names.get(String(id || '')) || '';
  const customer = nameOf((order || storeOrder).customerId);

  const moments = [
    ...(storeOrder ? storeOrderMoments(storeOrder, {
      customer,
      store: storeName,
      sentWiderByItself: order?.sentWider === true && !events.some((event) => event.type === 'widened'),
    }) : []),
    // A store's order was sent by the customer once, to the store.
    ...(order ? orderMoments(order, { customer, driver: nameOf(order.providerId) }).slice(storeOrder ? 1 : 0) : []),
    ...(order ? extraMoments(order) : []),
    ...(order ? await returnMoments(order._id, nameOf) : []),
    ...loggedMoments(logged, nameOf, makerOf(order)),
    ...events.flatMap((event) => [...endedMoments(event, makerOf(order)), eventMoment(event, nameOf, { ownDelivery: isStoreDelivery(storeOrder) })]),
    ...editsElsewhere.map((event) => eventMoment(event, nameOf, { withValues: false })),
    ...priceMoments(priceChanges),
    ...reports.map((report) => ({
      at: report.createdAt,
      text: `بلاغ «${report.category}»${nameOf(report.reporterId) || teamReporter(report) ? ` من ${nameOf(report.reporterId) || teamReporter(report)}` : ''}`,
      kind: 'report',
    })),
  ];
  return withoutRepeats(moments, order, events)
    .map(({ at, text, kind }) => ({ at, text, kind }))
    .sort((a, b) => new Date(a.at) - new Date(b.at));
}

module.exports = { endedMoments, eventMoment, makerOf, orderMoments, orderTimeline, reportsOf, returnMoments, shortText, teamReporter, withoutRepeats };
