// Who else is told when a driver gets an order: the drivers whose offers on
// it lost, and the customers of other orders this driver had offered on. The
// same whether the customer accepted the offer (routes/offers.js) or the
// team gave the order to the driver (services/orderDrivers.js).
const { createUserNotification } = require('./mobileNotifications');
const { notificationExpiry } = require('./notificationWindow');

async function notifyOfferNotSelected(io, providerId, orderId, price) {
  if (io) {
    io.to(`user:${providerId}`).emit('offer_not_selected', {
      orderId,
      price,
    });
  }

  await createUserNotification({
    io,
    userId: providerId,
    orderId,
    type: 'offer_not_selected',
    title: 'تم اختيار سائق آخر',
    body: `تم قبول عرض سائق آخر لهذا الطلب بقيمة ${Number(price).toFixed(2)} ₪.`,
    expireAt: notificationExpiry(),
  }).catch(() => {});
}

async function notifyDriverTaken(io, customerId, orderId, offerId, providerId) {
  if (io) {
    io.to(`user:${customerId}`).emit('offer_cancelled', {
      orderId,
      offerId,
      providerId,
    });
  }

  await createUserNotification({
    io,
    userId: customerId,
    orderId,
    type: 'driver_taken',
    title: 'السائق لم يعد متاحاً',
    body:
      'هذا السائق استلم طلباً آخر، لذلك أُلغي عرض سعره. يمكنك إعادة إرسال الطلب مرة أخرى لسائق آخر متاح، أو قبول عرض سائق آخر.',
    expireAt: notificationExpiry(),
  }).catch(() => {});
}

/** Everyone the acceptance [result] (orderLifecycle.acceptOffer) left out. */
async function notifyLeftOut(io, result) {
  for (const providerId of result.competingProviderIds || []) {
    await notifyOfferNotSelected(io, providerId, result.orderId, result.price);
  }
  for (const affected of result.unavailableOffers || []) {
    await notifyDriverTaken(io, affected.customerId, affected.orderId, affected.offerId, result.providerId);
  }
}

module.exports = { notifyDriverTaken, notifyLeftOut };
