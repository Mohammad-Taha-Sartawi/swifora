// A report's incident file for the dashboard (owner, 2026-12-18: «تفاصيل
// البلاغ تبيّن واضحة… كل المعلومات اللازمة عشان تتقدّم للسلطات»): the
// people by name with their contacts, the order, and what happened when,
// from the order being sent to the emergency press and the team's replies.
// Also whom a team reply can reach (routes/adminReports.js).
const mongoose = require('mongoose');
const Order = require('../models/Order');
const User = require('../models/User');
const Report = require('../models/Report');
const { eventsOf } = require('./orderEvents');
const { endedMoments, eventMoment, makerOf, orderMoments, reportsOf, returnMoments, shortText, teamReporter, withoutRepeats } = require('./orderTimeline');
const { hisHere } = require('./placeScope');
const { previewOf } = require('./supportImages');

const PERSON_FIELDS = 'fullName publicId role email phoneNumbers area governorate vehiclePlate licenseType lastLatitude lastLongitude lastLocationUpdate';
const ROLE_NAMES = Object.freeze({ provider: 'سائق', customer: 'زبون', store: 'متجر' });
const TYPE_NAMES = Object.freeze({ product: 'طلب منتج', people: 'نقل أشخاص', goods: 'نقل بضاعة' });
const STATUS_NAMES = Object.freeze({
  pending: 'بانتظار عروض السائقين',
  offered: 'وصلته عروض',
  accepted: 'انقبل عرض سائق (قبل الاستلام)',
  fulfilling: 'قيد التوصيل',
  completed: 'مكتمل',
  cancelled: 'ملغي',
  expired: 'انتهى بدون سائق',
});
const ORDER_ID_IN_TEXT = /(?:رقم|الطلب|التوصيل) ([a-f0-9]{24})/;

/** The order a report is about: its field, or "رقم …" in older texts. */
function reportOrderId(report) {
  if (report.orderId) return report.orderId;
  const found = String(report.content || '').match(ORDER_ID_IN_TEXT);
  return found && mongoose.isValidObjectId(found[1]) ? found[1] : null;
}

const idOf = (value) => (value && value._id ? value._id : value) || null;

function personLabel(person) {
  return person.roleName ? `${person.name} (${person.roleName})` : person.name;
}

/**
 * The report's people: the reporter, the one reported, the order's
 * customer and driver; one entry a person, with every part they play.
 */
async function reportPeople(report, order) {
  const wanted = [
    [idOf(report.reporterId), 'المبلِّغ'],
    [idOf(report.reportedUserId), 'المبلَّغ عنه'],
    [order?.customerId, 'زبون الطلب'],
    [order?.providerId, 'سائق الطلب'],
  ].filter(([id]) => id);
  const users = await User.find({ _id: { $in: wanted.map(([id]) => id) } }).select(PERSON_FIELDS).lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const people = [];
  for (const [id, as] of wanted) {
    const user = byId.get(String(id));
    if (!user) continue;
    const known = people.find((p) => p.id === String(id));
    if (known) { known.as.push(as); continue; }
    const hasPlace = user.lastLatitude != null && user.lastLongitude != null;
    people.push({
      id: String(id),
      name: user.fullName || user.publicId || '',
      role: user.role,
      roleName: ROLE_NAMES[user.role] || '',
      publicId: user.publicId || '',
      as: [as],
      reporter: String(id) === String(idOf(report.reporterId) || ''),
      phones: (user.phoneNumbers || []).map((p) => p.number).filter(Boolean),
      email: user.email || '',
      area: [user.area, user.governorate].filter(Boolean).join('، '),
      vehiclePlate: user.role === 'provider' ? user.vehiclePlate || '' : '',
      licenseType: user.role === 'provider' ? user.licenseType || '' : '',
      lastPlace: user.role === 'provider' && hasPlace
        ? { lat: user.lastLatitude, lng: user.lastLongitude, at: user.lastLocationUpdate || null }
        : null,
    });
  }
  return people;
}

async function reportOrder(report) {
  const orderId = reportOrderId(report);
  if (!orderId) return null;
  return Order.findById(orderId).select('+dropoff +cancelReason').lean();
}

/** Who a team reply can reach (the same people as the incident file). */
async function replyPeople(report) {
  const order = await reportOrder(report);
  return { people: await reportPeople(report, order), order };
}

/** What the team did on the order, and on the store's order it came from. */
function teamEventsOf(order) {
  return order ? eventsOf([
    { kind: 'order', subject: order._id },
    ...(order.storeOrderId ? [{ kind: 'storeOrder', subject: order.storeOrderId }] : []),
  ]) : [];
}

/** The drivers the team's events name who are not among the report's people. */
async function otherDrivers(events, people) {
  const known = new Set(people.map((person) => person.id));
  const ids = events.flatMap((event) => [event.providerId, event.previousProviderId])
    .filter((id) => id && !known.has(String(id)));
  if (ids.length === 0) return [];
  const users = await User.find({ _id: { $in: ids } }).select('fullName publicId role').lean();
  return users.map((user) => ({
    id: String(user._id), name: user.fullName || user.publicId || '', roleName: ROLE_NAMES[user.role] || '',
  }));
}

