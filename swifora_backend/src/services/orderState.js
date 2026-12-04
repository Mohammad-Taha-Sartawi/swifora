const ACCEPTABLE_OFFER_ORDER_STATES = Object.freeze(['pending', 'offered']);
const ORDER_TRANSITIONS = Object.freeze({
  accepted: 'fulfilling',
  fulfilling: 'completed',
});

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
  canAcceptOffer,
  canAcceptOfferRecord,
  nextProviderStatus,
};