// A driver the team forbids to work outside his governorate (User.outsideBan,
// set in services/outsideGovernorate.js): what that means for an order, in one
// place for every path that finds drivers for one or shows a driver an order.
//
// Only an order from another governorate is held back, and only when it is
// picked up outside his own: when the team sends such an order to every driver
// of the governorate it is picked up in, it is an order at home for him.
const { governorateAliases, governorateKey } = require('./registrationLocation');

/** For a query of drivers: not forbidden (also matches who has no such field). */
const NOT_FORBIDDEN = Object.freeze({ 'outsideBan.at': null });

const isForbidden = (driver) => Boolean(driver?.outsideBan?.at);

/** «السبب: ...», as he reads it; '' without one. */
function reasonSentence(driver) {
  const reason = String(driver.outsideBan.reason || '').replace(/[.。]+$/, '');
  return reason ? `السبب: ${reason}.` : '';
}

/** What he is told where it is refused. */
function forbiddenText(driver) {
  return ['استقبال الطلبات برّا محافظتك ممنوع عنك من فريق سويفورا.', reasonSentence(driver), 'للاستفسار تواصل مع فريق الدعم.'].filter(Boolean).join(' ');
}

/** Whether [order] is kept from [driver] because he may not work outside. */
function heldOutside(driver, order) {
  return isForbidden(driver) && order?.crossGovernorate === true
    && governorateKey(driver) !== governorateKey(order);
}

/** For a query of the drivers of an order from another governorate. */
function mayTakeOutside(order) {
  return { $or: [NOT_FORBIDDEN, { governorate: { $in: governorateAliases(governorateKey(order)) } }] };
}

/** For a query of [driver]'s orders from other governorates: {} when nothing holds him. */
function outsideOrdersOf(driver) {
  return isForbidden(driver) ? { governorate: governorateKey(driver) } : {};
}

module.exports = { NOT_FORBIDDEN, forbiddenText, heldOutside, isForbidden, mayTakeOutside, outsideOrdersOf, reasonSentence };
