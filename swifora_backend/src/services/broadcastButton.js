// The button of a dashboard message (the owner, 2026-12-24): a short label,
// and what it opens, which is one of the things an ad opens, with the same
// checks (services/adPayload.js): a screen of the app, a store's page (for
// customers), or an https address.
const Store = require('../models/Store');
const { AD_APP_SCREENS, adStoreId, normalizeAdLink } = require('./adPayload');

const LABEL_MAX = 30;

// The screens each app can open from a message.
const BUTTON_SCREENS = Object.freeze({
  users: AD_APP_SCREENS,
  drivers: AD_APP_SCREENS.filter((screen) => screen !== 'create_order'),
  stores: AD_APP_SCREENS.filter((screen) => screen !== 'create_order'),
});

const NO_BUTTON = Object.freeze({ link: '', buttonLabel: '' });

const storeIsGone = async (link) => Boolean(adStoreId(link)) && !await Store.exists({ _id: adStoreId(link) });

/** The button a form sent: { link, buttonLabel } (both '' for none), or { error }. */
async function wantedButton(body, target) {
  const buttonLabel = typeof body.buttonLabel === 'string' ? body.buttonLabel.replace(/\s+/g, ' ').trim() : '';
  const link = normalizeAdLink(body.link);
  if (link === undefined) return { error: 'الزر: اختر شاشة من التطبيق، أو اكتب رابط بيبلّش بـ https://' };
  if (!link && !buttonLabel) return { ...NO_BUTTON };
  if (!link) return { error: 'كتبت كلام على الزر، بس ما اخترت شو بيفتح.' };
  if (!buttonLabel) return { error: 'اكتب الكلام اللي على الزر.' };
  if ([...buttonLabel].length > LABEL_MAX) return { error: `كلام الزر أطول من ${LABEL_MAX} حرف.` };
  if (link.startsWith('app:') && !BUTTON_SCREENS[target].includes(link.slice(4))) {
    return { error: 'هاي الشاشة مش موجودة بتطبيقهم. اختر شاشة ثانية.' };
  }
  if (adStoreId(link)) {
    if (target !== 'users') return { error: 'صفحة المتجر بتفتح عند الزبائن بس.' };
    if (await storeIsGone(link)) return { error: 'المتجر اللي اخترته للزر مش موجود.' };
  }
  return { link, buttonLabel };
}

/** Every store by name, for the lists «فتح صفحة متجر» of an ad and a message. */
async function storesToOpen() {
  const stores = await Store.find({}).select('name area governorate').sort({ name: 1 }).lean();
  return stores.map((store) => ({
    _id: String(store._id),
    name: store.name || '',
    area: store.area || '',
    governorate: store.governorate || '',
  }));
}

module.exports = { BUTTON_SCREENS, storeIsGone, storesToOpen, wantedButton };
