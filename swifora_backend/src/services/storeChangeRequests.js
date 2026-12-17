// «اطلب تغيير بيانات المتجر» (the owner, 2026-12-17): the store writes what
// it wants changed; the team changes it from the store's edit window (the
// request is then done) or refuses it with a reason. The store is told
// either way. Model: models/StoreChangeRequest.js.
const mongoose = require('mongoose');
const StoreChangeRequest = require('../models/StoreChangeRequest');
const Store = require('../models/Store');
const { storeText } = require('./storeFields');

const MESSAGE_MIN = 5;
const MESSAGE_MAX = 500;
const REASON_MIN = 3;
const REASON_MAX = 200;

class ChangeRequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** A request as the store and the team see it. */
function requestOut(request, store = null) {
  if (!request) return null;
  return {
    id: String(request._id),
    storeId: String(request.storeId),
    ...(store ? { storeName: store.name || '', storePublicId: store.publicId || '' } : {}),
    message: request.message,
    status: request.status,
    rejectReason: request.status === 'rejected' ? request.rejectReason || '' : '',
    createdAt: request.createdAt ? new Date(request.createdAt).toISOString() : null,
    decidedAt: request.decidedAt ? new Date(request.decidedAt).toISOString() : null,
  };
}

/** The store's latest request (waiting, or the last answer), or null. */
async function latestRequest(storeId) {
  return StoreChangeRequest.findOne({ storeId }).sort({ createdAt: -1, _id: -1 }).lean();
}

/** The store's waiting request, or null. */
async function pendingRequest(storeId) {
  return StoreChangeRequest.findOne({ storeId, status: 'pending' }).lean();
}

/** The store sends what it wants changed: one waiting request at a time. */
async function submitRequest(storeId, userId, body) {
  const message = storeText(body?.message, MESSAGE_MAX + 1);
  if (!message || message.length < MESSAGE_MIN || message.length > MESSAGE_MAX) {
    throw new ChangeRequestError(400, 'INVALID_MESSAGE', `اكتب شو بدك يتغيّر (من ${MESSAGE_MIN} إلى ${MESSAGE_MAX} حرفاً).`);
  }
  if (await pendingRequest(storeId)) {
    throw new ChangeRequestError(409, 'REQUEST_PENDING', 'عندك طلب عند الفريق. استنى الرد عليه قبل ما تبعث طلب جديد.');
  }
  try {
    const request = await StoreChangeRequest.create({ storeId, userId, message });
    return request.toObject();
  } catch (err) {
    if (err?.code === 11000) {
      throw new ChangeRequestError(409, 'REQUEST_PENDING', 'عندك طلب عند الفريق. استنى الرد عليه قبل ما تبعث طلب جديد.');
    }
    throw err;
  }
}

/** The team's waiting list, oldest first, each with its store's name. */
async function pendingRequests() {
  const requests = await StoreChangeRequest.find({ status: 'pending' }).sort({ createdAt: 1 }).limit(500).lean();
  const stores = await Store.find({ _id: { $in: requests.map((request) => request.storeId) } })
    .select('name userId').populate('userId', 'publicId').lean();
  const byId = new Map(stores.map((store) => [String(store._id), {
    name: store.name,
    publicId: store.userId?.publicId || '',
  }]));
  return requests
    .filter((request) => byId.has(String(request.storeId)))
    .map((request) => requestOut(request, byId.get(String(request.storeId))));
}

async function waitingRequestOf(storeId, requestId) {
  const request = mongoose.isValidObjectId(requestId)
    ? await StoreChangeRequest.findOne({ _id: requestId, storeId })
    : null;
  if (!request) throw new ChangeRequestError(404, 'REQUEST_NOT_FOUND', 'الطلب غير موجود.');
  if (request.status !== 'pending') {
    throw new ChangeRequestError(409, 'REQUEST_ANSWERED', 'تم الرد على هذا الطلب من قبل.');
  }
  return request;
}

/** The team refuses: the store sees why and may send another. */
async function rejectRequest(storeId, requestId, reasonText, adminId = null) {
  const reason = storeText(reasonText, REASON_MAX + 1);
  if (!reason || reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new ChangeRequestError(400, 'REASON_REQUIRED', `اكتب سبب الرفض (من ${REASON_MIN} إلى ${REASON_MAX} حرفاً).`);
  }
  const request = await waitingRequestOf(storeId, requestId);
  request.status = 'rejected';
  request.rejectReason = reason;
  request.decidedAt = new Date();
  request.decidedBy = mongoose.isValidObjectId(adminId) ? adminId : null;
  await request.save();
  return request.toObject();
}

/** The team made the change (saved the store's edit window from it). */
async function completeRequest(storeId, requestId, adminId = null) {
  const request = await waitingRequestOf(storeId, requestId);
  request.status = 'done';
  request.decidedAt = new Date();
  request.decidedBy = mongoose.isValidObjectId(adminId) ? adminId : null;
  await request.save();
  return request.toObject();
}

/** Answers a ChangeRequestError as JSON; false for any other error. */
function sendChangeRequestError(res, err, { admin = false } = {}) {
  if (!(err instanceof ChangeRequestError)) return false;
  res.status(err.status).json(admin
    ? { success: false, message: err.message, code: err.code }
    : { error: err.message, code: err.code });
  return true;
}

module.exports = {
  ChangeRequestError,
  MESSAGE_MAX,
  completeRequest,
  latestRequest,
  pendingRequest,
  pendingRequests,
  rejectRequest,
  requestOut,
  sendChangeRequestError,
  submitRequest,
};
