// Dashboard alerts sent as Web Push to the admins' browsers, so a new
// support message, driver sign-up, report or deletion request is noticed
// even while the dashboard is closed. The open dashboard shows its own
// alerts (tab title, icon, sound) from the live updates.
//
// Turned on by WEB_PUSH_VAPID_PUBLIC_KEY and WEB_PUSH_VAPID_PRIVATE_KEY
// (generate once with `npx web-push generate-vapid-keys`); without them
// nothing is sent and the dashboard offers only the in-page alerts.
//
// The messages carry no personal data: only what kind of item arrived. The
// one exception is a staff member's request to the owner, which names the
// staff member and what they ask (the payload is encrypted for the owner's
// browser; the push service cannot read it).
const webPush = require('web-push');
const AdminPushSubscription = require('../models/AdminPushSubscription');
const { recipientsOf } = require('./alertRecipients');
const { permissionLabel } = require('./permissionVersions');
const { mayOpen } = require('./placeScope');
const { limitOf, placesText } = require('./staffPlaces');

const KINDS = Object.freeze({
  support: { title: 'رسالة دعم جديدة', body: 'وصلت رسالة جديدة على محادثات الدعم.', page: 'support-chat' },
  'pending-driver': { title: 'سائق جديد بيستنى الموافقة', body: 'وصل طلب انضمام من سائق جديد.', page: 'pending-providers' },
  'pending-store': { title: 'متجر جديد بيستنى الموافقة', body: 'وصل طلب انضمام من متجر جديد.', page: 'store-requests' },
  // «اطلب تغيير بيانات المتجر» (services/storeChangeRequests.js).
  'store-change': { title: 'طلب تغيير بيانات متجر', body: 'طلب متجر تغيير بياناته (الاسم أو العنوان أو غيرها).', page: 'store-changes' },
  // A driver's new name or number, and his licence (services/driverNameRequests.js,
  // accountChanges.js, driverLicence.js).
  'driver-name-change': { title: 'سائق بدّه يغيّر اسمه', body: 'كتب سائق اسم جديد بالتطبيق. بيضل اسمه القديم لحد ما توافق أو ترفض.', page: 'driver-changes' },
  'driver-phone-change': { title: 'سائق غيّر رقم تلفونه', body: 'غيّر سائق رقم تلفونه من التطبيق. شوف الرقم القديم والجديد.', page: 'driver-changes' },
  'driver-licence': { title: 'رخصة سائق خلصت أو قرّبت', body: 'في سائق رخصته خلصت أو بتخلص خلال شهر. افتح «رخص خلصت أو قرّبت».', page: 'driver-licences' },
  // A driver sent a paper from his app, without a sound (services/driverPapers.js).
  'driver-paper': { title: 'سائق رفع وثيقة', body: 'رفع سائق وثيقة من تطبيقه، وصارت بملفه. افتح «سائقين ناقصهم وثائق».', page: 'driver-papers', quiet: true },
  // His vehicle with its papers, to accept or refuse (services/paperReviews.js).
  'driver-papers-review': { title: 'وثائق سائق بتستنى موافقتك', body: 'سائق بعت نوع مركبته ووثائقها. افتح «وثائق بتستنى موافقتك»، قارن، واقبل أو ارفض.', page: 'driver-paper-reviews' },
  // A made-up place, once a day for a driver, without a sound (services/fakePlace.js).
  'fake-place': { title: 'سائق بعت مكان مش حقيقي', body: 'حاول تلفون سائق يبعت مكان مش حقيقي، وما انقبل. افتح «سائقين موقعهم مش حقيقي».', page: 'fake-places', quiet: true },
  'store-no-driver': { title: 'طلب متجر ما أخده سائق', body: 'طلب جاهز عند متجر، وصار 10 دقايق وما أخده سائق، فانبعت لكل سائقين المحافظة.', page: 'store-orders' },
  // «استلام من المحل» (services/storePickupFlow.js): a ready order nobody
  // closed for 24 hours, and one stuck at a store on an old app.
  'store-pickup-unconfirmed': { title: 'المتجر ما أكّد إنه سلّم الطلب', body: 'صار 24 ساعة على طلب بيستلمه الزبون من المحل، أو بيوصّله المتجر بنفسه، والمتجر ما سكّره. تسكّر الطلب لحاله وما انحسب. اسأل المتجر.', page: 'store-orders' },
  'store-pickup-old-app': { title: 'طلب استلام واقف عند متجر نسخته قديمة', body: 'كبس متجر «جاهز» على طلب استلام من المحل من نسخة قديمة، وما زبط. اطلب منه يحدّث التطبيق، أو الغي الطلب من «طلبات المتاجر».', page: 'store-orders' },
  // Finished without the customer's code (services/deliveryCompletion.js).
  'delivery-unconfirmed': { title: 'تسليم بدون رمز والزبون ما أكّد', body: 'سلّم سائق طلب بدون رمز الاستلام، والزبون ما أكّد بالوقت. الطلب ما بيكمل لحاله: احكي مع الزبون، وبعدها كمّله من الطلبات المتأخرة.', page: 'orders' },
  'driver-report': { title: 'شكوى جديدة على سائق', body: 'وصلت شكوى جديدة على سائق.', page: 'driver-reports' },
  'user-report': { title: 'شكوى جديدة على زبون', body: 'وصلت شكوى جديدة على زبون.', page: 'user-reports' },
  'store-report': { title: 'شكوى جديدة على متجر', body: 'وصلت شكوى جديدة على متجر.', page: 'store-reports' },
  // Handed to one staff member (services/reportHolders.js), who alone is told.
  'report-given': { title: 'شكوى صارت معك', body: 'زميلك سلّمك شكوى تتابعها.', page: 'driver-reports' },
  'deletion-request': { title: 'طلب حذف حساب جديد', body: 'وصل طلب جديد لحذف حساب.', page: 'deletion-requests' },
  feedback: { title: 'اقتراح جديد', body: 'وصل اقتراح أو ملاحظة جديدة على التطبيق.', page: 'feedback' },
  // A customer signed up (routes/auth.js); the body names them.
  'new-customer': { title: 'زبون جديد سجّل', body: 'سجّل زبون جديد بالتطبيق.', page: 'users' },
  // Blocked phones and numbers (services/accountBans.js).
  'account-review': { title: 'حساب جديد بيستنى موافقتك', body: 'سجّل زبون من تلفون ممنوع أو برقم ممنوع، وحسابه بيستنى موافقتك.', page: 'users' },
  'blocked-device-login': { title: 'دخول من تلفون ممنوع', body: 'حساب شغّال دخل من تلفون منعتوه بسبب حساب ثاني مجمّد. شوف التلفونات بملف الحساب.', page: 'users' },
  // Security: to the owner, and to the account concerned.
  'new-device': { title: 'دخول من جهاز جديد', body: 'حدا دخل على لوحة التحكم من جهاز أو متصفح جديد. شوف «سجل حركات الموظفين».', page: 'staff-activity' },
  'new-device-self': { title: 'دخول على حسابك من جهاز جديد', body: 'حدا دخل على حسابك بلوحة التحكم من جهاز جديد. إذا مش إنت، خبّر المدير فوراً.', page: 'dashboard' },
  'login-lockout': { title: 'محاولات دخول غلط كثيرة', body: 'وقف الدخول شوي على واحد من حسابات اللوحة، بعد محاولات غلط كثيرة. شوف «سجل حركات الموظفين».', page: 'staff-activity' },
  'login-lockout-self': { title: 'محاولات دخول غلط على حسابك', body: 'وقف الدخول شوي على حسابك، بعد محاولات غلط كثيرة. إذا مش إنت، خبّر المدير.', page: 'dashboard' },
  // The owner's password is being changed through an emailed link
  // (services/adminPasswordReset.js); sent before the change signs out
  // every device.
  'password-reset': { title: 'كلمة سر المدير عم تتغيّر', body: 'هلأ عم تتغيّر كلمة سرك بلوحة التحكم، من رابط انبعت على إيميلك. إذا مش إنت، اطلب رابط جديد فوراً وشوف إيميلك.', page: 'dashboard' },
  'staff-activity': { title: 'حركات جديدة للموظفين', body: 'الموظفين عملوا حركات جديدة. افتح «سجل حركات الموظفين» وشوفها.', page: 'staff-activity' },
  // A staff member asks the owner (services/permissionRequests.js,
  // services/staffRequests.js); the body says who and what (alertStaffRequest).
  'staff-request': { title: 'طلب من موظف بيستنى جوابك', body: 'موظف طلب إشي مش مسموح إله. افتح «طلبات الموظفين» ووافق أو ارفض.', page: 'staff-requests' },
  // One that was scheduled (services/broadcastSchedule.js); the body says which and why.
  'broadcast-missed': { title: 'رسالة مجدولة ما انبعتت', body: 'في رسالة جماعية كان إلها موعد وما انبعتت. افتح صفحة الرسائل.', page: 'dashboard' },
  // The disk, memory or processor is running out (services/serverHealth.js);
  // the body says which, and how much is left.
  'server-health': { title: 'تنبيه من السيرفر', body: 'في إشي بالسيرفر قرّب يتعبّى. افتح «صحة السيرفر».', page: 'server-health' },
  // The nightly backup failed or is late (services/backupStatus.js).
  backup: { title: 'نسخة الأمان بدها انتباهك', body: 'آخر نسخة أمان من البيانات ما نجحت أو تأخرت. افتح «نسخة الأمان من البيانات».', page: 'backup-status' },
  // "Try the alert" in the dashboard: only to the admin who pressed it.
  test: { title: 'تجربة تنبيه سويفورا', body: 'التنبيهات شغّالة على هالجهاز.', page: 'dashboard' },
});

