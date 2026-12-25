// Which governorate each dashboard request is about, for a staff member of
// some governorates only (services/staffPlaces.js). Every rule of
// ROUTE_RULES (services/adminPermissions.js) is here once:
//
//   of(kind, …)   one record by its id: his, or it answers as if it is not
//                 there (services/placeScope.js mayOpen). What the answer
//                 names beside it asks placeScope.js hisHere, or is of the
//                 models it reads by place ([only]);
//   rows(…)       a list, a count or a search: only his rows are read
//                 (placeScope.js runInPlaces);
//   same(why)     the same for everybody, and harmless;
//   refused(why)  for the whole platform: never his, whatever he is allowed.
//
// A route that is not here is refused for him, and test/staff-places.test.js
// fails until someone decides.
const { choosesPlaceIn, governorateOfForm, limitOf, placesText } = require('./staffPlaces');
const { governorateOfRecord, isThere, mayOpen, runInPlaces } = require('./placeScope');

const NOT_FOUND = 'مش موجود، أو مش من شغلك. حدّث الصفحة.';
const WHOLE_PLATFORM = 'هاد لكل المنصة، وحسابك لمحافظات محددة بس.';
const wrongPlace = (limit) => `اختار مكان من محافظاتك بس: ${placesText(limit)}.`;

const same = (why) => ({ as: 'same', why });
const refused = (why) => ({ as: 'refused', why });
const rows = (options = {}) => ({ as: 'rows', options });
/**
 * [param]: where its id is in the path; [only]: models still read by place
 * beside it; [also]: a check of what was sent with it → a refusal or null.
 */
const of = (kind, param = 'id', { only = null, names = [], also = null } = {}) => ({
  as: 'record', kind, param, options: only && { only, names }, also,
});
/** A new record: its place is in the form. [placesIn]: the form → the governorates it is for. */
const created = (also, placesIn = () => []) => ({ as: 'created', also, placesIn });

const refusal = (status, message, code) => ({ status, message, code });

/** The place in a form. [needed]: a form without one is refused (a new account); a new driver's fields have names of their own. */
const placeInForm = (needed, fields) => async (limit, req) => {
  const place = placeFrom(req.body, fields);
  if (!needed && place.governorate === undefined && place.area === undefined) return null;
  return choosesPlaceIn(limit, place) ? null : refusal(400, wrongPlace(limit), 'NOT_YOUR_PLACE');
};
const placeFrom = (body, [governorate, area] = ['governorate', 'area']) => ({ governorate: body?.[governorate], area: body?.[area] });
/** A new account, in the governorate of its form. */
const newAccount = (fields) => created(placeInForm(true, fields), (body) => [governorateOfForm(placeFrom(body, fields))]);
/** Another record named in the body: his too. */
const alsoIn = (kind, field, message) => async (limit, req) => {
  const id = req.body?.[field];
  return id === undefined || id === '' || await mayOpen(limit, kind, id) ? null : refusal(404, message, 'NOT_FOUND');
};

// Forms that may come with pictures: those are read later, in the route
// itself, which asks formRefusal by the same rule.
const FORMS = Object.freeze({
  // To one of his governorates, never to everybody.
  groupMessage: async (limit, body) => (body?.governorate && choosesPlaceIn(limit, { governorate: body.governorate })
    ? null : refusal(400, wrongPlace(limit), 'NOT_YOUR_PLACE')),
  // About his accounts and from them.
  teamReport: async (limit, body) => {
    for (const id of [body?.aboutId, body?.fromId]) {
      // eslint-disable-next-line no-await-in-loop
      if (id && !await mayOpen(limit, 'account', id)) return refusal(400, 'اختر الحساب من القائمة.', 'NOT_FOUND');
    }
    return null;
  },
});
/** The governorates such a form is for ('' for one nobody knows). */
const FORM_PLACES = Object.freeze({
  groupMessage: (body) => [governorateOfForm({ governorate: body?.governorate })],
  teamReport: (body) => Promise.all([body?.aboutId, body?.fromId].filter(Boolean).map((id) => governorateOfRecord('account', id))),
});
const isUpload = (req) => /^multipart\/form-data/i.test(String(req.headers?.['content-type'] || ''));
const inForm = (name) => {
  const read = FORMS[name];
  return async (limit, req) => (isUpload(req) ? null : read(limit, req.body));
};
/** A new record made with the form [name]. */
const madeWith = (name) => created(inForm(name), FORM_PLACES[name]);

