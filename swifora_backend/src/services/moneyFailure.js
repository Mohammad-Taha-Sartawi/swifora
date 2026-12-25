// Answers a refused money action of the dashboard with its own message; any
// other error is a plain 500, without its details.
const { sendInternalServerFailure } = require('../security/errorResponse');
const { OrderActionError } = require('./orderEvents');
const { OwnCommissionError } = require('./ownCommission');
const { StoreBillingError } = require('./storeBilling');

const REFUSALS = [OrderActionError, OwnCommissionError, StoreBillingError];

function sendMoneyFailure(res, err) {
  if (!REFUSALS.some((Refusal) => err instanceof Refusal)) return sendInternalServerFailure(res, err);
  // [extra]: what the page needs to ask again (services/governorateChanges.js: the rep's name).
  return res.status(err.status).json({ success: false, ...err.extra, code: err.code, message: err.message });
}

module.exports = { sendMoneyFailure };
