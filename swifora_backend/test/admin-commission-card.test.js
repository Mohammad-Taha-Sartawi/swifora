const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const backendRoot = path.resolve(__dirname, '..');

function source(file) {
  return fs.readFileSync(path.join(backendRoot, file), 'utf8');
}

test('platform commission card shows a clear shekel amount without percentages', () => {
  const index = source('src/views/admin/index.ejs');
  const main = source('src/public/js/main.js');
  const css = source('src/public/css/style.css');

  const card = index.match(
    /<div class="commission-item total-commission">[\s\S]*?<\/div><\/div>/,
  );
  assert.ok(card, 'the platform commission card must exist');
  assert.match(card[0], /id="totalCommission"/);
  assert.match(card[0], /id="totalCommission">0\.00 ₪<\/span>/);
  assert.match(card[0], /fa-coins/);
  assert.doesNotMatch(card[0], /%/);
  assert.doesNotMatch(card[0], /fa-percent/);
  assert.doesNotMatch(card[0], /badge-trend/);

  assert.match(main, /getElementById\('totalCommission'\)\.textContent = shekels\(data\.totalCommission\)/);
  assert.match(css, /\.commission-item\.total-commission/);

  // "Today" means today's commission ledger, not every historical order:
  // commission is booked at acceptance, counted from local midnight.
  const report = source('src/services/commissionReport.js');
  assert.match(source('src/services/dashboardStats.js'), /const today = reportPeriod\('today', now\);[\s\S]*commissionTotal\(today\)/);
  assert.match(
    report,
    /\$ifNull: \['\$acceptedAt', '\$createdAt'\]/,
  );
  assert.match(report, /Asia\/Hebron/);
});


test('top driver card shows the full registered name without truncation', () => {
  const index = source('src/views/admin/index.ejs');
  const main = source('src/public/js/main.js');
  const css = source('src/public/css/style.css');

  const card = index.match(
    /<div class="commission-item top-driver"[\s\S]*?<\/div><\/div>/,
  );
  assert.ok(card, 'the top driver card must exist');
  assert.match(card[0], /class="driver-name" id="topDriver"/);
  assert.match(card[0], /id="topDriverEarn"/);
  assert.match(card[0], /₪/);
  assert.doesNotMatch(card[0], /badge-trend/);

  const nameRule = css.match(
    /\.commission-item\.top-driver \.driver-name \{[^}]+\}/,
  );
  assert.ok(nameRule, 'the top driver name rule must exist');
  assert.match(nameRule[0], /white-space: normal/);
  assert.match(nameRule[0], /overflow-wrap: anywhere/);
  assert.doesNotMatch(nameRule[0], /ellipsis/);

  assert.match(main, /getElementById\('topDriverEarn'\)\.textContent = shekels\(topData\.earnings\)/);
});