// What a request to the owner is about (services/staffRequests.js): one of these, by its id.
const ASKED_ABOUT = Object.freeze(['account', 'store', 'order', 'storeOrder', 'report']);
/** The first true answer of [ask] for one of [kinds], or its last answer. */
async function firstOf(kinds, ask) {
  let answer;
  for (const kind of kinds) {
    // eslint-disable-next-line no-await-in-loop
    answer = await ask(kind);
    if (answer) return answer;
  }
  return answer;
}
const isHis = (limit, id) => firstOf(ASKED_ABOUT, (kind) => mayOpen(limit, kind, id));
/** A request to the owner: to see a page, or about a record of his. */
async function wantsHis(limit, body) {
  const { kind, targetId, actionId } = body || {};
  if (kind === 'view') return null;
  if (/All$/.test(String(kind))) return refusal(403, WHOLE_PLATFORM, 'NOT_FOR_YOUR_PLACES');
  const his = kind === 'commissionUndo' ? await mayOpen(limit, 'commissionAction', actionId) : await isHis(limit, targetId);
  return his ? null : refusal(404, NOT_FOUND, 'NOT_FOUND');
}

const SETTING = 'إعداد للمنصة كلها';
const OWNERS = 'للمدير فقط';

const driver = of('driver');
const user = of('user');
const store = of('store');
const order = of('order');
const storeOrder = of('storeOrder');
const report = of('report');
const chat = of('conversation', 'userId');
const groupMessage = of('broadcast');
const ROUTE_PLACES = Object.freeze({
  'GET /admin': same('الصفحة نفسها، بلا بيانات'),
  'PUT /admin/api/preferences': same('اختياره هو'),
  'GET /admin/api/quick-replies': same('ردود جاهزة'),
  'POST /admin/api/quick-replies': refused(OWNERS),
  'PUT /admin/api/quick-replies/:id': refused(OWNERS),
  'DELETE /admin/api/quick-replies/:id': refused(OWNERS),
  'GET /admin/push/config': same('جهازه هو'),
  'POST /admin/push/subscriptions': same('جهازه هو'),
  'DELETE /admin/push/subscriptions': same('جهازه هو'),
  'POST /admin/push/test': same('جهازه هو'),
  'POST /admin/activity/page': same('حركته هو'),
  'POST /admin/activity/attempt': same('حركته هو'),

  // Places.
  'GET /admin/areas': rows(),
  'GET /admin/areas/accounts': rows(),
  'GET /admin/areas/search': rows(),
  'GET /admin/places/catalog': same('أسماء الأماكن للقوائم'),
  'GET /admin/places': same('أسماء الأماكن وشو موقوف، بلا حسابات'),
  'POST /admin/places': refused('قائمة الأماكن لكل المنصة'),
  'PUT /admin/places': refused('قائمة الأماكن لكل المنصة'),
  'PUT /admin/places/stop': refused(OWNERS),
  'PUT /admin/places/open': refused(OWNERS),

  // The home page and the reports.
  'GET /admin/api/stats': rows(),
  'GET /admin/api/attention': rows({ names: ['User'] }),
  'GET /admin/api/commission-report': rows(),
  'GET /admin/api/commission-report/export.csv': rows(),
  'GET /admin/api/top-driver': rows(),
  'GET /admin/api/store-sales': rows(),
  'GET /admin/api/platform-report': rows(),

  // Settings and texts.
  'GET /admin/maintenance': same('شو موقوف بالتطبيق'),
  'PUT /admin/maintenance': refused(SETTING),
  'PUT /admin/maintenance/stores': refused(SETTING),
  'PUT /admin/maintenance/orders': refused(SETTING),
  'PUT /admin/maintenance/types/:type': refused(SETTING),
  'PUT /admin/maintenance/features/:feature': refused(SETTING),
  'GET /admin/code-deadline': refused(OWNERS),
  'PUT /admin/code-deadline': refused(OWNERS),
  ...Object.fromEntries([
    'payment-contact', 'offer-pricing', 'free-days', 'payment-code-hours', 'refusal-limit', 'store-times', 'support-hours',
    'support-names', 'contact-links', 'order-times', 'late-orders', 'cannot-deliver-limit', 'ad-display',
  ].flatMap((name) => ['GET', 'PUT'].map((method) => [`${method} /admin/money-settings/${name}`, refused(OWNERS)]))),
  // «المندوبين»: those of his governorates, to see only.
  'GET /admin/reps': rows(),
  ...Object.fromEntries([
    '', '/statement', '/statement.xlsx', '/statement/print', '/invoices', '/invoices/:invoiceId', '/invoices/:invoiceId/export.xlsx', '/invoices/:invoiceId/print',
  ].map((path) => [`GET /admin/reps/:id${path}`, of('rep')])),
  ...Object.fromEntries([
    'POST ', 'PUT /:id', 'POST /:id/stop', 'POST /:id/start', 'POST /:id/link', 'GET /:id/candidates', 'POST /:id/accounts',
    'POST /:id/accounts/:linkId/remove', 'POST /:id/payments', 'POST /:id/payments/:paymentId/undo', 'POST /:id/invoices',
  ].map((route) => [route.replace(' ', ' /admin/reps'), refused(OWNERS)])),
  // «حساب المصاري»: the platform's own money.
  ...Object.fromEntries([
    'GET ', 'POST /entries', 'PUT /entries/:id', 'POST /entries/:id/cancel', 'POST /entries/:id/restore', 'PUT /share',
    'PUT /rules/:id', 'POST /rules/:id/stop', 'POST /months/:month/close', 'POST /months/:month/open', 'GET /export.xlsx', 'GET /print',
  ].map((route) => [route.replace(' ', ' /admin/money-account'), refused(OWNERS)])),
  'GET /admin/texts/notices': refused(OWNERS),
  'PUT /admin/texts/notices/:key': refused(OWNERS),
  'GET /admin/texts/emails': refused(OWNERS),
  'PUT /admin/texts/emails/:key': refused(OWNERS),
  'POST /admin/texts/emails/:key/try': refused(OWNERS),
  'GET /admin/ready-texts': same('نصوص جاهزة'),
  'GET /admin/ready-texts/manage': refused(OWNERS),
  'PUT /admin/ready-texts/:list': refused(OWNERS),
  'GET /admin/server-health': refused(OWNERS),
  'GET /admin/server-health/alerts': refused(OWNERS),
  'GET /admin/server-health/backup': refused(OWNERS),
  'GET /admin/problems': refused(OWNERS),
  'POST /admin/problems/server/:id/solved': refused(OWNERS),
  'POST /admin/problems/mails/:id/resend': refused(OWNERS),
  'GET /admin/legal-versions': refused(OWNERS),
  'GET /admin/legal-versions/:key/people': refused(OWNERS),
  'GET /admin/legal-versions/:key/:number': refused(OWNERS),
  'POST /admin/legal-versions/:key/ask': refused(OWNERS),
  'POST /admin/legal-versions/:key/stop-asking': refused(OWNERS),
  'GET /admin/demo-kits': refused(OWNERS),
  'POST /admin/demo-kits': refused(OWNERS),
  'POST /admin/demo-kits/:id/stop': refused(OWNERS),
  'POST /admin/demo-kits/:id/start': refused(OWNERS),
  'POST /admin/demo-kits/:id/extend': refused(OWNERS),
  'POST /admin/demo-kits/:id/password': refused(OWNERS),
  'GET /admin/api/commission-settings': same('سعر العمولة، زي ما بيشوفه كل سائق'),
  'PUT /admin/api/commission-settings': refused(SETTING),
  'GET /admin/api/commission-plan-settings': same('سعر الخطط، زي ما بيشوفها كل سائق'),
  'PUT /admin/api/commission-plan-settings': refused(SETTING),
  'GET /admin/api/company-details': same('بيانات الشركة، مكتوبة على كل فاتورة'),
  'PUT /admin/api/company-details': refused(SETTING),
  'GET /admin/api/legal/:key': same('نص منشور'),
  'PUT /admin/api/legal/:key': refused(SETTING),

  // Old accounts' email.
  'GET /admin/email-confirmation': rows(),
  'PUT /admin/email-confirmation': refused(SETTING),
  'POST /admin/email-confirmation/send/:id': of('account'),
  'POST /admin/email-confirmation/message-link/:id': of('account'),

  // The insurance: a case is its order's, a wallet its account's.
  'GET /admin/insurance/settings': same('شغّال وكم الرسم'),
  'PUT /admin/insurance/settings': refused(SETTING),
  'GET /admin/insurance/cases': rows({ names: ['User', 'Store'] }),
  // Its balance whole; the cases, of his orders only.
  'GET /admin/insurance/accounts/:id': of('account', 'id', { only: ['InsuranceCase'] }),
  'POST /admin/insurance/cases/:id/decide': of('insuranceCase'),
  // Taken from a driver or a store of his: the route asks. Not read by place:
  // it pays the customer's debts, wherever those they harmed are.
  'POST /admin/insurance/customers/:id/credit': of('user', 'id', { also: alsoIn('order', 'orderId', 'الطلب غير موجود') }),
  'GET /admin/insurance/wallets': rows(),
  'POST /admin/insurance/cases/:id/forgive': of('insuranceCase'),
  'POST /admin/insurance/accounts/:id/compensate': of('account', 'id', { also: alsoIn('order', 'orderId', 'الطلب غير موجود') }),
  'POST /admin/insurance/customers/:id/refund': of('user'),
  'PUT /admin/insurance/accounts/:id/exemption': refused(OWNERS),
  'GET /admin/customer-refunds/:customerId': of('user', 'customerId'),
  'POST /admin/customer-refunds/:customerId': of('user', 'customerId'),
  'POST /admin/customer-refunds/:customerId/:id/cancel': of('user', 'customerId'),
  'POST /admin/commission-exemptions/order/:id': order,
  'POST /admin/commission-exemptions/storeOrder/:id': storeOrder,
  'POST /admin/commission-exemptions/order/:id/undo': order,
  'POST /admin/commission-exemptions/storeOrder/:id/undo': storeOrder,

  'GET /admin/api/order-lookup': rows({ names: ['User'] }),
  'GET /admin/account-reports/invoices': rows(),
  'GET /admin/account-reports/invoices/:id': of('invoice'),
  // Complete, orders of other governorates too: its money must add up. Their
  // people and words are left out (services/accountStatement.js).
  'GET /admin/account-reports/:kind/:id': of('account'),
  'GET /admin/account-reports/:kind/:id/export.csv': of('account'),

  // The files of the three kinds of accounts.
  ...Object.fromEntries([['drivers', driver, 'driver'], ['users', user, 'user'], ['stores', store, 'store']].flatMap(([path, place, kind]) => [
    [`GET /admin/${path}/:id/notes`, place],
    [`GET /admin/${path}/:id/notes/archive`, place],
    [`POST /admin/${path}/:id/notes`, place],
    [`DELETE /admin/${path}/:id/notes/:noteId`, place],
    [`GET /admin/${path}/:id/devices`, place],
    [`DELETE /admin/${path}/:id/blocks/:blockId`, place],
    [`GET /admin/${path}/:id/access`, place],
    [`POST /admin/${path}/:id/sign-out`, place],
    [`PUT /admin/${path}/:id/stops/chat`, place],
    [`PUT /admin/${path}/:id/stops/rating`, place],
    [`GET /admin/${path}/:id/changes`, place],
    [`PUT /admin/${path}/:id/account-verified`, place],
    [`PUT /admin/${path}/:id/status`, place],
    [`PUT /admin/${path}/:id/freeze-end`, place],
    [`PUT /admin/${path}/:id/password`, place],
    [`DELETE /admin/${path}/:id`, place],
    // Moved to another governorate, it leaves him: the owner's to do.
    [`PUT /admin/${path}/:id/profile`, of(kind, 'id', { also: placeInForm(false) })],
    [`GET /admin/${path}`, rows()],
    [`POST /admin/${path}`, newAccount(kind === 'driver' ? ['driverGovernorate', 'driverArea'] : undefined)],
  ])),
  ...Object.fromEntries([['drivers', driver, 'driver'], ['stores', store, 'store']].flatMap(([path, place, kind]) => [
    [`GET /admin/${path}/:id/governorate`, place],
    [`PUT /admin/${path}/:id/governorate`, of(kind, 'id', { also: placeInForm(true) })],
  ])),
  'GET /admin/drivers/:id/parts': driver,
  'GET /admin/stores/:id/parts': store,
  'PUT /admin/drivers/:id/badge-conditions/:key': driver,
  'POST /admin/drivers/:id/outside/off': driver,
  'PUT /admin/drivers/:id/outside/ban': driver,
  'DELETE /admin/drivers/:id/outside/ban': driver,
  'GET /admin/drivers/fake-places': rows(),
  'GET /admin/drivers/outside': rows(),
  'GET /admin/stopped-accounts': rows(),
  'GET /admin/driver-papers': rows(),
  'GET /admin/driver-papers/required': same('شو مطلوب لكل مركبة'),
  'PUT /admin/driver-papers/required': refused(OWNERS),
  'GET /admin/driver-papers/due/preview': refused(OWNERS),
  'POST /admin/driver-papers/due': refused(OWNERS),
  'POST /admin/driver-papers/due/cancel': refused(OWNERS),
  'POST /admin/driver-papers/:id/seen': driver,
  'GET /admin/driver-papers/reviews': rows(),
  'GET /admin/driver-papers/reviews/:id': driver,
  'GET /admin/driver-papers/reviews/:id/files/:documentId': driver,
  'POST /admin/driver-papers/reviews/:id/accept': driver,
  'POST /admin/driver-papers/reviews/:id/refuse': driver,
  'GET /admin/refused-signups': rows(),
  'POST /admin/refused-signups/drivers/:id/return': of('refusedSignup'),
  'POST /admin/refused-signups/stores/:id/return': of('refusedSignup'),

  // Ads.
  'GET /admin/ads/stats': refused('أرقام كل المنصة'),
  'GET /admin/ads/stats/:id': refused('أرقام كل المنصة'),
  'GET /admin/ads/stores': rows(),
  // The ads are for everybody; a store of another governorate is not named.
  'GET /admin/ads': rows({ whole: ['AdEventUser'] }),
  'POST /admin/ads': refused('الإعلانات لكل المنصة'),
  'PUT /admin/ads/:id': refused('الإعلانات لكل المنصة'),
  'PUT /admin/ads/:id/countdown': refused('الإعلانات لكل المنصة'),
  'PUT /admin/ads/:id/status': refused('الإعلانات لكل المنصة'),
  'DELETE /admin/ads/:id': refused('الإعلانات لكل المنصة'),

  // Stores.
  'GET /admin/stores/section-kinds': same('أنواع الأقسام'),
  'GET /admin/stores/sections': rows(),
  'POST /admin/stores/sections': refused('الأقسام لكل المنصة'),
  'PUT /admin/stores/sections/:id': refused('الأقسام لكل المنصة'),
  'DELETE /admin/stores/sections/:id': refused('الأقسام لكل المنصة'),
  'PUT /admin/stores/sections/:id/order': refused('الأقسام لكل المنصة'),
  'GET /admin/stores/requests': rows(),
  'POST /admin/stores/requests/:id/approve': of('pendingStore'),
  'DELETE /admin/stores/requests/:id/reject': of('pendingStore'),
  'GET /admin/stores/orders': rows({ names: ['User', 'Order'], whole: ['User'] }),
  'GET /admin/stores/pickup': same('شغّال أو لأ'),
  'PUT /admin/stores/pickup': refused(SETTING),
  'GET /admin/stores/own-delivery': same('شغّال أو لأ'),
  'PUT /admin/stores/own-delivery': refused(SETTING),
  'GET /admin/stores/billing': rows(),
  'GET /admin/stores/:id/billing': store,
  'PUT /admin/stores/free-month': refused('لكل المتاجر'),
  'PUT /admin/stores/:id/free-month': store,
  'PUT /admin/stores/:id/freeze-postponement': store,
  'PUT /admin/stores/:id/billing': store,
  'POST /admin/stores/:id/billing/payments': store,
  'POST /admin/stores/:id/billing/payments/:paymentId/undo': store,
  'POST /admin/stores/:id/billing/unlock-code': store,
  'POST /admin/stores/:id/billing/adjustments': store,
  'POST /admin/stores/:id/billing/code': store,
  'GET /admin/stores/:id/billing/invoices/:invoiceId': store,
  'GET /admin/stores/:id/billing/invoices/:invoiceId/print': store,
  'GET /admin/stores/image-reviews': rows(),
  'GET /admin/stores/:id/image-reviews': store,
  'GET /admin/stores/:id/catalog': store,
  'POST /admin/stores/:id/images/review': store,
  'POST /admin/stores/:id/images/approve-all': store,
  'PUT /admin/stores/:id/catalog/items/:itemId/hidden': store,
  'POST /admin/store-items/:id/categories': store,
  'POST /admin/store-items/:id/items': store,
  'PUT /admin/store-items/:id/items/:itemId': store,
  'PUT /admin/store-items/:id/items/:itemId/status': store,
  'DELETE /admin/store-items/:id/items/:itemId': store,
  'POST /admin/store-items/:id/items/:itemId/pictures': store,
  'DELETE /admin/store-items/:id/items/:itemId/pictures': store,
  'PUT /admin/store-items/:id/items/:itemId/pictures/main': store,
  'GET /admin/stores/deals': rows(),
  'GET /admin/stores/change-requests': rows(),
  'DELETE /admin/stores/:id/catalog/items/:itemId/deal': store,
  'GET /admin/stores/:id': store,
  'PUT /admin/stores/:id/images/:kind': store,
  'DELETE /admin/stores/:id/images/:kind': store,
  'POST /admin/stores/:id/change-requests/:requestId/reject': store,
  'PUT /admin/stores/:id/close': store,
  'PUT /admin/stores/:id/pin': store,
  'DELETE /admin/stores/:id/pin': store,
  'PUT /admin/stores/:id/direct-orders-block': store,
  'DELETE /admin/stores/:id/direct-orders-block': store,
  'DELETE /admin/stores/:id/pickup-app/old-phones': store,
  'PUT /admin/ratings/store/:account/:id': of('store', 'account'),
  'PUT /admin/ratings/driver/:account/:id': of('driver', 'account'),
  'PUT /admin/ratings/customer/:account/:id': of('user', 'account'),

  // Group messages: to his governorates only.
  'POST /admin/broadcast/:target': madeWith('groupMessage'),
  'GET /admin/broadcast/scheduled/:target': rows(),
  'POST /admin/broadcast/:target/scheduled': madeWith('groupMessage'),
  'PUT /admin/broadcast/:target/scheduled/:id': of('scheduledBroadcast', 'id', { also: inForm('groupMessage') }),
  'POST /admin/broadcast/:target/scheduled/:id/cancel': of('scheduledBroadcast'),
  'POST /admin/broadcast/:target/scheduled/:id/seen': refused(OWNERS),
  'GET /admin/broadcast/:target/messages/:id/unread': of('broadcast', 'id', { only: ['User', 'Store'] }),
  'GET /admin/broadcast/archive/:target': rows({ whole: ['BroadcastRecipient'] }),
  // Only his governorates are in the list (services/broadcastAudience.js).
  'GET /admin/broadcast/places': rows(),
  'GET /admin/broadcast/counts/:target': rows(),
  'GET /admin/broadcast/stores': rows(),
  'PUT /admin/broadcast/:target/messages/:id': groupMessage,
  'POST /admin/broadcast/:target/messages/:id/withdraw': groupMessage,
  'POST /admin/broadcast/:target/to/:userId': of('account', 'userId'),
  'GET /admin/broadcast/to/:userId': of('account', 'userId'),

  // The app's updates.
  'GET /admin/app-update': same('شو انبعت من تحديثات، بلا أسماء'),
  'GET /admin/app-update/old-apps': rows(),
  'POST /admin/app-update': refused('تحديث التطبيق لكل المنصة'),
  'POST /admin/app-update/:id/withdraw': refused('تحديث التطبيق لكل المنصة'),

  // Support: a conversation is its account's; a visitor's is nobody's.
  'GET /admin/chat/messages/:type/:id': of('account'),
  'POST /admin/chat/send/:type/:id': of('account'),
  'GET /api/chat/admin/conversations': rows(),
  'GET /api/chat/admin/messages/:userId': chat,
  'GET /api/chat/admin/images/:imageId': of('supportImage', 'imageId'),
  'POST /api/chat/admin/messages/:userId/read': chat,
  'POST /api/chat/admin/reply/:userId': chat,
  'GET /api/chat/admin/voice/:userId': refused(OWNERS),
  'PUT /api/chat/admin/voice/:userId': refused(OWNERS),
  'GET /api/chat/admin/lock/:userId': chat,
  'POST /api/chat/admin/lock/:userId/take': refused(OWNERS),
  'POST /api/chat/admin/lock/:userId/release': chat,
  'DELETE /api/chat/admin/resolve/:userId': chat,
  // Those of his among the ids sent.
  'POST /api/chat/admin/resolve-all': rows(),
  'GET /api/chat/admin/archive': rows(),
  'GET /api/chat/admin/archive/:key': of('conversation', 'key'),

  // Money of drivers.
  'GET /admin/commissions': rows({ whole: ['Order'] }),
  'PUT /admin/commissions/own-rate/:id': refused(OWNERS),
  'PUT /admin/commissions/reset-all': refused(OWNERS),
  'PUT /admin/commissions/reset/:id': driver,
  'PUT /admin/commissions/pay/:id': driver,
  'POST /admin/commissions/undo/:actionId': of('commissionAction', 'actionId'),
  'POST /admin/commissions/undo-batch/:batchId': refused(OWNERS),
  'POST /admin/commissions/paid-counter/start': refused(OWNERS),
  'POST /admin/commissions/paid-counter/undo': refused(OWNERS),
  'GET /admin/payment-confirmation/driver': rows({ whole: ['Order'] }),
  'GET /admin/payment-confirmation/:id': driver,
  'POST /admin/payment-confirmation/:id/code': driver,
  'POST /admin/payment-confirmation/:id/unlock-code': driver,

  // Asking the owner.
  'GET /admin/staff-requests': refused(OWNERS),
  'GET /admin/staff-requests/count': refused(OWNERS),
  // His own, about what is still his (services/staffRequests.js).
  'GET /admin/staff-requests/mine': rows(),
  'POST /admin/staff-requests': created(async (limit, req) => await wantsHis(limit, req.body)),
  'GET /admin/staff-requests/:id/files': refused(OWNERS),
  'GET /admin/staff-requests/:id/files/:fileId': refused(OWNERS),
  'POST /admin/staff-requests/:id/approve': refused(OWNERS),
  'POST /admin/staff-requests/:id/reject': refused(OWNERS),
  'POST /admin/staff-requests/:id/cancel': same('طلب بعته هو'),

  // Deletion requests and archived accounts.
  // With what stops each deletion, wherever its orders are.
  'GET /admin/deletion-requests': rows({ whole: ['Order', 'StoreOrder'] }),
  'POST /admin/deletion-requests/:id/approve': of('deletionRequest'),
  'POST /admin/deletion-requests/:id/decline': of('deletionRequest'),
  'GET /admin/deleted-accounts': rows(),
  'GET /admin/deleted-accounts/:id': of('deletedAccount', 'id', { only: ['Order', 'StoreOrder'] }),
  'GET /admin/deleted-accounts/:id/orders': of('deletedAccount', 'id', { only: ['Order', 'StoreOrder'] }),
  'GET /admin/deleted-accounts/:id/documents/:documentId': of('deletedAccount'),
  'POST /admin/deleted-accounts/:id/restore': of('deletedAccount'),
  'DELETE /admin/deleted-accounts/:id': of('deletedAccount'),

  // Drivers.
  'PUT /admin/drivers/:id/availability': driver,
  'PUT /admin/drivers/free-month': refused('لكل السائقين'),
  'PUT /admin/drivers/:id/free-month': driver,
  'PUT /admin/drivers/:id/freeze-postponement': driver,
  'PUT /admin/drivers/:id/commission-billing': driver,
  // The orders in it: those of his governorates, with their customers.
  'GET /admin/drivers/:id/reports': of('driver', 'id', { only: ['Order', 'RejectedOrder'] }),
  'GET /admin/drivers/licences': rows(),
  'POST /admin/drivers/licences/seen': rows(),
  'PUT /admin/drivers/:id/licence': driver,
  'GET /admin/drivers/:id/ratings': driver,
  'GET /admin/drivers/:id/cannot-deliver': driver,
  'POST /admin/drivers/:id/cannot-deliver/restart': driver,
  'GET /admin/drivers/waiting': rows(),
  'GET /admin/drivers/changes': rows(),
  'POST /admin/drivers/changes/seen': rows(),
  'POST /admin/drivers/:id/name-requests/:requestId/approve': driver,
  'POST /admin/drivers/:id/name-requests/:requestId/reject': driver,
  'GET /admin/drivers/search': rows(),
  'POST /admin/drivers/:id/profile-reports/clear': driver,
  'GET /admin/drivers/pending/:id/documents': of('pendingProvider'),
  'GET /admin/drivers/pending/:id/documents/:kind': of('pendingProvider'),
  'GET /admin/drivers/pending/:id/documents/files/:documentId': of('pendingProvider'),
  'GET /admin/drivers/documents/:id': driver,
  'GET /admin/drivers/documents/:id/:kind': driver,
  'GET /admin/drivers/documents/:id/files/:documentId': driver,
  'GET /admin/drivers/documents/:id/files/:documentId/preview': driver,
  'POST /admin/drivers/documents/:id': driver,
  'POST /admin/drivers/documents/:id/files/:documentId/show': driver,
  'DELETE /admin/drivers/documents/:id/files/:documentId': driver,
  'GET /admin/drivers/pending': rows(),
  'POST /admin/drivers/pending/:id': of('pendingProvider'),
  'POST /admin/drivers/pending/:id/approve': of('pendingProvider'),
  'DELETE /admin/drivers/pending/:id/reject': of('pendingProvider'),

  // Customers.
  'GET /admin/users/search': rows(),
  'POST /admin/users/:id/profile-reports/clear': user,
  'GET /admin/users/:id/store-refusals': user,
  'POST /admin/users/:id/store-refusals/restart': user,

  // Suggestions.
  'GET /admin/feedback': rows(),
  'PUT /admin/feedback/:id/read': of('feedback'),
  'PUT /admin/feedback/:id/implemented': of('feedback'),
  'PUT /admin/feedback/:id/reply': of('feedback'),
  'POST /admin/feedback/read-all': rows(),

  // Orders: with the people in them, wherever they live.
  'GET /admin/orders': rows({ names: ['User'], whole: ['User'] }),
  'GET /admin/orders/:id': order,
  ...Object.fromEntries([['orders', order], ['stores/orders', storeOrder]].flatMap(([path, place]) => [
    [`GET /admin/${path}/:id/file`, place],
    [`PUT /admin/${path}/:id/details`, place],
    [`GET /admin/${path}/:id/undo`, place],
    [`POST /admin/${path}/:id/undo`, place],
    [`POST /admin/${path}/:id/chat/:messageId/remove`, place],
    [`GET /admin/${path}/:id/notes`, place],
    [`GET /admin/${path}/:id/notes/archive`, place],
    [`POST /admin/${path}/:id/notes`, place],
    [`DELETE /admin/${path}/:id/notes/:noteId`, place],
    [`POST /admin/${path}/:id/cancel`, place],
  ])),
  'POST /admin/stores/orders/:id/accept': storeOrder,
  'POST /admin/stores/orders/:id/refuse': storeOrder,
  'POST /admin/stores/orders/:id/ready': storeOrder,
  'GET /admin/stores/orders/:id/chat': storeOrder,
  'GET /admin/stores/orders/:id/chat/images/:imageId': storeOrder,
  'GET /admin/orders/:id/location': order,
  // The drivers to choose from are his; the order's own is read by his id.
  'GET /admin/orders/:id/drivers': of('order', 'id', { only: ['User'], names: ['User'] }),
  'POST /admin/orders/:id/driver/remove': order,
  'POST /admin/orders/:id/driver/assign': of('order', 'id', { also: alsoIn('driver', 'driverId', 'السائق غير موجود') }),
  'POST /admin/orders/:id/widen': order,
  'POST /admin/orders/:id/codes/:code/unlock': order,
  'POST /admin/orders/:id/codes/:code/renew': order,
  'GET /admin/orders/:id/chat-images/:imageId': order,
  'GET /admin/orders/:id/delivery-photo': order,
  'POST /admin/orders/:id/resend': order,
  'POST /admin/orders/:id/complete': order,
  'POST /admin/orders/:id/end-suspension': order,
  'POST /admin/orders/:id/offers/:offerId/reject': order,

  // Reports.
  'GET /admin/reports/find/kinds': same('أنواع البلاغات'),
  'GET /admin/reports/find/people': rows(),
  'GET /admin/reports/find/staff': same('أسماء الموظفين'),
  'POST /admin/reports': madeWith('teamReport'),
  'PUT /admin/reports/:id/holder': report,
  'DELETE /admin/reports/:id/holder': report,
  'POST /admin/reports/:id/holder/mine': report,
  'DELETE /admin/reports/:id/holder/mine': report,
  'GET /admin/reports/:type': rows({ names: ['User'] }),
  'GET /admin/reports/:id/notes': report,
  'GET /admin/reports/:id/notes/archive': report,
  'POST /admin/reports/:id/notes': report,
  'DELETE /admin/reports/:id/notes/:noteId': report,
  'GET /admin/reports/detail/:id': report,
  'GET /admin/reports/images/:imageId': of('supportImage', 'imageId'),
  'POST /admin/reports/reply/:id': report,
  'PUT /admin/reports/:id/status': report,
  'DELETE /admin/reports/:id': report,

  // The team's accounts.
  ...Object.fromEntries([
    'GET /admin/staff', 'GET /admin/staff/activity', 'GET /admin/staff/activity/subjects', 'GET /admin/staff/activity/unseen',
    'POST /admin/staff/activity/seen', 'POST /admin/staff', 'PUT /admin/staff/:id', 'POST /admin/staff/:id/freeze',
    'POST /admin/staff/:id/unfreeze', 'POST /admin/staff/:id/reset-password', 'DELETE /admin/staff/:id',
    'PUT /admin/staff-access/:id/work-time', 'PUT /admin/staff-access/:id/alerts', 'GET /admin/staff-access/:id/devices',
    'DELETE /admin/staff-access/:id/devices/:device', 'DELETE /admin/staff-access/:id/devices',
    'POST /admin/staff-templates', 'PUT /admin/staff-templates/:id', 'DELETE /admin/staff-templates/:id',
    'GET /admin/approval-rules', 'PUT /admin/approval-rules', 'POST /admin/approval-rules/reset', 'PUT /admin/approval-rules/staff/:id',
  ].map((key) => [key, refused(OWNERS)])),
});

