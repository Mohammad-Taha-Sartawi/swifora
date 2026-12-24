// «منع متجر من طلب سائق مباشرة» (the owner, 2026-12-24): one store may not
// order a driver for itself («اطلب سائق»), nor send such an order of its own
// again, until the team allows it. Everything else of the store goes on:
// customers order from it, their orders reach drivers, and what it already
// asked for is delivered as usual. Kept on the store ({ at, reason, by,
// byName }); a store without it is not blocked.
const Store = require('../models/Store');
const { createUserNotification } = require('./mobileNotifications');
const { reasonForStaff } = require('./moneyVisibility');

const REASON_MIN = 3;
const REASON_MAX = 300;
const ALLOWED = { at: null, reason: '', by: null, byName: '' };

/** The block that is on, or null. */
const blockOf = (store) => (store?.directOrdersBlock?.at ? store.directOrdersBlock : null);

/** For the dashboard: { at, reason, by }, or null. */
function directOrdersBlockView(store, { seesMoney }) {
  const block = blockOf(store);
  return block ? { at: block.at, reason: reasonForStaff(block.reason || '', seesMoney), by: block.byName || '' } : null;
}

/** The reason as stored: one line, no full stop at its end; `error` when it is missing or too long. */
function blockReason(value) {
  const reason = typeof value === 'string' ? value.replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim() : '';
  if (reason.length < REASON_MIN) return { error: 'اكتب السبب (3 أحرف على الأقل). بيوصل للمتجر.' };
  if (reason.length > REASON_MAX) return { error: `السبب طويل: ${REASON_MAX} حرف كحد أقصى.` };
  return { reason };
}

/** What the store reads: in its notice, on its page and when it tries. */
function blockedMessage(block) {
  return `طلب السائق مباشرة موقوف لمتجرك. السبب: ${block.reason}. طلبات زبائنك وتوصيلها شغّالة عادي. للاستفسار تواصل مع فريق الدعم.`;
}

/** For the store's own app: { reason, message }, or null. */
function ownStoreBlock(store) {
  const block = blockOf(store);
  return block ? { reason: block.reason || '', message: blockedMessage(block) } : null;
}

/**
 * Why this store may not order a driver itself now ({ status, body }), or
 * null. The same shape as services/orderGate.js: apps show `error`.
 */
function directOrderRefusal(store) {
  const block = blockOf(store);
  if (!block) return null;
  const message = blockedMessage(block);
  return { status: 409, body: { error: message, message, code: 'STORE_DIRECT_ORDERS_BLOCKED' } };
}

/** The same for a store's account, when only that is at hand. */
async function directOrderRefusalFor(userId) {
  return directOrderRefusal(await Store.findOne({ userId }).select('directOrdersBlock').lean());
}

/**
 * What the team reads when it sends such an order of a blocked store again,
 * or null: that too asks for a driver anew, so the store is allowed first.
 */
async function teamResendProblem(order) {
  if (!order.byStore?.storeId) return null;
  const store = await Store.findById(order.byStore.storeId).select('name directOrdersBlock').lean();
  return blockOf(store)
    ? `متجر «${store.name}» ممنوع يطلب سائق مباشرة. لتبعت طلبه من جديد اسمحله أول من ملفه، من «إدارة الحساب».`
    : null;
}

/** Blocks a store that is not blocked; null when it is already (or is gone). */
function blockDirectOrders(storeId, { reason, actor, now = new Date() }) {
  return Store.findOneAndUpdate(
    // Also a store from before this, with no such field.
    { _id: storeId, 'directOrdersBlock.at': null },
    { $set: { directOrdersBlock: { at: now, reason, by: actor.adminId, byName: actor.adminName } } },
    { returnDocument: 'after' },
  ).lean();
}

/** Allows a blocked store again; null when it is not blocked (or is gone). */
function allowDirectOrders(storeId) {
  return Store.findOneAndUpdate(
    { _id: storeId, 'directOrdersBlock.at': { $ne: null } },
    { $set: { directOrdersBlock: ALLOWED } },
    { returnDocument: 'after' },
  ).lean();
}

/** One notice to the store: blocked (with the reason), or allowed again. */
function tellStore(io, store) {
  const block = blockOf(store);
  // Its open app reads its store again: allowed, but still marked as stopped,
  // it would not let the store order.
  io?.to(`user:${store.userId}`).emit('account_changed', {});
  return createUserNotification({
    io,
    userId: store.userId,
    type: 'account_status',
    ...(block
      ? { title: 'طلب السائق مباشرة موقوف', body: blockedMessage(block) }
      : { title: 'رجع طلب السائق مباشرة', body: 'بتقدر هلأ تطلب سائق مباشرة لمتجرك زي قبل.' }),
  });
}

module.exports = {
  allowDirectOrders, blockDirectOrders, blockReason, directOrderRefusal,
  directOrderRefusalFor, directOrdersBlockView, ownStoreBlock, teamResendProblem, tellStore,
};
