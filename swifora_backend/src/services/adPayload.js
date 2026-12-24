const { PRIMARY_GOVERNORATES, canonicalGovernorate } = require('./registrationLocation');

// Who sees an ad, by the names of the app's roles. «all» is customers and
// drivers: the stores have their own (models/Ad.js).
const AD_AUDIENCES = Object.freeze({
  all: ['customer', 'provider'],
  customers: ['customer'],
  providers: ['provider'],
  stores: ['store'],
});

// What a tap on the ad opens: nothing (''), a screen of the app
// ('app:<screen>'), a store's page for customers ('store:<store id>', the
// owner 2026-12-21) or a web page (an https:// address).
// The screens of each home that an ad may open (lib/screens: HomeScreen,
// ProviderHomeScreen, StoreHomeScreen). The first four are those that apps
// from before 2026-12-24 know.
const FIRST_SCREENS = Object.freeze(['create_order', 'my_orders', 'support', 'notifications']);
const AD_APP_SCREENS = Object.freeze({
  create_order: ['customer', 'store'],
  my_orders: ['customer', 'provider', 'store'],
  support: ['customer', 'provider', 'store'],
  notifications: ['customer', 'provider', 'store'],
  shop: ['customer'],
  deals: ['customer'],
  earnings: ['provider'],
  work_hours: ['provider'],
  catalog: ['store'],
  store_hours: ['store'],
  store_sales: ['store'],
  insurance_wallet: ['customer', 'provider', 'store'],
});
const MAX_AD_LINK_LENGTH = 500;

/** The stored link, '' for none, or undefined when it is not allowed. */
function normalizeAdLink(value) {
  const link = trimmed(value);
  if (!link) return '';
  if (link.length > MAX_AD_LINK_LENGTH) return undefined;

  if (link.startsWith('app:')) {
    return Object.hasOwn(AD_APP_SCREENS, link.slice(4)) ? link : undefined;
  }

  if (link.startsWith('store:')) {
    return /^[a-f0-9]{24}$/.test(link.slice(6)) ? link : undefined;
  }

  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' || !url.hostname) return undefined;
    if (url.username || url.password) return undefined;
    return url.toString();
  } catch (_) {
    return undefined;
  }
}

/** Whether a tap can open [link] for someone of [role]; a store's page is for customers. */
function linkOpensFor(link, role) {
  if (link.startsWith('app:')) return (AD_APP_SCREENS[link.slice(4)] || []).includes(role);
  if (link.startsWith('store:')) return role === 'customer';
  return true;
}

/** Whether an app from before 2026-12-24 has the screen of [link]. */
const olderAppOpens = (link) => !link.startsWith('app:') || FIRST_SCREENS.includes(link.slice(4));

function trimmed(value) {
  return typeof value === 'string'
    ? value.trim()
    : '';
}

function parseOptionalDate(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date
    : undefined;
}

/**
 * The governorates an ad shows in: names as text («نابلس، جنين») or a list;
 * [] for every one, undefined when one is not a governorate.
 */
function normalizeAdGovernorates(value) {
  // Something else is refused: it must not become everywhere.
  if (value !== undefined && typeof value !== 'string' && !Array.isArray(value)) return undefined;
  const names = Array.isArray(value) ? value : trimmed(value).split(/[,،]/);
  const chosen = [];
  for (const name of names) {
    if (typeof name !== 'string') return undefined;
    if (!name.trim()) continue;
    const governorate = canonicalGovernorate(name);
    if (!PRIMARY_GOVERNORATES.includes(governorate)) return undefined;
    if (!chosen.includes(governorate)) chosen.push(governorate);
  }
  // All of them chosen one by one is everywhere: people whose governorate
  // is not known see it too.
  return chosen.length === PRIMARY_GOVERNORATES.length ? [] : chosen;
}