// Who is told: only accounts allowed to see that section.
const KIND_PERMISSIONS = Object.freeze({
  support: 'chat.view',
  'pending-driver': 'registrations.view',
  'pending-store': 'stores.view',
  'store-change': 'stores.view',
  'driver-name-change': 'drivers.view',
  'driver-phone-change': 'drivers.view',
  'driver-licence': 'drivers.view',
  'driver-paper': 'drivers.view',
  'driver-papers-review': 'drivers.documentsManage',
  'fake-place': 'drivers.view',
  'store-no-driver': 'stores.view',
  'store-pickup-unconfirmed': 'stores.view',
  'store-pickup-old-app': 'stores.view',
  'delivery-unconfirmed': 'orders.view',
  'driver-report': 'reports.view',
  'user-report': 'reports.view',
  'store-report': 'reports.view',
  'report-given': 'reports.view',
  'deletion-request': 'deletionRequests.view',
  feedback: 'feedback.view',
  'new-customer': 'users.view',
  'account-review': 'users.status',
  'blocked-device-login': 'users.status',
  'new-device': 'owner',
  'new-device-self': 'self',
  'login-lockout': 'owner',
  'login-lockout-self': 'self',
  'staff-activity': 'owner',
  'staff-request': 'owner',
  'password-reset': 'owner',
  'server-health': 'owner',
  'broadcast-missed': 'owner',
  backup: 'owner',
  test: 'self',
});