test('pending payout card uses clear wording and real unpaid commissions', () => {
  const index = source('src/views/admin/index.ejs');
  const main = source('src/public/js/main.js');
  const css = source('src/public/css/style.css');
  const stats = source('src/services/dashboardStats.js');

  const card = index.match(
    /<div class="commission-item pending-payout"[\s\S]*?<\/div><\/div>/,
  );
  assert.ok(card, 'the pending payout card must exist');
  assert.match(card[0], /سائقين لازم يدفعوا/);
  assert.doesNotMatch(card[0], /للصرف/);
  assert.match(card[0], /id="pendingDrivers"/);
  assert.match(card[0], /id="pendingAmount"/);
  assert.match(card[0], /₪/);
  assert.doesNotMatch(card[0], /badge-trend/);

  assert.match(css, /\.commission-item\.pending-payout \.payout-count/);
  assert.match(css, /\.commission-item\.pending-payout \.payout-amount/);

  assert.match(main, /getElementById\('pendingAmount'\)\.textContent = shekels\(data\.pendingAmount\)/);

  // The card now reflects unpaid driver commissions, not blocked users or
  // pending order prices, each driver alone with the commissions page's own
  // calculation (integration/dashboard-stats.integration.js compares them).
  assert.match(stats, /const \{ unpaid \} = splitCommission\(/);
  assert.match(source('src/routes/adminCommissions.js'), /splitCommission\(/);
  assert.doesNotMatch(stats, /totalBlocked/);
});


test('paying dues is available from the dashboard card and driver details', () => {
  const index = source('src/views/admin/index.ejs');
  const main = source('src/public/js/main.js');
  const adminDrivers = source('src/routes/adminDrivers.js');

  const card = index.match(
    /<div class="commission-item pending-payout"[\s\S]*?<\/div><\/div>/,
  );
  assert.ok(card, 'the pending payout card must exist');
  assert.match(card[0], /data-admin-action="openListModal"/);
  assert.match(card[0], /data-admin-arg-1="payouts"/);

  // Clicking the card lists every driver with unpaid dues and a pay action.
  assert.match(main, /type === 'payouts'/);
  assert.match(main, /adminFetch\('\/admin\/commissions'\)/);
  assert.match(main, /driver\.paymentStatus !== 'paid'/);
  assert.match(main, /Number\(driver\.commission\) > 0/);
  assert.match(main, /دفع كل اللي عليه/);
  assert.match(main, /loadDashboardStats\(\)/);

  // The same action is present in the driver details panel.
  assert.match(main, /isPaid[\s\S]*دفع كل اللي عليه/);
  assert.match(main, /accountActionButton\('markPaid'/);

  // Driver search reports the real payment status.
  assert.match(
    adminDrivers,
    /splitCommission\(\s*orders,\s*match,?\s*\)/,
  );
  assert.match(adminDrivers, /unpaidCommission > 0/);
  assert.match(adminDrivers, /paymentStatus = 'reset'/);
});


test('commission counters can be reset for all drivers or one driver', () => {
  const index = source('src/views/admin/index.ejs');
  const main = source('src/public/js/main.js');
  const commissions = source('src/routes/adminCommissions.js');
  const userModel = source('src/models/User.js');
  const orderModel = source('src/models/Order.js');

  // The "reset all" button was taken off the dashboard (owner, 2026-12-12).
  assert.doesNotMatch(index, /data-admin-action="resetAllCommissions"/);
  assert.match(main, /adminFetch\('\/admin\/commissions\/reset-all'/);
  assert.match(main, /adminFetch\(`\/admin\/commissions\/reset\/\$\{driverId\}`/);
  assert.match(main, /resetDriverCommission/);
  assert.match(main, /تصفّر: سامحناه باللي عليه/);

  // Resetting returns the commission to the driver and clears the platform
  // commission, so it is no longer counted as platform revenue.
  assert.match(commissions, /router\.put\('\/reset-all'/);
  assert.match(commissions, /router\.put\('\/reset\/:id'/);
  assert.match(commissions, /providerEarning: \{/);
  assert.match(commissions, /\$add: \['\$providerEarning', '\$platformCommission'\]/);
  assert.match(commissions, /platformCommission: 0/);
  assert.match(commissions, /commissionWaivedAt/);
  assert.match(commissions, /commissionResetAt/);
  assert.match(userModel, /commissionResetAt/);
  assert.match(orderModel, /commissionWaivedAt/);
});


test('payment action stays separate from the commission reset action', () => {
  const main = source('src/public/js/main.js');
  const commissions = source('src/routes/adminCommissions.js');

  // Paying shows the original payment wording, not the reset wording.
  assert.match(main, /paymentStatus === 'paid'[\s\S]*?دفع كل اللي عليه/);
  assert.match(main, /resetDriverCommission/);
  assert.match(main, /صفّر اللي عليه \(سامحه\)/);

  // Paying clears any previous reset marker, so the status is "paid".
  assert.match(commissions, /driver\.commissionResetAt = null;/);
});


test('commissions table keeps pay and reset actions side by side', () => {
  const main = source('src/public/js/main.js');

  assert.match(main, /const payAction = hasDue/);
  assert.match(main, /const resetAction = `<button class="action-btn reset-commissions"/);
  // "Paid" opens the payment-code window (owner, 2026-12-12).
  assert.match(main, /class="action-btn pay-now"[^>]*data-admin-action="openPaymentCodeWindow"[^>]*>رمز تأكيد الدفع</);
  assert.match(main, /data-admin-action="resetDriverCommission"/);
  assert.match(main, /class="table-actions"/);
});

test('commission rows use the registered phone, with no service type', () => {
  const commissions = source('src/routes/adminCommissions.js');

  assert.match(commissions, /phone: primaryPhoneOf\(driver\)/);
  assert.doesNotMatch(commissions, /serviceType/);
  assert.match(commissions, /driver\.publicId \|\|/);
  assert.doesNotMatch(commissions, /phone: driver\.phone/);
});

test('manual commission payments leave an auditable payment record', () => {
  const commissions = source('src/routes/adminCommissions.js');
  const model = source('src/models/CommissionPayment.js');
  const index = source('src/index.js');
  const adminDrivers = source('src/routes/adminDrivers.js');

  assert.match(commissions, /CommissionPayment\.create/);
  assert.match(commissions, /amount: paidAmount/);
  assert.match(model, /driverId/);
  assert.match(model, /amount/);
  assert.match(model, /paidAt/);
  assert.match(index, /CommissionPayment\.createIndexes\(\)/);
  assert.match(adminDrivers, /CommissionPayment\.find/);
  assert.match(adminDrivers, /payments: commissionPayments/);
});