function normalizeAdPayload(body = {}, { imageCount = 0 } = {}) {
  const title = trimmed(body.title);
  const description = trimmed(body.body);
  const audience = trimmed(body.audience) || 'all';
  const rawSortOrder = body.sortOrder;
  const sortOrder = rawSortOrder === undefined || rawSortOrder === ''
    ? 0
    : Number(rawSortOrder);
  const startsAt = parseOptionalDate(body.startsAt);
  const endsAt = parseOptionalDate(body.endsAt);
  const showCountdown = body.showCountdown === true
    || body.showCountdown === 'true';
  const isActive = body.isActive === undefined
    ? true
    : body.isActive === true || body.isActive === 'true';

  if (title.length > 120) {
    return {
      ok: false,
      message: 'عنوان الإعلان يجب ألا يتجاوز 120 حرفاً.',
    };
  }

  if (description.length > 300) {
    return {
      ok: false,
      message: 'نص الإعلان يجب ألا يتجاوز 300 حرف.',
    };
  }

  if (
    !title
    && !description
    && imageCount === 0
  ) {
    return {
      ok: false,
      message: 'أضف عنواناً أو نصاً أو صورة واحدة على الأقل للإعلان.',
    };
  }

  if (!Object.hasOwn(AD_AUDIENCES, audience)) {
    return {
      ok: false,
      message: 'الجهة المستهدفة غير صالحة.',
    };
  }

  if (
    !Number.isInteger(sortOrder)
    || sortOrder < 0
    || sortOrder > 9999
  ) {
    return {
      ok: false,
      message: 'ترتيب الإعلان يجب أن يكون رقماً بين 0 و9999.',
    };
  }

  if (startsAt === undefined || endsAt === undefined) {
    return {
      ok: false,
      message: 'تاريخ بداية أو نهاية الإعلان غير صالح.',
    };
  }

  // Every ad must end: the mobile apps stop showing it at that moment.
  if (!endsAt) {
    return {
      ok: false,
      message: 'تاريخ نهاية الإعلان مطلوب.',
    };
  }

  const link = normalizeAdLink(body.link);
  if (link === undefined) {
    return {
      ok: false,
      message: 'رابط الإعلان غير صالح. اختر شاشة من التطبيق أو أدخل رابطاً يبدأ بـ https://',
    };
  }

  // A screen none of its people have. (An ad for drivers may name a store's
  // page, as before: it shows, and opens nothing.)
  if ((link.startsWith('app:') || audience === 'stores')
    && !AD_AUDIENCES[audience].some((role) => linkOpensFor(link, role))) {
    return {
      ok: false,
      message: 'اللي بيفتحه الإعلان مش موجود عند الناس اللي اخترتهم. اختر شاشة ثانية أو غيّر الجهة المستهدفة.',
    };
  }

  const governorates = normalizeAdGovernorates(body.governorates);
  if (governorates === undefined) {
    return {
      ok: false,
      message: 'في محافظة مش معروفة. اختر المحافظات من القائمة.',
    };
  }

  if (startsAt && endsAt && endsAt <= startsAt) {
    return {
      ok: false,
      message: 'تاريخ نهاية الإعلان يجب أن يكون بعد تاريخ البداية.',
    };
  }

  return {
    ok: true,
    value: {
      title,
      body: description,
      audience,
      isActive,
      startsAt,
      endsAt,
      sortOrder,
      link,
      showCountdown,
      // Not sent (a dashboard opened before the choice was there): an ad
      // that is edited keeps where it shows.
      ...(body.governorates === undefined ? {} : { governorates }),
    },
  };
}

/** The store id of a 'store:<id>' link, else ''. */
function adStoreId(link) {
  const value = typeof link === 'string' ? link : '';
  return value.startsWith('store:') ? value.slice(6) : '';
}

function publicAd(ad) {
  return {
    _id: ad._id?.toString?.() || '',
    title: ad.title || '',
    body: ad.body || '',
    images: Array.isArray(ad.images) ? ad.images : [],
    startsAt: ad.startsAt || null,
    endsAt: ad.endsAt || null,
    link: ad.link || '',
    showCountdown: ad.showCountdown === true,
  };
}

module.exports = {
  AD_APP_SCREENS,
  adStoreId,
  AD_AUDIENCES,
  linkOpensFor,
  olderAppOpens,
  normalizeAdLink,
  normalizeAdPayload,
  publicAd,
};
