const ACCEPTABLE_OFFER_ORDER_STATES = Object.freeze(['pending', 'offered']);
const ORDER_TRANSITIONS = Object.freeze({
  accepted: 'fulfilling',
  fulfilling: 'completed',
});

// The reason kept on an order that ended because its customer's account was
// deleted (accountDeletion.js, storeOrders.js).
const CUSTOMER_DELETED_REASON = 'حُذف حساب الزبون';

function canAcceptOffer(status) {
  return ACCEPTABLE_OFFER_ORDER_STATES.includes(status);
}

function canAcceptOfferRecord(offerStatus, orderStatus) {
  return offerStatus === 'pending' && canAcceptOffer(orderStatus);
}

function nextProviderStatus(status) {
  return ORDER_TRANSITIONS[status] || null;
}

module.exports = {
  ACCEPTABLE_OFFER_ORDER_STATES,
  CUSTOMER_DELETED_REASON,
  canAcceptOffer,
  canAcceptOfferRecord,
  nextProviderStatus,
};