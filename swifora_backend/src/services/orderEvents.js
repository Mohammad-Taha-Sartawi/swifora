// What the team did on an order, written with its name and time
// (models/OrderEvent.js), and the errors its actions answer with.
const mongoose = require('mongoose');
const OrderEvent = require('../models/OrderEvent');

const REASON_MIN = 3;
const REASON_MAX = 300;

/** An action on an order that cannot be done, with a message for the team. */
class OrderActionError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'OrderActionError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** The staff member behind [req], as the events and the activity log keep them. */
function actorOf(req) {
  const id = req.adminUser?.id || req.session?.admin?.id || null;
  return {
    adminId: mongoose.isValidObjectId(id) ? id : null,
    adminName: req.adminUser?.fullName || req.adminUser?.email || '',
  };
}

/** The reason the team must write, or a clear refusal. */
function requiredReason(value, what) {
  const reason = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new OrderActionError(
      400,
      'REASON_REQUIRED',
      `اكتب ${what} (من ${REASON_MIN} إلى ${REASON_MAX} حرفاً).`,
    );
  }
  return reason;
}

async function saveOrderEvent(event, { session = null } = {}) {
  const [saved] = await OrderEvent.create([event], { session });
  return saved;
}

/** The events of an order and, for a store's order, of its delivery too. */
function eventsOf(subjects) {
  return OrderEvent.find({ $or: subjects }).sort({ at: 1, _id: 1 }).lean();
}

module.exports = {
  OrderActionError,
  REASON_MAX,
  REASON_MIN,
  actorOf,
  eventsOf,
  requiredReason,
  saveOrderEvent,
};