// One alert of a kind at most this often: a burst of chat messages makes
// one notification, not ten.
const COOLDOWN_MS = 15 * 1000;
// Staff work in bursts: at most one "new activity" alert in five minutes.
const KIND_COOLDOWN_MS = Object.freeze({ 'staff-activity': 5 * 60 * 1000 });
// A message waits at most an hour for a device that is offline.
const TTL_SECONDS = 60 * 60;

// The browsers' own push services. A subscription pointing anywhere else
// is refused, so the server never posts to an address chosen by a client.
const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
];
const PUSH_SERVICE_HOST_SUFFIXES = ['.notify.windows.com', '.push.apple.com'];

const lastSentAt = new Map();
let sender = null;
let configuredKey = null;

function vapidConfig() {
  const publicKey = String(process.env.WEB_PUSH_VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(process.env.WEB_PUSH_VAPID_PRIVATE_KEY || '').trim();
  const subject = String(process.env.WEB_PUSH_SUBJECT || '').trim() || 'https://swifora.com';
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

/** The key browsers subscribe with, or '' when alerts are not set up. */
function publicKey() {
  return vapidConfig()?.publicKey || '';
}

function isConfigured() {
  return Boolean(vapidConfig());
}

function isAllowedPushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.includes(host)
    || PUSH_SERVICE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function defaultSender() {
  const config = vapidConfig();
  if (!config) return null;
  const key = `${config.publicKey}|${config.privateKey}|${config.subject}`;
  if (configuredKey !== key) {
    webPush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
    configuredKey = key;
  }
  return (subscription, payload, options) =>
    webPush.sendNotification(subscription, payload, options);
}

/** Of the limited staff among [admins], those one of [about] is in the governorates of. */
async function thoseItIsFor(admins, about) {
  const his = new Map();
  for (const admin of admins) {
    const limit = limitOf(admin);
    const key = placesText(limit);
    if (his.has(key)) continue;
    let found = false;
    for (const [kind, id] of about) {
      // eslint-disable-next-line no-await-in-loop
      if (await mayOpen(limit, kind, id)) { found = true; break; }
    }
    his.set(key, found);
  }
  return admins.filter((admin) => his.get(placesText(limitOf(admin))));
}

/**
 * Tells the subscribed devices of whoever hears of [kind] now (or only
 * [adminId]'s; services/alertRecipients.js) that an item of it arrived. Never throws; callers do not wait for it.
 * [about]: the records it is about, [[kind, id], …] (services/placeScope.js):
 * a staff member of some governorates hears only of his, and of nothing
 * without it.
 */
async function notifyAdmins(kind, { now = Date.now(), adminId = null, body = '', tag = '', page = '', about = [] } = {}) {
  const base = KINDS[kind];
  if (!base) return { sent: 0 };
  const message = { ...base, ...(body ? { body } : {}), ...(page ? { page } : {}) };
  const send = sender || defaultSender();
  if (!send) return { sent: 0 };
  // A request names itself (tag): two requests close together are two alerts.
  const cooldownKey = `${kind}:${adminId || 'all'}:${tag}`;
  const cooldown = KIND_COOLDOWN_MS[kind] || COOLDOWN_MS;
  const waits = (key) => now - (lastSentAt.get(key) || 0) < cooldown;
  const throttled = waits(cooldownKey);
  if (throttled && (adminId || about.length === 0)) return { sent: 0, throttled: true };
  if (!throttled) lastSentAt.set(cooldownKey, now);

  try {
    const all = await recipientsOf(kind, KIND_PERMISSIONS[kind] || 'owner', { adminId, now: new Date(now) });
    let admins = all;
    if (!adminId) {
      // Each limited member has a cooldown of his own: an item of another
      // governorate, which he was not told of, must not hide his.
      const ownKey = (admin) => `${cooldownKey}:${admin._id}`;
      const limited = all.filter((admin) => limitOf(admin) !== null && !waits(ownKey(admin)));
      const his = about.length > 0 && limited.length > 0 ? await thoseItIsFor(limited, about) : [];
      his.forEach((admin) => lastSentAt.set(ownKey(admin), now));
      admins = [...(throttled ? [] : all.filter((admin) => limitOf(admin) === null)), ...his];
      if (throttled && admins.length === 0) return { sent: 0, throttled: true };
    }
    const versions = new Map(admins.map((admin) => [String(admin._id), Number(admin.sessionVersion) || 0]));
    const subscriptions = await AdminPushSubscription.find({ adminId: { $in: [...versions.keys()] } }).lean();
    const current = subscriptions.filter(
      (sub) => versions.get(String(sub.adminId)) === (Number(sub.sessionVersion) || 0),
    );

    const payload = JSON.stringify({ kind, tag: `swifora-admin-${kind}${tag ? `-${tag}` : ''}`, ...message });
    const options = { TTL: TTL_SECONDS, urgency: 'high', topic: kind.replace(/[^A-Za-z0-9_-]/g, '') };
    const results = await Promise.all(current.map(async (sub) => {
      try {
        await send({ endpoint: sub.endpoint, keys: sub.keys }, payload, options);
        return { id: sub._id, ok: true };
      } catch (error) {
        // 404/410: the browser dropped this subscription; forget it.
        const gone = error?.statusCode === 404 || error?.statusCode === 410;
        return { id: sub._id, ok: false, gone };
      }
    }));

    const gone = results.filter((r) => r.gone).map((r) => r.id);
    const delivered = results.filter((r) => r.ok).map((r) => r.id);
    await Promise.all([
      gone.length ? AdminPushSubscription.deleteMany({ _id: { $in: gone } }) : null,
      delivered.length
        ? AdminPushSubscription.updateMany({ _id: { $in: delivered } }, { $set: { lastSentAt: new Date(now) } })
        : null,
    ]);
    return { sent: delivered.length, removed: gone.length };
  } catch (error) {
    console.error('Admin alert push failed:', error?.message || 'unknown error');
    return { sent: 0 };
  }
}

/**
 * A security event on [admin]'s account: the owner is told, and so is the
 * account itself when it is a staff account.
 */
function alertSecurityEvent(kind, admin) {
  notifyAdmins(kind).catch(() => {});
  if (admin && admin.isOwner !== true && KINDS[`${kind}-self`]) {
    notifyAdmins(`${kind}-self`, { adminId: admin._id || admin.id }).catch(() => {});
  }
}

/**
 * A staff member asked the owner for something they may not do: the owner's
 * devices say who, and what («فلان ما عنده صلاحية ... وبدو: ...»).
 */
function staffRequestAlertText(request) {
  const who = String(request?.adminName || request?.adminEmail || 'موظف').trim();
  const details = request?.details || {};
  const target = request?.target?.label ? ` (${request.target.label})` : '';
  let text;
  if (request?.kind === 'view') {
    text = `${who} مش مسموح إله ${details.page ? `عرض «${details.page}»` : 'يشوف صفحة'}، وبدو يشوفها.`;
  } else if (request?.kind === 'action' && !request.byRule) {
    const permission = permissionLabel(request.permission) || request.permission || '';
    text = `${who} مش مسموح إله «${permission}»، وبدو: ${details.action || 'إجراء'}${target}.`;
  } else {
    text = `${who} بدو موافقتك على: ${request?.summary || 'إجراء حساس'}`;
  }
  const clipped = text.length > 220 ? `${text.slice(0, 219)}…` : text;
  return `${clipped} افتح «طلبات الموظفين» لتوافق أو ترفض.`;
}

function alertStaffRequest(request) {
  notifyAdmins('staff-request', {
    body: staffRequestAlertText(request),
    tag: String(request?._id || request?.id || ''),
  }).catch(() => {});
}

/**
 * A customer signed up: the team's devices say who (the owner, 2026-12-16).
 * Several close together make one alert (the cooldown).
 */
function newCustomerAlertText(user) {
  const name = String(user?.fullName || '').trim().slice(0, 60);
  const where = String(user?.governorate || user?.area || '').trim().slice(0, 40);
  if (!name) return KINDS['new-customer'].body;
  return `سجّل زبون جديد: ${name}${where ? ` (${where})` : ''}.`;
}

function alertNewCustomer(user) {
  notifyAdmins('new-customer', { body: newCustomerAlertText(user), about: [['account', user?._id]] }).catch(() => {});
}

/** Fire-and-forget form for route handlers; [about] as in notifyAdmins. */
function alertAdmins(kind, about = []) {
  notifyAdmins(kind, { about }).catch(() => {});
}

function setSenderForTesting(fn) {
  sender = fn;
}

function resetForTesting() {
  sender = null;
  lastSentAt.clear();
}

module.exports = {
  KINDS,
  KIND_PERMISSIONS,
  COOLDOWN_MS,
  alertAdmins,
  alertNewCustomer,
  newCustomerAlertText,
  alertSecurityEvent,
  alertStaffRequest,
  staffRequestAlertText,
  isAllowedPushEndpoint,
  isConfigured,
  notifyAdmins,
  publicKey,
  resetForTesting,
  setSenderForTesting,
};
