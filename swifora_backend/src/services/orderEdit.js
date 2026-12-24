// «عدّل الطلب» in the dashboard: where it goes, the number to call and what
// it says, for an order still under way. Never its money, a store order's
// items, nor who gets it (its village, the passengers, the vehicle, the
// goods' size): those would change prices already offered or accepted.
//
//  * The pick-up place until the driver picks it up; the drop-off, the
//    number and the notes until the order is closed.
//  * A store's order and its delivery order are changed together.
//  * Old and new values are kept (models/OrderEvent.js), everyone on the
//    order is told once, and their open screens read it again.
const mongoose = require('mongoose');
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const { boundedTrimmedString, optionalBoundedTrimmedString } = require('../security/requestInput');
const { executeTransaction } = require('./transaction');
const { normalizePhoneNumber, isValidPhoneNumber, INVALID_PHONE_MESSAGE } = require('./phoneNumbers');
const { storeLocationFromText } = require('./storeFields');
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');
const { announceOrderEdit } = require('./orderAnnouncement');
const { describeCart } = require('./storeCart');
const { emitChanged } = require('./storeOrders');
const storePickup = require('./storePickup');
const { OrderActionError, saveOrderEvent } = require('./orderEvents');

const MAX_TEXT = 2000;
const MAX_PLACE = 500;
const MAX_SHOP = 100;
const MAX_CART_NOTE = 300;
// The driver has not picked it up yet.
const BEFORE_PICKUP = Object.freeze(['pending', 'offered', 'accepted']);
const EDITABLE = Object.freeze([...BEFORE_PICKUP, 'fulfilling']);
const WITH_STORE = Object.freeze(['pending', 'priced', 'preparing']);

const EDIT_LABELS = Object.freeze({
  phone: 'رقم التواصل',
  location: 'مكان التسليم',
  dropoff: 'مكان التسليم على الخريطة',
  pickup: 'مكان الاستلام',
  pickupPoint: 'مكان الاستلام على الخريطة',
  shopName: 'المحل',
  text: 'تفاصيل الطلب',
});
const POINT_FIELDS = Object.freeze(['dropoff', 'pickupPoint']);

const VEHICLE_NAMES = { public: 'مركبة عمومية', private: 'مركبة خاصة', any: 'عمومية أو خاصة' };
const SIZE_NAMES = { small: 'صغيرة', medium: 'وسط', large: 'كبيرة (بدها سيارة كبيرة)' };

const refuse = (status, code, message) => new OrderActionError(status, code, message);
const pointText = (point) => (point ? `${Number(point.lat).toFixed(6)}, ${Number(point.lng).toFixed(6)}` : '');

/**
 * The description of an order from the new form, written out as the app
 * does (lib/services/order_form.dart): older drivers' apps show it alone.
 */
function composeDescription(order) {
  const details = order.details || '';
  let lines;
  if (order.type === 'people') {
    lines = [
      `من: ${order.pickup || ''}`,
      `إلى: ${order.location || ''}`,
      order.passengers != null && `عدد الركاب: ${order.passengers >= 4 ? '4 أو أكثر' : order.passengers}`,
      order.vehicleKind && `نوع المركبة: ${VEHICLE_NAMES[order.vehicleKind] || order.vehicleKind}`,
      details && `ملاحظة: ${details}`,
    ];
  } else if (order.type === 'goods') {
    lines = [
      `من: ${order.pickup || ''}`,
      `إلى: ${order.location || ''}`,
      `البضاعة: ${details}`,
      order.goodsSize && `الحجم: ${SIZE_NAMES[order.goodsSize] || order.goodsSize}`,
      order.loadingHelp === true && 'بدّه مساعدة بالتحميل',
    ];
  } else {
    lines = [details, order.shopName && `من محل: ${order.shopName}`];
  }
  return lines.filter(Boolean).join('\n').trim().slice(0, MAX_TEXT);
}

/**
 * What the team may change on this order now, with its value: the fields
 * of the dashboard's form. Null when nothing can be changed any more.
 */
function editableFields({ order, storeOrder }) {
  if (order) {
    if (!EDITABLE.includes(order.status) || storeOrder?.returnStartedAt) return null;
  } else if (!storeOrder || !(WITH_STORE.includes(storeOrder.status) || storePickup.pickupStage(storeOrder) === 'waiting_customer')) {
    return null;
  }
  const subject = order || storeOrder;
  const fields = { phone: subject.phone || '' };
  if (!storeOrder || !storePickup.isPickup(storeOrder)) {
    fields.location = subject.location || '';
    fields.dropoff = pointText(subject.dropoff);
  }
  if (storeOrder) {
    // The words of an order written freely are its items; a cart has a note.
    if (storeOrder.kind === 'cart') fields.text = storeOrder.cartNote || '';
    return fields;
  }
  if (BEFORE_PICKUP.includes(order.status)) {
    if (order.type === 'people' || order.type === 'goods') {
      fields.pickup = order.pickup || '';
      fields.pickupPoint = pointText(order.pickupPoint);
    } else if (order.details != null) {
      fields.shopName = order.shopName || '';
    }
  }
  fields.text = order.details != null ? order.details : order.description || '';
  return fields;
}