const keyOf = (rule) => `${rule.method} ${rule.path}`;
const placeOf = (rule) => (rule && Object.hasOwn(ROUTE_PLACES, keyOf(rule)) ? ROUTE_PLACES[keyOf(rule)] : null);

/**
 * What [matched] (adminPermissions.ruleFor) is for this [admin]:
 * { refusal: { status, message, code } } or { run(next) }.
 */
async function placeGate(admin, matched, req) {
  const limit = limitOf(admin);
  if (limit === null) return { run: (next) => next() };
  const place = placeOf(matched?.rule);
  if (!place || place.as === 'refused') return { refusal: refusal(403, WHOLE_PLATFORM, 'NOT_FOR_YOUR_PLACES') };
  if (place.as === 'record' && !await mayOpen(limit, place.kind, matched.params[place.param])) {
    return { refusal: refusal(404, NOT_FOUND, 'NOT_FOUND') };
  }
  const wrong = place.also && await place.also(limit, req);
  if (wrong) return { refusal: wrong };
  return { run: (next) => runInPlaces(limit, place.options || { only: [] }, next) };
}

/** The refusal of a form read in the route itself, or null. [name]: of FORMS. */
async function formRefusal(admin, name, body) {
  const limit = limitOf(admin);
  return limit === null ? null : FORMS[name](limit, body);
}

