// A report's incident file for the dashboard (owner, 2026-12-18: «تفاصيل
// البلاغ تبيّن واضحة… كل المعلومات اللازمة عشان تتقدّم للسلطات»): the
// people by name with their contacts, the order, and what happened when,
// from the order being sent to the emergency press and the team's replies.
// Also whom a team reply can reach (routes/adminReports.js).
const mongoose = require('mongoose');
const Order = require('../models/Order');
const User = require('../models/User');
const Report = require('../models/Report');
const DeliveryReturn = require('../models/DeliveryReturn');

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
const RETURN_REASONS = Object.freeze({
  customer_unreachable: 'الزبون لا يرد',
  customer_refused: 'الزبون رفض الاستلام',
  item_unavailable: 'الغرض غير متوفر',
  vehicle_breakdown: 'عطل في المركبة',
  other: 'سبب آخر',
});
const CANCELLED_BY = Object.freeze({ customer: 'الزبون', admin: 'فريق سويفورا', store: 'المتجر' });
const SOS_CATEGORY = 'طوارئ';
const ORDER_ID_IN_TEXT = /(?:رقم|الطلب|التوصيل) ([a-f0-9]{24})/;
const MAP_LINK = /https:\/\/maps\.google\.com\/\?q=-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?/;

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

const shortText = (text, max = 120) => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};

/** The whole file: people, order, and what happened when (oldest first). */
async function incidentFile(report) {
  const order = await reportOrder(report);
  const people = await reportPeople(report, order);
  const nameOf = (id) => {
    const person = people.find((p) => p.id === String(id || ''));
    return person ? personLabel(person) : '';
  };
  const timeline = [];
  const add = (at, text, kind = 'order') => { if (at) timeline.push({ at, text, kind }); };

  if (order) {
    const customer = nameOf(order.customerId);
    const driver = nameOf(order.providerId);
    add(order.createdAt, `أرسل الزبون${customer ? ` ${customer}` : ''} الطلب`);
    if (order.sentToDriversAt && order.createdAt
      && new Date(order.sentToDriversAt) - new Date(order.createdAt) > 60 * 1000) {
      add(order.sentToDriversAt, 'انبعت الطلب للسائقين من جديد');
    }
    add(order.acceptedAt, `انقبل عرض السائق${driver ? ` ${driver}` : ''}${order.price ? ` بسعر ${order.price} ₪` : ''}`);
    add(order.fulfillingAt, 'استلم السائق الطلب وبلّش التوصيل');
    add(order.completionRequestedAt, 'طلب السائق من الزبون تأكيد الاستلام');
    add(order.deliveryConfirmedAt, 'أكّد الزبون الاستلام');
    add(order.deliveryRejectedAt, 'رفض الزبون تأكيد الاستلام');
    add(order.completedAt, 'اكتمل الطلب');
    add(order.cancelledAt, `انلغى الطلب${CANCELLED_BY[order.cancelledBy] ? ` من ${CANCELLED_BY[order.cancelledBy]}` : ''}${order.cancelReason ? ` (السبب: ${order.cancelReason})` : ''}`);

    const returns = await DeliveryReturn.find({ orderId: order._id }).sort({ createdAt: 1 }).lean();
    for (const item of returns) {
      add(
        item.createdAt,
        `أبلغ السائق${nameOf(item.providerId) ? ` ${nameOf(item.providerId)}` : ''} إنه ما بقدر ${item.stage === 'after_start' ? 'يكمّل التوصيل' : 'ياخد الطلب'} (السبب: ${RETURN_REASONS[item.reason] || item.reason}${item.reasonNote ? ` — «${shortText(item.reasonNote)}»` : ''})`,
        'problem',
      );
    }

    // Every report on this order, this one too, «طوارئ» first among them.
    const reports = await Report.find({
      $or: [{ orderId: order._id }, { content: { $regex: String(order._id) } }],
    }).select('reportId category reporterId reporter createdAt content').lean();
    for (const other of reports) {
      const by = nameOf(other.reporterId) || (other.reporterId ? '' : 'النظام');
      const self = other.reportId === report.reportId ? ' (هذا البلاغ)' : '';
      if (other.category === SOS_CATEGORY) {
        add(other.createdAt, `🚨 ضغط${by ? ` ${by}` : ''} زر «طوارئ»${self}`, 'sos');
      } else {
        add(other.createdAt, `بلاغ «${other.category}»${by ? ` من ${by}` : ''}${self}`, 'report');
      }
    }
  } else {
    add(report.createdAt, `بلاغ «${report.category}»${nameOf(report.reporterId) ? ` من ${nameOf(report.reporterId)}` : ''} (هذا البلاغ)`, report.category === SOS_CATEGORY ? 'sos' : 'report');
  }
  for (const reply of report.replies || []) {
    if (reply.sender !== 'admin') continue;
    const to = Array.isArray(reply.to) && reply.to.length ? ` لـ ${reply.to.join('، ')}` : '';
    add(reply.at, `ردّ فريق سويفورا${to}: «${shortText(reply.text)}»`, 'reply');
  }
  timeline.sort((a, b) => new Date(a.at) - new Date(b.at));

  const sosPlace = report.category === SOS_CATEGORY
    ? (String(report.content || '').match(MAP_LINK) || [])[0] || ''
    : '';

  return {
    people,
    order: order ? {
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
    sosPlace,
    timeline,
  };
}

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
    people: (incident.people || []).map((person) => ({
      ...person, phones: [], email: '', vehiclePlate: '', licenseType: '', lastPlace: null,
    })),
    order: incident.order
      ? { ...incident.order, phone: '', location: '', dropoff: null }
      : null,
  };
}

module.exports = { incidentFile, incidentForStaff, replyPeople, reportOrderId, personLabel, STATUS_NAMES };