/** One field as the customer's own form would take it, or a clear refusal. */
function checkedField(field, value, { order, storeOrder }) {
  if (typeof value !== 'string') throw refuse(400, 'INVALID_INPUT', 'بيانات غير صالحة');
  if (field === 'phone') {
    const phone = normalizePhoneNumber(value);
    if (!isValidPhoneNumber(phone)) throw refuse(400, 'INVALID_PHONE', INVALID_PHONE_MESSAGE);
    return phone;
  }
  if (POINT_FIELDS.includes(field)) {
    if (!value.trim()) return '';
    const point = storeLocationFromText(value);
    if (!point) {
      throw refuse(400, 'INVALID_POINT', `${EDIT_LABELS[field]}: الصق رابط Google Maps فيه النقطة، أو رقمين زي 31.9038, 35.2034، ولازم يكون المكان داخل فلسطين.`);
    }
    return pointText(point);
  }
  if (field === 'location' || field === 'pickup') {
    const place = boundedTrimmedString(value, MAX_PLACE);
    if (!place) throw refuse(400, 'INVALID_PLACE', `${EDIT_LABELS[field]}: اكتبه، ولحد ${MAX_PLACE} حرف.`);
    return place;
  }
  const max = field === 'shopName' ? MAX_SHOP : storeOrder ? MAX_CART_NOTE : MAX_TEXT;
  const text = optionalBoundedTrimmedString(value, max);
  if (text === null) throw refuse(400, 'TEXT_TOO_LONG', `${EDIT_LABELS[field]}: لحد ${max} حرف.`);
  // Only a ride's note and a cart's may be left empty.
  const mayBeEmpty = field === 'shopName' || storeOrder || (order.type === 'people' && order.details != null);
  if (!text && !mayBeEmpty) throw refuse(400, 'TEXT_REQUIRED', 'اكتب تفاصيل الطلب.');
  return text;
}

const pointOf = (text) => (text ? storeLocationFromText(text) : null);

/**
 * A store delivery's description with its items' lines changed: they stand
 * on lines of their own (services/storeOrders.js deliveryOrderFields), so
 * the same words in the store's name above them stay.
 */
function withNewItems(description, from, to) {
  return `\n${description}\n`.replace(`\n${from}\n`, () => `\n${to}\n`).slice(1, -1).slice(0, MAX_TEXT);
}

/** The delivery order's changes for [values] ({ field: new value }). */
function orderUpdate(order, storeOrder, storeSet, values) {
  const set = {};
  for (const [field, value] of Object.entries(values)) {
    if (POINT_FIELDS.includes(field)) set[field] = pointOf(value);
    else if (field !== 'text') set[field] = value;
  }
  if (storeOrder) {
    if (storeSet.description) {
      set.storeItems = storeSet.description;
      set.description = withNewItems(String(order.description), storeOrder.description, storeSet.description);
    }
    return set;
  }
  if (order.details == null) {
    if ('text' in values) set.description = values.text;
    return set;
  }
  if ('text' in values) set.details = values.text;
  if (['text', 'location', 'pickup', 'shopName'].some((field) => field in values)) {
    // A form with no words at all still needs a description.
    set.description = composeDescription({ ...order, ...set }) || order.description;
  }
  return set;
}

function storeOrderUpdate(storeOrder, values) {
  const set = {};
  if ('phone' in values) set.phone = values.phone;
  if ('location' in values) set.location = values.location;
  if ('dropoff' in values) set.dropoff = pointOf(values.dropoff);
  if ('text' in values) {
    set.cartNote = values.text;
    set.description = describeCart(storeOrder.items || [], values.text);
  }
  return set;
}

/** Both sides of the order [id] ([kind] 'order' or 'storeOrder'), or nulls. */
async function readPair(kind, id, session = null) {
  const findOrder = (match) => Order.findOne(match).select('+dropoff +pickupPoint').session(session).lean();
  const findStoreOrder = (orderId) => StoreOrder.findById(orderId).session(session).lean();
  if (kind === 'order') {
    const order = await findOrder({ _id: id });
    return { order, storeOrder: order?.storeOrderId ? await findStoreOrder(order.storeOrderId) : null };
  }
  const storeOrder = await findStoreOrder(id);
  return { order: storeOrder?.orderId ? await findOrder({ _id: storeOrder.orderId }) : null, storeOrder };
}

const shown = (value) => (value.length > 120 ? `${value.slice(0, 120)}…` : value);

/** "رقم التواصل صار 059…، مكان التسليم صار «…»" */
function changesText(changes) {
  return changes.map(({ field, to }) => {
    if (POINT_FIELDS.includes(field)) return to ? `${EDIT_LABELS[field]} تغيّر` : `${EDIT_LABELS[field]} انمسح`;
    if (field === 'phone') return `${EDIT_LABELS[field]} صار ${to}`;
    return to ? `${EDIT_LABELS[field]} صار «${shown(to)}»` : `${EDIT_LABELS[field]} انمسح`;
  }).join('، ');
}

