const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const backendRoot = path.resolve(__dirname, '..');

function source(file) {
  return fs.readFileSync(path.join(backendRoot, file), 'utf8');
}

test('customer and driver notification feeds include all notification types', () => {
  const notifications = source('src/routes/notifications.js');
  const windowRule = source('src/services/notificationWindow.js');

  // List and badge go through the 30-day / 30-item window, which filters
  // by user and age only: every notification type is included.
  assert.match(notifications, /visibleNotifications\(req\.userId\)/);
  assert.match(notifications, /visibleUnreadCount\(req\.userId\)/);
  assert.match(
    windowRule,
    /Notification\.find\(\{\s*userId,\s*createdAt: \{ \$gte: notificationCutoff\(now\) \},\s*\}\)/s,
  );
  assert.doesNotMatch(windowRule, /type:/);
  assert.doesNotMatch(
    notifications,
    /type: 'broadcast',\s*read: false/,
  );

  assert.match(notifications, /Notification\.updateMany/);
});

test('admin broadcasts remain notification-only and do not touch support chat', () => {
  const broadcast = source('src/routes/adminBroadcast.js') + source('src/services/broadcastDelivery.js');

  assert.doesNotMatch(broadcast, /ChatMessage/);
  assert.doesNotMatch(broadcast, /support_reply/);
  assert.match(broadcast, /BroadcastMessage\.create/);
});

test('resending an order broadcasts it to drivers again', () => {
  const offers = source('src/routes/offers.js');

  assert.match(offers, /router\.post\('\/:orderId\/resend'/);
  // Resending uses the same announcer as a new order (live event + push).
  const announcement = source('src/services/orderAnnouncement.js');
  assert.match(offers, /await notifyOffersClosedByResend\(\{ io, order, closedOffers \}\);\s*announceOrderToDrivers\(io, order\)/);
  assert.match(announcement, /emit\('new_order'/);
  assert.match(announcement, /`governorate:\$\{governorate\}`/);
  // Its words come from the notices' one list (services/noticeRegistry.js).
  assert.match(announcement, /const driverIds = eligibleDrivers\.map\(\(driver\) => driver\._id\);\s*const sent = await pushNotice\(\s*driverIds/);
  assert.match(source('src/services/noticePush.js'), /sendPushToUsers\(userIds, \{ \.\.\.payload/);
});

test('order, offer and report activity creates persisted notifications', () => {
  // The notices of an acceptance are shared with the dashboard's «عيّن سائق».
  const offers = source('src/routes/offers.js') + source('src/services/acceptanceNotices.js');
  const orders = source('src/routes/orders.js');
  const reports = source('src/routes/adminReports.js');

  assert.match(offers, /createUserNotification/);
  assert.match(offers, /type: 'new_offer'/);
  assert.match(offers, /type: 'offer_accepted'/);
  assert.match(offers, /type: 'offer_not_selected'/);
  assert.match(offers, /type: 'driver_taken'/);
  assert.match(offers, /emit\('offer_not_selected'/);
  assert.match(offers, /emit\('offer_cancelled'/);
  assert.match(orders, /type: 'order_pending'/);
  assert.match(orders, /type: 'delivery_confirmation'/);
  assert.match(orders, /type: 'delivery_confirmed'/);
  assert.match(orders, /type: 'delivery_rejected'/);
  assert.match(reports, /type: 'report_reply'/);
});
