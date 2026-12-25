// What still keeps an account from working, in words for the person himself.
// Four stops are lifted each by its own hand (the team's freeze, the freeze
// for unpaid dues, a licence that ran out, papers overdue), so the notice that
// one is lifted says «رجعت توصلك الطلبات» only when none of the others is left.
const { dayText, licenceExpired } = require('./driverLicence');
const { papersFrozen } = require('./driverStops');

/** [duesFrozenAt]: a driver's commissionBilling.frozenAt, a store's billing.frozenAt. Empty when nothing is left. */
function remainingStops({ status, duesFrozenAt = null, licenseExpiresOn = '', papersDue = null }, now = new Date()) {
  return [
    status !== 'active' && 'حسابك لسا مجمّد: للاستفسار تواصل مع فريق الدعم.',
    duesFrozenAt && 'لسا عليك مستحقات للمنصة: ادفعها حتى ترجع توصلك الطلبات.',
    licenceExpired({ licenseExpiresOn }, now)
      && `رخصتك خلصت يوم ${dayText(licenseExpiresOn)}: ابعت صورة الجديدة من «وثائقي» أو للدعم حتى ترجع توصلك الطلبات.`,
    papersFrozen({ papersDue }) && 'لسا ناقصك وثائق: ارفعها من «وثائقي» أو ابعتها للدعم حتى ترجع توصلك الطلبات.',
  ].filter(Boolean);
}

/** What still stops the driver himself once his dues' freeze is lifted. */
function leftForDriver(driver, now = new Date()) {
  return remainingStops({ status: driver.status, licenseExpiresOn: driver.licenseExpiresOn, papersDue: driver.papersDue }, now);
}

module.exports = { leftForDriver, remainingStops };
