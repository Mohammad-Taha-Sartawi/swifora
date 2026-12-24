// "رؤية أرباح المنصة والعمولات والمبالغ" (dashboard.money) is the switch for
// money in the dashboard: an account without it does not see the platform's
// commission on orders, nor what a driver owes or paid. The dashboard hides
// those rows, and the server leaves the amounts out of what it sends, so
// they are not in the browser at all. The money pages themselves
// (commissions, statements, invoices, payment codes) have their own
// permissions (services/adminPermissions.js MONEY_PERMISSIONS).
const { adminCan } = require('./adminPermissions');

const ORDER_MONEY_FIELDS = Object.freeze([
  'platformCommission', 'commissionVat', 'commissionVatPercent', 'providerEarning', 'commissionWaivedAt',
  'commissionOwnRate',
]);

const DRIVER_MONEY_FIELDS = Object.freeze([
  'commissionDue',
  'commissionAdjustment',
  'insuranceDue',
  'lastCommissionAction',
  'commissionBilling',
  'ownCommission',
  'codeLock',
]);

// The driver card's answer around the driver.
const DRIVER_ANSWER_MONEY_FIELDS = Object.freeze([
  'commission',
  'paidCommission',
  'netProfit',
  'last30Profit',
  'totalCommission',
]);

function canSeeMoney(adminUser) {
  return adminCan(adminUser, 'dashboard.money');
}

function omit(object, fields) {
  if (!object || typeof object !== 'object') return object;
  const copy = { ...object };
  fields.forEach((field) => { delete copy[field]; });
  return copy;
}

/**
 * Why a driver gets no orders ({ code, text } each, driverReach.js and
 * orderDrivers.js) in words for [adminUser]: that he is stopped is for all,
 * that he did not pay is money.
 */
function reasonTextsForAdmin(adminUser, reasons) {
  const seesMoney = canSeeMoney(adminUser);
  return reasons.map(({ code, text }) => (code === 'FROZEN' && !seesMoney ? 'خدمته موقوفة: اسأل المدير' : text));
}

// «عدم دفع عمولة المنصة» is one of the freeze window's own reasons, and staff
// write others like it.
const ABOUT_MONEY = /عمول|مستحق|مديون|(?:^|[^\u0600-\u06FF])(?:ال)?(?:دين|ديون|مصاري|فلوس)(?![\u0600-\u06FF])|دفع|سد(?:د|اد)|تسديد|شيكل|شيقل|₪/;

const aboutMoney = (reason) => ABOUT_MONEY.test(String(reason || ''));

/** A reason somebody wrote, for [seesMoney]: that it is about money is said, not what. */
function reasonForStaff(reason, seesMoney) {
  return !seesMoney && aboutMoney(reason) ? 'السبب مالي: اسأل المدير' : reason;
}

/** [order] as [adminUser] may see it. */
function orderForAdmin(adminUser, order) {
  return canSeeMoney(adminUser) ? order : omit(order, ORDER_MONEY_FIELDS);
}

/** The driver card's answer ({ driver, commission, ... }) for [adminUser]. */
function driverAnswerForAdmin(adminUser, answer) {
  if (canSeeMoney(adminUser)) return answer;
  const stripped = omit(answer, DRIVER_ANSWER_MONEY_FIELDS);
  stripped.driver = omit(answer.driver, DRIVER_MONEY_FIELDS);
  // The driver's orders stay (the orders report lists them), without
  // amounts; payments and the payment state go.
  const transactions = answer.driver?.financial?.transactions;
  stripped.driver.financial = {
    paymentStatus: '',
    payments: [],
    transactions: Array.isArray(transactions)
      ? transactions.map((transaction) => omit(transaction, ['amount']))
      : [],
  };
  stripped.moneyHidden = true;
  return stripped;
}

module.exports = {
  DRIVER_ANSWER_MONEY_FIELDS,
  DRIVER_MONEY_FIELDS,
  ORDER_MONEY_FIELDS,
  aboutMoney,
  canSeeMoney,
  driverAnswerForAdmin,
  orderForAdmin,
  reasonForStaff,
  reasonTextsForAdmin,
};