/** The store never gets the customer's number or address in a message. */
function storeChangesText(changes) {
  const note = changes.find((change) => change.field === 'text');
  const rest = changes.filter((change) => change !== note).map((change) => EDIT_LABELS[change.field]);
  return [
    rest.length > 0 ? `تغيّر: ${rest.join('، ')}` : '',
    note ? changesText([note]) : '',
  ].filter(Boolean).join('. ');
}

async function tellEveryone({ io, order, storeOrder, changes }) {
  const customerId = (order || storeOrder).customerId;
  const driverId = order && ['accepted', 'fulfilling'].includes(order.status) ? order.providerId : null;
  const about = order ? order._id : storeOrder._id;
  if (io && order) {
    // Not a new status: the event makes the open screens read the order again.
    const payload = { orderId: order._id, status: order.status };
    io.to(`user:${customerId}`).emit('order_status_changed', payload);
    if (driverId) io.to(`user:${driverId}`).emit('order_status_changed', payload);
  }
  if (storeOrder) emitChanged(io, storeOrder);
  if (order && ['pending', 'offered'].includes(order.status)) announceOrderEdit(io, order).catch(() => {});

  const notify = (userId, title, body) => createUserNotification({
    io, userId, orderId: about, type: 'order_edited', title, body: `${body}.`, expireAt: notificationExpiry(),
  }).catch(() => {});
  const text = changesText(changes);
  await notify(customerId, 'تعدّل طلبك', `عدّل فريق سويفورا طلبك: ${text}`);
  if (driverId) await notify(driverId, 'تعدّل الطلب اللي معك', `عدّل فريق سويفورا الطلب: ${text}`);
  if (storeOrder) await notify(storeOrder.storeUserId, 'تعدّلت طلبية زبون', `عدّل فريق سويفورا الطلبية. ${storeChangesText(changes)}`);
}

/**
 * Changes the fields in [input] (phone, location, dropoff, pickup,
 * pickupPoint, shopName, text; a point as text, '' to clear it). Fields
 * left out stay. Returns the changes, each { field, from, to }.
 */
async function editOrder({ io, kind, id, input = {}, actor }) {
  const asked = Object.keys(EDIT_LABELS).filter((field) => input[field] !== undefined);
  const result = await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const { order, storeOrder } = await readPair(kind, id, session);
      if (!order && !storeOrder) throw refuse(404, 'ORDER_NOT_FOUND', 'الطلب غير موجود');
      const current = editableFields({ order, storeOrder });
      if (!current) throw refuse(409, 'ORDER_CLOSED', 'الطلب خلص أو راجع للمتجر، فما عاد بينفع تعدّله.');
      const values = {};
      const changes = [];
      for (const field of asked) {
        if (!(field in current)) {
          throw refuse(409, 'FIELD_NOT_EDITABLE', order?.status === 'fulfilling' && ['pickup', 'pickupPoint', 'shopName'].includes(field)
            ? 'السائق استلم الطلب، فما عاد بينفع تغيّر مكان الاستلام.'
            : `${EDIT_LABELS[field]}: ما بتتعدّل بهالطلب.`);
        }
        const value = checkedField(field, input[field], { order, storeOrder });
        if (value === current[field]) continue;
        values[field] = value;
        changes.push({ field, from: current[field], to: value });
      }
      if (changes.length === 0) throw refuse(400, 'NO_CHANGES', 'ما غيّرت إشي.');

      const storeSet = storeOrder ? storeOrderUpdate(storeOrder, values) : null;
      const read = { returnDocument: 'after', session };
      const newOrder = order && await Order.findOneAndUpdate(
        { _id: order._id, status: order.status },
        { $set: orderUpdate(order, storeOrder, storeSet, values) },
        read,
      ).lean();
      const newStoreOrder = storeOrder && await StoreOrder.findOneAndUpdate(
        { _id: storeOrder._id, status: storeOrder.status },
        { $set: storeSet },
        read,
      ).lean();
      if ((order && !newOrder) || (storeOrder && !newStoreOrder)) {
        throw refuse(409, 'ORDER_CHANGED', 'تغيّر الطلب للتو وما تعدّل إشي. حدّث النافذة وجرّب مرة ثانية.');
      }
      await saveOrderEvent({
        kind: order ? 'order' : 'storeOrder',
        subject: (order || storeOrder)._id,
        customerId: (order || storeOrder).customerId,
        type: 'edited',
        ...actor,
        changes,
      }, { session });
      return { order: newOrder, storeOrder: newStoreOrder, changes };
    },
  });
  await tellEveryone({ io, ...result });
  return result.changes;
}

module.exports = {
  EDIT_LABELS,
  composeDescription,
  editOrder,
  editableFields,
};