/** The whole file: people, order, and what happened when (oldest first). */
async function incidentFile(report) {
  const order = await reportOrder(report);
  const people = await reportPeople(report, order);
  // Of another governorate, for a staff member of some of them: when it was
  // sent, accepted and ended, without its words (services/placeScope.js).
  const elsewhere = Boolean(order) && !(await hisHere('order', [order._id]))(order._id);
  const events = elsewhere ? [] : await teamEventsOf(order);
  const named = [...people, ...await otherDrivers(events, people)];
  const nameOf = (id) => {
    const person = named.find((p) => p.id === String(id || ''));
    return person ? personLabel(person) : '';
  };
  let timeline = [];
  const add = (at, text, kind = 'order') => { if (at) timeline.push({ at, text, kind }); };

  if (order) {
    timeline.push(
      ...orderMoments(elsewhere ? { ...order, price: 0, cancelReason: '' } : order, { customer: nameOf(order.customerId), driver: nameOf(order.providerId) }),
      ...(elsewhere ? [] : await returnMoments(order._id, nameOf)),
      // An edit without the old and new number or address: whoever may not see
      // contacts reads these lines too (incidentForStaff).
      ...events.flatMap((event) => [...endedMoments(event, makerOf(order)), eventMoment(event, nameOf, { withValues: false })]),
    );

    // Every report on this order, this one too.
    const reports = await reportsOf(order._id);
    const his = await hisHere('report', reports.map((other) => other._id));
    for (const other of reports.filter((one) => his(one._id))) {
      const by = nameOf(other.reporterId) || teamReporter(other) || (other.reporterId ? '' : 'النظام');
      const self = other.reportId === report.reportId ? ' (هذا البلاغ)' : '';
      add(other.createdAt, `بلاغ «${other.category}»${by ? ` من ${by}` : ''}${self}`, 'report');
    }
  } else {
    add(report.createdAt, `بلاغ «${report.category}»${nameOf(report.reporterId) || teamReporter(report) ? ` من ${nameOf(report.reporterId) || teamReporter(report)}` : ''} (هذا البلاغ)`, 'report');
  }
  for (const reply of report.replies || []) {
    if (reply.sender !== 'admin') continue;
    const to = Array.isArray(reply.to) && reply.to.length ? ` لـ ${reply.to.join('، ')}` : '';
    add(reply.at, `ردّ فريق سويفورا${to}: «${shortText(previewOf(reply))}»`, 'reply');
  }
  // Giving the order to a driver is not told again as an accepted offer.
  timeline = withoutRepeats(timeline, order, events)
    .map(({ at, text, kind }) => ({ at, text, kind }))
    .sort((a, b) => new Date(a.at) - new Date(b.at));

  // Contacts and where he lives are for whoever may open the person's own
  // file, or the order he is in.
  const hisPerson = await hisHere('account', people.map((person) => person.id));
  const inOrder = (person) => !elsewhere && [order?.customerId, order?.providerId].some((id) => id && String(id) === person.id);

  return {
    people: people.map((person) => (hisPerson(person.id) || inOrder(person) ? person : { ...withoutContacts(person), area: '', elsewhere: true })),
    order: elsewhere ? orderElsewhere(order) : order ? {
      _id: String(order._id),
      number: String(order._id).slice(-8).toUpperCase(),
      type: TYPE_NAMES[order.type] || order.type,
      status: STATUS_NAMES[order.status] || order.status,
      description: order.description || '',
      phone: order.phone || '',
      area: [order.area, order.governorate].filter(Boolean).join('، '),
      location: order.location || '',
      dropoff: order.dropoff ? { lat: order.dropoff.lat, lng: order.dropoff.lng } : null,
      store: order.byStore?.name || '',
      price: Number(order.price) || 0,
      createdAt: order.createdAt || null,
      acceptedAt: order.acceptedAt || null,
    } : null,
    timeline,
  };
}

const withoutContacts = (person) => ({
  ...person, phones: [], email: '', vehiclePlate: '', licenseType: '', lastPlace: null,
});

/** An order that is not his, in a report that is: which one it is and where it stands. */
const orderElsewhere = (order) => ({
  _id: '',
  number: String(order._id).slice(-8).toUpperCase(),
  type: TYPE_NAMES[order.type] || order.type,
  status: STATUS_NAMES[order.status] || order.status,
  description: '',
  phone: '',
  area: [order.area, order.governorate].filter(Boolean).join('، '),
  location: '',
  dropoff: null,
  store: '',
  price: 0,
  createdAt: order.createdAt || null,
  acceptedAt: order.acceptedAt || null,
  elsewhere: true,
});

/**
 * The file as a staff member who may not see accounts sees it (the owner,
 * 2026-12-18): names, roles, the order and the times stay; phones, emails,
 * the plate, the driver's last place and the customer's address go.
 * [canSeeContacts]: drivers.view or users.view (the owner always).
 */
function incidentForStaff(incident, canSeeContacts) {
  if (canSeeContacts || !incident) return { ...incident, contactsHidden: false };
  return {
    ...incident,
    contactsHidden: true,
    people: (incident.people || []).map(withoutContacts),
    order: incident.order
      ? { ...incident.order, phone: '', location: '', dropoff: null }
      : null,
  };
}

module.exports = { incidentFile, incidentForStaff, replyPeople, reportOrderId, personLabel, STATUS_NAMES };
