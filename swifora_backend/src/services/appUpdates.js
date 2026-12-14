// App update notices: which version is the newest in the store, and whether
// an older one must be updated before use (models/AppUpdateNotice.js).
const AppUpdateNotice = require('../models/AppUpdateNotice');

const ANDROID_PACKAGE = 'com.swifora.app';
const ANDROID_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;

// The iPhone app's page in the App Store, from its Apple ID (App Store
// Connect > App Information > Apple ID). Until it is set the iPhone app is
// told of no update: there is no page to send it to.
function iosStoreUrl() {
  const id = String(process.env.IOS_APP_STORE_ID || '').trim();
  return /^\d{5,15}$/.test(id) ? `https://apps.apple.com/app/id${id}` : null;
}

const PLATFORMS = ['android', 'ios'];

/** The store page for [platform], or null when it has none (yet). */
function storeUrlFor(platform) {
  if (platform === 'android') return ANDROID_STORE_URL;
  if (platform === 'ios') return iosStoreUrl();
  return null;
}

// Android caps versionCode at 2100000000.
const MAX_APP_BUILD = 2100000000;

/** A build number (Android versionCode), or null when there is none. */
function parseAppBuild(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const text = String(raw).trim();
  if (!/^\d{1,10}$/.test(text)) return null;
  const value = Number(text);
  return value >= 1 && value <= MAX_APP_BUILD ? value : null;
}

const ACTIVE = { withdrawnAt: null };

/**
 * What the app at [build] on [platform] should be told: { update: false },
 * or the newest notice above it, mandatory if any notice above it is.
 */
async function updateFor(platform, build) {
  const storeUrl = storeUrlFor(platform);
  if (!storeUrl) return { update: false };
  const above = { platform, versionCode: { $gt: build }, ...ACTIVE };
  const [latest, mandatory] = await Promise.all([
    AppUpdateNotice.findOne(above).sort({ versionCode: -1, sentAt: -1 }).lean(),
    AppUpdateNotice.exists({ ...above, mandatory: true }),
  ]);
  if (!latest) return { update: false };
  return {
    update: true,
    mandatory: Boolean(mandatory),
    versionCode: latest.versionCode,
    title: latest.title,
    body: latest.body,
    storeUrl,
  };
}

module.exports = {
  ANDROID_PACKAGE,
  ANDROID_STORE_URL,
  MAX_APP_BUILD,
  PLATFORMS,
  parseAppBuild,
  storeUrlFor,
  updateFor,
};