/** The record a request to the owner is about, as [the kinds it may be of, its id]. */
function askedRecord(request, matched) {
  const place = request.kind === 'action' ? placeOf(matched?.rule) : null;
  return place?.as === 'record'
    ? [[place.kind], matched.params[place.param]]
    : [ASKED_ABOUT, request.target?.id];
}

/**
 * The governorates of what a request asks for, kept with it: carried out, the
 * sign-up, the report or the account may not be there any more, nor its form.
 * [] when nobody knows.
 */
async function placesOfRequest(request, matched) {
  const [kinds, id] = askedRecord(request, matched);
  let places = id ? [await firstOf(kinds, (kind) => governorateOfRecord(kind, id))] : [];
  const made = request.kind === 'action' && !id ? placeOf(matched?.rule)?.placesIn : null;
  if (made) {
    let body = null;
    try { body = JSON.parse(request.call?.body || ''); } catch { /* It ran or was refused. */ }
    places = body ? await made(body) : [];
  }
  return places.every(Boolean) ? [...new Set(places)] : [];
}

/**
 * Whether a request [admin] sent to the owner before is still about his work
 * (he may have been limited since). [matched]: the rule of what it asks for.
 */
async function requestIsHis(admin, request, matched) {
  const limit = limitOf(admin);
  if (limit === null || request.kind === 'view') return true;
  if (request.kind === 'action') {
    const place = placeOf(matched?.rule);
    if (!place || place.as === 'refused') return false;
    // Not about one record (all of his read, his own page).
    if (['rows', 'same'].includes(place.as)) return true;
  }
  // The record says it best, where it is now; then what was kept of it.
  const [kinds, id] = askedRecord(request, matched);
  if (id && await firstOf(kinds, (kind) => mayOpen(limit, kind, id))) return true;
  if (id && await firstOf(kinds, (kind) => isThere(kind, id))) return false;
  const places = request.places || await placesOfRequest(request, matched);
  return places.length > 0 && places.every((governorate) => limit.includes(governorate));
}

/** Whether nothing [permission] opens is his: every route it is for is refused. */
function onlyForAll(permission, rules) {
  const its = rules.filter((rule) => rule.permission === permission);
  return its.length > 0 && its.every((rule) => placeOf(rule)?.as === 'refused');
}

module.exports = {
  NOT_FOUND, ROUTE_PLACES, WHOLE_PLATFORM, formRefusal, onlyForAll, placeGate, placeOf, placesOfRequest, requestIsHis, wrongPlace,
};
