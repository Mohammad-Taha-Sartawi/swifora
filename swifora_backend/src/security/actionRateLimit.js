const {
  ipKeyGenerator,
  rateLimit,
} = require('express-rate-limit');

const ACTION_RATE_LIMIT_RESPONSE = Object.freeze({
  error: 'Too many requests. Please try again later.',
  code: 'RATE_LIMITED',
});

const ORDER_CREATE_WINDOW_MS = 10 * 60 * 1000;
const ORDER_CREATE_LIMIT = 5;
// A store ordering drivers for itself sends more (the owner, 2026-12-17).
const STORE_ORDER_CREATE_LIMIT = 10;
const ORDER_CREATE_IP_LIMIT = 20;

const OFFER_CREATE_WINDOW_MS = 10 * 60 * 1000;
const OFFER_CREATE_LIMIT = 30;
const OFFER_CREATE_IP_LIMIT = 90;

const CHAT_SEND_WINDOW_MS = 60 * 1000;
const CHAT_SEND_LIMIT = 30;
const CHAT_SEND_IP_LIMIT = 120;

const REPORT_CREATE_WINDOW_MS = 60 * 60 * 1000;
const REPORT_CREATE_LIMIT = 5;
const REPORT_CREATE_IP_LIMIT = 20;

const LOCATION_UPDATE_WINDOW_MS = 60 * 1000;
const LOCATION_UPDATE_LIMIT = 120;
const LOCATION_UPDATE_IP_LIMIT = 300;

// Taking an accepted offer back: rare in real use; repeated, it tells a
// driver "accepted" and "taken back" again and again.
const ACCEPTANCE_REVOKE_WINDOW_MS = 60 * 60 * 1000;
const ACCEPTANCE_REVOKE_LIMIT = 6;
const ACCEPTANCE_REVOKE_IP_LIMIT = 20;

const PUSH_TOKEN_WINDOW_MS = 60 * 60 * 1000;
const PUSH_TOKEN_LIMIT = 20;
const PUSH_TOKEN_IP_LIMIT = 60;

function authenticatedUserKey(req, prefix) {
  const userId =
    req.userId
    || req.authUser?._id
    || req.authUser?.id;

  if (userId) {
    return `${prefix}:user:${String(userId)}`;
  }

  return `${prefix}:ip:${ipKeyGenerator(
    typeof req.ip === 'string' && req.ip
      ? req.ip
      : 'unknown',
  )}`;
}

function createActionLimiter({
  prefix,
  windowMs,
  limit,
}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) =>
      authenticatedUserKey(req, prefix),
    handler: (_req, res) =>
      res.status(429).json(
        ACTION_RATE_LIMIT_RESPONSE,
      ),
  });
}

function createIpActionLimiter({
  prefix,
  windowMs,
  limit,
  // A page a person opens says it as a page (routes/repPage.js).
  refuse = (_req, res) =>
    res.status(429).json(
      ACTION_RATE_LIMIT_RESPONSE,
    ),
}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) =>
      `${prefix}:ip:${ipKeyGenerator(
        typeof req.ip === 'string' && req.ip
          ? req.ip
          : 'unknown',
      )}`,
    handler: refuse,
  });
}

const orderCreateLimiter = createActionLimiter({
  prefix: 'order-create',
  windowMs: ORDER_CREATE_WINDOW_MS,
  limit: ORDER_CREATE_LIMIT,
});

const storeOrderCreateLimiter = createActionLimiter({
  prefix: 'store-order-create',
  windowMs: ORDER_CREATE_WINDOW_MS,
  limit: STORE_ORDER_CREATE_LIMIT,
});

/** New direct orders: 5 in 10 minutes for a customer, 10 for a store. */
function ownerOrderCreateLimiter(req, res, next) {
  const limiter = req.userRole === 'store' ? storeOrderCreateLimiter : orderCreateLimiter;
  return limiter(req, res, next);
}

const orderCreateIpLimiter = createIpActionLimiter({
  prefix: 'order-create',
  windowMs: ORDER_CREATE_WINDOW_MS,
  limit: ORDER_CREATE_IP_LIMIT,
});

const offerCreateLimiter = createActionLimiter({
  prefix: 'offer-create',
  windowMs: OFFER_CREATE_WINDOW_MS,
  limit: OFFER_CREATE_LIMIT,
});

// A driver changing a price (an offer, or an accepted order's): each one
// tells the customer, so not without end.
const priceChangeLimiter = createActionLimiter({
  prefix: 'price-change',
  windowMs: OFFER_CREATE_WINDOW_MS,
  limit: OFFER_CREATE_LIMIT,
});

// A driver typing a code (the store's hand-over code, the customer's
// delivery code): the tries are counted on the order too; this keeps a
// burst of guesses from reaching it at all (2026-12-18 audit).
const CODE_ENTRY_WINDOW_MS = 60 * 1000;
const CODE_ENTRY_LIMIT = 10;
const codeEntryLimiter = createActionLimiter({
  prefix: 'code-entry',
  windowMs: CODE_ENTRY_WINDOW_MS,
  limit: CODE_ENTRY_LIMIT,
});

const offerCreateIpLimiter = createIpActionLimiter({
  prefix: 'offer-create',
  windowMs: OFFER_CREATE_WINDOW_MS,
  limit: OFFER_CREATE_IP_LIMIT,
});

