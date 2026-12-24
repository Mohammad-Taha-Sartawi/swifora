// The kinds of alerts of one dashboard account and its quiet hours, as the
// owner sets them in its page (routes/adminStaffAccess.js); who gets an
// alert is decided in services/alertRecipients.js.
const { isDeepStrictEqual } = require('node:util');
const { KINDS, KIND_PERMISSIONS } = require('./adminAlerts');
const { adminCan } = require('./adminPermissions');
const { CRITICAL_KINDS } = require('./alertRecipients');
const { permissionsOf } = require('./permissionVersions');

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// A new shop picture has a number in the dashboard, with its sound, and no
// alert on the phone.
const PAGE_ONLY = Object.freeze({
  'store-images': { title: 'صورة متجر جديدة للمراجعة (صوت باللوحة بس)', page: 'store-images', permission: 'stores.view' },
});

const permissionOf = (kind) => PAGE_ONLY[kind]?.permission || KIND_PERMISSIONS[kind] || 'owner';
const infoOf = (kind) => PAGE_ONLY[kind] || KINDS[kind];

/** The kinds an account can hear at all, by its permissions. */
function kindsFor(admin) {
  const isOwner = admin.isOwner === true;
  const account = { isOwner, permissions: permissionsOf(admin) };
  return [...Object.keys(KINDS), ...Object.keys(PAGE_ONLY)]
    // «دخول إلى حسابك»: the owner has the alert about everybody's sign-in.
    .filter((kind) => kind !== 'test' && !(isOwner && permissionOf(kind) === 'self'))
    .filter((kind) => adminCan(account, permissionOf(kind)));
}

const quietOf = (admin) => (admin.quietHours
  ? { from: admin.quietHours.from, to: admin.quietHours.to, critical: admin.quietHours.critical === true }
  : null);

/** { kinds: [{ kind, title, on, critical }], quietHours } for the owner's page. */
function alertSettingsOf(admin) {
  const off = new Set(admin.alertsOff || []);
  return {
    kinds: kindsFor(admin).map((kind) => ({
      kind, title: infoOf(kind).title, on: !off.has(kind), critical: admin.isOwner === true && CRITICAL_KINDS.includes(kind),
    })),
    quietHours: quietOf(admin),
  };
}

function quietInput(value) {
  if (value === null || value === undefined) return { quietHours: null };
  const { from, to } = value;
  if (typeof from !== 'string' || typeof to !== 'string' || !TIME.test(from) || !TIME.test(to)) return { error: 'اكتب من أي ساعة لأي ساعة الهدوء.' };
  if (from === to) return { error: 'ساعة بداية الهدوء ونهايته نفس الوقت.' };
  return { quietHours: { from, to, critical: value.critical === true } };
}

/**
 * What the owner sent for [admin]: { value: { alertsOff, quietHours }, risky }
 * or { error }. [risky]: he is silencing one of the kinds that tell him the
 * server is in trouble, which he has to say twice.
 */
function parseAlertSettings(admin, body) {
  const kinds = kindsFor(admin);
  const off = body?.off;
  if (!Array.isArray(off) || off.some((kind) => !kinds.includes(kind))) return { error: 'في تنبيه مش من تنبيهات هالحساب. حدّث الصفحة وجرّب.' };
  const quiet = quietInput(body.quietHours);
  if (quiet.error) return { error: quiet.error };
  const before = admin.alertsOff || [];
  // One turned off for a section he cannot see now stays off if he sees it again.
  const kept = before.filter((kind) => !kinds.includes(kind));
  const alertsOff = [...new Set([...kept, ...off])];
  const risky = admin.isOwner === true && (
    off.some((kind) => CRITICAL_KINDS.includes(kind) && !before.includes(kind))
    || (quiet.quietHours?.critical === true && quietOf(admin)?.critical !== true));
  return { value: { alertsOff, quietHours: quiet.quietHours }, risky };
}

const quietText = (quiet) => (quiet ? `من ${quiet.from} لـ ${quiet.to}${quiet.critical ? ' (وتنبيهات السيرفر كمان)' : ''}` : 'بدون');

/** For the staff log: what changed, before and after. */
function alertSettingsChanges(before, after) {
  const [was, is] = [before.alertsOff || [], after.alertsOff || []];
  const names = (kinds) => kinds.map((kind) => infoOf(kind)?.title || kind).join('، ');
  const [stopped, back] = [is.filter((kind) => !was.includes(kind)), was.filter((kind) => !is.includes(kind))];
  const changes = [];
  if (stopped.length) changes.push({ field: 'alertsOff.stopped', label: 'تنبيهات انطفت', from: '—', to: names(stopped) });
  if (back.length) changes.push({ field: 'alertsOff.back', label: 'تنبيهات رجعت', from: '—', to: names(back) });
  if (!isDeepStrictEqual(quietOf(before), quietOf(after))) {
    changes.push({ field: 'quietHours', label: 'ساعات الهدوء', from: quietText(quietOf(before)), to: quietText(quietOf(after)) });
  }
  return changes;
}

/**
 * For the account's own open dashboard (js/alert-wishes.js), whose sounds
 * follow the same choices: { offPages, quiet, loudPages }.
 */
function dashboardAlertsOf(admin) {
  const off = new Set(admin.alertsOff || []);
  const byPage = new Map();
  // «بلاغ صار معك» is no new report: it opens whichever page the report is on,
  // and what rings there are the new ones.
  for (const kind of kindsFor(admin).filter((one) => one !== 'report-given')) byPage.set(infoOf(kind).page, [...(byPage.get(infoOf(kind).page) || []), kind]);
  const quiet = quietOf(admin);
  return {
    // A page is silent when every kind that leads to it is off.
    offPages: [...byPage].filter(([, kinds]) => kinds.every((kind) => off.has(kind))).map(([page]) => page),
    quiet: quiet && { from: quiet.from, to: quiet.to },
    loudPages: admin.isOwner === true && !quiet?.critical ? CRITICAL_KINDS.map((kind) => KINDS[kind]?.page).filter(Boolean) : [],
  };
}

module.exports = { alertSettingsChanges, alertSettingsOf, dashboardAlertsOf, parseAlertSettings };
