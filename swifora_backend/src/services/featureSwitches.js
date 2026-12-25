// Six features of the app the owner turns off, each alone (2026-12-24),
// while everything else goes on: all are on until he says otherwise, with
// his own words for the people and a start and end if he likes
// (services/appPauses.js has the same switch for the stores and new orders).
//
// Off means nothing NEW of it: what is written stays, and is still read.
//   chat       writing in an order's conversation, a driver's or a store's.
//              Reading it goes on. The support chat is never part of it.
//   pictures   a picture in an order's conversation, in the support chat or
//              with a report. Never the picture of a delivery (it is the
//              proof), a driver's papers, or a store's own pictures.
//   ratings    a new rating, of a driver, a customer or a store.
//   favorites  ♡ on a store, and «متاجري المفضلة». The list is kept.
//   deals      the offer prices of the stores. Customers see and pay the
//              item's own price; an order already sent keeps the prices it
//              was sent with. The offers are kept, and their days go on.
//   orderEdit  the customer's «عدّل الطلب» before anybody answers. The store
//              still edits a list order's items, and the team any order.
const { createPauses } = require('./appPauses');

const feature = (key, name, defaultMessage) => Object.freeze({ key, name, defaultMessage });
const FEATURES = Object.freeze({
  chat: feature('offOrderChat', 'محادثة الطلب', 'المحادثة بالطلبات متوقفة مؤقتاً. بتقدر تقرأ الرسائل القديمة، وللضروري اتصل بالطرف الثاني.'),
  pictures: feature('offPictures', 'الصور بالمحادثات', 'إرسال الصور متوقف مؤقتاً. ابعت رسالتك مكتوبة.'),
  ratings: feature('offRatings', 'التقييمات', 'التقييم متوقف مؤقتاً. طلبك مكتمل عادي بدون تقييم.'),
  favorites: feature('offFavorites', 'المتاجر المفضلة', 'المتاجر المفضلة متوقفة مؤقتاً. متاجرك المحفوظة ما راحت وبترجع معها.'),
  deals: feature('offDeals', 'خصومات المتاجر', 'عروض المتاجر متوقفة مؤقتاً. الأسعار هلأ بدون خصم.'),
  orderEdit: feature('offOrderEdit', 'تعديلات الطلب', 'تعديل الطلب متوقف مؤقتاً. إذا في غلط ألغِه واطلب من جديد.'),
});

const pauses = createPauses(FEATURES);

/** The refusal ({ status, body }) while [name] is off now, else null. */
async function featureRefusal(name) {
  const state = await pauses.stopped(name);
  if (!state) return null;
  const { message } = state;
  // The conversations read `message`, the rest of the app `error`.
  return { status: 409, body: { error: message, message, code: 'FEATURE_OFF', feature: name } };
}

/** Express middleware: refuses the request while [name] is off. */
function refuseWhenOff(name) {
  return async (req, res, next) => {
    try {
      const refused = await featureRefusal(name);
      return refused ? res.status(refused.status).json(refused.body) : next();
    } catch (error) {
      return next(error);
    }
  };
}

/** [items] as customers get them now: without their offers while «العروض» is off. */
async function withDealsAsAllowed(items) {
  return await pauses.stopped('deals') ? items.map((item) => ({ ...item, deal: null })) : items;
}

/**
 * For the app: { off: { chat: 'the owner's words' }, changesAt }. The app
 * hides what is in [off]; [changesAt] is when one starts or ends by itself.
 */
async function featuresForApp(now = Date.now()) {
  const states = await pauses.states();
  const off = {};
  for (const name of Object.keys(FEATURES)) {
    const state = await pauses.stopped(name);
    if (state) off[name] = state.message;
  }
  const times = Object.values(states)
    .filter((state) => state.enabled)
    .flatMap((state) => [state.startsAt, state.endsAt])
    .filter((time) => time && time.getTime() > now);
  return { off, changesAt: times.length ? new Date(Math.min(...times)).toISOString() : null };
}

module.exports = {
  FEATURES,
  featureRefusal,
  featureStates: pauses.states,
  featuresForApp,
  refuseWhenOff,
  resetFeaturesForTesting: pauses.reset,
  setFeature: pauses.set,
  withDealsAsAllowed,
};