const chatSendLimiter = createActionLimiter({
  prefix: 'chat-send',
  windowMs: CHAT_SEND_WINDOW_MS,
  limit: CHAT_SEND_LIMIT,
});

const chatSendIpLimiter = createIpActionLimiter({
  prefix: 'chat-send',
  windowMs: CHAT_SEND_WINDOW_MS,
  limit: CHAT_SEND_IP_LIMIT,
});

// The order chat (customer and driver) counts apart from support chat.
const orderChatSendLimiter = createActionLimiter({
  prefix: 'order-chat-send',
  windowMs: CHAT_SEND_WINDOW_MS,
  limit: CHAT_SEND_LIMIT,
});

const orderChatSendIpLimiter = createIpActionLimiter({
  prefix: 'order-chat-send',
  windowMs: CHAT_SEND_WINDOW_MS,
  limit: CHAT_SEND_IP_LIMIT,
});

const reportCreateLimiter = createActionLimiter({
  prefix: 'report-create',
  windowMs: REPORT_CREATE_WINDOW_MS,
  limit: REPORT_CREATE_LIMIT,
});

const reportCreateIpLimiter = createIpActionLimiter({
  prefix: 'report-create',
  windowMs: REPORT_CREATE_WINDOW_MS,
  limit: REPORT_CREATE_IP_LIMIT,
});

const locationUpdateLimiter = createActionLimiter({
  prefix: 'location-update',
  windowMs: LOCATION_UPDATE_WINDOW_MS,
  limit: LOCATION_UPDATE_LIMIT,
});

const locationUpdateIpLimiter = createIpActionLimiter({
  prefix: 'location-update',
  windowMs: LOCATION_UPDATE_WINDOW_MS,
  limit: LOCATION_UPDATE_IP_LIMIT,
});

const pushTokenLimiter = createActionLimiter({
  prefix: 'push-token',
  windowMs: PUSH_TOKEN_WINDOW_MS,
  limit: PUSH_TOKEN_LIMIT,
});

const pushTokenIpLimiter = createIpActionLimiter({
  prefix: 'push-token',
  windowMs: PUSH_TOKEN_WINDOW_MS,
  limit: PUSH_TOKEN_IP_LIMIT,
});

// Payment confirmation codes (8 digits): each account locks itself after
// a few wrong codes (services/commissionBilling.js); this also caps one
// address trying codes across many accounts.
const PAYMENT_CODE_WINDOW_MS = 60 * 60 * 1000;
const PAYMENT_CODE_IP_LIMIT = 30;

const acceptanceRevokeLimiter = createActionLimiter({
  prefix: 'acceptance-revoke',
  windowMs: ACCEPTANCE_REVOKE_WINDOW_MS,
  limit: ACCEPTANCE_REVOKE_LIMIT,
});

const acceptanceRevokeIpLimiter = createIpActionLimiter({
  prefix: 'acceptance-revoke',
  windowMs: ACCEPTANCE_REVOKE_WINDOW_MS,
  limit: ACCEPTANCE_REVOKE_IP_LIMIT,
});

const paymentCodeIpLimiter = createIpActionLimiter({
  prefix: 'payment-code',
  windowMs: PAYMENT_CODE_WINDOW_MS,
  limit: PAYMENT_CODE_IP_LIMIT,
});

module.exports = {
  ACTION_RATE_LIMIT_RESPONSE,
  acceptanceRevokeLimiter,
  acceptanceRevokeIpLimiter,
  PAYMENT_CODE_WINDOW_MS,
  PAYMENT_CODE_IP_LIMIT,
  paymentCodeIpLimiter,
  ORDER_CREATE_WINDOW_MS,
  ORDER_CREATE_LIMIT,
  STORE_ORDER_CREATE_LIMIT,
  ORDER_CREATE_IP_LIMIT,
  OFFER_CREATE_WINDOW_MS,
  OFFER_CREATE_LIMIT,
  OFFER_CREATE_IP_LIMIT,
  CHAT_SEND_WINDOW_MS,
  CHAT_SEND_LIMIT,
  CHAT_SEND_IP_LIMIT,
  REPORT_CREATE_WINDOW_MS,
  REPORT_CREATE_LIMIT,
  REPORT_CREATE_IP_LIMIT,
  LOCATION_UPDATE_WINDOW_MS,
  LOCATION_UPDATE_LIMIT,
  LOCATION_UPDATE_IP_LIMIT,
  PUSH_TOKEN_WINDOW_MS,
  PUSH_TOKEN_LIMIT,
  PUSH_TOKEN_IP_LIMIT,
  createActionLimiter,
  createIpActionLimiter,
  orderCreateLimiter,
  ownerOrderCreateLimiter,
  orderCreateIpLimiter,
  offerCreateLimiter,
  offerCreateIpLimiter,
  priceChangeLimiter,
  CODE_ENTRY_LIMIT,
  codeEntryLimiter,
  chatSendLimiter,
  chatSendIpLimiter,
  orderChatSendLimiter,
  orderChatSendIpLimiter,
  reportCreateLimiter,
  reportCreateIpLimiter,
  locationUpdateLimiter,
  locationUpdateIpLimiter,
  pushTokenLimiter,
  pushTokenIpLimiter,
};
