// ================================================
// In-page dialogs
// ================================================
// Some browsers block window.confirm / alert / prompt without showing
// anything (pages opened inside WhatsApp, Telegram or other apps, or a site
// set to "block dialogs"). A blocked confirm() returns false, so a
// destructive action such as "delete driver" was silently cancelled and
// never reached the server. These dialogs are part of the page instead.
// [checkbox]: a prompt with a tick box under its field; it then answers
// { text, checked }. A confirm with one answers { checked }, or false.
// [checked]: the box starts ticked.
// [multiline]: a prompt with a box for a few lines (Enter adds a line).
function adminDialog({ message, kind, danger = false, password = false, checkbox = '', checked = false, multiline = false, options = [], selected = '', ready = '' }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'admin-dialog-overlay';

    const box = document.createElement('div');
    box.className = `admin-dialog${danger ? ' danger' : ''}`;
    box.setAttribute('role', kind === 'alert' ? 'alertdialog' : 'dialog');
    box.setAttribute('aria-modal', 'true');

    const text = document.createElement('p');
    text.className = 'admin-dialog-message';
    text.textContent = shekelSigns(message);
    text.id = `admin-dialog-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    box.setAttribute('aria-describedby', text.id);
    box.append(text);

    let input = null;
    if (kind === 'prompt') {
      input = document.createElement(multiline ? 'textarea' : 'input');
      if (multiline) input.rows = 5;
      else input.type = password ? 'password' : 'text';
      input.className = 'admin-dialog-input';
      input.autocomplete = password ? 'new-password' : 'off';
      input.setAttribute('aria-label', String(message ?? ''));
      // Ready reasons to press instead of typing (ready-texts.js).
      const reasons = ready ? readyReasonButtons(ready, input) : null;
      if (reasons) box.append(reasons);
      box.append(input);
    }

    // A choice from a list (a store's section on approval).
    if (kind === 'select') {
      input = document.createElement('select');
      input.className = 'admin-dialog-input';
      input.setAttribute('aria-label', String(message ?? ''));
      for (const option of options) {
        const item = document.createElement('option');
        item.value = String(option.value);
        item.textContent = String(option.label);
        input.append(item);
      }
      if (selected) input.value = String(selected);
      box.append(input);
    }

    let check = null;
    if ((kind === 'prompt' || kind === 'confirm') && checkbox) {
      const label = document.createElement('label');
      label.className = 'admin-dialog-check';
      check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = checked;
      label.append(check, document.createTextNode(String(checkbox)));
      box.append(label);
    }

    const actions = document.createElement('div');
    actions.className = 'admin-dialog-actions';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = `admin-dialog-ok${danger ? ' danger' : ''}`;
    ok.textContent = kind === 'alert' ? 'حسناً' : 'تأكيد';
    actions.append(ok);

    let cancel = null;
    if (kind !== 'alert') {
      cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'admin-dialog-cancel';
      cancel.textContent = 'إلغاء';
      actions.append(cancel);
    }

    box.append(actions);
    overlay.append(box);
    document.body.append(overlay);

    const previousFocus = document.activeElement;
    const okValue = () => {
      if (kind === 'prompt') return check ? { text: input.value, checked: check.checked } : input.value;
      if (kind === 'select') return input.value;
      if (kind === 'confirm') return check ? { checked: check.checked } : true;
      return undefined;
    };
    const cancelValue = kind === 'prompt' || kind === 'select' ? null : kind === 'confirm' ? false : undefined;

    function close(value) {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') {
        previousFocus.focus();
      }
      resolve(value);
    }

    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(cancelValue);
      } else if (event.key === 'Enter' && document.activeElement !== cancel
        && !(multiline && document.activeElement === input)
        && !(ready && document.activeElement?.closest('.ready-reasons'))) {
        event.preventDefault();
        close(okValue());
      }
    }

    ok.addEventListener('click', () => close(okValue()));
    if (cancel) cancel.addEventListener('click', () => close(cancelValue));
    document.addEventListener('keydown', onKey, true);

    // Destructive confirmations start on "Cancel" so Enter cannot delete.
    (input || (danger && cancel) || ok).focus();
  });
}

function adminConfirm(message, { checkbox = '', checked = false } = {}) {
  const danger = /حذف|رفض|إلغاء|تصفير|مسح/.test(String(message));
  return adminDialog({ message, kind: 'confirm', danger, checkbox, checked });
}

/**
 * A request of this staff member still waits for the owner: they may take
 * it back (the owner, 2026-12-17). [request]: as the server presents it.
 */
async function offerWithdrawMyRequest(request) {
  const when = request?.createdAt ? ` (أرسلته ${formatDisplayDateTime(request.createdAt)})` : '';
  const withdraw = await adminConfirm([
    `طلبك لسا بيستنى قرار المدير${when}:`,
    request?.summary || '',
    '',
    'بدك تسحب الطلب؟ اضغط «تأكيد» لسحبه، أو «إلغاء» ليضل عند المدير.',
  ].join('\n'));
  if (!withdraw || !request?.id) return false;
  try {
    const res = await adminFetch(`/admin/staff-requests/${encodeURIComponent(request.id)}/cancel`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    await adminAlert(res.ok && data.success ? 'سحبت طلبك، وما عاد يظهر عند المدير.' : (data.message || 'ما قدرنا نسحب الطلب.'));
    return res.ok && data.success;
  } catch (_) {
    await adminAlert('انقطع الاتصال. الطلب ما انسحب.');
    return false;
  }
}

// After a request was sent to the owner, the screen's own "refused" alert
// that follows is not shown (offerOwnerRequest).
let adminAlertMutedUntil = 0;

function muteNextAdminAlert() {
  adminAlertMutedUntil = Date.now() + 3000;
}

function adminAlert(message) {
  if (adminAlertMutedUntil > Date.now()) {
    adminAlertMutedUntil = 0;
    return Promise.resolve(undefined);
  }
  return adminDialog({ message, kind: 'alert' });
}

// One of [options] ({ value, label }), or null when cancelled.
function adminSelect(message, options, selected = '') {
  return adminDialog({ message, kind: 'select', options, selected });
}

function adminPrompt(message, { password = false, checkbox = '', checked = false, multiline = false, ready = '' } = {}) {
  return adminDialog({ message, kind: 'prompt', password, checkbox, checked, multiline, ready });
}

const adminCsrfToken =
  document
    .querySelector(
      'meta[name="csrf-token"]',
    )
    ?.getAttribute('content')
  || '';

const adminActionCapability =
  adminCsrfToken || null;

const nativeFetch =
  window.fetch.bind(window);

// ================================================
// Signing out after 30 minutes without use (requireAdminSession.js).
// Every request says how long the person has been away, so background
// refreshes do not keep an unattended dashboard signed in. Open tabs share
// the last activity, so working in one tab keeps the others signed in.
// ================================================
const ADMIN_IDLE_LIMIT_MS = 30 * 60 * 1000;
const ADMIN_IDLE_WARNING_MS = 28 * 60 * 1000;
const ADMIN_HEARTBEAT_MS = 4 * 60 * 1000;
const ADMIN_ACTIVITY_KEY = 'swifora-admin-last-activity';
// A device saved at sign-in («احفظ هذا الجهاز») stays open until the
// session's end, idle or not; every session signs out at its end (12 hours,
// or 7 days on a saved device) instead of failing quietly.
const adminSessionMeta = document.querySelector('meta[name="admin-session"]');
const ADMIN_SESSION_REMEMBERED = adminSessionMeta?.getAttribute('content') === 'remembered';
const ADMIN_SESSION_ENDS_AT = Number(adminSessionMeta?.getAttribute('data-ends-at')) || 0;
let adminLastLocalActivity = Date.now();
let adminLastHeartbeat = Date.now();
let adminSigningOutForIdle = false;

function adminLastActivity() {
  let shared = 0;
  try {
    shared = Number(window.localStorage.getItem(ADMIN_ACTIVITY_KEY)) || 0;
  } catch {
    shared = 0;
  }
  return Math.max(adminLastLocalActivity, Math.min(shared, Date.now()));
}

function adminIdleSeconds() {
  return Math.max(0, Math.floor((Date.now() - adminLastActivity()) / 1000));
}

function noteAdminActivity() {
  const now = Date.now();
  if (now - adminLastLocalActivity < 5000) return;
  adminLastLocalActivity = now;
  try {
    window.localStorage.setItem(ADMIN_ACTIVITY_KEY, String(now));
  } catch {
    // Private windows: this tab still counts its own activity.
  }
  const warning = document.getElementById('idleWarning');
  if (warning) warning.hidden = true;
  if (typeof reportPresence === 'function') reportPresence();
}

['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'].forEach((type) => {
  window.addEventListener(type, noteAdminActivity, { passive: true, capture: true });
});

async function signOutForIdle(reason = 'idle') {
  if (adminSigningOutForIdle) return;
  adminSigningOutForIdle = true;
  try {
    await adminFetch('/admin/logout', { method: 'POST' });
  } catch {
    // The server signs the session out on its own as well.
  }
  window.location.href = `/admin/login?reason=${['expired', 'hours', 'ended'].includes(reason) ? reason : 'idle'}`;
}

function checkAdminIdle() {
  if (ADMIN_SESSION_ENDS_AT && Date.now() >= ADMIN_SESSION_ENDS_AT) {
    signOutForIdle('expired');
    return;
  }
  const idle = Date.now() - adminLastActivity();
  const warning = document.getElementById('idleWarning');
  if (!ADMIN_SESSION_REMEMBERED) {
    if (idle >= ADMIN_IDLE_LIMIT_MS) {
      signOutForIdle();
      return;
    }
    if (warning) warning.hidden = idle < ADMIN_IDLE_WARNING_MS;
  }
  // Working on a long form sends nothing: tell the server the person is here.
  if (idle < 60 * 1000 && Date.now() - adminLastHeartbeat >= ADMIN_HEARTBEAT_MS) {
    adminLastHeartbeat = Date.now();
    adminFetch('/admin/heartbeat', { method: 'POST' }).catch(() => {});
  }
}

setInterval(checkAdminIdle, 15 * 1000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkAdminIdle();
});

function adminFetch(input, init = {}) {
  const requestMethod =
    String(
      init.method
      || (
        input instanceof Request
          ? input.method
          : 'GET'
      ),
    )
      .toUpperCase();

  const mutating =
    ['POST', 'PUT', 'PATCH', 'DELETE']
      .includes(requestMethod);

  if (!mutating) {
    const sameOrigin = typeof input === 'string'
      && new URL(input, window.location.href).origin === window.location.origin;
    if (!sameOrigin) return nativeFetch(input, init);
    const readHeaders = new Headers(init.headers || undefined);
    readHeaders.set('X-Admin-Idle-Seconds', String(adminIdleSeconds()));
    return nativeFetch(input, { ...init, headers: readHeaders });
  }

  const rawUrl =
    input instanceof Request
      ? input.url
      : input;

  const requestUrl =
    new URL(
      rawUrl,
      window.location.href,
    );

  if (
    requestUrl.origin
    !== window.location.origin
  ) {
    return nativeFetch(
      input,
      init,
    );
  }

  const inheritedHeaders =
    input instanceof Request
      ? input.headers
      : undefined;

  const headers =
    new Headers(
      init.headers
      || inheritedHeaders
      || undefined,
    );

  if (adminCsrfToken) {
    headers.set(
      'X-CSRF-Token',
      adminCsrfToken,
    );
  }
  headers.set('X-Admin-Idle-Seconds', String(adminIdleSeconds()));

  const sentInit = { ...init, headers };
  return nativeFetch(input, sentInit)
    .then((response) => offerOwnerRequest(response, input, sentInit));
}

/**
 * A change this account has no permission for (the server answers
 * "requestable"): the staff member may send it to the owner. The same request
 * goes again with X-Owner-Request; the server keeps it, and the owner's
 * approval runs it exactly as asked (services/permissionRequests.js).
 * The screen gets the refusal back, and its own alert is skipped.
 */
async function offerOwnerRequest(response, input, init) {
  if (response.status !== 403 || adminAccount.isOwner) return response;
  let data;
  try {
    data = await response.clone().json();
  } catch (_) {
    return response;
  }
  if (data?.code !== 'ADMIN_PERMISSION_DENIED' || data.requestable !== true || data.change !== true) return response;
  const reason = await adminPrompt([
    data.message || PERMISSION_DENIED_MESSAGE,
    data.action ? `شو بدك تعمل: ${data.action}` : '',
    data.permissionLabel ? `الإشي اللي مش مسموح إلك: ${data.permissionLabel}` : '',
    'بتقدر تبعت طلب للمدير: إذا وافق بيصير زي ما طلبته بالزبط، وإذا رفض بيوصلك خبر.',
    'اكتب للمدير ليش بدك إياه (إذا بدك)، وبعدين اكبس «تأكيد»:',
  ].filter(Boolean).join('\n'), { multiline: true });
  if (reason === null) {
    muteNextAdminAlert();
    return response;
  }
  const headers = new Headers(init.headers || undefined);
  headers.set('X-Owner-Request', '1');
  headers.set('X-Owner-Request-Reason', encodeURIComponent(String(reason).trim().slice(0, 1000)));
  try {
    const sent = await nativeFetch(input, { ...init, headers });
    const result = await sent.json().catch(() => ({}));
    if (sent.status === 202 && result.success && result.existing) {
      await offerWithdrawMyRequest(result.request);
    } else if (sent.status === 202 && result.success) {
      await adminAlert(`وصل طلبك للمدير:\n${result.request?.summary || ''}\nيصلك هنا إشعار بقراره.`);
    } else {
      await adminAlert(result.message || 'ما قدرنا نبعت الطلب للمدير.');
    }
  } catch (_) {
    await adminAlert('انقطع الاتصال. الطلب ما انبعت.');
  }
  muteNextAdminAlert();
  return response;
}

// Every date and time in the dashboard is Palestine time, whatever the
// clock of the computer showing it. Times follow this admin's choice in
// Settings: 12-hour with AM/PM, or 24-hour.
const PALESTINE_TIME_ZONE = 'Asia/Hebron';
let adminTimeFormat =
  document.querySelector('meta[name="admin-time-format"]')?.content === '24h' ? '24h' : '12h';
let palestineFormatter = null;

function palestineParts(date) {
  if (!palestineFormatter) {
    try {
      palestineFormatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: PALESTINE_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
    } catch (_) {
      palestineFormatter = false;
    }
  }
  if (palestineFormatter === false) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
    };
  }
  const parts = {};
  palestineFormatter.formatToParts(date).forEach((part) => { parts[part.type] = part.value; });
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
  };
}

function isCalendarDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function formatDisplayDate(value) {
  if (value === null || value === undefined || value === '') return '';
  const date = toDisplayDateValue(value);
  if (Number.isNaN(date.getTime())) return String(value);
  // "2026-11-19" is already a calendar day; anything else is a moment.
  const { year, month, day } = isCalendarDate(value)
    ? { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() }
    : palestineParts(date);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

/** The time of a moment in Palestine, "10:17 PM" or "22:17"; '' when unknown. */
function formatDisplayTime(value) {
  if (value === null || value === undefined || value === '' || isCalendarDate(value)) return '';
  const date = toDisplayDateValue(value);
  if (Number.isNaN(date.getTime())) return '';
  const { hour, minute } = palestineParts(date);
  const minutes = String(minute).padStart(2, '0');
  if (adminTimeFormat === '24h') return `${String(hour).padStart(2, '0')}:${minutes}`;
  // The leading left-to-right mark keeps "10:17 PM" in this order inside
  // Arabic (right-to-left) text, instead of "PM 10:17".
  return `\u200E${hour % 12 || 12}:${minutes} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** The "time" column of a table: the time, or a dash when unknown. */
function timeCell(value) {
  return `<td class="time-cell">${escapeHtml(formatDisplayTime(value) || '—')}</td>`;
}

function formatDisplayDateTime(value) {
  if (value === null || value === undefined || value === '') return '';
  if (isCalendarDate(value)) return formatDisplayDate(value);
  const date = toDisplayDateValue(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const time = formatDisplayTime(date);
  return time ? `${formatDisplayDate(date)} ${time}` : formatDisplayDate(value);
}

/** A moment as an <input type="datetime-local"> shows it, on Palestine's clock; '' when there is none. */
function palestineInputValue(value) {
  const date = new Date(value || NaN);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (number) => String(number).padStart(2, '0');
  const { year, month, day, hour, minute } = palestineParts(date);
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

// ================================================
// 1. الساعة الحية
// ================================================
function updateClocks() {
  const el = document.getElementById('clockDisplay');
  if (!el) return;
  el.textContent = formatDisplayTime(new Date());
}
setInterval(updateClocks, 15000);
updateClocks();

// Fallback while the live connection is down: keep the dashboard counters
// current every 30 seconds. When connected, admin_update events refresh
// pages as soon as data changes (see "Live updates" below), and the badges
// are read again every minute anyway (refreshLiveBadges below).
setInterval(() => {
  // Nobody is looking: the return to the tab reads everything again.
  if (document.hidden) return;
  if (supportSocket && supportSocket.connected) return;
  const open = activePageKeys();
  if (open.includes('home') || open.includes('dashboard')) loadDashboardStats({ live: true });
  if (open.includes('home') && !adminAccountRestricted()) loadFollowUp();
}, 30000);

// ================================================
// 2. التنقل بين الصفحات
// ================================================
const pages = {
  home: document.getElementById('page-home'),
  dashboard: document.getElementById('page-dashboard'),
  'platform-report': document.getElementById('page-platform-report'),
  orders: document.getElementById('page-orders'),
  drivers: document.getElementById('page-drivers'),
  users: document.getElementById('page-users'),
  commissions: document.getElementById('page-commissions'),
  'commission-report': document.getElementById('page-commission-report'),
  'store-sales': document.getElementById('page-store-sales'),
  'payment-confirmation': document.getElementById('page-payment-confirmation'),
  'pending-providers': document.getElementById('page-pending-providers'),
  'driver-reports': document.getElementById('page-driver-reports'),
  'user-reports': document.getElementById('page-user-reports'),
  'store-reports': document.getElementById('page-store-reports'),
  'deletion-requests': document.getElementById('page-deletion-requests'),
  'deleted-accounts': document.getElementById('page-deleted-accounts'),
  feedback: document.getElementById('page-feedback'),
  'support-chat': document.getElementById('page-support-chat'),
  'broadcast-drivers': document.getElementById('page-broadcast-drivers'),
  'broadcast-users': document.getElementById('page-broadcast-users'),
  'broadcast-stores': document.getElementById('page-broadcast-stores'),
  ads: document.getElementById('page-ads'),
  stores: document.getElementById('page-stores'),
  'store-requests': document.getElementById('page-store-requests'),
  'refused-signups': document.getElementById('page-refused-signups'),
  'outside-drivers': document.getElementById('page-outside-drivers'),
  'fake-places': document.getElementById('page-fake-places'),
  'driver-papers': document.getElementById('page-driver-papers'),
  reps: document.getElementById('page-reps'),
  'driver-paper-reviews': document.getElementById('page-driver-paper-reviews'),
  'store-changes': document.getElementById('page-store-changes'),
  'driver-changes': document.getElementById('page-driver-changes'),
  'driver-licences': document.getElementById('page-driver-licences'),
  'stopped-accounts': document.getElementById('page-stopped-accounts'),
  'store-images': document.getElementById('page-store-images'),
  'store-deals': document.getElementById('page-store-deals'),
  'store-sections': document.getElementById('page-store-sections'),
  'store-orders': document.getElementById('page-store-orders'),
  'store-billing': document.getElementById('page-store-billing'),
  'money-due': document.getElementById('page-money-due'),
  'insurance-cases': document.getElementById('page-insurance-cases'),
  'insurance-wallets': document.getElementById('page-insurance-wallets'),
  'insurance-settings': document.getElementById('page-insurance-settings'),
  areas: document.getElementById('page-areas'),
  places: document.getElementById('page-places'),
  'app-update': document.getElementById('page-app-update'),
  'old-apps': document.getElementById('page-old-apps'),
  more: document.getElementById('page-more'),
  'store-pickup': document.getElementById('page-store-pickup'),
  'store-own-delivery': document.getElementById('page-store-own-delivery'),
  'commission-amount': document.getElementById('page-commission-amount'),
  subscription: document.getElementById('page-subscription'),
  'company-details': document.getElementById('page-company-details'),
  maintenance: document.getElementById('page-maintenance'),
  'email-confirm': document.getElementById('page-email-confirm'),
  legal: document.getElementById('page-legal'),
  // The owner's pages (not on the page for other accounts).
  staff: document.getElementById('page-staff'),
  'staff-activity': document.getElementById('page-staff-activity'),
  'staff-requests': document.getElementById('page-staff-requests'),
  'staff-approvals': document.getElementById('page-staff-approvals'),
  'demo-kits': document.getElementById('page-demo-kits'),
  'server-health': document.getElementById('page-server-health'),
  'money-account': document.getElementById('page-money-account'),
  'legal-versions': document.getElementById('page-legal-versions'),
  'ad-display': document.getElementById('page-ad-display'),
  'app-features': document.getElementById('page-app-features'),
  'problems': document.getElementById('page-problems'),
  'backup-status': document.getElementById('page-backup-status'),
  'code-deadline': document.getElementById('page-code-deadline'),
  'payment-contact': document.getElementById('page-payment-contact'),
  'offer-pricing': document.getElementById('page-offer-pricing'),
  'free-days': document.getElementById('page-free-days'),
  'payment-code-hours': document.getElementById('page-payment-code-hours'),
  'refusal-limit': document.getElementById('page-refusal-limit'),
  'store-times': document.getElementById('page-store-times'),
  'support-hours': document.getElementById('page-support-hours'),
  'support-names': document.getElementById('page-support-names'),
  'contact-links': document.getElementById('page-contact-links'),
  'order-times': document.getElementById('page-order-times'),
  'order-types': document.getElementById('page-order-types'),
  'late-orders': document.getElementById('page-late-orders'),
  'cannot-deliver-limit': document.getElementById('page-cannot-deliver-limit'),
  'notice-texts': document.getElementById('page-notice-texts'),
  'email-texts': document.getElementById('page-email-texts'),
  'ready-texts': document.getElementById('page-ready-texts'),
};

// Addresses from before 2026-12-23 (a bookmark, an old notification).
const MOVED_PAGES = Object.freeze({ 'follow-up': 'home', settings: 'more' });

// ================================================
// Option windows (the owner, 2026-12-23: «كل اشي الو خيار لوحده… شاشة
// منبثقة فيها كل اجزاء الخيار»). A door (الطلبات، الحسابات…) is a page; an
// option is a window over whatever is on the screen, with its title, its
// parts as tabs and their pages all inside. js/popup-close.js closes it as
// every popup: outside, Esc, or its button.
// ================================================
const optionWindow = document.getElementById('optionWindow');
const optionHost = document.getElementById('optionHost');

// The page under the window; '' before the first page.
let basePageId = '';

document.querySelectorAll('.subject-head[data-door]').forEach((head) => {
  optionHost.append(head, ...[...head.querySelectorAll('.subject-tab[data-page]')].map((tab) => pages[tab.dataset.page]));
});

/** Whether [pageId] is a part of an option, shown in the window. */
function isOptionPage(pageId) {
  return Boolean(subjectHeadOf(pageId)?.dataset.door);
}

/** Hides the window; what is under it is read again (a decision changes it). */
function hideOptionWindow() {
  if (!optionWindow.classList.contains('show')) return;
  optionWindow.classList.remove('show');
  optionHost.querySelectorAll('.page-section').forEach((page) => page.classList.remove('active-page'));
  if (!basePageId) return;
  updatePageTitle(basePageId);
  LIVE_PAGE_LOADERS[basePageId]?.();
}

optionWindow.querySelector('[data-quick-close-btn]').addEventListener('click', () => {
  // Opening it added one step to the history: closing takes it back, so the
  // back button never opens it again.
  if (history.state?.option) history.back();
  else if (basePageId) history.replaceState({ page: basePageId }, '', `#${basePageId}`);
  hideOptionWindow();
});

/** Opens (or moves) the window on [page]. */
function showOptionPage(page, push) {
  const wasOpen = optionWindow.classList.contains('show');
  // An address opened directly has its door under it.
  if (!basePageId) {
    const door = document.querySelector(`.subject-head[data-subject="${CSS.escape(subjectHeadOf(page).dataset.door)}"]`);
    const under = [...door.querySelectorAll('.subject-tab[data-page]')].map((tab) => tab.dataset.page).find((id) => adminCanOpenPage(id)) || 'home';
    showBasePage(under);
  }
  switchPage(page);
  markActiveNavigation(page);
  updatePageTitle(page);
  document.getElementById('optionWindowName').textContent = pageNameOf(page);
  if (!wasOpen) {
    optionWindow.classList.add('show');
    // The strip of tabs has no place to scroll before the window is shown.
    subjectTabOf(page)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } else if (typeof window.popupToTop === 'function') {
    // Something typed in another part of it still asks before closing.
    const { dirty } = optionWindow.dataset;
    window.popupToTop(optionWindow);
    optionWindow.dataset.dirty = dirty || '';
  }
  optionWindow.querySelector('.modal-box').scrollTop = 0;
  if (push && !wasOpen) history.pushState({ page, option: true }, '', `#${page}`);
  else if (push) history.replaceState({ page, option: Boolean(history.state?.option) }, '', `#${page}`);
  loadPageData(page);
}

/** Shows a door's page, with nothing over it. */
function showBasePage(page) {
  basePageId = page;
  switchPage(page);
  markActiveNavigation(page);
  updatePageTitle(page);
  loadPageData(page);
}

function switchPage(pageId) {
  const page = pages[pageId] || pages.home;
  // The page under the window stays as it is.
  const place = isOptionPage(pageId) ? optionHost : document.getElementById('mainContent');
  place.querySelectorAll('.page-section').forEach((p) => p.classList.remove('active-page'));
  page.classList.add('active-page');
}

// ================================================
// Staff permissions. Every account sees the same menus and buttons; using
// one it has no permission for says "أنت غير مخوّل" and is written to the
// staff activity log (routes/adminActivity.js). Only money is hidden: the
// money pages and buttons, and the amounts elsewhere for an account without
// "رؤية أرباح المنصة" (dashboard.money). Blocks of figures and settings
// sections an account cannot use are hidden too, as they have nothing to
// click. The server checks every request again
// (middleware/requireAdminPermission and services/adminPermissions.js).
// ================================================
const adminAccount = Object.freeze({
  // Which account this is: whose support conversation it is (support-lock.js).
  id: document.body.dataset.adminId || '',
  isOwner: document.body.dataset.adminOwner !== '0',
  permissions: new Set((document.body.dataset.adminPermissions || '').split(/\s+/).filter(Boolean)),
  // Permissions that show a page or a list: a staff member may ask the
  // owner to see them (services/permissionRequests.js VIEW_PERMISSIONS).
  viewPermissions: new Set((document.body.dataset.viewPermissions || '').split(/\s+/).filter(Boolean)),
  // The governorates of his work; none is all of them. With some, what is
  // for the whole platform is not his, and asking the owner does not give it
  // (services/dashboardAccount.js).
  governorates: (document.body.dataset.adminPlaces || '').split('|').filter(Boolean),
  notForHim: new Set((document.body.dataset.notForHim || '').split(/\s+/).filter(Boolean)),
  mustChangePassword: document.body.dataset.mustChangePassword === '1',
  mustSetupTwoFactor: document.body.dataset.mustSetupTwoFactor === '1',
});

/**
 * An amount as the whole dashboard shows it (the owner, 2026-12-23): always
 * with its agorot and the sign, «12.50 ₪». Input boxes keep plain numbers.
 */
function shekels(value) {
  return `${(Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₪`;
}

/** The same in a sentence the server wrote («دفع 5 شيكل»). */
function shekelSigns(text) {
  return String(text ?? '').replace(/(-?\d[\d,]*(?:\.\d+)?) شيكل/g, (_all, amount) => shekels(amount.replace(/,/g, '')));
}

/** A new password or two-factor sign-in has to be set up first. */
function adminAccountRestricted() {
  return adminAccount.mustChangePassword || adminAccount.mustSetupTwoFactor;
}

const PERMISSION_DENIED_MESSAGE = 'هالإشي مش مسموح لحسابك.';

// The same list as services/adminPermissions.js MONEY_PERMISSIONS.
function isMoneyPermission(permission) {
  return permission === 'dashboard.money'
    || permission.startsWith('commissions.')
    || permission.startsWith('statements.')
    || permission === 'invoices.view'
    || permission === 'paymentCodes.generate'
    || permission.startsWith('storeBilling.')
    || permission.startsWith('customerRefunds.')
    || permission.startsWith('insurance.')
    || permission.startsWith('reps.');
}

/** Tells the server (the staff activity log) what this account did. */
function reportAdminActivity(path, body) {
  if (adminAccount.isOwner) return;
  adminFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});
}

/** "أنت غير مخوّل", and the attempt goes to the owner's log. */
function refuseAdminAttempt(kind, name, arg = '') {
  adminAlert(PERMISSION_DENIED_MESSAGE);
  reportAdminActivity('/admin/activity/attempt', { kind, name, arg: String(arg ?? '') });
}

// ================================================
// Any permission a staff member does not have may be asked of the owner
// (owner, 2026-12-14). A change: the screen goes on, the server refuses it
// and offerOwnerRequest offers to send it; once approved it runs as asked.
// A page or a list: askOwnerToView sends a request to see it (reading only,
// for a day). The owner's own pages are never asked for.
// ================================================

/** Whether this staff member may ask the owner for [permission]. */
function adminCanAskOwner(permission) {
  return !adminAccount.isOwner
    && !adminAccountRestricted()
    && typeof permission === 'string'
    && permission !== ''
    && permission !== 'owner'
    && !adminAccount.notForHim.has(permission);
}

function adminCanAskToView(permission) {
  return adminCanAskOwner(permission) && adminAccount.viewPermissions.has(permission);
}

/** The page's name as the menus show it ("السائقون — طلبات التسجيل"). */
function pageNameOf(pageId) {
  const tab = subjectTabOf(pageId);
  const head = tab ? tab.closest('.subject-head') : null;
  const subject = head?.querySelector('h2')?.textContent.trim() || '';
  const tabName = tab?.querySelector('.subject-tab-name')?.textContent.trim() || '';
  return [...new Set([subject, tabName])].filter(Boolean).join(' — ');
}

/**
 * Asks the owner to let this staff member see what [permission] shows.
 * [attempt]: what was clicked, for the log ({ kind, name, arg }).
 */
async function askOwnerToView(permission, page = '', attempt = null) {
  if (attempt) reportAdminActivity('/admin/activity/attempt', { ...attempt, arg: String(attempt.arg ?? '') });
  const reason = await adminPrompt([
    'هالإشي مش مسموح لحسابك تشوفه.',
    'بتقدر تطلب من المدير يسمحلك تشوفه (قراءة بس، 24 ساعة). وقراره بيوصلك هون.',
    'اكتب للمدير ليش بدك إياه (إذا بدك)، وبعدين اكبس «تأكيد»:',
  ].join('\n'), { multiline: true });
  if (reason === null) return;
  try {
    const res = await adminFetch('/admin/staff-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'view', permission, page, reason: String(reason).trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      adminAlert(data.message || 'ما قدرنا نبعت الطلب للمدير.');
      return;
    }
    if (data.existing) {
      await offerWithdrawMyRequest(data.request);
      return;
    }
    adminAlert(`وصل طلبك للمدير:\n${data.request.summary}`);
  } catch (_) {
    adminAlert('انقطع الاتصال. الطلب ما انبعت.');
  }
}

/** The first permission of a page a staff member may ask to see. */
function pageViewPermission(pageId) {
  return (PAGE_PERMISSIONS[pageId] || []).find((permission) => adminCanAskToView(permission)) || '';
}

/** Whether this account has [permission] ('owner' = the owner only). */
function adminCan(permission) {
  if (adminAccount.isOwner || !permission) return true;
  if (permission === 'owner') return false;
  return adminAccount.permissions.has(permission);
}

function adminCanAny(list) {
  return list.some((permission) => adminCan(permission));
}

// Any one of the listed permissions opens the page. Pages not listed (home)
// are open to everyone; the account's own settings are in "حسابي".
const PAGE_PERMISSIONS = Object.freeze({
  orders: ['orders.view'],
  commissions: ['commissions.view'],
  'commission-report': ['dashboard.money'],
  'store-sales': ['stores.view'],
  'platform-report': ['dashboard.view'],
  'payment-confirmation': ['paymentCodes.generate'],
  drivers: ['drivers.view'],
  'pending-providers': ['registrations.view'],
  'add-driver': ['drivers.add'],
  'add-store': ['stores.add'],
  'add-customer': ['users.add'],
  'driver-reports': ['reports.view'],
  'user-reports': ['reports.view'],
  'broadcast-drivers': ['broadcast.drivers', 'broadcast.view'],
  users: ['users.view'],
  'broadcast-users': ['broadcast.users', 'broadcast.view'],
  'store-reports': ['reports.view'],
  'broadcast-stores': ['broadcast.stores', 'broadcast.view'],
  'support-chat': ['chat.view'],
  feedback: ['feedback.view'],
  'deletion-requests': ['deletionRequests.view'],
  'deleted-accounts': ['deletedAccounts.view'],
  ads: ['ads.view'],
  stores: ['stores.view'],
  'store-requests': ['stores.view'],
  'refused-signups': ['registrations.view', 'stores.view'],
  'outside-drivers': ['drivers.view'],
  'fake-places': ['drivers.view'],
  reps: ['reps.view'],
  'driver-papers': ['drivers.view'],
  // Seeing the pictures needs drivers.documents too: the page says so.
  'driver-paper-reviews': ['drivers.documentsManage'],
  'store-changes': ['stores.view'],
  'driver-changes': ['drivers.view'],
  'driver-licences': ['drivers.view'],
  'stopped-accounts': ['drivers.view', 'users.view', 'stores.view'],
  'store-images': ['stores.view'],
  'store-deals': ['stores.view'],
  'store-sections': ['stores.view'],
  'store-orders': ['stores.view'],
  'store-billing': ['storeBilling.view'],
  'money-due': ['commissions.view', 'storeBilling.view'],
  areas: ['areas.view'],
  places: ['areas.view'],
  'store-pickup': ['stores.view'],
  'store-own-delivery': ['stores.view'],
  'commission-amount': ['settings.view', 'commissions.settings'],
  subscription: ['settings.view', 'commissions.settings'],
  'company-details': ['settings.view', 'settings.company'],
  // Read by everyone who may see the settings; the whole app, or one part of
  // it (settings.pause), is stopped on the same page.
  maintenance: ['settings.view', 'settings.maintenance', 'settings.pause'],
  'email-confirm': ['settings.view'],
  'insurance-cases': ['insurance.view'],
  'insurance-wallets': ['insurance.view'],
  'insurance-settings': ['insurance.view'],
  legal: ['settings.view'],
  'app-update': ['appUpdate.send', 'appUpdate.view'],
  'old-apps': ['appUpdate.view'],
  staff: ['owner'],
  'staff-activity': ['owner'],
  'staff-requests': ['owner'],
  'staff-approvals': ['owner'],
  'demo-kits': ['owner'],
  'server-health': ['owner'],
  'money-account': ['owner'],
  'legal-versions': ['owner'],
  'ad-display': ['owner'],
  'app-features': ['owner'],
  'problems': ['owner'],
  'backup-status': ['owner'],
  'code-deadline': ['owner'],
  'payment-contact': ['owner'],
  'offer-pricing': ['owner'],
  'free-days': ['owner'],
  'payment-code-hours': ['owner'],
  'refusal-limit': ['owner'],
  'store-times': ['owner'],
  'support-hours': ['owner'],
  'support-names': ['owner'],
  'contact-links': ['owner'],
  'order-times': ['owner'],
  'order-types': ['owner'],
  'late-orders': ['owner'],
  'cannot-deliver-limit': ['owner'],
  'notice-texts': ['owner'],
  'email-texts': ['owner'],
  'ready-texts': ['owner'],
});

function adminCanOpenPage(page) {
  const needed = PAGE_PERMISSIONS[page];
  return !needed || adminCanAny(needed);
}

const LIST_MODAL_PERMISSIONS = Object.freeze({
  drivers: 'drivers.view',
  users: 'users.view',
  commissionReport: 'dashboard.money',
  payouts: 'commissions.view',
});

// "تحتاج متابعة": opening the list of a kind needs what its page needs.
const FOLLOW_UP_PERMISSIONS = Object.freeze({
  registrations: 'registrations.view',
  support: 'chat.view',
  'driver-reports': 'reports.view',
  'user-reports': 'reports.view',
  'deletion-requests': 'deletionRequests.view',
  'staff-activity': 'owner',
  'staff-requests': 'owner',
  feedback: 'feedback.view',
  'overdue-orders': 'orders.view',
  'store-requests': 'stores.view',
  'store-changes': 'stores.view',
  'driver-changes': 'drivers.view',
  'driver-licences': 'drivers.view',
  'driver-paper-reviews': 'drivers.documentsManage',
  'store-reports': 'reports.view',
  'insurance-cases': 'insurance.view',
  'broadcasts-missed': 'owner',
});

// The pager of each paged list needs what the list itself needs.
const LIST_PAGER_PERMISSIONS = Object.freeze({
  orders: 'orders.view',
  drivers: 'drivers.view',
  users: 'users.view',
  driversModal: 'drivers.view',
  usersModal: 'users.view',
  invoices: 'invoices.view',
  feedback: 'feedback.view',
  'deletion-requests': 'deletionRequests.view',
  'broadcast-drivers': 'broadcast.view',
  'broadcast-users': 'broadcast.view',
  'broadcast-stores': 'broadcast.view',
  'app-update': 'appUpdate.view',
  'old-apps': 'appUpdate.view',
  'legal-people': 'owner',
  chat: 'chat.view',
  stores: 'stores.view',
  'store-orders': 'stores.view',
});

// The permission each button (data-admin-action) needs; a function gets
// the button's arguments. Buttons not listed (close, tabs...) are open.
const ACTION_PERMISSIONS = Object.freeze({
  activateDriver: 'drivers.status',
  freezeDriver: 'drivers.status',
  activateUser: 'users.status',
  freezeUser: 'users.status',
  approveProvider: 'registrations.approve',
  rejectProvider: 'registrations.reject',
  changeDriverPassword: 'drivers.password',
  changeUserPassword: 'users.password',
  deleteDriver: 'drivers.delete',
  deleteUser: 'users.delete',
  deleteReport: 'reports.delete',
  assignOrderDriver: 'orders.driver',
  removeOrderDriver: 'orders.driver',
  editOrderDetails: 'orders.edit',
  widenOrder: 'orders.widen',
  acceptOrderForStore: 'orders.store_act',
  refuseOrderForStore: 'orders.store_act',
  readyOrderForStore: 'orders.store_act',
  messageOrderPerson: 'chat.send',
  editFreeMonth: (kind) => (kind === 'store' ? 'stores.view' : 'drivers.view'),
  editAllFreeMonths: (list) => (list === 'stores' ? 'stores.view' : 'drivers.view'),
  toggleFreeMonthFilter: (list) => (list === 'stores' ? 'stores.view' : 'drivers.view'),
  deleteAd: 'ads.delete',
  editAd: 'ads.edit',
  approveStoreRequest: 'stores.approve',
  approveStoreChange: 'stores.edit',
  rejectStoreChange: 'stores.edit',
  approveDriverName: 'drivers.edit',
  rejectDriverName: 'drivers.edit',
  editDriverLicence: 'drivers.edit',
  openStoreChangeStore: 'stores.view',
  openStoreImages: 'stores.view',
  closeStoreImages: 'stores.view',
  approveAllStoreImages: 'stores.catalog',
  approveStoreImage: 'stores.catalog',
  rejectStoreImage: 'stores.catalog',
  removeStoreDeal: 'stores.catalog',
  selectStoreFromList: 'stores.view',
  viewStoreOrders: 'stores.view',
  showAllStoreOrders: 'stores.view',
  viewStoreOrderChat: 'stores.chat',
  openStoreBilling: 'storeBilling.view',
  openStoreItems: 'stores.view',
  hideStoreItem: 'stores.catalog',
  showStoreItem: 'stores.catalog',
  saveStoreBillingPlan: 'storeBilling.plan',
  recordStoreBillingPayment: 'storeBilling.pay',
  addStoreBillingAdjustment: 'storeBilling.view',
  makeStoreBillingCode: 'storeBilling.code',
  undoStoreBillingPayment: 'storeBilling.pay',
  unlockPaymentCode: (kind) => (kind === 'store' ? 'storeBilling.code' : 'paymentCodes.generate'),
  editOwnCommission: 'owner',
  exemptOrderCommission: 'commissions.view',
  undoOrderExemption: 'commissions.view',
  setInsuranceExemption: 'owner',
  recordCustomerRefund: 'customerRefunds.manage',
  cancelCustomerRefund: 'customerRefunds.manage',
  viewStoreInvoice: 'storeBilling.view',
  openEditStore: 'stores.edit',
  freezeStore: 'stores.status',
  activateStore: 'stores.status',
  changeFreezeEnd: (kind) => ({ driver: 'drivers.status', user: 'users.status', store: 'stores.status' })[kind] || 'owner',
  stopAccountThing: (kind) => ({ driver: 'drivers.restrict', user: 'users.restrict', store: 'stores.restrict' })[kind] || 'owner',
  giveBackAccountThing: (kind) => ({ driver: 'drivers.restrict', user: 'users.restrict', store: 'stores.restrict' })[kind] || 'owner',
  signOutAccount: (kind) => ({ driver: 'drivers.signOut', user: 'users.signOut', store: 'stores.signOut' })[kind] || 'owner',
  closeStoreNow: 'stores.close',
  pinStore: 'stores.pin',
  unpinStore: 'stores.pin',
  blockStoreDirectOrders: 'stores.directOrders',
  allowStoreDirectOrders: 'stores.directOrders',
  hideRating: 'ratings.hide',
  restoreRating: 'ratings.hide',
  clearStoreOldPhones: 'stores.edit',
  cancelStoreOrderByAdmin: 'stores.cancelOrder',
  changeStorePassword: 'stores.password',
  deleteStore: 'stores.delete',
  rejectStoreRequest: 'stores.reject',
  editStoreSection: 'stores.sections',
  deleteStoreSection: 'stores.sections',
  moveStoreSection: 'stores.sections',
  toggleAdCountdown: 'ads.edit',
  toggleAd: 'ads.toggle',
  loadAdStats: 'ads.view',
  showAdDaily: 'ads.view',
  // Sensitive: a staff member asks the owner first (askOwnerFirst).
  markPaid: 'commissions.view',
  openPaymentCodeWindow: 'paymentCodes.generate',
  resetAllCommissions: 'owner',
  resetDriverCommission: 'commissions.view',
  undoCommissionAction: 'commissions.view',
  undoResetAll: 'owner',
  startPaidCounter: 'owner',
  undoPaidCounter: 'owner',
  approveStaffRequest: 'owner',
  rejectStaffRequest: 'owner',
  openChat: 'chat.view',
  sendChatMessage: 'chat.send',
  openAccountStatement: 'statements.view',
  openAccountActivity: 'owner',
  sendEmailConfirmation: 'settings.emailLink',
  sendMessageConfirmation: 'settings.emailLink',
  openDriverInvoices: 'invoices.view',
  openDriverReports: 'reports.view',
  viewReportDetail: 'reports.view',
  openInlineDriverEdit: 'drivers.edit',
  changeGovernorate: (kind) => (kind === 'store' ? 'stores.edit' : 'drivers.edit'),
  giveAccountRep: 'owner',
  openEditUser: 'users.edit',
  openOrderDetails: 'orders.view',
  readOrderChat: 'orders.chat',
  viewDriverOrdersViaDB: 'orders.view',
  viewUserOrdersViaDB: 'orders.view',
  openReplyModal: 'reports.reply',
  sendReply: 'reports.reply',
  printIncident: 'reports.view',
  resolveReport: 'reports.status',
  rejectReport: 'reports.status',
  reopenReport: 'reports.status',
  openNewReport: 'reports.open',
  takeReport: 'reports.view',
  handBackMyReport: 'reports.view',
  freeReport: 'reports.assign',
  chooseReportHolder: 'reports.assign',
  approveDeletionRequest: 'deletionRequests.approve',
  declineDeletionRequest: 'deletionRequests.decline',
  openDeletedAccount: 'deletedAccounts.view',
  loadMoreDeletedAccounts: 'deletedAccounts.view',
  loadMoreDeletedAccountOrders: 'deletedAccounts.view',
  restoreDeletedAccount: 'deletedAccounts.restore',
  purgeDeletedAccount: 'deletedAccounts.purge',
  openFeedbackDetail: 'feedback.view',
  toggleFeedbackImplemented: 'feedback.manage',
  markAllFeedbackRead: 'feedback.manage',
  sendFeedbackReply: 'feedback.reply',
  adminCancelOrder: 'orders.cancel',
  adminCompleteOrder: 'orders.complete',
  adminEndSuspension: 'orders.endSuspension',
  adminRejectOffer: 'orders.rejectOffer',
  adminResendOrder: 'orders.resend',
  toggleDriverAvailability: 'drivers.availability',
  viewDocuments: 'drivers.documents',
  viewPendingProviderDocuments: 'drivers.documents',
  uploadDriverDocument: 'drivers.documentsManage',
  deleteDriverDocument: 'drivers.documentsManage',
  showDriverPhoto: 'drivers.documentsManage',
  reviewDriverPapers: 'drivers.documents',
  selectDriverFromList: 'drivers.view',
  selectUserFromList: 'users.view',
  selectGovernorate: 'areas.view',
  clearProfileReports: (role) => (role === 'user' ? 'users.clearReports' : 'drivers.clearReports'),
  toggleAccountVerified: (kind) => ({ user: 'users.verify', store: 'stores.verify' }[kind] || 'drivers.verify'),
  sendBroadcast: (target) => ({ users: 'broadcast.users', stores: 'broadcast.stores' })[target] || 'broadcast.drivers',
  editBroadcast: (target) => ({ users: 'broadcast.users', stores: 'broadcast.stores' })[target] || 'broadcast.drivers',
  withdrawBroadcast: (target) => ({ users: 'broadcast.users', stores: 'broadcast.stores' })[target] || 'broadcast.drivers',
  editScheduledBroadcast: (target) => ({ users: 'broadcast.users', stores: 'broadcast.stores' })[target] || 'broadcast.drivers',
  cancelScheduledBroadcast: (target) => ({ users: 'broadcast.users', stores: 'broadcast.stores' })[target] || 'broadcast.drivers',
  seenScheduledBroadcast: 'owner',
  showBroadcastUnread: (target) => ({ users: 'users.view', stores: 'stores.view' })[target] || 'drivers.view',
  openMissedBroadcast: 'owner',
  sendAppUpdate: 'appUpdate.send',
  withdrawAppUpdate: 'appUpdate.send',
  downloadCommissionCsv: 'dashboard.money',
  openListModal: (kind) => LIST_MODAL_PERMISSIONS[kind] || 'owner',
  goToListPage: (list) => LIST_PAGER_PERMISSIONS[list] || 'owner',
  openFollowUpList: (key) => FOLLOW_UP_PERMISSIONS[key] || 'owner',
  openFollowUpChat: 'chat.view',
});

// Fields of the driver editor that need more than drivers.edit. They stay
// visible, locked.
const FIELD_PERMISSIONS = Object.freeze({
  inlineDriverStatus: 'drivers.status',
  inlineDriverAvailable: 'drivers.availability',
  inlineDriverCommissionDue: 'commissions.view',
  inlineDriverBillingEnabled: 'commissions.billing',
  inlineDriverBillingPreset: 'commissions.billing',
  inlineDriverBillingDays: 'commissions.billing',
  adminChatInput: 'chat.send',
  adminChatSendButton: 'chat.send',
  resolveChatButton: 'chat.resolve',
});

// Buttons that only change something, though what they need opens a list too:
// they go on like every change, and the server's refusal offers to send that
// exact change to the owner. Leave to look would not do it.
const CHANGE_ACTIONS = new Set(['removeOrderDriver', 'messageOrderPerson']);

function adminActionArgs(element) {
  const count = Number(element.getAttribute('data-admin-arg-count') || '0');
  const args = [];
  for (let index = 1; index <= count; index += 1) {
    args.push(element.getAttribute(`data-admin-arg-${index}`) ?? '');
  }
  return args;
}

function adminActionPermission(action, args = []) {
  const rule = ACTION_PERMISSIONS[action];
  if (!rule) return '';
  return typeof rule === 'function' ? rule(...args) : rule;
}

function adminActionAllowed(action, args = []) {
  return adminCan(adminActionPermission(action, args));
}

/** Money this account may not see: such a button or page is hidden. */
function hiddenMoney(permissions) {
  const list = permissions.filter(Boolean);
  return list.length > 0
    && list.every((permission) => isMoneyPermission(permission))
    && !adminCanAny(list);
}

function pageHidden(page) {
  return hiddenMoney(PAGE_PERMISSIONS[page] || []);
}

function lockField(element) {
  if (element.tagName === 'TEXTAREA' || (element.tagName === 'INPUT' && !['checkbox', 'radio'].includes(element.type))) {
    element.readOnly = true;
  } else {
    element.disabled = true;
  }
  element.setAttribute('aria-disabled', 'true');
  element.title = 'مش مسموح لحسابك تغيّر هالإشي';
  element.classList.add('perm-locked');
}

/** A change (not money) a staff member may send to the owner: its field stays open. */
function askableChange(permission) {
  return adminCanAskOwner(permission)
    && !isMoneyPermission(permission)
    && !permission.endsWith('.view')
    && !adminAccount.viewPermissions.has(permission);
}

/** Hides the money, and locks the fields, inside [root] this account cannot use. */
function applyPermissionVisibility(root = document) {
  if (adminAccount.isOwner) return;
  const each = (selector, apply) => {
    if (root instanceof Element && root.matches(selector)) apply(root);
    root.querySelectorAll(selector).forEach(apply);
  };
  const hide = (element) => element.classList.add('perm-hidden');
  // Buttons stay; a click says "أنت غير مخوّل" (except money).
  each('[data-admin-action]', (element) => {
    const permission = adminActionPermission(element.getAttribute('data-admin-action'), adminActionArgs(element));
    if (hiddenMoney([permission])) hide(element);
  });
  // A form for a change the staff member may ask the owner for stays (saving
  // it offers the request); what only shows things stays hidden.
  each('[data-perm]', (element) => {
    if (!adminCan(element.dataset.perm) && !askableChange(element.dataset.perm)) hide(element);
  });
  each('[data-perm-any]', (element) => {
    if (!adminCanAny(element.dataset.permAny.split(/\s+/).filter(Boolean))) hide(element);
  });
  each('[data-perm-disable]', (element) => {
    if (!adminCan(element.dataset.permDisable) && !askableChange(element.dataset.permDisable)) lockField(element);
  });
  // Pages stay in the menus; opening one says "أنت غير مخوّل" (except money).
  each('.subject-tab[data-page]', (element) => { if (pageHidden(element.dataset.page)) hide(element); });
  // A door of the menu, or an option's tile: hidden when all its pages are.
  each('[data-pages]', (element) => {
    const itsPages = element.dataset.pages.split(/\s+/).filter(Boolean);
    if (itsPages.every((page) => pageHidden(page))) hide(element);
  });
  each('[data-goto-page]', (element) => { if (pageHidden(element.dataset.gotoPage)) hide(element); });
  Object.entries(FIELD_PERMISSIONS).forEach(([id, permission]) => {
    const element = document.getElementById(id);
    if (element && !adminCan(permission) && !askableChange(permission) && !element.classList.contains('perm-locked')) lockField(element);
  });
}

if (!adminAccount.isOwner) {
  applyPermissionVisibility(document);
  // Lists and dialogs are built later: check what they add too.
  new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      mutation.addedNodes.forEach((node) => {
        if (node instanceof Element) applyPermissionVisibility(node);
      });
    });
  }).observe(document.body, { childList: true, subtree: true });
}

// ================================================
// Alerts: a new support message, driver sign-up, report or deletion
// request shows in the tab title and icon, on the installed app's icon,
// with a short sound and, when allowed, as a notification on this device.
// The choices are kept per device. While the dashboard is closed the
// server sends the notification (Web Push, /admin/push, admin-sw.js).
// ================================================
const ALERT_SOURCES = [
  { badge: 'chatBadge', label: 'رسائل الدعم', text: 'رسالة دعم جديدة', page: 'support-chat' },
  { badge: 'pendingBadge', label: 'سائقين بيستنوا الموافقة', text: 'سائق جديد ينتظر الموافقة', page: 'pending-providers' },
  { badge: 'storeRequestsBadge', label: 'متاجر بتستنى الموافقة', text: 'متجر جديد ينتظر الموافقة', page: 'store-requests' },
  { badge: 'storeChangesBadge', label: 'طلبات تغيير بيانات متجر', text: 'طلب تغيير بيانات متجر', page: 'store-changes' },
  { badge: 'driverChangesBadge', label: 'أسماء وأرقام سائقين جديدة', text: 'سائق غيّر اسمه أو رقمه', page: 'driver-changes' },
  { badge: 'driverLicencesBadge', label: 'رخص سائقين خلصت أو قرّبت', text: 'رخصة سائق خلصت أو قرّبت', page: 'driver-licences' },
  { badge: 'paperReviewsBadge', label: 'وثائق سائقين بتستنى مراجعة', text: 'سائق بعت وثائقه وبتستنى مراجعتك', page: 'driver-paper-reviews' },
  { badge: 'storeImagesBadge', label: 'صور متاجر للمراجعة', text: 'صورة متجر جديدة بتستنى موافقتك', page: 'store-images' },
  { badge: 'driverReportsBadge', label: 'شكاوى على سائقين', text: 'شكوى جديدة على سائق', page: 'driver-reports' },
  { badge: 'userReportsBadge', label: 'شكاوى على زبائن', text: 'شكوى جديدة على زبون', page: 'user-reports' },
  { badge: 'storeReportsBadge', label: 'شكاوى على متاجر', text: 'شكوى جديدة على متجر', page: 'store-reports' },
  { badge: 'deletionRequestsBadge', label: 'طلبات حذف حساب', text: 'طلب حذف حساب جديد', page: 'deletion-requests' },
  { badge: 'feedbackBadge', label: 'اقتراحات من الناس', text: 'اقتراح جديد', page: 'feedback' },
  { badge: 'staffActivityBadge', label: 'حركات الموظفين', text: 'حركة جديدة لموظف', page: 'staff-activity' },
  { badge: 'staffRequestsBadge', label: 'طلبات الموظفين', text: 'طلب جديد من موظف ينتظر موافقتك', page: 'staff-requests' },
  { badge: 'backupBadge', label: 'النسخة الاحتياطية بدها انتباهك', text: 'النسخة الاحتياطية ما نجحت', page: 'backup-status' },
];
const ALERT_SETTINGS_KEY = 'swifora.admin.alerts';
const ALERT_SOUND_GAP_MS = 3000;
const ALERT_SOUND_LATE_MS = 5000;
// Counts read before the first data load finishes are the starting point,
// not news; after this long alerts start anyway.
const ALERT_ARM_FALLBACK_MS = 15000;

const adminAlertState = {
  baseTitle: document.title,
  counts: new Map(),
  total: 0,
  armed: false,
  ready: new Set(),
  flashTimer: null,
  flashOn: false,
  flashText: '',
  iconLink: null,
  iconHref: '',
  iconImage: null,
  audio: null,
  lastSoundAt: 0,
  registration: null,
  pushConfig: null,
  pushActive: false,
  scheduled: false,
};

function readAlertSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(ALERT_SETTINGS_KEY) || '{}') || {};
    return { sound: raw.sound !== false, notify: raw.notify === true };
  } catch (_) {
    return { sound: true, notify: false };
  }
}

function saveAlertSettings(settings) {
  try {
    localStorage.setItem(ALERT_SETTINGS_KEY, JSON.stringify(settings));
  } catch (_) {}
}

function alertBadgeCount(badge) {
  if (!badge || badge.classList.contains('csp-hidden')) return 0;
  if (getComputedStyle(badge).display === 'none') return 0;
  return Math.max(0, Number(badge.textContent) || 0);
}

/** The page title without the alert count (set by updatePageTitle). */
function setBaseDocumentTitle(title) {
  adminAlertState.baseTitle = title;
  renderAlertTitle();
}

function renderAlertTitle() {
  const { baseTitle, total, flashOn, flashText } = adminAlertState;
  if (flashOn && flashText) document.title = `● ${flashText}`;
  else document.title = total > 0 ? `(${total}) ${baseTitle}` : baseTitle;
}

function startTitleFlash(text) {
  adminAlertState.flashText = text;
  if (adminAlertState.flashTimer) return;
  adminAlertState.flashTimer = setInterval(() => {
    adminAlertState.flashOn = !adminAlertState.flashOn;
    renderAlertTitle();
  }, 1500);
}

function stopTitleFlash() {
  clearInterval(adminAlertState.flashTimer);
  adminAlertState.flashTimer = null;
  adminAlertState.flashOn = false;
  adminAlertState.flashText = '';
  renderAlertTitle();
}

function renderAlertIcon() {
  const state = adminAlertState;
  if (!state.iconLink) {
    state.iconLink = document.querySelector('link[rel="icon"]');
    state.iconHref = state.iconLink ? state.iconLink.href : '';
  }
  const link = state.iconLink;
  if (!link) return;
  if (state.total <= 0) {
    link.href = state.iconHref;
    return;
  }
  const draw = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(state.iconImage, 0, 0, 64, 64);
    ctx.beginPath();
    ctx.arc(44, 20, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#e74c3c';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0b0e14';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(state.total > 9 ? '9+' : String(state.total), 44, 21);
    link.href = canvas.toDataURL('image/png');
  };
  if (state.iconImage && state.iconImage.complete) {
    draw();
    return;
  }
  if (!state.iconImage) {
    state.iconImage = new Image();
    state.iconImage.addEventListener('load', () => renderAlertIcon());
    state.iconImage.src = state.iconHref || '/icons/icon-192.png';
  }
}

function renderAppBadge() {
  try {
    if (adminAlertState.total > 0 && navigator.setAppBadge) {
      navigator.setAppBadge(adminAlertState.total).catch(() => {});
    } else if (navigator.clearAppBadge) {
      navigator.clearAppBadge().catch(() => {});
    }
  } catch (_) {}
}

function renderAlertBell() {
  const count = document.getElementById('alertsToggleCount');
  if (!count) return;
  count.textContent = adminAlertState.total > 99 ? '99+' : String(adminAlertState.total);
  count.hidden = adminAlertState.total <= 0;
  renderAlertList();
}

/**
 * What the bell's number counts: one line per waiting kind, each opening its
 * page. Without it the panel showed only the settings, so the number looked
 * like it came from nowhere.
 */
function renderAlertList() {
  const list = document.getElementById('alertsList');
  if (!list) return;
  const waiting = ALERT_SOURCES
    .map((source) => ({ source, count: adminAlertState.counts.get(source.badge) || 0 }))
    .filter((item) => item.count > 0);
  list.replaceChildren();
  if (!waiting.length) {
    const empty = document.createElement('p');
    empty.className = 'alerts-empty';
    empty.textContent = 'ما في اشي جديد بيستنّاك ✓';
    list.append(empty);
    return;
  }
  waiting.forEach(({ source, count: n }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'alerts-item';
    button.dataset.alertPage = source.page;
    const label = document.createElement('span');
    label.textContent = source.label;
    const number = document.createElement('b');
    number.textContent = n > 99 ? '99+' : String(n);
    button.append(label, number);
    list.append(button);
  });
}

function alertAudioContext() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return null;
  if (!adminAlertState.audio) adminAlertState.audio = new Context();
  return adminAlertState.audio;
}

/** A short two-note chime (no sound file needed). */
function playAlertSound({ force = false } = {}) {
  const now = Date.now();
  if (!force && now - adminAlertState.lastSoundAt < ALERT_SOUND_GAP_MS) return;
  adminAlertState.lastSoundAt = now;
  try {
    const ctx = alertAudioContext();
    if (!ctx) return;
    if (ctx.state === 'running') {
      chimeOn(ctx);
      return;
    }
    // The browser holds the sound (no click yet since the page opened, or a
    // call or the lock screen took it on an iPhone): asked for again, and
    // played only if it comes back at once, never a pile of old alerts.
    ctx.resume().then(() => {
      if (Date.now() - now < ALERT_SOUND_LATE_MS) chimeOn(ctx);
    }).catch(() => {});
  } catch (_) {}
}

function chimeOn(ctx) {
  try {
    const start = ctx.currentTime + 0.02;
    [[880, 0], [1318.5, 0.17]].forEach(([frequency, offset]) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.3, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.4);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + 0.45);
    });
  } catch (_) {}
}

function showLocalAlertNotification(source, { body = 'اضغط لفتح الصفحة.' } = {}) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const options = {
    body,
    tag: `swifora-admin-${source.page}`,
    renotify: true,
    icon: '/icons/icon-192.png',
    lang: 'ar',
    dir: 'rtl',
    data: { page: source.page },
  };
  if (adminAlertState.registration) {
    adminAlertState.registration.showNotification(source.text, options).catch(() => {});
    return;
  }
  try {
    const notification = new Notification(source.text, options);
    notification.addEventListener('click', () => {
      window.focus();
      navigateTo(source.page);
      notification.close();
    });
  } catch (_) {}
}

function announceAlerts(arrived) {
  // Only the kinds this account hears, and not in its quiet hours (js/alert-wishes.js).
  const fresh = arrived.filter((source) => alertRings(source.page));
  if (!fresh.length) return;
  const settings = readAlertSettings();
  const away = document.hidden || !document.hasFocus();
  if (settings.sound) playAlertSound();
  if (away) startTitleFlash(fresh[0].text);
  // With Web Push on this device the server's notification arrives instead.
  if (settings.notify && away && !adminAlertState.pushActive) {
    fresh.forEach((source) => showLocalAlertNotification(source));
  }
}

function checkAlertBadges() {
  adminAlertState.scheduled = false;
  const fresh = [];
  let total = 0;
  ALERT_SOURCES.forEach((source) => {
    const count = alertBadgeCount(document.getElementById(source.badge));
    const before = adminAlertState.counts.get(source.badge);
    if (adminAlertState.armed && before !== undefined && count > before) fresh.push(source);
    adminAlertState.counts.set(source.badge, count);
    total += count;
  });
  adminAlertState.total = total;
  renderAlertTitle();
  renderAlertIcon();
  renderAppBadge();
  renderAlertBell();
  if (fresh.length) announceAlerts(fresh);
}

function scheduleAlertCheck() {
  if (adminAlertState.scheduled) return;
  adminAlertState.scheduled = true;
  setTimeout(checkAlertBadges, 60);
}

/**
 * Called once the first stats ('stats'), chat ('chat') and staff activity
 * ('staff') loads are done.
 */
function adminAlertsReady(part) {
  adminAlertState.ready.add(part);
  if (adminAlertState.ready.has('stats') && adminAlertState.ready.has('chat') && adminAlertState.ready.has('staff')) {
    setTimeout(() => {
      checkAlertBadges();
      adminAlertState.armed = true;
    }, 100);
  }
}

function base64UrlToBytes(value) {
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function isAppleMobile() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isInstalledApp() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

async function loadPushConfig() {
  if (adminAlertState.pushConfig) return adminAlertState.pushConfig;
  try {
    const res = await adminFetch('/admin/push/config');
    const data = await res.json();
    adminAlertState.pushConfig = {
      enabled: data.enabled === true && typeof data.publicKey === 'string' && data.publicKey !== '',
      publicKey: data.publicKey || '',
    };
  } catch (_) {
    adminAlertState.pushConfig = { enabled: false, publicKey: '' };
  }
  return adminAlertState.pushConfig;
}

/** Subscribes this device to the server's alerts; false when it cannot. */
async function startPushAlerts() {
  const registration = adminAlertState.registration;
  if (!registration || !pushSupported() || Notification.permission !== 'granted') return false;
  const config = await loadPushConfig();
  if (!config.enabled) return false;
  try {
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(config.publicKey),
      });
    }
    const res = await adminFetch('/admin/push/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(subscription.toJSON()),
    });
    adminAlertState.pushActive = res.ok;
    return res.ok;
  } catch (_) {
    adminAlertState.pushActive = false;
    return false;
  }
}

async function stopPushAlerts() {
  adminAlertState.pushActive = false;
  const registration = adminAlertState.registration;
  if (!registration || !pushSupported()) return;
  try {
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return;
    await adminFetch('/admin/push/subscriptions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => {});
    await subscription.unsubscribe();
  } catch (_) {}
}

function setAlertsStatus(text) {
  const status = document.getElementById('alertsStatus');
  if (status) status.textContent = text;
}

async function describeNotifyState() {
  const hint = document.getElementById('alertsNotifyHint');
  if (!hint) return;
  const config = await loadPushConfig();
  if (!('Notification' in window)) {
    hint.textContent = isAppleMobile() && !isInstalledApp()
      ? 'على iPhone: أضف اللوحة إلى الشاشة الرئيسية أولاً (مشاركة ← إضافة إلى الشاشة الرئيسية).'
      : 'هذا المتصفح لا يدعم الإشعارات.';
    return;
  }
  if (Notification.permission === 'denied') {
    hint.textContent = 'الإشعارات ممنوعة لهذا الموقع في إعدادات المتصفح.';
    return;
  }
  hint.textContent = config.enabled && pushSupported()
    ? 'تصل حتى واللوحة مغلقة.'
    : 'تظهر ما دامت اللوحة مفتوحة، ولو في الخلفية.';
}

async function setNotifyEnabled(enabled) {
  const box = document.getElementById('alertsNotify');
  const settings = readAlertSettings();
  if (!enabled) {
    saveAlertSettings({ ...settings, notify: false });
    await stopPushAlerts();
    setAlertsStatus('طفينا الإشعارات على هالجهاز.');
    return;
  }
  if (!('Notification' in window)) {
    if (box) box.checked = false;
    await describeNotifyState();
    setAlertsStatus('لا يمكن تشغيل الإشعارات في هذا المتصفح.');
    return;
  }
  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') {
    if (box) box.checked = false;
    saveAlertSettings({ ...settings, notify: false });
    await describeNotifyState();
    setAlertsStatus('المتصفح مانع الإشعارات. اسمح فيها من إعدادات المتصفح لهالموقع.');
    return;
  }
  saveAlertSettings({ ...settings, notify: true });
  const pushed = await startPushAlerts();
  await describeNotifyState();
  setAlertsStatus(pushed
    ? 'تم. ستصلك الإشعارات على هذا الجهاز حتى واللوحة مغلقة.'
    : 'تم. ستصلك الإشعارات ما دامت اللوحة مفتوحة.');
}

async function testAlert() {
  const settings = readAlertSettings();
  playAlertSound({ force: true });
  if (!settings.notify) {
    setAlertsStatus(settings.sound ? 'هذا صوت التنبيه. شغّل «إشعارات الجهاز» لتجربة الإشعار أيضاً.' : 'الصوت والإشعارات متوقفة على هذا الجهاز.');
    return;
  }
  if (adminAlertState.pushActive) {
    try {
      const res = await adminFetch('/admin/push/test', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.sent > 0) {
        setAlertsStatus('أُرسل إشعار تجريبي إلى أجهزتك.');
        return;
      }
      if (data.throttled) {
        setAlertsStatus('انتظر قليلاً قبل التجربة مرة أخرى.');
        return;
      }
    } catch (_) {}
  }
  showLocalAlertNotification({ text: 'تجربة تنبيه سويفورا', page: 'dashboard' }, { body: 'التنبيهات تعمل على هذا الجهاز.' });
  setAlertsStatus('ظهر إشعار تجريبي على هذا الجهاز.');
}

function setUpAlertsPanel() {
  const toggle = document.getElementById('alertsToggle');
  const panel = document.getElementById('alertsPanel');
  const sound = document.getElementById('alertsSound');
  const notify = document.getElementById('alertsNotify');
  const test = document.getElementById('alertsTest');
  if (!toggle || !panel) return;

  const settings = readAlertSettings();
  if (sound) sound.checked = settings.sound;
  if (notify) {
    notify.checked = settings.notify
      && 'Notification' in window && Notification.permission === 'granted';
  }

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      setAlertsStatus('');
      describeNotifyState();
      (sound || panel).focus();
    }
  }
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  // A line in «الجديد عندك» opens its page.
  panel.addEventListener('click', (event) => {
    const item = event.target.closest('[data-alert-page]');
    if (!item) return;
    setOpen(false);
    navigateTo(item.dataset.alertPage);
  });
  document.addEventListener('click', (event) => {
    if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      setOpen(false);
      toggle.focus();
    }
  });
  sound?.addEventListener('change', () => {
    saveAlertSettings({ ...readAlertSettings(), sound: sound.checked });
    if (sound.checked) playAlertSound({ force: true });
    setAlertsStatus(sound.checked ? 'رح تسمع صوت لما ييجي إشي جديد.' : 'طفينا الصوت على هالجهاز.');
  });
  notify?.addEventListener('change', () => {
    notify.disabled = true;
    setNotifyEnabled(notify.checked).finally(() => { notify.disabled = false; });
  });
  test?.addEventListener('click', () => testAlert());
}

(function setUpAdminAlerts() {
  ALERT_SOURCES.forEach((source) => {
    const badge = document.getElementById(source.badge);
    if (!badge) return;
    new MutationObserver(scheduleAlertCheck).observe(badge, {
      attributes: true, childList: true, characterData: true, subtree: true,
    });
  });
  setTimeout(() => {
    adminAlertsReady('stats');
    adminAlertsReady('chat');
    adminAlertsReady('staff');
  }, ALERT_ARM_FALLBACK_MS);

  // Browsers allow sound only after a click or key press. Not only the
  // first: an iPhone takes the sound away again after a call or the lock
  // screen, and the next touch brings it back.
  const unlockAudio = () => {
    try {
      const ctx = alertAudioContext();
      if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    } catch (_) {}
  };
  ['pointerdown', 'pointerup', 'keydown'].forEach((name) => {
    document.addEventListener(name, unlockAudio, { passive: true });
  });

  const back = () => {
    if (!document.hidden && document.hasFocus()) stopTitleFlash();
  };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);

  setUpAlertsPanel();

  // Signing out stops this device's notifications first.
  document.querySelector('.account-logout')?.addEventListener('submit', function stopAlertsThenSignOut(event) {
    if (!adminAlertState.pushActive) return;
    event.preventDefault();
    const form = this;
    const leave = () => form.submit();
    Promise.race([stopPushAlerts(), new Promise((resolve) => setTimeout(resolve, 2500))]).then(leave, leave);
  });

  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type === 'swifora-open-page' && typeof data.page === 'string' && pages[data.page]) {
      navigateTo(data.page);
    }
  });
  navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' })
    .then(async (registration) => {
      adminAlertState.registration = registration;
      const settings = readAlertSettings();
      if (!settings.notify) return;
      if (!('Notification' in window) || Notification.permission !== 'granted') {
        saveAlertSettings({ ...settings, notify: false });
        const box = document.getElementById('alertsNotify');
        if (box) box.checked = false;
        return;
      }
      // Renews this device's link to the signed-in admin.
      await startPushAlerts();
    })
    .catch(() => {});
})();

// Every page is a tab of one subject (the .subject-head around it): a door
// of the menu, or an option in the window.
function subjectTabOf(pageId) {
  return document.querySelector(`.subject-tab[data-page="${CSS.escape(pageId)}"]`);
}

function subjectHeadOf(pageId) {
  const tab = subjectTabOf(pageId);
  return tab ? tab.closest('.subject-head') : null;
}

/** The app bar names the subject and the open section. */
function updatePageTitle(pageId) {
  const tab = subjectTabOf(pageId);
  const head = tab ? tab.closest('.subject-head') : null;
  const titleEl = document.getElementById('pageTitle');
  const subtitleEl = document.getElementById('pageSubtitle');
  if (!tab || !head || !titleEl || !subtitleEl) return;
  const subject = head.querySelector('h2')?.textContent.trim() || '';
  const section = tab.querySelector('.subject-tab-name')?.textContent.trim() || '';
  // A subject of one page named like it (الرئيسية) says its name once.
  const sameName = section === subject;
  titleEl.textContent = subject;
  subtitleEl.textContent = sameName ? '' : section;
  setBaseDocumentTitle(sameName ? `${subject} — سويفورا` : `${section} — ${subject} — سويفورا`);
}

function markActiveNavigation(pageId) {
  const tab = subjectTabOf(pageId);
  const head = tab ? tab.closest('.subject-head') : null;
  if (!head) return;
  const inWindow = Boolean(head.dataset.door);
  const place = inWindow ? optionHost : document.getElementById('mainContent');
  place.querySelectorAll('.subject-head[data-subject]').forEach((element) => {
    element.hidden = element !== head;
  });
  place.querySelectorAll('.subject-tab[data-page]').forEach((element) => {
    const active = element === tab;
    element.setAttribute('aria-selected', String(active));
    element.tabIndex = active ? 0 : -1;
  });
  head.querySelector('.subject-about').textContent = tab.dataset.about || '';
  tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  // The menu follows the page under the window.
  if (inWindow) return;
  document.getElementById('doorLocked').hidden = true;
  markDoor(head.dataset.subject);
}

function markDoor(subject) {
  document.querySelectorAll('.subject-item[data-subject]').forEach((item) => {
    const active = item.dataset.subject === subject;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });
}

/**
 * Opens a page: shows it (a part of an option in the window), updates the
 * title and the menus, loads its data and records it in the address
 * (#orders) so the back button and reloads return to it.
 */
function navigateTo(pageId, { push = true } = {}) {
  if (MOVED_PAGES[pageId]) {
    navigateTo(MOVED_PAGES[pageId], { push });
    return;
  }
  // إضافة سائق is a side panel over السائقون.
  // Without the permission to add, the form still opens: saving it offers
  // to send the request to the owner.
  if (pageId === 'add-driver') {
    if (!adminCanOpenPage('add-driver') && !(push && adminCanAskOwner('drivers.add'))) {
      if (push) refuseAdminAttempt('page', 'add-driver');
      else navigateTo('home', { push: false });
      return;
    }
    if (!pages.drivers.classList.contains('active-page')) navigateTo('drivers', { push });
    if (!pages.drivers.classList.contains('active-page')) return;
    openAddDriverPanel();
    return;
  }
  // إضافة متجر, the same over المتاجر.
  if (pageId === 'add-store') {
    if (!adminCanOpenPage('add-store') && !(push && adminCanAskOwner('stores.add'))) {
      if (push) refuseAdminAttempt('page', 'add-store');
      else navigateTo('home', { push: false });
      return;
    }
    if (!pages.stores.classList.contains('active-page')) navigateTo('stores', { push });
    if (!pages.stores.classList.contains('active-page')) return;
    openAddStorePanel();
    return;
  }
  // إضافة زبون, a popup over الزبائن (add-customer.js).
  if (pageId === 'add-customer') {
    if (!adminCanOpenPage('add-customer') && !(push && adminCanAskOwner('users.add'))) {
      if (push) refuseAdminAttempt('page', 'add-customer');
      else navigateTo('home', { push: false });
      return;
    }
    if (!pages.users.classList.contains('active-page')) navigateTo('users', { push });
    if (!pages.users.classList.contains('active-page')) return;
    openAddCustomer();
    return;
  }
  // A page this account may not open: a click stays where it is and says
  // so; an address (reload, back button) goes to the home page.
  // A staff member may ask the owner to see it.
  if (pages[pageId] && !adminCanOpenPage(pageId) && push) {
    const permission = pageViewPermission(pageId);
    if (permission) askOwnerToView(permission, pageNameOf(pageId), { kind: 'page', name: pageId });
    else refuseAdminAttempt('page', pageId);
    return;
  }
  const page = pages[pageId] && adminCanOpenPage(pageId) ? pageId : 'home';
  closeAddDriverPanel({ restoreFocus: false });
  closeAddStorePanel({ restoreFocus: false });
  if (push || page !== 'home') reportAdminActivity('/admin/activity/page', { page });
  if (isOptionPage(page)) {
    showOptionPage(page, push);
    return;
  }
  basePageId = '';
  hideOptionWindow();
  const main = document.getElementById('mainContent');
  if (main) main.scrollTop = 0;
  window.scrollTo(0, 0);
  if (push && location.hash !== `#${page}`) {
    history.pushState({ page }, '', `#${page}`);
  }
  showBasePage(page);
}

window.addEventListener('popstate', () => {
  const page = (location.hash || '#home').slice(1);
  // Back from an option's window: only the window goes.
  if (page === basePageId) hideOptionWindow();
  else navigateTo(page, { push: false });
});

/**
 * A door of the menu opens its first page this account may open. With none,
 * the door still shows its options (tiles); with none of those either, its
 * page says «أنت غير مخوّل».
 */
function openSubject(subjectId) {
  const head = document.querySelector(`.subject-head[data-subject="${CSS.escape(subjectId)}"]`);
  if (!head) return;
  const tabs = [...head.querySelectorAll('.subject-tab[data-page]')];
  const first = tabs.find((tab) => adminCanOpenPage(tab.dataset.page));
  if (first) { navigateTo(first.dataset.page); return; }
  if (!head.querySelector('.option-tile:not(.perm-hidden)')) { navigateTo(tabs[0].dataset.page); return; }
  const main = document.getElementById('mainContent');
  basePageId = '';
  hideOptionWindow();
  main.querySelectorAll('.page-section').forEach((page) => page.classList.remove('active-page'));
  main.querySelectorAll('.subject-head[data-subject]').forEach((element) => { element.hidden = element !== head; });
  head.querySelector('.subject-about').textContent = '';
  document.getElementById('doorLocked').hidden = false;
  // «غير مخوّل», with the request to the owner.
  document.getElementById('doorLockedAsk').onclick = () => navigateTo(tabs[0].dataset.page);
  updatePageTitle(tabs[0].dataset.page);
  markDoor(subjectId);
}

document.querySelectorAll('.subject-item[data-subject]').forEach((item) => {
  item.addEventListener('click', () => openSubject(item.dataset.subject));
});

document.querySelectorAll('.subject-tab[data-page]').forEach((tab) => {
  tab.addEventListener('click', () => navigateTo(tab.dataset.page));
  // Arrow keys move between the tabs of a subject (right-to-left).
  tab.addEventListener('keydown', (event) => {
    const keys = { ArrowLeft: 1, ArrowRight: -1, Home: 'first', End: 'last' };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const tabs = [...tab.parentElement.querySelectorAll('.subject-tab[data-page]')]
      .filter((element) => !element.classList.contains('perm-hidden'));
    const at = tabs.indexOf(tab);
    const step = keys[event.key];
    const next = step === 'first' ? tabs[0]
      : step === 'last' ? tabs[tabs.length - 1]
        : tabs[(at + step + tabs.length) % tabs.length];
    if (next) { next.focus(); next.click(); }
  });
});

// An option's tile opens its window on the first part this account may open.
document.querySelectorAll('.option-tile[data-pages]').forEach((tile) => {
  const itsPages = tile.dataset.pages.split(/\s+/);
  tile.addEventListener('click', () => navigateTo(itsPages.find((page) => adminCanOpenPage(page)) || itsPages[0]));
});

document.querySelectorAll('[data-subject-action]').forEach((button) => {
  button.addEventListener('click', () => navigateTo(button.dataset.subjectAction));
});

// One search in the top bar: the dashboard's options by name, a driver,
// customer or store by name, ID, phone or email (the same searches as their
// pages), and the orders search for the same text. A result opens the account where it lives.
// It runs on Enter only, like the pages' own searches.
const GLOBAL_SEARCH_SHOWN = 5;
const GLOBAL_SEARCH_KINDS = Object.freeze([
  { key: 'driver', title: 'سائقين', icon: 'fa-car-side', permission: 'drivers.view', url: (q) => `/admin/drivers/search?id=${encodeURIComponent(q)}` },
  { key: 'user', title: 'زبائن', icon: 'fa-user', permission: 'users.view', url: (q) => `/admin/users/search?id=${encodeURIComponent(q)}` },
  { key: 'store', title: 'متاجر', icon: 'fa-store', permission: 'stores.view', url: (q) => `/admin/stores?q=${encodeURIComponent(q)}` },
]);

/** The accounts in one kind's answer: [{ id, name, detail }]. */
function globalSearchAccounts(kind, data) {
  if (!data || data.error) return { accounts: [], more: false };
  if (kind.key === 'store') {
    const stores = Array.isArray(data.stores) ? data.stores : [];
    return {
      accounts: stores.map((store) => ({ id: store.id, name: store.name || '', detail: [store.publicId ? `ID ${store.publicId}` : '', store.phone || '', store.governorate || ''].filter(Boolean).join(' · ') })),
      more: Number(data.total) > stores.length,
    };
  }
  const one = data.driver || data.user;
  const list = Array.isArray(data.matches) ? data.matches : (one ? [one] : []);
  return {
    // The account's ID (what the page's own search box shows), else its key.
    accounts: list.map((account) => ({ id: String(account.publicId || account._id || ''), name: account.fullName || account.name || 'مش محدد', detail: [account.publicId ? `ID ${account.publicId}` : '', account.phone || ''].filter(Boolean).join(' · ') })),
    more: data.more === true,
  };
}

/** The dashboard's own pages and adding windows whose name or line says [query]. */
function globalSearchOptions(query) {
  const wanted = normalizeAreaSearch(query);
  if (!wanted) return [];
  const shown = (selector) => [...document.querySelectorAll(selector)].filter((element) => !element.classList.contains('perm-hidden'));
  return [
    ...shown('.subject-tab[data-page]').map((tab) => ({ page: tab.dataset.page, name: pageNameOf(tab.dataset.page), about: tab.dataset.about || '', old: tab.dataset.oldName || '' })),
    ...shown('.option-tile-add[data-subject-action]').map((tile) => ({ page: tile.dataset.subjectAction, name: tile.textContent.trim(), about: '' })),
  ]
    .map((option) => ({ ...option, inName: normalizeAreaSearch(`${option.name} | ${option.old || ''}`).includes(wanted) }))
    .filter((option) => option.inName || (wanted.length > 3 && normalizeAreaSearch(option.about).includes(wanted)))
    .sort((a, b) => Number(b.inName) - Number(a.inName))
    .slice(0, 4);
}

(function setUpGlobalSearch() {
  const form = document.getElementById('globalSearchForm');
  const input = document.getElementById('globalSearchInput');
  const box = document.getElementById('globalSearchResults');
  if (!form || !input || !box) return;
  let latest = 0;

  function setOpen(open) {
    box.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
  }

  function resultButton(kind, account) {
    return `<button type="button" class="global-search-item" data-global-kind="${escapeHtml(kind.key)}" data-global-id="${escapeHtml(account.id)}"><i class="fas ${escapeHtml(kind.icon)}" aria-hidden="true"></i><span><strong>${escapeHtml(account.name)}</strong><small>${escapeHtml(account.detail)}</small></span></button>`;
  }

  async function search() {
    const query = input.value.trim();
    if (!query) { setOpen(false); return; }
    const run = ++latest;
    const kinds = GLOBAL_SEARCH_KINDS.filter((kind) => adminCan(kind.permission));
    const options = globalSearchOptions(query);
    const optionsHtml = options.length === 0 ? '' : `<div class="global-search-group"><p class="global-search-title">صفحات اللوحة</p>${options.map((option) => `<button type="button" class="global-search-item" data-goto-page="${escapeHtml(option.page)}"><i class="fas fa-arrow-up-right-from-square" aria-hidden="true"></i><span><strong>${escapeHtml(option.name)}</strong><small dir="auto">${escapeHtml(option.about)}</small></span></button>`).join('')}</div>`;
    box.innerHTML = `${optionsHtml}<p class="global-search-note">جاري البحث...</p>`;
    setOpen(true);
    const answers = await Promise.all(kinds.map(async (kind) => {
      try {
        const res = await adminFetch(kind.url(query));
        const found = globalSearchAccounts(kind, await res.json());
        return { kind, accounts: found.accounts, more: found.more };
      } catch (err) {
        return { kind, accounts: [], more: false, failed: true };
      }
    }));
    // An order by its number (the owner, 2026-12-18): opens in a popup.
    let orderHits = '';
    if (adminCan('orders.view') && /^#?[0-9a-f]{4,24}$/i.test(query)) {
      try {
        const res = await adminFetch(`/admin/api/order-lookup?q=${encodeURIComponent(query)}`);
        const data = await res.json();
        const rows = [
          ...(Array.isArray(data.orders) ? data.orders : []).map((order) => `<button type="button" class="global-search-item" data-open-order="${escapeHtml(order._id)}"><i class="fas fa-receipt" aria-hidden="true"></i><span><strong>طلب ${quickOrderNumber(order._id)} · ${escapeHtml(adminOrderTypeLabel(order.type))}</strong><small>${escapeHtml([adminOrderStatusLabel(order.status), order.byStoreName ? `طلب متجر: ${order.byStoreName}` : order.customerName, order.area].filter(Boolean).join(' · '))}</small></span></button>`),
          ...(Array.isArray(data.storeOrders) ? data.storeOrders : []).map((order) => `<button type="button" class="global-search-item" data-open-store-order="${escapeHtml(order._id)}"><i class="fas fa-bag-shopping" aria-hidden="true"></i><span><strong>طلب ${quickOrderNumber(order._id)} · ${escapeHtml(order.storeName || 'متجر')}</strong><small>${escapeHtml([storeOrderStatusText(order), order.customerName].filter(Boolean).join(' · '))}</small></span></button>`),
        ];
        if (rows.length) orderHits = `<div class="global-search-group"><p class="global-search-title">طلبات</p>${rows.join('')}</div>`;
      } catch (_) { /* the accounts still show */ }
    }
    if (run !== latest) return;
    const groups = answers.filter((answer) => answer.accounts.length > 0).map((answer) => `<div class="global-search-group">
        <p class="global-search-title">${escapeHtml(answer.kind.title)}</p>
        ${answer.accounts.slice(0, GLOBAL_SEARCH_SHOWN).map((account) => resultButton(answer.kind, account)).join('')}
        ${answer.accounts.length > GLOBAL_SEARCH_SHOWN || answer.more ? '<p class="global-search-note">في نتائج غيرها: اكتب الرقم أو الإيميل كاملاً عشان تلاقيه أسرع.</p>' : ''}
      </div>`);
    if (orderHits) groups.unshift(orderHits);
    if (optionsHtml) groups.unshift(optionsHtml);
    const failed = answers.some((answer) => answer.failed);
    const orders = adminCan('orders.view')
      ? `<button type="button" class="global-search-item global-search-orders" data-global-kind="orders"><i class="fas fa-receipt" aria-hidden="true"></i><span><strong>ابحث في الطلبات عن «${escapeHtml(query)}»</strong><small>رقم الطلب، أو ID الزبون أو السائق، أو رقم الهاتف</small></span></button>`
      : '';
    box.innerHTML = `${groups.join('') || `<p class="global-search-note">${failed ? 'ما زبط البحث، جرّب كمان مرة.' : 'ما لقينا إشي بهالاسم أو الرقم.'}</p>`}${orders}`;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearTimeout(typing);
    search();
  });
  // Results come while typing (the owner, 2026-12-18: everything quick).
  let typing = null;
  input.addEventListener('input', () => {
    clearTimeout(typing);
    if (input.value.trim().length < 2) { setOpen(false); return; }
    typing = setTimeout(search, 350);
  });
  box.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-open-order], [data-open-store-order], [data-goto-page]')) {
      setOpen(false);
      return; // quick-access.js opens it, an option its own window
    }
    const item = event.target instanceof Element ? event.target.closest('[data-global-kind]') : null;
    if (!item) return;
    const id = item.dataset.globalId || '';
    setOpen(false);
    // An account opens in a popup, on the page you are on (quick-access.js).
    if (item.dataset.globalKind === 'driver') { openAccountPopup('driver', id); return; }
    if (item.dataset.globalKind === 'user') { openAccountPopup('user', id); return; }
    if (item.dataset.globalKind === 'store') { openAccountPopup('store', id); return; }
    if (item.dataset.globalKind === 'orders') {
      const orderInput = document.getElementById('orderSearchInput');
      if (orderInput) orderInput.value = input.value.trim();
      listPageState.orders = 1;
      navigateTo('orders');
    }
  });
  document.addEventListener('click', (event) => {
    if (!box.hidden && !form.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !box.hidden) {
      setOpen(false);
      input.focus();
      return;
    }
    // "/" jumps to the search, unless typing somewhere already.
    const typing = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]');
    if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      input.focus();
    }
  });
})();

// The إضافة سائق side panel: opens over السائقون, closes with its button,
// the backdrop or Escape, and gives the focus back to what opened it.
let addDriverPanelOpener = null;

function openAddDriverPanel() {
  const panel = document.getElementById('page-add-driver');
  const backdrop = document.getElementById('addDriverBackdrop');
  if (!panel) return;
  if (panel.hidden) addDriverPanelOpener = document.activeElement;
  reportAdminActivity('/admin/activity/page', { page: 'add-driver' });
  document.getElementById('formSuccessMsg')?.classList.remove('show');
  document.getElementById('formErrorMsg')?.classList.remove('show');
  clearMissingFields(document.getElementById('addDriverForm'));
  panel.hidden = false;
  if (backdrop) backdrop.hidden = false;
  document.body.classList.add('side-panel-open');
  panel.focus();
}

function closeAddDriverPanel({ restoreFocus = true } = {}) {
  const panel = document.getElementById('page-add-driver');
  const backdrop = document.getElementById('addDriverBackdrop');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  if (backdrop) backdrop.hidden = true;
  document.body.classList.remove('side-panel-open');
  if (restoreFocus && addDriverPanelOpener && document.contains(addDriverPanelOpener)) addDriverPanelOpener.focus();
  addDriverPanelOpener = null;
}

document.getElementById('addDriverClose')?.addEventListener('click', () => closeAddDriverPanel());
document.getElementById('addDriverBackdrop')?.addEventListener('click', () => closeAddDriverPanel());
// Numbers are Western 0-9 everywhere (owner, 2026-12-12): an Arabic or
// Persian keyboard's ٠-٩ / ۰-۹ become 0-9 as they are typed, in every box.
// The number boxes are text boxes (data-number): a browser number box shows
// its digits in the browser's language, whatever the page says. In them
// only 0-9 and one dot stay (the Arabic decimal sign ٫ is a dot).
const EASTERN_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g;
function westernDigits(text) {
  return String(text).replace(EASTERN_DIGITS, (digit) => String(digit.charCodeAt(0) & 0xF));
}
document.addEventListener('input', (event) => {
  const box = event.target;
  if (!(box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement)) return;
  if (typeof box.value !== 'string') return;
  let fixed = westernDigits(box.value);
  if (box.dataset.number !== undefined) {
    fixed = fixed.replace(/[٫,]/g, '.').replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
  }
  if (fixed === box.value) return;
  // One character for one: the caret stays where it was.
  let start = null;
  let end = null;
  try { start = box.selectionStart; end = box.selectionEnd; } catch (err) { /* no caret on this type */ }
  box.value = fixed;
  if (start !== null) {
    try { box.setSelectionRange(start, end); } catch (err) { /* no caret on this type */ }
  }
}, true);

document.addEventListener('keydown', (event) => {
  const panel = document.getElementById('page-add-driver');
  // Esc closed a popup over the panel (popup-close.js): the panel stays.
  if (event.defaultPrevented) return;
  if (event.key === 'Escape' && panel && !panel.hidden) closeAddDriverPanel();
  const storePanel = document.getElementById('page-add-store');
  if (event.key === 'Escape' && storePanel && !storePanel.hidden) closeAddStorePanel();
});

// ---- What is missing (owner, 2026-12-13): a form names each field left
// empty or wrong, as its label reads, instead of "fill in all the fields" ----

/** The label the page shows for [field], without its star or small note. */
function fieldLabelText(field) {
  const scope = field.form || document;
  let label = field.id ? scope.querySelector(`label[for="${CSS.escape(field.id)}"]`) : null;
  if (!label) label = field.closest('.form-group')?.querySelector('label');
  if (!label) return field.getAttribute('aria-label') || field.placeholder || field.name;
  const copy = label.cloneNode(true);
  copy.querySelectorAll('.required, small, input').forEach((node) => node.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

/**
 * Marks [fields] until they change. With [focus] the first gets it: only
 * where the message stays in view then (a long form's message is beside
 * its button, away from its first field).
 */
function markMissingFields(fields, { focus = false } = {}) {
  for (const field of fields) {
    field.classList.add('field-missing');
    field.setAttribute('aria-invalid', 'true');
    const clear = () => {
      field.classList.remove('field-missing');
      field.removeAttribute('aria-invalid');
    };
    field.addEventListener('input', clear, { once: true });
    field.addEventListener('change', clear, { once: true });
  }
  if (focus) fields[0]?.focus();
}

// A window opened again starts clean: no red marks from the last try.
function clearMissingFields(root) {
  root?.querySelectorAll('.field-missing').forEach((field) => {
    field.classList.remove('field-missing');
    field.removeAttribute('aria-invalid');
  });
}

/** Of [fields], those left empty, in the page's order. */
function emptyFields(fields) {
  return fields.filter((field) => field && !String(field.value || '').trim());
}

/** «أكمل حقل "الاسم"» or «أكمل هذه الحقول: ...». */
function missingFieldsMessage(fields) {
  const names = fields.map((field) => `«${fieldLabelText(field)}»`);
  return names.length === 1 ? `أكمل حقل ${names[0]}.` : `أكمل هذه الحقول: ${names.join('، ')}.`;
}

/**
 * The point a pasted place carries, read as the server reads it
 * (services/storeFields.js storeLocationFromText: the same patterns in the
 * same order, so the page refuses nothing the server takes): "31.90, 35.20",
 * or a Google Maps / OpenStreetMap link with the point in it. Null when it
 * carries none, as a short link (maps.app.goo.gl) does. Whether the point
 * is inside Palestine is the server's to check.
 */
function storeLocationPoint(value) {
  let text = String(value || '').trim().slice(0, 2000);
  try { text = decodeURIComponent(text); } catch (_) { /* kept as it is */ }
  const patterns = [
    /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
    /mlat=(-?\d{1,2}(?:\.\d+)?)&mlon=(-?\d{1,3}(?:\.\d+)?)/,
    /(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return { lat: match[1], lng: match[2] };
  }
  return null;
}

/** Why a pasted place that carries no point is not taken. */
function storeLocationProblem(value) {
  const example = '\u206631.90, 35.20\u2069';
  // What WhatsApp and the phone's map share (storeFields.js storePlaceProblem).
  if (/(?:^|[\s/])(?:maps\.app\.goo\.gl|goo\.gl|g\.co|maps\.apple)\//i.test(String(value || ''))) {
    return 'هاد رابط قصير (زي اللي بيوصل عالواتساب) وما فيه مكان النقطة. الأسهل: اكبس «حدّد على الخريطة» وضع الدبوس على المتجر. أو افتح الرابط في المتصفح، وانتظر حتى تفتح الخريطة، ثم انسخ الرابط الطويل من شريط العنوان والصقه هنا.';
  }
  return /^https?:\/\/\S+$/i.test(String(value || '').trim())
    ? `هذا الرابط لا يحمل إحداثيات المكان (الرابط القصير لا يحملها). افتحه، ثم انسخ الرابط الطويل من شريط العنوان والصقه هنا، أو الصق الإحداثيات مثل: ${example}`
    : `الموقع غير مفهوم. الصق رابط المكان من خرائط Google (الرابط الطويل)، أو الإحداثيات مثل: ${example}`;
}

// ---- إضافة متجر (owner, 2026-12-12): a side panel over المتاجر ----
let addStorePanelOpener = null;

async function fillAddStoreSections() {
  const select = document.getElementById('addStoreSection');
  if (!select) return;
  const none = document.getElementById('addStoreNoSections');
  const failed = document.getElementById('addStoreSectionsFailed');
  try {
    const res = await adminFetch('/admin/stores/sections');
    if (!res.ok) throw new Error('sections');
    const sections = await res.json();
    const list = Array.isArray(sections) ? sections : [];
    const chosen = select.value;
    // No section yet: a store needs one, so the form says where to add it.
    select.innerHTML = list.length
      ? '<option value="">اختار نوع المتجر...</option>'
      : '<option value="">لسا ما في أنواع</option>';
    if (none) none.hidden = list.length > 0;
    if (failed) failed.hidden = true;
    for (const section of list) {
      const option = document.createElement('option');
      option.value = section.id;
      option.textContent = section.active === false ? `${section.name} (مخفي)` : section.name;
      select.appendChild(option);
    }
    select.value = chosen;
  } catch (_) {
    // The list stays as it was; the form says it did not load (and not
    // that there is no section: that is not known now).
    if (none) none.hidden = true;
    if (failed) failed.hidden = false;
  }
}

function openAddStorePanel() {
  const panel = document.getElementById('page-add-store');
  const backdrop = document.getElementById('addStoreBackdrop');
  if (!panel) return;
  if (panel.hidden) addStorePanelOpener = document.activeElement;
  reportAdminActivity('/admin/activity/page', { page: 'add-store' });
  document.getElementById('addStoreSuccess')?.classList.remove('show');
  document.getElementById('addStoreError')?.classList.remove('show');
  clearMissingFields(document.getElementById('addStoreForm'));
  fillAddStoreSections();
  panel.hidden = false;
  if (backdrop) backdrop.hidden = false;
  document.body.classList.add('side-panel-open');
  panel.focus();
}

function closeAddStorePanel({ restoreFocus = true } = {}) {
  const panel = document.getElementById('page-add-store');
  const backdrop = document.getElementById('addStoreBackdrop');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  if (backdrop) backdrop.hidden = true;
  document.body.classList.remove('side-panel-open');
  if (restoreFocus && addStorePanelOpener && document.contains(addStorePanelOpener)) addStorePanelOpener.focus();
  addStorePanelOpener = null;
}

document.getElementById('addStoreClose')?.addEventListener('click', () => closeAddStorePanel());
document.getElementById('addStoreGoSections')?.addEventListener('click', () => {
  closeAddStorePanel({ restoreFocus: false });
  navigateTo('store-sections');
});
document.getElementById('addStoreSectionsRetry')?.addEventListener('click', () => fillAddStoreSections());
document.getElementById('addStoreBackdrop')?.addEventListener('click', () => closeAddStorePanel());

// The store's place, checked on the map: the point the server will read
// from what was pasted opens in a new tab. What happened always shows
// under the field: what is wrong, or the point with a link to it (a new
// tab does not open by itself everywhere).
function showStoreLocationNote(text, { link = '', linkText = '', error = true } = {}) {
  const note = document.getElementById('addStoreLocationNote');
  if (!note) return;
  note.textContent = text;
  if (text && link) {
    const anchor = document.createElement('a');
    anchor.href = link;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.textContent = linkText;
    note.append(' ', anchor);
  }
  note.classList.toggle('field-note-error', error);
  note.hidden = !text;
}
document.getElementById('addStoreLocation')?.addEventListener('input', () => showStoreLocationNote(''));
document.getElementById('addStoreLocationCheck')?.addEventListener('click', () => {
  const field = document.getElementById('addStoreLocation');
  const value = field.value.trim();
  if (!value) {
    showStoreLocationNote('الصق رابط المكان أو الإحداثيات في الخانة أولاً، ثم اضغط «افتح الموقع على الخريطة».');
    markMissingFields([field], { focus: true });
    return;
  }
  const point = storeLocationPoint(value);
  const pasted = /^https:\/\/\S+$/i.test(value) ? value : '';
  if (!point && !pasted) {
    showStoreLocationNote(storeLocationProblem(value));
    markMissingFields([field], { focus: true });
    return;
  }
  if (!point) {
    // A link with no point in it: opened as it is, to copy the long one.
    showStoreLocationNote(storeLocationProblem(value), { link: pasted, linkText: 'افتح الرابط' });
    markMissingFields([field]);
    window.open(pasted, '_blank', 'noopener');
    return;
  }
  const url = `https://www.google.com/maps?q=${point.lat},${point.lng}`;
  showStoreLocationNote(
    `الموقع المقروء: \u2066${point.lat}, ${point.lng}\u2069. انفتح على الخريطة بصفحة جديدة لتتأكد. إذا ما انفتح:`,
    { link: url, linkText: 'افتحه من هنا', error: false },
  );
  window.open(url, '_blank', 'noopener');
});

document.getElementById('addStoreForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = document.getElementById('addStoreError');
  const success = document.getElementById('addStoreSuccess');
  const showError = (text) => {
    error.textContent = text;
    error.classList.add('show');
    success.classList.remove('show');
    error.scrollIntoView({ block: 'nearest' });
  };
  const payload = Object.fromEntries(new FormData(form).entries());
  for (const key of ['storeName', 'ownerName', 'phone', 'email', 'location', 'description']) {
    payload[key] = String(payload[key] || '').trim();
  }
  const missing = emptyFields([...form.querySelectorAll('[required]')]);
  if (missing.length) {
    const noSections = document.getElementById('addStoreNoSections')?.hidden === false
      && missing.some((field) => field.id === 'addStoreSection');
    showError(missingFieldsMessage(missing)
      + (noSections ? ' لسا ما في أنواع: ضيف نوع من صفحة «أنواع المتاجر» أول.' : ''));
    markMissingFields(missing);
    return;
  }
  if (!storeLocationPoint(payload.location)) {
    showError(`«موقع المتجر»: ${storeLocationProblem(payload.location)}`);
    markMissingFields([form.querySelector('#addStoreLocation')]);
    return;
  }
  if (payload.password.length < 12 || payload.password.length > 128) {
    showError('أول كلمة سر لازم تكون من 12 لـ 128 حرف.');
    return;
  }
  if (payload.password !== payload.passwordConfirm) {
    showError('كلمتين السر مش زي بعض.');
    return;
  }
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const res = await adminFetch('/admin/stores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      showError(data.message || 'ما قدرنا نضيف المتجر.');
      return;
    }
    success.textContent = data.message;
    success.classList.add('show');
    error.classList.remove('show');
    form.reset();
    showStoreLocationNote('');
    clearMissingFields(form);
    const areaSelect = document.getElementById('storeAreaSelect');
    if (areaSelect) {
      areaSelect.innerHTML = '<option value="">اختر القرية أو المدينة...</option>';
      areaSelect.disabled = true;
      resetAreaSearch(areaSelect);
    }
    loadStoresList();
    loadDashboardStats();
  } catch (_) {
    showError('انقطع الاتصال. المتجر ما انضاف.');
  } finally {
    submit.disabled = false;
  }
});

// حسابي: the account's own settings (password, two-step sign-in, time
// format) and sign-out, in a panel from the app bar.
(function setUpAccountPanel() {
  const toggle = document.getElementById('accountToggle');
  const panel = document.getElementById('accountPanel');
  if (!toggle || !panel) return;
  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      renderTimeFormatSettings();
      document.getElementById('timeFormatMessage').textContent = '';
      panel.focus();
    }
  }
  toggle.addEventListener('click', () => setOpen(panel.hidden));
  document.addEventListener('click', (event) => {
    if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) setOpen(false);
  });
  // A button that opens a window (password, two-step sign-in) closes it.
  panel.querySelectorAll('[data-admin-action]').forEach((button) => {
    button.addEventListener('click', () => setOpen(false));
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      setOpen(false);
      toggle.focus();
    }
  });
})();

function loadPageData(page) {
    if (adminAccountRestricted()) return;
    // Pages that live in other scripts (staff.js) load on this event.
    document.dispatchEvent(new CustomEvent('admin:page-open', { detail: { page } }));
    // الرئيسية's circle comes from the same figures as أرقام.
    if (page === 'dashboard' || page === 'home') loadDashboardStats({ live: true });
    if (page === 'home') loadFollowUp();
    if (page === 'orders') loadOrders();
    if (page === 'drivers') loadDriversList();
    if (page === 'users') loadUsersList();
    if (page === 'commissions') loadCommissions();
    if (page === 'staff-requests') loadStaffRequests();
    if (page === 'commission-report') loadCommissionReportPage();
    if (page === 'payment-confirmation') {
      const current = document.getElementById('paymentDriverResult').dataset.driverId;
      if (current) searchPaymentDriver(document.getElementById('paymentDriverSearchInput').value);
      else document.getElementById('paymentDriverSearchInput').focus();
    }
    if (page === 'commission-amount') loadCommissionSettings();
    if (page === 'subscription') loadCommissionPlanSettings();
    if (page === 'company-details') loadCompanyDetails();
    if (page === 'legal') loadLegalDocuments();
    if (page === 'driver-reports') loadDriverReports();
      if (page === 'user-reports') loadUserReports();
      if (page === 'store-reports') loadStoreReports();
      if (page === 'deletion-requests') loadDeletionRequests();
      if (page === 'deleted-accounts') loadDeletedAccounts();
      if (page === 'feedback') loadFeedback();
      if (page === 'support-chat') initSupportChat();
      if (page === 'areas') loadAreas();
      if (page === 'ads') loadAds();
      if (page === 'stores') loadStoresList();
      if (page === 'store-requests') loadStoreRequests();
      if (page === 'store-changes') loadStoreChanges();
      if (page === 'store-images') { storeImagesStoreId = null; loadStoreImages(); }
      if (page === 'store-deals') loadStoreDeals();
      if (page === 'store-sections') loadStoreSections();
      if (page === 'store-orders') loadStoreOrders();
      if (page === 'store-billing') loadStoreBilling();
      if (page === 'money-due') loadMoneyDue();
      if (page === 'insurance-cases') loadInsuranceCasesPage();
      if (page === 'insurance-wallets') loadInsuranceWallets();
      if (page === 'pending-providers') loadPendingProviders();
    const broadcastTarget = BROADCAST_PAGES[page];
    if (broadcastTarget) {
      const el = document.getElementById(BROADCAST_TARGETS[broadcastTarget].result);
      el.className = 'broadcast-result';
      el.textContent = '';
      renderBroadcastAudience(broadcastTarget);
      if (adminCan('broadcast.view')) {
        loadBroadcastArchive(broadcastTarget);
        loadBroadcastCounts(broadcastTarget);
      }
    }
    if (page === 'app-update') {
      const el = document.getElementById('appUpdateResult');
      el.className = 'broadcast-result';
      el.textContent = '';
      if (adminCan('appUpdate.view')) loadAppUpdates();
    }
}

// Open the page named in the address on first load (e.g. /admin#ads), once
// the whole script has run (the loaders use state declared further down).
document.addEventListener('DOMContentLoaded', function openInitialPage() {
  if (adminAccount.mustChangePassword) {
    requirePasswordChange();
    return;
  }
  if (adminAccount.mustSetupTwoFactor) {
    openTwoFactorSetup({ forced: true });
    return;
  }
  const initial = (location.hash || '').slice(1);
  if (initial === 'add-driver' || initial === 'add-store' || initial === 'add-customer' || MOVED_PAGES[initial]) {
    navigateTo(initial, { push: false });
  } else if (initial && pages[initial] && adminCanOpenPage(initial)) {
    history.replaceState({ page: initial }, '', `#${initial}`);
    navigateTo(initial, { push: false });
  } else {
    // الرئيسية: the accounts, and what waits (the owner, 2026-12-23).
    navigateTo('home', { push: false });
  }
});

// Clickable cards (stat cards, report links) work from the keyboard too.
const ACTION_WITHOUT_NATIVE_KEYS = '[data-admin-action]:not(button):not(a):not(input):not(select):not(textarea)';
document.querySelectorAll(ACTION_WITHOUT_NATIVE_KEYS).forEach((element) => {
  if (!element.hasAttribute('tabindex')) element.setAttribute('tabindex', '0');
  if (!element.hasAttribute('role')) element.setAttribute('role', 'button');
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const target = event.target instanceof Element ? event.target : null;
  if (!target || !target.matches(ACTION_WITHOUT_NATIVE_KEYS)) return;
  event.preventDefault();
  target.click();
});

/** The number a section's badge shows, or 0 while it is hidden. */
function visibleBadgeCount(badge) {
  if (!badge || badge.classList.contains('csp-hidden')) return 0;
  const count = Number(badge.textContent || 0);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

// Home page links and the "needs attention" cards open their page.
document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest('[data-goto-page]') : null;
  if (!target) return;
  if (target.dataset.orderStatus) showOrdersWithStatus(target.dataset.orderStatus);
  // «مفتوحة الآن» and «مغلقة»: those stores only.
  if (target.dataset.gotoPage === 'stores') showStoresWithState(target.dataset.storeState || '');
  navigateTo(target.dataset.gotoPage);
});

// Each door of the menu and each tile shows what waits in its pages (the
// counts on their tabs), so nothing waiting is out of sight.
(function setUpSubjectCounts() {
  const counted = [...document.querySelectorAll('.subject-item[data-pages], .option-tile[data-pages]')];
  const badges = [...document.querySelectorAll('.subject-tab .badge-counter')]
    .map((badge) => ({ badge, page: badge.closest('.subject-tab').dataset.page }));
  function sync() {
    counted.forEach((element) => {
      const itsPages = element.dataset.pages.split(/\s+/);
      const total = badges.filter((item) => itsPages.includes(item.page)).reduce((sum, item) => sum + visibleBadgeCount(item.badge), 0);
      const counter = element.querySelector('.subject-count');
      counter.textContent = total > 99 ? '99+' : String(total);
      counter.hidden = total === 0;
      counter.setAttribute('aria-label', `${total} بانتظارك`);
    });
  }
  const observer = new MutationObserver(sync);
  badges.forEach(({ badge }) => {
    observer.observe(badge, { attributes: true, childList: true, characterData: true, subtree: true });
  });
  sync();
})();

// ================================================
// 4. دوال مساعدة
// ================================================
function getStatusBadge(status) {
  const map = { active: '<span class="status-badge-user active">نشط</span>', inactive: '<span class="status-badge-user inactive">مجمّد</span>', blocked: '<span class="status-badge-user inactive">مجمّد</span>', pending: '<span class="status-badge-user pending">بيستنى موافقتكم</span>' };
  return map[status] || escapeHtml(status);
}

// One button that matches the account status: "تجميد" for an active
// account, "تفعيل" for a frozen one.
function accountStatusButton(kind, account) {
  const active = account.status === 'active';
  const Kind = kind === 'driver' ? 'Driver' : 'User';
  const action = active ? `freeze${Kind}` : `activate${Kind}`;
  const publicId = account.publicId || account.driverId || account.userId || '';
  const who = `${account.name || ''}${publicId ? ` · ID ${publicId}` : ''}`;
  // Freezing names him; activating a customer says his counted refusals.
  const second = active ? who : String(Number(account.refusalCount) || '');
  return `<button type="button" class="action-btn ${active ? 'freeze' : 'activate'}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${action}" data-admin-arg-count="${second ? 2 : 1}" data-admin-arg-1="${escapeHtml(String(account._id))}"${second ? ` data-admin-arg-2="${escapeHtml(second)}"` : ''}><i class="fas fa-${active ? 'snowflake' : 'unlock'}" aria-hidden="true"></i> ${active ? 'جمّد الحساب' : 'شغّل الحساب'}</button>`;
}

/** The "سبب التجميد" row of a frozen account's card (none without one). */
function freezeReasonField(account) {
  if (account.status === 'active' || !account.freezeReason) return null;
  return ['ليش تجمّد', escapeHtml(account.freezeReason)];
}

function getReportStatusBadge(status) {
  const map = { 'resolved': '<span class="report-status-badge resolved">انحلّت</span>', 'rejected': '<span class="report-status-badge rejected">رفضناها</span>', 'in-review': '<span class="report-status-badge in-review">لسا ما انحلّت</span>', 'in-progress': '<span class="report-status-badge in-progress">عم نشتغل عليها</span>' };
  return map[status] || escapeHtml(status);
}

// ================================================
// STARS-010B1 CSP compatibility
// ================================================
function setInlineDisplay(element, visible) {
  if (!element) return;

  element.classList.toggle(
    'csp-hidden',
    !visible,
  );

  element.classList.toggle(
    'csp-inline-block',
    visible,
  );
}

const adminActionHandlers = Object.freeze({
  assignOrderDriver,
  removeOrderDriver,
  editOrderDetails,
  widenOrder,
  acceptOrderForStore,
  refuseOrderForStore,
  readyOrderForStore,
  messageOrderPerson,
  activateDriver,
  activateUser,
  approveProvider,
  changeDriverPassword,
  changeUserPassword,
  closeChat,
  closeDocuments,
  closeDriverReport,
  closeListModal,
  closeOrderDetails,
  closeReport,
  closeReportDetail,
  closeResetPassword,
  closeUserOrders,
  deleteDriver,
  deleteReport,
  editFreeMonth,
  editAllFreeMonths,
  toggleFreeMonthFilter,
  deleteUser,
  deleteAd,
  editAd,
  approveStoreRequest,
  approveStoreChange,
  rejectStoreChange,
  approveDriverName,
  rejectDriverName,
  editDriverLicence,
  changeFreezeEnd,
  stopAccountThing,
  giveBackAccountThing,
  signOutAccount,
  openStoreChangeStore,
  openStoreImages,
  closeStoreImages,
  approveAllStoreImages,
  approveStoreImage,
  rejectStoreImage,
  removeStoreDeal,
  selectStoreFromList,
  viewStoreOrders,
  showAllStoreOrders,
  viewStoreOrderChat,
  openStoreBilling,
  openStoreItems,
  hideStoreItem,
  showStoreItem,
  saveStoreBillingPlan,
  recordStoreBillingPayment,
  addStoreBillingAdjustment,
  makeStoreBillingCode,
  undoStoreBillingPayment,
  unlockPaymentCode,
  editOwnCommission,
  exemptOrderCommission,
  undoOrderExemption,
  setInsuranceExemption,
  recordCustomerRefund,
  cancelCustomerRefund,
  viewStoreInvoice,
  openEditStore,
  closeStoreEdit,
  freezeStore,
  activateStore,
  closeStoreNow,
  pinStore,
  unpinStore,
  blockStoreDirectOrders,
  allowStoreDirectOrders,
  hideRating,
  restoreRating,
  clearStoreOldPhones,
  cancelStoreOrderByAdmin,
  changeStorePassword,
  deleteStore,
  rejectStoreRequest,
  editStoreSection,
  deleteStoreSection,
  moveStoreSection,
  showAdTab,
  toggleAdCountdown,
  loadAdStats,
  showAdDaily,
  freezeDriver,
  freezeUser,
  goToListPage,
  handleResetPassword,
  manageTwoFactor,
  markPaid,
  approveStaffRequest,
  rejectStaffRequest,
  openPaymentCodeWindow,
  resetAllCommissions,
  resetDriverCommission,
  openChat,
  openAccountStatement,
  openAccountActivity,
  sendEmailConfirmation,
  sendMessageConfirmation,
  openDriverInvoices,
  openDriverReports,
  openInlineDriverEdit,
  changeGovernorate,
  giveAccountRep,
  clearProfileReports,
  undoCommissionAction,
  undoResetAll,
  startPaidCounter,
  undoPaidCounter,
  openEditUser,
  closeUserEdit,
  openFollowUpChat,
  openFollowUpList,
  openListModal,
  openOrderDetails,
  readOrderChat,
  selectDriverFromList,
  selectUserFromList,
  openReplyModal,
  openResetPassword,
  rejectProvider,
  resolveReport,
  rejectReport,
  reopenReport,
  openNewReport,
  takeReport,
  handBackMyReport,
  freeReport,
  chooseReportHolder,
  approveDeletionRequest,
  declineDeletionRequest,
  openDeletedAccount,
  closeDeletedAccount,
  showDeletedAccountsTab,
  loadMoreDeletedAccounts,
  loadMoreDeletedAccountOrders,
  restoreDeletedAccount,
  purgeDeletedAccount,
  openFeedbackDetail,
  closeFeedbackDetail,
  toggleFeedbackImplemented,
  markAllFeedbackRead,
  sendFeedbackReply,
  selectGovernorate,
  sendBroadcast,
  editBroadcast,
  withdrawBroadcast,
  editScheduledBroadcast,
  cancelScheduledBroadcast,
  seenScheduledBroadcast,
  showBroadcastUnread,
  openMissedBroadcast,
  sendAppUpdate,
  withdrawAppUpdate,
  downloadCommissionCsv,
  sendChatMessage,
  sendReply,
  printIncident,
  adminCancelOrder,
  adminCompleteOrder,
  adminEndSuspension,
  adminRejectOffer,
  adminResendOrder,
  toggleAd,
  toggleDriverAvailability,
  toggleAccountVerified,
  viewDocuments,
  viewPendingProviderDocuments,
  uploadDriverDocument,
  deleteDriverDocument,
  showDriverPhoto,
  reviewDriverPapers,
  viewDriverOrdersViaDB,
  viewReportDetail,
  viewUserOrdersViaDB,
});

function stampStaticAdminActionCapabilities() {
  if (!adminActionCapability) {
    return;
  }

  document
    .querySelectorAll(
      '[data-admin-action]',
    )
    .forEach(
      (element) => {
        element.setAttribute(
          'data-admin-capability',
          adminActionCapability,
        );
      },
    );
}

stampStaticAdminActionCapabilities();

// Cards that act as buttons (role="button") open with Enter or Space too.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const target = event.target;
  if (
    target instanceof Element
    && target.getAttribute('role') === 'button'
    && target.hasAttribute('data-admin-action')
  ) {
    event.preventDefault();
    target.click();
  }
});


document.addEventListener(
  'click',
  (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const trigger = event.target.closest(
      '[data-admin-action]',
    );

    if (!trigger) {
      return;
    }

    if (
      !adminActionCapability
      || trigger.getAttribute(
        'data-admin-capability',
      ) !== adminActionCapability
    ) {
      return;
    }

    const action = trigger.getAttribute(
      'data-admin-action',
    );

    const handler =
      adminActionHandlers[action];

    if (typeof handler !== 'function') {
      return;
    }

    const argCount = Number(
      trigger.getAttribute(
        'data-admin-arg-count',
      )
      || '0',
    );

    const args = [];

    for (
      let index = 1;
      index <= argCount;
      index += 1
    ) {
      args.push(
        trigger.getAttribute(
          `data-admin-arg-${index}`,
        )
        ?? '',
      );
    }

    if (!adminActionAllowed(action, args)) {
      const permission = adminActionPermission(action, args);
      // Opening something: ask the owner to see it. A change: the screen
      // goes on, and the server's refusal offers to send it to the owner.
      if (!CHANGE_ACTIONS.has(action) && adminCanAskToView(permission)) {
        askOwnerToView(permission, '', { kind: 'action', name: action, arg: args[0] });
        return;
      }
      if (!adminCanAskOwner(permission)) {
        refuseAdminAttempt('action', action, args[0]);
        return;
      }
    }

    handler(...args);
  },
);

// ================================================
// 5. إضافة سائق جديد
// ================================================
document.getElementById('addDriverForm').addEventListener('submit', function (e) {
  e.preventDefault();
  addNewDriver();
});

async function addNewDriver() {
  const form = document.getElementById('addDriverForm');
  const formData = new FormData(form);
  const name =
    String(
      formData.get('driverName')
      || '',
    ).trim();

  const email =
    String(
      formData.get('driverEmail')
      || '',
    ).trim();

  const phone =
    String(
      formData.get('driverPhone')
      || '',
    ).trim();

  const password =
    String(
      formData.get('driverPassword')
      || '',
    );

  const passwordConfirm =
    String(
      formData.get('driverPasswordConfirm')
      || '',
    );

  const governorate =
    String(
      formData.get('driverGovernorate')
      || '',
    ).trim();

  const area =
    String(
      formData.get('driverArea')
      || '',
    ).trim();

  const errorElement =
    document.getElementById('formErrorMsg');

  const successElement =
    document.getElementById('formSuccessMsg');

  const missing = emptyFields(
    ['driverName', 'driverEmail', 'driverPhone', 'driverPassword', 'driverPasswordConfirm',
      'driverGovernorate', 'driverArea'].map((name) => form.elements[name]),
  );
  if (missing.length) {
    errorElement.textContent = missingFieldsMessage(missing);
    errorElement.classList.add('show');
    successElement.classList.remove('show');
    errorElement.scrollIntoView({ block: 'nearest' });
    markMissingFields(missing);
    return;
  }

  if (
    password.length < 12
    || password.length > 128
  ) {
    errorElement.textContent =
      'أول كلمة سر لازم تكون من 12 لـ 128 حرف';

    errorElement.classList.add('show');
    successElement.classList.remove('show');
    return;
  }

  if (
    password !== passwordConfirm
  ) {
    errorElement.textContent =
      'كلمتين السر مش زي بعض';

    errorElement.classList.add('show');
    successElement.classList.remove('show');
    return;
  }

  if (!governorate || !area) {
    errorElement.textContent =
      'اختر المحافظة والقرية أو المدينة.';
    errorElement.classList.add('show');
    successElement.classList.remove('show');
    return;
  }

  try {
    const payload = {
      driverName: name,
      driverEmail: email,
      driverPhone: phone,
      driverCustomId: String(
        formData.get('driverCustomId') || '',
      ).trim(),
      driverNoLicense: formData.get('driverNoLicense') === 'on',
      driverGovernorate: governorate,
      driverArea: area,
      driverPassword: password,
      driverPasswordConfirm: passwordConfirm,
    };

    const res =
      await adminFetch(
        '/admin/drivers',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
      );

    const data =
      await res.json();

    if (data.success) {
      successElement.textContent =
        data.message;

      successElement.classList.add('show');
      errorElement.classList.remove('show');

      form.reset();
      const governorateSelect = document.getElementById('driverGovernorateSelect');
      const areaSelect = document.getElementById('driverAreaSelect');
      if (governorateSelect) governorateSelect.value = '';
      if (areaSelect) {
        areaSelect.innerHTML = '<option value="">اختر القرية أو المدينة...</option>';
        areaSelect.disabled = true;
        resetAreaSearch(areaSelect);
      }
      loadDashboardStats();

      setTimeout(
        () => {
          successElement.classList.remove('show');
        },
        5000,
      );
    } else {
      errorElement.textContent =
        data.message;

      errorElement.classList.add('show');
      successElement.classList.remove('show');
    }
  } catch (err) {
    errorElement.textContent =
      'انقطع الاتصال';

    errorElement.classList.add('show');
  }
}

// ================================================
// البحث عن الحسابات: نفس قواعد السيرفر (services/accountSearch.js)
// ID أو البريد أو أي رقم هاتف (بأي كتابة) أو جزء من الاسم.
// ================================================
function toLatinDigits(value) {
  return String(value ?? '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

// 0599123456 و +970599123456 و +972599123456 كلها تعطي 599123456.
function searchPhoneCore(value) {
  let digits = toLatinDigits(value).replace(/[\s\-().\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  digits = digits.replace(/^\+/, '');
  if (/^97[02]\d{6,}$/.test(digits)) digits = digits.slice(3);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

// أ/إ/آ/ا و ة/ه و ى/ي: نفس الحرف بالبحث عن اسم (مثل services/accountSearch.js).
function looseArabic(text) {
  return String(text || '').toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function cleanAccountQuery(raw) {
  const text = String(raw ?? '').trim();
  return text.replace(/^(?:id\b[\s:#-]*|#)/i, '').trim() || text;
}

// account: { name, publicId, email, phones: [] }
function accountMatches(account, raw) {
  const query = cleanAccountQuery(raw);
  if (!query) return true;
  const lower = toLatinDigits(query).toLowerCase();
  const publicId = String(account.publicId || '').toLowerCase();
  if (publicId && publicId.includes(lower)) return true;
  if (looseArabic(account.name).includes(looseArabic(query))) return true;
  if (String(account.email || '').toLowerCase().includes(lower)) return true;
  const core = searchPhoneCore(query);
  if (/^\d{4,}$/.test(core)) {
    return (account.phones || []).some((phone) => searchPhoneCore(phone).includes(core));
  }
  return false;
}

// عدة حسابات تطابق البحث: قائمة يختار منها المشرف.
function renderAccountMatches(container, matches, more, role) {
  const rows = matches.map((account) => {
    const id = escapeHtml(String(account._id));
    const place = [account.governorate, account.area].filter(Boolean).join(' / ');
    const button = role === 'provider'
      ? `<button class="order-action-btn details" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="selectDriverFromList" data-admin-arg-count="1" data-admin-arg-1="${id}"><i class="fas fa-eye"></i> عرض</button>`
      : `<button class="order-action-btn details" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="selectUserFromList" data-admin-arg-count="1" data-admin-arg-1="${id}"><i class="fas fa-eye"></i> عرض</button>`;
    return `<tr>
      <td><strong>${escapeHtml(account.fullName || 'مش محدد')}</strong>${verifiedBadge(account)}${account.publicId ? `<br><small>ID ${escapeHtml(account.publicId)}</small>` : ''}</td>
      <td dir="ltr">${escapeHtml(account.phone || '')}</td>
      <td dir="ltr">${escapeHtml(account.email || '')}</td>
      <td>${escapeHtml(place || 'مش محدد')}</td>
      <td>${adminAccountStatusBadge(account.status)}</td>
      <td>${button}</td>
    </tr>`;
  }).join('');
  container.innerHTML = `<div class="search-matches">
    <h4>${escapeHtml(matches.length)} ${role === 'provider' ? 'سائقين' : 'مستخدمين'} بهالبحث — اختار الحساب</h4>
    <table class="orders-table"><thead><tr><th>الاسم</th><th>الجوال</th><th>الإيميل</th><th>المحافظة / المدينة</th><th>الحالة</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table>
    ${more ? '<p class="more-matches">توجد نتائج أخرى. اكتب الرقم أو الإيميل كاملاً عشان تلاقيه أسرع.</p>' : ''}
  </div>`;
  container.classList.add('show');
}

// ================================================
// 6. البحث عن سائق
// ================================================
document.getElementById('driverSearchBtn').addEventListener('click', searchDriver);
document.getElementById('driverSearchInput').addEventListener('keypress', e => { if (e.key === 'Enter') searchDriver(); });

async function searchDriver() {
  const input = document.getElementById('driverSearchInput');
  const raw = input.value.trim();
  if (!raw) return adminAlert('اكتب ID السائق أو رقم الجوال أو الإيميل أو الاسم');

  const resultElement = document.getElementById('driverResult');
  resultElement.removeAttribute('data-driver-id');

  try {
    const res = await adminFetch(`/admin/drivers/search?id=${encodeURIComponent(raw)}`);
    const data = await res.json();
    if (data.error) {
      document.getElementById('driverResult').innerHTML = `<div class="not-found">${escapeHtml(data.error)}</div>`;
      document.getElementById('driverResult').classList.add('show');
      return;
    }
    if (Array.isArray(data.matches)) {
      renderAccountMatches(resultElement, data.matches, data.more, 'provider');
      return;
    }
    renderDriverResultFromDB(data);
  } catch (err) {
    document.getElementById('driverResult').innerHTML = '<div class="not-found">ما زبط البحث، جرّب كمان مرة</div>';
    document.getElementById('driverResult').classList.add('show');
  }
}

async function ensureAdminAreasLoaded() {
  if (Object.keys(adminAreasByGovernorate).length > 0) return;
  await loadAreasForDropdown();
}

/** The governorates to choose from: the server refuses staff of some only any other; [kept] is the account's own. */
function governoratesToPick(kept = '') {
  const his = adminAccount.governorates;
  return Object.keys(adminAreasByGovernorate).filter((name) => his.length === 0 || his.includes(name) || name === kept).sort();
}

/** The villages of [governorate] as { value, label }, by their Arabic names (the stored values are English). */
function villagesToPick(governorate) {
  return (adminAreasByGovernorate[governorate] || [])
    .map((city) => ({ value: city, label: adminAreaNatives[`${governorate}|${city}`] || city }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
}

function fillEditGovernorateSelect(selected, selectId) {
  const select = document.getElementById(selectId);
  if (!select) return;
  select.innerHTML = '<option value="">اختر المحافظة...</option>';
  governoratesToPick(selected).forEach((governorate) => {
    const option = document.createElement('option');
    option.value = governorate;
    option.textContent = governorate;
    select.appendChild(option);
  });
  select.value = selected || '';
}

function fillEditAreaSelect(governorate, selected, selectId) {
  const select = document.getElementById(selectId);
  if (!select) return;
  select.innerHTML = '<option value="">اختر القرية أو المدينة...</option>';

  if (!governorate) {
    select.disabled = true;
    return;
  }

  select.disabled = false;
  const itself = document.createElement('option');
  itself.value = governorate;
  itself.textContent = `من ${governorate} نفسها`;
  select.appendChild(itself);

  for (const { value, label } of villagesToPick(governorate)) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  }

  if (
    selected
    && ![...select.options].some((option) => option.value === selected)
  ) {
    const current = document.createElement('option');
    current.value = selected;
    current.textContent = selected;
    select.appendChild(current);
  }

  select.value = selected || '';
}

// نوع مركبة السائق (services/vehicleMatch.js, the owner 2026-12-21).
const VEHICLE_TYPES = ['ebike', 'motorcycle', 'private_car', 'public_car', 'delivery'];

function vehicleTypeLabel(type) {
  return {
    ebike: 'دراجة كهربائية',
    motorcycle: 'دراجة نارية مرخّصة',
    private_car: 'مركبة خصوصي مرخّصة',
    public_car: 'مركبة عمومي مرخّصة',
    delivery: 'ديلفري',
  }[type] || '';
}
const VEHICLE_KIND_LABELS = {
  public: 'مركبة عمومية',
  private: 'مركبة خاصة',
  any: 'عمومية أو خاصة',
};

function vehicleTypeOptions(selected) {
  return inlineOption('', 'مش محدد', selected || '')
    + VEHICLE_TYPES.map((value) => inlineOption(value, vehicleTypeLabel(value), selected || '')).join('');
}

function inlineOption(value, label, selected) {
  return `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
}

/** [but] is left out: where the account is now. */
function inlineGovernorateOptions(selected, but = '') {
  return '<option value="">اختر المحافظة...</option>'
    + governoratesToPick(selected)
      .filter((governorate) => governorate !== but)
      .map((governorate) => inlineOption(governorate, governorate, selected))
      .join('');
}

function inlineAreaOptions(governorate, selected) {
  let html = '<option value="">اختر القرية أو المدينة...</option>';
  if (!governorate) return html;

  html += inlineOption(
    governorate,
    `من ${governorate} نفسها`,
    selected,
  );

  for (const { value, label } of villagesToPick(governorate)) {
    html += inlineOption(value, label, selected);
  }

  if (
    selected
    && selected !== governorate
    && !(adminAreasByGovernorate[governorate] || []).includes(selected)
  ) {
    html += inlineOption(selected, selected, selected);
  }

  return html;
}

async function openInlineDriverEdit(driverId) {
  try {
    const res = await adminFetch(
      `/admin/drivers/search?id=${encodeURIComponent(driverId)}`,
    );
    const data = await res.json();
    if (data.error || !data.driver) {
      adminAlert(data.error || 'ما قدرنا نحمّل بيانات السائق.');
      return;
    }

    await ensureAdminAreasLoaded();
    renderInlineDriverEditor(data.driver, data.commission, data.moneyHidden === true);
  } catch (err) {
    adminAlert('ما قدرنا نحمّل بيانات السائق.');
  }
}

// [moneyHidden]: the account may not see money ("رؤية أرباح المنصة"), so
// the commission and collection fields are left out (the server sent none).
function renderInlineDriverEditor(driver, commission, moneyHidden = false) {
  const container = document.getElementById('driverResult');
  const due = Number(driver.commissionDue ?? commission ?? 0);
  // "inactive" (old) and "blocked" both lock the account: shown as one.
  const status = ['inactive', 'blocked'].includes(driver.status)
    ? 'blocked'
    : 'active';
  // «غير محدد» is how the server says none: the first one is no change to give a reason for.
  const governorateNow = driver.governorate === 'مش محدد' ? '' : (driver.governorate || '');

  container.innerHTML = `
    <div class="driver-inline-editor">
      <h4 data-help-part="driver-edit"><i class="fas fa-user-edit"></i> عدّل بيانات السائق</h4>
      <div class="sub">${escapeHtml(driver.name)} — ${escapeHtml(driver.driverId)}</div>
      <form id="inlineDriverForm">
        <input type="hidden" id="inlineDriverId" value="${escapeHtml(driver._id)}">
        <input type="hidden" id="inlineDriverSeenStatus" value="${status}">
        <input type="hidden" id="inlineDriverSeenVehicleType" value="${escapeHtml(driver.vehicleType || '')}">
        ${moneyHidden ? '' : `<input type="hidden" id="inlineDriverOriginalCommission" value="${escapeHtml(String(due))}">`}
        <div class="form-grid">
          <div class="form-group"><label>ID السائق</label><input id="inlineDriverPublicId" type="text" maxlength="50" value="${escapeHtml(driver.publicId || '')}" required></div>
          <div class="form-group"><label>الاسم الكامل</label><input id="inlineDriverName" type="text" maxlength="120" value="${escapeHtml(driver.name || '')}" required></div>
          <div class="form-group"><label>الإيميل</label><input id="inlineDriverEmail" type="email" maxlength="160" value="${escapeHtml(driver.email || '')}" required></div>
          <div class="form-group"><label>رقم الجوال</label><input id="inlineDriverPhone" type="text" maxlength="30" value="${escapeHtml(driver.phone || '')}" required></div>
          <div class="form-group full-width"><label>أرقام إضافية <small>حتى 3 أرقام، اترك الخانة فاضية لحذف الرقم</small></label><div class="other-phones">${[0, 1, 2].map((index) => `<input id="inlineDriverPhone${index + 2}" type="tel" maxlength="30" dir="ltr" aria-label="رقم إضافي ${index + 1}" value="${escapeHtml((driver.otherPhones || [])[index] || '')}">`).join('')}</div></div>
          <div class="form-group"><label>رقم المركبة</label><input id="inlineDriverVehiclePlate" type="text" maxlength="20" dir="auto" value="${escapeHtml(driver.vehiclePlate || '')}"><small>يظهر للزبون مع صورة السائق بعد قبول عرضه.</small></div>
          <div class="form-group"><label>نوع المركبة</label><select id="inlineDriverVehicleType">${vehicleTypeOptions(driver.vehicleType)}</select><small>عمومي: كل أنواع الطلبات. خصوصي: كل الطلبات بدون توصيل أشخاص، إلا إذا الزبون اختار سيارة خاصة أو الاثنين معاً. ديلفري: منتجات وبضائع. الدراجة النارية أو الكهربائية: طلبات المنتجات بس.</small></div>
          <div class="form-group"><label>المحافظة</label><select id="inlineDriverGovernorate" required>${inlineGovernorateOptions(governorateNow)}</select></div>
          <div class="form-group"><label>القرية / المدينة</label><select id="inlineDriverArea" required>${inlineAreaOptions(governorateNow, driver.area === 'مش محدد' ? '' : (driver.area || ''))}</select></div>
          ${governorateChangeBox('inlineDriver')}
          <div class="form-group"><label>حالة الحساب</label><select id="inlineDriverStatus">${inlineOption('active', 'نشط', status)}${inlineOption('blocked', 'مجمّد', status)}</select></div>
          ${moneyHidden ? '' : `<div class="form-group"><label>العمولة اللي عليه لسويفورا (₪)</label><input id="inlineDriverCommissionDue" type="text" data-number inputmode="decimal" dir="ltr" autocomplete="off" min="0" step="0.01" value="${escapeHtml(due.toFixed(2))}" required><small>إذا غيّرت الرقم هون، بينكتب بكشف حسابه إنه الفريق عدّله.</small></div>`}
          <div class="form-group full-width">
            <label class="checkbox-line"><input id="inlineDriverLicenseNotAvailable" type="checkbox"${driver.licenseNotAvailable === true ? ' checked' : ''}> ما معه رخصة سواقة</label>
            <label class="checkbox-line"><input id="inlineDriverAvailable" type="checkbox"${driver.isAvailable !== false ? ' checked' : ''}> بيستقبل طلبات هلأ</label>
            <label class="checkbox-line"><input id="inlineDriverGovernorateLevel" type="checkbox"${driver.governorateLevel === true ? ' checked' : ''}> توصله طلبات من كل محافظته (مش من منطقته بس)</label>
          </div>
          ${moneyHidden ? '' : billingFormFields(driver.commissionBilling)}
          <div class="form-group full-width"><label>مواعيد الدوام</label><div id="inlineDriverHours"></div></div>
        </div>
        <div id="inlineDriverMsg" class="msg"></div>
        <button type="submit" class="btn-submit-driver"><i class="fas fa-save"></i> حفظ التغييرات</button>
        <button type="button" id="inlineDriverCancel" class="modal-close-btn"><i class="fas fa-times"></i> إلغاء</button>
      </form>
    </div>
  `;

  const form = document.getElementById('inlineDriverForm');
  if (form) form.addEventListener('submit', saveInlineDriverEdits);
  bindBillingFormFields();
  renderHoursEditor(document.getElementById('inlineDriverHours'), driver.workHours?.hours, {
    auto: driver.workHours?.auto === true,
    note: 'إذا علّمت «لحاله»: بيبلّش يستقبل طلبات أول الدوام وبيوقف آخره، بدون ما يكبس إشي.',
  });

  const governorate = document.getElementById('inlineDriverGovernorate');
  if (governorate) {
    governorate.addEventListener('change', () => {
      const area = document.getElementById('inlineDriverArea');
      if (area) area.innerHTML = inlineAreaOptions(governorate.value, '');
    });
    watchGovernorateChange('inlineDriver', { side: 'driver', id: driver._id, from: governorateNow });
  }

  const cancel = document.getElementById('inlineDriverCancel');
  if (cancel) {
    cancel.addEventListener('click', () => {
      document.getElementById('driverSearchInput').value =
        driver.publicId || driver._id;
      searchDriver();
    });
  }
}

async function saveInlineDriverEdits(event) {
  event.preventDefault();
  const msg = document.getElementById('inlineDriverMsg');
  const id = document.getElementById('inlineDriverId').value;
  const hoursBox = document.getElementById('inlineDriverHours');
  const hours = readHoursEditor(hoursBox);
  if (hours.error) {
    msg.textContent = hours.error;
    msg.className = 'msg error';
    return;
  }
  const moved = governorateChangeSent('inlineDriver');
  if (moved.error) {
    msg.textContent = moved.error;
    msg.className = 'msg error';
    return;
  }
  const payload = {
    otherPhones: otherPhonesFromInputs(['inlineDriverPhone2', 'inlineDriverPhone3', 'inlineDriverPhone4']),
    workHours: { hours: hours.hours, auto: hours.hours !== null && hoursEditorAuto(hoursBox) },
    publicId: document.getElementById('inlineDriverPublicId').value.trim(),
    fullName: document.getElementById('inlineDriverName').value.trim(),
    email: document.getElementById('inlineDriverEmail').value.trim(),
    phone: document.getElementById('inlineDriverPhone').value.trim(),
    vehiclePlate: document.getElementById('inlineDriverVehiclePlate').value.trim(),
    vehicleType: document.getElementById('inlineDriverVehicleType').value,
    // The type too: his papers may have been accepted while the form was open.
    seenVehicleType: document.getElementById('inlineDriverSeenVehicleType').value,
    governorate: document.getElementById('inlineDriverGovernorate').value,
    area: document.getElementById('inlineDriverArea').value,
    ...moved,
    status: document.getElementById('inlineDriverStatus').value,
    // The status the form was opened with: the server refuses a save after it changed.
    seenStatus: document.getElementById('inlineDriverSeenStatus').value,
    licenseNotAvailable:
      document.getElementById('inlineDriverLicenseNotAvailable').checked,
    isAvailable: document.getElementById('inlineDriverAvailable').checked,
    governorateLevel:
      document.getElementById('inlineDriverGovernorateLevel').checked,
  };

  const commissionInput = document.getElementById(
    'inlineDriverCommissionDue',
  );
  if (commissionInput) {
    const originalCommission = Number(
      document.getElementById('inlineDriverOriginalCommission').value,
    );
    const commissionDue = Number(commissionInput.value);
    if (commissionDue !== originalCommission) {
      payload.commissionDue = commissionDue;
    }
  }

  // A staff member changes the amount due only with the owner's approval of
  // that exact amount: without it, the rest is saved and the change is asked for.
  let dueToAsk = null;
  if (payload.commissionDue !== undefined && !adminAccount.isOwner) {
    const latest = await myApprovalFor('driverDueAdjust', { targetId: id });
    const approved = latest?.status === 'approved'
      && Number(latest.details?.to) === Math.round(payload.commissionDue * 100) / 100;
    if (!approved) {
      dueToAsk = payload.commissionDue;
      delete payload.commissionDue;
    }
  }

  const billing = readBillingFormFields();
  if (billing && billing.changed
    && (!Number.isInteger(billing.cycleDays) || billing.cycleDays < 1 || billing.cycleDays > 365)) {
    msg.textContent = 'كل كم يوم بيدفع؟ اكتب رقم من 1 لـ 365.';
    msg.className = 'msg error';
    return;
  }

  try {
    const res = await adminFetch(
      `/admin/drivers/${encodeURIComponent(id)}/profile`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    const data = await res.json();

    if (!data.success) {
      msg.textContent = data.message || 'ما قدرنا نحفظ التعديلات.';
      msg.className = 'msg error';
      governorateRefused('inlineDriver', data);
      await askForEmailApproval(data, id, payload.email);
      return;
    }

    if (billing && billing.changed) {
      const billingRes = await adminFetch(
        `/admin/drivers/${encodeURIComponent(id)}/commission-billing`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabled: billing.enabled,
            cycleDays: billing.cycleDays,
            ...(billing.planChanged ? { plan: billing.plan } : {}),
          }),
        },
      );
      const billingData = await billingRes.json();
      if (!billingRes.ok || !billingData.success) {
        msg.textContent = billingData.error || 'حُفظت البيانات، لكن ما قدرنا نحفظ إعداد استحقاق العمولة.';
        msg.className = 'msg error';
        return;
      }
    }

    msg.textContent = data.message || 'انحفظت بيانات السائق.';
    msg.className = 'msg success';
    if (dueToAsk !== null) {
      msg.textContent += ' تغيير المبلغ اللي عليه بده موافقة المدير.';
      await requestOwnerApproval('driverDueAdjust', { targetId: id, to: dueToAsk }, `تغيير المبلغ اللي على السائق لـ ${shekels(dueToAsk)}.`);
    }
    loadDriversList();
    loadDashboardStats();

    setTimeout(() => {
      document.getElementById('driverSearchInput').value =
        data.driver?.publicId || data.driver?._id || id;
      searchDriver();
    }, 600);
  } catch (err) {
    msg.textContent = 'ما قدرنا نحفظ التعديلات.';
    msg.className = 'msg error';
  }
}

const driverResultElement = document.getElementById('driverResult');
if (driverResultElement) {
  // A click on the driver's personal details opens the editor (for an
  // account that may edit drivers; the button says "غير مخوّل" to the others).
  driverResultElement.addEventListener('click', function (event) {
    if (!event.target.closest('[data-section="personal"] .acct-fields')) return;
    if (event.target.closest('button, a, input, select, textarea')) return;
    const driverId = driverResultElement.dataset.driverId;
    if (driverId && adminActionAllowed('openInlineDriverEdit', [driverId])) openInlineDriverEdit(driverId);
  });
}

// "نسخ" next to a phone number or an email in the driver and customer cards.
document.addEventListener('click', async (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-copy-text]') : null;
  if (!button) return;
  try {
    await navigator.clipboard.writeText(button.dataset.copyText);
    button.textContent = 'تم النسخ';
    setTimeout(() => { button.textContent = 'نسخ'; }, 1500);
  } catch (_) {
    adminAlert(button.dataset.copyText);
  }
});

// ---- The driver and customer cards (layout approved by the owner on
// 2026-12-04): a header with the state and contact, the most used buttons,
// the key figures, then one section per subject with its own buttons, and
// deletion alone at the bottom. Money is a section of its own, left out for
// an account without "رؤية أرباح المنصة" (the server sends no amounts).

/** The driver's commission plan, as the card shows it. */
function commissionPlanLabel(billing) {
  const state = billing || {};
  const label = state.plan === 'subscription' ? 'اشتراك ثابت كل شهر' : 'عمولة على كل طلب اكتمل + الضريبة';
  return state.pendingPlan ? `${label} (من الشهر الجاي بيصير يدفع على كل طلب)` : label;
}

/**
 * «خطة الدفع» at the top of a driver's or a store's file (the owner,
 * 2026-12-21): the plan it picked when it signed up, or the one it moved to.
 * [plan]: a driver's 'per_order' / 'subscription', a store's 'commission' /
 * 'subscription' / 'none'; [pendingPlan]: a move to per order at the end of
 * the cycle. Nothing when the plan is not known.
 */
function paymentPlanChip(plan, pendingPlan = null) {
  const label = { per_order: 'عمولة على كل طلب', commission: 'عمولة على كل طلب', subscription: 'اشتراك شهري', none: 'ما بيدفع إشي' }[plan];
  if (!label) return '';
  const moving = plan === 'subscription' && pendingPlan ? '، ومن الشهر الجاي على كل طلب' : '';
  return accountChip(`كيف بيدفعلنا: ${label}${moving}`, 'info', 'wallet');
}

/** A button of the cards: [action] and its arguments as data-admin-*. */
function accountActionButton(action, args, label, icon, extraClass = '') {
  const attributes = args.map((arg, index) => ` data-admin-arg-${index + 1}="${escapeHtml(String(arg ?? ''))}"`).join('');
  return `<button type="button" class="action-btn${extraClass ? ` ${extraClass}` : ''}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${escapeHtml(action)}" data-admin-arg-count="${args.length}"${attributes}><i class="fas fa-${icon}" aria-hidden="true"></i> ${escapeHtml(label)}</button>`;
}

/** « · كاش · ملاحظة» of a payment recorded by hand (record-payment.js) as plain text, or ''. */
function payHowText(payment) {
  const text = typeof payExtraText === 'function' ? payExtraText(payment) : '';
  return text ? ` · ${text}` : '';
}

/** «أجّل التجميد» and its cancel (freeze-postponement.js). */
function freezePostponeParts(kind, id, name, postponed, className) {
  return typeof postponeButtons === 'function' ? postponeButtons(kind, id, name, postponed, className) : '';
}

// "سجل الحركات": everything the dashboard accounts did on this account, in
// the activity log (the owner's page; staff.js shows it).
function accountActivityButton(accountId, label) {
  if (!adminAccount.isOwner) return '';
  return accountActionButton('openAccountActivity', [accountId, label], 'سجل الحركات', 'clock-rotate-left');
}

function accountInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]).join(' ') || '؟';
}

/** A state label; [tone]: ok, warn, bad, info or '' (neutral). */
function accountChip(text, tone = '', icon = '') {
  return `<span class="acct-chip"${tone ? ` data-tone="${tone}"` : ''}>${icon ? `<i class="fas fa-${icon}" aria-hidden="true"></i> ` : ''}${escapeHtml(text)}</span>`;
}

function accountContactLine(value, icon, what) {
  if (!value) return '';
  return `<div class="acct-contact-line"><i class="fas fa-${icon}" aria-hidden="true"></i><span dir="ltr">${escapeHtml(value)}</span><button type="button" class="acct-copy" data-copy-text="${escapeHtml(value)}" aria-label="نسخ ${escapeHtml(what)}">نسخ</button></div>`;
}

function accountHeader({ name, badge, sub, chips, phone, email }) {
  return `
    <header class="acct-head">
      <div class="acct-who">
        <div class="acct-avatar" aria-hidden="true">${escapeHtml(accountInitials(name))}</div>
        <div>
          <h4 class="acct-name">${escapeHtml(name || 'مش محدد')}${badge}</h4>
          <div class="acct-sub">${escapeHtml(sub)}</div>
          <div class="acct-chips">${chips.join('')}</div>
        </div>
      </div>
      <div class="acct-contact">
        ${accountContactLine(phone, 'phone', 'رقم الجوال')}
        ${accountContactLine(email, 'envelope', 'الإيميل')}
      </div>
    </header>`;
}

/** [value] is already safe HTML. */
function accountKpi(label, value, tone = '') {
  return `<div class="acct-kpi"${tone ? ` data-tone="${tone}"` : ''}><span>${escapeHtml(label)}</span><strong>${value}</strong></div>`;
}

/** Label / value rows; each value is already safe HTML. Empty rows are left out. */
function accountFields(rows) {
  return `<dl class="acct-fields">${rows.filter(Boolean).map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${value}</dd>`).join('')}</dl>`;
}

function accountSection({ key, icon, title, note = '', fields, actions = [], count = 0 }) {
  const buttons = actions.filter(Boolean);
  return `
    <section class="acct-section" data-section="${escapeHtml(key)}"${count > 0 ? ` data-index-count="${escapeHtml(count)}"` : ''} aria-label="${escapeHtml(title)}">
      <h5 data-help-part="acct-${escapeHtml(key)}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${escapeHtml(title)}${note ? `<span class="acct-note">${escapeHtml(note)}</span>` : ''}</h5>
      ${fields}
      ${buttons.length ? `<div class="acct-actions">${buttons.join('')}</div>` : ''}
    </section>`;
}

// ---- The account page (the owner, 2026-12-16, «الشكل 2») ----
// One page per driver, customer or store: the header with its few buttons,
// then the sections one under the other, and the index at the side
// (account-page.js builds it and draws «الدعم» and «رسالة له وحده»).

/** The key figures, as the first section. [hint] is already safe HTML. */
function accountSummarySection(kpis, hint = '') {
  return `
    <section class="acct-section acct-summary" data-section="summary" aria-label="ملخّص">
      <h5 data-help-part="acct-summary"><i class="fas fa-chart-bar" aria-hidden="true"></i> ملخّص</h5>
      <div class="acct-kpis">${kpis.filter(Boolean).join('')}</div>
      ${hint ? `<p class="acct-hint">${hint}</p>` : ''}
    </section>`;
}

/**
 * The header's buttons: «مراسلة» and «رسالة له وحده» open their sections;
 * on a phone (the owner, 2026-12-16, «الشكل 2» للجوال) «اتصال» calls the
 * account, and «تعديل البيانات» is inside its data section instead.
 */
function accountPageQuick(kind, userId, buttons, phone = '') {
  const jumps = [];
  if (typeof accountJumpButton === 'function' && userId) {
    if (adminCan('chat.view')) jumps.push(accountJumpButton('support', 'مراسلة', 'comments', 'chat'));
    const permission = { driver: 'broadcast.oneDriver', user: 'broadcast.oneUser', store: 'broadcast.oneStore' }[kind];
    if (adminCan(permission)) jumps.push(accountJumpButton('direct', 'رسالة له وحده', 'bullhorn'));
  }
  const number = String(phone || '').replace(/[^\d+]/g, '');
  const call = number
    ? `<a class="action-btn call acct-phone-only" href="tel:${escapeHtml(number)}"><i class="fas fa-phone" aria-hidden="true"></i> اتصال</a>`
    : '';
  return `<div class="acct-quick">${[...jumps, call, ...buttons].filter(Boolean).join('')}</div>`;
}

/** A freeze's since when, until when and by whom, and changing its end (freeze-days.js). */
function freezeTimes(account) {
  return typeof freezeTimeFields === 'function' ? freezeTimeFields(account) : [];
}

function freezeEndAction(kind, id, account) {
  return typeof freezeEndButton === 'function' ? freezeEndButton(kind, id, account.name, account) : '';
}

/** «تطبيقه وإشعاراته» and «منع من إشي واحد» (account-access.js), or nothing without it. */
function accountAccessParts(kind, id, name) {
  return typeof accountAccessSections === 'function' ? accountAccessSections(kind, id, name) : '';
}

/** The file's parts of account-parts.js, or nothing without it. */
function accountMoreParts(kind, id, name) {
  return typeof accountFileParts === 'function' ? accountFileParts(kind, id, name) : '';
}

/** «الأسماء والأرقام القديمة» (account-changes.js), or nothing without it. */
function accountChangesPart(kind, id) {
  return typeof accountChangesSection === 'function' ? accountChangesSection(kind, id) : '';
}

/** «المحافظة والمندوب» (governorate-change.js), or nothing without it. */
function accountGovernoratePart(kind, id) {
  return typeof governorateSection === 'function' ? governorateSection(kind, id) : '';
}

/** «الدعم» and «رسالة له وحده» (account-page.js), or nothing without it. */
function accountSupportPart(userId) {
  return typeof accountSupportSection === 'function' ? accountSupportSection(userId) : '';
}

function accountDirectPart(kind, userId) {
  return typeof accountDirectSection === 'function' ? accountDirectSection(kind, userId) : '';
}

// The file (the owner, 2026-12-21, «رتب الملف الشخصي»): one card on top
// (name, contact and its buttons), the key figures under it, then tabs that
// show one group of sections at a time (account-page.js). On a phone the
// index is a grid of large tiles and one section shows at a time, with
// «كل الأقسام» to go back.
function accountPage({ kind, id, header, quick, sections }) {
  const parts = sections.filter(Boolean);
  const summary = parts.find((part) => part.includes('data-section="summary"')) || '';
  return `
    <article class="acct-card acct-page" data-account="${escapeHtml(kind)}" data-account-id="${escapeHtml(id)}">
      <div class="acct-top">
      ${header}
      ${quick}
      </div>
      ${summary}
      <div class="acct-layout">
        <div class="acct-tabs" role="tablist" aria-label="أقسام الحساب"></div>
        <nav class="acct-index" aria-label="أقسام الحساب"></nav>
        <div class="acct-body">
          <button type="button" class="acct-phone-back" data-acct-back><i class="fas fa-arrow-right" aria-hidden="true"></i> كل الأقسام</button>
          ${parts.filter((part) => part !== summary).join('')}
        </div>
      </div>
    </article>`;
}

/** After a page is on screen: what each of its sections loads. */
function accountPageLoaded(container) {
  container.classList.add('show');
  loadAccountDevices(container);
  if (typeof loadAccountInsurance === 'function') loadAccountInsurance(container);
  if (typeof loadCustomerRefunds === 'function') loadCustomerRefunds(container);
  loadAccountNotes(container);
  if (typeof loadAccountChanges === 'function') loadAccountChanges(container);
  if (typeof loadAccountAccess === 'function') loadAccountAccess(container);
  if (typeof loadGovernorate === 'function') loadGovernorate(container);
  if (typeof loadAccountParts === 'function') loadAccountParts(container);
  if (typeof loadDriverRatings === 'function') loadDriverRatings(container);
  if (typeof loadCannotDeliver === 'function') loadCannotDeliver(container);
  if (typeof accountPageReady === 'function') accountPageReady(container);
}

// ---- Team notes on a file (driver, customer, store) ----
// Whoever opens the file reads them and adds one; colleagues see it the next
// time they open the same file. The account itself never sees them.
const ACCOUNT_NOTE_PATHS = Object.freeze({
  driver: '/admin/drivers',
  user: '/admin/users',
  store: '/admin/stores',
  order: '/admin/orders',
  storeOrder: '/admin/stores/orders',
  report: '/admin/reports',
});
// What is no account: an order or a report, whose notes nobody outside sees.
const NOTE_SUBJECTS = Object.freeze({ order: 'هذا الطلب', storeOrder: 'هذا الطلب', report: 'هالشكوى' });
const ACCOUNT_NOTE_MAX = 1000;

function accountNotesSection(kind, id) {
  const key = `${kind}-${id}`;
  const subject = NOTE_SUBJECTS[kind];
  return `
    <section class="acct-section acct-notes" data-section="notes" data-notes-kind="${escapeHtml(kind)}" data-notes-id="${escapeHtml(id)}" aria-labelledby="acctNotesTitle-${escapeHtml(key)}">
      <h5 id="acctNotesTitle-${escapeHtml(key)}" data-help-part="acct-notes"><i class="fas fa-note-sticky" aria-hidden="true"></i> ملاحظات الفريق <span class="acct-notes-total" hidden></span><span class="acct-note">بيشوفها فريقك بس${subject ? "، ما بتوصل للتطبيق" : "، مش صاحب الحساب"}</span></h5>
      <form class="acct-notes-form" novalidate>
        <textarea class="acct-notes-input" rows="2" maxlength="${ACCOUNT_NOTE_MAX}" aria-label="ملاحظة جديدة لزملائك" placeholder="اكتب ملاحظة لزملائك عن ${subject || 'هذا الحساب'} (مثلاً: اتصل يشتكي من تأخير، وعدناه بالمتابعة)"></textarea>
        <div class="acct-notes-form-row">
          <span class="acct-notes-count">0 / ${ACCOUNT_NOTE_MAX}</span>
          <button type="submit" class="action-btn acct-notes-add"><i class="fas fa-plus" aria-hidden="true"></i> إضافة الملاحظة</button>
        </div>
        <p class="acct-notes-message" role="status"></p>
      </form>
      <ol class="acct-notes-list" aria-label="ملاحظات الفريق، الأحدث أولاً"><li class="acct-notes-empty">جاري تحميل الملاحظات...</li></ol>
      <details class="acct-notes-archive" hidden>
        <summary><i class="fas fa-box-archive" aria-hidden="true"></i> الملاحظات المحذوفة <span class="acct-notes-archive-total"></span></summary>
        <ol class="acct-notes-list acct-notes-archive-list" aria-label="الملاحظات المحذوفة، الأحدث حذفاً أولاً"><li class="acct-notes-empty">جاري التحميل...</li></ol>
      </details>
    </section>`;
}

// ---- The order insurance on a file (js/insurance.js fills it) ----
// What the account has and owes in the insurance, and the orders it did not
// receive (a customer) or was harmed by (a driver, a store), with all the
// details to review them. Only for who may see the insurance.
function accountInsuranceSection(kind, userId) {
  if (!userId || !adminCan('insurance.view')) return '';
  return `
    <section class="acct-section acct-insurance" data-section="insurance" data-insurance-kind="${escapeHtml(kind)}" data-insurance-id="${escapeHtml(userId)}" aria-label="رصيد التأمين">
      <h5 data-help-part="acct-insurance"><i class="fas fa-shield-alt" aria-hidden="true"></i> رصيد التأمين<span class="acct-note">شو إله وشو عليه من شيكل التأمين، والطلبات اللي ما استلمها</span></h5>
      <div class="ins-body"><p class="ins-empty">جاري التحميل...</p></div>
    </section>`;
}

function archivedAccountNoteItem(note) {
  const role = note.authorIsOwner ? '<span class="acct-note-role">المدير</span>' : '';
  return `
    <li class="acct-note-item archived">
      <div class="acct-note-meta"><strong>${escapeHtml(note.authorName)}</strong>${role}<time datetime="${escapeHtml(note.createdAt)}">${escapeHtml(note.createdAtText)}</time></div>
      <p class="acct-note-text">${escapeHtml(note.text)}</p>
      <p class="acct-note-removed"><i class="fas fa-trash" aria-hidden="true"></i> حذفها ${escapeHtml(note.removedByName)} — <time datetime="${escapeHtml(note.removedAt)}">${escapeHtml(note.removedAtText)}</time></p>
    </li>`;
}

/** The file's removed notes, loaded when the archive is opened. */
async function loadAccountNotesArchive(section) {
  const list = section.querySelector('.acct-notes-archive-list');
  if (!list) return;
  try {
    const res = await adminFetch(`${accountNotesUrl(section)}/archive`);
    const data = await res.json();
    if (!res.ok || data.success === false) throw new Error(data.message || 'archive');
    if (!section.isConnected) return;
    const more = data.total > data.shown
      ? `<li class="acct-notes-empty">تظهر آخر ${escapeHtml(data.shown)} ملاحظة محذوفة من ${escapeHtml(data.total)}.</li>`
      : '';
    list.innerHTML = data.notes.length
      ? data.notes.map(archivedAccountNoteItem).join('') + more
      : '<li class="acct-notes-empty">ما في ملاحظات محذوفة.</li>';
  } catch (_) {
    if (!section.isConnected) return;
    list.innerHTML = '<li class="acct-notes-empty error">ما قدرنا نحمّلها. سكّرها وافتحها كمان مرة.</li>';
  }
}

function accountNoteItem(note) {
  const who = `${escapeHtml(note.authorName)}${note.mine ? ' <small>(أنت)</small>' : ''}`;
  const role = note.authorIsOwner ? '<span class="acct-note-role">المدير</span>' : '';
  const remove = note.canRemove
    ? `<button type="button" class="acct-note-remove" data-note-remove="${escapeHtml(note.id)}" aria-label="حذف ملاحظة ${escapeHtml(note.authorName)}"><i class="fas fa-trash" aria-hidden="true"></i></button>`
    : '';
  return `
    <li class="acct-note-item">
      <div class="acct-note-meta"><strong>${who}</strong>${role}<time datetime="${escapeHtml(note.createdAt)}">${escapeHtml(note.createdAtText)}</time>${remove}</div>
      <p class="acct-note-text">${escapeHtml(note.text)}</p>
    </li>`;
}

function accountNotesUrl(section, noteId = '') {
  const base = ACCOUNT_NOTE_PATHS[section.dataset.notesKind];
  const id = encodeURIComponent(section.dataset.notesId);
  return `${base}/${id}/notes${noteId ? `/${encodeURIComponent(noteId)}` : ''}`;
}

function accountNotesMessage(section, text, tone = '') {
  const message = section.querySelector('.acct-notes-message');
  message.textContent = text;
  message.className = `acct-notes-message${tone ? ` ${tone}` : ''}`;
}

async function loadAccountNotes(container) {
  const section = typeof container?.querySelector === 'function' ? container.querySelector('.acct-notes') : null;
  if (!section) return;
  const list = section.querySelector('.acct-notes-list');
  const total = section.querySelector('.acct-notes-total');
  try {
    const res = await adminFetch(accountNotesUrl(section));
    const data = await res.json();
    if (!res.ok || data.success === false) throw new Error(data.message || 'notes');
    // The file may have been replaced by another one while this loaded.
    if (!section.isConnected) return;
    const more = data.total > data.shown
      ? `<li class="acct-notes-empty">تظهر أحدث ${escapeHtml(data.shown)} ملاحظة من ${escapeHtml(data.total)}.</li>`
      : '';
    list.innerHTML = data.notes.length
      ? data.notes.map(accountNoteItem).join('') + more
      : '<li class="acct-notes-empty">ما في ملاحظات بعد. أول ملاحظة تكتبها يراها كل من يفتح هذا الملف.</li>';
    total.textContent = data.total;
    total.hidden = data.total === 0;
    const archive = section.querySelector('.acct-notes-archive');
    if (archive) {
      const archived = Number(data.archived) || 0;
      archive.hidden = archived === 0;
      archive.querySelector('.acct-notes-archive-total').textContent = `(${archived})`;
      if (archive.open) loadAccountNotesArchive(section);
    }
  } catch (_) {
    if (!section.isConnected) return;
    list.innerHTML = '<li class="acct-notes-empty error">ما قدرنا نحمّل الملاحظات. افتح الملف كمان مرة.</li>';
  }
}

async function addAccountNote(form) {
  const section = form.closest('.acct-notes');
  const input = form.querySelector('.acct-notes-input');
  const button = form.querySelector('.acct-notes-add');
  const note = input.value.trim();
  if (!note) {
    accountNotesMessage(section, 'اكتب الملاحظة أولاً', 'error');
    input.focus();
    return;
  }
  button.disabled = true;
  try {
    const res = await adminFetch(accountNotesUrl(section), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note }),
    });
    const data = await res.json();
    if (!res.ok || data.success === false) {
      accountNotesMessage(section, data.message || 'ما قدرنا نحفظ الملاحظة', 'error');
      return;
    }
    input.value = '';
    updateAccountNoteCount(input);
    accountNotesMessage(section, 'انضافت الملاحظة، وفريقك بيشوفها.', 'success');
    await loadAccountNotes(section.parentElement);
  } catch (_) {
    accountNotesMessage(section, 'ما قدرنا نحفظ الملاحظة. تأكد من الإنترنت وجرّب كمان مرة.', 'error');
  } finally {
    button.disabled = false;
  }
}

async function removeAccountNote(button) {
  const section = button.closest('.acct-notes');
  if (!await adminConfirm('تحذف هالملاحظة؟ بتضل محفوظة تحت «الملاحظات المحذوفة» بهالملف.')) return;
  button.disabled = true;
  try {
    const res = await adminFetch(accountNotesUrl(section, button.dataset.noteRemove), { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok || data.success === false) {
      accountNotesMessage(section, data.message || 'ما قدرنا نحذف الملاحظة', 'error');
      button.disabled = false;
      return;
    }
    accountNotesMessage(section, 'انحذفت، وبتلاقيها تحت «الملاحظات المحذوفة».', 'success');
    await loadAccountNotes(section.parentElement);
  } catch (_) {
    accountNotesMessage(section, 'ما قدرنا نحذف الملاحظة. جرّب كمان مرة.', 'error');
    button.disabled = false;
  }
}

function updateAccountNoteCount(input) {
  const count = input.closest('.acct-notes-form')?.querySelector('.acct-notes-count');
  if (count) count.textContent = `${input.value.length} / ${ACCOUNT_NOTE_MAX}`;
}

function accountDangerZone(button) {
  return `
    <div class="acct-danger" role="group" data-section="danger" aria-label="حذف الحساب">
      <p data-help-part="acct-danger"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i> انتبه: هون بينحذف الحساب.</p>
      ${button}
    </div>`;
}

// ---- Phones and blocks on a file (driver, customer, store) ----
// The phones the account was used on, other accounts on the same phones,
// the blocks that concern it, and a sign-up held for review
// (services/accountBans.js).
const ACCOUNT_STATUS_PERMISSION = Object.freeze({ driver: 'drivers.status', user: 'users.status', store: 'stores.status' });

function accountDevicesSection(kind, id) {
  return `
    <section class="acct-section acct-devices" data-section="devices" data-devices-kind="${escapeHtml(kind)}" data-devices-id="${escapeHtml(id)}" aria-label="تلفوناته والمنع">
      <h5 data-help-part="acct-devices"><i class="fas fa-mobile-alt" aria-hidden="true"></i> تلفوناته والمنع<span class="acct-note">صاحب الحساب ما بيشوف هالمعلومات</span></h5>
      <div class="acct-devices-body"><p class="acct-notes-empty">جاري تحميل الأجهزة...</p></div>
    </section>`;
}

function deviceAccountLink(account) {
  if (!account.id) return `<span class="acct-device-account">${escapeHtml(account.name)}</span>`;
  const status = account.status === 'deleted' ? ' (محذوف)' : account.status === 'active' ? '' : ' (مجمّد)';
  return `<span class="acct-device-account">${escapeHtml(account.roleLabel)}: ${escapeHtml(account.name || 'بدون اسم')}${account.publicId ? ` · ID ${escapeHtml(account.publicId)}` : ''}${escapeHtml(status)}</span>`;
}

function accountDevicesHtml(kind, data) {
  const parts = [];
  if (data.reviewHold) {
    const why = [data.reviewHold.device ? 'من جهاز ممنوع' : '', data.reviewHold.phone ? 'برقم ممنوع' : ''].filter(Boolean).join(' و');
    parts.push(`
      <div class="acct-review-hold" role="note">
        <strong><i class="fas fa-triangle-exclamation" aria-hidden="true"></i> حساب بيستنى موافقتكم: تسجّل ${escapeHtml(why)} (${escapeHtml(data.reviewHold.atText)})</strong>
        ${data.reviewHold.sources.length ? `<p>الحساب الممنوع: ${data.reviewHold.sources.map(deviceAccountLink).join('، ')}</p>` : ''}
        <p>إذا صاحبه شخص ثاني (واحد من العيلة مثلاً) اكبس «شغّل الحساب».</p>
      </div>`);
  }
  const canLift = adminCan(ACCOUNT_STATUS_PERMISSION[kind]);
  if (data.blocks.length) {
    parts.push(`<h6 class="acct-devices-title">الحظر</h6><ul class="acct-devices-list">${data.blocks.map((block) => `
      <li class="acct-device-item blocked">
        <div><i class="fas fa-${block.kind === 'phone' ? 'phone' : 'mobile-alt'}" aria-hidden="true"></i> <strong dir="auto">${escapeHtml(block.label)}</strong>
          ${block.fromThisAccount ? '' : ` · من حساب ${deviceAccountLink(block.source)}`}</div>
        <small>${escapeHtml(block.byName ? `منعه ${block.byName}` : 'ممنوع')} — ${escapeHtml(block.atText)}${block.reason ? ` — ${escapeHtml(block.reason)}` : ''}</small>
        ${canLift && !block.locked ? `<button type="button" class="action-btn activate acct-block-lift" data-block-lift="${escapeHtml(block.id)}"><i class="fas fa-unlock" aria-hidden="true"></i> شيل المنع</button>` : ''}
      </li>`).join('')}</ul>`);
  }
  parts.push(`<h6 class="acct-devices-title">الأجهزة (${data.devices.length})</h6>`);
  parts.push(data.devices.length
    ? `<ul class="acct-devices-list">${data.devices.map((device) => `
      <li class="acct-device-item${device.blocked ? ' blocked' : ''}">
        <div><i class="${device.platform === 'web' ? 'fas fa-globe' : `fab fa-${device.platform === 'ios' ? 'apple' : 'android'}`}" aria-hidden="true"></i> <strong>${device.platform === 'ios' ? 'iPhone' : device.platform === 'web' ? 'الرابط (ويب)' : 'Android'}</strong>${device.blocked ? ' <span class="acct-chip" data-tone="bad">ممنوع</span>' : ''}</div>
        <small>أول استخدام ${escapeHtml(device.firstSeenText)} · آخر استخدام ${escapeHtml(device.lastSeenText)}</small>
        ${device.otherAccounts.length ? `<p class="acct-device-others"><i class="fas fa-users" aria-hidden="true"></i> حسابات أخرى على هذا الجهاز: ${device.otherAccounts.map(deviceAccountLink).join('، ')}</p>` : ''}
      </li>`).join('')}</ul>`
    : '<p class="acct-notes-empty">ما في أجهزة مسجّلة بعد. تظهر هنا بعد أول دخول من نسخة التطبيق الجديدة.</p>');
  return parts.join('');
}

function accountDevicesUrl(section, blockId = '') {
  const base = ACCOUNT_NOTE_PATHS[section.dataset.devicesKind];
  const id = encodeURIComponent(section.dataset.devicesId);
  return `${base}/${id}/${blockId ? `blocks/${encodeURIComponent(blockId)}` : 'devices'}`;
}

/** A sign-up from a blocked phone or with a blocked number (services/accountBans.js). */
function banMatchNote(match) {
  if (!match || (!match.device && !match.phone)) return '';
  const why = [match.device ? 'من جهاز ممنوع' : '', match.phone ? 'برقم ممنوع' : ''].filter(Boolean).join(' و');
  return `<br><span class="acct-chip" data-tone="bad"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i> ${escapeHtml(why)}، لحساب جمّدتموه</span>`;
}

/** Whether a sign-up request's email was confirmed (services/emailVerification.js). */
function emailConfirmNote(request) {
  if (request?.emailVerified === true) {
    return '<br><span class="acct-chip" data-tone="ok"><i class="fas fa-envelope-open-text" aria-hidden="true"></i> إيميله مؤكَّد</span>';
  }
  if (request?.emailVerificationRequired === true) {
    return '<br><span class="acct-chip" data-tone="warn"><i class="fas fa-envelope" aria-hidden="true"></i> لسا ما أكّد إيميله</span>';
  }
  return '';
}

async function loadAccountDevices(container) {
  const section = typeof container?.querySelector === 'function' ? container.querySelector('.acct-devices') : null;
  if (!section) return;
  const body = section.querySelector('.acct-devices-body');
  try {
    const res = await adminFetch(accountDevicesUrl(section));
    const data = await res.json();
    if (!res.ok || data.success === false) throw new Error(data.message || 'devices');
    if (!section.isConnected) return;
    body.innerHTML = accountDevicesHtml(section.dataset.devicesKind, data);
  } catch (_) {
    if (!section.isConnected) return;
    body.innerHTML = '<p class="acct-notes-empty error">ما قدرنا نحمّل الأجهزة. افتح الملف كمان مرة.</p>';
  }
}

async function liftAccountBlock(button) {
  const section = button.closest('.acct-devices');
  if (!await adminConfirm('تشيل المنع؟ أي حدا على هالتلفون أو الرقم بيقدر يفتح حساب جديد بدون ما نراجعه.')) return;
  button.disabled = true;
  try {
    const res = await adminFetch(accountDevicesUrl(section, button.dataset.blockLift), { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      adminAlert(data.message || 'ما قدرنا نشيل المنع');
      button.disabled = false;
      return;
    }
    await loadAccountDevices(section.parentElement);
  } catch (_) {
    adminAlert('ما قدرنا نشيل المنع. جرّب كمان مرة.');
    button.disabled = false;
  }
}

function accountStatusChip(status) {
  if (status === 'active') return accountChip('نشط', 'ok', 'check');
  if (status === 'pending') return accountChip('لسا ما انقبل', 'warn', 'hourglass-half');
  return accountChip('مجمّد', 'bad', 'snowflake');
}

function accountVerifiedChip(account) {
  return account.accountVerified ? accountChip('عليه العلامة الزرقا', 'info', 'circle-check') : accountChip('بدون العلامة الزرقا');
}

// ---- Profile status: reports filed against a driver or a customer ----
// role: 'driver' | 'user'. Cleared reports stay in the reports pages; they
// only stop counting against the profile.
function profileReportsSection(status, role, id, extraActions = []) {
  const s = status || {};
  const total = Number(s.total) || 0;
  const clear = total > 0
    ? accountActionButton('clearProfileReports', [role, id], 'صفّر عدد الشكاوى بملفه', 'broom', 'clear-reports')
    : '<button type="button" class="action-btn clear-reports" disabled><i class="fas fa-broom" aria-hidden="true"></i> صفّر عدد الشكاوى بملفه</button>';
  return accountSection({
    key: 'reports',
    icon: 'flag',
    title: 'الشكاوى',
    fields: accountFields([
      ['كم شكوى عليه', total > 0
        ? `<span class="profile-reports-count has-reports">${escapeHtml(total)} شكوى</span>`
        : '<span class="profile-reports-count">ما عليه شكاوى</span>'],
      total > 0 && ['التفاصيل', `قيد المراجعة ${escapeHtml(Number(s.open) || 0)} · تم الحل ${escapeHtml(Number(s.resolved) || 0)} · مرفوضة ${escapeHtml(Number(s.rejected) || 0)}`],
      total > 0 && ['آخر شكوى', escapeHtml(formatDisplayDate(s.lastReportedAt))],
      Number(s.cleared) > 0 && ['شكاوى تصفّرت من ملفه قبل', escapeHtml(Number(s.cleared))],
    ]),
    actions: [...extraActions, clear],
    count: Number(s.open) || 0,
  });
}

async function clearProfileReports(role, id) {
  const isDriver = role === 'driver';
  const confirmed = await adminConfirm(
    `تصفير عدد الشكاوى بملف ${isDriver ? 'السائق' : 'الزبون'}؟ العدد بملفه بيصير صفر. `
    + 'الشكاوى نفسها بتضل بصفحة «الشكاوى» وما بتنحذف.',
  );
  if (!confirmed) return;
  try {
    const base = isDriver ? '/admin/drivers' : '/admin/users';
    const res = await adminFetch(`${base}/${encodeURIComponent(id)}/profile-reports/clear`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.success) {
      await adminAlert(data.message || 'ما قدرنا نصفّر عدد الشكاوى.');
      return;
    }
    // Redraw the card with the fresh figures.
    const again = await adminFetch(`${base}/search?id=${encodeURIComponent(id)}`);
    const fresh = await again.json();
    if (!fresh.error) {
      if (isDriver) renderDriverResultFromDB(fresh);
      else renderUserResultFromDB(fresh.user);
    }
    await adminAlert(data.cleared > 0
      ? `تصفّر العدد بملفه (كان ${data.cleared}).`
      : 'ما عليه شكاوى أصلاً.');
  } catch (err) {
    await adminAlert('ما قدرنا نصفّر عدد الشكاوى. جرّب كمان مرة.');
  }
}

function renderDriverResultFromDB(data) {
  const {
    driver,
    commission,
    netProfit,
    last30Profit,
    acceptedOrdersCount,
    notAcceptedOrdersCount,
  } = data;
  // Without "رؤية أرباح المنصة" the server sends no amounts: no money.
  const moneyHidden = data.moneyHidden === true;
  const container = document.getElementById('driverResult');
  container.dataset.driverId = driver._id;
  const id = String(driver._id);
  const financial = driver.financial || {};
  const paymentStatus = financial.paymentStatus;
  const hasDue = Number(commission) > 0;
  const busy = driver.blockedUntil && new Date(driver.blockedUntil) > new Date();
  const reports = Number(driver.profileStatus?.total) || 0;
  const openReports = Number(driver.profileStatus?.open) || 0;

  const chips = [
    paymentPlanChip(driver.commissionBilling?.plan, driver.commissionBilling?.pendingPlan),
    accountStatusChip(driver.status),
    driver.isAvailable ? accountChip('بيستقبل طلبات', 'ok', 'signal') : accountChip('مطفي الطلبات', 'bad', 'power-off'),
    busy ? accountChip('مشغول بطلب', 'warn', 'motorcycle') : '',
    accountVerifiedChip(driver),
    emailStateChip(driver.emailState),
    driver.licenseNotAvailable ? accountChip('بدون رخصة قيادة', 'warn', 'id-card') : '',
    typeof licenceChip === 'function' ? licenceChip(driver.licence) : '',
    driver.stopped?.length ? accountChip('مش عم توصله طلبات', 'bad', 'bell-slash') : '',
  ];
  const joined = driver.joinDate ? ` · منذ ${formatDisplayDate(driver.joinDate)}` : '';

  const paymentLabel = hasDue
    ? `<span class="unpaid-badge">غير مدفوع (${shekels(commission)})</span>`
    : paymentStatus === 'reset'
      ? '<span class="reset-badge">تصفّر: سامحناه باللي عليه</span>'
      : paymentStatus === 'paid'
        ? '<span class="paid-badge">دفع كل اللي عليه</span>'
        : '<span class="paid-badge">ما عليه إشي</span>';
  const lastPayment = Array.isArray(financial.payments) && financial.payments.length > 0
    ? `${shekels(financial.payments[0].amount)}${financial.payments[0].method === 'manual_admin_partial' ? ' (جزء من اللي عليه)' : ''} — ${escapeHtml(formatDisplayDateTime(financial.payments[0].paidAt))}${escapeHtml(payHowText(financial.payments[0]))}`
    : '';
  const payButton = paymentStatus === 'paid'
    ? '<button type="button" class="action-btn paid" disabled><i class="fas fa-check" aria-hidden="true"></i> دفع كل اللي عليه</button>'
    : hasDue
      ? accountActionButton('markPaid', [id, driver.fullName || driver.name || '', commission], 'سجّل دفعة منه', 'check', 'pay-now')
      : '<button type="button" class="action-btn paid" disabled><i class="fas fa-check" aria-hidden="true"></i> ما عليه إشي</button>';

  const moneySection = moneyHidden ? '' : accountSection({
    key: 'money',
    icon: 'coins',
    title: 'المصاري والعمولة',
    fields: accountFields([
      ['حالة الدفع', paymentLabel],
      lastPayment && ['آخر دفعة مسجلة', lastPayment],
      ['كل اللي ربحه (بعد العمولة)', shekels(netProfit)],
      ['ربحه بآخر 30 يوم (بعد العمولة)', shekels(last30Profit)],
      ['العمولة اللي عليه', `<strong class="acct-money">${shekels(commission)}</strong>`],
      ['كيف بيدفعلنا', escapeHtml(commissionPlanLabel(driver.commissionBilling))],
      ['موعد الدفع', billingStatusHtml(driver.commissionBilling)],
      typeof ownCommissionField === 'function' && ownCommissionField(driver.ownCommission),
      driver.commissionBilling?.postponed && ['تأجيل التجميد', postponedText(driver.commissionBilling.postponed)],
      typeof codeLockPart === 'function' && codeLockPart('driver', id, driver.codeLock) && ['رمز الدفع', codeLockPart('driver', id, driver.codeLock)],
      driver.lastCommissionAction && ['آخر إشي صار على حسابه', `${commissionActionLabel(driver.lastCommissionAction)} ${commissionUndoButton(driver.lastCommissionAction, driver._id)}`],
    ]),
    actions: [
      accountActionButton('openPaymentCodeWindow', [id], 'اعمل رمز الدفع', 'key', 'payment-code'),
      payButton,
      accountActionButton('resetDriverCommission', [id], 'صفّر اللي عليه (سامحه)', 'rotate-left', 'reset-commissions'),
      accountActionButton('openDriverInvoices', [id], 'الفواتير', 'receipt'),
      typeof ownCommissionButton === 'function' ? ownCommissionButton(id, driver.name || '', driver.ownCommission) : '',
      hasDue && driver.commissionBilling?.enabled ? freezePostponeParts('drivers', id, driver.name, driver.commissionBilling.postponed) : '',
    ],
  });

  container.innerHTML = accountPage({
    kind: 'driver',
    id,
    header: accountHeader({
      name: driver.name,
      badge: verifiedBadge(driver),
      sub: `سائق · ID ${driver.driverId || ''}${joined}`,
      chips,
      phone: driver.phone,
      email: driver.email,
    }),
    quick: accountPageQuick('driver', id, [
      accountActionButton('openInlineDriverEdit', [id], 'تعديل البيانات', 'user-pen', 'edit'),
    ], driver.phone),
    sections: [
      accountSummarySection([
        accountKpi('طلبات أخذها', escapeHtml(acceptedOrdersCount ?? 0)),
        accountKpi('طلبات ما أخذها', escapeHtml(notAcceptedOrdersCount ?? 0)),
        accountKpi('شكاوى عليه', `${escapeHtml(reports)}${openReports > 0 ? ` <small>لسا ما انحلّت ${escapeHtml(openReports)}</small>` : ''}`, reports > 0 ? 'bad' : ''),
        moneyHidden ? '' : accountKpi('العمولة اللي عليه', shekels(commission), 'money'),
      ]),
      typeof nameRequestSection === 'function' ? nameRequestSection(driver.nameRequest) : '',
      accountSupportPart(id),
      accountSection({
        key: 'orders',
        icon: 'list-check',
        title: 'الطلبات',
        fields: accountFields([
          ['طلبات أخذها', escapeHtml(acceptedOrdersCount ?? 0)],
          ['طلبات ما أخذها', escapeHtml(notAcceptedOrdersCount ?? 0)],
        ]) + '<p class="acct-hint">«أخذها»: الزبون وافق على سعره وصار الطلب معه. «ما أخذها»: رفضها هو، أو الزبون ما اختار عرضه، أو خلص وقت عرضه.</p>',
        actions: [
          accountActionButton('viewDriverOrdersViaDB', [id], 'كل طلباته', 'list-check'),
          accountActionButton('openDriverReports', [id], 'شو رفض وشو سلّم', 'route'),
          accountActionButton('openAccountStatement', ['driver', id], 'كشف حساب (إله وعليه)', 'file-invoice-dollar', 'statement'),
        ],
      }),
      profileReportsSection(driver.profileStatus, 'driver', id),
      typeof cannotDeliverSection === 'function' ? cannotDeliverSection(id) : '',
      typeof driverRatingsSection === 'function' ? driverRatingsSection(id) : '',
      moneySection,
      accountInsuranceSection('driver', id),
      accountDirectPart('driver', id),
      accountSection({
        key: 'personal',
        icon: 'user',
        title: 'بياناته ووثائقه',
        note: 'اضغط على البيانات لتعديلها',
        fields: accountFields([
          ['المحافظة', escapeHtml(driver.governorate || 'مش محدد')],
          ['المدينة / القرية', escapeHtml(driver.city || driver.area || 'مش محدد')],
          ['من وين بتيجيه الطلبات', driver.governorateLevel ? 'من كل محافظته' : 'من منطقته بس'],
          ['رخصة القيادة', driver.licenseNotAvailable ? '<span class="unpaid-badge">ما معه — تسجّل بدون رخصة</span>' : 'متوفرة'],
          typeof licenceField === 'function' && licenceField(driver.licence),
          ['رقم المركبة', driver.vehiclePlate ? `<bdi>${escapeHtml(driver.vehiclePlate)}</bdi>` : 'مش مكتوب'],
          ['نوع المركبة', vehicleTypeLabel(driver.vehicleType) ? escapeHtml(vehicleTypeLabel(driver.vehicleType)) : '<span class="unpaid-badge">مش مكتوب — بتوصله كل أنواع الطلبات</span>'],
        ]),
        actions: [
          accountActionButton('openInlineDriverEdit', [id], 'تعديل البيانات', 'user-pen', 'edit acct-phone-only'),
          accountActionButton('viewDocuments', [id, driver.name || ''], 'الوثائق', 'id-card', 'docs'),
          typeof licenceButton === 'function' ? licenceButton(id, driver.name, driver.licence) : '',
        ],
      }),
      accountGovernoratePart('driver', id),
      accountChangesPart('driver', id),
      accountAccessParts('driver', id, driver.name),
      accountMoreParts('driver', id, driver.name),
      accountSection({
        key: 'manage',
        icon: 'sliders',
        title: 'إدارة الحساب',
        fields: accountFields([
          ['بيستقبل طلبات هلأ؟', driver.isAvailable ? 'آه، مشغّلها' : 'لأ، مطفيها'],
          Array.isArray(driver.stopped) && ['الطلبات بتوصله؟', driver.stopped.length
            ? `<span class="unpaid-badge">مش عم توصله طلبات</span>${driver.stopped.map((reason) => `<br>${escapeHtml(reason)}`).join('')}`
            : 'عم توصله الطلبات'],
          Array.isArray(driver.stopped) && ['آخر مرة فتح التطبيق', escapeHtml(driver.lastSeenAt ? formatDisplayDateTime(driver.lastSeenAt) : 'ولا مرة')],
          ['العلامة الزرقا', driver.accountVerified ? 'موجودة: بتبيّن جنب اسمه بالتطبيق' : 'مش موجودة'],
          ['حالة الحساب', getStatusBadge(driver.status)],
          freezeReasonField(driver),
        ].concat(freezeTimes(driver))),
        actions: [
          accountActionButton('toggleDriverAvailability', [id, driver.isAvailable ? 'true' : 'false'], driver.isAvailable ? 'طفّي استقبال الطلبات عنده' : 'شغّل استقبال الطلبات عنده', 'power-off', driver.isAvailable ? 'freeze' : 'activate'),
          accountVerifiedButton('driver', driver),
          accountActionButton('changeDriverPassword', [id], 'غيّر كلمة السر', 'key', 'change-password'),
          emailConfirmButton(id, driver.emailState),
          accountActivityButton(id, `السائق ${driver.name || ''} (${driver.driverId || ''})`),
          freezeEndAction('driver', id, driver),
          accountStatusButton('driver', driver),
        ],
      }),
      accountNotesSection('driver', id),
      accountDevicesSection('driver', id),
      accountDangerZone(accountActionButton('deleteDriver', [id], 'حذف السائق', 'trash', 'delete')),
    ],
  });
  accountPageLoaded(container);
}

// ================================================
// تأكيد الدفع: رمز من 8 أرقام لسائق محدد. يعمل لهذا السائق فقط، مرة واحدة،
// للمدة اللي حددها المدير (paymentCodeHours.js)، ويسدّد المستحقات الظاهرة لحظة توليده. يُعرض الرمز مرة
// واحدة عند توليده (الخادم يحفظه مشفّراً).
// ================================================
const BILLING_PRESET_DAYS = [10, 15, 30, 60, 90, 180, 365];
let paymentGeneratedCode = null;

function billingCycleLabel(days) {
  const n = Number(days) || 30;
  if (n === 30) return 'كل شهر (لآخر يوم فيه)';
  if (n === 60) return 'كل شهرين (60 يوماً)';
  if (n === 90) return 'كل 3 أشهر (90 يوماً)';
  if (n === 180) return 'كل 6 أشهر (180 يوماً)';
  if (n === 365) return 'كل سنة (365 يوماً)';
  return `كل ${n} ${n >= 3 && n <= 10 ? 'أيام' : 'يوماً'}`;
}

/** The driver's collection state as a short badge and sentence. */
function billingStatusHtml(billing) {
  const state = billing || {};
  if (state.stage === 'frozen') {
    return `<span class="order-status-badge cancelled">مجمّد لعدم الدفع</span> منذ ${escapeHtml(formatDisplayDateTime(state.frozenAt))}`;
  }
  if (!state.enabled) return '<span class="order-status-badge pending">مطفي: ما في موعد ولا تجميد</span>';
  if (state.stage === 'grace') {
    return `<span class="order-status-badge pending">لازم يدفع</span> قبل ${escapeHtml(formatDisplayDateTime(state.graceEndsAt))}، وإلا بيتجمّد حسابه`;
  }
  return `<span class="order-status-badge completed">شغّال</span> بيدفع ${escapeHtml(billingCycleLabel(state.cycleDays))} — آخر يوم ${escapeHtml(formatDisplayDateTime(state.cycleEndsAt))}`;
}

function paymentCodeStatus(code) {
  if (code.usedAt) return `<span class="order-status-badge completed">انكتب بالتطبيق</span> ${escapeHtml(formatDisplayDateTime(code.usedAt))}`;
  if (code.cancelledAt) return '<span class="order-status-badge cancelled">انلغى</span>';
  if (new Date(code.expiresAt) <= new Date()) return '<span class="order-status-badge cancelled">خلصت مدته</span>';
  return '<span class="order-status-badge pending">بيستنى يكتبه</span>';
}

document.getElementById('paymentDriverSearchBtn').addEventListener('click', () => searchPaymentDriver());
document.getElementById('paymentDriverSearchInput').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') searchPaymentDriver();
});

async function searchPaymentDriver(query) {
  const input = document.getElementById('paymentDriverSearchInput');
  const raw = String(query ?? input.value).trim();
  const container = document.getElementById('paymentDriverResult');
  if (!raw) {
    adminAlert('أدخل ID السائق.');
    return;
  }
  try {
    const res = await adminFetch(`/admin/payment-confirmation/driver?id=${encodeURIComponent(raw)}`);
    const data = await res.json();
    if (data.error) {
      delete container.dataset.driverId;
      container.innerHTML = `<div class="not-found">${escapeHtml(data.error)}</div>`;
      container.classList.add('show');
      return;
    }
    if (Array.isArray(data.matches)) {
      renderPaymentDriverMatches(container, data.matches, data.more);
      return;
    }
    renderPaymentDriver(data.driver);
  } catch (err) {
    container.innerHTML = '<div class="not-found">ما زبط البحث، جرّب كمان مرة</div>';
    container.classList.add('show');
  }
}

function renderPaymentDriverMatches(container, matches, more) {
  delete container.dataset.driverId;
  const rows = matches.map((account) => `<tr>
      <td><strong>${escapeHtml(account.fullName || 'مش محدد')}</strong>${verifiedBadge(account)}</td>
      <td>${escapeHtml(account.publicId || '')}</td>
      <td dir="ltr">${escapeHtml(account.phone || '')}</td>
      <td><button type="button" class="order-action-btn details" data-payment-driver="${escapeHtml(account.publicId || account.email || '')}"><i class="fas fa-eye"></i> اختيار</button></td>
    </tr>`).join('');
  container.innerHTML = `<div class="search-matches">
    <h4>${escapeHtml(matches.length)} سائقين بهالبحث — اختار السائق</h4>
    <table class="orders-table"><thead><tr><th>الاسم</th><th>ID</th><th>الجوال</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table>
    ${more ? '<p class="more-matches">توجد نتائج أخرى. اكتب الـ ID كاملاً.</p>' : ''}
  </div>`;
  container.classList.add('show');
  container.querySelectorAll('[data-payment-driver]').forEach((button) => {
    button.addEventListener('click', () => {
      document.getElementById('paymentDriverSearchInput').value = button.dataset.paymentDriver;
      searchPaymentDriver(button.dataset.paymentDriver);
    });
  });
}

function renderPaymentDriver(driver) {
  const container = document.getElementById('paymentDriverResult');
  container.dataset.driverId = driver._id;
  const due = Number(driver.commissionDue) || 0;
  const generated = paymentGeneratedCode
    && paymentGeneratedCode.driverId === driver._id
    && new Date(paymentGeneratedCode.expiresAt) > new Date()
    && driver.activeCode
    && new Date(driver.activeCode.expiresAt).getTime() === new Date(paymentGeneratedCode.expiresAt).getTime()
    ? paymentGeneratedCode
    : null;
  const codes = Array.isArray(driver.codes) ? driver.codes : [];
  const place = [driver.governorate, driver.area].filter(Boolean).join(' / ');

  container.innerHTML = `
    <h4 class="payment-driver-title">بيانات السائق</h4>
    <div class="row"><span class="label">ID السائق</span><span class="value">${escapeHtml(driver.publicId || '')}</span></div>
    <div class="row"><span class="label">الاسم الكامل</span><span class="value">${escapeHtml(driver.name)}${verifiedBadge(driver)}</span></div>
    <div class="row"><span class="label">رقم الجوال</span><span class="value" dir="ltr">${escapeHtml(driver.phone || '')}</span></div>
    <div class="row"><span class="label">الإيميل</span><span class="value" dir="ltr">${escapeHtml(driver.email || '')}</span></div>
    <div class="row"><span class="label">المحافظة / المدينة</span><span class="value">${escapeHtml(place || 'مش محدد')}</span></div>
    <div class="row"><span class="label">حالة الحساب</span><span class="value">${getStatusBadge(driver.status)}</span></div>
    <div class="row"><span class="label">موعد الدفع</span><span class="value">${billingStatusHtml(driver.billing)}</span></div>
    <div class="row"><span class="label">العمولة اللي عليه</span><span class="value"><strong>${shekels(due)}</strong></span></div>
    ${typeof codeLockPart === 'function' ? codeLockPart('driver', driver._id, driver.codeLock) : ''}
    ${driver.commissionPaidAt ? `<div class="row"><span class="label">آخر تأكيد دفع</span><span class="value">${escapeHtml(formatDisplayDateTime(driver.commissionPaidAt))}</span></div>` : ''}
    ${generated ? `
      <div class="payment-code-box" role="status">
        <span class="payment-code-label">رمز الدفع</span>
        <span class="payment-code-value" dir="ltr">${escapeHtml(generated.code)}</span>
        <span class="payment-code-meta">${generated.kind === 'partial' ? 'جزء من اللي عليه' : 'كل اللي عليه'} ${shekels(generated.amount)} — صالح حتى ${escapeHtml(formatDisplayDateTime(generated.expiresAt))}</span>
        <button type="button" class="action-btn change-password" id="paymentCodeCopy"><i class="fas fa-copy"></i> نسخ الرمز</button>
      </div>` : driver.activeCode ? `
      <div class="row"><span class="label">معه رمز لسا ما كتبه</span><span class="value">${driver.activeCode.kind === 'partial' ? 'دفعة جزئية ' : ''}بقيمة ${shekels(driver.activeCode.amount)}، صالح حتى ${escapeHtml(formatDisplayDateTime(driver.activeCode.expiresAt))}. ما بينعرض مرة ثانية. إذا ضاع اعمل رمز جديد.</span></div>` : ''}
    <div class="action-buttons">
      ${due > 0
        ? '<button type="button" class="action-btn pay-now" id="paymentCodeGenerate"><i class="fas fa-key"></i> اعمل رمز الدفع</button>'
        : '<button type="button" class="action-btn paid" disabled>ما عليه إشي</button>'}
    </div>
    ${codes.length > 0 ? `
      <div class="commissions-table-container">
        <h3>آخر رموز الدفع لهذا السائق</h3>
        <table class="commissions-table"><thead><tr><th>وقت ما انعمل</th><th>المبلغ</th><th>الحالة</th><th>كم انخصم من اللي عليه</th></tr></thead><tbody>
          ${codes.map((code) => `<tr><td>${escapeHtml(formatDisplayDateTime(code.createdAt))}</td><td>${shekels(code.amount)}${code.kind === 'partial' ? ' (جزئي)' : ''}</td><td>${paymentCodeStatus(code)}</td><td>${code.usedAt ? `${shekels(code.paidAmount)}` : '—'}</td></tr>`).join('')}
        </tbody></table>
      </div>` : ''}
  `;
  container.classList.add('show');

  const generate = document.getElementById('paymentCodeGenerate');
  if (generate) generate.addEventListener('click', () => openPaymentCodeWindow(driver._id));
  const copy = document.getElementById('paymentCodeCopy');
  if (copy && generated) {
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(generated.code);
        copy.innerHTML = '<i class="fas fa-check"></i> تم النسخ';
      } catch (_) {
        adminAlert(`الرمز: ${generated.code}`);
      }
    });
  }
}

// ------------------------------------------------
// "تأكيد الدفع" window (driver card and payment page): the code is for the
// amount the driver paid. Full payment: what is due now, filled in. Partial:
// a typed amount below it, and, for a frozen or notified driver, the days
// they get to pay the rest before the freeze comes back.
// ------------------------------------------------
const PAYMENT_PARTIAL_MAX_DAYS = 30;

function paymentDaysText(days) {
  const n = Number(days);
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومين';
  return `${n} ${n <= 10 ? 'أيام' : 'يوماً'}`;
}

async function openPaymentCodeWindow(driverId) {
  const modal = document.getElementById('listModal');
  const content = document.getElementById('listModalContent');
  document.getElementById('listModalTitle').textContent = 'سائق دفع؟ سجّلها';
  document.getElementById('listModalSub').textContent = 'رمز بيكتبه السائق بتطبيقه، وبينخصم المبلغ من اللي عليه';
  content.innerHTML = '<p class="loading">جاري التحميل...</p>';
  showPopup(modal);
  try {
    const res = await adminFetch(`/admin/payment-confirmation/${encodeURIComponent(driverId)}`);
    const data = await res.json();
    if (!res.ok || !data.driver) {
      content.innerHTML = `<p class="not-found">${escapeHtml(data.error || 'ما قدرنا نحمّل بيانات السائق.')}</p>`;
      return;
    }
    renderPaymentCodeWindow(data.driver);
  } catch (err) {
    content.innerHTML = '<p class="not-found">ما قدرنا نحمّل بيانات السائق.</p>';
  }
}

function renderPaymentCodeWindow(driver) {
  const content = document.getElementById('listModalContent');
  const due = Number(driver.commissionDue) || 0;
  const stage = driver.billing?.stage;
  const needsDays = stage === 'frozen' || stage === 'grace';
  const head = `
    <div class="row"><span class="label">السائق</span><span class="value">${escapeHtml(driver.name)} · ID ${escapeHtml(driver.publicId || '')}</span></div>
    <div class="row"><span class="label">اللي عليه هلأ</span><span class="value"><strong>${shekels(due)}</strong></span></div>
    <div class="row"><span class="label">موعد الدفع</span><span class="value">${billingStatusHtml(driver.billing)}</span></div>
    ${typeof codeLockPart === 'function' ? codeLockPart('driver', driver._id, driver.codeLock) : ''}`;
  if (due <= 0) {
    content.innerHTML = `<div class="payment-code-form">${head}<p class="not-found">ما على هالسائق إشي هلأ.</p></div>`;
    return;
  }
  content.innerHTML = `
    <form class="payment-code-form" id="paymentCodeForm" novalidate>
      ${head}
      ${driver.activeCode ? `<p class="payment-code-hint">معه رمز قبله بـ${shekels(driver.activeCode.amount)} لسا ما كتبه (بيشتغل لحد ${escapeHtml(formatDisplayDateTime(driver.activeCode.expiresAt))}). إذا عملت رمز جديد، القديم بيبطل يشتغل.</p>` : ''}
      <fieldset class="payment-kind">
        <legend data-help-part="payment-code-form">كم دفع؟</legend>
        <label class="checkbox-line"><input type="radio" name="paymentKind" value="full" checked> كل اللي عليه</label>
        <label class="checkbox-line"><input type="radio" name="paymentKind" value="partial"> جزء من اللي عليه</label>
      </fieldset>
      <div class="form-group">
        <label for="paymentCodeAmount">المبلغ اللي دفعه (₪)</label>
        <input id="paymentCodeAmount" type="text" data-number autocomplete="off" inputmode="decimal" min="0.01" step="0.01" dir="ltr" value="${escapeHtml(due.toFixed(2))}" readonly>
        <small id="paymentCodeAmountHint">«كل اللي عليه» يعني المبلغ كامل زي ما هو مكتوب فوق.</small>
      </div>
      ${needsDays ? `
      <div class="form-group" id="paymentCodeDaysGroup" hidden>
        <label for="paymentCodeDays">كم يوم بتعطيه ليدفع الباقي (1–${PAYMENT_PARTIAL_MAX_DAYS})</label>
        <input id="paymentCodeDays" type="text" data-number autocomplete="off" inputmode="numeric" min="1" max="${PAYMENT_PARTIAL_MAX_DAYS}" step="1" dir="ltr">
        <small>${stage === 'frozen' ? 'حسابه بيرجع يشتغل' : 'بيضل حسابه شغّال'} هالأيام من لما يكتب الرمز. وإذا خلصت وما دفع الباقي بيتجمّد.</small>
      </div>` : `
      <p class="payment-code-hint" id="paymentCodeDaysNote" hidden>حسابه شغّال وما عليه موعد قريب: الباقي بيضل عليه للموعد الجاي زي العادة.</p>`}
      <p class="form-error" id="paymentCodeError" role="alert"></p>
      <button type="submit" class="action-btn payment-code-submit"><i class="fas fa-key" aria-hidden="true"></i> اعمل الرمز</button>
      <div id="paymentCodeResult"></div>
    </form>`;

  const form = document.getElementById('paymentCodeForm');
  const amount = document.getElementById('paymentCodeAmount');
  const hint = document.getElementById('paymentCodeAmountHint');
  const days = document.getElementById('paymentCodeDays');
  const daysPart = document.getElementById('paymentCodeDaysGroup') || document.getElementById('paymentCodeDaysNote');
  const error = document.getElementById('paymentCodeError');
  const kind = () => form.querySelector('input[name="paymentKind"]:checked').value;
  const clearError = () => { error.textContent = ''; };

  form.querySelectorAll('input[name="paymentKind"]').forEach((radio) => radio.addEventListener('change', () => {
    clearError();
    if (kind() === 'full') {
      amount.value = due.toFixed(2);
      amount.readOnly = true;
      hint.textContent = '«كل اللي عليه» يعني المبلغ كامل زي ما هو مكتوب فوق.';
      daysPart.hidden = true;
    } else {
      amount.value = '';
      amount.readOnly = false;
      hint.textContent = `اكتب المبلغ اللي دفعه، أقل من ${shekels(due)}.`;
      daysPart.hidden = false;
      amount.focus();
    }
  }));
  amount.addEventListener('input', clearError);
  if (days) days.addEventListener('input', clearError);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const chosen = kind();
    const value = Number(amount.value);
    if (!amount.value || !Number.isFinite(value) || value <= 0) {
      error.textContent = 'اكتب المبلغ اللي دفعه السائق.';
      return;
    }
    if (Math.round(value * 100) > Math.round(due * 100)) {
      error.textContent = `المبلغ أكبر من اللي عليه (${shekels(due)}).`;
      return;
    }
    if (chosen === 'partial' && Math.round(value * 100) === Math.round(due * 100)) {
      error.textContent = 'هاد كل اللي عليه: اختار «كل اللي عليه».';
      return;
    }
    let graceDays = null;
    if (chosen === 'partial' && days) {
      graceDays = Number(days.value);
      if (!Number.isInteger(graceDays) || graceDays < 1 || graceDays > PAYMENT_PARTIAL_MAX_DAYS) {
        error.textContent = `اكتب كم يوم بتعطيه ليدفع الباقي، من 1 لـ ${PAYMENT_PARTIAL_MAX_DAYS}.`;
        return;
      }
    }
    const rest = Math.round((due - value) * 100) / 100;
    const message = chosen === 'full'
      ? `نعمل رمز بكل اللي عليه (${shekels(value)}) للسائق ${driver.name}؟`
      : `نعمل رمز بجزء من اللي عليه (${shekels(value)}) للسائق ${driver.name}؟ بيضل عليه ${shekels(rest)}${graceDays ? ` لازم يدفعها خلال ${paymentDaysText(graceDays)}` : ''}.`;
    if (await askOwnerFirst('driverCode', { targetId: driver._id, payKind: chosen, amount: value },
      `عمل رمز دفع للسائق ${driver.name} بـ${shekels(value)}.`)) return;
    if (!await adminConfirm(message)) return;
    try {
      const res = await adminFetch(`/admin/payment-confirmation/${encodeURIComponent(driver._id)}/code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: chosen, amount: value, graceDays }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        error.textContent = data.error || 'ما قدرنا نعمل الرمز. جرّب كمان مرة.';
        return;
      }
      paymentGeneratedCode = {
        driverId: driver._id,
        code: data.code,
        kind: data.kind,
        amount: data.amount,
        expiresAt: data.expiresAt,
      };
      showPaymentCodeResult(data);
      const paymentResult = document.getElementById('paymentDriverResult');
      if (paymentResult && paymentResult.dataset.driverId === driver._id) {
        searchPaymentDriver(driver.publicId || driver.email);
      }
    } catch (err) {
      error.textContent = 'ما قدرنا نعمل الرمز. جرّب كمان مرة.';
    }
  });
}

function showPaymentCodeResult(data) {
  const form = document.getElementById('paymentCodeForm');
  form.querySelectorAll('input, button[type="submit"]').forEach((element) => { element.disabled = true; });
  const result = document.getElementById('paymentCodeResult');
  const what = data.kind === 'partial'
    ? `جزء من اللي عليه ${shekels(data.amount)}، يبقى ${shekels(data.remaining)}${data.graceDays ? ` خلال ${paymentDaysText(data.graceDays)}` : ''}`
    : `كل اللي عليه ${shekels(data.amount)}`;
  result.innerHTML = `
    <div class="payment-code-box" role="status">
      <span class="payment-code-label">رمز الدفع</span>
      <span class="payment-code-value" dir="ltr">${escapeHtml(data.code)}</span>
      <span class="payment-code-meta">${escapeHtml(what)} — صالح حتى ${escapeHtml(formatDisplayDateTime(data.expiresAt))}</span>
      <button type="button" class="action-btn change-password" id="paymentWindowCopy"><i class="fas fa-copy" aria-hidden="true"></i> نسخ الرمز</button>
    </div>`;
  const copy = document.getElementById('paymentWindowCopy');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(data.code);
      copy.innerHTML = '<i class="fas fa-check" aria-hidden="true"></i> تم النسخ';
    } catch (_) {
      adminAlert(`الرمز: ${data.code}`);
    }
  });
}

/** Collection fields of the driver's edit form. */
function billingFormFields(billing) {
  const state = billing || {};
  const days = Number(state.cycleDays) || 30;
  const preset = BILLING_PRESET_DAYS.includes(days) ? String(days) : 'custom';
  const options = BILLING_PRESET_DAYS
    .map((value) => `<option value="${value}"${preset === String(value) ? ' selected' : ''}>${escapeHtml(billingCycleLabel(value))}</option>`)
    .join('');
  return `
    <div class="form-group full-width billing-settings">
      <label class="checkbox-line"><input id="inlineDriverBillingEnabled" type="checkbox"${state.enabled ? ' checked' : ''}> جمّده لحاله إذا ما دفع بالموعد</label>
      <small>بآخر 3 أيام من الشهر (أو المدة) بتوصله رسائل يدفع اللي عليه. وإذا بلّش الشهر الجديد وهو مش دافع، بيتجمّد حسابه لحد ما يدفع ويكتب رمز الدفع. الوضع هلأ: ${billingStatusHtml(state)}</small>
    </div>
    <div class="form-group"><label for="inlineDriverBillingPreset">كل كم بيدفع</label>
      <select id="inlineDriverBillingPreset">${options}<option value="custom"${preset === 'custom' ? ' selected' : ''}>مدة أخرى (بالأيام)</option></select>
    </div>
    <div class="form-group" id="inlineDriverBillingDaysGroup"${preset === 'custom' ? '' : ' hidden'}><label for="inlineDriverBillingDays">عدد الأيام (1–365)</label>
      <input id="inlineDriverBillingDays" type="text" data-number inputmode="numeric" dir="ltr" autocomplete="off" min="1" max="365" step="1" value="${escapeHtml(String(days))}">
    </div>
    <div class="form-group"><label for="inlineDriverPlan">كيف بيدفعلنا</label>
      <select id="inlineDriverPlan">
        <option value="per_order"${state.plan !== 'subscription' ? ' selected' : ''}>عمولة على كل طلب اكتمل (+ الضريبة)</option>
        <option value="subscription"${state.plan === 'subscription' ? ' selected' : ''}>اشتراك ثابت كل شهر</option>
      </select>
      ${state.pendingPlan ? '<small>السائق طلب يصير يدفع على كل طلب، من الشهر الجاي.</small>' : ''}
    </div>
    <input type="hidden" id="inlineDriverBillingOriginal" value="${escapeHtml(`${state.enabled ? 1 : 0}:${days}:${state.plan === 'subscription' ? 'subscription' : 'per_order'}`)}">`;
}

function readBillingFormFields() {
  const enabled = document.getElementById('inlineDriverBillingEnabled');
  if (!enabled) return null;
  const preset = document.getElementById('inlineDriverBillingPreset').value;
  const cycleDays = preset === 'custom'
    ? Number(document.getElementById('inlineDriverBillingDays').value)
    : Number(preset);
  const original = document.getElementById('inlineDriverBillingOriginal').value;
  const plan = document.getElementById('inlineDriverPlan')?.value || 'per_order';
  return {
    enabled: enabled.checked,
    cycleDays,
    plan,
    planChanged: !original.endsWith(`:${plan}`),
    changed: original !== `${enabled.checked ? 1 : 0}:${cycleDays}:${plan}`,
  };
}

function bindBillingFormFields() {
  const preset = document.getElementById('inlineDriverBillingPreset');
  if (!preset) return;
  preset.addEventListener('change', () => {
    document.getElementById('inlineDriverBillingDaysGroup').hidden = preset.value !== 'custom';
  });
}

// ================================================
// 7. البحث عن مستخدم
// ================================================
document.getElementById('userSearchBtn').addEventListener('click', searchUser);
document.getElementById('userSearchInput').addEventListener('keypress', e => { if (e.key === 'Enter') searchUser(); });

async function searchUser() {
  const input = document.getElementById('userSearchInput');
  const raw = input.value.trim();
  if (!raw) return adminAlert('اكتب ID الزبون أو رقم الجوال أو الإيميل أو الاسم');

  try {
    const res = await adminFetch(`/admin/users/search?id=${encodeURIComponent(raw)}`);
    const data = await res.json();
    if (data.error) {
      document.getElementById('userResult').innerHTML = `<div class="not-found">${escapeHtml(data.error)}</div>`;
      document.getElementById('userResult').classList.add('show');
      return;
    }
    if (Array.isArray(data.matches)) {
      renderAccountMatches(document.getElementById('userResult'), data.matches, data.more, 'customer');
      return;
    }
    renderUserResultFromDB(data.user);
  } catch (err) {
    document.getElementById('userResult').innerHTML = '<div class="not-found">ما زبط البحث، جرّب كمان مرة</div>';
    document.getElementById('userResult').classList.add('show');
  }
}

function renderUserResultFromDB(user) {
  const container = document.getElementById('userResult');
  const id = String(user._id);
  const orderCount = Number(user.orderCount ?? (user.orders ? user.orders.length : 0)) || 0;
  const reports = Number(user.profileStatus?.total) || 0;
  const rated = user.rating && user.rating.count > 0;
  const joined = user.joinDate && user.joinDate !== 'مش محدد' ? formatDisplayDate(user.joinDate) : '';

  container.innerHTML = accountPage({
    kind: 'user',
    id,
    header: accountHeader({
      name: user.name,
      badge: verifiedBadge(user),
      sub: `زبون · ID ${user.userId || ''}${joined ? ` · منذ ${joined}` : ''}`,
      chips: [accountStatusChip(user.status), accountVerifiedChip(user), emailStateChip(user.emailState)],
      phone: user.phone,
      email: user.email,
    }),
    quick: accountPageQuick('user', id, [
      accountActionButton('openEditUser', [id], 'تعديل البيانات', 'user-pen', 'edit'),
    ], user.phone),
    sections: [
      accountSummarySection([
        accountKpi('عدد الطلبات', escapeHtml(orderCount)),
        accountKpi('تقييم السائقين له', rated
          ? `${escapeHtml(user.rating.average)} <small>من 5 (${escapeHtml(user.rating.count)} تقييم)</small>`
          : '<small>ما في تقييمات بعد</small>'),
        accountKpi('شكاوى عليه', escapeHtml(reports), reports > 0 ? 'bad' : ''),
      ]),
      accountSupportPart(id),
      accountSection({
        key: 'orders',
        icon: 'list-check',
        title: 'الطلبات',
        fields: accountFields([
          ['عدد الطلبات', escapeHtml(orderCount)],
        ]),
        actions: [
          accountActionButton('viewUserOrdersViaDB', [id], 'كل طلباته', 'list-check'),
          accountActionButton('openAccountStatement', ['user', id], 'كشف حساب (إله وعليه)', 'file-invoice-dollar', 'statement'),
        ],
      }),
      accountSection({
        key: 'driverRatings',
        icon: 'star',
        title: 'تقييمات السائقين له',
        note: 'آخر 20 تقييم، وكل المخفي',
        fields: ratingRows('customer', id, user.ratings, 'لسا ما قيّمه أي سائق.'),
      }),
      profileReportsSection(user.profileStatus, 'user', id),
      typeof storeRefusalsSection === 'function' ? storeRefusalsSection(user) : '',
      accountInsuranceSection('user', id),
      typeof customerRefundsSection === 'function' ? customerRefundsSection(id, user.name || '') : '',
      accountDirectPart('user', id),
      accountSection({
        key: 'personal',
        icon: 'user',
        title: 'البيانات الشخصية',
        fields: accountFields([
          ['المحافظة', escapeHtml(user.governorate || 'مش محدد')],
          ['المدينة / القرية', escapeHtml(user.city || user.area || 'مش محدد')],
          ['تاريخ التسجيل', escapeHtml(joined || 'مش محدد')],
        ]),
        actions: [
          accountActionButton('openEditUser', [id], 'تعديل البيانات', 'user-pen', 'edit acct-phone-only'),
        ],
      }),
      accountChangesPart('user', id),
      accountAccessParts('user', id, user.name),
      accountSection({
        key: 'manage',
        icon: 'sliders',
        title: 'إدارة الحساب',
        fields: accountFields([
          ['العلامة الزرقا', user.accountVerified ? 'موجودة: بتبيّن جنب اسمه بالتطبيق' : 'مش موجودة'],
          ['حالة الحساب', getStatusBadge(user.status)],
          freezeReasonField(user),
        ].concat(freezeTimes(user))),
        actions: [
          accountVerifiedButton('user', user),
          accountActionButton('changeUserPassword', [id], 'غيّر كلمة السر', 'key', 'change-password'),
          emailConfirmButton(id, user.emailState),
          accountActivityButton(id, `الزبون ${user.name || ''} (${user.userId || ''})`),
          freezeEndAction('user', id, user),
          accountStatusButton('user', user),
        ],
      }),
      accountNotesSection('user', id),
      accountDevicesSection('user', id),
      accountDangerZone(accountActionButton('deleteUser', [id], 'حذف الزبون', 'trash', 'delete')),
    ],
  });
  accountPageLoaded(container);
}

// ================================================
// 8. الشات
// ================================================
let currentChatTarget = null;
let currentChatName = '';
let legacyChatPollTimer = null;

async function openChat(type, id) {
  currentChatTarget = { type, id };
  currentChatName = '';

  if (!supportSocket || !supportSocket.connected) {
    connectSupportSocket();
  }

  try {
    // A conversation opens on its newest messages (page 1).
    const res = await adminFetch(`/admin/chat/messages/${type}/${id}?page=1`);
    const data = await res.json();
    if (data.error) { adminAlert(data.error); return; }

    currentChatName = data.name || '';
    document.getElementById('chatTitle').textContent = `محادثة مع ${data.name}`;
    document.getElementById('chatSub').textContent = `مراسلة ${data.name} (${type === 'driver' ? 'سائق' : 'مستخدم'})`;
    renderChatMessages(data.messages, data.name, data);
    document.getElementById('chatModal').classList.add('show');
    document.getElementById('chatInput').value = '';
    document.getElementById('chatInput').focus();
    startLegacyChatPolling();
  } catch (err) {
    adminAlert('ما قدرنا نفتح المحادثة');
  }
}

function startLegacyChatPolling() {
  if (legacyChatPollTimer) clearInterval(legacyChatPollTimer);
  legacyChatPollTimer = setInterval(refreshLegacyChat, 10000);
}

function stopLegacyChatPolling() {
  if (legacyChatPollTimer) {
    clearInterval(legacyChatPollTimer);
    legacyChatPollTimer = null;
  }
}

// Reloads the open conversation on [page] (default: the page on screen).
async function refreshLegacyChat(page) {
  if (
    !currentChatTarget
    || !document.getElementById('chatModal').classList.contains('show')
  ) {
    return;
  }

  try {
    const res = await adminFetch(
      `/admin/chat/messages/${currentChatTarget.type}/${currentChatTarget.id}?page=${listPageToLoad('chat', page)}`,
    );
    const data = await res.json();
    if (data.error) return;
    if (listPagePastEnd(data, data.messages || [])) {
      await refreshLegacyChat(data.pages);
      return;
    }
    currentChatName = data.name || currentChatName;
    renderChatMessages(data.messages, currentChatName, data);
  } catch (err) {
    console.error('Refresh chat:', err);
  }
}

function renderChatMessages(messages, name, paging = null) {
  const container = document.getElementById('chatMessages');
  if (paging) rememberListPage('chat', paging);
  container.innerHTML = '';
  if (!messages || messages.length === 0) {
    container.innerHTML = '<div class="chat-empty">ما في رسائل بعد. ابدأ المحادثة!</div>';
    return;
  }
  messages.forEach(msg => {
    const div = document.createElement('div');
    div.className = `chat-msg ${msg.sender === 'admin' ? 'admin' : 'other'}`;
    const signed = msg.kind === 'auto' ? SUPPORT_AUTO_NAME : msg.sender === 'admin' ? supportSignatureText(msg.signature) : '';
    const senderName = msg.sender === 'admin' ? (signed || 'المدير') : (name || 'الطرف الآخر');
    const words = msg.imageId ? `${escapeHtml(msg.caption || '')}${supportPictureHtml(msg)}` : escapeHtml(msg.text);
    div.innerHTML = `<div class="sender-name">${escapeHtml(senderName)}</div>${words}<span class="time">${escapeHtml(msg.at ? formatDisplayDateTime(msg.at) : msg.time)}</span>`;
    container.appendChild(div);
  });
  // Older and newer messages, above the conversation (only when it is long).
  const pagerHtml = paging ? listPagerHtml('chat', paging, { labels: LIST_PAGER_LABELS.chat, onlyWhenSeveral: true }) : '';
  if (pagerHtml) {
    const pager = document.createElement('div');
    pager.className = 'chat-pager';
    pager.innerHTML = pagerHtml;
    container.prepend(pager);
  }
  container.scrollTop = container.scrollHeight;
}

async function sendChatMessage() {
  const input = document.getElementById('chatInput');
  const text = input.value.trim();
  if (!text) { adminAlert('اكتب الرسالة أول.'); return; }
  if (!currentChatTarget) { adminAlert('ما في محادثة مفتوحة!'); return; }

  try {
    const res = await adminFetch(`/admin/chat/send/${currentChatTarget.type}/${currentChatTarget.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    const data = await res.json();
    if (data.success) {
      currentChatName = data.name || currentChatName;
      // The answer holds the newest page, with the message just sent.
      renderChatMessages(data.messages, currentChatName, data);
      input.value = '';
    } else {
      adminAlert(data.message);
    }
  } catch (err) {
    adminAlert('ما قدرنا نبعت الرسالة');
  }
}

function closeChat() {
  document.getElementById('chatModal').classList.remove('show');
  currentChatTarget = null;
  currentChatName = '';
  stopLegacyChatPolling();
}

document.getElementById('chatInput').addEventListener('keypress', function (e) {
  if (e.key === 'Enter') sendChatMessage();
});

// ================================================
// 9. لوحة القيادة - تحميل الإحصائيات
// ================================================
// الرئيسية: one big circle of the accounts (the owner, 2026-12-21): stores
// blue, drivers yellow, customers green, the total inside. A kind the stats
// leave out (this account may not see it) stays out of the circle too.
function renderHomeCircle(data) {
  const circle = document.getElementById('homeCircle');
  if (!circle) return;
  const kinds = [
    { kind: 'stores', key: 'totalStores', id: 'homeCircleStores', name: 'المتاجر' },
    { kind: 'drivers', key: 'totalDrivers', id: 'homeCircleDrivers', name: 'السائقين' },
    { kind: 'users', key: 'totalUsers', id: 'homeCircleUsers', name: 'الزبائن' },
  ].map((item) => ({ ...item, shown: data && Number.isFinite(Number(data[item.key])), count: Math.max(0, Number(data?.[item.key]) || 0) }));
  const total = kinds.reduce((sum, item) => sum + (item.shown ? item.count : 0), 0);
  let at = 0;
  for (const item of kinds) {
    const button = document.querySelector(`.home-circle-item[data-home-kind="${item.kind}"]`);
    if (button) button.hidden = !item.shown;
    const number = document.getElementById(item.id);
    if (number) number.textContent = item.count.toLocaleString('en-US');
    at += item.shown && total > 0 ? (item.count / total) * 360 : 0;
    circle.style.setProperty(`--home-${item.kind}-end`, `${at.toFixed(2)}deg`);
  }
  circle.classList.toggle('home-circle-empty', total === 0);
  document.getElementById('homeCircleTotal').textContent = total.toLocaleString('en-US');
  circle.setAttribute('aria-label', kinds.filter((item) => item.shown).map((item) => `${item.name} ${item.count}`).join('، ') || 'الحسابات');
  const note = document.getElementById('homeCircleNote');
  if (note) {
    note.hidden = kinds.some((item) => item.shown);
    note.textContent = 'أرقام الحسابات مش مسموحة لحسابك.';
  }
}

/** How many drivers, customers and stores, beside their names in «الحسابات». */
function showAccountTotals(data) {
  const totals = { drivers: data.totalDrivers, users: data.totalUsers, stores: data.totalStores };
  document.querySelectorAll('.subject-tab-total[data-total]').forEach((element) => {
    const total = totals[element.dataset.total];
    element.textContent = Number.isFinite(total) ? total.toLocaleString('en-US') : '';
  });
}

/**
 * [live]: a page opening or a live notice, which share one answer for up to
 * 45 seconds (services/dashboardStats.js); after an action here the figures
 * are read again.
 */
async function loadDashboardStats({ live = false } = {}) {
  if (adminAccountRestricted()) return;
  try {
    const res = await adminFetch(live ? '/admin/api/stats' : '/admin/api/stats?fresh=1');
    const data = await res.json();
    if (!res.ok) throw new Error(`Stats failed with HTTP ${res.status}`);
    dashboardStatsShown = true;
    showDashboardStatsProblem(false);
    renderHomeCircle(data);
    showAccountTotals(data);
    // A part this account may not see is missing from the answer.
    ['totalDrivers', 'activeDrivers', 'inactiveDrivers', 'totalUsers', 'activeUsers', 'inactiveUsers'].forEach((key) => {
      document.getElementById(key).textContent = Number(data[key]) || 0;
    });
    // The stores' row (only for an account that may see the stores).
    ['totalStores', 'openStores', 'closedStores'].forEach((key) => {
      const element = document.getElementById(key);
      if (element) element.textContent = Number(data[key]) || 0;
    });
    // The accounts on each kind of phone (only to show).
    const phoneUsers = data.phoneUsers || {};
    document.getElementById('androidUsers').textContent = Number(phoneUsers.android) || 0;
    document.getElementById('iosUsers').textContent = Number(phoneUsers.ios) || 0;
    document.getElementById('webUsers').textContent = Number(phoneUsers.web) || 0;
    const orderCounts = data.orderTypeCounts || {};
    const productOrders = orderCounts.product || {};
    const peopleOrders = orderCounts.people || {};
    const goodsOrders = orderCounts.goods || {};
    document.getElementById('prodAccepted').textContent = productOrders.accepted || 0;
    document.getElementById('prodNotAccepted').textContent =
      productOrders.notAccepted || 0;
    document.getElementById('passAccepted').textContent = peopleOrders.accepted || 0;
    document.getElementById('passNotAccepted').textContent =
      peopleOrders.notAccepted || 0;
    document.getElementById('cargoAccepted').textContent = goodsOrders.accepted || 0;
    document.getElementById('cargoNotAccepted').textContent =
      goodsOrders.notAccepted || 0;
    document.getElementById('totalCommission').textContent = shekels(data.totalCommission);
    const monthCommissionEl = document.getElementById('monthCommission');
    if (monthCommissionEl) monthCommissionEl.textContent = shekels(data.monthCommission);
    const commissionDate = data.commissionDate || {};
    const todayDateEl = document.getElementById('commissionTodayDate');
    if (todayDateEl && commissionDate.year) {
      todayDateEl.textContent = commissionDayLabel(commissionDate);
    }
    const monthLabelEl = document.getElementById('commissionMonthLabel');
    if (monthLabelEl && commissionDate.year) {
      monthLabelEl.textContent = commissionMonthLabel(commissionDate);
    }
    document.getElementById('pendingDrivers').textContent = Number(data.pendingDrivers) || 0;
    document.getElementById('pendingAmount').textContent = shekels(data.pendingAmount);

    const driverBadge = document.getElementById('driverReportsBadge');
    if (data.driverReportsPending > 0) { driverBadge.textContent = data.driverReportsPending; setInlineDisplay(driverBadge, true); }
    else { setInlineDisplay(driverBadge, false); }

    const userBadge = document.getElementById('userReportsBadge');
    if (data.userReportsPending > 0) { userBadge.textContent = data.userReportsPending; setInlineDisplay(userBadge, true); }
    else { setInlineDisplay(userBadge, false); }

    const storeReportsBadge = document.getElementById('storeReportsBadge');
    if (storeReportsBadge) setInlineDisplay(storeReportsBadge, data.storeReportsPending > 0);
    if (storeReportsBadge && data.storeReportsPending > 0) storeReportsBadge.textContent = data.storeReportsPending;

    const feedbackBadge = document.getElementById('feedbackBadge');
    if (feedbackBadge) {
      const newFeedback = Number(data.feedbackNew) || 0;
      feedbackBadge.textContent = newFeedback;
      setInlineDisplay(feedbackBadge, newFeedback > 0);
    }

    const deletionBadge = document.getElementById('deletionRequestsBadge');
    if (deletionBadge) {
      const pendingDeletions = Number(data.deletionRequestsPending) || 0;
      deletionBadge.textContent = pendingDeletions;
      setInlineDisplay(deletionBadge, pendingDeletions > 0);
    }

    // Orders taken by a driver that have taken too long ("طوّلت").
    const overdueBadge = document.getElementById('overdueOrdersBadge');
    if (overdueBadge) {
      const overdue = Number(data.overdueOrders) || 0;
      overdueBadge.textContent = overdue;
      setInlineDisplay(overdueBadge, overdue > 0);
    }

    // Load pending provider count
    if (adminCan('registrations.view')) {
      try {
        const pendingRes = await adminFetch('/admin/drivers/pending');
        const pendingData = await pendingRes.json();
        const pendingCount = Array.isArray(pendingData) ? pendingData.length : 0;
        const pendingBadge = document.getElementById('pendingBadge');
        pendingBadge.textContent = pendingCount;
        setInlineDisplay(pendingBadge, pendingCount > 0);
      } catch (_) {}
    }
    await refreshStoreRequestsBadge();
    await refreshStoreChangesBadge();
    await refreshDriverWaitingBadges();
    await refreshStoreImagesBadge();
    adminAlertsReady('stats');

    if (!adminCan('dashboard.money')) return;
    const topRes = await adminFetch('/admin/api/top-driver');
    const topData = await topRes.json();
    if (!topRes.ok) throw new Error(`Top driver failed with HTTP ${topRes.status}`);
    document.getElementById('topDriver').textContent = topData.name;
    document.getElementById('topDriverEarn').textContent = shekels(topData.earnings);
  } catch (err) {
    adminAlertsReady('stats');
    console.error('Error loading stats:', err);
    showDashboardStatsProblem(true);
  }
}

// The figures as they last came. A server problem never looks like zero, nor
// like something this account may not see (2026-12-23).
let dashboardStatsShown = false;
const DASHBOARD_FIGURES = Object.freeze([
  'totalDrivers', 'activeDrivers', 'inactiveDrivers', 'totalUsers', 'activeUsers', 'inactiveUsers',
  'totalStores', 'openStores', 'closedStores', 'androidUsers', 'iosUsers', 'webUsers',
  'prodAccepted', 'prodNotAccepted', 'passAccepted', 'passNotAccepted', 'cargoAccepted', 'cargoNotAccepted',
  'totalCommission', 'monthCommission', 'pendingDrivers', 'pendingAmount', 'topDriverEarn',
  'homeCircleTotal', 'homeCircleStores', 'homeCircleDrivers', 'homeCircleUsers',
]);

function showDashboardStatsProblem(failed) {
  const text = dashboardStatsShown
    ? 'ما قدرنا نحدّث الأرقام هلّق. اللي قدامك آخر أرقام وصلت.'
    : 'ما قدرنا نحمّل الأرقام هلّق. حدّث الصفحة أو جرّب كمان شوي.';
  const note = document.getElementById('dashStatsProblem');
  if (note) {
    note.hidden = !failed;
    note.textContent = failed ? text : '';
  }
  if (!failed) return;
  const home = document.getElementById('homeCircleNote');
  if (home) {
    home.hidden = false;
    home.textContent = text;
  }
  if (dashboardStatsShown) return;
  DASHBOARD_FIGURES.forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.textContent = '—';
  });
}

// ================================================
// «بتستناك هلأ» on the home page: everything waiting for an admin's action, by
// kind as on the home page cards (same definitions, server side in
// services/adminAttention.js). The server sends only the kinds this
// account may see, each with its count and newest items.
// ================================================
const FOLLOW_UP_GROUPS = Object.freeze({
  registrations: { title: 'سائقين جداد', hint: 'بيستنوا تقبلهم أو ترفضهم', icon: 'fa-user-clock', tone: 'tone-warning', page: 'pending-providers' },
  support: { title: 'محادثات الدعم', hint: 'رسائل لسا ما حدا قرأها', icon: 'fa-comments', tone: 'tone-primary', page: 'support-chat' },
  'driver-reports': { title: 'شكاوى على سائقين', hint: 'لسا ما انحلّت', icon: 'fa-flag', tone: 'tone-danger', page: 'driver-reports', reportType: 'driver' },
  'user-reports': { title: 'شكاوى على زبائن', hint: 'لسا ما انحلّت', icon: 'fa-flag', tone: 'tone-danger', page: 'user-reports', reportType: 'user' },
  'deletion-requests': { title: 'طلبات حذف الحساب', hint: 'شوف شو عليه قبل ما توافق', icon: 'fa-user-slash', tone: 'tone-warning', page: 'deletion-requests' },
  'staff-activity': { title: 'حركات الموظفين الجديدة', hint: 'لسا ما شفتها بسجل الحركات', icon: 'fa-clock-rotate-left', tone: 'tone-primary', page: 'staff-activity' },
  'staff-requests': { title: 'طلبات الموظفين', hint: 'موظف بده موافقتك على إشي', icon: 'fa-hand', tone: 'tone-warning', page: 'staff-requests' },
  feedback: { title: 'الاقتراحات الجديدة', hint: 'لسا ما شفتوها', icon: 'fa-lightbulb', tone: 'tone-gold', page: 'feedback' },
  'overdue-orders': { title: 'طلبات متأخرة', hint: 'مع سائق وصار لهم أكثر من الوقت العادي، أو سُلّمت بدون رمز والزبون ما أكّد', icon: 'fa-hourglass-half', tone: 'tone-danger', page: 'orders', orderStatus: 'overdue' },
  'store-requests': { title: 'متاجر جديدة', hint: 'بيستنوا تقبلهم أو ترفضهم', icon: 'fa-store', tone: 'tone-warning', page: 'store-requests' },
  'store-changes': { title: 'متاجر بدها تعدّل بياناتها', hint: 'متاجر طلبت تغيير اسمها أو عنوانها أو غيرها', icon: 'fa-envelope-open-text', tone: 'tone-warning', page: 'store-changes' },
  'driver-changes': { title: 'سائقين غيّروا اسمهم أو رقمهم', hint: 'سائق بدّه يغيّر اسمه، أو غيّر رقم تلفونه', icon: 'fa-signature', tone: 'tone-warning', page: 'driver-changes' },
  'driver-licences': { title: 'رخص خلصت أو قرّبت', hint: 'خلصت أو بتخلص خلال شهر', icon: 'fa-id-card', tone: 'tone-warning', page: 'driver-licences' },
  'driver-paper-reviews': { title: 'وثائق بتستنى موافقتك', hint: 'سائق اختار مركبته وبعت وثائقها: قارن، واقبل أو ارفض', icon: 'fa-list-check', tone: 'tone-warning', page: 'driver-paper-reviews' },
  'store-reports': { title: 'شكاوى على متاجر', hint: 'لسا ما انحلّت', icon: 'fa-flag', tone: 'tone-danger', page: 'store-reports', reportType: 'store' },
  'insurance-cases': { title: 'طلبات ما استلمها الزبون', hint: 'قرّر: دين على الزبون، ولا نسامحه', icon: 'fa-shield-alt', tone: 'tone-warning', page: 'insurance-cases' },
  'broadcasts-missed': { title: 'رسائل إلها موعد وما انبعتت', hint: 'كان إلها موعد وما انبعتت: اختر لها وقت جديد أو ألغيها', icon: 'fa-clock', tone: 'tone-danger', page: 'broadcast-users' },
});

/** A small action button on a waiting item (قبول، رفض…). */
function followUpQuickButton(action, args, label, tone) {
  const argAttributes = args.map((arg, index) => ` data-admin-arg-${index + 1}="${escapeHtml(String(arg))}"`).join('');
  return `<button type="button" class="follow-up-quick ${escapeHtml(tone)}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${escapeHtml(action)}" data-admin-arg-count="${args.length}"${argAttributes}>${escapeHtml(label)}</button>`;
}

/** The button that opens one waiting item where it can be handled. */
function followUpItemAction(key, item) {
  const group = FOLLOW_UP_GROUPS[key];
  // Decided right here, no page to go to (the owner, 2026-12-18).
  if (key === 'registrations') {
    // His vehicle's papers are accepted with it: they are one press away.
    const look = item.papers ? followUpQuickButton('viewPendingProviderDocuments', [item.id, item.title || ''], 'شوف وثائقه', '') : '';
    return `<span class="follow-up-quick-row">${look}${followUpQuickButton('approveProvider', item.papers ? [item.id, 'papers'] : [item.id], 'قبول', 'ok')}${followUpQuickButton('rejectProvider', [item.id], 'رفض', 'no')}</span>`;
  }
  if (key === 'store-requests') {
    return `<span class="follow-up-quick-row">${followUpQuickButton('approveStoreRequest', [item.id], 'قبول', 'ok')}${followUpQuickButton('rejectStoreRequest', [item.id], 'رفض', 'no')}</span>`;
  }
  let action = '';
  let args = [];
  if (group.reportType) {
    action = 'viewReportDetail';
    args = [group.reportType, item.id];
  } else if (key === 'support') {
    action = 'openFollowUpChat';
    args = [item.id, item.title || '', item.publicId || '', item.role || ''];
  } else if (key === 'overdue-orders') {
    action = 'openOrderDetails';
    args = [item.id];
  } else if (key === 'store-changes') {
    action = 'approveStoreChange';
    args = [item.storeId];
  } else if (key === 'driver-changes' || key === 'driver-licences') {
    action = 'selectDriverFromList';
    args = [item.driverId];
  } else if (key === 'driver-paper-reviews') {
    action = 'reviewDriverPapers';
    args = [item.driverId];
  } else if (key === 'insurance-cases' && item.storeOrderId) {
    // «بوصّلها أنا»: no delivery to open, only the store's order.
    return `<button type="button" class="follow-up-open" data-open-store-order="${escapeHtml(item.storeOrderId)}">فتح</button>`;
  } else if (key === 'insurance-cases') {
    action = 'openOrderDetails';
    args = [item.orderId];
  } else if (key === 'broadcasts-missed') {
    action = 'openMissedBroadcast';
    args = [item.target];
  }
  if (!action) return '';
  const argAttributes = args.map((arg, index) => ` data-admin-arg-${index + 1}="${escapeHtml(String(arg))}"`).join('');
  const label = key === 'support' ? 'رد' : (['store-changes', 'driver-paper-reviews'].includes(key) ? 'راجع' : 'فتح');
  return `<button type="button" class="follow-up-open" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${escapeHtml(action)}" data-admin-arg-count="${args.length}"${argAttributes}>${label}</button>`;
}

function followUpGroupHtml(group) {
  const config = FOLLOW_UP_GROUPS[group.key];
  if (!config) return '';
  const count = Math.max(0, Number(group.count) || 0);
  const items = Array.isArray(group.items) ? group.items : [];
  const list = items.length
    ? `<ul class="follow-up-items">${items.map((item) => `<li>
        <span class="follow-up-icon" aria-hidden="true"><i class="fas ${escapeHtml(config.icon)}"></i></span>
        <div class="follow-up-item-text"><strong>${escapeHtml(item.title || '')}</strong><small>${escapeHtml([item.detail || '', item.at ? formatDisplayDateTime(item.at) : ''].filter(Boolean).join(' · '))}</small></div>
        ${followUpItemAction(group.key, item)}
      </li>`).join('')}</ul>`
    : '<p class="follow-up-empty">ما في إشي بيستناك هون هلأ.</p>';
  return `<section class="follow-up-group ${escapeHtml(config.tone)}" aria-labelledby="followUp-${escapeHtml(group.key)}">
    <header class="follow-up-head">
      <h3 id="followUp-${escapeHtml(group.key)}" title="${escapeHtml(group.hint || config.hint)}">${escapeHtml(config.title)} <span class="follow-up-count">${escapeHtml(String(count))}</span></h3>
      <button type="button" class="follow-up-all" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openFollowUpList" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(group.key)}">${count > items.length ? `شوف كل الـ${escapeHtml(String(count))}` : 'القائمة'} <i class="fas fa-chevron-left" aria-hidden="true"></i></button>
    </header>
    ${list}
  </section>`;
}

async function loadFollowUp() {
  const container = document.getElementById('followUpContent');
  const summary = document.getElementById('followUpSummary');
  if (!container || !summary) return;
  try {
    const res = await adminFetch('/admin/api/attention');
    const data = await res.json();
    const groups = Array.isArray(data.groups) ? data.groups.filter((group) => FOLLOW_UP_GROUPS[group.key]) : [];
    const badge = document.getElementById('homeWaitingCount');
    const total = Number(data.total) || 0;
    if (badge) {
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.hidden = total === 0;
    }
    summary.hidden = groups.length > 0;
    if (groups.length === 0) {
      summary.textContent = 'ما في إشي بيستنّى من اللي مسموح لحسابك.';
      container.innerHTML = '';
      return;
    }
    // Only the kinds with something waiting (the owner, 2026-12-21: empty
    // boxes are no use).
    container.innerHTML = groups.filter((group) => Number(group.count) > 0).map(followUpGroupHtml).join('')
      || '<p class="follow-up-all-clear"><i class="fas fa-circle-check" aria-hidden="true"></i> كل الشغل ماشي، ما في إشي بستناك هلأ.</p>';
  } catch (err) {
    summary.hidden = false;
    summary.textContent = 'ما قدرنا نجيب اللي بيستناك.';
  }
}

/** Opens the full list of one kind (the suggestions page shows the new ones). */
function openFollowUpList(key) {
  const config = FOLLOW_UP_GROUPS[key];
  if (!config) return;
  if (key === 'feedback') {
    const status = document.getElementById('feedbackStatusFilter');
    const role = document.getElementById('feedbackRoleFilter');
    const implemented = document.getElementById('feedbackImplementedFilter');
    if (status) status.value = 'new';
    if (role) role.value = '';
    if (implemented) implemented.value = '';
    listPageState.feedback = 1;
  }
  if (config.orderStatus) showOrdersWithStatus(config.orderStatus);
  navigateTo(config.page);
}

/** The orders list filtered to one status ("overdue": طوّلت), first page. */
function showOrdersWithStatus(status) {
  const filter = document.getElementById('orderStatusFilter');
  if (filter) filter.value = status;
  listPageState.orders = 1;
}

/** Opens one support conversation in the support page. */
function openFollowUpChat(userId, userName, userPublicId, role) {
  navigateTo('support-chat');
  // Waiting conversations are in the open ones, not the archive.
  if (supportChatView !== 'open') showSupportChatView('open');
  const label = supportRoleLabel(role);
  openSupportChat(String(userId || ''), userName || '', userPublicId || '', label);
}

// ================================================
// 10. العمولات
// ================================================
async function loadCommissionSettings() {
  try {
    const res = await adminFetch('/admin/api/commission-settings');
    if (!res.ok) return;
    const data = await res.json();
    const valueEl = document.getElementById('commissionValue');
    const vatEl = document.getElementById('commissionVatPercent');
    if (!valueEl || !vatEl) return;
    // A percent saved before 2026-12-18 shows empty: a fixed amount is due.
    valueEl.value = data.type === 'percent' ? '' : data.value;
    vatEl.value = data.vatPercent;
    const message = document.getElementById('commissionSettingsMessage');
    if (message) {
      message.textContent = '';
      message.className = 'settings-message';
    }
  } catch (err) {
    console.error('Error loading commission settings:', err);
  }
}

async function saveCommissionSettings(event) {
  event.preventDefault();
  const valueEl = document.getElementById('commissionValue');
  const vatEl = document.getElementById('commissionVatPercent');
  const message = document.getElementById('commissionSettingsMessage');
  if (!valueEl || !vatEl || !message) return;

  const value = Number(valueEl.value);
  const vatPercent = Number(vatEl.value);

  if (String(valueEl.value).trim() === '' || !Number.isFinite(value) || value < 0) {
    message.textContent = 'اكتب مبلغ العمولة بالأرقام، مثلاً 1.50.';
    message.className = 'settings-message error';
    return;
  }
  if (String(vatEl.value).trim() === '' || !Number.isFinite(vatPercent) || vatPercent < 0 || vatPercent > 100) {
    message.textContent = 'أدخل نسبة ضريبة القيمة المضافة من 0 إلى 100.';
    message.className = 'settings-message error';
    return;
  }

  try {
    const res = await adminFetch('/admin/api/commission-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'fixed', value, vatPercent }),
    });
    const data = await res.json();

    if (!res.ok || !data.success) {
      message.textContent = data.message || 'ما قدرنا نحفظ إعدادات العمولة.';
      message.className = 'settings-message error';
      return;
    }

    valueEl.value = data.config.value;
    vatEl.value = data.config.vatPercent;
    message.textContent = 'انحفظت العمولة.';
    message.className = 'settings-message success';
  } catch (err) {
    message.textContent = 'ما قدرنا نحفظ إعدادات العمولة.';
    message.className = 'settings-message error';
  }
}

const commissionSettingsForm = document.getElementById('commissionSettingsForm');
if (commissionSettingsForm) {
  commissionSettingsForm.addEventListener('submit', saveCommissionSettings);
}

// ---- Commission plans: the monthly subscription (the VAT is with the
// per-order commission above) ----
async function loadCommissionPlanSettings() {
  const amountEl = document.getElementById('planSubscriptionAmount');
  if (!amountEl) return;
  try {
    const res = await adminFetch('/admin/api/commission-plan-settings');
    if (!res.ok) return;
    const data = await res.json();
    amountEl.value = data.subscriptionAmount;
    const message = document.getElementById('commissionPlanSettingsMessage');
    if (message) {
      message.textContent = '';
      message.className = 'settings-message';
    }
  } catch (err) {
    console.error('Error loading commission plan settings:', err);
  }
}

async function saveCommissionPlanSettings(event) {
  event.preventDefault();
  const amountEl = document.getElementById('planSubscriptionAmount');
  const message = document.getElementById('commissionPlanSettingsMessage');
  if (!amountEl || !message) return;
  try {
    const res = await adminFetch('/admin/api/commission-plan-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscriptionAmount: Number(amountEl.value),
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      message.textContent = data.message || 'ما قدرنا نحفظ السعر. جرّب كمان مرة.';
      message.className = 'settings-message error';
      return;
    }
    amountEl.value = data.settings.subscriptionAmount;
    message.textContent = 'تم حفظ الاشتراك الشهري.';
    message.className = 'settings-message success';
  } catch (err) {
    message.textContent = 'ما قدرنا نحفظ السعر. جرّب كمان مرة.';
    message.className = 'settings-message error';
  }
}

const commissionPlanSettingsForm = document.getElementById('commissionPlanSettingsForm');
if (commissionPlanSettingsForm) {
  commissionPlanSettingsForm.addEventListener('submit', saveCommissionPlanSettings);
}

// ---- The company's tax details on every invoice ----
const COMPANY_DETAIL_FIELDS = [
  ['companyName', 'name'],
  ['companyDealerNumber', 'dealerNumber'],
  ['companyAddress', 'address'],
  ['companyPhone', 'phone'],
  ['companyNote', 'note'],
];

function fillCompanyDetails(details) {
  COMPANY_DETAIL_FIELDS.forEach(([id, key]) => {
    const input = document.getElementById(id);
    if (input) input.value = (details && details[key]) || '';
  });
  const logo = document.getElementById('companyShowLogo');
  if (logo) logo.checked = details?.showLogo === true;
}

async function loadCompanyDetails() {
  const message = document.getElementById('companyDetailsMessage');
  if (!document.getElementById('companyDetailsForm')) return;
  try {
    const res = await adminFetch('/admin/api/company-details');
    if (!res.ok) return;
    const data = await res.json();
    fillCompanyDetails(data.details);
    if (message) {
      message.textContent = '';
      message.className = 'settings-message';
    }
  } catch (err) {
    console.error('Error loading company details:', err);
  }
}

async function saveCompanyDetails(event) {
  event.preventDefault();
  const message = document.getElementById('companyDetailsMessage');
  if (!message) return;
  const body = {};
  COMPANY_DETAIL_FIELDS.forEach(([id]) => {
    const input = document.getElementById(id);
    body[id] = input ? input.value.trim() : '';
  });
  body.companyShowLogo = document.getElementById('companyShowLogo')?.checked === true;
  try {
    const res = await adminFetch('/admin/api/company-details', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      message.textContent = data.message || 'ما قدرنا نحفظ بيانات الشركة.';
      message.className = 'settings-message error';
      const field = data.field && document.getElementById(data.field);
      if (field) field.focus();
      return;
    }
    fillCompanyDetails(data.details);
    message.textContent = 'تم حفظ بيانات الشركة على الفواتير.';
    message.className = 'settings-message success';
  } catch (err) {
    message.textContent = 'ما قدرنا نحفظ بيانات الشركة.';
    message.className = 'settings-message error';
  }
}

const companyDetailsForm = document.getElementById('companyDetailsForm');
if (companyDetailsForm) {
  companyDetailsForm.addEventListener('submit', saveCompanyDetails);
}

function renderTimeFormatSettings() {
  const select = document.getElementById('timeFormatSelect');
  const preview = document.getElementById('timeFormatPreview');
  if (select) select.value = adminTimeFormat;
  if (preview) preview.textContent = `الوقت الآن في فلسطين: ${formatDisplayTime(new Date())}`;
}

async function saveTimeFormat(event) {
  event.preventDefault();
  const select = document.getElementById('timeFormatSelect');
  const message = document.getElementById('timeFormatMessage');
  if (!select || !message) return;
  try {
    const res = await adminFetch('/admin/api/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeFormat: select.value }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      message.textContent = data.message || 'ما قدرنا نحفظ الإعداد.';
      message.className = 'settings-message error';
      return;
    }
    adminTimeFormat = data.timeFormat === '24h' ? '24h' : '12h';
    renderTimeFormatSettings();
    updateClocks();
    message.textContent = adminTimeFormat === '24h'
      ? 'تم. تظهر الأوقات بنظام 24 ساعة.'
      : 'تم. تظهر الأوقات بنظام 12 ساعة مع AM و PM.';
    message.className = 'settings-message success';
  } catch (err) {
    message.textContent = 'ما قدرنا نحفظ الإعداد.';
    message.className = 'settings-message error';
  }
}

document.getElementById('timeFormatForm')?.addEventListener('submit', saveTimeFormat);
renderTimeFormatSettings();


// ---- Privacy policy and terms of use ----
// The editor always opens with the saved text; the admin edits it, or
// clears it and writes a new one, then saves. Unsaved edits are never
// replaced when the settings page is opened again.
const LEGAL_KEYS = ['privacy', 'terms'];

function legalElements(key) {
  return {
    editor: document.getElementById(`legal-${key}-content`),
    updated: document.getElementById(`legal-${key}-updated`),
    count: document.getElementById(`legal-${key}-count`),
    message: document.getElementById(`legal-${key}-message`),
  };
}

function legalIsDirty(editor) {
  return editor.value !== (editor.dataset.savedValue ?? '');
}

function renderLegalMeta(key) {
  const { editor, updated, count } = legalElements(key);
  if (!editor) return;
  if (count) count.textContent = `${editor.value.length} / ${editor.maxLength}`;
  if (!updated) return;
  const savedAt = editor.dataset.savedAt;
  const savedLabel = savedAt
    ? `آخر حفظ: ${formatDisplayDateTime(savedAt)}`
    : editor.dataset.isDefault === 'true'
      ? 'هاد النص اللي بالتطبيق هلأ (لسا ما غيّرته من اللوحة).'
      : 'لسا ما في نص محفوظ.';
  updated.textContent = legalIsDirty(editor)
    ? `${savedLabel} — تغييرات غير محفوظة`
    : savedLabel;
  updated.classList.toggle('legal-dirty', legalIsDirty(editor));
}

function setLegalMessage(key, text, kind) {
  const { message } = legalElements(key);
  if (!message) return;
  message.textContent = text;
  message.className = `settings-message${kind ? ` ${kind}` : ''}`;
}

function applySavedLegal(key, data) {
  const { editor } = legalElements(key);
  if (!editor) return;
  editor.value = data.content || '';
  editor.dataset.savedValue = editor.value;
  editor.dataset.savedAt = data.updatedAt || '';
  editor.dataset.isDefault = data.isDefault ? 'true' : 'false';
  renderLegalMeta(key);
}

async function loadLegalDocuments() {
  for (const key of LEGAL_KEYS) {
    const { editor } = legalElements(key);
    if (!editor) continue;
    // Keep what the admin is in the middle of writing.
    if (editor.dataset.savedValue !== undefined && legalIsDirty(editor)) continue;
    try {
      const res = await adminFetch(`/admin/api/legal/${key}`);
      if (!res.ok) throw new Error('load');
      applySavedLegal(key, await res.json());
      setLegalMessage(key, '', '');
    } catch (err) {
      setLegalMessage(key, 'ما قدرنا نحمّل النص المحفوظ. أعد فتح الصفحة.', 'error');
    }
  }
}

async function saveLegalDocument(event) {
  event.preventDefault();
  const key = event.currentTarget.dataset.legalKey;
  const { editor } = legalElements(key);
  if (!editor) return;
  const submit = event.currentTarget.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const res = await adminFetch(`/admin/api/legal/${key}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: editor.value }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      setLegalMessage(key, data.message || 'ما قدرنا نحفظ النص.', 'error');
      return;
    }
    applySavedLegal(key, data);
    setLegalMessage(key, data.content ? 'تم حفظ النص.' : 'تم مسح النص المحفوظ.', 'success');
  } catch (err) {
    setLegalMessage(key, 'ما قدرنا نحفظ النص، والنص القديم ضل زي ما هو.', 'error');
  } finally {
    if (submit) submit.disabled = false;
  }
}

document.querySelectorAll('.legal-form[data-legal-key]').forEach((form) => {
  const key = form.dataset.legalKey;
  form.addEventListener('submit', saveLegalDocument);
  const { editor } = legalElements(key);
  if (editor) editor.addEventListener('input', () => renderLegalMeta(key));
});

document.querySelectorAll('[data-legal-clear]').forEach((button) => {
  button.addEventListener('click', () => {
    const key = button.dataset.legalClear;
    const { editor } = legalElements(key);
    if (!editor) return;
    editor.value = '';
    editor.focus();
    renderLegalMeta(key);
    setLegalMessage(key, 'فضّينا المربع بس. اكتب النص الجديد واكبس حفظ (اللي بالتطبيق ما بيتغيّر قبل الحفظ).', '');
  });
});

let commissionRowsForSearch = [];

async function loadCommissions() {
  if (adminAccountRestricted() || !adminCan('commissions.view')) return;
  try {
    const res = await adminFetch('/admin/commissions');
    const data = await res.json();
    commissionRowsForSearch = Array.isArray(data.driverRows) ? data.driverRows : [];
    let rows = '';
    data.driverRows.forEach((driver, index) => {
      const isPaid = driver.paymentStatus === 'paid';
      const isReset = driver.paymentStatus === 'reset';
      const hasDue = Number(driver.commission) > 0;
      const statusText = hasDue
        ? `<span class="status-unpaid">غير مدفوع (${shekels(driver.commission)})</span>`
        : isReset
          ? '<span class="status-reset">تصفّر: سامحناه باللي عليه</span>'
          : isPaid
            ? '<span class="status-paid">دفع كل اللي عليه</span>'
            : '<span class="status-paid">ما عليه إشي</span>';
      // "Paid" opens the payment-code window: the driver confirms the amount
      // in the app with the code (owner, 2026-12-12).
      const payAction = hasDue
        ? `<button class="action-btn pay-now" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openPaymentCodeWindow" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(driver._id))}" data-presentation="p020">رمز تأكيد الدفع</button>`
        : '';
      const resetAction = `<button class="action-btn reset-commissions" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="resetDriverCommission" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(driver._id))}">صفّر اللي عليه (سامحه)</button>`;
      const undoAction = commissionUndoButton(driver.lastAction, driver._id);
      const actionHtml = `<div class="table-actions">${payAction}${resetAction}${undoAction}</div>`;
      rows += `<tr data-commission-row="${escapeHtml(index)}"><td><strong>${quickAccountLink('driver', driver._id, driver.name)}</strong><br><small data-presentation="p008">${escapeHtml(driver.driverId)}</small></td><td dir="${driver.phone ? 'ltr' : 'auto'}">${escapeHtml(driver.phone || 'مش موجود')}</td><td>${shekels(driver.commission)}</td><td>${statusText}</td><td>${actionHtml}</td></tr>`;
    });

    const resetAll = data.lastResetAll;
    const resetAllBar = resetAll
      ? `<div class="undo-reset-all" role="status"><span>آخر مرة صفّرت الكل: ${escapeHtml(resetAll.drivers)} سائق، ${shekels(resetAll.amount)} — ${escapeHtml(formatDisplayDateTime(resetAll.at))}</span><button class="action-btn undo-commission" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="undoResetAll" data-admin-arg-count="3" data-admin-arg-1="${escapeHtml(resetAll.batchId)}" data-admin-arg-2="${escapeHtml(resetAll.drivers)}" data-admin-arg-3="${escapeHtml(resetAll.amount)}"><i class="fas fa-rotate-left"></i> تراجع: رجّع اللي كان عليهم</button></div>`
      : '';
    document.getElementById('commissionsContent').innerHTML = `
      ${resetAllBar}
      <div class="commissions-summary">
        <div class="summary-card"><div class="label">كل اللي على السائقين</div><div class="number red">${shekels(data.totalUnpaid)}</div></div>
        <div class="summary-card"><div class="label">كم سائق عليه فلوس</div><div class="number orange">${escapeHtml(data.unpaidDrivers)}</div></div>
        <div class="summary-card"><div class="label">كل اللي دفعوه</div><div class="number green">${shekels(data.totalPaid)}</div>${paidCounterLine(data)}</div>
        <div class="summary-card"><div class="label">كم سائق دفع</div><div class="number">${escapeHtml(data.paidDrivers)}</div></div>
      </div>
      <div class="commissions-table-container">
        <h3>كل سائق وشو عليه</h3>
        <table class="commissions-table">
          <thead><tr><th>السائق</th><th>رقم الهاتف</th><th>اللي عليه</th><th>دفع؟</th><th>شو بدك تعمل</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
    applyCommissionSearch();
  } catch (err) {
    console.error('Error loading commissions:', err);
  }
}

// يُخفي من جدول العمولات السائقين الذين لا يطابقون البحث.
function applyCommissionSearch() {
  const input = document.getElementById('commissionSearchInput');
  const status = document.getElementById('commissionSearchStatus');
  const body = document.querySelector('#commissionsContent .commissions-table tbody');
  if (!input || !body) return;
  const query = input.value;
  let shown = 0;
  body.querySelectorAll('tr[data-commission-row]').forEach((row) => {
    const driver = commissionRowsForSearch[Number(row.dataset.commissionRow)] || {};
    const match = accountMatches({
      name: driver.name,
      publicId: driver.driverId,
      email: driver.email,
      phones: [driver.phone, ...(driver.phones || [])],
    }, query);
    row.hidden = !match;
    if (match) shown += 1;
  });
  body.querySelector('tr.search-empty')?.remove();
  if (!query.trim()) {
    if (status) status.textContent = '';
    return;
  }
  if (status) status.textContent = `${shown} من ${commissionRowsForSearch.length} سائق بهالبحث.`;
  if (shown === 0) {
    const empty = document.createElement('tr');
    empty.className = 'search-empty';
    const cell = document.createElement('td');
    cell.colSpan = 6;
    cell.textContent = 'ما لقينا سائق بهالبحث.';
    empty.appendChild(cell);
    body.appendChild(empty);
  }
}
document.getElementById('commissionSearchInput')?.addEventListener('input', applyCommissionSearch);

// ---- «إجمالي العمولات المدفوعة» from zero (owner, 2026-12-23) ----
// Under the number: the owner's button to count from zero and, once done,
// since when it counts and the way back.
function paidCounterLine(data) {
  const start = data.paidCounterStart;
  const since = start
    ? `<small>العدّ من ${escapeHtml(formatDisplayDateTime(start.at))}<br>وكان قبلها ${shekels(start.amount)}</small>`
    : '';
  if (!adminCan('owner')) return since ? `<div class="paid-counter">${since}</div>` : '';
  const startButton = Number(data.totalPaid) > 0
    ? `<button class="action-btn undo-commission" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="startPaidCounter" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(data.totalPaid)}"><i class="fas fa-rotate-left"></i> ابدأ العدّ من صفر</button>`
    : '';
  const undoButton = start
    ? `<button class="action-btn undo-commission" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="undoPaidCounter" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(start.version)}" data-admin-arg-2="${escapeHtml(start.amount)}">رجّع الرقم القديم</button>`
    : '';
  return since || startButton ? `<div class="paid-counter">${since}${startButton}${undoButton}</div>` : '';
}

async function startPaidCounter(amount) {
  if (!await adminConfirm(`«كل اللي دفعوه» هلأ ${shekels(amount)}، وبيصير صفر ويعدّ اللي بيندفع من هلأ ورايح.\nما بيتغيّر إشي على السائقين: اللي عليهم والدفعات والفواتير بيضلّوا زي ما هم، وبتقدر ترجّع الرقم القديم. نبلّش من صفر؟`)) return;
  await changePaidCounter('/admin/commissions/paid-counter/start', {}, 'بلّش العدّ من صفر. الدفعات والفواتير القديمة محفوظة.');
}

async function undoPaidCounter(version, amount) {
  if (!await adminConfirm(`نرجّع الرقم القديم؟ بيرجع «كل اللي دفعوه» يعدّ الـ${shekels(amount)} اللي قبل، ومعها اللي اندفع بعدها.`)) return;
  await changePaidCounter('/admin/commissions/paid-counter/undo', { version: Number(version) }, 'رجع الرقم القديم.');
}

async function changePaidCounter(url, body, done) {
  try {
    const res = await adminFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    adminAlert(res.ok && data.success ? done : data.message || 'ما زبط. جرّب كمان شوي.');
  } catch (err) {
    adminAlert('صار خطأ، وما تغيّر إشي. جرّب كمان شوي.');
  }
  loadCommissions();
}

// ---- Undo a commission "paid" / "reset" (newest first) ----
function commissionActionLabel(action) {
  if (!action) return '';
  const amount = shekels(action.amount);
  const when = escapeHtml(formatDisplayDateTime(action.at));
  return action.type === 'payment'
    ? `تسجيل دفع ${amount} — ${when}${escapeHtml(payHowText(action))}`
    : `تصفير اللي عليه (${amount}) — ${when}`;
}

function commissionUndoButton(action, driverId) {
  if (!action) return '';
  const label = action.type === 'payment' ? 'تراجع عن الدفع' : 'تراجع عن التصفير';
  return `<button class="action-btn undo-commission" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="undoCommissionAction" data-admin-arg-count="4" data-admin-arg-1="${escapeHtml(action.id)}" data-admin-arg-2="${escapeHtml(String(driverId))}" data-admin-arg-3="${escapeHtml(action.type)}" data-admin-arg-4="${escapeHtml(action.amount)}"><i class="fas fa-rotate-left"></i> ${label}</button>`;
}

function refreshAfterCommissionChange(driverId) {
  loadCommissions();
  loadDashboardStats();
  if (driverId && accountFileShown('driver')) searchDriverById(driverId);
  refreshPayoutsModal();
}

async function undoCommissionAction(actionId, driverId, type, amount) {
  if (await askOwnerFirst('commissionUndo', { targetId: driverId, actionId }, type === 'payment'
    ? `تراجع عن دفعة ${shekels(amount)}: بيرجع المبلغ على السائق.`
    : `تراجع عن تصفير ${shekels(amount)}: بترجع العمولة على السائق.`)) return;
  const message = type === 'payment'
    ? `تتراجع عن دفعة ${shekels(amount)}؟ المبلغ بيرجع على السائق زي ما كان قبل الدفع.`
    : `تتراجع عن التصفير؟ بترجع العمولة (${shekels(amount)}) على السائق زي ما كانت.`;
  if (!await adminConfirm(message)) return;
  try {
    const res = await adminFetch(`/admin/commissions/undo/${encodeURIComponent(actionId)}`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.success) {
      adminAlert(data.message || 'ما قدرنا نتراجع.');
      refreshAfterCommissionChange(driverId);
      return;
    }
    adminAlert(data.type === 'payment'
      ? `تراجعنا عن الدفعة: رجع ${shekels(data.amount)} على السائق.`
      : `تراجعنا عن التصفير: رجعت عمولة ${shekels(data.amount)} على السائق.`);
    refreshAfterCommissionChange(driverId);
  } catch (err) {
    adminAlert('ما زبط التراجع، وما تغيّر إشي.');
  }
}

async function undoResetAll(batchId, drivers, amount) {
  if (!await adminConfirm(`تتراجع عن تصفير الكل؟ بترجع العمولة على ${drivers} سائق (${shekels(amount)}) زي ما كانت.`)) return;
  try {
    const res = await adminFetch(`/admin/commissions/undo-batch/${encodeURIComponent(batchId)}`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.success) {
      adminAlert(data.message || 'ما قدرنا نتراجع. جرّب كمان مرة.');
      return;
    }
    adminAlert(
      `رجع اللي كان على ${data.undone} سائق (${shekels(data.amount)}).`
      + (data.skipped > 0 ? ` وما تراجعنا عن ${data.skipped} سائق لأنه صار على حسابهم إشي بعدها.` : ''),
    );
    refreshAfterCommissionChange(null);
  } catch (err) {
    adminAlert('ما زبط التراجع، وما تغيّر إشي.');
  }
}

// ================================================
// Sensitive actions need the owner's approval (owner, 2026-12-12;
// services/staffRequests.js). The owner does them directly. A staff member
// sends the owner a request with the reason; once approved, the same button
// does that exact action once (the server checks it is the same action).
// ================================================
const OWNER_APPROVAL_KINDS = Object.freeze({
  orderUndo: 'ترجيع طلب انلغى أو اكتمل بالغلط',
  storeOrderUndo: 'ترجيع طلب متجر انلغى أو اكتمل بالغلط',
  commissionReset: 'تصفير اللي على سائق (نسامحه)',
  commissionPay: 'تسجيل إنه سائق دفع، بدون رمز',
  commissionUndo: 'التراجع عن دفع أو تصفير لسائق',
  driverDueAdjust: 'تغيير المبلغ اللي على سائق بالإيد',
  storeAdjust: 'تغيير المبلغ اللي على متجر بالإيد',
  insuranceCompensate: 'تعويض سائق أو متجر من مصاري سويفورا',
  insuranceRefund: 'إرجاع رصيد التأمين لزبون',
  storePay: 'تسجيل دفعة من متجر',
  storeCode: 'عمل رمز دفع لمتجر',
  driverCode: 'عمل رمز دفع لسائق',
  driverPostpone: 'تأجيل تجميد سائق',
  storePostpone: 'تأجيل تجميد متجر',
  driverFreeMonth: 'تعديل الشهر المجاني لسائق',
  storeFreeMonth: 'تعديل الشهر المجاني لمتجر',
  driversFreeMonthAll: 'تعديل الشهر المجاني لكل السائقين',
  storesFreeMonthAll: 'تعديل الشهر المجاني لكل المتاجر',
  customerEmail: 'تغيير إيميل حساب زبون',
  driverEmail: 'تغيير إيميل حساب سائق',
  storeEmail: 'تغيير إيميل حساب متجر',
  storePayUndo: 'التراجع عن دفعة متجر',
  commissionExempt: 'إعفاء طلب من العمولة',
  commissionExemptUndo: 'التراجع عن إعفاء طلب من العمولة',
  customerRefund: 'تسجيل مبلغ رجع لزبون',
  customerRefundCancel: 'إلغاء تسجيل مبلغ رجع لزبون',
});
const EMAIL_APPROVAL_KINDS = Object.freeze(['customerEmail', 'driverEmail', 'storeEmail']);

/**
 * A save the server refused because it changes the account's email (whoever
 * has it opens the account): the staff member asks the owner for it. After
 * his yes the same «حفظ» goes through.
 */
async function askForEmailApproval(data, targetId, to) {
  if (data?.code !== 'OWNER_APPROVAL_REQUIRED' || !EMAIL_APPROVAL_KINDS.includes(data.kind)) return;
  await requestOwnerApproval(data.kind, { targetId, to }, `الإيميل الجديد: ${to}`);
}

/** This staff member's latest request for this driver or store (or action). */
async function myApprovalFor(kind, match) {
  return (await myApprovalNow(kind, match)).request;
}

/** The same, and whether the owner lets this staff member do it without asking (free). */
async function myApprovalNow(kind, match) {
  try {
    const res = await adminFetch('/admin/staff-requests/mine');
    const data = await res.json();
    const free = (data.free || []).includes(kind);
    const latest = (data.requests || []).find((request) => request.kind === kind
      && request.target?.id === String(match.targetId)
      && (!match.actionId || request.details?.actionId === String(match.actionId)));
    return { free, request: latest && ['pending', 'approved', 'rejected'].includes(latest.status) ? latest : null };
  } catch (_) {
    return { free: false, request: null };
  }
}

/** Asks the owner: the staff member writes why, then the request is sent. */
async function requestOwnerApproval(kind, match, what, previous = null) {
  const message = [
    'هالإشي بده موافقة المدير قبل ما يصير.',
    `شو بدك تعمل: ${OWNER_APPROVAL_KINDS[kind] || ''}`,
    what ? `التفاصيل: ${what}` : '',
    previous?.status === 'rejected'
      ? `المدير رفض طلبك اللي قبل${previous.decisionNote ? `: ${previous.decisionNote}` : '.'}`
      : '',
    'اكتب للمدير بالتفصيل ليش بدك تعمله، وبعدين اكبس «تأكيد»:',
  ].filter(Boolean).join('\n');
  const reason = await adminPrompt(message, { multiline: true });
  if (reason === null) return false;
  if (String(reason).trim().length < 10) {
    adminAlert('اكتب السبب بالتفصيل (10 أحرف على الأقل). الطلب ما انبعت.');
    return false;
  }
  try {
    const res = await adminFetch('/admin/staff-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, ...match, targetId: String(match.targetId), reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      adminAlert(data.message || 'ما قدرنا نبعت الطلب للمدير.');
      return false;
    }
    if (data.existing) {
      await offerWithdrawMyRequest(data.request);
      return true;
    }
    adminAlert(`وصل طلبك للمدير:\n${data.request.summary}\nلما يوافق، اضغط نفس الزر مرة ثانية لتنفيذه (مرة واحدة خلال 24 ساعة).`);
    return true;
  } catch (_) {
    adminAlert('انقطع الاتصال. الطلب ما انبعت.');
    return false;
  }
}

/**
 * Before a sensitive action. false: go on (the owner, a staff member the
 * owner approved, or one who need not ask: «شو بده موافقتك»). true: stop here (the request was sent, or still waits).
 */
async function askOwnerFirst(kind, match, what) {
  if (adminAccount.isOwner) return false;
  const { free, request: latest } = await myApprovalNow(kind, match);
  if (latest?.status === 'approved') return false;
  if (latest?.status === 'pending') {
    await offerWithdrawMyRequest(latest);
    return true;
  }
  if (free) return false;
  await requestOwnerApproval(kind, match, what, latest);
  return true;
}

// Drivers whose payment is being recorded: a second click waits for the first.
const payingDrivers = new Set();

function setPayButtonsBusy(driverId, busy) {
  document.querySelectorAll('button.pay-now').forEach((button) => {
    if (
      button.getAttribute('data-admin-action') === 'markPaid'
      && button.getAttribute('data-admin-arg-1') === String(driverId)
    ) {
      button.disabled = busy;
    }
  });
}

// Opens the window where the payment is written: all of it or a part, how
// it came and a note (record-payment.js); it calls recordDriverPayment.
async function markPaid(driverId, driverName = '', amount = '') {
  if (payingDrivers.has(driverId)) return;
  if (typeof openDriverPayment === 'function') return openDriverPayment(driverId);
  return recordDriverPayment(driverId, driverName, amount === '' ? { kind: 'full' } : { kind: 'full', due: Number(amount) });
}

/** [payment]: { kind, amount, graceDays, payVia, note, due }, due as shown. */
async function recordDriverPayment(driverId, driverName, payment) {
  if (payingDrivers.has(driverId)) return;
  const who = driverName ? ` (${driverName})` : '';
  // What is recorded in full is the server's to say (whole shekels, the rest
  // stays on him): the question names what he owes.
  const owes = Number.isFinite(payment.due) ? ` (عليه ${shekels(payment.due)})` : '';
  const due = `${payment.kind === 'partial'
    ? ` دفع ${shekels(payment.amount)} من اللي عليه${owes}${payment.graceDays ? ` ومعه ${arabicDays(payment.graceDays)} للباقي` : ''}`
    : ` دفع كل اللي عليه${owes}`}${payHowText(payment)}`;
  const match = {
    targetId: driverId, payKind: payment.kind, amount: payment.amount, graceDays: payment.graceDays, payVia: payment.payVia, note: payment.note,
  };
  if (await askOwnerFirst('commissionPay', match, `تسجيل أن السائق${who}${due} بدون رمز، وبتطلع فاتورة بالمبلغ.`)) return;
  if (!await adminConfirm(`تأكيد أن السائق${who}${due}؟ ستصدر فاتورة بالمبلغ.`)) return;
  if (payingDrivers.has(driverId)) return;
  payingDrivers.add(driverId);
  setPayButtonsBusy(driverId, true);
  try {
    const res = await adminFetch(`/admin/commissions/pay/${driverId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payment),
    });
    const data = await res.json();
    if (data.success) {
      const invoiceNote = data.invoice?.code ? ` صدرت الفاتورة ${data.invoice.code}.` : '';
      adminAlert(data.action
        ? `${data.message}.${invoiceNote} يمكنك التراجع من بطاقة السائق أو صفحة العمولات.`
        : data.message);
      if (document.getElementById('driverPaymentForm')) closeListModal();
      if (document.getElementById('page-money-due')?.classList.contains('active-page')) loadMoneyDue();
      loadCommissions();
      loadDashboardStats();

      if (accountFileShown('driver')) searchDriverById(driverId);

      const listModal = document.getElementById('listModal');
      if (
        listModal &&
        listModal.classList.contains('show') &&
        document.getElementById('listModalTitle')?.textContent ===
          'السائقين اللي عليهم فلوس'
      ) {
        openListModal('payouts', 'unpaid', 'السائقين اللي عليهم فلوس');
      }
    } else {
      adminAlert(data.message);
      // Someone else changed the dues meanwhile: show what is true now.
      if (data.code === 'COMMISSION_CHANGED') {
        if (document.getElementById('driverPaymentForm')) openDriverPayment(driverId);
        loadCommissions();
        loadDashboardStats();
      }
    }
  } catch (err) {
    adminAlert('ما انسجّلت الدفعة، جرّب كمان مرة');
  } finally {
    payingDrivers.delete(driverId);
    setPayButtonsBusy(driverId, false);
  }
}

async function resetDriverCommission(driverId) {
  if (await askOwnerFirst('commissionReset', { targetId: driverId }, 'تصفير اللي على هالسائق: بنسامحه بالمبلغ وما بندفّعه إياه.')) return;
  if (
    !await adminConfirm(
      'تصفير اللي على هالسائق؟ يعني بتسامحه بالمبلغ، وما بينحسب إنه دفع. وبتقدر تتراجع بعدين.',
    )
  ) {
    return;
  }

  try {
    const res = await adminFetch(`/admin/commissions/reset/${driverId}`, {
      method: 'PUT',
    });
    const data = await res.json();
    if (!data.success) {
      adminAlert(data.message || 'ما قدرنا نصفّر اللي عليه');
      return;
    }
    if (data.changed === false) {
      adminAlert('ما تغيّر إشي: ما على هالسائق إشي لنصفّره.');
      return;
    }

    adminAlert(
      'تصفّر اللي عليه' +
        (Number(data.amount) > 0
          ? ` وإرجاع ${shekels(data.amount)} للسائق.`
          : '.') +
        (data.action ? ' يمكنك التراجع من بطاقة السائق أو صفحة العمولات.' : ''),
    );
    loadCommissions();
    loadDashboardStats();

    if (accountFileShown('driver')) searchDriverById(driverId);

    refreshPayoutsModal();
  } catch (err) {
    adminAlert('صار خطأ وما تصفّر. جرّب كمان مرة.');
  }
}

async function resetAllCommissions() {
  if (
    !await adminConfirm(
      'تصفير اللي على كل السائقين؟ يعني بتسامح الكل باللي عليهم، وما بينحسب إنهم دفعوا. وبتقدر تتراجع بعدين.',
    )
  ) {
    return;
  }

  try {
    const res = await adminFetch('/admin/commissions/reset-all', {
      method: 'PUT',
    });
    const data = await res.json();
    if (!data.success) {
      adminAlert(data.message || 'ما قدرنا نصفّر اللي عليهم');
      return;
    }

    adminAlert(
      `صفّرنا اللي على ${data.drivers} سائق (${shekels(data.amount)}). بتقدر تتراجع من صفحة «كم على كل سائق».`
        + (Number(data.skipped) > 0
          ? ` و${data.skipped} سائق ما تصفّروا لأن اللي عليهم تغيّر بنفس اللحظة: حدّث الصفحة وتأكد منهم.`
          : ''),
    );
    loadCommissions();
    loadDashboardStats();
    refreshPayoutsModal();
  } catch (err) {
    adminAlert('صار خطأ وما تصفّر إشي. جرّب كمان مرة.');
  }
}

function refreshPayoutsModal() {
  const listModal = document.getElementById('listModal');
  if (
    listModal &&
    listModal.classList.contains('show') &&
    document.getElementById('listModalTitle')?.textContent ===
      'السائقين اللي عليهم فلوس'
  ) {
    openListModal('payouts', 'unpaid', 'السائقين اللي عليهم فلوس');
  }
}

// ================================================
// 11. المناطق
// ================================================
// The numbers of every governorate; its names come when it is opened, and
// the search asks the server (2026-12-23: the page used to load everyone).
let governorateStats = {};
let shownGovernorate = '';

async function loadAreas() {
  const container = document.getElementById('areasContainer');
  try {
    const res = await adminFetch('/admin/areas');
    const data = await res.json();
    if (!res.ok) throw new Error(`Areas failed with HTTP ${res.status}`);
    governorateStats = data.stats;

    const listHtml = data.governorateOrder.filter((gov) => governorateStats[gov]).map((gov) => {
      const s = governorateStats[gov];
      return `<div class="area-item" data-gov="${escapeHtml(String(gov))}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="selectGovernorate" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(gov))}"><span class="name">${escapeHtml(gov)}</span><span class="counts" title="كم سائق وكم زبون"><span class="drivers"><i class="fas fa-car"></i> ${escapeHtml(s.totalDrivers)}</span><span class="users"><i class="fas fa-user"></i> ${escapeHtml(s.totalUsers)}</span></span></div>`;
    }).join('');
    container.innerHTML = `<div class="areas-list">${listHtml}</div><div class="areas-detail" id="areasDetail"><div class="no-city">ما في بيانات</div></div>`;
    // A live refresh keeps the governorate that is open.
    const first = governorateStats[shownGovernorate] ? shownGovernorate : data.governorateOrder[0];
    if (first) await selectGovernorate(first);
  } catch (err) {
    console.error('Error loading areas:', err);
    if (container) container.innerHTML = '<div class="no-city">ما قدرنا نحمّل المناطق. جرّب كمان شوي.</div>';
  }
}

// يبحث عن سائق أو مستخدم في كل المحافظات ويعرض مكانه؛ الضغط يفتح محافظته.
let areaSearchTimer = null;
let areaSearchAsked = 0;

function applyAreaSearch() {
  clearTimeout(areaSearchTimer);
  areaSearchAsked += 1;
  const query = document.getElementById('areaSearchInput')?.value.trim() || '';
  document.querySelectorAll('#areasDetail .account-chip.search-hit')
    .forEach((chip) => chip.classList.remove('search-hit'));
  if (!query) {
    renderAreaHits([], '');
    return;
  }
  areaSearchTimer = setTimeout(() => searchAreas(query), 300);
}

async function searchAreas(query) {
  const asked = areaSearchAsked;
  try {
    const res = await adminFetch(`/admin/areas/search?q=${encodeURIComponent(query)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(`Area search failed with HTTP ${res.status}`);
    if (asked !== areaSearchAsked) return;
    const count = data.more ? `أكثر من ${data.hits.length}` : String(data.hits.length);
    renderAreaHits(data.hits, data.hits.length === 0
      ? 'ما لقينا سائق أو زبون بهالبحث.'
      : `${count} نتيجة. اضغط على النتيجة لعرض محافظتها.`);
  } catch (err) {
    if (asked === areaSearchAsked) renderAreaHits([], 'ما قدرنا نبحث هلّق. جرّب كمان شوي.');
  }
}

function renderAreaHits(hits, text) {
  const status = document.getElementById('areaSearchStatus');
  const results = document.getElementById('areaSearchResults');
  if (status) status.textContent = text;
  if (!results) return;
  results.innerHTML = '';
  hits.forEach((hit) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'area-search-hit';
    const name = document.createElement('strong');
    name.textContent = hit.account.fullName || 'مش محدد';
    const role = document.createElement('span');
    role.className = 'hit-role';
    role.textContent = hit.role === 'provider' ? 'سائق' : 'مستخدم';
    const place = document.createElement('span');
    place.className = 'hit-place';
    place.textContent = `${hit.gov} / ${hit.city}`;
    const contact = document.createElement('span');
    contact.className = 'hit-contact';
    contact.dir = 'ltr';
    contact.textContent = [
      hit.account.publicId ? `ID ${hit.account.publicId}` : '',
      (hit.account.phones || [])[0] || '',
      hit.account.email || '',
    ].filter(Boolean).join(' · ');
    button.append(name, role, place, contact);
    button.addEventListener('click', () => showAreaAccount(hit.gov, hit.account.id));
    results.appendChild(button);
  });
}

async function showAreaAccount(gov, accountId) {
  await selectGovernorate(gov);
  const detail = document.getElementById('areasDetail');
  if (!detail) return;
  const chip = [...detail.querySelectorAll('.account-chip')]
    .find((element) => element.dataset.accountId === String(accountId));
  if (!chip) return;
  chip.classList.add('search-hit');
  chip.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
document.getElementById('areaSearchInput')?.addEventListener('input', applyAreaSearch);

function buildGovernorateDetail(gov, stats) {
  const renderAccounts = (label, accounts, roleClass) => {
    if (!Array.isArray(accounts) || accounts.length === 0) return '';
    const chips = accounts.map((account) => {
      const publicId = account.publicId
        ? `<small>ID ${escapeHtml(String(account.publicId))}</small>`
        : '';
      const kind = roleClass === 'drivers' ? 'driver' : 'user';
      return account.id
        ? `<button type="button" class="account-chip" data-account-id="${escapeHtml(String(account.id))}" data-open-account="${escapeHtml(`${kind}:${account.publicId || account.id}`)}" title="افتح الملف">${escapeHtml(account.fullName || 'مش محدد')}${publicId}</button>`
        : `<span class="account-chip" data-account-id="">${escapeHtml(account.fullName || 'مش محدد')}${publicId}</span>`;
    }).join('');
    return `<div class="account-row ${roleClass}"><span class="account-label">${escapeHtml(label)}</span>${chips}</div>`;
  };

  let citiesHtml = '', totalDrivers = 0, totalUsers = 0;
  stats.cities.forEach(city => {
    totalDrivers += city.drivers; totalUsers += city.users;
    const accountsHtml =
      renderAccounts('السائقين', city.driverAccounts, 'drivers')
      + renderAccounts('الزبائن', city.userAccounts, 'users');
    citiesHtml += `<div class="city-item"><div class="city-head"><span class="city-name">${escapeHtml(city.name)}</span><span class="city-counts"><span class="drivers" title="السائقين"><i class="fas fa-car"></i> ${escapeHtml(city.drivers)}</span><span class="users" title="الزبائن"><i class="fas fa-user"></i> ${escapeHtml(city.users)}</span></span></div>${accountsHtml ? `<div class="city-accounts">${accountsHtml}</div>` : ''}</div>`;
  });
  if (!citiesHtml) {
    citiesHtml = '<div class="no-city">ما في بيانات مسجلة في هذه المحافظة.</div>';
  }
  return `<h3>${escapeHtml(gov)}</h3>${citiesHtml}<div class="total-badge"><span class="label">إجمالي المحافظة</span><span class="total-counts"><span class="drivers" title="السائقين"><i class="fas fa-car"></i> ${escapeHtml(totalDrivers)}</span><span class="users" title="الزبائن" data-presentation="p022"><i class="fas fa-user"></i> ${escapeHtml(totalUsers)}</span></span></div>`;
}

async function selectGovernorate(gov) {
  const items = document.getElementById('areasContainer').querySelectorAll('.area-item');
  items.forEach(item => item.classList.toggle('active', item.dataset.gov === gov));
  const stats = governorateStats[gov];
  if (!stats) return;
  shownGovernorate = gov;
  // The numbers at once, then the names.
  const show = (shown, note = '') => {
    const detail = document.getElementById('areasDetail');
    if (detail && shownGovernorate === gov) detail.innerHTML = note + buildGovernorateDetail(gov, shown);
  };
  show(stats);
  if (!stats.total) return;
  try {
    const res = await adminFetch(`/admin/areas/accounts?governorate=${encodeURIComponent(gov)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(`Area accounts failed with HTTP ${res.status}`);
    show(data.stats);
  } catch (err) {
    show(stats, '<div class="no-city">ما قدرنا نحمّل الأسماء. اضغط على المحافظة مرة ثانية.</div>');
  }
}

// ================================================
// 12. الإبلاغات
// ================================================
/** Who sent a report; a store's report says so (2026-12-08). */
function reportReporterName(report) {
  const name = report.reporterId?.fullName || report.reporter || 'مش معروف';
  // The team wrote it for him (js/team-reports.js).
  const byTeam = report.madeByTeam ? ' (سجّله فريقنا)' : '';
  return `${name}${report.reporterId?.role === 'store' ? ' (متجر)' : ''}${byTeam}`;
}

/** The reporter's name, opening its file (a store's owner: the store). */
function reportReporterLink(report) {
  const reporter = report.reporterId && typeof report.reporterId === 'object' ? report.reporterId : null;
  const kind = { provider: 'driver', customer: 'user', store: 'store' }[reporter?.role];
  const key = kind === 'store' && !reporter.publicId ? '' : fileKey(reporter);
  return kind && key ? quickAccountLink(kind, key, reportReporterName(report)) : escapeHtml(reportReporterName(report));
}

/** "ID 123" of whom the report is about, opening its file. */
function reportTargetLink(kind, publicId) {
  return publicId ? `ID ${quickAccountLink(kind, publicId, publicId)}` : 'ID ';
}

// The reports about drivers, customers ('user') and stores: where each list
// goes and what its ID column is.
const REPORT_LISTS = Object.freeze({
  driver: { content: 'driverReportsContent', heading: 'الشكاوى على السائقين', idLabel: 'ID السائق' },
  user: { content: 'userReportsContent', heading: 'الشكاوى على الزبائن', idLabel: 'ID الزبون' },
  store: { content: 'storeReportsContent', heading: 'الشكاوى على المتاجر', idLabel: 'ID المتجر' },
});

function reloadReports(type) {
  if (type === 'store') loadStoreReports();
  else if (type === 'user') loadUserReports();
  else loadDriverReports();
}

// ---- The reports lists (the owner, 2026-12-18): what is still open first;
// chips with the counts filter the list in place. ----
const REPORT_OPEN_STATUSES = new Set(['in-review', 'in-progress']);
const REPORT_CHIPS = Object.freeze([
  ['open', 'مفتوحة', (status) => REPORT_OPEN_STATUSES.has(status)],
  ['resolved', 'انحلّت', (status) => status === 'resolved'],
  ['rejected', 'مرفوضة', (status) => status === 'rejected'],
  ['mine', 'اللي معي', (status, mine) => mine && REPORT_OPEN_STATUSES.has(status)],
  ['all', 'الكل', () => true],
]);

function sortReportsForAttention(reports) {
  const rank = (report) => (REPORT_OPEN_STATUSES.has(report.status) ? 0 : 1);
  return (Array.isArray(reports) ? reports : [])
    .map((report, index) => ({ report, index }))
    .sort((a, b) => rank(a.report) - rank(b.report) || a.index - b.index)
    .map((item) => item.report);
}

function reportRowOpen(report) {
  return `<tr data-report-status="${escapeHtml(String(report.status || ''))}"${isMyReport(report) ? ' data-report-mine' : ''}>`;
}

function addReportChips(container, reports) {
  const table = container?.querySelector('table');
  if (!table || !Array.isArray(reports)) return;
  const chips = REPORT_CHIPS.map(([key, label, test]) => {
    const count = reports.filter((report) => test(report.status, isMyReport(report))).length;
    return `<button type="button" class="status-chip${key === 'open' && count > 0 ? ' is-alert' : ''}" data-report-chip="${key}" aria-pressed="false">${escapeHtml(label)} <span class="status-chip-count">${escapeHtml(String(count))}</span></button>`;
  }).join('');
  const bar = document.createElement('div');
  bar.className = 'status-chips report-chips';
  bar.setAttribute('aria-label', 'حالات الشكاوى');
  bar.innerHTML = chips;
  table.before(bar);
  // What it showed before (a reload keeps the chip).
  applyReportChip(container, container.dataset.reportChip || 'all');
}

function applyReportChip(container, key) {
  const chip = REPORT_CHIPS.find(([name]) => name === key) || REPORT_CHIPS.at(-1);
  container.dataset.reportChip = chip[0];
  container.querySelectorAll('[data-report-chip]').forEach((button) => {
    const on = button.dataset.reportChip === chip[0];
    button.classList.toggle('active', on);
    button.setAttribute('aria-pressed', String(on));
  });
  container.querySelectorAll('tbody tr[data-report-status]').forEach((row) => {
    row.hidden = !chip[2](row.dataset.reportStatus, row.dataset.reportMine !== undefined);
  });
}

document.addEventListener('click', (event) => {
  const chip = event.target instanceof Element ? event.target.closest('[data-report-chip]') : null;
  if (!chip) return;
  const container = chip.closest('.report-chips')?.parentElement?.closest('[id$="ReportsContent"]');
  if (container) applyReportChip(container, chip.dataset.reportChip);
});

async function loadStoreReports() {
  const list = REPORT_LISTS.store;
  try {
    const res = await adminFetch('/admin/reports/store');
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.reports)) throw new Error(`Reports failed with HTTP ${res.status}`);
    const reports = sortReportsForAttention(data.reports);
    const rows = reports.map((report) => {
      const replyCount = report.replies ? report.replies.length : 0;
      const content = String(report.content || '');
      return `${reportRowOpen(report)}<td><strong>${escapeHtml(report.reportId)}</strong></td><td>${reportReporterLink(report)}</td><td>${reportTargetLink('store', report.reportedPublicId || '')}</td><td>${escapeHtml(report.category)}</td><td>${escapeHtml(formatDisplayDate(report.createdAt || report.date))}</td>${timeCell(report.createdAt)}<td>${getReportStatusBadge(report.status)}</td>${reportHolderCell(report)}<td>${escapeHtml(content.substring(0, 40))}${content.length > 40 ? '...' : ''}</td><td>${accountActionButton('viewReportDetail', ['store', report.reportId], 'عرض', 'eye', 'info')}${accountActionButton('openReplyModal', ['store', report.reportId], `رد (${replyCount})`, 'reply', 'reply')}${reportStatusButtons('store', report)}${accountActionButton('deleteReport', ['store', report.reportId], 'حذف', 'trash', 'danger')}</td></tr>`;
    }).join('');
    document.getElementById(list.content).innerHTML = `<div class="commissions-table-container"><h3>${list.heading}</h3>${rows ? `<table class="commissions-table"><thead><tr><th>رقم الشكوى</th><th>مين اشتكى</th><th>${list.idLabel}</th><th>النوع</th><th>التاريخ</th><th>الوقت</th><th>الحالة</th><th>مع مين</th><th>المحتوى</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table>` : '<p>ما في شكاوى على متاجر.</p>'}</div>`;
    addReportChips(document.getElementById(list.content), reports);
  } catch (err) {
    console.error('Error loading store reports:', err);
    showReportsProblem('storeReportsContent');
  }
}

/** A list that could not be read says so: an empty page looked like «no reports». */
function showReportsProblem(containerId) {
  document.getElementById(containerId).innerHTML = '<p class="dash-problem" role="alert">ما قدرنا نحمّل الشكاوى. جرّب كمان شوي.</p>';
}

async function loadDriverReports() {
  try {
    const res = await adminFetch('/admin/reports/driver');
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.reports)) throw new Error(`Reports failed with HTTP ${res.status}`);
    let rows = '';
    data.reports = sortReportsForAttention(data.reports);
    data.reports.forEach(report => {
      const replyCount = report.replies ? report.replies.length : 0;
      const reporterName = reportReporterName(report);
      const targetId = report.reportedPublicId || '';
      rows += `${reportRowOpen(report)}<td><strong>${escapeHtml(report.reportId)}</strong></td><td>${reportReporterLink(report)}</td><td>${reportTargetLink('driver', targetId)}</td><td>${escapeHtml(report.category)}</td><td>${escapeHtml(formatDisplayDate(report.createdAt || report.date))}</td>${timeCell(report.createdAt)}<td>${getReportStatusBadge(report.status)}</td>${reportHolderCell(report)}<td>${escapeHtml(report.content.substring(0, 40))}${report.content.length > 40 ? '...' : ''}</td><td><button class="action-btn info" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="viewReportDetail" data-admin-arg-count="2" data-admin-arg-1="driver" data-admin-arg-2="${escapeHtml(String(report.reportId))}" data-presentation="p020">عرض</button><button class="action-btn reply" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openReplyModal" data-admin-arg-count="2" data-admin-arg-1="driver" data-admin-arg-2="${escapeHtml(String(report.reportId))}" data-presentation="p020">رد (${replyCount})</button>${reportStatusButtons('driver', report)}<button class="action-btn danger" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="deleteReport" data-admin-arg-count="2" data-admin-arg-1="driver" data-admin-arg-2="${escapeHtml(String(report.reportId))}" data-presentation="p020">حذف</button></td></tr>`;
    });
    document.getElementById('driverReportsContent').innerHTML = `<div class="commissions-table-container"><h3>الشكاوى على السائقين</h3><table class="commissions-table"><thead><tr><th>رقم الشكوى</th><th>مين اشتكى</th><th>ID السائق</th><th>النوع</th><th>التاريخ</th><th>الوقت</th><th>الحالة</th><th>مع مين</th><th>المحتوى</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    addReportChips(document.getElementById('driverReportsContent'), data.reports);
  } catch (err) {
    console.error('Error loading driver reports:', err);
    showReportsProblem('driverReportsContent');
  }
}

async function loadUserReports() {
  try {
    const res = await adminFetch('/admin/reports/user');
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.reports)) throw new Error(`Reports failed with HTTP ${res.status}`);
    let rows = '';
    data.reports = sortReportsForAttention(data.reports);
    data.reports.forEach(report => {
      const replyCount = report.replies ? report.replies.length : 0;
      const reporterName = reportReporterName(report);
      const targetId = report.reportedPublicId || '';
      rows += `${reportRowOpen(report)}<td><strong>${escapeHtml(report.reportId)}</strong></td><td>${reportReporterLink(report)}</td><td>${reportTargetLink('user', targetId)}</td><td>${escapeHtml(report.category)}</td><td>${escapeHtml(formatDisplayDate(report.createdAt || report.date))}</td>${timeCell(report.createdAt)}<td>${getReportStatusBadge(report.status)}</td>${reportHolderCell(report)}<td>${escapeHtml(report.content.substring(0, 40))}${report.content.length > 40 ? '...' : ''}</td><td><button class="action-btn info" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="viewReportDetail" data-admin-arg-count="2" data-admin-arg-1="user" data-admin-arg-2="${escapeHtml(String(report.reportId))}" data-presentation="p020">عرض</button><button class="action-btn reply" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openReplyModal" data-admin-arg-count="2" data-admin-arg-1="user" data-admin-arg-2="${escapeHtml(String(report.reportId))}" data-presentation="p020">رد (${replyCount})</button>${reportStatusButtons('user', report)}<button class="action-btn danger" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="deleteReport" data-admin-arg-count="2" data-admin-arg-1="user" data-admin-arg-2="${escapeHtml(String(report.reportId))}" data-presentation="p020">حذف</button></td></tr>`;
    });
    document.getElementById('userReportsContent').innerHTML = `<div class="commissions-table-container"><h3>الشكاوى على الزبائن</h3><table class="commissions-table"><thead><tr><th>رقم الشكوى</th><th>مين اشتكى</th><th>ID الزبون</th><th>النوع</th><th>التاريخ</th><th>الوقت</th><th>الحالة</th><th>مع مين</th><th>المحتوى</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    addReportChips(document.getElementById('userReportsContent'), data.reports);
  } catch (err) {
    console.error('Error loading user reports:', err);
    showReportsProblem('userReportsContent');
  }
}

let currentReportType = null, currentReportId = null;

async function openReplyModal(type, reportId) {
  currentReportType = type; currentReportId = reportId;
  try {
    const res = await adminFetch(`/admin/reports/detail/${reportId}`);
    const data = await res.json();
    if (data.error) { adminAlert(data.error); return; }
    const report = data.report;

    document.getElementById('reportDetailTitle').textContent = `شكوى رقم ${report.reportId} - ${report.category}`;
    const content = document.getElementById('reportDetailContent');
    content.innerHTML = reportTeamHtml(report, type) + incidentHtml(report, data.incident || {}, type) + accountNotesSection('report', report._id);
    loadAccountNotes(content);
    renderChatThread(report);
    renderReplyTo(data.people || [], report.madeByTeam);
    document.getElementById('reportDetailModal').classList.add('show');
    document.getElementById('replyInput').value = '';
    document.getElementById('replyPicture').innerHTML = adminCan('reports.reply') ? supportPicturePickerHtml() : '';
  } catch (err) { adminAlert('ما قدرنا نفتح الشكوى. جرّب كمان مرة.'); }
}

function viewReportDetail(type, reportId) { openReplyModal(type, reportId); }

/**
 * Where a report was sent from (the owner, 2026-12-18): the item of a
 * store, or an order, with a button to open it.
 */
function reportContextHtml(report, order) {
  const parts = [];
  if (report.itemName) parts.push(`<span>🏷️ عن صنف: <strong>${escapeHtml(report.itemName)}</strong></span>`);
  const storeOrderId = String(report.storeOrderId || '');
  if (/^[a-f0-9]{24}$/.test(storeOrderId)) parts.push(`<span>من طلب متجر <strong dir="ltr">#${escapeHtml(storeOrderId.slice(-8))}</strong></span>`);
  const orderId = String(report.orderId || '');
  // Not one of another governorate: he may not open it.
  if (/^[a-f0-9]{24}$/.test(orderId) && !order?.elsewhere) parts.push(accountActionButton('openOrderDetails', [orderId], 'تفاصيل الطلب', 'receipt', 'info'));
  if (!parts.length) return '';
  return `<div class="report-context"><strong>انبعت من:</strong> ${parts.join(' · ')}</div>`;
}

const ROLE_KINDS = Object.freeze({ provider: 'driver', customer: 'user', store: 'store' });

function incidentRow(label, valueHtml) {
  return valueHtml ? `<div class="row"><span class="label">${escapeHtml(label)}:</span><span class="value">${valueHtml}</span></div>` : '';
}

function mapPointLink(point, label) {
  if (!point || point.lat == null || point.lng == null) return '';
  const url = `https://maps.google.com/?q=${Number(point.lat)},${Number(point.lng)}`;
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} (${Number(point.lat).toFixed(5)}, ${Number(point.lng).toFixed(5)})</a>`;
}

/** One person of the incident: name (opens the file), contacts, vehicle. */
function incidentPersonHtml(person) {
  const kind = ROLE_KINDS[person.role];
  const name = kind && person.publicId
    ? quickAccountLink(kind, fileKey(person), person.name)
    : escapeHtml(person.name);
  const phones = (person.phones || [])
    .map((phone) => `<a href="tel:${escapeHtml(phone.replace(/[^\d+]/g, ''))}" dir="ltr">${escapeHtml(phone)}</a>`)
    .join('، ');
  const place = person.lastPlace
    ? `${mapPointLink(person.lastPlace, 'آخر موقع')}${person.lastPlace.at ? ` — ${escapeHtml(formatDisplayDateTime(person.lastPlace.at))}` : ''}`
    : '';
  return `<div class="incident-person">
    <div class="incident-person-head"><strong>${name}</strong> <span class="incident-tag">${escapeHtml(person.roleName || '')}</span> <span class="incident-as">${escapeHtml((person.as || []).join('، '))}</span></div>
    ${incidentRow('رقم الحساب (ID)', escapeHtml(person.publicId || ''))}
    ${incidentRow('الهاتف', phones)}
    ${incidentRow('الإيميل', escapeHtml(person.email || ''))}
    ${incidentRow('المنطقة', escapeHtml(person.area || ''))}
    ${incidentRow('رقم المركبة', person.vehiclePlate ? `<span dir="ltr">${escapeHtml(person.vehiclePlate)}</span>` : '')}
    ${incidentRow('نوع الرخصة', escapeHtml(person.licenseType || ''))}
    ${incidentRow('آخر موقع للسائق', place)}
    ${person.elsewhere ? '<p class="incident-muted">من محافظة ثانية: تواصله ومكانه ما بيظهرولك.</p>' : ''}
  </div>`;
}

/**
 * The report as an incident file (owner, 2026-12-18): who, which order,
 * what happened when (sent, accepted, picked up, the emergency press, the
 * team's replies), ready to print for the authorities.
 */
function incidentHtml(report, incident, type) {
  const people = incident.people || [];
  const order = incident.order;
  const reported = report.reportedUserId && typeof report.reportedUserId === 'object' ? report.reportedUserId : null;
  const reportedKind = ROLE_KINDS[reported?.role] || type;
  const reportedHtml = report.reportedPublicId
    ? quickAccountLink(reportedKind, report.reportedPublicId, reported?.fullName ? `${reported.fullName} (ID ${report.reportedPublicId})` : `ID ${report.reportedPublicId}`)
    : '';
  const summary = `<div class="incident-section" data-presentation="p023"><h4>الشكوى</h4>
    ${incidentRow('رقم الشكوى', escapeHtml(report.reportId))}
    <div class="row"><span class="label">النوع:</span><span class="value">${escapeHtml(report.category)}</span></div>
    <div class="row"><span class="label">وقت الشكوى:</span><span class="value">${escapeHtml(report.createdAt ? formatDisplayDateTime(report.createdAt) : formatDisplayDate(report.date))}</span></div>
    <div class="row"><span class="label">مين اشتكى:</span><span class="value">${reportReporterLink(report)}</span></div>
    ${incidentRow('عن', reportedHtml)}
    <div class="row"><span class="label">الحالة:</span><span class="value">${getReportStatusBadge(report.status)}</span></div>
  </div>`;
  const orderHtml = order ? `<div class="incident-section"><h4>الطلب</h4>
    ${incidentRow('رقم الطلب', `<span dir="ltr">${escapeHtml(order.number)}</span> <span class="incident-muted" dir="ltr">${escapeHtml(order._id)}</span>`)}
    ${incidentRow('النوع', escapeHtml(order.type))}
    ${incidentRow('الحالة الآن', escapeHtml(order.status))}
    ${incidentRow('وقت إرسال الطلب', escapeHtml(formatDisplayDateTime(order.createdAt)))}
    ${incidentRow('وقت قبول السائق', escapeHtml(order.acceptedAt ? formatDisplayDateTime(order.acceptedAt) : ''))}
    ${incidentRow('المتجر', escapeHtml(order.store))}
    ${incidentRow('شو الطلب', escapeHtml(order.description))}
    ${incidentRow('المنطقة', escapeHtml(order.area))}
    ${incidentRow('العنوان المكتوب', escapeHtml(order.location))}
    ${incidentRow('مكان التسليم', mapPointLink(order.dropoff, 'على الخريطة'))}
    ${incidentRow('هاتف الطلب', order.phone ? `<a href="tel:${escapeHtml(order.phone.replace(/[^\d+]/g, ''))}" dir="ltr">${escapeHtml(order.phone)}</a>` : '')}
    ${incidentRow('سعر التوصيل', order.price ? `${shekels(order.price)}` : '')}
    ${order.elsewhere ? '<p class="incident-muted">الطلب من محافظة ثانية: تفاصيله ما بتظهرلك.</p>' : `<div class="incident-no-print">${accountActionButton('openOrderDetails', [order._id], 'تفاصيل الطلب كاملة', 'receipt', 'info')}</div>`}
  </div>` : '';
  const timeline = (incident.timeline || []).map((event) => `<li class="incident-event ${escapeHtml(event.kind || '')}"><span class="incident-time">${escapeHtml(formatDisplayDateTime(event.at))}</span><span>${escapeHtml(event.text)}</span></li>`).join('');
  return `${reportContextHtml(report, order)}<div id="incidentFile" class="incident-file">
    <div class="incident-print-head"><strong>ملف حادث — سويفورا</strong><span>طُبع: ${escapeHtml(formatDisplayDateTime(new Date()))}</span></div>
    <div class="incident-no-print incident-actions">${accountActionButton('printIncident', [], 'طباعة / حفظ PDF للسلطات', 'print', 'info')}</div>
    ${summary}
    ${people.length ? `<div class="incident-section"><h4>الأشخاص</h4>${incident.contactsHidden ? '<p class="incident-muted">الهواتف والعناوين والمواقع بتظهر بس للي مسموح إله الحسابات.</p>' : ''}${people.map(incidentPersonHtml).join('')}</div>` : ''}
    ${orderHtml}
    ${timeline ? `<div class="incident-section"><h4>شو صار ووقتيش</h4><ol class="incident-timeline">${timeline}</ol></div>` : ''}
    <div data-presentation="p024"><span data-presentation="p025">الشكوى كاملة:</span><p data-presentation="p026" class="incident-content">${escapeHtml(report.content)}</p>${report.imageId ? supportPictureHtml(report, 'report') : ''}</div>
  </div>`;
}

/** Prints the open incident file alone (style.css: body.print-incident). */
function printIncident() {
  document.body.classList.add('print-incident');
  window.addEventListener('afterprint', () => document.body.classList.remove('print-incident'), { once: true });
  window.print();
}

/**
 * «الرد بيوصل لـ»: the report's people (the reporter, the one reported,
 * the order's customer and driver), each a box; the reporter ticked.
 * The reply reaches them as a notification in their app.
 */
function renderReplyTo(people, byTeam = false) {
  const box = document.getElementById('replyTo');
  box.replaceChildren();
  if (people.length === 0) return;
  const title = document.createElement('div');
  title.className = 'reply-to-title';
  title.textContent = 'الرد بيوصل لمحادثة الدعم عند:';
  box.appendChild(title);
  people.forEach((person) => {
    const label = document.createElement('label');
    label.className = 'reply-to-person';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.value = person.id;
    // One the team wrote for somebody without an account: nobody is ticked,
    // or the answer would go to the one it is about.
    check.checked = person.reporter || (!byTeam && !people.some((p) => p.reporter) && person === people[0]);
    const text = document.createElement('span');
    const role = person.roleName ? ` (${person.roleName})` : '';
    text.textContent = `${person.name}${role} — ${person.as.join('، ')}`;
    label.append(check, text);
    box.appendChild(label);
  });
}

function renderChatThread(report) {
  const threadDiv = document.getElementById('chatThread');
  threadDiv.innerHTML = '';
  if (!report.replies || report.replies.length === 0) {
    threadDiv.innerHTML = '<p data-presentation="p027">لسا ما في ردود.</p>';
    return;
  }
  report.replies.forEach(msg => {
    const div = document.createElement('div');
    div.className = `chat-msg ${msg.sender === 'admin' ? 'admin' : 'other'}`;
    const senderName = msg.sender === 'admin' ? 'المدير' : reportReporterName(report);
    const to = msg.sender === 'admin' && Array.isArray(msg.to) && msg.to.length ? `<div class="reply-sent-to">← ${escapeHtml(msg.to.join('، '))}</div>` : '';
    const words = msg.imageId ? `${escapeHtml(msg.caption || '')}${supportPictureHtml(msg, 'report')}` : escapeHtml(msg.text);
    div.innerHTML = `<div class="sender-name">${escapeHtml(senderName)}</div>${words}${to}<span class="time">${escapeHtml(msg.at ? formatDisplayDateTime(msg.at) : msg.time)}</span>`;
    threadDiv.appendChild(div);
  });
  threadDiv.scrollTop = threadDiv.scrollHeight;
}

async function sendReply() {
  if (!currentReportType || !currentReportId) { adminAlert('افتح شكوى أول.'); return; }
  const input = document.getElementById('replyInput');
  const pictureBox = document.getElementById('replyPicture');
  const text = input.value.trim();
  const picture = pickedSupportPicture(pictureBox);
  if (!text && !picture) { adminAlert('اكتب الرد أول.'); return; }
  const boxes = [...document.querySelectorAll('#replyTo input[type="checkbox"]')];
  const to = boxes.filter((b) => b.checked).map((b) => b.value);
  if (boxes.length && to.length === 0) { adminAlert('اختار لمين بدك تبعت الرد.'); return; }

  // One press, one reply.
  const button = document.querySelector('#reportDetailModal button[data-admin-action=sendReply]');
  if (button?.disabled) return;
  if (button) button.disabled = true;
  const reportId = currentReportId;
  try {
    const res = await adminFetch(
      `/admin/reports/reply/${reportId}`,
      supportReplyRequest(boxes.length ? { text, to } : { text }, picture),
    );
    const data = await res.json();
    if (data.success) {
      // Another report may be open by now: its thread and box stay.
      if (currentReportId === reportId) {
        renderChatThread(data.report);
        input.value = '';
        setSupportPicture(pictureBox, null);
      }
      loadDashboardStats();
      adminAlert(data.sentTo?.length
        ? `وصل الرد لمحادثة الدعم عند: ${data.sentTo.join('، ')}.`
        : 'وصل الرد لمحادثة الدعم عند صاحب الشكوى.');
    } else {
      adminAlert(data.message);
    }
  } catch (err) {
    adminAlert(`ما قدرنا نبعت الرد. النص${picture ? ' والصورة' : ''} لسا بالمربع.`);
  } finally {
    if (button) button.disabled = false;
  }
}

/**
 * What can be done with a report now (the owner, 2026-12-23): an open one is
 * solved or refused; a closed one goes back to open.
 */
function reportStatusButtons(type, report) {
  const id = String(report.reportId);
  return REPORT_OPEN_STATUSES.has(report.status)
    ? `${accountActionButton('resolveReport', [type, id], 'تم الحل', 'check', 'success')}${accountActionButton('rejectReport', [type, id], 'ارفض الشكوى', 'ban', 'danger')}`
    : accountActionButton('reopenReport', [type, id], 'رجّعها مفتوحة', 'rotate-left', 'info');
}

/** Sends one change of a report and says what really happened. */
async function changeReport(type, path, options, done) {
  try {
    const res = await adminFetch(path, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      adminAlert(data.message || 'ما زبطت، والشكوى ضلّت زي ما هي. جرّب كمان مرة.');
      if (res.status === 404) reloadReports(type);
      return;
    }
    reloadReports(type);
    loadDashboardStats();
    adminAlert(done);
  } catch (err) { adminAlert('ما في اتصال بالسيرفر، والشكوى ضلّت زي ما هي. جرّب كمان مرة.'); }
}

// js/team-reports.js
function openNewReport(type) { return openReportForm(type); }
function takeReport(type, id) { takeThisReport(type, id); }
function handBackMyReport(type, id) { handThisBack(type, id); }
function freeReport(type, id, seen) { freeThisReport(type, id, seen); }
function chooseReportHolder(type, id, seen) { openHolderChoice(type, id, seen); }

function setReportStatus(type, reportId, status, done) {
  return changeReport(type, `/admin/reports/${encodeURIComponent(reportId)}/status`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
  }, done);
}

async function resolveReport(type, reportId) {
  if (!await adminConfirm('انحلّت هالشكوى؟ بيوصل إشعار لصاحبها إنها «تم الحل».')) return;
  await setReportStatus(type, reportId, 'resolved', 'انحلّت الشكوى. إذا كبست بالغلط، اكبس «رجّعها مفتوحة».');
}

async function rejectReport(type, reportId) {
  if (!await adminConfirm(`بدك ترفض الشكوى ${reportId}؟ بيوصل لصاحبها إنها «مرفوض».`)) return;
  await setReportStatus(type, reportId, 'rejected', 'انرفضت الشكوى، وبتلاقيها تحت «مرفوضة».');
}

async function reopenReport(type, reportId) {
  if (!await adminConfirm(`بدك ترجّع الشكوى ${reportId} مفتوحة؟ بيوصل لصاحبها إنها «قيد المراجعة».`)) return;
  await setReportStatus(type, reportId, 'in-review', 'رجعت الشكوى مفتوحة.');
}

async function deleteReport(type, reportId) {
  if (!await adminConfirm('متأكد بدك تحذف هالشكوى؟')) return;
  await changeReport(type, `/admin/reports/${encodeURIComponent(reportId)}`, { method: 'DELETE' }, 'انحذفت الشكوى.');
}

// ================================================
// طلبات حذف الحسابات
// ================================================
// The list is short (the owner, 2026-12-21): who (role, ID, email, phone),
// why, when, and the state with what to do. A driver or a store that still
// owes, or has orders running, gets «تفاصيل» and «رفض» but no «احذف».
function deletionStatusBadge(status) {
  const map = {
    pending: '<span class="report-status-badge in-review">بيستنى قرارك</span>',
    cancelled: '<span class="report-status-badge muted">ألغاه صاحبه</span>',
    approved: '<span class="report-status-badge resolved">انحذف</span>',
    declined: '<span class="report-status-badge rejected">رفضناها</span>',
  };
  return map[status] || escapeHtml(status);
}

const DELETION_FILE_KINDS = Object.freeze({ provider: 'driver', store: 'store', customer: 'user' });

/**
 * What stops [request]'s account from being deleted now: [{ key, label,
 * reason, fix }]. label: for the team; reason: to its owner («عليك …»);
 * fix: what the owner does about it. Without «رؤية أرباح المنصة» the server
 * says only that money is owed, not how much.
 */
function deletionBlockers(request) {
  if (!request || request.status !== 'pending' || request.accountExists === false) return [];
  const blockers = [];
  const count = (value) => Number(value) || 0;
  const money = shekels;
  if (request.role === 'provider' && request.hasUnpaidCommission) {
    const amount = request.unpaidCommission === undefined ? '' : ` ${money(request.unpaidCommission)}`;
    blockers.push({
      key: 'commission',
      label: `عليه${amount} عمولة`,
      reason: `عليك${amount} عمولة لسويفورا`,
      fix: 'ادفع العمولة وخذ رمز الدفع',
    });
  }
  if (request.role === 'store') {
    if (request.hasUnpaidFees) {
      const amount = request.unpaidFees === undefined ? '' : ` ${money(request.unpaidFees)}`;
      blockers.push({ key: 'fees', label: `عليه${amount} رسوم لسويفورا`, reason: `عليك${amount} رسوم لسويفورا`, fix: 'سدّد الرسوم لسويفورا' });
    }
    if (count(request.storeActiveOrders) > 0) {
      blockers.push({ key: 'store-orders', label: `${count(request.storeActiveOrders)} طلب لسّا ما تسلّم`, reason: `عندك ${count(request.storeActiveOrders)} طلب لسّا ما تسلّم`, fix: 'خلّص الطلبات المفتوحة' });
    }
    if (count(request.storeOpenDeliveries) > 0) {
      blockers.push({ key: 'store-deliveries', label: `${count(request.storeOpenDeliveries)} طلب توصيله أو بضاعته بالطريق`, reason: `عندك ${count(request.storeOpenDeliveries)} طلب توصيله أو بضاعته لسّا بالطريق`, fix: 'استنى لحد ما يخلص التوصيل' });
    }
  } else if (count(request.inProgressOrders) > 0) {
    blockers.push({ key: 'orders', label: `${count(request.inProgressOrders)} طلب قيد التنفيذ`, reason: `عندك ${count(request.inProgressOrders)} طلب لسّا قيد التنفيذ`, fix: 'كمّل الطلبات اللي معك' });
  }
  if (request.role === 'customer') {
    // «استلام من المحل» is counted apart: nothing is on its way, the
    // customer goes to the store for it.
    const pickups = Math.min(count(request.storePickupsInProgress), count(request.storeOrdersInProgress));
    const deliveries = count(request.storeOrdersInProgress) - pickups;
    if (deliveries > 0) {
      blockers.push({ key: 'store-orders', label: `${deliveries} طلب من متجر بالطريق`, reason: `عندك ${deliveries} طلب من متجر لسّا ما وصل`, fix: 'استنى لحد ما يوصلك الطلب' });
    }
    if (pickups > 0) {
      blockers.push({ key: 'store-pickups', label: `${pickups} طلب استلام من المحل لسّا ما استلمه`, reason: `عندك ${pickups} طلب استلام من المحل لسّا ما استلمته`, fix: 'استلم طلبك من المتجر' });
    }
  }
  return blockers;
}

/** What the team should know that does not stop the deletion. */
function deletionNotes(request) {
  if (!request || request.status !== 'pending') return [];
  if (request.accountExists === false) return ['الحساب مش موجود'];
  const open = Number(request.openOrders) || 0;
  return open > 0 ? [`${open} طلب بيستنى عروض (بينلغى مع الحذف)`] : [];
}

/** The account's own file: the live one, or the deleted one kept 3 months. */
function deletionFileButton(request, primary = false) {
  if (request.liveAccount && DELETION_FILE_KINDS[request.role] && request.publicId) {
    return `<button type="button" class="deletion-btn${primary ? ' primary' : ''}" data-deletion-file="${escapeHtml(request.id)}">تفاصيل</button>`;
  }
  if (request.deletedAccountId) {
    return `<button type="button" class="deletion-btn" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openDeletedAccount" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(request.deletedAccountId)}">تفاصيل</button>`;
  }
  return request.status === 'approved' ? '<span class="deletion-note">انمسح نهائياً</span>' : '';
}

/** The state of [request] and what can be done with it (the last column). */
function deletionStateHtml(request) {
  const id = escapeHtml(request.id);
  if (request.status !== 'pending') {
    const why = request.status === 'declined' && request.declineReason
      ? `<p class="deletion-note">السبب: ${escapeHtml(request.declineReason)}</p>` : '';
    return `<div class="deletion-state"><div class="deletion-actions">${deletionStatusBadge(request.status)}${deletionFileButton(request)}</div>${why}</div>`;
  }
  const blockers = deletionBlockers(request);
  const notes = deletionNotes(request);
  const approve = `<button type="button" class="deletion-btn danger" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="approveDeletionRequest" data-admin-arg-count="1" data-admin-arg-1="${id}" data-presentation="p020">احذف</button>`;
  const decline = `<button type="button" class="deletion-btn" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="declineDeletionRequest" data-admin-arg-count="1" data-admin-arg-1="${id}">رفض</button>`;
  const list = blockers.length
    ? `<ul class="deletion-blockers">${blockers.map((blocker) => `<li>${escapeHtml(blocker.label)}</li>`).join('')}</ul>` : '';
  const actions = blockers.length
    ? `${deletionFileButton(request, true)}${decline}`
    : `${approve}${decline}${deletionFileButton(request)}`;
  const hint = blockers.length ? '<p class="deletion-note">«احذف» بيرجع لما يسدّ اللي عليه</p>' : '';
  return `<div class="deletion-state">${list}${notes.map((note) => `<p class="deletion-note">${escapeHtml(note)}</p>`).join('')}<div class="deletion-actions">${actions}</div>${hint}</div>`;
}

/** The box on top of the account's file, opened from a request. */
function deletionFileBoxHtml(request) {
  const blockers = deletionBlockers(request);
  const id = escapeHtml(request.id);
  const when = `${formatDisplayDate(request.requestedAt)} ${formatDisplayTime(request.requestedAt) || ''}`.trim();
  const reason = request.reasonLabel || 'ما كتبه';
  const list = blockers.length
    ? `<ul class="deletion-blockers">${blockers.map((blocker) => `<li>${escapeHtml(blocker.label)}</li>`).join('')}</ul>`
    : '<p class="deletion-clear"><i class="fas fa-circle-check" aria-hidden="true"></i> ما عليه إشي، بتقدر تحذفه.</p>';
  const approve = blockers.length ? '' : `<button type="button" class="deletion-btn danger" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="approveDeletionRequest" data-admin-arg-count="1" data-admin-arg-1="${id}">احذف الحساب</button>`;
  return `<section class="deletion-file-box" aria-label="طلب حذف حسابه">
    <h4><i class="fas fa-trash-can" aria-hidden="true"></i> طلب حذف حسابه · بيستنى قرارك</h4>
    <p class="deletion-file-why">السبب: ${escapeHtml(reason)}${request.reasonText ? ` «${escapeHtml(request.reasonText)}»` : ''} · <bdi>${escapeHtml(when)}</bdi></p>
    ${list}
    <div class="deletion-actions"><button type="button" class="deletion-btn danger-solid" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="declineDeletionRequest" data-admin-arg-count="1" data-admin-arg-1="${id}">رفض الحذف وابعتله رسالة</button>${approve}</div>
    ${blockers.length ? '<p class="deletion-note">«احذف» بيطلع لما يسدّ اللي عليه ويخلص طلباته.</p>' : ''}
  </section>`;
}

/** «تفاصيل»: the account's file in a popup, with the request on top while it waits. */
async function openDeletionRequestFile(requestId) {
  const request = deletionRequestsById.get(requestId);
  const kind = request && DELETION_FILE_KINDS[request.role];
  if (!kind || !request.publicId || typeof window.openAccountPopup !== 'function') return;
  await window.openAccountPopup(kind, request.publicId);
  if (request.status !== 'pending') return;
  const container = document.getElementById({ driver: 'driverResult', user: 'userResult', store: 'storeResult' }[kind]);
  if (!container || container.querySelector('.not-found')) return;
  container.querySelector('.deletion-file-box')?.remove();
  const holder = document.createElement('div');
  holder.innerHTML = deletionFileBoxHtml(request);
  container.prepend(holder.firstElementChild);
}

document.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-deletion-file]') : null;
  if (!button) return;
  event.preventDefault();
  openDeletionRequestFile(button.dataset.deletionFile);
});

/** After a decision the box on top of an open file is out of date. */
function removeDeletionFileBoxes() {
  document.querySelectorAll('.deletion-file-box').forEach((box) => box.remove());
}

// ================================================
// الاقتراحات: suggestions, improvements and feedback sent from the apps.
// ================================================
const FEEDBACK_CATEGORY_LABELS = {
  suggestion: 'اقتراح',
  improvement: 'تحسين',
  feedback: 'ملاحظة',
};

function feedbackStatusBadge(status) {
  return status === 'new'
    ? '<span class="report-status-badge in-review">جديد</span>'
    : '<span class="report-status-badge resolved">مقروء</span>';
}

let feedbackById = new Map();

/** The "carried out" checkbox (in the list and in the details window). */
function feedbackDoneCheckbox(item) {
  return `<input type="checkbox" class="feedback-done-check" title="عملنا هالاقتراح" aria-label="عملنا هالاقتراح"${item.implemented ? ' checked' : ''} data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="toggleFeedbackImplemented" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(item.id)}" data-admin-arg-2="${item.implemented ? 'true' : 'false'}">`;
}

// Who sent a suggestion.
const FEEDBACK_ROLE_LABELS = Object.freeze({ customer: 'زبون', provider: 'سائق', store: 'متجر' });

async function loadFeedback(page) {
  const container = document.getElementById('feedbackContent');
  if (!container) return;
  const params = new URLSearchParams();
  const status = document.getElementById('feedbackStatusFilter')?.value || '';
  const role = document.getElementById('feedbackRoleFilter')?.value || '';
  const implemented = document.getElementById('feedbackImplementedFilter')?.value || '';
  if (status) params.set('status', status);
  if (role) params.set('role', role);
  if (implemented) params.set('implemented', implemented);
  params.set('page', String(listPageToLoad('feedback', page)));
  try {
    const res = await adminFetch(`/admin/feedback?${params}`);
    const data = await res.json();
    const items = Array.isArray(data.items) ? data.items : [];
    if (listPagePastEnd(data, items)) {
      await loadFeedback(data.pages);
      return;
    }
    feedbackById = new Map(items.map((item) => [item.id, item]));
    if (items.length === 0) {
      container.innerHTML = '<div class="commissions-table-container"><h3>ما في اقتراحات</h3></div>';
      return;
    }
    const rows = items.map((item) => {
      const role = FEEDBACK_ROLE_LABELS[item.role] || 'زبون';
      const preview = String(item.message || '');
      const short = preview.length > 90 ? `${preview.slice(0, 90)}…` : preview;
      const classes = ['feedback-row'];
      if (item.status === 'new') classes.push('feedback-new');
      if (item.implemented) classes.push('feedback-implemented');
      // The whole row opens the details; the checkbox only ticks.
      return `<tr class="${classes.join(' ')}" tabindex="0" title="عرض تفاصيل الاقتراح" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openFeedbackDetail" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(item.id)}"><td class="feedback-done-cell">${feedbackDoneCheckbox(item)}</td><td><strong>${escapeHtml(item.fullName || '')}</strong><br><small>ID ${escapeHtml(item.publicId || '')}</small></td><td>${role}</td><td>${escapeHtml(FEEDBACK_CATEGORY_LABELS[item.category] || item.category || '')}</td><td class="feedback-message">${escapeHtml(short)}</td><td>${escapeHtml(formatDisplayDate(item.createdAt))}</td>${timeCell(item.createdAt)}<td>${feedbackStatusBadge(item.status)}${item.reply ? ' <span class="report-status-badge resolved">انرد عليه</span>' : ''}</td></tr>`;
    }).join('');
    // Carried out among all the suggestions this filter matches (every page).
    const doneCount = Number(data.implementedCount) || 0;
    container.innerHTML = `<div class="commissions-table-container"><h3>الاقتراحات (${escapeHtml(String(Number(data.newCount) || 0))} جديد · ${escapeHtml(String(doneCount))} عملناه)</h3><p class="feedback-hint">اكبس على أي اقتراح لتشوف تفاصيله، وعلّم مربع «عملناه» لما تعملوه.</p><table class="commissions-table"><thead><tr><th>عملناه</th><th>من مين</th><th>النوع</th><th>النوع</th><th>النص</th><th>التاريخ</th><th>الوقت</th><th>الحالة</th></tr></thead><tbody>${rows}</tbody></table>${listPagerHtml('feedback', data)}</div>`;
  } catch (err) { console.error('Error loading feedback:', err); }
}

function renderFeedbackDetail(item) {
  const role = FEEDBACK_ROLE_LABELS[item.role] || 'زبون';
  document.getElementById('feedbackDetailTitle').textContent =
    `${FEEDBACK_CATEGORY_LABELS[item.category] || item.category || ''} من ${item.fullName || ''}`;
  document.getElementById('feedbackDetailContent').innerHTML = `
    <div class="row"><span class="label">من مين</span><span class="value">${escapeHtml(item.fullName || '')} (${role})</span></div>
    <div class="row"><span class="label">ID</span><span class="value">${escapeHtml(item.publicId || '')}</span></div>
    <div class="row"><span class="label">النوع</span><span class="value">${escapeHtml(FEEDBACK_CATEGORY_LABELS[item.category] || item.category || '')}</span></div>
    <div class="row"><span class="label">تاريخ الإرسال</span><span class="value">${escapeHtml(formatDisplayDateTime(item.createdAt))}</span></div>
    <div class="row"><span class="label">الحالة</span><span class="value">${feedbackStatusBadge(item.status)}</span></div>
    <div class="row"><span class="label">عملناه</span><span class="value feedback-done-detail">${feedbackDoneCheckbox(item)} ${item.implemented ? `<span class="report-status-badge resolved">عملناه${item.implementedAt ? ` — ${escapeHtml(formatDisplayDateTime(item.implementedAt))}` : ''}</span>` : '<span class="report-status-badge in-review">لسا ما عملناه</span>'}</span></div>
    <div class="feedback-detail-message">${escapeHtml(item.message || '')}</div>
    ${feedbackReplyHtml(item)}`;
}

async function openFeedbackDetail(id) {
  const item = feedbackById.get(id);
  if (!item) return;
  renderFeedbackDetail(item);
  document.getElementById('feedbackDetailModal').classList.add('show');
  // Opening it is reading it, for an account that may mark it read (one
  // that may only read would be refused, and logged as refused).
  if (item.status === 'new' && adminCan('feedback.manage')) {
    try {
      const res = await adminFetch(`/admin/feedback/${encodeURIComponent(id)}/read`, { method: 'PUT' });
      const data = await res.json();
      if (data.success && data.item) {
        feedbackById.set(id, data.item);
        renderFeedbackDetail(data.item);
        loadFeedback();
        loadDashboardStats();
      }
    } catch (err) { /* stays new; nothing else to do */ }
  }
}

function closeFeedbackDetail() {
  document.getElementById('feedbackDetailModal').classList.remove('show');
}

async function toggleFeedbackImplemented(id, current) {
  const next = String(current) !== 'true';
  try {
    const res = await adminFetch(`/admin/feedback/${encodeURIComponent(id)}/implemented`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ implemented: next }),
    });
    const data = await res.json();
    if (!data.success) {
      adminAlert(data.message || 'ما قدرنا نحدّث الاقتراح');
    } else if (data.item) {
      feedbackById.set(id, data.item);
      const modal = document.getElementById('feedbackDetailModal');
      if (modal.classList.contains('show')) renderFeedbackDetail(data.item);
    }
  } catch (err) {
    adminAlert('ما قدرنا نحدّث الاقتراح');
  }
  loadFeedback();
  loadDashboardStats();
}

// js/feedback-reply.js
function sendFeedbackReply(id, seen) { saveFeedbackReply(id, seen); }

async function markAllFeedbackRead() {
  try {
    const res = await adminFetch('/admin/feedback/read-all', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) adminAlert(data.message || 'ما قدرنا نحدّث الاقتراحات. جرّب كمان مرة.');
  } catch (err) {
    adminAlert('ما قدرنا نحدّث الاقتراحات');
  }
  loadFeedback();
  loadDashboardStats();
}

// A new filter starts from the first page.
document.getElementById('feedbackStatusFilter')?.addEventListener('change', () => loadFeedback(1));
document.getElementById('feedbackRoleFilter')?.addEventListener('change', () => loadFeedback(1));
document.getElementById('feedbackImplementedFilter')?.addEventListener('change', () => loadFeedback(1));
document.getElementById('feedbackDetailModal')?.addEventListener('click', function (e) { if (e.target === this) closeFeedbackDetail(); });

let deletionRequestsById = new Map();

async function loadDeletionRequests(page) {
  const container = document.getElementById('deletionRequestsContent');
  if (!container) return;
  try {
    const res = await adminFetch(`/admin/deletion-requests?page=${listPageToLoad('deletion-requests', page)}`);
    const data = await res.json();
    const requests = Array.isArray(data.requests) ? data.requests : [];
    if (listPagePastEnd(data, requests)) {
      await loadDeletionRequests(data.pages);
      return;
    }
    deletionRequestsById = new Map(requests.map((request) => [request.id, request]));
    if (requests.length === 0) {
      container.innerHTML = '<div class="commissions-table-container"><h3>ما في طلبات حذف حسابات</h3></div>';
      return;
    }
    const rows = requests.map((request) => {
      const role = { provider: 'سائق', store: 'متجر' }[request.role] || 'زبون';
      const via = request.via === 'web' ? ' · من صفحة الموقع' : '';
      const kind = DELETION_FILE_KINDS[request.role];
      const name = request.liveAccount && kind && request.publicId
        ? quickAccountLink(kind, request.publicId, request.fullName || '')
        : escapeHtml(request.fullName || '');
      // copyable.js adds the copy marks to the ID, the email and the phone.
      const email = request.email ? `<div class="deletion-meta deletion-ltr">${escapeHtml(request.email)}</div>` : '';
      const phone = request.phone ? `<div class="deletion-meta"><i class="fas fa-phone" aria-hidden="true"></i> <bdi dir="ltr">${escapeHtml(request.phone)}</bdi></div>` : '';
      return `<tr><td class="deletion-who"><strong>${name}</strong><div class="deletion-meta">${role}${via} · <bdi>ID ${escapeHtml(request.publicId || '—')}</bdi></div>${email}${phone}</td><td>${deletionReasonCell(request.reasonLabel, request.reasonText)}</td><td class="deletion-when">${escapeHtml(formatDisplayDate(request.requestedAt))}<div class="deletion-meta"><bdi dir="ltr">${escapeHtml(formatDisplayTime(request.requestedAt) || '')}</bdi></div></td><td>${deletionStateHtml(request)}</td></tr>`;
    }).join('');
    container.innerHTML = `<div class="commissions-table-container deletion-list"><h3>طلبات حذف الحسابات</h3><table class="deletion-table"><thead><tr><th>صاحب الحساب</th><th>السبب</th><th>الوقت</th><th>الحالة</th></tr></thead><tbody>${rows}</tbody></table>${listPagerHtml('deletion-requests', data)}</div>`;
  } catch (err) { console.error('Error loading deletion requests:', err); }
}

/** Why the owner asked: the reason picked in the app, and their own words. */
function deletionReasonCell(label, text) {
  if (!label && !text) return '<small class="deletion-reason-none">ما كتبه (نسخة قديمة من التطبيق)</small>';
  return `<div class="deletion-reason"><strong>${escapeHtml(label || 'سبب آخر')}</strong>${text ? `<p>«${escapeHtml(text)}»</p>` : ''}</div>`;
}

/** A store: what stops its deletion (open orders, goods out, fees owed). */
async function approveDeletionRequest(requestId) {
  const request = deletionRequestsById.get(requestId) || {};
  const warnings = [];
  // What still blocks it is refused by the server; the button is hidden then.
  if (Number(request.openOrders) > 0) {
    warnings.push(`لديه ${request.openOrders} طلب لسا ما اكتمل، ورح ينلغى.`);
  }
  const question = `${warnings.length ? `${warnings.join('\n')}\n\n` : ''}نحذف حساب ${request.fullName || ''} ؟ بينتقل لـ«حسابات محذوفة»، وبينمسح نهائياً بعد 3 شهور.`;
  if (!await adminConfirm(question)) return;
  try {
    const res = await adminFetch(`/admin/deletion-requests/${encodeURIComponent(requestId)}/approve`, { method: 'POST' });
    const data = await res.json();
    adminAlert(data.message || (data.success ? 'انحذف الحساب' : 'ما قدرنا نحذف الحساب'));
    if (data.success) removeDeletionFileBoxes();
    loadDeletionRequests();
    loadDashboardStats();
  } catch (err) { adminAlert('صار خطأ'); }
}

// Declining keeps the account; the reason reaches its owner in the app, and
// a message by SMS or WhatsApp from the owner's phone (signup-message.js).
function declineDeletionRequest(requestId) {
  const request = deletionRequestsById.get(requestId);
  if (!request) return;
  showDeletionRefusal(request, async (reason) => {
    const res = await adminFetch(`/admin/deletion-requests/${encodeURIComponent(requestId)}/decline`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json();
    if (data.success) removeDeletionFileBoxes();
    loadDeletionRequests();
    loadDashboardStats();
    return data;
  });
}

// ================================================
// حسابات محذوفة: تُحفظ 3 أشهر ثم تُمسح (routes/adminDeletedAccounts.js)
// ================================================
const DELETED_ACCOUNTS_PAGE_SIZE = 20;
const deletedAccountsState = { role: 'customer', query: '', pages: 1 };
let deletedAccountsById = new Map();
// The account whose details window is open: { id, ordersPage, orders }.
let deletedAccountOpen = null;

const DELETED_ACCOUNT_SOURCES = Object.freeze({
  drivers_page: 'من صفحة السائقين',
  users_page: 'من صفحة الزبائن',
  stores_page: 'من صفحة المتاجر',
  deletion_request: 'بطلب من صاحب الحساب',
});

function deletedAccountInitials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((word) => Array.from(word)[0]).join('') || '؟';
}

/** "حُذف 20/11/2026 · بطلب من صاحب الحساب · بموافقة: سارة" */
function deletedAccountHow(account) {
  const by = account.deletedBy || {};
  const who = by.isOwner ? 'المالك' : String(by.name || '').trim();
  const parts = [`حُذف ${formatDisplayDate(account.deletedAt)}`];
  if (DELETED_ACCOUNT_SOURCES[account.source]) parts.push(DELETED_ACCOUNT_SOURCES[account.source]);
  if (who) parts.push(account.source === 'deletion_request' ? `بموافقة: ${who}` : `حذفه: ${who}`);
  return parts.join(' · ');
}

/** "سبب الحذف: الطلبات قليلة — «...»", or '' when none was given. */
function deletedAccountReason(account) {
  const label = String(account.deletionReason?.label || '').trim();
  const text = String(account.deletionReason?.text || '').trim();
  if (!label && !text) return '';
  return `سبب الحذف: ${label || 'سبب آخر'}${text ? ` — «${text}»` : ''}`;
}

function deletedAccountPurgeChip(account) {
  const days = Math.max(0, Number(account.daysLeft) || 0);
  const text = days === 0 ? 'بينمسح اليوم' : days === 1 ? 'بينمسح خلال يوم' : `بينمسح بعد ${days} يوم`;
  return `<span class="dacc-chip" data-tone="${days <= 7 ? 'danger' : 'warn'}"><i class="fas fa-hourglass-half" aria-hidden="true"></i> ${escapeHtml(text)}</span>`;
}

function deletedAccountButton(action, id, label, icon, tone = '') {
  return `<button type="button" class="dacc-btn"${tone ? ` data-tone="${tone}"` : ''} data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${action}" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(id)}"><i class="fas fa-${icon}" aria-hidden="true"></i> ${label}</button>`;
}

function deletedAccountRow(account) {
  const meta = [
    account.publicId ? escapeHtml(`#${account.publicId}`) : '',
    account.phone ? `<bdi dir="ltr">${escapeHtml(account.phone)}</bdi>` : '',
    account.email ? escapeHtml(account.email) : '',
  ].filter(Boolean).map((part) => `<span>${part}</span>`).join('');
  return `<div class="dacc-row">
    <div class="dacc-ini" aria-hidden="true">${escapeHtml(deletedAccountInitials(account.fullName))}</div>
    <div class="dacc-info">
      <span class="dacc-name">${escapeHtml(account.storeName ? `${account.storeName} — ${account.fullName || ''}` : (account.fullName || 'بدون اسم'))}</span>
      <span class="dacc-meta">${meta}</span>
      <span class="dacc-gone">${escapeHtml(deletedAccountHow(account))}</span>
      ${deletedAccountReason(account) ? `<span class="dacc-reason"><i class="fas fa-comment-dots" aria-hidden="true"></i> ${escapeHtml(deletedAccountReason(account))}</span>` : ''}
    </div>
    ${deletedAccountPurgeChip(account)}
    <div class="dacc-acts">
      ${deletedAccountButton('openDeletedAccount', account.id, 'التفاصيل', 'eye')}
      ${deletedAccountButton('restoreDeletedAccount', account.id, 'استرجاع', 'rotate-left')}
      ${deletedAccountButton('purgeDeletedAccount', account.id, 'امسحه نهائياً', 'trash', 'danger')}
    </div>
  </div>`;
}

/**
 * The list of the tab on screen. [more] adds the next page under it
 * ("عرض المزيد"); otherwise the pages already shown are loaded again.
 */
async function loadDeletedAccounts({ more = false } = {}) {
  const container = document.getElementById('deletedAccountsContent');
  if (!container) return;
  const pages = more ? deletedAccountsState.pages + 1 : deletedAccountsState.pages;
  const params = new URLSearchParams({
    role: deletedAccountsState.role,
    page: '1',
    pageSize: String(Math.min(100, DELETED_ACCOUNTS_PAGE_SIZE * pages)),
  });
  if (deletedAccountsState.query) params.set('q', deletedAccountsState.query);
  try {
    const res = await adminFetch(`/admin/deleted-accounts?${params}`);
    const data = await res.json();
    if (!res.ok || data.success === false) {
      container.innerHTML = `<div class="dacc-empty">${escapeHtml(data.message || 'ما قدرنا نحمّل الحسابات المحذوفة.')}</div>`;
      return;
    }
    deletedAccountsState.pages = pages;
    const counts = data.counts || {};
    ['customer', 'provider', 'store'].forEach((role) => {
      const count = document.getElementById(`deletedAccountsCount-${role}`);
      if (count) count.textContent = String(Number(counts[role]) || 0);
    });
    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    deletedAccountsById = new Map(accounts.map((account) => [account.id, account]));
    if (accounts.length === 0) {
      container.innerHTML = `<div class="dacc-empty">${deletedAccountsState.query ? 'ما في إشي بهالبحث.' : 'ما في حسابات محذوفة هون.'}</div>`;
      return;
    }
    const moreButton = Number(data.total) > accounts.length
      ? `<div class="dacc-more"><button type="button" class="dacc-btn" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="loadMoreDeletedAccounts" data-admin-arg-count="0"><i class="fas fa-chevron-down" aria-hidden="true"></i> عرض المزيد</button></div>`
      : '';
    container.innerHTML = `<div class="dacc-list">${accounts.map(deletedAccountRow).join('')}</div>${moreButton}`;
  } catch (err) {
    console.error('Error loading deleted accounts:', err);
    container.innerHTML = '<div class="dacc-empty">ما قدرنا نحمّل الحسابات المحذوفة.</div>';
  }
}

function loadMoreDeletedAccounts() {
  return loadDeletedAccounts({ more: true });
}

function showDeletedAccountsTab(role) {
  deletedAccountsState.role = ['provider', 'store'].includes(role) ? role : 'customer';
  deletedAccountsState.pages = 1;
  ['customer', 'provider', 'store'].forEach((each) => {
    document.getElementById(`deletedAccountsTab-${each}`)
      ?.setAttribute('aria-selected', String(each === deletedAccountsState.role));
  });
  return loadDeletedAccounts();
}

document.getElementById('deletedAccountsSearchForm')?.addEventListener('submit', (event) => {
  event.preventDefault();
  deletedAccountsState.query = (document.getElementById('deletedAccountsSearch')?.value || '').trim();
  deletedAccountsState.pages = 1;
  loadDeletedAccounts();
});

let deletedAccountsSearchTimer = null;
document.getElementById('deletedAccountsSearch')?.addEventListener('input', (event) => {
  clearTimeout(deletedAccountsSearchTimer);
  deletedAccountsSearchTimer = setTimeout(() => {
    const query = String(event.target.value || '').trim();
    if (query === deletedAccountsState.query) return;
    deletedAccountsState.query = query;
    deletedAccountsState.pages = 1;
    loadDeletedAccounts();
  }, 350);
});

function deletedAccountKv(label, value) {
  return `<div class="dacc-kv"><b>${escapeHtml(label)}</b><span>${value || '—'}</span></div>`;
}

function deletedAccountOrderRows(orders) {
  return orders.map((order) => `<tr><td>${quickOrderNumber(order.id)}</td><td>${escapeHtml(formatDisplayDate(order.createdAt))}</td><td>${escapeHtml(deletedAccountOrderStatus(order))}</td><td>${Number(order.price) > 0 ? `${shekels(order.price)}` : '—'}</td></tr>`).join('');
}

/** A store's orders have their own states (StoreOrder). */
function deletedAccountOrderStatus(order) {
  return order.type === 'store'
    ? storeOrderStatusText(order)
    : adminOrderStatusLabel(order.status);
}

function deletedAccountOrdersMore(orders) {
  return Number(orders.page) < Number(orders.pages)
    ? `<button type="button" class="dacc-btn" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="loadMoreDeletedAccountOrders" data-admin-arg-count="0"><i class="fas fa-chevron-down" aria-hidden="true"></i> عرض المزيد</button>`
    : '';
}

function renderDeletedAccount(account) {
  const isDriver = account.role === 'provider';
  const personal = account.personal || {};
  const phones = (personal.phones || [])
    .map((phone) => `<bdi dir="ltr">${escapeHtml(phone.number)}</bdi>${phone.primary ? ' (أساسي)' : ''}`)
    .join('، ');
  const place = [personal.governorate, personal.area].filter(Boolean).join(' — ');

  const reason = deletedAccountReason(account);
  let html = `<div class="dacc-banner"><i class="fas fa-clock-rotate-left" aria-hidden="true"></i> ${escapeHtml(deletedAccountHow(account))}. بينمسح نهائياً يوم ${escapeHtml(formatDisplayDate(account.purgeAt))}.${reason ? `<br>${escapeHtml(reason)}` : ''}</div>`;

  html += `<section class="dacc-sec"><h3><i class="fas fa-id-card" aria-hidden="true"></i> البيانات الشخصية</h3><div class="dacc-grid">
    ${deletedAccountKv('الاسم', escapeHtml(personal.fullName))}
    ${deletedAccountKv('رقم الحساب', personal.publicId ? `#${escapeHtml(personal.publicId)}` : '')}
    ${deletedAccountKv('الهاتف', phones)}
    ${deletedAccountKv('الإيميل', escapeHtml(personal.email))}
    ${deletedAccountKv('المحافظة والمنطقة', escapeHtml(place))}
    ${deletedAccountKv('تاريخ التسجيل', escapeHtml(formatDisplayDate(personal.createdAt)))}
    ${isDriver && personal.licenseNotAvailable ? deletedAccountKv('رخصة القيادة', 'مش موجودة') : ''}
    ${deletedAccountKv('آخر ظهور', escapeHtml(formatDisplayDateTime(personal.lastSeenAt)))}
  </div></section>`;

  if (account.store) {
    const store = account.store;
    const storePlace = [store.governorate, store.area].filter(Boolean).join(' — ');
    const plan = { subscription: 'اشتراك شهري', commission: 'عمولة على كل طلب' }[store.plan] || 'بلا رسوم';
    html += `<section class="dacc-sec"><h3><i class="fas fa-store" aria-hidden="true"></i> المتجر</h3><div class="dacc-grid">
      ${deletedAccountKv('اسم المتجر', escapeHtml(store.name))}
      ${deletedAccountKv('نوع المتجر', escapeHtml(store.section))}
      ${deletedAccountKv('هاتف المتجر', store.phone ? `<bdi dir="ltr">${escapeHtml(store.phone)}</bdi>` : '')}
      ${deletedAccountKv('المكان', escapeHtml(storePlace))}
      ${deletedAccountKv('طريقة الرسوم', escapeHtml(plan))}
      ${deletedAccountKv('تاريخ القبول', escapeHtml(formatDisplayDate(store.approvedAt)))}
      ${deletedAccountKv('الوصف', escapeHtml(store.description))}
    </div><p class="dacc-muted">لما ترجّعه بيرجع المتجر مسكّر، وصاحبه بيفتحه من التطبيق.</p></section>`;
  }

  if (isDriver || (account.documents || []).length) {
    const documents = account.documents || [];
    html += `<section class="dacc-sec"><h3><i class="fas fa-file-lines" aria-hidden="true"></i> الوثائق (${documents.length})</h3>`;
    if (documents.length === 0) {
      html += '<p class="dacc-muted">ما في وثائق.</p>';
    } else {
      html += '<div class="ddoc-list">';
      for (const entry of documents) {
        const isPdf = entry.contentType === 'application/pdf';
        const url = `/admin/deleted-accounts/${encodeURIComponent(account.id)}/documents/${encodeURIComponent(entry.id)}`;
        const uploader = String(entry.uploadedByName || '').trim();
        const meta = [
          driverDocumentTypeText(entry.contentType),
          formatProviderDocumentBytes(entry.size),
          uploader || entry.byDriver ? formatProviderDocumentDate(entry.uploadedAt) : 'بعتها لما سجّل',
          ...(entry.byDriver ? ['بعتها السائق'] : []),
        ].join(' · ');
        html += '<div class="ddoc-row">'
          + `<div class="ddoc-thumb" data-type="${isPdf ? 'pdf' : 'image'}"><i class="fas fa-${isPdf ? 'file-pdf' : 'image'}" aria-hidden="true"></i></div>`
          + `<div class="ddoc-info"><span class="ddoc-kind">${escapeHtml(driverDocumentLabel(entry))}</span><span class="ddoc-meta">${escapeHtml(meta)}</span></div>`
          + '<div class="ddoc-acts">'
          + `<a class="ddoc-btn" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><i class="fas fa-eye" aria-hidden="true"></i> عرض</a>`
          + `<a class="ddoc-btn" href="${escapeHtml(`${url}?download=1`)}" download><i class="fas fa-download" aria-hidden="true"></i> تنزيل</a>`
          + '</div></div>';
      }
      html += '</div>';
    }
    html += '</section>';
  }

  const orders = account.orders || {};
  const statusChips = Object.entries(orders.statusCounts || {})
    .map(([status, count]) => `<span class="dacc-chip">${escapeHtml(deletedAccountOrderStatus({ status, type: account.role === 'store' ? 'store' : '' }))} ${escapeHtml(String(count))}</span>`)
    .join(' ');
  html += `<section class="dacc-sec"><h3><i class="fas fa-box" aria-hidden="true"></i> الطلبات (${escapeHtml(String(Number(orders.total) || 0))})</h3>`;
  if (!Number(orders.total)) {
    html += '<p class="dacc-muted">ما في طلبات.</p>';
  } else {
    html += `<div class="dacc-acts">${statusChips}</div>
      <table class="dacc-table"><thead><tr><th>الطلب</th><th>التاريخ</th><th>الحالة</th><th>السعر</th></tr></thead><tbody id="deletedAccountOrders">${deletedAccountOrderRows(orders.orders || [])}</tbody></table>
      <div class="dacc-more" id="deletedAccountOrdersMore">${deletedAccountOrdersMore(orders)}</div>`;
  }
  html += '</section>';

  if (account.commission) {
    const last = account.commission.lastPayment;
    html += `<section class="dacc-sec"><h3><i class="fas fa-coins" aria-hidden="true"></i> العمولة وقت ما انحذف</h3><div class="dacc-grid">
      ${deletedAccountKv('اللي كان عليه', `${shekels(account.commission.due)}`)}
      ${deletedAccountKv('آخر دفعة', last ? `${shekels(last.amount)} — ${escapeHtml(formatDisplayDate(last.paidAt))}` : 'ما في دفعات')}
    </div></section>`;
  }

  const messages = account.supportMessages || [];
  html += '<section class="dacc-sec"><h3><i class="fas fa-comments" aria-hidden="true"></i> محادثة الدعم</h3>';
  html += messages.length
    ? `<div class="dacc-chat">${messages.map((message) => `<div class="dacc-msg" data-from="${message.sender === 'admin' ? 'admin' : 'user'}">${message.imageId ? `${escapeHtml(message.caption || '')}${adminCan('chat.view') ? supportPictureHtml(message) : ' 📷 صورة'}` : escapeHtml(message.text)}<small>${message.kind === 'auto' ? `${SUPPORT_AUTO_NAME} · ` : message.sender === 'admin' ? 'فريق الدعم · ' : ''}${escapeHtml(formatDisplayDateTime(message.createdAt))}</small></div>`).join('')}</div>`
    : '<p class="dacc-muted">ما في رسائل.</p>';
  html += '</section>';

  const ratings = account.ratings || {};
  const reports = account.reports || {};
  html += `<section class="dacc-sec"><h3><i class="fas fa-star-half-stroke" aria-hidden="true"></i> الشكاوى والتقييمات</h3><div class="dacc-grid">
    ${deletedAccountKv('التقييم', ratings.count ? `${escapeHtml(String(ratings.average))} من 5 (${escapeHtml(String(ratings.count))} تقييم)` : 'ما في تقييمات')}
    ${deletedAccountKv(isDriver ? 'شكاوى عليه' : 'شكاوى على الحساب', reports.count ? `${escapeHtml(String(reports.count))}${reports.open ? ` (${escapeHtml(String(reports.open))} مفتوح)` : ' (مغلقة)'}` : 'ما في')}
  </div></section>`;

  html += `<div class="dacc-danger-zone"><p>«رجّع الحساب» بيرجّعه زي ما كان بكل بياناته ووثائقه. و«امسحه نهائياً» ما إله رجعة.</p><div class="dacc-acts">
    ${deletedAccountButton('restoreDeletedAccount', account.id, 'رجّع الحساب', 'rotate-left', 'primary')}
    ${deletedAccountButton('purgeDeletedAccount', account.id, 'امسحه نهائياً هلأ', 'trash', 'danger-solid')}
  </div></div>`;

  document.getElementById('deletedAccountName').textContent = `${account.fullName || 'حساب'} — ${isDriver ? 'سائق محذوف' : 'زبون محذوف'}`;
  document.getElementById('deletedAccountBody').innerHTML = html;
}

async function openDeletedAccount(id) {
  try {
    const res = await adminFetch(`/admin/deleted-accounts/${encodeURIComponent(id)}`);
    const data = await res.json();
    if (!res.ok || data.success === false || !data.account) {
      adminAlert(data.message || 'ما قدرنا نفتح الحساب المحذوف.');
      if (res.status === 404) loadDeletedAccounts();
      return;
    }
    deletedAccountOpen = {
      id,
      ordersPage: Number(data.account.orders?.page) || 1,
      orders: Array.isArray(data.account.orders?.orders) ? data.account.orders.orders : [],
    };
    renderDeletedAccount(data.account);
    document.getElementById('deletedAccountModal').classList.add('show');
  } catch (err) { adminAlert('صار خطأ'); }
}

async function loadMoreDeletedAccountOrders() {
  if (!deletedAccountOpen) return;
  const page = deletedAccountOpen.ordersPage + 1;
  try {
    const res = await adminFetch(`/admin/deleted-accounts/${encodeURIComponent(deletedAccountOpen.id)}/orders?page=${page}`);
    const data = await res.json();
    if (!res.ok || data.success === false) {
      adminAlert(data.message || 'ما قدرنا نحمّل الطلبات.');
      return;
    }
    deletedAccountOpen.ordersPage = Number(data.page) || page;
    deletedAccountOpen.orders = [...deletedAccountOpen.orders, ...(data.orders || [])];
    const rows = document.getElementById('deletedAccountOrders');
    if (rows) rows.innerHTML = deletedAccountOrderRows(deletedAccountOpen.orders);
    const more = document.getElementById('deletedAccountOrdersMore');
    if (more) more.innerHTML = deletedAccountOrdersMore(data);
  } catch (err) { adminAlert('صار خطأ'); }
}

function closeDeletedAccount() {
  document.getElementById('deletedAccountModal').classList.remove('show');
  deletedAccountOpen = null;
}
document.getElementById('deletedAccountModal')?.addEventListener('click', function (e) { if (e.target === this) closeDeletedAccount(); });

function deletedAccountName(id) {
  const fromList = deletedAccountsById.get(id)?.fullName;
  const fromWindow = deletedAccountOpen?.id === id
    ? document.getElementById('deletedAccountName')?.textContent.split(' — ')[0]
    : '';
  return fromList || fromWindow || '';
}

async function restoreDeletedAccount(id) {
  const name = deletedAccountName(id);
  if (!await adminConfirm(`ترجّع حساب ${name}؟ بيرجع بنفس بياناته ووثائقه، وبيدخل بنفس كلمة السر.`)) return;
  try {
    const res = await adminFetch(`/admin/deleted-accounts/${encodeURIComponent(id)}/restore`, { method: 'POST' });
    const data = await res.json();
    if (data.success) closeDeletedAccount();
    adminAlert(data.message || (data.success ? 'رجع الحساب' : 'ما قدرنا نرجّع الحساب'));
    loadDeletedAccounts();
  } catch (err) { adminAlert('صار خطأ'); }
}

async function purgeDeletedAccount(id) {
  const name = deletedAccountName(id);
  if (!await adminConfirm(`نمسح حساب ${name} نهائياً هلأ؟ بتنمسح بياناته ووثائقه ومحادثاته، وما إلها رجعة.`)) return;
  try {
    const res = await adminFetch(`/admin/deleted-accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data.success) closeDeletedAccount();
    adminAlert(data.message || (data.success ? 'انمسح نهائياً' : 'ما انحذف'));
    loadDeletedAccounts();
  } catch (err) { adminAlert('صار خطأ'); }
}

// ================================================
// 13. الإرسال الجماعي
// ================================================
// Audiences with a broadcast on its way: a second click does not send it again.
const broadcastsSending = new Set();

// Each broadcast audience: its form's fields and how a recipient is called.
const BROADCAST_TARGETS = Object.freeze({
  drivers: { title: 'driverBroadcastTitle', body: 'driverBroadcastBody', result: 'driverBroadcastResult', archive: 'driverBroadcastArchive', label: 'سائق' },
  users: { title: 'userBroadcastTitle', body: 'userBroadcastBody', result: 'userBroadcastResult', archive: 'userBroadcastArchive', label: 'مستخدم' },
  stores: { title: 'storeBroadcastTitle', body: 'storeBroadcastBody', result: 'storeBroadcastResult', archive: 'storeBroadcastArchive', label: 'متجر' },
});
const BROADCAST_PAGES = Object.freeze({ 'broadcast-drivers': 'drivers', 'broadcast-users': 'users', 'broadcast-stores': 'stores' });

// «لمين الرسالة؟» (the owner, 2026-12-22): everyone, the verified accounts
// (blue badge) only, or the others only; each choice shows how many it reaches.
const BROADCAST_GROUP_NAMES = Object.freeze({
  drivers: { all: 'كل السائقين', verified: 'السائقين اللي عليهم العلامة الزرقا', unverified: 'السائقين بدون العلامة الزرقا', one: 'سائق', many: 'سائقين' },
  users: { all: 'كل الزبائن', verified: 'الزبائن اللي عليهم العلامة الزرقا', unverified: 'الزبائن بدون العلامة الزرقا', one: 'زبون', many: 'زبائن' },
  stores: { all: 'كل المتاجر', verified: 'المتاجر اللي عليها العلامة الزرقا', unverified: 'المتاجر بدون العلامة الزرقا', one: 'متجر', many: 'متاجر' },
});

/** «1 سائق», «5 سائقين», «73 سائق»: Arabic takes the plural from 2 to 10. */
function broadcastPeople(target, count) {
  const n = Number(count) || 0;
  const names = BROADCAST_GROUP_NAMES[target];
  return `${n} ${n >= 2 && n <= 10 ? names.many : names.one}`;
}
const broadcastCounts = {};

function broadcastAudienceBox(target) {
  return document.querySelector(`[data-broadcast-audience="${target}"]`);
}

function selectedBroadcastAudience(target) {
  return broadcastAudienceBox(target)?.querySelector('input[type="radio"]:checked')?.value || 'all';
}

/** «12 سائق»: how many one choice reaches. */
function broadcastCountText(target, count) {
  if (count === undefined) return '…';
  return count === 0 ? 'ولا حدا هلأ' : broadcastPeople(target, count);
}

function renderBroadcastAudience(target) {
  const box = broadcastAudienceBox(target);
  if (!box) return;
  const counts = broadcastCounts[target] || {};
  box.querySelectorAll('[data-audience-count]').forEach((element) => {
    element.textContent = broadcastCountText(target, counts[element.dataset.audienceCount]);
  });
  const audience = selectedBroadcastAudience(target);
  const count = counts[audience];
  const label = document.querySelector(`button[data-admin-arg-1="${target}"] [data-broadcast-send-label]`);
  if (label && broadcastPlaceMissing(target)) {
    label.textContent = 'اختار المحافظة أول';
  } else if (label) {
    label.textContent = `إرسال إلى ${BROADCAST_GROUP_NAMES[target][audience]}${broadcastPlaceText(target)}${count === undefined ? '' : ` (${count})`}`;
  }
}

async function loadBroadcastCounts(target) {
  if (!broadcastAudienceBox(target)) return;
  const place = broadcastPlaceQuery(target);
  try {
    const res = await adminFetch(`/admin/broadcast/counts/${target}${place}`);
    if (!res.ok) return;
    const counts = await res.json();
    // Another place was chosen meanwhile: its own numbers are coming.
    if (place !== broadcastPlaceQuery(target)) return;
    broadcastCounts[target] = counts;
  } catch (_) {
    // The choices still work; only the numbers are missing.
  }
  renderBroadcastAudience(target);
}

document.addEventListener('change', (event) => {
  const box = event.target.closest?.('[data-broadcast-audience]');
  if (box) renderBroadcastAudience(box.dataset.broadcastAudience);
});

function setBroadcastButtonBusy(target, busy) {
  document.querySelectorAll('button.btn-send').forEach((button) => {
    if (
      button.getAttribute('data-admin-action') === 'sendBroadcast'
      && button.getAttribute('data-admin-arg-1') === target
    ) {
      button.disabled = busy;
    }
  });
}

async function sendBroadcast(target) {
  if (broadcastsSending.has(target)) return;
  const fields = BROADCAST_TARGETS[target];
  if (!fields) return;
  const titleInput = document.getElementById(fields.title);
  const bodyInput = document.getElementById(fields.body);
  const resultDiv = document.getElementById(fields.result);
  const title = titleInput.value.trim();
  const body = bodyInput.value.trim();

  if (!title || !body) {
    resultDiv.className = 'broadcast-result error';
    resultDiv.textContent = 'اكتب عنوان ونص الرسالة.';
    return;
  }

  // The picture, the button and the time (js/broadcast-form.js).
  const extras = broadcastExtras(target);
  if (extras.error) {
    resultDiv.className = 'broadcast-result error';
    resultDiv.textContent = extras.error;
    return;
  }

  if (broadcastPlaceMissing(target)) {
    resultDiv.className = 'broadcast-result error';
    resultDiv.textContent = 'اختار المحافظة أول: رسالتك بتوصل لمحافظة وحدة من محافظاتك.';
    return;
  }

  const audience = selectedBroadcastAudience(target);
  // Where (js/place-picks.js): everywhere unless a place was chosen.
  const place = broadcastPlace(target);
  const groupName = `${BROADCAST_GROUP_NAMES[target][audience]}${broadcastPlaceText(target)}`;

  broadcastsSending.add(target);
  setBroadcastButtonBusy(target, true);
  try {
    // To whom, how many and what (the owner, 2026-12-23): it reaches them
    // all at once, and what shows on the phones cannot be taken back. The
    // number as it is now.
    await loadBroadcastCounts(target);
    const count = broadcastCounts[target]?.[audience];
    const howMany = count === undefined ? 'العدد ما قدرنا نعرفه هلّق' : broadcastCountText(target, count);
    const text = `«${title}»\n${body}${broadcastExtrasText(extras, target)}`;
    if (!await adminConfirm(extras.sendAt
      ? `بتنبعت هالرسالة لحالها ${broadcastMomentText(extras.sendAt)} إلى: ${groupName} (هلأ ${howMany}، والعدد بينحسب وقتها).\n\n${text}\n\nبتقدر تعدّلها أو تلغيها لحد وقتها. أحفظها؟`
      : `بتنبعت هالرسالة إلى: ${groupName} (${howMany}).\n\n${text}\n\nبعد ما تنبعت بتقدر تعدّلها أو تسحبها من التطبيق لمدة 7 أيام، بس الإشعار اللي بيطلع على الجوالات ما بيرجع. أبعتها؟`)) return;

    const res = await adminFetch(...await broadcastCall(target, { title, body, audience, ...place }, extras));
    const data = await res.json();
    if (data.success && extras.sendAt) {
      resultDiv.className = 'broadcast-result success';
      resultDiv.textContent = data.message;
      clearBroadcastForm(target);
      loadScheduledBroadcasts(target);
    } else if (data.success) {
      resultDiv.className = 'broadcast-result success';
      resultDiv.innerHTML = `تم إرسال الرسالة إلى <strong>${escapeHtml(groupName)}</strong>: <strong>${escapeHtml(broadcastPeople(target, data.count))}</strong>.<br><span data-presentation="p028">العنوان: ${escapeHtml(title)}</span><br><span data-presentation="p028">تم الإرسال في: ${escapeHtml(formatDisplayDateTime(data.sentAt))}</span>`;
      // The new message is at the top of the first page.
      loadBroadcastArchive(target, 1);
      loadBroadcastCounts(target);
    } else {
      resultDiv.className = 'broadcast-result error';
      resultDiv.textContent = data.message;
      // Changed or sent meanwhile: the list says what is so.
      if (extras.sendAt) loadScheduledBroadcasts(target);
    }
  } catch (err) {
    resultDiv.className = 'broadcast-result error';
    // A picture that does not fit says so itself.
    resultDiv.textContent = extras.file && /صورة/.test(err?.message) ? err.message : 'ما انبعتت';
  } finally {
    broadcastsSending.delete(target);
    setBroadcastButtonBusy(target, false);
  }
}

// The buttons of a sent message (js/broadcast-changes.js, loaded after this
// file).
function editBroadcast(_target, id) { openBroadcastEdit(id); }
function withdrawBroadcast(_target, id) { confirmBroadcastWithdraw(id); }
// Of a message waiting for its time (js/broadcast-form.js), and who did not
// read one that was sent (js/broadcast-reads.js).
function editScheduledBroadcast(target, id) { openScheduledEdit(target, id); }
function cancelScheduledBroadcast(target, id) { confirmScheduledCancel(target, id); }
function seenScheduledBroadcast(target, id) { changeScheduled(target, id, 'seen'); }
function showBroadcastUnread(target, id) { openBroadcastUnread(target, id); }
function openMissedBroadcast(target) { navigateTo(`broadcast-${target}`); }

async function loadBroadcastArchive(target, page) {
  const fields = BROADCAST_TARGETS[target];
  const container = fields && document.getElementById(fields.archive);
  if (!container) return;
  const list = `broadcast-${target}`;

  try {
    const res = await adminFetch(`/admin/broadcast/archive/${target}?page=${listPageToLoad(list, page)}`);
    const data = await res.json();
    loadScheduledBroadcasts(target);
    const messages = data && Array.isArray(data.messages) ? data.messages : [];

    if (listPagePastEnd(data, messages)) {
      await loadBroadcastArchive(target, data.pages);
      return;
    }

    if (messages.length === 0) {
      container.innerHTML =
        '<p>ما في رسائل مرسلة خلال آخر سنة.</p>';
      return;
    }

    container.innerHTML = messages
      .map((message) => {
        const sentAt = message.sentAt
          ? formatDisplayDateTime(message.sentAt)
          : '';

        return `<div class="archive-item${message.withdrawnAt ? ' is-withdrawn' : ''}">
          <div class="archive-title">${escapeHtml(message.title)}</div>
          <div class="archive-body">${escapeHtml(message.body)}</div>
          ${broadcastExtrasLine(message)?.outerHTML || ''}
          ${broadcastReadsHtml(target, message)}
          ${broadcastChangesHtml(target, message)}
          <div class="archive-meta">
            <span>${message.audience && message.audience !== 'all' ? `<b class="archive-audience">${escapeHtml(BROADCAST_GROUP_NAMES[target][message.audience] || '')}</b> · ` : ''}${escapeHtml(broadcastPeople(target, message.recipientCount))} · ${escapeHtml(message.where || 'كل المحافظات')}</span>
            <span>${escapeHtml(sentAt)}</span>
          </div>
        </div>`;
      })
      .join('') + listPagerHtml(list, data);
  } catch (err) {
    container.innerHTML = '<p>ما قدرنا نحمّل الرسائل اللي انبعتت. جرّب كمان مرة.</p>';
  }
}

// ================================================
// 13b. إشعار تحديث التطبيق
// ================================================
// Sent by hand once the new version is live in Google Play
// (routes/adminAppUpdate.js); a second click does not send it again.
let appUpdateSending = false;

async function sendAppUpdate() {
  if (appUpdateSending) return;
  const resultDiv = document.getElementById('appUpdateResult');
  const versionText = document.getElementById('appUpdateVersionCode').value.trim();
  const title = document.getElementById('appUpdateTitle').value.trim();
  const body = document.getElementById('appUpdateBody').value.trim();
  const mandatory = document.getElementById('appUpdateMandatory').checked;
  const platform = document.getElementById('appUpdatePlatform')?.value === 'ios' ? 'ios' : 'android';
  const storeName = platform === 'ios' ? 'App Store' : 'Google Play';

  if (!/^\d+$/.test(versionText) || Number(versionText) < 1) {
    resultDiv.className = 'broadcast-result error';
    resultDiv.textContent = 'اكتب رقم النسخة (Version code) زي ما هو بـ Google Play.';
    return;
  }
  if (!title || !body) {
    resultDiv.className = 'broadcast-result error';
    resultDiv.textContent = 'اكتب عنوان ونص الإشعار.';
    return;
  }
  const question = mandatory
    ? `إرسال إشعار تحديث إجباري (لازم يحدّثوا) (${storeName}) للنسخة ${versionText}؟\nاللي نسخته أقدم ما بيقدر يستعمل التطبيق لحد ما يحدّثه. تأكد إنه النسخة الجديدة ظاهرة للناس بـ ${storeName}.`
    : `إرسال إشعار تحديث (${storeName}) للنسخة ${versionText} إلى كل من عليه نسخة أقدم؟`;
  if (!(await adminConfirm(question))) return;

  appUpdateSending = true;
  const button = document.getElementById('appUpdateSendButton');
  if (button) button.disabled = true;
  try {
    const res = await adminFetch('/admin/app-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ versionCode: Number(versionText), title, body, mandatory, platform }),
    });
    const data = await res.json();
    if (data.success) {
      resultDiv.className = 'broadcast-result success';
      resultDiv.innerHTML = `تم إرسال إشعار التحديث إلى <strong>${escapeHtml(data.count)}</strong> جهاز.<br><span>النسخة: ${escapeHtml(versionText)}${mandatory ? ' (إجباري)' : ''}</span>`;
      document.getElementById('appUpdateMandatory').checked = false;
      loadAppUpdates(1);
    } else {
      resultDiv.className = 'broadcast-result error';
      resultDiv.textContent = data.message || 'ما قدرنا نبعت الإشعار';
    }
  } catch (err) {
    resultDiv.className = 'broadcast-result error';
    resultDiv.textContent = 'ما انبعتت';
  } finally {
    appUpdateSending = false;
    if (button) button.disabled = false;
  }
}

async function withdrawAppUpdate(id) {
  if (!(await adminConfirm('نلغي إشعار التحديث؟ التطبيقات بتبطل تطلب هالنسخة، وإذا كان إجباري بيرجع من عليه نسخة أقدم إلى استخدام التطبيق.'))) return;
  try {
    const res = await adminFetch(`/admin/app-update/${encodeURIComponent(id)}/withdraw`, { method: 'POST' });
    const data = await res.json();
    adminAlert(data.message || (data.success ? 'انلغى' : 'ما زبط الإلغاء'));
    loadAppUpdates();
  } catch (err) {
    adminAlert('صار خطأ');
  }
}

async function loadAppUpdates(page) {
  const container = document.getElementById('appUpdateArchive');
  const newest = document.getElementById('appUpdateNewestDevice');
  if (!container) return;
  const list = 'app-update';

  try {
    const res = await adminFetch(`/admin/app-update?page=${listPageToLoad(list, page)}`);
    const data = await res.json();
    const notices = data && Array.isArray(data.notices) ? data.notices : [];

    if (newest) {
      newest.textContent = [
        data && data.newestDeviceBuild ? `أحدث نسخة على تلفونات أندرويد هلأ: ${data.newestDeviceBuild}` : '',
        data && data.newestIosBuild ? `على آيفون: ${data.newestIosBuild}` : '',
        data && data.iosReady === false ? '(إشعارات آيفون موقوفة: رابط App Store غير مضبوط)' : '',
      ].filter(Boolean).join(' · ');
    }

    if (listPagePastEnd(data, notices)) {
      await loadAppUpdates(data.pages);
      return;
    }

    if (notices.length === 0) {
      container.innerHTML = '<p>لسا ما انبعت أي إشعار تحديث.</p>';
      return;
    }

    const canWithdraw = adminCan('appUpdate.send');
    container.innerHTML = notices
      .map((notice) => {
        const sentAt = notice.sentAt ? formatDisplayDateTime(notice.sentAt) : '';
        const state = notice.withdrawnAt
          ? `<span class="app-update-state withdrawn">أُلغي${notice.withdrawnBy ? ` (${escapeHtml(notice.withdrawnBy)})` : ''}</span>`
          : (notice.mandatory ? '<span class="app-update-state mandatory">إجباري</span>' : '<span class="app-update-state">اختياري</span>');
        const withdraw = !notice.withdrawnAt && canWithdraw
          ? `<button type="button" class="action-btn danger" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="withdrawAppUpdate" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(notice._id)}">إلغاء</button>`
          : '';
        return `<div class="archive-item">
          <div class="archive-title">${notice.platform === 'ios' ? 'آيفون' : 'أندرويد'} · النسخة ${escapeHtml(notice.versionCode)} ${state}</div>
          <div class="archive-body"><strong>${escapeHtml(notice.title)}</strong><br>${escapeHtml(notice.body)}</div>
          <div class="archive-meta">
            ${notice.recipientCount === null ? '' : `<span>${escapeHtml(notice.recipientCount)} جهاز</span>`}
            <span>${escapeHtml(sentAt)}${notice.sentBy ? ` · ${escapeHtml(notice.sentBy)}` : ''}</span>
            ${withdraw}
          </div>
        </div>`;
      })
      .join('') + listPagerHtml(list, data);
  } catch (err) {
    container.innerHTML = '<p>ما قدرنا نحمّل إشعارات التحديث.</p>';
  }
}

// ================================================
// 14. إجراءات السائقين والمستخدمين
// ================================================
// Freezing: a window with an optional reason (typed, or one of the
// suggestions), shown to the account owner in the notice and at sign-in.
const FREEZE_REASON_MAX = 300;
const FREEZE_KINDS = {
  driver: {
    path: 'drivers',
    title: 'تجميد حساب السائق',
    done: 'تم تجميد حساب السائق.',
    refresh: (id) => searchDriverById(id),
  },
  user: {
    path: 'users',
    title: 'تجميد حساب الزبون',
    done: 'تم تجميد حساب الزبون.',
    refresh: (id) => searchUserById(id),
  },
  store: {
    path: 'stores',
    title: 'تجميد المتجر',
    done: 'تجمّد المتجر وتسكّر. ما بيبين للزبائن وما بيستقبل طلبات لحد ما تشغّله.',
    refresh: (id) => afterStoreChange(id),
  },
};

/** The notice the owner receives (the server words it the same way). [until]: when it ends by itself. */
function frozenNoticeText(reason, until = '') {
  const text = String(reason || '').replace(/\s+/g, ' ').trim().replace(/[.。]+$/, '');
  const parts = {
    لحد_متى: until ? `لحد ${until}، وبعدها بيرجع يشتغل لحاله` : '',
    السبب_بجملة: text ? `السبب: ${text}.` : '',
  };
  // The owner's words of this notice, or the usual ones (services/noticeTexts.js).
  return document.body.dataset.freezeNotice
    .replace(/( *)\{([^{}]*)\}/g, (_, space, name) => (parts[name] ? space + parts[name] : '')).trim();
}

function openFreezeWindow(kind, id, who) {
  const config = FREEZE_KINDS[kind];
  const modal = document.getElementById('listModal');
  const content = document.getElementById('listModalContent');
  if (!config || !modal || !content) return;
  // The owner's ready reasons (ready-texts.js); the reason is optional, so there may be none.
  const reasons = readyTexts(kind === 'user' ? 'freeze-customer' : `freeze-${kind}`);
  document.getElementById('listModalTitle').textContent = config.title;
  document.getElementById('listModalSub').textContent = who || '';
  content.innerHTML = `
    <form class="freeze-form" id="freezeForm" novalidate>
      <p class="freeze-hint">بيطلع من التطبيق وما بيقدر يدخل لحد ما يرجع حسابه. تصله رسالة في الإشعارات وعلى هاتفه.</p>
      ${reasons.length === 0 ? '' : `<div class="freeze-suggest" role="group" aria-labelledby="freezeSuggestLabel">
        <span class="freeze-label" id="freezeSuggestLabel">أسباب مقترحة</span>
        <div class="freeze-chips">
          ${reasons.map(({ text }) => `<button type="button" class="freeze-chip" aria-pressed="false" data-reason="${escapeHtml(text)}">${escapeHtml(text)}</button>`).join('')}
        </div>
      </div>`}
      <div class="form-group">
        <label class="freeze-label" for="freezeReasonInput">ليش تجمّد <span class="freeze-optional">(اختياري)</span></label>
        <textarea id="freezeReasonInput" rows="3" maxlength="${FREEZE_REASON_MAX}" placeholder="اكتب السبب أو اختر من المقترحات"></textarea>
        <small class="freeze-count" id="freezeReasonCount" aria-live="polite">0 / ${FREEZE_REASON_MAX}</small>
      </div>
      ${freezeLengthFields()}
      <fieldset class="freeze-blocks">
        <legend class="freeze-label" data-help-part="freeze-blocks">عشان ما يرجع بحساب جديد</legend>
        <label><input type="checkbox" id="freezeBlockDevices" checked> امنع تلفونه (وأي تلفون دخل منه)</label>
        <label><input type="checkbox" id="freezeBlockPhone" checked> امنع رقم تلفونه</label>
        <small>أي حساب جديد من نفس التلفون أو الرقم بيستنى موافقتكم. والمنع بينشال لحاله لما تشغّل الحساب.</small>
      </fieldset>
      <div class="freeze-preview">
        <span class="freeze-label">الرسالة اللي بتوصله</span>
        <p id="freezePreview">${escapeHtml(frozenNoticeText(''))}</p>
      </div>
      <p class="form-error" id="freezeError" role="alert"></p>
      <div class="freeze-actions">
        <button type="submit" class="action-btn freeze" id="freezeSubmit"><i class="fas fa-snowflake" aria-hidden="true"></i> تجميد الحساب</button>
      </div>
    </form>`;
  showPopup(modal);

  const form = document.getElementById('freezeForm');
  const input = document.getElementById('freezeReasonInput');
  const chips = [...form.querySelectorAll('.freeze-chip')];
  const sync = () => {
    const value = input.value.replace(/\s+/g, ' ').trim();
    chips.forEach((chip) => chip.setAttribute('aria-pressed', String(chip.dataset.reason === value)));
    document.getElementById('freezeReasonCount').textContent = `${input.value.length} / ${FREEZE_REASON_MAX}`;
    document.getElementById('freezePreview').textContent = frozenNoticeText(input.value, chosenFreezeEnd(form));
    document.getElementById('freezeError').textContent = '';
  };
  chips.forEach((chip) => chip.addEventListener('click', () => {
    input.value = chip.getAttribute('aria-pressed') === 'true' ? '' : chip.dataset.reason;
    sync();
    input.focus();
  }));
  input.addEventListener('input', sync);
  bindFreezeLength(form, sync);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitFreeze(kind, id, input.value);
  });
}

async function submitFreeze(kind, id, reasonText) {
  const config = FREEZE_KINDS[kind];
  const error = document.getElementById('freezeError');
  const submit = document.getElementById('freezeSubmit');
  const reason = String(reasonText || '').replace(/\s+/g, ' ').trim();
  if (reason.length > FREEZE_REASON_MAX) {
    error.textContent = `السبب طويل: ${FREEZE_REASON_MAX} حرف كحد أقصى.`;
    return;
  }
  const length = chosenFreezeLength(document.getElementById('freezeForm'));
  if (length.error) {
    error.textContent = length.error;
    return;
  }
  submit.disabled = true;
  try {
    const res = await adminFetch(`/admin/${config.path}/${id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 'blocked',
        reason,
        ...(length.days ? { days: length.days } : {}),
        blockDevices: Boolean(document.getElementById('freezeBlockDevices')?.checked),
        blockPhone: Boolean(document.getElementById('freezeBlockPhone')?.checked),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      error.textContent = data.message || data.error || 'ما قدرنا نجمّد الحساب.';
      submit.disabled = false;
      return;
    }
    closeListModal();
    // A store's answer says until which day (routes/adminStores.js).
    adminAlert(data.message || config.done);
    config.refresh(id);
    loadDashboardStats();
  } catch (err) {
    error.textContent = 'ما في اتصال بالسيرفر.';
    submit.disabled = false;
  }
}

async function activateAccount(path, id, done, refresh, extra = {}) {
  try {
    const res = await adminFetch(`/admin/${path}/${id}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'active', ...extra }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      adminAlert(data.message || data.error || 'ما قدرنا نشغّل الحساب.');
      return;
    }
    adminAlert(done);
    refresh(id);
    loadDashboardStats();
  } catch (err) { adminAlert('صار خطأ'); }
}

/** One thing stopped or given back, and out of every phone (account-access.js). */
function stopAccountThing(kind, id, name, what, seen) { openStopWindow(kind, id, name, what, seen); }
function giveBackAccountThing(kind, id, name, what, seen) { return giveBackThing(kind, id, name, what, seen); }
function signOutAccount(kind, id, name) { return confirmSignOut(kind, id, name); }

/** Another end for a freeze (freeze-days.js). */
function changeFreezeEnd(kind, id, name, until) { openFreezeEndWindow(kind, id, name, until); }

/** His licence's day (driver-licence.js); his new name (account-changes.js). */
function editDriverLicence(id, name, day) { openLicenceWindow(id, name, day); }
function approveDriverName(driverId, requestId, name) { return confirmDriverName(driverId, requestId, name); }
function rejectDriverName(driverId, requestId) { return refuseDriverName(driverId, requestId); }

function freezeDriver(id, who) {
  openFreezeWindow('driver', id, who);
}

function activateDriver(id) {
  return activateAccount('drivers', id, 'رجع حساب السائق شغّال، ووصلته رسالة.', searchDriverById);
}

const PERMANENT_DELETE_WARNING =
  'الحساب بينحذف وبينتقل لـ«حسابات محذوفة» 3 شهور، وبتقدر ترجّعه فيها، وبعدها بينمسح نهائياً.\n'
  + 'طلباته القديمة وحساب العمولة بيضلوا محفوظين عنا.\n\nبدك تكمّل؟';

async function deleteDriver(id) {
  if (!await adminConfirm(PERMANENT_DELETE_WARNING)) return;
  try {
    const res = await adminFetch(`/admin/drivers/${id}`, { method: 'DELETE' });
    const data = await res.json();
    adminAlert(data.message);
    if (!data.success) return;
    document.getElementById('driverResult').classList.remove('show');
    loadDriversList();
    loadDashboardStats();
  } catch (err) { adminAlert('صار خطأ'); }
}

async function changeDriverPassword(driverId) {
  const newPassword = await adminPrompt('اكتب كلمة السر الجديدة للسائق:', { password: true });
  if (!newPassword || newPassword.trim() === '') { adminAlert('لازم تكتب كلمة السر.'); return; }
  const confirmPassword = await adminPrompt('اكتبها كمان مرة للتأكيد:', { password: true });
  if (!confirmPassword || newPassword !== confirmPassword) { adminAlert('كلمتين السر مش زي بعض.'); return; }
  try {
    const res = await adminFetch(`/admin/drivers/${driverId}/password`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: newPassword,
        confirmPassword,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      adminAlert(data.message || 'ما قدرنا نغيّر كلمة السر.');
      return;
    }
    adminAlert(data.message || 'تغيّرت كلمة السر.');
    searchDriverById(driverId);
  } catch (err) { adminAlert('صار خطأ'); }
}

function freezeUser(id, who) {
  openFreezeWindow('user', id, who);
}

// One who left store orders at the door would be frozen again by the next
// one: the team may start his count from zero with it.
async function activateUser(id, refusals = 0) {
  const done = 'رجع حساب الزبون شغّال، ووصلته رسالة.';
  if (!(Number(refusals) > 0)) return activateAccount('users', id, done, searchUserById);
  const choice = await adminSelect(`محسوب عليه ${refusals} من طلبيات المتاجر اللي ما استلمها. إذا ضلّ العدّ، ممكن يتجمّد من أول رفض جديد. شو بدك نعمل؟`, [
    { value: 'restart', label: 'فعّله وابدأ العدّ من صفر' },
    { value: 'keep', label: 'فعّله وخلّي العدّ زي ما هو' },
  ], 'restart');
  if (!choice) return undefined;
  return activateAccount('users', id, done, searchUserById, choice === 'restart' ? { restartRefusals: true } : {});
}

async function deleteUser(id) {
  if (!await adminConfirm(PERMANENT_DELETE_WARNING)) return;
  try {
    const res = await adminFetch(`/admin/users/${id}`, { method: 'DELETE' });
    const data = await res.json();
    adminAlert(data.message);
    if (!data.success) return;
    document.getElementById('userResult').classList.remove('show');
    loadDashboardStats();
  } catch (err) { adminAlert('صار خطأ'); }
}

// ---- Customer details editor (same fields as the driver editor) ----
async function openEditUser(userId) {
  try {
    const res = await adminFetch(`/admin/users/search?id=${encodeURIComponent(userId)}`);
    const data = await res.json();
    if (data.error || !data.user) {
      adminAlert(data.error || 'ما قدرنا نحمّل بيانات الزبون. جرّب كمان مرة.');
      return;
    }
    await ensureAdminAreasLoaded();
    const user = data.user;
    document.getElementById('userEditId').value = user._id;
    document.getElementById('userEditSub').textContent = `${user.name} — ${user.userId}`;
    document.getElementById('userEditName').value = user.name || '';
    document.getElementById('userEditEmail').value = user.email || '';
    document.getElementById('userEditPhone').value = user.phone || '';
    ['userEditPhone2', 'userEditPhone3', 'userEditPhone4'].forEach((inputId, index) => {
      document.getElementById(inputId).value = (user.otherPhones || [])[index] || '';
    });
    document.getElementById('userEditPublicId').value = user.publicId || user.userId || '';
    fillEditGovernorateSelect(user.governorate || '', 'userEditGovernorate');
    fillEditAreaSelect(
      user.governorate || '',
      user.area === 'مش محدد' ? '' : (user.area || ''),
      'userEditArea',
    );
    const msg = document.getElementById('userEditMsg');
    msg.textContent = '';
    msg.className = 'msg';
    document.getElementById('userEditModal').classList.add('show');
  } catch (err) {
    adminAlert('ما قدرنا نحمّل بيانات الزبون. جرّب كمان مرة.');
  }
}

function closeUserEdit() {
  document.getElementById('userEditModal').classList.remove('show');
}

async function saveUserEdits(event) {
  event.preventDefault();
  const id = document.getElementById('userEditId').value;
  const msg = document.getElementById('userEditMsg');
  const payload = {
    fullName: document.getElementById('userEditName').value.trim(),
    email: document.getElementById('userEditEmail').value.trim(),
    phone: document.getElementById('userEditPhone').value.trim(),
    otherPhones: otherPhonesFromInputs(['userEditPhone2', 'userEditPhone3', 'userEditPhone4']),
    publicId: document.getElementById('userEditPublicId').value.trim(),
    governorate: document.getElementById('userEditGovernorate').value,
    area: document.getElementById('userEditArea').value,
  };
  try {
    const res = await adminFetch(`/admin/users/${encodeURIComponent(id)}/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) {
      msg.textContent = data.message || 'ما قدرنا نحفظ التعديلات.';
      msg.className = 'msg error';
      await askForEmailApproval(data, id, payload.email);
      return;
    }
    msg.textContent = data.message || 'انحفظت بيانات الزبون.';
    msg.className = 'msg success';
    setTimeout(() => {
      closeUserEdit();
      searchUserById(id);
      loadDashboardStats();
    }, 600);
  } catch (err) {
    msg.textContent = 'ما قدرنا نحفظ التعديلات.';
    msg.className = 'msg error';
  }
}

const userEditGovernorate = document.getElementById('userEditGovernorate');
if (userEditGovernorate) {
  userEditGovernorate.addEventListener('change', () => {
    fillEditAreaSelect(userEditGovernorate.value, '', 'userEditArea');
  });
}
const userEditForm = document.getElementById('userEditForm');
if (userEditForm) {
  userEditForm.addEventListener('submit', saveUserEdits);
}
const userEditModal = document.getElementById('userEditModal');
if (userEditModal) {
  userEditModal.addEventListener('click', function (event) {
    if (event.target === this) closeUserEdit();
  });
}

async function changeUserPassword(userId) {
  const newPassword = await adminPrompt('اكتب كلمة السر الجديدة للزبون:', { password: true });
  if (!newPassword || newPassword.trim() === '') { adminAlert('لازم تكتب كلمة السر.'); return; }
  const confirmPassword = await adminPrompt('اكتبها كمان مرة للتأكيد:', { password: true });
  if (!confirmPassword || newPassword !== confirmPassword) { adminAlert('كلمتين السر مش زي بعض.'); return; }
  try {
    const res = await adminFetch(`/admin/users/${userId}/password`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: newPassword,
        confirmPassword,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      adminAlert(data.message || 'ما قدرنا نغيّر كلمة السر.');
      return;
    }
    adminAlert(data.message || 'تغيّرت كلمة السر.');
    searchUserById(userId);
  } catch (err) { adminAlert('صار خطأ'); }
}

/**
 * Whether files of [kind] ('driver', 'store', or 'billing': a store's
 * account) are on the screen: on their page, or in a popup over another one
 * (js/quick-access.js).
 */
function accountFileShown(kind) {
  const page = { driver: 'page-drivers', store: 'page-stores', billing: 'page-store-billing' }[kind];
  const has = (id, name) => document.getElementById(id)?.classList.contains(name) === true;
  return has(page, 'active-page') || has(`quickAccount-${kind}`, 'show');
}

/** «غيّر المحافظة» and «ضيفه لمندوب» of a file (js/governorate-change.js, loaded after this file). */
function changeGovernorate(kind, id) {
  openGovernorateChange(kind, id);
}

function giveAccountRep(kind, id) {
  openGiveAccountRep(kind, id);
}

/** «راجع»: what a driver sent, in its window (js/paper-reviews.js, loaded after this file). */
function reviewDriverPapers(id) {
  openPaperReview(id);
}

function searchDriverById(id) {
  document.getElementById('driverSearchInput').value = id;
  searchDriver();
}

function searchUserById(id) {
  document.getElementById('userSearchInput').value = id;
  searchUser();
}

// ================================================
// 15. عرض الوثائق وطلبات السائق/المستخدم
// ================================================
const providerDocumentKinds =
  Object.freeze([
    'identity_document',
    'driver_license',
  ]);

const providerDocumentLabels =
  Object.freeze({
    identity_document:
      'وثيقة الهوية',
    driver_license:
      'رخصة القيادة',
  });

// A driver's documents (approved 2026-12-04): every file with its kind and
// description, and staff with drivers.documentsManage add or delete them.
const driverDocumentLabels =
  Object.freeze({
    driver_license: 'رخصة القيادة',
    identity_document: 'الهوية',
    vehicle_license: 'رخصة المركبة',
    personal_photo: 'صورة شخصية',
    other: 'أخرى',
  });

const DRIVER_DOCUMENT_MAX_BYTES = 5 * 1024 * 1024;
const DRIVER_DOCUMENT_TYPES = Object.freeze(['image/jpeg', 'image/png', 'application/pdf']);

// The driver whose documents window is open.
let driverDocumentsContext = null;

function driverDocumentLabel(documentEntry) {
  const kind = driverDocumentLabels[documentEntry?.kind] || driverDocumentLabels.other;
  const description = String(documentEntry?.description || '').trim();
  return description ? `${kind} — ${description}` : kind;
}

function driverDocumentFileUrl(driverId, documentId, suffix = '') {
  return `/admin/drivers/documents/${encodeURIComponent(String(driverId))}`
    + `/files/${encodeURIComponent(String(documentId))}${suffix}`;
}

function driverDocumentTypeText(contentType) {
  if (contentType === 'application/pdf') return 'ملف PDF';
  if (contentType === 'image/png') return 'صورة PNG';
  return 'صورة JPG';
}

function renderDriverDocuments(data, driverId) {
  const listContainer = document.getElementById('documentsList');
  const documents = Array.isArray(data.documents) ? data.documents : [];
  // By his vehicle (services/vehiclePapers.js); «نوع المركبة» too when it is not known.
  const missing = Array.isArray(data.missing) ? data.missing : [];
  const statusText = missing.length ? `ناقصه: ${missing.join('، ')}` : 'وثائق مركبته كاملة';

  let html = `<div class="ddoc-head"><span class="ddoc-chip" data-tone="${missing.length ? 'warn' : 'ok'}">`
    + `<i class="fas fa-${missing.length ? 'circle-exclamation' : 'check'}" aria-hidden="true"></i> ${escapeHtml(statusText)}</span>`
    + `${data.licenseNotAvailable === true ? '<span class="ddoc-chip">مسجّل بدون رخصة قيادة</span>' : ''}</div>`;

  if (documents.length === 0) {
    html += '<div class="ddoc-empty"><i class="fas fa-folder-open" aria-hidden="true"></i> لسا ما في وثائق لهالسائق.</div>';
    listContainer.innerHTML = html;
    return;
  }

  html += '<div class="ddoc-list">';
  for (const entry of documents) {
    if (!entry || !entry.id) continue;
    const isPdf = entry.contentType === 'application/pdf';
    const kind = driverDocumentLabels[entry.kind] || driverDocumentLabels.other;
    const description = String(entry.description || '').trim();
    const uploader = String(entry.uploadedByName || '').trim();
    const meta = [
      driverDocumentTypeText(entry.contentType),
      formatProviderDocumentBytes(entry.size),
      formatProviderDocumentDate(entry.uploadedAt),
      entry.byDriver ? 'بعتها السائق' : uploader ? `رفعها: ${uploader}` : 'بعتها لما سجّل',
      entry.byDriver && entry.kind === 'personal_photo' ? (entry.shown ? 'ظاهرة لزبون الطلب' : 'مش ظاهرة للزبون لسا') : '',
    ].filter(Boolean).join(' · ');
    const viewUrl = driverDocumentFileUrl(driverId, entry.id);
    const thumb = isPdf
      ? '<i class="fas fa-file-pdf" aria-hidden="true"></i>'
      : `<img src="${escapeHtml(driverDocumentFileUrl(driverId, entry.id, '/preview'))}" alt="" loading="lazy">`;

    html += '<div class="ddoc-row">'
      + `<div class="ddoc-thumb" data-type="${isPdf ? 'pdf' : 'image'}">${thumb}</div>`
      + '<div class="ddoc-info">'
      + `<span class="ddoc-kind">${escapeHtml(kind)}</span>`
      + (description ? `<span class="ddoc-desc">${escapeHtml(description)}</span>` : '')
      + `<span class="ddoc-meta">${escapeHtml(meta)}</span>`
      + '</div>'
      + '<div class="ddoc-acts">'
      + `<a class="ddoc-btn" href="${escapeHtml(viewUrl)}" target="_blank" rel="noopener noreferrer"><i class="fas fa-eye" aria-hidden="true"></i> عرض</a>`
      + `<a class="ddoc-btn" href="${escapeHtml(`${viewUrl}?download=1`)}" download><i class="fas fa-download" aria-hidden="true"></i> تنزيل</a>`
      + (entry.byDriver && entry.kind === 'personal_photo' && !entry.shown
        ? `<button type="button" class="ddoc-btn" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="showDriverPhoto" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(entry.id)}"><i class="fas fa-user-check" aria-hidden="true"></i> خليها تبيّن للزبون</button>` : '')
      + `<button type="button" class="ddoc-btn" data-tone="danger" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="deleteDriverDocument" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(entry.id)}" data-admin-arg-2="${escapeHtml(driverDocumentLabel(entry))}"><i class="fas fa-trash" aria-hidden="true"></i> حذف</button>`
      + '</div>'
      + '</div>';
  }
  html += '</div>';
  listContainer.innerHTML = html;
}

function setDriverDocumentStatus(text, tone = '') {
  const status = document.getElementById('driverDocumentStatus');
  if (!status) return;
  status.textContent = text;
  if (tone) status.setAttribute('data-tone', tone);
  else status.removeAttribute('data-tone');
}

function resetDriverDocumentForm() {
  const form = document.getElementById('driverDocumentUploadForm');
  if (!form) return;
  form.reset();
  setDriverDocumentStatus('');
}

async function reloadDriverDocuments() {
  if (!driverDocumentsContext || driverDocumentsContext.scope !== 'active') return;
  const { providerId } = driverDocumentsContext;
  const res = await adminFetch(`/admin/drivers/documents/${encodeURIComponent(String(providerId))}`);
  const data = await res.json();
  if (res.ok && driverDocumentsContext && driverDocumentsContext.providerId === providerId) {
    renderDriverDocuments(data, providerId);
  }
}

async function uploadDriverDocument() {
  if (!driverDocumentsContext || driverDocumentsContext.scope !== 'active') return;
  const kindInput = document.getElementById('driverDocumentKind');
  const descriptionInput = document.getElementById('driverDocumentDescription');
  const fileInput = document.getElementById('driverDocumentFile');
  const button = document.getElementById('driverDocumentUploadButton');
  const file = fileInput.files && fileInput.files[0];

  if (!file) {
    setDriverDocumentStatus('اختر ملفاً لرفعه.', 'error');
    fileInput.focus();
    return;
  }
  if (file.size > DRIVER_DOCUMENT_MAX_BYTES) {
    setDriverDocumentStatus('الملف كبير: الحد 5 ميغابايت.', 'error');
    return;
  }
  if (file.type && !DRIVER_DOCUMENT_TYPES.includes(file.type)) {
    setDriverDocumentStatus('نوع الملف غير مسموح. المسموح: صورة JPG أو PNG أو ملف PDF.', 'error');
    return;
  }

  const formData = new FormData();
  formData.append('kind', kindInput.value);
  formData.append('description', descriptionInput.value);
  formData.append('file', file);

  const { providerId } = driverDocumentsContext;
  button.disabled = true;
  setDriverDocumentStatus('جاري رفع الوثيقة...');
  try {
    const res = await adminFetch(
      `/admin/drivers/documents/${encodeURIComponent(String(providerId))}`,
      { method: 'POST', body: formData },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success !== true) {
      setDriverDocumentStatus(data.message || 'ما قدرنا نرفع الوثيقة. جرّب كمان مرة.', 'error');
      return;
    }
    resetDriverDocumentForm();
    setDriverDocumentStatus(data.message || 'تم رفع الوثيقة.', 'ok');
    papersChanged(providerId);
    await reloadDriverDocuments();
  } catch (_) {
    setDriverDocumentStatus('ما قدرنا نرفع الوثيقة. تأكد من الإنترنت وجرّب كمان مرة.', 'error');
  } finally {
    button.disabled = false;
  }
}

// A personal photo he sent from his app: the customer of his order sees it only
// after the team says so.
async function showDriverPhoto(documentId) {
  if (!driverDocumentsContext || driverDocumentsContext.scope !== 'active') return;
  const { providerId, providerName } = driverDocumentsContext;
  if (!await adminConfirm(`نخلي صورة ${providerName} تبيّن لزبون الطلب اللي معه؟ تأكد إنها صورته الشخصية وواضحة.`)) return;
  try {
    const res = await adminFetch(driverDocumentFileUrl(providerId, documentId, '/show'), { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    adminAlert(data.message || 'ما زبط. جرّب كمان مرة.');
    papersChanged(providerId);
    await reloadDriverDocuments();
  } catch (_) {
    adminAlert('انقطع الاتصال. جرّب كمان مرة.');
  }
}

async function deleteDriverDocument(documentId, label) {
  if (!driverDocumentsContext || driverDocumentsContext.scope !== 'active') return;
  const { providerId, providerName } = driverDocumentsContext;
  const owner = providerName ? ` من وثائق ${providerName}` : '';
  const confirmed = await adminConfirm(`تحذف «${label}»${owner}؟ ما بترجع بعد الحذف.`);
  if (!confirmed) return;
  try {
    const res = await adminFetch(driverDocumentFileUrl(providerId, documentId), { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success !== true) {
      adminAlert(data.message || 'ما قدرنا نحذف الوثيقة.');
      return;
    }
    setDriverDocumentStatus(data.message || 'تم حذف الوثيقة.', 'ok');
    papersChanged(providerId);
    await reloadDriverDocuments();
  } catch (_) {
    adminAlert('ما قدرنا نحذف الوثيقة. تأكد من الإنترنت وجرّب كمان مرة.');
  }
}

document.getElementById('driverDocumentUploadForm')?.addEventListener('submit', (event) => {
  // Enter in the form uploads through the button, so its permission check runs.
  event.preventDefault();
  document.getElementById('driverDocumentUploadButton')?.click();
});

function formatProviderDocumentBytes(size) {
  const numeric =
    Number(size);

  if (
    !Number.isFinite(numeric)
    || numeric < 0
  ) {
    return 'مش معروف';
  }

  if (numeric < 1024) {
    return `${numeric} B`;
  }

  if (numeric < 1024 * 1024) {
    return `${(
      numeric / 1024
    ).toFixed(1)} KB`;
  }

  return `${(
    numeric / (1024 * 1024)
  ).toFixed(2)} MB`;
}

function formatProviderDocumentDate(value) {
  const parsed =
    new Date(value);

  if (
    Number.isNaN(
      parsed.getTime(),
    )
  ) {
    return 'مش معروف';
  }

  return formatDisplayDateTime(parsed);
}

function providerDocumentDownloadUrl(
  scope,
  providerId,
  kind,
) {
  const encodedId =
    encodeURIComponent(
      String(providerId),
    );

  const encodedKind =
    encodeURIComponent(
      String(kind),
    );

  if (scope === 'pending') {
    return (
      `/admin/drivers/pending/${encodedId}`
      + `/documents/${encodedKind}`
    );
  }

  return (
    `/admin/drivers/documents/${encodedId}`
    + `/${encodedKind}`
  );
}

function renderProviderDocumentReview(
  data,
  scope,
  providerId,
) {
  const listContainer =
    document.getElementById(
      'documentsList',
    );

  const documents =
    Array.isArray(
      data.documents,
    )
      ? data.documents
      : [];

  const complete =
    data.complete === true;

  const licenseWaived =
    data.licenseNotAvailable === true;

  const completionText =
    licenseWaived
      ? 'مسجل بدون رخصة قيادة'
      : (
          complete
            ? 'الوثيقة المطلوبة مكتملة'
            : 'الوثيقة المطلوبة غير مكتملة'
        );

  const completionClass =
    complete
      ? 'paid-badge'
      : 'unpaid-badge';

  let html =
    `<div class="doc-item">`
    + `<span class="doc-name">حالة المراجعة</span>`
    + `<span class="doc-status">`
    + `<span class="${completionClass}">`
    + `${escapeHtml(completionText)}`
    + `</span>`
    + `</span>`
    + `</div>`;

  for (
    const kind
    of providerDocumentKinds
  ) {
    const document =
      documents.find(
        (candidate) =>
          candidate
          && candidate.kind === kind,
      );

    const label =
      providerDocumentLabels[kind];

    if (!document) {
      if (kind === 'identity_document') {
        continue;
      }

      html +=
        `<div class="doc-item">`
        + `<span class="doc-name">`
        + `${escapeHtml(label)}`
        + `</span>`
        + `<span class="doc-status">`
        + `<span data-presentation="p003">`
        + `مش موجودة`
        + `</span>`
        + `</span>`
        + `</div>`;

      continue;
    }

    const downloadUrl =
      providerDocumentDownloadUrl(
        scope,
        providerId,
        kind,
      );

    html +=
      `<div class="doc-item">`
      + `<span class="doc-name">`
      + `${escapeHtml(label)}`
      + `</span>`
      + `<span class="doc-status">`
      + `${escapeHtml(document.contentType)}`
      + ` · `
      + `${escapeHtml(formatProviderDocumentBytes(document.size))}`
      + ` · `
      + `${escapeHtml(formatProviderDocumentDate(document.uploadedAt))}`
      + ` &nbsp; `
      + `<a class="action-btn info" `
      + `href="${escapeHtml(downloadUrl)}" `
      + `download>`
      + `<i class="fas fa-download"></i> تنزيل`
      + `</a>`
      + `</span>`
      + `</div>`;
  }

  listContainer.innerHTML =
    html;
}

async function openProviderDocuments(
  scope,
  providerId,
  providerName,
) {
  const encodedId =
    encodeURIComponent(
      String(providerId),
    );

  const metadataUrl =
    scope === 'pending'
      ? (
          `/admin/drivers/pending/${encodedId}`
          + '/documents'
        )
      : (
          `/admin/drivers/documents/${encodedId}`
        );

  try {
    const res =
      await adminFetch(
        metadataUrl,
      );

    const data =
      await res.json();

    if (!res.ok) {
      adminAlert(
        data.error
        || 'ما قدرنا نحمّل وثائق السائق',
      );
      return;
    }

    if (scope === 'pending' && data.papers?.state === 'sent') {
      openSignupPapers(providerId, providerName, data);
      return;
    }

    document
      .getElementById(
        'docDriverName',
      )
      .textContent =
        providerName
          ? `اسم السائق: ${providerName}`
          : `ID السائق: ${providerId}`;

    // A driver's own documents can be added and deleted; an applicant's
    // are only shown.
    const uploadForm =
      document.getElementById('driverDocumentUploadForm');
    resetDriverDocumentForm();

    if (scope === 'active') {
      driverDocumentsContext = { scope, providerId: String(providerId), providerName: String(providerName || '') };
      renderDriverDocuments(data, providerId);
      if (uploadForm) uploadForm.hidden = false;
    } else {
      driverDocumentsContext = null;
      renderProviderDocumentReview(
        data,
        scope,
        providerId,
      );
      if (uploadForm) uploadForm.hidden = true;
    }

    document
      .getElementById(
        'documentsModal',
      )
      .classList.add(
        'show',
      );
  } catch (_) {
    adminAlert(
      'ما قدرنا نحمّل الوثائق',
    );
  }
}

async function viewDocuments(
  driverId,
  driverName = '',
) {
  return openProviderDocuments(
    'active',
    driverId,
    driverName,
  );
}

async function viewPendingProviderDocuments(
  pendingId,
  providerName = '',
) {
  return openProviderDocuments(
    'pending',
    pendingId,
    providerName,
  );
}

async function viewDriverOrdersViaDB(driverId) {
  try {
    const res = await adminFetch(`/admin/drivers/search?id=${driverId}`);
    const data = await res.json();
    if (data.error) { adminAlert(data.error); return; }
    const { driver, netProfit, last30Profit, totalCommission } = data;
    // Without "رؤية أرباح المنصة": the orders, with no amounts or totals.
    const moneyHidden = data.moneyHidden === true;
    // A staff member of some governorates: the totals are of all his orders.
    const elsewhere = data.ordersElsewhere
      ? `<p class="order-window-note">المجاميع بتشمل كمان ${escapeHtml(adCount(data.ordersElsewhere, 'طلب واحد', 'طلبين', 'طلبات', 'طلب'))} من محافظات ثانية مش ظاهرة بالقائمة.</p>`
      : '';
    document.getElementById('reportDriverName').textContent = `اسم السائق: ${driver.name} (${driver.driverId})`;
    const content = document.getElementById('reportContent');
    if (driver.financial && driver.financial.transactions && driver.financial.transactions.length > 0) {
      let rows = '';
      driver.financial.transactions.forEach(t => {
        rows += `<tr><td>${quickOrderNumber(t.id)}</td><td>${escapeHtml(t.desc)}</td><td>${escapeHtml(formatDisplayDate(t.at || t.date))}</td>${timeCell(t.at)}${moneyHidden ? '' : `<td class="amount">${shekels(t.amount)}</td>`}<td><button class="order-action-btn details" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openOrderDetails" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(t.id))}">عرض</button></td></tr>`;
      });
      content.innerHTML = `
        <div class="invoice-box">
          <table class="invoice-table"><thead><tr><th>رقم العملية</th><th>الوصف</th><th>التاريخ</th><th>الوقت</th>${moneyHidden ? '' : '<th>المبلغ</th>'}<th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table>
          ${moneyHidden ? '' : `<div class="invoice-total"><span class="total-label">ربحه بعد العمولة</span><span class="total-value">${shekels(netProfit)}</span></div>
          <div data-presentation="p029"><span>آخر 30 يوم: ${shekels(last30Profit)}</span><span>عمولة سويفورا: ${shekels(totalCommission)}</span></div>${elsewhere}`}
        </div>`;
    } else {
      content.innerHTML = `<p data-presentation="p030">ما في عمليات مسجّلة${data.ordersElsewhere ? ' بمحافظاتك' : ''}.</p>`;
    }
    document.getElementById('reportModal').classList.add('show');
  } catch (err) { adminAlert('ما قدرنا نحمّل التقرير'); }
}

async function viewUserOrdersViaDB(userId) {
  try {
    const res = await adminFetch(`/admin/users/search?id=${userId}`);
    const data = await res.json();
    if (data.error) { adminAlert(data.error); return; }
    const user = data.user;
    document.getElementById('userOrdersName').textContent = `الزبون: ${user.name} (${user.userId})`;
    const content = document.getElementById('userOrdersContent');
    if (user.orders && user.orders.length > 0) {
      let rows = '';
      user.orders.forEach(o => {
        rows += `<tr><td>${escapeHtml(o.orderId)}</td><td>${escapeHtml(adminOrderTypeLabel(o.type))}</td><td>${escapeHtml(formatDisplayDate(o.at || o.date))}</td>${timeCell(o.at)}<td>${escapeHtml(adminOrderStatusLabel(o.status))}</td><td class="amount">${shekels(o.amount)}</td><td><button class="order-action-btn details" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openOrderDetails" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(o.fullId || ''))}">عرض</button></td></tr>`;
      });
      content.innerHTML = `<div class="invoice-box"><table class="invoice-table"><thead><tr><th>رقم الطلب</th><th>النوع</th><th>التاريخ</th><th>الوقت</th><th>الحالة</th><th>المبلغ</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    } else {
      content.innerHTML = '<p data-presentation="p030">ما في طلبات مسجلة.</p>';
    }
    document.getElementById('userOrdersModal').classList.add('show');
  } catch (err) { adminAlert('ما قدرنا نحمّل الطلبات. جرّب كمان مرة'); }
}

// ================================================
// 19. إدارة الطلبات وتقارير السائق
// ================================================
function adminOrderStatusLabel(status) {
  const map = {
    pending: 'بيستنى عروض السائقين',
    offered: 'وصلته عروض أسعار',
    accepted: 'الزبون اختار سائق',
    fulfilling: 'السائق بالطريق',
    completed: 'اكتمل الطلب',
    cancelled: 'انلغى الطلب',
    expired: 'انتهى بدون سائق',
  };
  return map[status] || status || 'مش محدد';
}

function adminOrderTypeLabel(type) {
  const map = {
    product: 'شراء وتوصيل منتج',
    people: 'مشوار أشخاص',
    goods: 'نقل بضاعة',
  };
  return map[type] || type || 'مش محدد';
}

function adminOrderStatusBadge(status) {
  return `<span class="order-status-badge ${escapeHtml(status)}">${escapeHtml(adminOrderStatusLabel(status))}</span>`;
}

function adminOrderCustomer(order) {
  const customer = order.customerId;
  if (!customer || typeof customer !== 'object') {
    return { name: 'مش محدد', publicId: '', phone: '', accountVerified: false };
  }
  const phones = Array.isArray(customer.phoneNumbers) ? customer.phoneNumbers : [];
  const primary = phones.find((phone) => phone.primary) || phones[0] || {};
  return {
    id: String(customer._id || ''),
    name: customer.fullName || 'مش محدد',
    publicId: customer.publicId || '',
    phone: primary.number || '',
    accountVerified: customer.accountVerified === true,
    elsewhere: customer.elsewhere === true,
  };
}

function adminOrderProvider(order) {
  const provider = order.providerId;
  if (!provider || typeof provider !== 'object') {
    return { name: 'لسا ما في سائق', publicId: '', phone: '', accountVerified: false };
  }
  const phones = Array.isArray(provider.phoneNumbers) ? provider.phoneNumbers : [];
  const primary = phones.find((phone) => phone.primary) || phones[0] || {};
  return {
    id: String(provider._id || ''),
    name: provider.fullName || 'لسا ما في سائق',
    publicId: provider.publicId || '',
    accountVerified: provider.accountVerified === true,
    phone: primary.number || '',
    elsewhere: provider.elsewhere === true,
  };
}

function adminOrderDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : formatDisplayDateTime(date);
}

// ================================================
// Pages of the long lists (orders, drivers, customers, invoices...). The
// server sends one page with { total, page, pages }; the pager under the
// list moves between pages. A list reloaded without a page number (live
// updates, after an action) stays on the page on screen; a new search or
// filter starts again from page 1.
// ================================================
const listPageState = Object.create(null);

/** The page a list loader fetches: [page] when given, else the one on screen. */
function listPageToLoad(list, page) {
  const wanted = Number.parseInt(page, 10);
  return Number.isFinite(wanted) && wanted >= 1 ? wanted : (listPageState[list] || 1);
}

/** Remembers the page the server answered; returns its { total, page, pages }. */
function rememberListPage(list, data) {
  const pages = Math.max(1, Number(data?.pages) || 1);
  const page = Math.max(1, Number(data?.page) || 1);
  listPageState[list] = Math.min(page, pages);
  return { total: Math.max(0, Number(data?.total) || 0), page, pages };
}

/** The page asked for is past the end (rows were removed meanwhile). */
function listPagePastEnd(data, rows) {
  return rows.length === 0 && Number(data?.page) > 1 && Number(data?.page) > Number(data?.pages || 1);
}

const LIST_PAGER_LABELS = Object.freeze({
  standard: Object.freeze({ previous: 'السابق', next: 'التالي' }),
  // A conversation: page 1 holds the newest messages.
  chat: Object.freeze({ previous: 'رسائل أحدث', next: 'رسائل أقدم' }),
});

/** Previous / next, "صفحة X من Y" and the total count, under a list. */
function listPagerHtml(list, data, { labels = LIST_PAGER_LABELS.standard, onlyWhenSeveral = false } = {}) {
  const { total, pages } = rememberListPage(list, data);
  const page = Math.min(Math.max(1, Number(data?.page) || 1), pages);
  if (onlyWhenSeveral && pages <= 1) return '';
  const button = (target, label, disabled) => `<button type="button" class="list-pager-btn" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="goToListPage" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(list)}" data-admin-arg-2="${escapeHtml(String(target))}"${disabled ? ' disabled' : ''}>${label}</button>`;
  return `<nav class="list-pager" data-list="${escapeHtml(list)}" aria-label="صفحات القائمة">
    ${button(page - 1, `<i class="fas fa-chevron-right" aria-hidden="true"></i> ${escapeHtml(labels.previous)}`, page <= 1)}
    <span class="list-pager-info">صفحة ${escapeHtml(page)} من ${escapeHtml(pages)}<small>العدد الكلي: ${escapeHtml(total.toLocaleString('en-US'))}</small></span>
    ${button(page + 1, `${escapeHtml(labels.next)} <i class="fas fa-chevron-left" aria-hidden="true"></i>`, page >= pages)}
  </nav>`;
}

// The loader of each paged list, by the name its pager carries.
const LIST_PAGER_LOADERS = Object.freeze({
  orders: (page) => loadOrders(page),
  drivers: (page) => loadDriversList(page),
  users: (page) => loadUsersList(page),
  driversModal: (page) => loadDriversModalPage(page),
  usersModal: (page) => loadUsersModalPage(page),
  invoices: (page) => loadDriverInvoicesPage(page),
  feedback: (page) => loadFeedback(page),
  'deletion-requests': (page) => loadDeletionRequests(page),
  'broadcast-drivers': (page) => loadBroadcastArchive('drivers', page),
  'broadcast-users': (page) => loadBroadcastArchive('users', page),
  'broadcast-stores': (page) => loadBroadcastArchive('stores', page),
  'app-update': (page) => loadAppUpdates(page),
  'old-apps': (page) => loadOldApps(page),
  'legal-people': (page) => loadLegalPeople(page),
  chat: (page) => refreshLegacyChat(page),
  stores: (page) => loadStoresList(page),
  'store-orders': (page) => loadStoreOrders(page),
});

async function goToListPage(list, page) {
  const loader = LIST_PAGER_LOADERS[list];
  if (typeof loader !== 'function') return;
  await loader(Math.max(1, Number.parseInt(page, 10) || 1));
  // Back to the top of the list that changed.
  const pager = document.querySelector(`.list-pager[data-list="${CSS.escape(list)}"]`);
  if (pager && pager.parentElement) pager.parentElement.scrollIntoView({ block: 'start' });
}

// The chips above the orders: each status with its count; «طوّلت» first
// when there are any (the owner, 2026-12-18). The same as the status list.
const ORDER_CHIPS = Object.freeze([
  ['overdue', 'متأخرة'], ['pending', 'بتستنى عروض'], ['offered', 'وصلتها عروض'], ['accepted', 'معها سائق'],
  ['fulfilling', 'بالطريق'], ['completed', 'اكتملت'], ['cancelled', 'انلغت'], ['expired', 'انتهت بدون سائق'],
]);

function renderOrderStatusChips(counts, status) {
  const box = document.getElementById('orderStatusChips');
  if (!box || !counts) return;
  const all = ORDER_CHIPS.filter(([key]) => key !== 'overdue').reduce((sum, [key]) => sum + (Number(counts[key]) || 0), 0);
  const chip = (key, label, count) => `<button type="button" class="status-chip${key === 'overdue' ? ' is-alert' : ''}${status === key ? ' active' : ''}" data-order-chip="${escapeHtml(key)}" aria-pressed="${status === key}">${escapeHtml(label)} <span class="status-chip-count">${escapeHtml(String(count))}</span></button>`;
  box.innerHTML = chip('all', 'الكل', all)
    + ORDER_CHIPS.filter(([key]) => key !== 'overdue' || Number(counts.overdue) > 0 || status === 'overdue')
      .map(([key, label]) => chip(key, label, Number(counts[key]) || 0)).join('');
  addStoreOrdersChip(box);
}

// The orders customers made from stores, beside the delivery orders
// (2026-12-18): the chip opens the ones still with a store in a popup.
async function addStoreOrdersChip(box) {
  if (!adminCan('stores.view')) return;
  try {
    const res = await adminFetch('/admin/stores/orders?status=active&pageSize=50');
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.orders)) return;
    box.querySelector('[data-store-orders-chip]')?.remove();
    const count = Number(data.total) || data.orders.length;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'status-chip store-orders-chip';
    button.dataset.storeOrdersChip = '';
    button.innerHTML = `<i class="fas fa-bag-shopping" aria-hidden="true"></i> عند المتاجر هلأ <span class="status-chip-count">${escapeHtml(String(count))}</span>`;
    button.addEventListener('click', () => openStoreOrdersPopup(data.orders));
    box.append(button);
  } catch (_) { /* the chip is only extra */ }
}

function openStoreOrdersPopup(orders) {
  let overlay = document.getElementById('storeOrdersPopup');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'storeOrdersPopup';
    overlay.className = 'modal-overlay quick-popup';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'طلبات عند المتاجر');
    overlay.innerHTML = '<div class="modal-box quick-list-box"><h2 class="quick-list-title"><i class="fas fa-bag-shopping" aria-hidden="true"></i> طلبات عند المتاجر هلأ</h2><div class="quick-list-body money-due-list"></div><button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button></div>';
    overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => overlay.classList.remove('show'));
    document.body.append(overlay);
  }
  overlay.querySelector('.quick-list-body').innerHTML = orders.length
    ? orders.map((order) => `<div class="money-due-row">
        <span class="money-due-avatar store" aria-hidden="true"><i class="fas fa-store"></i></span>
        <span class="money-due-who"><strong>${quickStoreOrderLink(order.id)} · ${quickAccountLink('store', order.storeId, order.storeName || 'متجر')}</strong><small>${escapeHtml([storeOrderStatusText(order), order.customerName, order.createdAt ? formatDisplayDateTime(order.createdAt) : ''].filter(Boolean).join(' · '))}</small></span>
        <span class="money-due-amount">${order.goodsPrice != null ? escapeHtml(`${shekels(order.goodsPrice)}`) : ''}</span>
      </div>`).join('')
    : '<p class="follow-up-empty">ما في طلبات عند المتاجر هلأ.</p>';
  if (overlay.classList.contains('show')) window.popupToTop?.(overlay);
  else overlay.classList.add('show');
}

document.getElementById('orderStatusChips')?.addEventListener('click', (event) => {
  const chip = event.target instanceof Element ? event.target.closest('[data-order-chip]') : null;
  if (!chip) return;
  const filter = document.getElementById('orderStatusFilter');
  if (filter) filter.value = chip.dataset.orderChip;
  loadOrders(1);
});

async function loadOrders(page) {
  const search = (document.getElementById('orderSearchInput')?.value || '').trim();
  const status = document.getElementById('orderStatusFilter')?.value || 'all';
  const type = document.getElementById('orderTypeFilter')?.value || 'all';
  const area = (document.getElementById('orderAreaFilter')?.value || '').trim();
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  if (status && status !== 'all') params.set('status', status);
  if (type && type !== 'all') params.set('type', type);
  if (area) params.set('area', area);
  params.set('page', String(listPageToLoad('orders', page)));

  const container = document.getElementById('ordersContent');
  if (!container) return;

  try {
    const res = await adminFetch(`/admin/orders?${params.toString()}`);
    const data = await res.json();
    const orders = data && Array.isArray(data.orders) ? data.orders : null;

    if (!orders) {
      container.innerHTML = `<p data-presentation="p030">${escapeHtml(data?.error || 'ما قدرنا نحمّل الطلبات')}</p>`;
      container.classList.add('show');
      return;
    }

    if (listPagePastEnd(data, orders)) {
      await loadOrders(data.pages);
      return;
    }
    renderOrderStatusChips(data.counts, status);

    if (orders.length === 0) {
      container.innerHTML = '<p data-presentation="p030">ما في طلبات بهالبحث.</p>';
      container.classList.add('show');
      return;
    }

    const rows = orders.map((order) => {
      const customer = adminOrderCustomer(order);
      const provider = adminOrderProvider(order);
      const id = String(order._id || '');
      const safeId = escapeHtml(id);
      const isClosed = ['completed', 'cancelled'].includes(order.status);
      let actions = `<button class="order-action-btn details" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openOrderDetails" data-admin-arg-count="1" data-admin-arg-1="${safeId}"><i class="fas fa-eye"></i> تفاصيل</button>`;
      if (!isClosed) {
        actions += ` <button class="order-action-btn cancel" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="adminCancelOrder" data-admin-arg-count="1" data-admin-arg-1="${safeId}"><i class="fas fa-ban"></i> إلغيه</button>`;
      }
      // The driver has it and the customer has not confirmed: the team may
      // complete it (with a reason).
      if (['accepted', 'fulfilling'].includes(order.status)) {
        actions += ` <button class="order-action-btn complete" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="adminCompleteOrder" data-admin-arg-count="1" data-admin-arg-1="${safeId}"><i class="fas fa-check-double"></i> كمّله</button>`;
      }
      if (['pending', 'offered'].includes(order.status)) {
        actions += ` <button class="order-action-btn resend" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="adminResendOrder" data-admin-arg-count="1" data-admin-arg-1="${safeId}"><i class="fas fa-paper-plane"></i> ابعته كمان مرة</button>`;
      }
      if (order.status === 'pending' && order.offerSuspendedUntil) {
        actions += ` <button class="order-action-btn suspend" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="adminEndSuspension" data-admin-arg-count="1" data-admin-arg-1="${safeId}"><i class="fas fa-hourglass-end"></i> سكّره</button>`;
      }
      const suspended = order.offerSuspendedUntil && new Date(order.offerSuspendedUntil) > new Date();
      // A delivery photo to see in the details (the owner, 2026-12-18).
      const photo = order.deliveryPhotoAt ? ' <span class="order-chip" data-tone="info" title="فيه صورة تسليم بالتفاصيل">📷</span>' : '';
      return `<tr>
        <td>${quickOrderLink(id, id.slice(-8))}</td>
        <td>${escapeHtml(adminOrderTypeLabel(order.type))}${photo}</td>
        <td>${storeRequestMark(order) || `${quickAccountLink('user', fileKey(customer), customer.name)}${verifiedBadge(customer)}`}${customer.publicId ? `<br><small>ID ${escapeHtml(customer.publicId)}</small>` : ''}</td>
        <td>${quickAccountLink('driver', fileKey(provider), provider.name)}${verifiedBadge(provider)}${provider.publicId ? `<br><small>ID ${escapeHtml(provider.publicId)}</small>` : ''}</td>
        <td>${escapeHtml(order.area || '')}</td>
        <td>${adminOrderStatusBadge(order.status)}${suspended ? `<br><small class="order-meta">واقف لحد ${escapeHtml(adminOrderDate(order.offerSuspendedUntil))}</small>` : ''}${order.deliveredWithoutCode ? `<br><small class="order-meta order-without-code">انسلّم بدون رمز الاستلام${order.customerMustConfirm && order.status === 'fulfilling' ? '، وبيستنى الزبون يأكّد' : ''}</small>` : ''}</td>
        <td>${Number(order.price) > 0 ? shekels(order.price) : '—'}</td>
        <td>${escapeHtml(formatDisplayDate(order.createdAt))}</td>
        ${timeCell(order.createdAt)}
        <td><div class="order-actions">${actions}</div></td>
      </tr>`;
    }).join('');

    container.innerHTML = `<div data-presentation="p002"><table class="orders-table"><thead><tr><th>الطلب</th><th>النوع</th><th>الزبون</th><th>السائق</th><th>المنطقة</th><th>الحالة</th><th>السعر</th><th>التاريخ</th><th>الوقت</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table></div>${listPagerHtml('orders', data)}`;
    container.classList.add('show');
  } catch (err) {
    container.innerHTML = '<p data-presentation="p030">ما قدرنا نحمّل الطلبات. جرّب كمان مرة.</p>';
    container.classList.add('show');
  }
}

// How the delivery was confirmed: with the customer's delivery code, or
// without it (the driver said the customer had none).
function adminDeliveryCodeRow(order) {
  let text = '';
  // A store that asked for the driver itself is the one who receives.
  const who = order.byStore ? 'المتجر' : 'الزبون';
  if (order.deliveryCodeConfirmedAt) text = `برمز الاستلام من ${who} (${adminOrderDate(order.deliveryCodeConfirmedAt)})`;
  else if (order.customerMustConfirm && order.status === 'fulfilling') text = `بدون رمز الاستلام، وبيستنى ${who} يأكّد. الطلب ما بيكتمل لحاله: احكي مع ${who}، وإذا استلم اكبس «كمّله»`;
  else if (order.deliveredWithoutCode) text = `بدون رمز الاستلام: السائق قال إنه ${who} ما معه الرمز، فطلبنا من ${who} يأكّد`;
  else if (order.deliveryCodeRequired) text = `لسا بيستنى رمز الاستلام من ${who}`;
  if (!text) return '';
  const cls = order.deliveredWithoutCode && !order.deliveryCodeConfirmedAt ? ' order-without-code' : '';
  return `<div class="row"><span class="label">كيف تأكّد التسليم</span><span class="value${cls}">${escapeHtml(text)}</span></div>`;
}

// A value with its own copy mark (copyable.js does the copying).
function adminCopyValue(shown, value, label) {
  const text = String(shown ?? '');
  if (!value) return escapeHtml(text);
  return `<span class="copy-value">${escapeHtml(text)}<span class="copy-mark" role="button" tabindex="0" data-copy-value="${escapeHtml(String(value))}" aria-label="نسخ ${escapeHtml(label)}" title="نسخ ${escapeHtml(label)}"><i class="fas fa-copy" aria-hidden="true"></i></span></span>`;
}

// A person on an order (the customer, the driver, a driver who offered): the
// name, the ID and the phone, each copied on its own.
function adminOrderPerson(person) {
  const facts = [];
  if (person.publicId) facts.push(`<span>ID ${adminCopyValue(person.publicId, person.publicId, 'ID')}</span>`);
  if (person.phone) facts.push(`<span dir="ltr">${adminCopyValue(person.phone, person.phone, 'الرقم')}</span>`);
  return `<strong class="order-person-name">${adminCopyValue(person.name, person.name, 'الاسم')}${verifiedBadge(person)}</strong>
    ${facts.length ? `<span class="order-person-facts">${facts.join('')}</span>` : ''}`;
}

function adminOfferDriver(offer) {
  const driver = offer.providerId && typeof offer.providerId === 'object' ? offer.providerId : {};
  const phones = Array.isArray(driver.phoneNumbers) ? driver.phoneNumbers : [];
  const primary = phones.find((phone) => phone.primary) || phones[0] || {};
  return {
    name: driver.fullName || 'مش محدد',
    publicId: driver.publicId || '',
    phone: primary.number || '',
    accountVerified: driver.accountVerified === true,
  };
}

const ADMIN_OFFER_STATUS = Object.freeze({
  pending: ['بيستنى الزبون', 'pending'],
  accepted: ['مقبول', 'accepted'],
  rejected: ['مرفوض', 'rejected'],
});

// Every driver's offer, the cheapest first; the accepted one stands out.
function adminOrderOffersTable(order, offers) {
  if (!offers.length) return '<p class="order-empty">لسا ما حدا من السائقين عرض سعر.</p>';
  const sorted = [...offers].sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0));
  const cheapest = Math.min(...sorted.map((offer) => Number(offer.price) || 0));
  const rows = sorted.map((offer) => {
    const [label, tone] = ADMIN_OFFER_STATUS[offer.status] || [offer.status || '—', 'pending'];
    const isCheapest = sorted.length > 1 && (Number(offer.price) || 0) === cheapest;
    const reject = offer.status === 'pending'
      ? `<button class="order-action-btn reject" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="adminRejectOffer" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(String(order._id))}" data-admin-arg-2="${escapeHtml(String(offer._id))}"><i class="fas fa-times"></i> رفض</button>`
      : '';
    return `<tr class="${offer.status === 'accepted' ? 'is-accepted' : ''}">
      <td class="order-offer-driver">${adminOrderPerson(adminOfferDriver(offer))}</td>
      <td class="order-offer-price"><b>${shekels(offer.price)}</b>${isCheapest ? ' <span class="order-chip" data-tone="info">الأرخص</span>' : ''}</td>
      <td>${escapeHtml(String(offer.estimatedTime || 0))} دقيقة</td>
      <td><span class="order-chip" data-tone="${tone}"${offer.rejectionReason ? ` title="${escapeHtml(offer.rejectionReason)}"` : ''}>${escapeHtml(label)}</span></td>
      <td class="order-offer-when">${escapeHtml(adminOrderDate(offer.createdAt))}</td>
      <td>${reject}</td>
    </tr>`;
  }).join('');
  return `<div class="order-offers-wrap"><table class="order-offers-table">
    <thead><tr><th scope="col">السائق</th><th scope="col">العرض</th><th scope="col">خلال</th><th scope="col">الحالة</th><th scope="col">وقت العرض</th><th scope="col" aria-label="إجراء"></th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

// What ended the order (cancelled or completed by the team or the system).
function adminOrderEnding(order) {
  if (order.cancelledAt) {
    const who = order.cancelledBy === 'customer' ? (order.byStore ? 'المتجر صاحب الطلب' : 'الزبون') : (order.cancelledBy === 'store' ? 'المتجر' : (order.cancelledByAdminId?.fullName || 'الفريق'));
    return `<div class="order-ending" data-tone="danger"><i class="fas fa-ban" aria-hidden="true"></i><div><strong>أُلغي ${escapeHtml(adminOrderDate(order.cancelledAt))} · ألغاه ${escapeHtml(who)}</strong><p>السبب: ${escapeHtml(order.cancelReason || 'غير مسجل')}</p></div></div>`;
  }
  if (order.completedBy) {
    const who = order.completedBy === 'system' ? `لحاله (ما رد ${order.byStore ? 'المتجر' : 'الزبون'} على تأكيد الاستلام)` : (order.completedByAdminId?.fullName || 'الفريق');
    const reason = order.completedBy === 'admin' ? `<p>سبب الإكمال: ${escapeHtml(order.completeReason || 'غير مسجل')}</p>` : '';
    return `<div class="order-ending" data-tone="success"><i class="fas fa-check-double" aria-hidden="true"></i><div><strong>أُنجز ${escapeHtml(adminOrderDate(order.completedAt))} · أكمله ${escapeHtml(who)}</strong>${reason}</div></div>`;
  }
  return '';
}

const GOODS_SIZE_LABELS = Object.freeze({ small: 'صغيرة', medium: 'وسط', large: 'كبيرة (بدها سيارة كبيرة)' });

/**
 * The new order form's answers (the owner, 2026-12-18): from where to
 * where, how many ride, the goods' size and loading help, the shop.
 */
/**
 * «صورة التسليم» (the owner, 2026-12-18): the driver's photo, kept 30 days,
 * near the top of the order (it was easy to miss under the chat).
 */
function adminDeliveryPhotoHtml(order) {
  if (!order.deliveryPhotoAt) return '';
  const kept = Date.now() - new Date(order.deliveryPhotoAt).getTime() < 30 * 24 * 3600 * 1000;
  const src = `/admin/orders/${encodeURIComponent(String(order._id))}/delivery-photo`;
  return `<div class="order-section-title" data-help-part="order-photo">📷 صورة التسليم</div>${kept
    ? `<a href="${src}" target="_blank" rel="noopener"><img class="order-chat-image" src="${src}" alt="صورة التسليم" loading="lazy"></a><time class="order-chat-time">${escapeHtml(adminOrderDate(order.deliveryPhotoAt))}</time>`
    : '<p class="order-description">انحذفت الصورة بعد 30 يوم.</p>'}`;
}

function adminOrderFormHtml(order) {
  const rows = [];
  if (order.pickup) rows.push(['من', order.pickup]);
  if (order.pickup && order.location) rows.push(['إلى', order.location]);
  if (order.passengers) rows.push(['عدد الركاب', order.passengers >= 4 ? '4 أو أكثر' : String(order.passengers)]);
  if (order.vehicleKind) rows.push(['نوع المركبة', VEHICLE_KIND_LABELS[order.vehicleKind] || order.vehicleKind]);
  if (order.goodsSize) rows.push(['حجم البضاعة', GOODS_SIZE_LABELS[order.goodsSize] || order.goodsSize]);
  if (order.goodsSize) rows.push(['مساعدة بالتحميل', order.loadingHelp ? 'آه' : 'لا']);
  if (order.shopName) rows.push(['من محل', order.shopName]);
  if (!rows.length) return '';
  return `<div class="order-summary">${rows.map(([label, value]) => `<div><small>${escapeHtml(label)}</small><span>${escapeHtml(value)}</span></div>`).join('')}</div>`;
}

const REJECTION_REASONS = Object.freeze({
  offer_expired: 'خلص وقت عرض سعره',
  released_by_team: 'شاله الفريق عن الطلب',
});

/** [stillWanted]: a window drawn again by itself, unless it was closed meanwhile. */
async function openOrderDetails(orderId, stillWanted = null) {
  try {
    const res = await adminFetch(`/admin/orders/${encodeURIComponent(orderId)}`);
    const data = await res.json();
    if (stillWanted && !stillWanted()) return;
    if (data.error) { adminAlert(data.error); return; }

    const { order } = data;
    const offers = Array.isArray(data.offers) ? data.offers : [];
    const rejections = Array.isArray(data.rejections) ? data.rejections : [];
    const customer = adminOrderCustomer(order);
    const provider = adminOrderProvider(order);
    const summary = [
      ['النوع', adminOrderTypeLabel(order.type)],
      ['السعر', `${shekels(order.price)}`],
      ['المنطقة', order.area || 'مش محدد'],
      ['انعمل', adminOrderDate(order.createdAt)],
    ];

    // The order at a glance, then who is on it, then how it ended.
    const parts = orderWindowParts('order', String(order._id));
    let html = `
      <div class="order-summary">${summary.map(([label, value]) => `<div><small>${escapeHtml(label)}</small><span>${escapeHtml(value)}</span></div>`).join('')}</div>
      ${order.description ? `<p class="order-description"><span>الوصف:</span> ${escapeHtml(order.description)}</p>` : ''}
      ${adminOrderFormHtml(order)}
      <div class="order-people">
        <div class="order-person"><span class="order-person-role">${storeRequestMark(order) || 'الزبون'}</span>${adminOrderPerson(customer)}<span data-order-message="customer"></span></div>
        <div class="order-person${order.providerId ? '' : ' is-empty'}"><span class="order-person-role">${order.providerId ? 'السائق' : 'السائق: لسا ما في'}</span>${order.providerId ? adminOrderPerson(provider) : ''}<span data-order-message="driver"></span></div>
        <div class="order-person" data-order-store hidden><span class="order-person-role">المتجر</span><strong class="order-person-name" data-order-store-name></strong><span data-order-message="store"></span></div>
      </div>
      ${parts.top}
      ${adminOrderEnding(order)}
      ${adminDeliveryPhotoHtml(order)}
      <div class="order-section-title" data-help-part="order-offers">عروض السائقين <span class="order-chip" data-tone="info">${offers.length}</span></div>
      ${adminOrderOffersTable(order, offers)}
    `;

    const returns = Array.isArray(data.deliveryReturns) ? data.deliveryReturns : [];
    if (returns.length > 0) {
      const returnReasons = {
        customer_unreachable: 'الزبون ما بيرد',
        customer_refused: 'الزبون رفض يستلم',
        item_unavailable: 'الغرض مش موجود',
        vehicle_breakdown: 'سيارته تعطّلت',
        other: 'سبب آخر',
      };
      const receiver = order.byStore ? 'المتجر' : 'الزبون';
      const answers = { received: `${receiver} قال: وصلني`, not_received: `${receiver} قال: ما وصلني` };
      html += '<div class="order-section-title" data-help-part="order-cannot">السائق كبس «لا أستطيع التوصيل»</div>';
      returns.forEach((item) => {
        const who = item.providerId && typeof item.providerId === 'object' ? item.providerId : {};
        const stage = item.stage === 'after_start' ? 'بعد ما طلع فيه (وصل الخبر للفريق)' : `قبل ما يطلع فيه (رجع الطلب ${order.byStore ? 'للمتجر' : 'للزبون'})`;
        const answer = item.stage === 'after_start' ? '' : (answers[item.customerAnswer] || `${receiver} لسا ما رد`);
        html += `<div class="order-offer-row">
          <div class="line"><strong>${quickAccountLink('driver', fileKey(who), who.fullName || 'مش محدد')}${who.publicId ? ` (ID ${escapeHtml(who.publicId)})` : ''}</strong><span class="muted">${escapeHtml(adminOrderDate(item.createdAt))}</span></div>
          <div class="line"><span>${escapeHtml(returnReasons[item.reason] || item.reason || '')}${item.reasonNote ? `: «${escapeHtml(item.reasonNote)}»` : ''}</span><span class="muted">${escapeHtml(stage)}</span></div>
          ${answer ? `<div class="line"><span class="muted">${escapeHtml(answer)}</span></div>` : ''}
        </div>`;
      });
    }

    // The customer's chat with the drivers, to read (owner, 2026-12-16):
    // the customer on one side, each driver on the other, by time.
    const chat = Array.isArray(data.chat) ? data.chat : [];
    if (chat.length > 0) {
      html += `<div class="order-section-title" data-help-part="order-chat">المحادثة <span class="order-chip" data-tone="neutral">${chat.length}</span> <small class="order-section-note">للقراءة فقط</small></div>`;
      const safeOrderId = encodeURIComponent(String(order._id));
      html += '<div class="order-chat">';
      chat.forEach((message) => {
        const fromDriver = message.sender === 'provider';
        const driver = message.providerId && typeof message.providerId === 'object' ? message.providerId : {};
        const who = fromDriver
          ? `السائق ${quickAccountLink('driver', fileKey(driver), driver.fullName || '')}${driver.publicId ? ` · ID ${adminCopyValue(driver.publicId, driver.publicId, 'ID')}` : ''}`
          : (order.byStore ? `المتجر ${escapeHtml(order.byStore.name || '')}` : `الزبون ${escapeHtml(customer.name || '')}`);
        const image = message.imageId
          ? `<a href="/admin/orders/${safeOrderId}/chat-images/${encodeURIComponent(String(message.imageId))}" target="_blank" rel="noopener"><img class="order-chat-image" src="/admin/orders/${safeOrderId}/chat-images/${encodeURIComponent(String(message.imageId))}" alt="صورة من المحادثة" loading="lazy"></a>`
          : '';
        html += `<div class="order-chat-row ${fromDriver ? 'from-driver' : 'from-customer'}">
          <div class="order-chat-who">${who}</div>
          ${message.text ? `<p class="order-chat-text">${escapeHtml(message.text)}</p>` : ''}
          ${image}
          <time class="order-chat-time">${escapeHtml(adminOrderDate(message.createdAt))}</time>
          ${chatRemovalHtml('order', order._id, { ...message, id: message._id })}
        </div>`;
      });
      html += '</div>';
    }

    // Not for this account to read: it may ask the owner to see it.
    if (data.chatHidden) {
      html += `<div class="order-section-title" data-help-part="order-chat">المحادثة</div><p class="order-chat-hidden">محادثة الزبون والسائق مش مسموحة لحسابك. ${accountActionButton('readOrderChat', [order._id], 'اقرا المحادثة', 'comments')}</p>`;
    }

    // Drivers who turned it down, or whose offer time ran out.
    if (rejections.length > 0) {
      html += `<div class="order-section-title" data-help-part="order-refused">سائقين رفضوا الطلب، أو خلص وقت عرضهم <span class="order-chip" data-tone="neutral">${rejections.length}</span></div>`;
      html += '<ul class="order-plain-list">';
      rejections.forEach((rejection) => {
        const driver = rejection.providerId && typeof rejection.providerId === 'object' ? rejection.providerId : {};
        const reason = REJECTION_REASONS[rejection.reason] || 'رفض الطلب';
        html += `<li><span>${adminCopyValue(driver.fullName || 'مش محدد', driver.fullName, 'الاسم')}${verifiedBadge(driver)}${driver.publicId ? ` · ID ${adminCopyValue(driver.publicId, driver.publicId, 'ID')}` : ''}</span><span class="order-chip" data-tone="neutral">${escapeHtml(reason)}</span><time>${escapeHtml(adminOrderDate(rejection.createdAt))}</time></li>`;
      });
      html += '</ul>';
    }

    // The rest, only the lines that have something.
    const more = [
      ['رقم الطلب كامل', adminCopyValue(String(order._id), String(order._id), 'رقم الطلب')],
      ['هاتف الطلب', order.phone ? `<span dir="ltr">${adminCopyValue(order.phone, order.phone, 'الرقم')}</span>` : ''],
      ['وقت ما خلص انتظار العروض', escapeHtml(adminOrderDate(order.offerWindowExpiredAt))],
      ['واقف لحد', escapeHtml(adminOrderDate(order.offerSuspendedUntil))],
      ['وقت ما اكتمل', order.completedBy ? '' : escapeHtml(adminOrderDate(order.completedAt))],
    ].filter(([, value]) => value);
    html += '<div class="order-section-title">تفاصيل أخرى</div>';
    html += more.map(([label, value]) => `<div class="row"><span class="label">${escapeHtml(label)}</span><span class="value">${value}</span></div>`).join('');
    html += adminDeliveryCodeRow(order) + parts.more;

    document.getElementById('orderDetailsSub').innerHTML = `طلب #${adminCopyValue(String(order._id).slice(-8), String(order._id), 'رقم الطلب')} · ${adminOrderStatusBadge(order.status)}`;
    const content = document.getElementById('orderDetailsContent');
    content.innerHTML = html;
    // Pressed in a file opened over another order: on top of it. Drawn again
    // by itself it stays where it is, never over what was opened meanwhile.
    if (!stillWanted) showPopup(document.getElementById('orderDetailsModal'));
    openOrderWindow(content);
  } catch (err) {
    adminAlert('ما قدرنا نحمّل تفاصيل الطلب');
  }
}

// The order again, now that its chat may be read (ACTION_PERMISSIONS asks first).
function readOrderChat(id) { openOrderDetails(id); }

// The money tools (js/money-extras.js, js/insurance.js), loaded after this file.
function undoStoreBillingPayment(...args) { moneyExtraActions.undoStorePayment(...args); }
function unlockPaymentCode(...args) { moneyExtraActions.unlockCode(...args); }
function editOwnCommission(...args) { moneyExtraActions.openOwnCommission(...args); }
function exemptOrderCommission(...args) { moneyExtraActions.exemptOrder(...args); }
function undoOrderExemption(...args) { moneyExtraActions.undoExemption(...args); }
function recordCustomerRefund(...args) { moneyExtraActions.openCustomerRefund(...args); }
function cancelCustomerRefund(...args) { moneyExtraActions.cancelRefund(...args); }
function setInsuranceExemption(userId, role, exempt) { changeInsuranceExemption(userId, role, exempt === 'exempt'); }

// The buttons of the window's own part (js/order-window.js, loaded after
// this file). [kind]: 'order' or 'storeOrder'.
function assignOrderDriver(kind, id) { orderWindowAction('assign', kind, id); }
function removeOrderDriver(kind, id) { orderWindowAction('remove', kind, id); }
function editOrderDetails(kind, id) { orderWindowAction('edit', kind, id); }
function widenOrder(kind, id) { orderWindowAction('widen', kind, id); }
function acceptOrderForStore(kind, id) { orderWindowAction('storeAccept', kind, id); }
function refuseOrderForStore(kind, id) { orderWindowAction('storeRefuse', kind, id); }
function readyOrderForStore(kind, id) { orderWindowAction('storeReady', kind, id); }
function messageOrderPerson(kind, id, who) { orderWindowAction('message', kind, id, who); }

async function adminCancelOrder(orderId) {
  // Typing the reason is the confirmation. It stays with the team unless
  // the box is ticked (the owner, 2026-12-10).
  const answer = await adminPrompt('ليش بدك تلغي الطلب؟ (ما بيرجع إلا من «رجّع الطلب»)', {
    checkbox: 'خلّي الزبون والسائق يشوفوا السبب بالإشعار (إذا ما علّمته بيضل للفريق بس)',
    ready: 'order-cancel',
  });
  if (answer === null || answer === undefined) return;
  const reason = String(answer.text).replace(/\s+/g, ' ').trim();
  if (reason.length < 3) {
    adminAlert('ما انلغى الطلب: اكتب السبب (3 أحرف على الأقل).');
    return;
  }
  await runOrderAction(orderId, 'cancel', { reason, showReason: answer.checked === true });
}

async function adminCompleteOrder(orderId) {
  // Typing the reason is the confirmation; it is kept for the team only.
  const typed = await adminPrompt('تأكد أول من الزبون إنه استلم. وبعدها اكتب ليش بتكمّل الطلب بداله (السبب بيشوفه الفريق بس). رح يوصل للزبون والسائق إشعار بأن الإدارة أكملت الطلب:', { ready: 'order-complete' });
  if (typed === null || typed === undefined) return;
  const reason = String(typed).replace(/\s+/g, ' ').trim();
  if (reason.length < 3) {
    adminAlert('ما اكتمل الطلب: اكتب السبب (3 أحرف على الأقل).');
    return;
  }
  await runOrderAction(orderId, 'complete', { reason });
}

async function adminResendOrder(orderId) {
  if (!await adminConfirm('نبعت الطلب كمان مرة للسائقين اللي بيقدروا ياخدوه؟')) return;
  await runOrderAction(orderId, 'resend');
}

async function adminEndSuspension(orderId) {
  if (!await adminConfirm('تسكّر هالطلب؟ بيبطّل يستنى عروض وبيصير «انتهى بدون سائق».')) return;
  await runOrderAction(orderId, 'end-suspension');
}

async function runOrderAction(orderId, action, body = null) {
  try {
    const res = await adminFetch(
      `/admin/orders/${encodeURIComponent(orderId)}/${action}`,
      body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : { method: 'POST' },
    );
    const data = await res.json();
    adminAlert(data.message || data.error || 'تم');
    loadOrders();
    if (document.getElementById('orderDetailsModal').classList.contains('show')) {
      openOrderDetails(orderId);
    }
  } catch (err) {
    adminAlert('ما زبط. جرّب كمان مرة');
  }
}

async function adminRejectOffer(orderId, offerId) {
  if (!await adminConfirm('ترفض عرض السعر هاد؟')) return;
  try {
    const res = await adminFetch(`/admin/orders/${encodeURIComponent(orderId)}/offers/${encodeURIComponent(offerId)}/reject`, { method: 'POST' });
    const data = await res.json();
    adminAlert(data.message || data.error || 'انرفض العرض');
    loadOrders();
    openOrderDetails(orderId);
  } catch (err) {
    adminAlert('ما قدرنا نرفض العرض. جرّب كمان مرة');
  }
}

function closeOrderDetails() {
  document.getElementById('orderDetailsModal').classList.remove('show');
}

async function openDriverReports(driverId) {
  try {
    const res = await adminFetch(`/admin/drivers/${encodeURIComponent(driverId)}/reports`);
    const data = await res.json();
    if (data.error) { adminAlert(data.error); return; }

    let html = '';
    if (!data.report || data.report.length === 0) {
      html = '<p data-presentation="p030">ما في سجلات في التقرير.</p>';
    } else {
      data.report.forEach((entry) => {
        const customer = entry.customerId && typeof entry.customerId === 'object' ? entry.customerId : {};
        const isDelivered = entry.recordType === 'delivered';
        const reason = isDelivered
          ? 'اكتمل الطلب'
          : entry.reason === 'offer_expired'
            ? 'خلص وقت عرض سعره'
            : 'السائق رفض الطلب';
        html += `<div class="order-offer-row">
          <div class="line"><strong>${escapeHtml(adminOrderTypeLabel(entry.type))}</strong><span>${escapeHtml(reason)}</span></div>
          <div class="line"><span class="muted">${storeRequestMark(entry) || `الزبون: ${quickAccountLink('user', fileKey(customer), customer.fullName || 'مش محدد')}`}${customer.publicId ? ` (ID ${escapeHtml(customer.publicId)})` : ''}</span><span class="muted">${escapeHtml(entry.phone || '')}</span></div>
          <div class="line"><span class="muted">${escapeHtml(entry.description || '')}</span><span class="muted">${escapeHtml(adminOrderDate(entry.reportAt))}</span></div>
        </div>`;
      });
    }

    if (data.limited) {
      html = `<p data-presentation="p030">يظهر آخر ${escapeHtml(String(data.limit || 200))} سجل فقط.</p>${html}`;
    }
    document.getElementById('driverReportSub').textContent = `السائق: ${data.provider.name} (${data.provider.publicId || ''})`;
    document.getElementById('driverReportContent').innerHTML = html;
    document.getElementById('driverReportModal').classList.add('show');
  } catch (err) {
    adminAlert('ما قدرنا نحمّل تقرير السائق');
  }
}

function closeDriverReport() {
  document.getElementById('driverReportModal').classList.remove('show');
}

// The blue "verified account" badge next to a customer's or driver's name.
function verifiedBadge(account) {
  if (!account || account.accountVerified !== true) return '';
  return ' <span class="verified-badge" title="عليه العلامة الزرقا" aria-label="عليه العلامة الزرقا"><i class="fas fa-circle-check"></i></span>';
}

function accountVerifiedButton(kind, account) {
  const verified = account.accountVerified === true;
  return `<button class="action-btn ${verified ? 'unverify' : 'verify'}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="toggleAccountVerified" data-admin-arg-count="3" data-admin-arg-1="${escapeHtml(kind)}" data-admin-arg-2="${escapeHtml(String(account._id))}" data-admin-arg-3="${verified ? 'true' : 'false'}"><i class="fas fa-circle-check"></i> ${verified ? 'شيل العلامة الزرقا' : 'اعطيه العلامة الزرقا'}</button>`;
}

// kind: 'driver', 'user' or 'store' (the store's id).
async function toggleAccountVerified(kind, id, currentVerified) {
  const next = String(currentVerified) !== 'true';
  const base = { driver: '/admin/drivers', store: '/admin/stores' }[kind] || '/admin/users';
  if (next && (kind === 'driver' || kind === 'store') && !await badgeMayBeGiven(kind, id)) return;
  try {
    const res = await adminFetch(`${base}/${encodeURIComponent(id)}/account-verified`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ verified: next }),
    });
    const data = await res.json();
    adminAlert(data.success
      ? (next ? 'صارت العلامة الزرقا تبيّن جنب اسمه بالتطبيق' : 'انشالت العلامة الزرقا')
      : (data.message || 'ما قدرنا نغيّر العلامة الزرقا'));
    if (kind === 'store') {
      openStoreFile(id);
      loadStoresList();
    } else if (kind === 'driver') {
      searchDriver();
      loadDriversList();
    } else {
      searchUser();
      loadUsersList();
    }
  } catch (err) {
    adminAlert('ما قدرنا نغيّر العلامة الزرقا');
  }
}

async function toggleDriverAvailability(driverId, currentAvailability) {
  const nextAvailability = String(currentAvailability) !== 'true';
  try {
    const res = await adminFetch(`/admin/drivers/${encodeURIComponent(driverId)}/availability`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ available: nextAvailability }),
    });
    const data = await res.json();
    adminAlert(data.success ? (nextAvailability ? 'صار السائق يستقبل طلبات' : 'وقف استقبال الطلبات عند السائق') : (data.message || 'ما قدرنا نغيّرها. جرّب كمان مرة'));
    searchDriver();
    loadDriversList();
  } catch (err) {
    adminAlert('ما قدرنا نغيّرها. جرّب كمان مرة');
  }
}

// A new search or filter starts from the first page.
document.getElementById('orderSearchBtn').addEventListener('click', () => loadOrders(1));
// On a phone a search box shows its short hint (data-phone-hint): the long
// one was cut in the middle of a word.
{
  const phone = window.matchMedia('(max-width: 760px)');
  const boxes = [...document.querySelectorAll('[data-phone-hint]')].map((box) => [box, box.placeholder]);
  const showHints = () => boxes.forEach(([box, long]) => { box.placeholder = phone.matches ? box.dataset.phoneHint : long; });
  phone.addEventListener('change', showHints);
  showHints();
}
document.getElementById('orderSearchInput').addEventListener('keypress', e => { if (e.key === 'Enter') loadOrders(1); });
document.getElementById('orderAreaFilter').addEventListener('keypress', e => { if (e.key === 'Enter') loadOrders(1); });
document.getElementById('orderStatusFilter').addEventListener('change', () => loadOrders(1));
document.getElementById('orderTypeFilter').addEventListener('change', () => loadOrders(1));


// ================================================
// 20. قوائم السائقين والمستخدمين أسفل شريط البحث
// ================================================
// The one wording of an account's state on the dashboard. "inactive" is
// how a frozen customer is listed (adminUsers.js), so it reads the same.
function adminAccountStatusLabel(status) {
  const map = {
    active: 'نشط',
    inactive: 'مجمّد',
    blocked: 'مجمّد',
    pending: 'لسا ما انقبل',
  };
  return map[status] || status || 'مش محدد';
}

function adminAccountStatusBadge(status) {
  const frozen = status === 'blocked' || status === 'inactive';
  const normalized = frozen ? 'cancelled' : (status === 'active' ? 'completed' : 'pending');
  return `<span class="order-status-badge ${normalized}">${escapeHtml(adminAccountStatusLabel(status))}</span>`;
}

// ---- «بلّش · صرله» and the free month (services/freeMonth.js) ----
// Each driver and store accepted since 2026-12-19 starts with 30 free days;
// the list shows when it started, its days since and the free days left,
// and the owner may extend them.
const freeMonthFilter = { drivers: false, stores: false };

function arabicDays(count) {
  const n = Math.max(0, Number(count) || 0);
  if (n === 0) return 'اليوم';
  if (n === 1) return 'يوم';
  if (n === 2) return 'يومين';
  if (n <= 10) return `${n} أيام`;
  return `${n} يوم`;
}

function freeMonthCell(kind, id, view) {
  const info = view || {};
  const started = info.startedAt ? formatDisplayDate(info.startedAt) : 'مش محدد';
  const since = info.days == null ? '' : `<br><small>صرله ${escapeHtml(arabicDays(info.days))}</small>`;
  let free = '';
  if (info.free === 'on') {
    free = `<br><span class="order-status-badge completed" title="لحد ${escapeHtml(formatDisplayDate(info.freeUntil))}">مجاني · باقي ${escapeHtml(arabicDays(info.freeDaysLeft))}</span>`;
  } else if (info.free === 'ended') {
    free = `<br><small class="free-month-ended">خلص المجاني ${escapeHtml(formatDisplayDate(info.freeUntil))}</small>`;
  }
  // A staff member asks the owner first, every time (editFreeMonth).
  const extend = `<br>${accountActionButton('editFreeMonth', [kind, id, info.free || ''], 'تعديل المجاني', 'gift')}`;
  return `<td class="free-month-cell">${escapeHtml(started)}${since}${free}${extend}</td>`;
}

function freeMonthFilterButton(list) {
  const on = freeMonthFilter[list] === true;
  return `<button type="button" class="order-action-btn${on ? ' details' : ''}" aria-pressed="${on}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="toggleFreeMonthFilter" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(list)}"><i class="fas fa-gift" aria-hidden="true"></i> ${on ? 'عرض الكل' : 'بالشهر المجاني بس'}</button>${editAllButton(list)}`;
}

/** «تعديل المجاني للكل»: every driver, or every store, at once (staff: the owner approves each time). */
function editAllButton(list) {
  // For the whole platform: refused for a staff member of some governorates.
  if (adminAccount.governorates.length > 0) return '';
  const who = list === 'stores' ? 'المتاجر' : 'السائقين';
  return `<button type="button" class="order-action-btn" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="editAllFreeMonths" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(list)}"><i class="fas fa-calendar-plus" aria-hidden="true"></i> تعديل المجاني لكل ${who}</button>`;
}

// The tick box of the windows below (the owner, 2026-12-26): whether the
// account is told of this change. Ticked until somebody takes it off.
const freeMonthTell = (what, { all = false } = {}) => ({
  checkbox: all ? `وصّلهم إشعار إنه شهرهم المجاني ${what}` : `وصّله إشعار إنه شهره المجاني ${what}`,
  checked: true,
});

/** How many of [list] are in their free month now; null: not known. */
async function freeMonthsNow(list) {
  try {
    const res = await adminFetch(`/admin/${list}?page=1&free=on`);
    const { total } = await res.json();
    return res.ok && Number.isInteger(total) ? total : null;
  } catch (_) {
    return null;
  }
}

async function editAllFreeMonths(list) {
  if (!(list in freeMonthFilter)) return;
  const who = list === 'stores' ? 'المتاجر' : 'السائقين';
  const mode = await adminSelect(`شو بدك تعمل بالشهر المجاني لكل ${who} مرة وحدة؟`, [
    { value: 'extend', label: 'تمديد: زيادة أيام للكل' },
    { value: 'shorten', label: 'تقصير: إنقاص أيام عن الكل' },
    { value: 'end', label: 'إنهاء المجاني اليوم عن الكل' },
  ], 'extend');
  if (!mode) return;
  let days = 0;
  let tell = true;
  const now = mode === 'extend' ? null : await freeMonthsNow(list);
  if (now === 0) { adminAlert(`ما في حدا من ${who} بالشهر المجاني هلأ.`); return; }
  const those = `كل ${who}${now === null ? '' : ` اللي عندهم مجاني (${now})`}`;
  if (mode === 'end') {
    const sure = await adminConfirm(`أكيد بدك تنهي الشهر المجاني اليوم عن ${those}؟\nمن هلأ بتنحسب عليهم العمولة أو الاشتراك. وما في زر يرجّع لكل واحد أيامه اللي كانت ضايلة إله.`, freeMonthTell('خلص', { all: true }));
    if (!sure) return;
    tell = sure.checked;
  } else {
    const cut = mode === 'shorten';
    const answer = await adminPrompt(cut
      ? `كم يوم بدك تنقص من الشهر المجاني عن ${those}؟ (من 1 لـ 365)\nبينقصوا من آخر يوم مجاني لكل واحد، واللي ضايله قد هالأيام أو أقل بيخلص مجانيه اليوم.`
      : `كم يوم بدك تمدّد الشهر المجاني لكل ${who}؟ (من 1 لـ 365)\nكل حساب بتنضافله الأيام على آخر يوم مجاني إله، واللي ما إله أو خلص بيبلّش من اليوم.`, freeMonthTell(cut ? 'نقص' : 'زاد', { all: true }));
    if (answer == null) return;
    tell = answer.checked;
    days = Number(String(answer.text).trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (!Number.isInteger(days) || days < 1 || days > 365) { adminAlert('اكتب عدد أيام من 1 لـ 365.'); return; }
    if (!await adminConfirm(`${cut ? `أكيد بدك تنقص ${days} يوم من المجاني عن ${those}؟ اللي بيخلص مجانيه بتنحسب عليه العمولة أو الاشتراك من هلأ.` : `أكيد بدك تمدّد ${days} يوم لكل ${who}؟`} ${tell ? 'كل واحد فيهم بيوصله إشعار.' : 'ما بيوصل إشعار لحدا.'}`)) return;
  }
  // Like the money actions: a staff member asks the owner every time.
  const doing = { end: 'إنهاء الشهر المجاني اليوم عن', shorten: `تقصير الشهر المجاني ${days} يوم عن`, extend: `تمديد الشهر المجاني ${days} يوم على` };
  const what = `${doing[mode]} كل ${who}${tell ? '' : '، بدون إشعار'}.`;
  if (await askOwnerFirst(list === 'stores' ? 'storesFreeMonthAll' : 'driversFreeMonthAll', { targetId: '', mode, days, tell }, what)) return;
  try {
    const res = await adminFetch(`/admin/${list}/free-month`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mode === 'end' ? { mode, tell } : { mode, days, tell }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) { adminAlert(data.message || data.error || 'ما قدرنا نعدّل الشهر المجاني.'); return; }
    if (list === 'stores') loadStoresList(); else loadDriversList();
    const told = tell ? 'ووصلهم إشعار' : 'بدون إشعار';
    const result = {
      end: `خلص الشهر المجاني اليوم عن ${data.count} من ${who}`,
      shorten: `نقص الشهر المجاني ${days} يوم عن ${data.count} من ${who}${data.ended > 0 ? `، ومنهم ${data.ended} خلص مجانيهم اليوم` : ''}`,
      extend: `تمدّد الشهر المجاني ${days} يوم لـ ${data.count} من ${who}`,
    };
    adminAlert(`${result[mode]}، ${told}.${data.failed > 0 ? `\nوما زبط مع ${data.failed}، وضلّوا زي ما هم: عدّلهم واحد واحد من «تعديل المجاني».` : ''}`);
  } catch (_) {
    adminAlert('ما قدرنا نعدّل الشهر المجاني.');
  }
}

function toggleFreeMonthFilter(list) {
  if (!(list in freeMonthFilter)) return;
  freeMonthFilter[list] = !freeMonthFilter[list];
  if (list === 'drivers') loadDriversList(1);
  else loadStoresList(1);
}

async function editFreeMonth(kind, id, state = '') {
  const label = kind === 'store' ? 'المتجر' : 'السائق';
  const free = state === 'on';
  const options = [{ value: 'extend', label: 'تمديد: زيادة أيام' }];
  if (free) {
    options.push({ value: 'shorten', label: 'تقصير: إنقاص أيام' });
    options.push({ value: 'end', label: 'إنهاء المجاني اليوم' });
  }
  const mode = await adminSelect(free
    ? `شو بدك تعمل بالشهر المجاني لهذا ${label}؟`
    : `هذا ${label} مش بالشهر المجاني هلأ. بتقدر تمدّدله (الأيام بتبلّش من اليوم):`, options, 'extend');
  if (!mode) return;
  let days = 0;
  let tell = true;
  if (mode === 'end') {
    const sure = await adminConfirm(`أكيد بدك تنهي الشهر المجاني لهذا ${label} اليوم؟ من هلأ بتنحسب عليه العمولة أو الاشتراك.`, freeMonthTell('خلص'));
    if (!sure) return;
    tell = sure.checked;
  } else {
    const answer = await adminPrompt(mode === 'shorten'
      ? `كم يوم بدك تقصّر الشهر المجاني لهذا ${label}؟ (من 1 لـ 365)\nبتنقص من آخر يوم مجاني، وإذا وصلت لليوم أو قبله بيخلص المجاني اليوم.`
      : `كم يوم بدك تمدّد الشهر المجاني لهذا ${label}؟ (من 1 لـ 365)\nبينضافوا على آخر يوم مجاني، وإذا كان خالص بيبلّشوا من اليوم.`, freeMonthTell(mode === 'shorten' ? 'نقص' : 'زاد'));
    if (answer == null) return;
    tell = answer.checked;
    days = Number(String(answer.text).trim().replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (!Number.isInteger(days) || days < 1 || days > 365) { adminAlert('اكتب عدد أيام من 1 لـ 365.'); return; }
  }
  // Like the money actions: a staff member asks the owner every time.
  const quiet = tell ? '' : '، بدون إشعار';
  const what = mode === 'end'
    ? `إنهاء الشهر المجاني اليوم لهذا ${label}${quiet}.`
    : `${mode === 'shorten' ? 'تقصير' : 'تمديد'} الشهر المجاني ${days} يوم لهذا ${label}${quiet}.`;
  if (await askOwnerFirst(kind === 'store' ? 'storeFreeMonth' : 'driverFreeMonth', { targetId: id, mode, days, tell }, what)) return;
  try {
    const base = kind === 'store' ? '/admin/stores' : '/admin/drivers';
    const res = await adminFetch(`${base}/${encodeURIComponent(id)}/free-month`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mode === 'end' ? { mode, tell } : { mode, days, tell }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) { adminAlert(data.message || data.error || 'ما قدرنا نعدّل الشهر المجاني.'); return; }
    if (kind === 'store') loadStoresList(); else loadDriversList();
    const until = formatDisplayDate(data.freeMonth?.freeUntil);
    adminAlert(data.told === 'ended'
      ? `خلص الشهر المجاني اليوم، ${tell ? 'ووصله إشعار' : 'بدون إشعار'}.`
      : `صار الشهر المجاني لحد ${until}، ${tell ? 'ووصله إشعار' : 'بدون إشعار'}.`);
  } catch (_) {
    adminAlert('ما قدرنا نعدّل الشهر المجاني.');
  }
}

/** The filters chosen above a list (list-filters.js) as its query, or ''. */
function listFilterQuery(list) {
  return typeof chosenListFilters === 'function' ? chosenListFilters(list) : '';
}

/** Says how many match; returns whether any filter is chosen. */
function listFiltered(list, total) {
  if (typeof showListFilterResult !== 'function') return false;
  showListFilterResult(list, total);
  return listFilterCount(list) > 0;
}

// The last question asked of each list: an answer to an older one is left out.
const accountListAsked = { drivers: 0, users: 0 };

async function loadDriversList(page) {
  const container = document.getElementById('driversList');
  if (!container) return;
  accountListAsked.drivers += 1;
  const asked = accountListAsked.drivers;

  try {
    const res = await adminFetch(`/admin/drivers?page=${listPageToLoad('drivers', page)}${freeMonthFilter.drivers ? '&free=on' : ''}${listFilterQuery('drivers')}`);
    const data = await res.json();
    if (asked !== accountListAsked.drivers) return;
    const drivers = data && Array.isArray(data.drivers) ? data.drivers : null;

    if (!drivers) {
      container.innerHTML = `<p data-presentation="p030">${escapeHtml(data?.error || 'ما قدرنا نحمّل السائقين')}</p>`;
      container.classList.add('show');
      return;
    }

    if (listPagePastEnd(data, drivers)) {
      await loadDriversList(data.pages);
      return;
    }

    const filtered = listFiltered('drivers', data.total);
    if (drivers.length === 0 && filtered) {
      container.innerHTML = `<div class="free-month-filter"><span data-help-part="free-month">الأيام المجانية:</span>${freeMonthFilterButton('drivers')}</div><p class="empty-state">ما في سائقين بهالفلترة.</p>`;
      container.classList.add('show');
      return;
    }
    if (drivers.length === 0) {
      container.innerHTML = freeMonthFilter.drivers
        ? `<div class="free-month-filter"><span data-help-part="free-month">الأيام المجانية:</span>${freeMonthFilterButton('drivers')}</div><p data-presentation="p030">ما في سائقين بالشهر المجاني هلأ.</p>`
        : '<p data-presentation="p030">لسا ما في سائقين مسجّلين.</p>';
      container.classList.add('show');
      return;
    }

    const rows = drivers.map((driver) => {
      const id = escapeHtml(String(driver._id));
      const busy = driver.blockedUntil && new Date(driver.blockedUntil) > new Date();
      const availability = driver.isAvailable
        ? '<span class="order-status-badge completed">متاح</span>'
        : '<span class="order-status-badge cancelled">غير متاح</span>';
      return `<tr>
        <td><strong>${quickAccountLink('driver', driver.publicId || driver._id, driver.fullName || 'مش محدد')}</strong>${verifiedBadge(driver)}${driver.publicId ? `<br><small>ID ${escapeHtml(driver.publicId)}</small>` : ''}</td>
        <td dir="ltr">${escapeHtml(driver.phone || '')}</td>
        <td>${escapeHtml(driver.governorate || 'مش محدد')}</td>
        <td>${escapeHtml(driver.city || driver.area || 'مش محدد')}</td>
        <td>${adminAccountStatusBadge(driver.status)}</td>
        <td>${availability}${busy ? ' <span class="order-status-badge pending">مشغول</span>' : ''}${typeof driverReachHtml === 'function' ? driverReachHtml(driver) : ''}</td>
        ${freeMonthCell('driver', String(driver._id), driver.freeMonth)}
        <td><button class="order-action-btn details" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="selectDriverFromList" data-admin-arg-count="1" data-admin-arg-1="${id}"><i class="fas fa-eye"></i> عرض</button></td>
      </tr>`;
    }).join('');

    container.innerHTML = `<h4 data-presentation="p017">قائمة السائقين</h4>
      <div class="free-month-filter"><span data-help-part="free-month">الأيام المجانية:</span>${freeMonthFilterButton('drivers')}</div>
      <table class="orders-table"><thead><tr><th>السائق</th><th>الجوال</th><th>المحافظة</th><th>المدينة / القرية</th><th>الحالة</th><th>التوفر</th><th>بلّش · صرله</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table>${listPagerHtml('drivers', data)}`;
    container.classList.add('show');
  } catch (err) {
    container.innerHTML = '<p data-presentation="p030">ما قدرنا نحمّل السائقين.</p>';
    container.classList.add('show');
  }
}

async function loadUsersList(page) {
  const container = document.getElementById('usersList');
  if (!container) return;
  accountListAsked.users += 1;
  const asked = accountListAsked.users;

  try {
    const res = await adminFetch(`/admin/users?page=${listPageToLoad('users', page)}${listFilterQuery('users')}`);
    const data = await res.json();
    if (asked !== accountListAsked.users) return;
    const users = data && Array.isArray(data.users) ? data.users : null;

    if (!users) {
      container.innerHTML = `<p data-presentation="p030">${escapeHtml(data?.error || 'ما قدرنا نحمّل الزبائن')}</p>`;
      container.classList.add('show');
      return;
    }

    if (listPagePastEnd(data, users)) {
      await loadUsersList(data.pages);
      return;
    }

    const filtered = listFiltered('users', data.total);
    if (users.length === 0) {
      container.innerHTML = `<p data-presentation="p030">${filtered ? 'ما في زبائن بهالفلترة.' : 'لسا ما في زبائن مسجّلين.'}</p>`;
      container.classList.add('show');
      return;
    }

    const rows = users.map((user) => {
      const id = escapeHtml(String(user._id));
      return `<tr>
        <td><strong>${quickAccountLink('user', user.publicId || user._id, user.fullName || 'مش محدد')}</strong>${verifiedBadge(user)}${user.publicId ? `<br><small>ID ${escapeHtml(user.publicId)}</small>` : ''}</td>
        <td dir="ltr">${escapeHtml(user.email || '')}</td>
        <td dir="ltr">${escapeHtml(user.phone || '')}</td>
        <td>${escapeHtml(user.governorate || 'مش محدد')}</td>
        <td>${escapeHtml(user.city || user.area || 'مش محدد')}</td>
        <td>${adminAccountStatusBadge(user.status)}</td>
        <td><button class="order-action-btn details" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="selectUserFromList" data-admin-arg-count="1" data-admin-arg-1="${id}"><i class="fas fa-eye"></i> عرض</button></td>
      </tr>`;
    }).join('');

    container.innerHTML = `<h4 data-presentation="p017">قائمة الزبائن</h4>
      <table class="orders-table"><thead><tr><th>الزبون</th><th>الإيميل</th><th>الجوال</th><th>المحافظة</th><th>المدينة / القرية</th><th>الحالة</th><th>شو بدك تعمل</th></tr></thead><tbody>${rows}</tbody></table>${listPagerHtml('users', data)}`;
    container.classList.add('show');
  } catch (err) {
    container.innerHTML = '<p data-presentation="p030">ما قدرنا نحمّل الزبائن. جرّب كمان مرة.</p>';
    container.classList.add('show');
  }
}

// A row of a list opens the file in a popup (the owner, 2026-12-18:
// popups, no hunting around; quick-access.js).
function selectDriverFromList(id) {
  openAccountPopup('driver', id);
}

function selectUserFromList(id) {
  openAccountPopup('user', id);
}

function closeDocuments() {
  document.getElementById('documentsModal').classList.remove('show');
  driverDocumentsContext = null;
}
document.getElementById('documentsModal').addEventListener('click', function (e) { if (e.target === this) closeDocuments(); });

function closeReport() { document.getElementById('reportModal').classList.remove('show'); }
function closeUserOrders() { document.getElementById('userOrdersModal').classList.remove('show'); }

function closeReportDetail() {
  document.getElementById('reportDetailModal').classList.remove('show');
  currentReportType = null;
  currentReportId = null;
}
document.getElementById('reportDetailModal').addEventListener('click', function (e) { if (e.target === this) closeReportDetail(); });

// ================================================
// 16. مودال القوائم الإحصائية
// ================================================
const ARABIC_MONTHS = [
  'كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران',
  'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول',
];
const ARABIC_WEEKDAYS = [
  'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت',
];

// "الجمعة 13/11/2026" for the day the server reported (Palestine time).
function commissionDayLabel({ year, month, day }) {
  if (!day) return commissionMonthLabel({ year, month });
  const weekday = ARABIC_WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${weekday} ${day}/${month}/${year}`;
}

// "تشرين الثاني 2026"
function commissionMonthLabel({ year, month }) {
  return `${ARABIC_MONTHS[month - 1] || month} ${year}`;
}

function money(value) {
  return (Number(value) || 0).toLocaleString('en-US');
}

// The month's report for the accountant (drivers and stores, a CSV for
// Excel): this month (Palestine time, as the server reported it) and the
// 23 before it.
function commissionExportBar({ year, month }, selectId = 'commissionExportMonth') {
  const now = new Date();
  const thisYear = Number(year) || now.getFullYear();
  const thisMonth = Number(month) || now.getMonth() + 1;
  const options = Array.from({ length: 24 }, (_, back) => {
    const index = thisYear * 12 + (thisMonth - 1) - back;
    const item = { year: Math.floor(index / 12), month: (index % 12) + 1 };
    const value = `${item.year}-${String(item.month).padStart(2, '0')}`;
    return `<option value="${escapeHtml(value)}">${escapeHtml(commissionMonthLabel(item))}</option>`;
  }).join('');
  return `
    <div class="commission-export-bar">
      <label for="${escapeHtml(selectId)}">تقرير شهر للمحاسب (السائقين والمتاجر):</label>
      <select id="${escapeHtml(selectId)}">${options}</select>
      <button type="button" class="action-btn activate" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="downloadCommissionCsv" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(selectId)}"><i class="fas fa-file-excel"></i> تنزيل Excel</button>
    </div>`;
}

async function downloadCommissionCsv(selectId = 'commissionExportMonth') {
  const month = document.getElementById(selectId)?.value || '';
  if (!/^\d{4}-\d{2}$/.test(month)) return;
  try {
    const res = await adminFetch(`/admin/api/commission-report/export.csv?month=${encodeURIComponent(month)}`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      adminAlert(body.message || 'ما قدرنا ننزّل التقرير.');
      return;
    }
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `swifora-commission-${month}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    adminAlert('ما قدرنا ننزّل التقرير.');
  }
}

async function renderCommissionReport(period, subEl, content, selectId) {
  const res = await adminFetch(
    `/admin/api/commission-report?period=${period === 'month' ? 'month' : 'today'}`,
  );
  const data = await res.json();
  const when = period === 'month'
    ? commissionMonthLabel(data)
    : commissionDayLabel(data);

  // Only when there is any: what was let off, and what went back to customers.
  const extras = [
    data.exempted > 0 && `عمولات أعفينا منها: ${shekels(data.exempted)}`,
    data.refunds > 0 && `مبالغ رجّعناها لزبائن: ${shekels(data.refunds)}`,
  ].filter(Boolean);
  subEl.textContent = [
    `${when} — الإجمالي: ${shekels(data.total)} من ${money(data.orders)} طلب`, ...extras,
  ].join(' · ');

  const exportBar = commissionExportBar(data, selectId);
  const drivers = Array.isArray(data.drivers) ? data.drivers : [];
  if (drivers.length === 0) {
    content.innerHTML = `${exportBar}<p>ما في عمولات بهالفترة.</p>`;
    return;
  }

  const rows = drivers.map((driver) => {
    const share = data.total > 0
      ? Math.round((driver.commission / data.total) * 100)
      : 0;
    const name = driver.deleted
      ? `<em>${escapeHtml(driver.name)}</em>`
      : `<strong>${quickAccountLink('driver', driver.publicId || driver.id || driver._id, driver.name)}</strong>`;
    return `
      <tr>
        <td>${name}<br><small>${escapeHtml(driver.publicId ? `ID ${driver.publicId}` : '')}</small></td>
        <td>${escapeHtml(driver.phone || '—')}</td>
        <td>${escapeHtml(money(driver.orders))}</td>
        <td>${shekels(driver.revenue)}</td>
        <td><strong>${shekels(driver.commission)}</strong><br><small>${escapeHtml(share)}٪ من الإجمالي</small></td>
      </tr>`;
  }).join('');

  content.innerHTML = `${exportBar}
    <div class="commissions-table-container">
      <table class="orders-table commission-report-table">
        <thead>
          <tr>
            <th>السائق</th>
            <th>الجوال</th>
            <th>الطلبات</th>
            <th>قيمة الطلبات</th>
            <th>عمولة سويفورا</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr>
            <th colspan="2">الإجمالي</th>
            <th>${escapeHtml(money(data.orders))}</th>
            <th>—</th>
            <th>${shekels(data.total)}</th>
          </tr>
        </tfoot>
      </table>
    </div>`;
}

// المال ← تقرير العمولة: the same report as the home page window, as a
// page (اليوم / هذا الشهر), with its own month list for the CSV.
let commissionReportPeriod = 'month';

async function loadCommissionReportPage() {
  const subEl = document.getElementById('commissionReportSub');
  const content = document.getElementById('commissionReportContent');
  if (!subEl || !content || !adminCan('dashboard.money')) return;
  document.querySelectorAll('.report-period-btn[data-report-period]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.reportPeriod === commissionReportPeriod));
  });
  subEl.textContent = '';
  content.innerHTML = '<p>جاري التحميل...</p>';
  try {
    await renderCommissionReport(commissionReportPeriod, subEl, content, 'commissionExportMonthPage');
  } catch (err) {
    content.innerHTML = '<p>ما قدرنا نحمّل تقرير العمولة.</p>';
  }
}

document.querySelectorAll('.report-period-btn[data-report-period]').forEach((button) => {
  button.addEventListener('click', () => {
    commissionReportPeriod = button.dataset.reportPeriod === 'today' ? 'today' : 'month';
    loadCommissionReportPage();
  });
});

async function openListModal(type, filter, title) {
  const modal = document.getElementById('listModal');
  const titleEl = document.getElementById('listModalTitle');
  const subEl = document.getElementById('listModalSub');
  const content = document.getElementById('listModalContent');

  if (!modal || !titleEl || !subEl || !content) return;

  titleEl.textContent = title || 'القائمة';

  if (type === 'commissionReport') {
    modal.classList.add('show');
    subEl.textContent = '';
    content.innerHTML = '<p>جاري التحميل...</p>';
    try {
      await renderCommissionReport(filter, subEl, content);
    } catch (err) {
      content.innerHTML = '<p>ما قدرنا نحمّل تقرير العمولة.</p>';
    }
    return;
  }

  if (type === 'payouts') {
    modal.classList.add('show');
    content.innerHTML = '<p>جاري التحميل...</p>';

    try {
      const res = await adminFetch('/admin/commissions');
      const data = await res.json();
      const drivers = (data.driverRows || []).filter(
        (driver) =>
          driver.paymentStatus !== 'paid' && Number(driver.commission) > 0,
      );

      subEl.textContent =
        `كل اللي عليهم: ${shekels(data.totalUnpaid)}`;

      if (drivers.length === 0) {
        content.innerHTML = '<p>ما في سائقين عليهم فلوس هلأ.</p>';
        return;
      }

      const rows = drivers
        .map(
          (driver) => `
        <tr>
          <td><strong>${quickAccountLink('driver', driver._id || driver.driverId, driver.name || 'مش محدد')}</strong><br><small>${escapeHtml(driver.driverId || '')}</small></td>
          <td dir="${driver.phone ? 'ltr' : 'auto'}">${escapeHtml(driver.phone || 'مش موجود')}</td>
          <td>${shekels(driver.commission)}</td>
          <td><button class="action-btn pay-now" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openPaymentCodeWindow" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(driver._id))}">رمز تأكيد الدفع</button></td>
        </tr>`,
        )
        .join('');

      content.innerHTML = `
        <table class="orders-table">
          <thead>
            <tr>
              <th>السائق</th>
              <th>الجوال</th>
              <th>اللي عليه</th>
              <th>شو بدك تعمل</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>`;
    } catch (err) {
      content.innerHTML = '<p>ما قدرنا نحمّل القائمة. جرّب كمان مرة.</p>';
    }
    return;
  }

  if (type === 'users') {
    usersModalFilter = ['active', 'inactive'].includes(filter) ? filter : 'all';
    subEl.textContent = { active: 'الزبائن اللي حساباتهم شغّالة', inactive: 'الزبائن اللي حساباتهم مش شغّالة' }[usersModalFilter] || 'كل الزبائن';
    content.innerHTML = '<p>جاري التحميل...</p>';
    modal.classList.add('show');
    await loadUsersModalPage(1);
    return;
  }
  if (type !== 'drivers') return;

  const isInactive = filter === 'inactive';
  const isActive = filter === 'active';

  subEl.textContent = isInactive
    ? 'السائقين اللي وقّفوا استقبال الطلبات'
    : isActive
      ? 'السائقين اللي بيستقبلوا طلبات هلأ'
      : 'جميع السائقين';

  content.innerHTML = '<p>جاري التحميل...</p>';
  modal.classList.add('show');
  driversModalFilter = isInactive ? 'inactive' : (isActive ? 'active' : 'all');
  await loadDriversModalPage(1);
}

// The drivers behind a home page counter (all / active / inactive), one
// page at a time. The server filters as the counters count.
let driversModalFilter = 'all';

async function loadDriversModalPage(page) {
  const content = document.getElementById('listModalContent');
  if (!content) return;
  const filter = driversModalFilter;
  const isInactive = filter === 'inactive';
  const params = new URLSearchParams({ page: String(listPageToLoad('driversModal', page)) });
  if (filter === 'active') params.set('availability', 'available');
  if (isInactive) params.set('availability', 'unavailable');

  try {
    const res = await adminFetch(`/admin/drivers?${params.toString()}`);
    const data = await res.json();
    const drivers = data && Array.isArray(data.drivers) ? data.drivers : null;

    if (!drivers) {
      content.innerHTML = '<p>ما قدرنا نحمّل قائمة السائقين.</p>';
      return;
    }

    // The list also says whether each driver keeps receiving orders.
    const filtered = drivers.filter((driver) => driver.deleted !== true);

    if (filtered.length === 0) {
      if (listPagePastEnd(data, filtered)) {
        await loadDriversModalPage(data.pages);
        return;
      }
      content.innerHTML = isInactive
        ? '<p>ما في سائقين موقّفين استقبال الطلبات هلأ.</p>'
        : '<p>ما في سائقين بهالقائمة.</p>';
      return;
    }

    const rows = filtered.map((driver) => {
      const available = driver.isAvailable !== false;
      const availability = available
        ? '<span class="order-status-badge completed">متاح</span>'
        : '<span class="order-status-badge cancelled">غير متاح</span>';
      return `<tr>
        <td><strong>${quickAccountLink('driver', driver.publicId || driver._id, driver.fullName || 'مش محدد')}</strong>${driver.publicId ? `<br><small>ID ${escapeHtml(driver.publicId)}</small>` : ''}</td>
        <td>${escapeHtml(driver.phone || '')}</td>
        <td>${escapeHtml(driver.area || 'مش محدد')}</td>
        <td>${availability}</td>
        <td>${adminAccountStatusBadge(driver.status)}</td>
      </tr>`;
    }).join('');

    content.innerHTML = `
      <table class="orders-table">
        <thead>
          <tr>
            <th>السائق</th>
            <th>الجوال</th>
            <th>المنطقة</th>
            <th>استقبال الطلبات</th>
            <th>حالة الحساب</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>${listPagerHtml('driversModal', data)}`;
  } catch (err) {
    content.innerHTML = '<p>ما قدرنا نحمّل القائمة.</p>';
  }
}

// The customers behind a home page counter (all / active / inactive), as the
// counters count them.
let usersModalFilter = 'all';

async function loadUsersModalPage(page) {
  const content = document.getElementById('listModalContent');
  if (!content) return;
  try {
    const res = await adminFetch(`/admin/users?state=${usersModalFilter}&page=${listPageToLoad('usersModal', page)}`);
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.users)) throw new Error(`Users failed with HTTP ${res.status}`);
    if (listPagePastEnd(data, data.users)) {
      await loadUsersModalPage(data.pages);
      return;
    }
    if (data.users.length === 0) {
      content.innerHTML = '<p>ما في زبائن بهالقائمة.</p>';
      return;
    }
    const rows = data.users.map((user) => `<tr>
        <td><strong>${quickAccountLink('user', user.publicId || user._id, user.fullName || 'مش محدد')}</strong>${verifiedBadge(user)}${user.publicId ? `<br><small>ID ${escapeHtml(user.publicId)}</small>` : ''}</td>
        <td dir="ltr">${escapeHtml(user.phone || '')}</td>
        <td>${escapeHtml(user.city || user.area || 'مش محدد')}</td>
        <td>${adminAccountStatusBadge(user.status)}</td>
      </tr>`).join('');
    content.innerHTML = `<table class="orders-table"><thead><tr><th>الزبون</th><th>الجوال</th><th>المنطقة</th><th>حالة الحساب</th></tr></thead><tbody>${rows}</tbody></table>${listPagerHtml('usersModal', data)}`;
  } catch (err) {
    content.innerHTML = '<p>ما قدرنا نحمّل قائمة الزبائن. جرّب كمان شوي.</p>';
  }
}

/** Shows a popup; one that is already open under another comes to the top. */
function showPopup(overlay) {
  if (overlay.classList.contains('show')) window.popupToTop?.(overlay);
  else overlay.classList.add('show');
}

function closeListModal() { document.getElementById('listModal').classList.remove('show'); }

// ================================================
// كشف الحساب والفواتير
// ================================================
// The account statement opens in its own tab (printable, with a period
// filter and an Excel download).
function openAccountStatement(kind, accountId) {
  if (!['driver', 'user'].includes(kind) || !/^[a-f0-9]{24}$/i.test(String(accountId))) return;
  window.open(`/admin/account-reports/${kind}/${encodeURIComponent(accountId)}`, '_blank', 'noopener');
}

// Whether the account's email is confirmed (services/oldAccountsEmail.js):
// 'confirmed', 'waiting' (a new account that has not opened its link),
// 'old' (made before confirming was asked, never confirmed) or 'none' (the
// team added him without an email).
function emailStateChip(state) {
  if (state === 'old') return accountChip('إيميله مش مؤكَّد (حساب قديم)', 'warn', 'envelope');
  if (state === 'waiting') return accountChip('لسا ما كبس على رابط التأكيد بإيميله', 'warn', 'envelope');
  if (state === 'confirmed') return accountChip('إيميله مؤكَّد', 'ok', 'envelope-open-text');
  if (state === 'none') return accountChip('بدون إيميل: بيدخل باسم من رقمه', '', 'envelope');
  return '';
}

/**
 * The two ways to confirm, while the account is not confirmed: the link by
 * email, or (the owner, 2026-12-16) by SMS or WhatsApp when the email does
 * not arrive.
 */
function emailConfirmButton(userId, state) {
  if (state !== 'old' && state !== 'waiting') return '';
  return accountActionButton('sendEmailConfirmation', [userId], 'ابعتله رابط التأكيد عالإيميل', 'envelope')
    + accountActionButton('sendMessageConfirmation', [userId], 'أكّدله برسالة SMS', 'comment-sms');
}

async function sendEmailConfirmation(userId) {
  if (!/^[a-f0-9]{24}$/i.test(String(userId))) return;
  const ok = await adminConfirm('نرسل رابط تأكيد الإيميل لإيميل هالحساب؟ الرابط بيشتغل 24 ساعة، ويؤكّد به إيميله بضغطة.');
  if (!ok) return;
  try {
    const response = await adminFetch(`/admin/email-confirmation/send/${encodeURIComponent(userId)}`, { method: 'POST' });
    const data = await response.json().catch(() => ({}));
    await adminAlert(data.message || (response.ok ? 'أُرسل رابط التأكيد.' : 'ما قدرنا نبعت الرابط. جرّب كمان مرة.'));
  } catch {
    await adminAlert('ما قدرنا نبعت الرابط. تأكد من الإنترنت وجرّب كمان مرة.');
  }
}

// A one-time link (24 hours) put in a message the owner sends from their
// phone (signup-message.js); the server sends nothing.
async function sendMessageConfirmation(userId) {
  if (!/^[a-f0-9]{24}$/i.test(String(userId))) return;
  try {
    const response = await adminFetch(`/admin/email-confirmation/message-link/${encodeURIComponent(userId)}`, { method: 'POST' });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.contact?.confirmLink) showSignupMessage(data.message, data.contact);
    else await adminAlert(data.message || 'ما قدرنا نجهّز الرابط. جرّب كمان مرة.');
  } catch {
    await adminAlert('ما قدرنا نجهّز الرابط. تأكد من الإنترنت وجرّب كمان مرة.');
  }
}

function openAccountActivity(accountId, label) {
  if (!adminAccount.isOwner || !/^[a-f0-9]{24}$/i.test(String(accountId))) return;
  document.dispatchEvent(new CustomEvent('admin:account-activity', { detail: { key: String(accountId), label: String(label || '') } }));
}

const INVOICE_METHOD_LABELS = {
  manual_admin: 'لوحة التحكم',
  driver_code: 'رمز كتبه بالتطبيق',
  driver_code_partial: 'جزء من اللي عليه، برمز كتبه بالتطبيق',
};
// A method with no name here yet reads as this, never its raw code.
const OTHER_METHOD_LABEL = 'طريقة أخرى';

// The driver's invoices (one per commission payment) in the list window.
async function openDriverInvoices(driverId) {
  const modal = document.getElementById('listModal');
  const content = document.getElementById('listModalContent');
  document.getElementById('listModalTitle').textContent = 'فواتير السائق';
  document.getElementById('listModalSub').textContent = 'كل ما يدفع بتطلع فاتورة لحالها';
  content.innerHTML = '<p class="loading">جاري التحميل...</p>';
  showPopup(modal);
  invoicesDriverId = driverId;
  await loadDriverInvoicesPage(1);
}

let invoicesDriverId = '';

async function loadDriverInvoicesPage(page) {
  const content = document.getElementById('listModalContent');
  if (!content || !invoicesDriverId) return;
  try {
    const res = await adminFetch(`/admin/account-reports/invoices?driverId=${encodeURIComponent(invoicesDriverId)}&page=${listPageToLoad('invoices', page)}`);
    const data = await res.json();
    const invoices = Array.isArray(data.invoices) ? data.invoices : [];
    if (listPagePastEnd(data, invoices)) {
      await loadDriverInvoicesPage(data.pages);
      return;
    }
    if (invoices.length === 0) {
      content.innerHTML = '<p class="not-found">لسا ما في فواتير. بتطلع لحالها كل ما يدفع.</p>';
      return;
    }
    const rows = invoices.map((invoice) => `<tr${invoice.voided ? ' class="row-muted"' : ''}>
        <td dir="ltr">${escapeHtml(invoice.code)}</td>
        <td>${escapeHtml(formatDisplayDateTime(invoice.issuedAt))}</td>
        <td>${escapeHtml(invoice.ordersCount)}</td>
        <td class="amount">${escapeHtml(Number(invoice.gross || 0).toFixed(2))}</td>
        <td class="amount">${escapeHtml(Number(invoice.paidAmount || 0).toFixed(2))}</td>
        <td>${escapeHtml(INVOICE_METHOD_LABELS[invoice.method] || (invoice.method ? OTHER_METHOD_LABEL : ''))}${escapeHtml(payHowText({ payVia: invoice.payVia }))}</td>
        <td>${invoice.voided ? 'ملغاة' : 'صالحة'}</td>
        <td><a class="order-action-btn details" href="/admin/account-reports/invoices/${encodeURIComponent(invoice.id)}" target="_blank" rel="noopener">عرض / طباعة</a></td>
      </tr>`).join('');
    content.innerHTML = `<table class="orders-table"><thead><tr><th>رقم الفاتورة</th><th>تاريخ الإصدار</th><th>الطلبات</th><th>قيمة الطلبات</th><th>المدفوع</th><th>طريقة الدفع</th><th>الحالة</th><th></th></tr></thead><tbody>${rows}</tbody></table>${listPagerHtml('invoices', data)}`;
  } catch (err) {
    content.innerHTML = '<p class="not-found">ما قدرنا نحمّل الفواتير.</p>';
  }
}
document.getElementById('listModal').addEventListener('click', function (e) { if (e.target === this) closeListModal(); });

// ================================================
// 17. إعدادات كلمة المرور
// ================================================
function openResetPassword() {
  document.getElementById('resetPasswordModal').classList.add('show');
  document.getElementById('currentPassword').value = '';
  document.getElementById('newPassword').value = '';
  document.getElementById('confirmPassword').value = '';
  document.getElementById('resetMsg').className = 'msg';
  document.getElementById('resetMsg').textContent = '';
  clearMissingFields(document.getElementById('resetPasswordModal'));
}

function closeResetPassword() {
  // A temporary password has to be replaced before anything else.
  if (adminAccount.mustChangePassword) return;
  document.getElementById('resetPasswordModal').classList.remove('show');
}

/** A new account (or one the owner reset) chooses its own password first. */
function requirePasswordChange() {
  const modal = document.getElementById('resetPasswordModal');
  if (!modal) return;
  openResetPassword();
  modal.classList.add('must-change');
  const title = modal.querySelector('h2');
  if (title && title.lastChild) title.lastChild.textContent = ' اختر كلمة سر جديدة';
  const sub = modal.querySelector('.sub');
  if (sub) sub.textContent = 'هذه كلمة سر مؤقتة من المدير. اكتبها في الخانة الأولى، ثم اختر كلمة سر خاصة بك (12 حرفاً على الأقل) للمتابعة.';
  const current = document.getElementById('currentPassword');
  if (current) {
    current.placeholder = 'كلمة السر المؤقتة';
    current.focus();
  }
}
document.getElementById('resetPasswordModal').addEventListener('click', function (e) {
  if (e.target === this) closeResetPassword();
});

async function handleResetPassword() {
  const current = document.getElementById('currentPassword').value.trim();
  const newPass = document.getElementById('newPassword').value.trim();
  const confirmPass = document.getElementById('confirmPassword').value.trim();
  const msgEl = document.getElementById('resetMsg');

  const missing = emptyFields(['currentPassword', 'newPassword', 'confirmPassword']
    .map((id) => document.getElementById(id)));
  if (missing.length) {
    msgEl.className = 'msg error';
    msgEl.textContent = missingFieldsMessage(missing);
    markMissingFields(missing, { focus: true });
    return;
  }
  if (newPass.length < 12) {
    msgEl.className = 'msg error';
    msgEl.textContent = 'كلمة السر الجديدة لازم تكون 12 حرف على الأقل.';
    return;
  }
  if (newPass !== confirmPass) {
    msgEl.className = 'msg error';
    msgEl.textContent = 'كلمتين السر مش زي بعض.';
    return;
  }

  try {
    const res = await adminFetch('/admin/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: current, newPassword: newPass, confirmPassword: confirmPass })
    });
    const data = await res.json();
    if (data.success) {
      msgEl.className = 'msg success';
      msgEl.textContent = 'تغيّرت كلمة السر!';
      if (adminAccount.mustChangePassword) {
        setTimeout(() => { location.reload(); }, 1200);
        return;
      }
      setTimeout(() => { closeResetPassword(); }, 2000);
    } else {
      msgEl.className = 'msg error';
      msgEl.textContent = data.message;
    }
  } catch (err) {
    msgEl.className = 'msg error';
    msgEl.textContent = 'انقطع الاتصال';
  }
}

// ================================================
// 18. المصادقة الثنائية
// ================================================
// The setup window: a QR code for the authenticator app, the key to type
// by hand, then the 6-digit code. Required for every account when the
// server says so (adminAccount.mustSetupTwoFactor): it cannot be closed.
let twoFactorForced = false;

function setTwoFactorMessage(text, type = '') {
  const element = document.getElementById('twoFactorMsg');
  if (!element) return;
  element.textContent = text || '';
  element.className = `msg ${type}`.trim();
}

function closeTwoFactor() {
  if (twoFactorForced) return;
  document.getElementById('twoFactorModal')?.classList.remove('show');
}

async function openTwoFactorSetup({ forced = false } = {}) {
  twoFactorForced = forced;
  const modal = document.getElementById('twoFactorModal');
  if (!modal) return;
  modal.classList.toggle('forced', forced);
  document.getElementById('twoFactorIntro').textContent = forced
    ? 'لحماية لوحة التحكم، صار القفل الثاني لازم لكل الحسابات. شغّله هلأ لتكمّل؛ وكل ما تدخل بدها الرمز اللي بيطلع بتطبيق الرموز على هاتفك.'
    : 'حتى لو حدا عرف كلمة سرك ما بيقدر يدخل: كل ما تدخل بدها كمان الرمز اللي بيطلع بتطبيق الرموز على تلفونك.';
  document.getElementById('twoFactorSetupStep').hidden = false;
  document.getElementById('twoFactorDoneStep').hidden = true;
  document.getElementById('twoFactorCode').value = '';
  document.getElementById('twoFactorQr').removeAttribute('src');
  document.getElementById('twoFactorSecret').textContent = '';
  setTwoFactorMessage('جاري التحضير...');
  modal.classList.add('show');

  try {
    const response = await adminFetch('/admin/2fa/setup', { method: 'POST' });
    const setup = await response.json();
    if (!setup.success) {
      setTwoFactorMessage(setup.message || 'ما قدرنا نجهّز القفل الثاني.', 'error');
      return;
    }
    if (setup.qrSvg) {
      document.getElementById('twoFactorQr').src =
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(setup.qrSvg)}`;
    }
    document.getElementById('twoFactorSecret').textContent =
      String(setup.secret || '').replace(/(.{4})/g, '$1 ').trim();
    setTwoFactorMessage('');
    document.getElementById('twoFactorCode').focus();
  } catch {
    setTwoFactorMessage('انقطع الاتصال. جرّب كمان مرة.', 'error');
  }
}

async function enableTwoFactor() {
  const input = document.getElementById('twoFactorCode');
  const code = (input.value || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) {
    setTwoFactorMessage('اكتب الرمز المكوّن من 6 أرقام كما يظهر في التطبيق.', 'error');
    return;
  }
  const button = document.getElementById('twoFactorEnableButton');
  button.disabled = true;
  try {
    const response = await adminFetch('/admin/2fa/enable', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const result = await response.json();
    if (!result.success) {
      setTwoFactorMessage(result.message || 'ما قدرنا نشغّل القفل الثاني.', 'error');
      return;
    }
    document.getElementById('twoFactorRecoveryCodes').textContent = (result.recoveryCodes || []).join('\n');
    document.getElementById('twoFactorSetupStep').hidden = true;
    document.getElementById('twoFactorDoneStep').hidden = false;
    setTwoFactorMessage('');
  } catch {
    setTwoFactorMessage('انقطع الاتصال. جرّب كمان مرة.', 'error');
  } finally {
    button.disabled = false;
  }
}

function finishTwoFactorSetup() {
  // The session was renewed when two-factor was turned on.
  location.reload();
}

document.getElementById('twoFactorEnableButton')?.addEventListener('click', enableTwoFactor);
document.getElementById('twoFactorCode')?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') enableTwoFactor();
});
document.getElementById('twoFactorDoneButton')?.addEventListener('click', finishTwoFactorSetup);
document.getElementById('twoFactorCloseButton')?.addEventListener('click', closeTwoFactor);
document.getElementById('twoFactorCopyButton')?.addEventListener('click', async () => {
  const codes = document.getElementById('twoFactorRecoveryCodes').textContent || '';
  try {
    await navigator.clipboard.writeText(codes);
    setTwoFactorMessage('تم نسخ رموز الطوارئ.', 'success');
  } catch {
    setTwoFactorMessage('ما انتسخت لحالها: انسخها بإيدك.', 'error');
  }
});

async function manageTwoFactor() {
  try {
    const statusResponse = await adminFetch('/admin/2fa/status');
    const status = await statusResponse.json();

    if (!status.success) {
      adminAlert(status.message || 'ما قدرنا نعرف إذا القفل الثاني شغّال');
      return;
    }

    if (status.enabled && status.required) {
      adminAlert('القفل الثاني شغّال على حسابك، وهو لازم على كل حسابات لوحة التحكم.\n\nإذا ضاع تلفونك، ادخل برمز من رموز الطوارئ. وإذا فقدتها أيضاً، يعيد المسؤول تعيين كلمة سر حسابك فتبدأ الإعداد من جديد.');
      return;
    }

    if (status.enabled) {
      const password = await adminPrompt('أدخل كلمة سر المدير لتشيل القفل الثاني:', { password: true });

      if (password === null) return;

      const code = await adminPrompt('اكتب الرمز من تطبيق الرموز، أو رمز من رموز الطوارئ:');

      if (code === null) return;

      const response = await adminFetch('/admin/2fa/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, code }),
      });
      const result = await response.json();

      adminAlert(result.message || (result.success ? 'انشال القفل الثاني' : 'ما قدرنا نشيله'));
      return;
    }

    openTwoFactorSetup();
  } catch (err) {
    adminAlert('انقطع الاتصال');
  }
}

// ================================================
// 18. الإعلانات
// ================================================
let adsCache = [];

function adAudienceLabel(audience) {
  switch (audience) {
    case 'customers':
      return 'الزبائن';
    case 'providers':
      return 'السائقين';
    case 'stores':
      return 'أصحاب المتاجر';
    default:
      return 'الزبائن والسائقين';
  }
}

function adStatusBadge(isActive) {
  return isActive
    ? '<span class="order-status-badge completed">نشط</span>'
    : '<span class="order-status-badge cancelled">متوقف</span>';
}

// «يبدأ / ينتهي» said plainly (the owner, 2026-12-21: «دائم» and a bare
// date were not clear): the day's name, date and time in Palestine, and
// how long until it starts or ends, or since it ended.
const AD_WEEKDAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** The day's name and date in Palestine: «الأربعاء 20/01/2027». */
function adDay(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  const { year, month, day } = palestineParts(date);
  const weekday = AD_WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${weekday} ${formatDisplayDate(date)}`;
}

/** «الأربعاء 20/01/2027 · 11:59 PM», for one line. */
function adDayAndTime(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return `${adDay(date)} · ${formatDisplayTime(date)}`;
}

/** An Arabic count: «يوم», «يومين», «3 أيام», «29 يوم». */
function adCount(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  return `${n} ${n <= 10 ? few : many}`;
}

/** «10 دقائق», «30 دقيقة». */
function minutesCount(minutes) {
  return adCount(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة');
}

/** A length of time in words: «29 يوم», «يومين و5 ساعات», «3 ساعات», «دقيقتين». */
function adTimeSpan(ms) {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const dayText = (n) => adCount(n, 'يوم', 'يومين', 'أيام', 'يوم');
  const hourText = (n) => adCount(n, 'ساعة', 'ساعتين', 'ساعات', 'ساعة');
  if (days >= 3) return dayText(days);
  if (days >= 1) return hours ? `${dayText(days)} و${hourText(hours)}` : dayText(days);
  if (hours >= 1) return hourText(hours);
  return minutesCount(minutes);
}

/** One «يبدأ / ينتهي» block: a label, the day, the hour, and a chip. */
function adPeriodItem(label, value, chip = '', chipClass = '') {
  const date = new Date(value);
  return `<div class="ad-period-item"><b>${escapeHtml(label)}</b>`
    + `<span>${escapeHtml(adDay(date))}</span>`
    + `<span class="ad-period-hour">الساعة ${escapeHtml(formatDisplayTime(date))}</span>`
    + (chip ? `<span class="ad-period-left${chipClass ? ` ${chipClass}` : ''}">${escapeHtml(chip)}</span>` : '')
    + '</div>';
}

/** The «الفترة» cell: when the ad starts and ends, and how long is left. */
function adPeriodHtml(ad, now = new Date()) {
  const start = ad.startsAt ? new Date(ad.startsAt) : null;
  const end = ad.endsAt ? new Date(ad.endsAt) : null;
  const items = [];

  if (!start) {
    items.push('<div class="ad-period-item"><b>يبدأ</b><span>من أول ما انضاف</span>'
      + (ad.createdAt ? `<span class="ad-period-hour">${escapeHtml(adDayAndTime(ad.createdAt))}</span>` : '')
      + '</div>');
  } else if (start > now) {
    items.push(adPeriodItem('يبدأ', start, `بيبلّش بعد ${adTimeSpan(start - now)}`, 'soon'));
  } else {
    items.push(adPeriodItem('بدأ', start));
  }

  if (end && end > now) {
    const closeToEnd = end - now < 3 * 24 * 3600 * 1000;
    items.push(adPeriodItem('ينتهي', end, `باقي ${adTimeSpan(end - now)}`, closeToEnd ? 'ending' : ''));
  } else if (end) {
    items.push(adPeriodItem('انتهى', end, `خلص من ${adTimeSpan(now - end)} · ما عاد يطلع بالتطبيق`, 'ended'));
  }
  return `<div class="ad-period">${items.join('')}</div>`;
}

function toDateTimeLocal(value) {
  if (!value) return '';

  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';

  const pad = (number) => String(number).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function setAdFormMessage(message, type = '') {
  const element = document.getElementById('adFormMsg');
  if (!element) return;

  element.textContent = message || '';
  element.className = `settings-message ${type}`.trim();
}

function resetAdForm() {
  const form = document.getElementById('adForm');
  if (!form) return;

  form.reset();
  form.dataset.editingId = '';
  document.getElementById('adTitle').value = '';
  document.getElementById('adBody').value = '';
  document.getElementById('adStartsAt').value = '';
  document.getElementById('adEndsAt').value = '';
  document.getElementById('adSortOrder').value = '0';
  document.getElementById('adAudience').value = 'all';
  setAdGovernorates();
  document.getElementById('adIsActive').value = 'true';
  document.getElementById('adShowCountdown').value = 'false';
  setAdLinkForm('');
  syncAdAudience();
  setAdFormMessage('');
}

// ---- What a tap on the ad opens: '' | 'app:<screen>' | 'https://...' ----
const AD_SCREEN_LABELS = {
  create_order: 'إنشاء طلب جديد',
  my_orders: 'الطلبات',
  support: 'التواصل مع الدعم',
  notifications: 'الإشعارات',
  insurance_wallet: 'رصيد التأمين',
  shop: 'التسوّق من المتاجر',
  deals: 'خصومات وعروض المتاجر',
  earnings: 'سجل الأرباح',
  work_hours: 'مواعيد دوامي',
  catalog: 'قائمتي',
  store_hours: 'ساعات عمل المتجر',
  store_sales: 'مبيعاتي',
};

/** Offers only what the chosen people can open (services/adPayload.js). */
function syncAdAudience() {
  const audience = document.getElementById('adAudience').value;
  const people = audience === 'all' ? ['customers', 'providers'] : [audience];
  for (const id of ['adLinkType', 'adLinkScreen']) {
    const select = document.getElementById(id);
    for (const option of select.options) {
      const forWhom = option.dataset.adFor;
      const fits = !forWhom || forWhom.split(' ').some((name) => people.includes(name));
      option.hidden = !fits;
      option.disabled = !fits;
    }
    if (select.selectedOptions[0]?.disabled) {
      select.value = [...select.options].find((option) => !option.disabled).value;
    }
  }
  syncAdLinkFields();
}

function syncAdLinkFields() {
  const type = document.getElementById('adLinkType')?.value || '';
  const screenGroup = document.getElementById('adLinkScreenGroup');
  const urlGroup = document.getElementById('adLinkUrlGroup');
  const storeGroup = document.getElementById('adLinkStoreGroup');
  if (screenGroup) screenGroup.hidden = type !== 'app';
  if (urlGroup) urlGroup.hidden = type !== 'url';
  if (storeGroup) storeGroup.hidden = type !== 'store';
}

// «فتح صفحة متجر» (the owner, 2026-12-21): the stores an ad can open.
let adStoresLoaded = false;

async function loadAdStores() {
  const select = document.getElementById('adLinkStore');
  if (!select || adStoresLoaded) return;
  try {
    const response = await adminFetch('/admin/ads/stores');
    const data = await response.json();
    if (!data || !Array.isArray(data.stores)) return;
    const chosen = select.value;
    for (const store of data.stores) {
      if (select.querySelector(`option[value="${CSS.escape(store._id)}"]`)) continue;
      const option = document.createElement('option');
      option.value = store._id;
      option.textContent = [store.name, store.area].filter(Boolean).join(' · ');
      select.appendChild(option);
    }
    if (chosen) select.value = chosen;
    adStoresLoaded = true;
  } catch (err) {
    // The picker keeps its first line; saving then asks to choose a store.
  }
}

/** Selects [storeId] in the picker, adding it when the list lacks it. */
function selectAdStore(storeId, storeName) {
  const select = document.getElementById('adLinkStore');
  if (!select) return;
  if (storeId && !select.querySelector(`option[value="${CSS.escape(storeId)}"]`)) {
    const option = document.createElement('option');
    option.value = storeId;
    option.textContent = storeName || 'متجر محذوف';
    select.appendChild(option);
  }
  select.value = storeId || '';
}

function setAdLinkForm(link, storeName = '') {
  const value = String(link || '');
  const typeInput = document.getElementById('adLinkType');
  if (!typeInput) return;
  selectAdStore('', '');
  if (value.startsWith('app:')) {
    typeInput.value = 'app';
    document.getElementById('adLinkScreen').value = value.slice(4);
    document.getElementById('adLinkUrl').value = '';
  } else if (value.startsWith('store:')) {
    typeInput.value = 'store';
    selectAdStore(value.slice(6), storeName);
    document.getElementById('adLinkUrl').value = '';
  } else if (value) {
    typeInput.value = 'url';
    document.getElementById('adLinkUrl').value = value;
  } else {
    typeInput.value = '';
    document.getElementById('adLinkUrl').value = '';
  }
  syncAdLinkFields();
}

/** The link to save, or null (with a message shown) when it is invalid. */
function adLinkFromForm() {
  const type = document.getElementById('adLinkType').value;
  if (type === 'app') {
    return `app:${document.getElementById('adLinkScreen').value}`;
  }
  if (type === 'store') {
    const storeId = document.getElementById('adLinkStore').value;
    if (!storeId) {
      setAdFormMessage('اختر المتجر اللي بيفتحه الإعلان.', 'error');
      return null;
    }
    return `store:${storeId}`;
  }
  if (type === 'url') {
    const raw = document.getElementById('adLinkUrl').value.trim();
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' && url.hostname && !url.username && !url.password) {
        return url.toString();
      }
    } catch (err) {
      // reported below
    }
    setAdFormMessage('أدخل رابطاً صحيحاً يبدأ بـ https://', 'error');
    return null;
  }
  return '';
}

function adLinkLabel(link, storeName = '') {
  const value = String(link || '');
  if (!value) return 'لا شيء';
  if (value.startsWith('app:')) {
    return `شاشة: ${AD_SCREEN_LABELS[value.slice(4)] || value.slice(4)}`;
  }
  if (value.startsWith('store:')) {
    return storeName ? `صفحة متجر: ${storeName}` : 'صفحة متجر محذوف (ما بيفتح اشي)';
  }
  return value;
}

// The banner fills the phone width at 160-180 points high: images must be
// landscape with a width:height ratio between 2:1 and 2.7:1.
const AD_IMAGE_MIN_RATIO = 2.0;
const AD_IMAGE_MAX_RATIO = 2.7;

// Light pictures (the owner, 2026-12-21: the app banner waited for each
// picture): every ad picture goes up as a JPEG at most 1600 px wide,
// unless that would not make it smaller. GIFs stay as they are (they may
// move). On any failure the original file is sent.
const AD_IMAGE_MAX_WIDTH = 1600;
const AD_IMAGE_JPEG_QUALITY = 0.85;

async function lightAdImage(file) {
  if (!file || file.type === 'image/gif') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, AD_IMAGE_MAX_WIDTH / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    // A see-through PNG gets a white back, not a black one.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', AD_IMAGE_JPEG_QUALITY));
    if (!blob || blob.size >= file.size) return file;
    const name = `${String(file.name || 'ad').replace(/\.[^.]+$/, '')}.jpg`;
    return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
  } catch (err) {
    return file;
  }
}

async function lightAdImages(files) {
  return Promise.all(files.map(lightAdImage));
}

async function adImageShapeProblem(files) {
  for (const file of files) {
    let width = 0;
    let height = 0;
    try {
      const bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      bitmap.close();
    } catch (err) {
      return `ما قدرنا نقرأ الصورة «${file.name}».`;
    }
    const ratio = width / height;
    if (!(ratio >= AD_IMAGE_MIN_RATIO && ratio <= AD_IMAGE_MAX_RATIO)) {
      return `الصورة «${file.name}» عرضها ${width} بكسل وارتفاعها ${height} بكسل. يجب أن تكون أفقية بعرض شاشة الجوال كاملاً وارتفاع بين 160 و180 نقطة: عرضها بين ضعفي ارتفاعها و2.7 ضعفه، مثل عرض 1200 بكسل وارتفاع 540 بكسل.`;
    }
  }
  return '';
}

// «صور الإعلان» (the owner, 2026-12-21): the first picture with how many
// there are; a click shows them all, large, one after the other.
function adThumbButton(ad, firstImage) {
  if (!firstImage) return '';
  const count = Array.isArray(ad.images) ? ad.images.length : 0;
  const label = count === 1 ? 'صورة' : count === 2 ? 'صورتين' : `${count} صور`;
  return `<button type="button" class="ad-thumb-btn" data-ad-photos="${escapeHtml(String(ad._id))}" title="عرض صور الإعلان" aria-label="عرض صور الإعلان (${escapeHtml(label)})">`
    + `<img class="ad-thumb" src="${escapeHtml(firstImage)}" alt=""><span class="ad-thumb-count">${escapeHtml(label)}</span></button>`;
}

let adPhotosState = { images: [], index: 0 };

function showAdPhoto(index) {
  const overlay = document.getElementById('adPhotosPopup');
  const { images } = adPhotosState;
  if (!overlay || !images.length) return;
  const i = (index + images.length) % images.length;
  adPhotosState.index = i;
  const img = overlay.querySelector('.ad-photo-main');
  img.src = images[i];
  img.alt = `صورة ${i + 1} من ${images.length}`;
  // «1 من 3»: a slash reads backwards in a right-to-left title (3/1).
  overlay.querySelector('.ad-photo-counter').textContent = `${i + 1} من ${images.length}`;
  overlay.querySelector('.ad-photo-open').href = images[i];
  overlay.querySelectorAll('.ad-photo-strip button').forEach((button, n) => {
    button.classList.toggle('active', n === i);
    button.setAttribute('aria-current', n === i ? 'true' : 'false');
  });
  overlay.querySelectorAll('.ad-photo-nav').forEach((button) => { button.hidden = images.length < 2; });
}

function openAdPhotos(adId) {
  const ad = (adsCache || []).find((item) => String(item._id) === String(adId));
  const images = ad && Array.isArray(ad.images) ? ad.images.filter(Boolean) : [];
  if (!images.length) return;
  let overlay = document.getElementById('adPhotosPopup');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'adPhotosPopup';
    overlay.className = 'modal-overlay quick-popup ad-photos-popup';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'صور الإعلان');
    overlay.innerHTML = `<div class="modal-box ad-photos-box">
      <h2 class="quick-list-title"><i class="fas fa-images" aria-hidden="true"></i> صور الإعلان <span class="ad-photo-counter"></span></h2>
      <div class="ad-photo-stage">
        <button type="button" class="ad-photo-nav prev" data-ad-photo-step="-1" aria-label="الصورة السابقة"><i class="fas fa-chevron-right" aria-hidden="true"></i></button>
        <img class="ad-photo-main" src="" alt="">
        <button type="button" class="ad-photo-nav next" data-ad-photo-step="1" aria-label="الصورة التالية"><i class="fas fa-chevron-left" aria-hidden="true"></i></button>
      </div>
      <div class="ad-photo-strip"></div>
      <div class="ad-photo-actions">
        <a class="ad-photo-open" href="#" target="_blank" rel="noopener noreferrer"><i class="fas fa-up-right-from-square" aria-hidden="true"></i> فتح الصورة بحجمها</a>
        <button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button>
      </div>
    </div>`;
    overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => overlay.classList.remove('show'));
    overlay.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const step = target?.closest('[data-ad-photo-step]');
      if (step) showAdPhoto(adPhotosState.index + Number(step.dataset.adPhotoStep));
      const thumb = target?.closest('[data-ad-photo-index]');
      if (thumb) showAdPhoto(Number(thumb.dataset.adPhotoIndex));
    });
    overlay.addEventListener('keydown', (event) => {
      // Right-to-left: the right arrow goes back, the left one forward.
      if (event.key === 'ArrowRight') showAdPhoto(adPhotosState.index - 1);
      if (event.key === 'ArrowLeft') showAdPhoto(adPhotosState.index + 1);
    });
    document.body.appendChild(overlay);
  }
  adPhotosState = { images, index: 0 };
  overlay.querySelector('.ad-photo-strip').innerHTML = images.map((src, n) => `<button type="button" data-ad-photo-index="${n}" aria-label="صورة ${n + 1}"><img src="${escapeHtml(src)}" alt=""></button>`).join('');
  showAdPhoto(0);
  overlay.classList.add('show');
  overlay.querySelector('.ad-photo-nav.next:not([hidden]), [data-quick-close-btn]')?.focus();
}

document.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-ad-photos]') : null;
  if (button) openAdPhotos(button.dataset.adPhotos);
});

/** «كم واحد ضغط عليه» (the owner, 2026-12-21): taps and views so far. */
function adStatsCell(stats) {
  // null: the platform's numbers, for a staff member of some governorates.
  if (stats === null) return '—';
  const s = stats || {};
  const n = (v) => Number(v || 0).toLocaleString('en-US');
  return `<strong class="ad-taps">${n(s.taps)} ضغطة</strong>`
    + `<br><small>${n(s.tappers)} شخص ضغط</small>`
    + `<br><small class="muted">${n(s.viewers)} شخص شافه · ${n(s.impressions)} مشاهدة</small>`;
}

async function loadAds() {
  const container = document.getElementById('adsList');
  if (!container) return;
  loadAdStores();

  try {
    const response = await adminFetch('/admin/ads');
    const ads = await response.json();

    if (!Array.isArray(ads)) {
      container.innerHTML = '<p class="settings-message error">ما قدرنا نحمّل الإعلانات.</p>';
      return;
    }

    adsCache = ads;

    if (ads.length === 0) {
      container.innerHTML = '<p class="settings-message">لسا ما في إعلانات. أضف أول إعلان من النموذج أعلاه.</p>';
      return;
    }

    const rows = ads.map((ad) => {
      const firstImage =
        Array.isArray(ad.images) && ad.images.length > 0
          ? ad.images[0]
          : '';

      return `
      <tr>
        <td>${adThumbButton(ad, firstImage)}<strong>${escapeHtml(ad.title || 'بدون عنوان')}</strong><br><small>${escapeHtml(ad.body || '')}</small></td>
        <td>${escapeHtml(adAudienceLabel(ad.audience))}<br><small>${escapeHtml(adGovernoratesLabel(ad.governorates))}</small></td>
        <td>${adStatusBadge(ad.isActive)}</td>
        <td>${adPeriodHtml(ad)}${ad.endsAt ? '' : '<span class="ad-ends-warning">بدون تاريخ نهاية — عدّله وأضف تاريخاً</span>'}<small>عند الضغط: ${escapeHtml(adLinkLabel(ad.link, ad.storeName))}</small><br><small>عدّاد الوقت: ${ad.showCountdown ? 'ظاهر' : 'مخفي'}</small></td>
        <td>${adStatsCell(ad.stats)}</td>
        <td>${escapeHtml(String(ad.sortOrder))}</td>
        <td>
          <div class="table-actions">
            <button class="action-btn info" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="editAd" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(ad._id))}">تعديل</button>
            <button class="action-btn ${ad.isActive ? 'warning' : 'success'}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="toggleAd" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(ad._id))}">${ad.isActive ? 'وقّفه' : 'شغّله'}</button>
            <button class="action-btn info" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="toggleAdCountdown" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(ad._id))}">${ad.showCountdown ? 'خبّي عدّاد الوقت' : 'بيّن عدّاد الوقت'}</button>
            <button class="action-btn danger" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="deleteAd" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(String(ad._id))}">حذف</button>
          </div>
        </td>
      </tr>
    `;
    }).join('');

    container.innerHTML = `
      <h3><i class="fas fa-rectangle-ad"></i> كل الإعلانات</h3>
      <table class="commissions-table">
        <thead>
          <tr>
            <th>الإعلان</th>
            <th>لمين</th>
            <th>الحالة</th>
            <th>من لـ</th>
            <th>الضغطات</th>
            <th>الترتيب</th>
            <th>شو بدك تعمل</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  } catch (err) {
    container.innerHTML = '<p class="settings-message error">ما قدرنا نحمّل الإعلانات.</p>';
  }
}

function editAd(id) {
  const ad = adsCache.find((item) => String(item._id) === String(id));
  if (!ad) return;

  document.getElementById('adForm').dataset.editingId = String(ad._id);
  document.getElementById('adTitle').value = ad.title || '';
  document.getElementById('adImages').value = '';
  document.getElementById('adBody').value = ad.body || '';
  document.getElementById('adAudience').value = ad.audience || 'all';
  setAdGovernorates(ad.governorates || []);
  document.getElementById('adStartsAt').value = toDateTimeLocal(ad.startsAt);
  document.getElementById('adEndsAt').value = toDateTimeLocal(ad.endsAt);
  document.getElementById('adSortOrder').value = String(ad.sortOrder || 0);
  document.getElementById('adIsActive').value = ad.isActive ? 'true' : 'false';
  document.getElementById('adShowCountdown').value = ad.showCountdown ? 'true' : 'false';
  setAdLinkForm(ad.link, ad.storeName);
  syncAdAudience();

  setAdFormMessage(
    `أنت تعدّل إعلاناً موجوداً${Array.isArray(ad.images) && ad.images.length > 0 ? ` (${ad.images.length} صورة حالية)` : ''}. اضغط حفظ الإعلان لتحديثه.`,
    'success',
  );
  document.getElementById('page-ads').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function deleteAd(id) {
  if (!await adminConfirm('تحذف هالإعلان نهائياً؟')) return;

  try {
    const response = await adminFetch(`/admin/ads/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await response.json();

    if (!data.success) {
      adminAlert(data.message || 'ما قدرنا نحذف الإعلان');
      return;
    }

    resetAdForm();
    loadAds();
  } catch (err) {
    adminAlert('انقطع الاتصال');
  }
}

async function toggleAdCountdown(id) {
  const ad = adsCache.find((item) => String(item._id) === String(id));
  if (!ad) return;

  try {
    const response = await adminFetch(`/admin/ads/${encodeURIComponent(id)}/countdown`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ showCountdown: !ad.showCountdown }),
    });
    const data = await response.json();

    if (!data.success) {
      adminAlert(data.message || 'ما قدرنا نغيّر عدّاد الوقت');
      return;
    }

    loadAds();
  } catch (err) {
    adminAlert('انقطع الاتصال');
  }
}

async function toggleAd(id) {
  const ad = adsCache.find((item) => String(item._id) === String(id));
  if (!ad) return;

  try {
    const response = await adminFetch(`/admin/ads/${encodeURIComponent(id)}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !ad.isActive }),
    });
    const data = await response.json();

    if (!data.success) {
      adminAlert(data.message || 'ما قدرنا نغيّر حالة الإعلان');
      return;
    }

    loadAds();
  } catch (err) {
    adminAlert('انقطع الاتصال');
  }
}

async function saveAd(event) {
  event.preventDefault();

  const title = document.getElementById('adTitle').value.trim();
  const body = document.getElementById('adBody').value.trim();
  const imageFiles = Array.from(document.getElementById('adImages').files || []);
  const audience = document.getElementById('adAudience').value;
  const startsAtValue = document.getElementById('adStartsAt').value;
  const endsAtValue = document.getElementById('adEndsAt').value;
  const sortOrder = Number(document.getElementById('adSortOrder').value || 0);
  const isActive = document.getElementById('adIsActive').value === 'true';

  const editingId = document.getElementById('adForm').dataset.editingId || '';
  const existingAd = adsCache.find((item) => String(item._id) === String(editingId));
  const existingImageCount = Array.isArray(existingAd?.images)
    ? existingAd.images.length
    : 0;

  if (imageFiles.length > 5) {
    setAdFormMessage('يمكن رفع 5 صور كحد أقصى للإعلان.', 'error');
    return;
  }

  if (!title && !body && imageFiles.length === 0 && existingImageCount === 0) {
    setAdFormMessage('أضف عنواناً أو نصاً أو صورة واحدة على الأقل.', 'error');
    return;
  }

  if (!endsAtValue) {
    setAdFormMessage('حدد تاريخ نهاية الإعلان؛ يتوقف ظهوره في التطبيق عنده.', 'error');
    return;
  }

  if (startsAtValue && endsAtValue && new Date(endsAtValue) <= new Date(startsAtValue)) {
    setAdFormMessage('آخر يوم لازم يكون بعد أول يوم.', 'error');
    return;
  }

  const link = adLinkFromForm();
  if (link === null) return;

  const governorates = adGovernoratesFromForm();
  if (governorates === null) {
    setAdFormMessage('اختر محافظة وحدة على الأقل، أو رجّعها «كل المحافظات».', 'error');
    return;
  }

  // Pictures take a while to go up: a second press must not send it twice.
  const submit = document.querySelector('#adForm button[type="submit"]');
  if (submit?.disabled) return;
  if (submit) submit.disabled = true;
  try {
    await sendAdForm({
      title, body, imageFiles, audience, governorates, startsAtValue, endsAtValue, sortOrder, isActive, editingId, link,
    });
  } finally {
    if (submit) submit.disabled = false;
  }
}

/** The checked form of saveAd: its pictures made lighter, then sent. */
async function sendAdForm({
  title, body, imageFiles, audience, governorates, startsAtValue, endsAtValue, sortOrder, isActive, editingId, link,
}) {
  const shapeProblem = await adImageShapeProblem(imageFiles);
  if (shapeProblem) {
    setAdFormMessage(shapeProblem, 'error');
    return;
  }

  const payload = new FormData();
  payload.append('title', title);
  payload.append('body', body);
  payload.append('audience', audience);
  payload.append('governorates', governorates);
  payload.append('isActive', isActive ? 'true' : 'false');
  payload.append('sortOrder', String(sortOrder));
  payload.append(
    'startsAt',
    startsAtValue ? new Date(startsAtValue).toISOString() : '',
  );
  payload.append(
    'endsAt',
    endsAtValue ? new Date(endsAtValue).toISOString() : '',
  );
  payload.append('link', link);
  payload.append(
    'showCountdown',
    document.getElementById('adShowCountdown').value === 'true' ? 'true' : 'false',
  );
  setAdFormMessage('جاري تجهيز الصور...', 'info');
  const lightFiles = await lightAdImages(imageFiles);
  lightFiles.forEach((file) => payload.append('images', file));

  try {
    const response = await adminFetch(
      editingId
        ? `/admin/ads/${encodeURIComponent(editingId)}`
        : '/admin/ads',
      {
        method: editingId ? 'PUT' : 'POST',
        body: payload,
      },
    );
    const data = await response.json();

    if (!data.success) {
      setAdFormMessage(data.message || 'ما قدرنا نحفظ الإعلان.', 'error');
      return;
    }

    resetAdForm();
    document.getElementById('adForm').dataset.editingId = '';
    loadAds();
    setAdFormMessage('انحفظ الإعلان.', 'success');
  } catch (err) {
    setAdFormMessage('ما قدرنا نحفظ الإعلان.', 'error');
  }
}

const adForm = document.getElementById('adForm');
if (adForm) {
  adForm.addEventListener('submit', saveAd);
}

const adLinkTypeInput = document.getElementById('adLinkType');
if (adLinkTypeInput) {
  adLinkTypeInput.addEventListener('change', syncAdLinkFields);
  document.getElementById('adAudience').addEventListener('change', syncAdAudience);
  syncAdAudience();
}

const adStatsDaysInput = document.getElementById('adStatsDays');
if (adStatsDaysInput) {
  adStatsDaysInput.addEventListener('change', () => loadAdStats());
}

// ---- Ads tracking tab ----
function showAdTab(tab) {
  const tracking = tab === 'tracking';
  const manageTab = document.getElementById('adTabManage');
  const trackingTab = document.getElementById('adTabTracking');
  document.getElementById('adManagePanel').hidden = tracking;
  document.getElementById('adTrackingPanel').hidden = !tracking;
  manageTab.classList.toggle('active', !tracking);
  trackingTab.classList.toggle('active', tracking);
  manageTab.setAttribute('aria-selected', String(!tracking));
  trackingTab.setAttribute('aria-selected', String(tracking));
  if (tracking) loadAdStats();
}

function formatAdCount(value) {
  return Number(value || 0).toLocaleString('en-US');
}

function adStatCard(label, value, hint = '') {
  return `<div class="ad-stat-card"><span class="label">${escapeHtml(label)}</span><span class="value ad-stats-num">${escapeHtml(value)}</span>${hint ? `<span class="hint">${escapeHtml(hint)}</span>` : ''}</div>`;
}

function adStatsDays() {
  return document.getElementById('adStatsDays')?.value || '7';
}

async function loadAdStats() {
  const totalsBox = document.getElementById('adStatsTotals');
  const list = document.getElementById('adStatsList');
  const daily = document.getElementById('adStatsDaily');
  if (!totalsBox || !list) return;
  if (daily) daily.hidden = true;

  try {
    const response = await adminFetch(`/admin/ads/stats?days=${encodeURIComponent(adStatsDays())}`);
    const data = await response.json();
    if (!data.success) {
      totalsBox.innerHTML = '';
      list.innerHTML = `<p class="settings-message error">${escapeHtml(data.message || 'ما قدرنا نحمّل أرقام الإعلانات. جرّب كمان مرة.')}</p>`;
      return;
    }

    const totals = data.totals || {};
    totalsBox.innerHTML = [
      adStatCard('المشاهدات', formatAdCount(totals.impressions), `${formatAdCount(totals.viewers)} مستخدم`),
      adStatCard('الضغطات', formatAdCount(totals.taps), `${formatAdCount(totals.tappers)} مستخدم`),
      adStatCard('من كل 100 شافوه، كم ضغط', `${Number(totals.ctr || 0).toLocaleString('en-US')}%`, 'اللي شافوا الإعلان وضغطوا عليه'),
      adStatCard('الفترة', document.getElementById('adStatsDays')?.selectedOptions?.[0]?.textContent || '', data.fromDay === data.toDay ? data.toDay : `من ${data.fromDay} إلى ${data.toDay}`),
    ].join('');

    const ads = Array.isArray(data.ads) ? data.ads : [];
    if (ads.length === 0) {
      list.innerHTML = '<p class="settings-message">لسا ما في إعلانات.</p>';
      return;
    }

    const rows = ads.map((ad) => `
      <tr>
        <td>${ad.image ? `<img class="ad-thumb" src="${escapeHtml(ad.image)}" alt="">` : ''}<strong>${escapeHtml(ad.title || 'بدون عنوان')}</strong><br>${adStatusBadge(ad.isActive)} <small>ينتهي: ${escapeHtml(ad.endsAt ? adDayAndTime(ad.endsAt) : 'بدون تاريخ')}</small></td>
        <td class="ad-stats-num">${escapeHtml(formatAdCount(ad.impressions))}<br><small>${escapeHtml(formatAdCount(ad.viewers))} مستخدم</small></td>
        <td class="ad-stats-num">${escapeHtml(formatAdCount(ad.taps))}<br><small>${escapeHtml(formatAdCount(ad.tappers))} مستخدم</small></td>
        <td class="ad-stats-num">${escapeHtml(Number(ad.ctr || 0).toLocaleString('en-US'))}%</td>
        <td><button class="action-btn info" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="showAdDaily" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(String(ad._id))}" data-admin-arg-2="${escapeHtml(ad.title || 'بدون عنوان')}">التفاصيل اليومية</button></td>
      </tr>
    `).join('');

    list.innerHTML = `
      <h3><i class="fas fa-chart-line"></i> أداء كل إعلان</h3>
      <table class="commissions-table">
        <thead>
          <tr>
            <th>الإعلان</th>
            <th>المشاهدات</th>
            <th>الضغطات</th>
            <th>من كل 100 شافوه، كم ضغط</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  } catch (err) {
    totalsBox.innerHTML = '';
    list.innerHTML = '<p class="settings-message error">ما قدرنا نحمّل أرقام الإعلانات. جرّب كمان مرة.</p>';
  }
}

async function showAdDaily(id, title) {
  const box = document.getElementById('adStatsDaily');
  if (!box) return;
  box.hidden = false;
  box.innerHTML = '<p>جاري التحميل...</p>';

  try {
    const response = await adminFetch(`/admin/ads/stats/${encodeURIComponent(id)}?days=${encodeURIComponent(adStatsDays())}`);
    const data = await response.json();
    if (!data.success) {
      box.innerHTML = `<p class="settings-message error">${escapeHtml(data.message || 'ما قدرنا نحمّل التفاصيل اليومية.')}</p>`;
      return;
    }
    const days = Array.isArray(data.days) ? data.days : [];
    const rows = days.length === 0
      ? '<tr><td colspan="4">ما في مشاهدات أو ضغطات في هذه الفترة.</td></tr>'
      : days.map((day) => `
        <tr>
          <td>${escapeHtml(formatDisplayDate(day.day))}</td>
          <td class="ad-stats-num">${escapeHtml(formatAdCount(day.impressions))} <small>(${escapeHtml(formatAdCount(day.viewers))} مستخدم)</small></td>
          <td class="ad-stats-num">${escapeHtml(formatAdCount(day.taps))} <small>(${escapeHtml(formatAdCount(day.tappers))} مستخدم)</small></td>
          <td class="ad-stats-num">${escapeHtml(Number(day.ctr || 0).toLocaleString('en-US'))}%</td>
        </tr>`).join('');
    box.innerHTML = `
      <h3><i class="fas fa-calendar-day"></i> التفاصيل اليومية: ${escapeHtml(title || '')}</h3>
      <table class="commissions-table">
        <thead><tr><th>اليوم</th><th>المشاهدات</th><th>الضغطات</th><th>من كل 100 شافوه، كم ضغط</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    box.innerHTML = '<p class="settings-message error">ما قدرنا نحمّل التفاصيل اليومية.</p>';
  }
}

const adCancelEdit = document.getElementById('adCancelEdit');
if (adCancelEdit) {
  adCancelEdit.addEventListener('click', () => {
    const form = document.getElementById('adForm');
    if (form) form.dataset.editingId = '';
    resetAdForm();
  });
}

// ================================================
// 18. محادثات الدعم (Real-time)
// ================================================
let supportSocket = null;
let activeChatUserId = null;
// 'open' (current conversations) or 'archive' (resolved, read only).
let supportChatView = 'open';
let archivedConversations = null;
let activeArchiveKey = null;
let conversations = [];
// When the open list was asked for: «تم الحل للكل» leaves open any
// conversation that got a new line after it (routes/chat.js resolve-all).
let conversationsLoadedAt = null;

function initSupportChat() {
  loadConversations();
  if (!supportSocket || !supportSocket.connected) connectSupportSocket();
}

// ================================================
// المتاجر: التشغيل والإيقاف، الأقسام، طلبات التسجيل، المتاجر المقبولة
// (docs/stores/requirements.md)
// ================================================
function storeMapLink(location) {
  const lat = Number(location?.lat);
  const lng = Number(location?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '—';
  const url = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><i class="fas fa-location-dot" aria-hidden="true"></i> الخريطة</a>`;
}

function storeImageHtml(url, alt) {
  return url
    ? `<img class="ad-thumb" src="${escapeHtml(url)}" alt="${escapeHtml(alt || '')}" loading="lazy">`
    : '';
}

async function refreshStoreRequestsBadge(count) {
  const badge = document.getElementById('storeRequestsBadge');
  if (!badge) return;
  let total = count;
  if (total === undefined) {
    if (!adminCan('stores.view')) return;
    try {
      const res = await adminFetch('/admin/stores/requests');
      const data = await res.json();
      total = Array.isArray(data) ? data.length : 0;
    } catch (_) {
      return;
    }
  }
  badge.textContent = total;
  setInlineDisplay(badge, total > 0);
}

// ---- Approved stores ----
/** Reads a list again a moment after the typing in its search box stops. */
function searchWhenTyped(inputId, load) {
  let timer = null;
  document.getElementById(inputId)?.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => load(1), 300);
  });
}

function showStoresWithState(state) {
  const filter = document.getElementById('storeOpenFilter');
  if (filter) filter.value = state;
  const search = document.getElementById('storeSearchInput');
  if (search) search.value = '';
  freeMonthFilter.stores = false;
  if (typeof emptyListFilters === 'function') emptyListFilters('stores');
}

/** Open for orders while no phone of its account gets notifications. */
function storeUnreachedMark(store) {
  return store.openWithoutPhone
    ? '<br><span class="unpaid-badge store-unreached" title="ما في جوال مسجّل للإشعارات على حساب المتجر: الطلب بييجي وهو ما بيعرف. اتصل فيه.">فاتح وما بتوصله إشعارات</span>'
    : '';
}

let storesListAsked = 0;

async function loadStoresList(page) {
  const container = document.getElementById('storesList');
  if (!container) return;
  storesListAsked += 1;
  const asked = storesListAsked;
  const search = (document.getElementById('storeSearchInput')?.value || '').trim();
  const open = document.getElementById('storeOpenFilter')?.value || '';
  try {
    const res = await adminFetch(`/admin/stores?page=${listPageToLoad('stores', page)}${freeMonthFilter.stores ? '&free=on' : ''}${open ? `&open=${encodeURIComponent(open)}` : ''}${search ? `&q=${encodeURIComponent(search)}` : ''}${listFilterQuery('stores')}`);
    const data = await res.json();
    // An answer to what was typed before.
    if (asked !== storesListAsked) return;
    if (!res.ok) throw new Error(`Stores failed with HTTP ${res.status}`);
    const stores = Array.isArray(data.stores) ? data.stores : [];
    if (listPagePastEnd(data, stores)) {
      loadStoresList(data.pages);
      return;
    }
    const filtered = listFiltered('stores', data.total);
    if (stores.length === 0 && (search || open || filtered)) {
      container.innerHTML = '<p class="chat-empty">ما لقينا متاجر بهالبحث.</p>';
      return;
    }
    if (stores.length === 0) {
      container.innerHTML = freeMonthFilter.stores
        ? `<h3>المتاجر المقبولة</h3><div class="free-month-filter"><span data-help-part="free-month">الأيام المجانية:</span>${freeMonthFilterButton('stores')}</div><p data-presentation="p006">ما في متاجر بالشهر المجاني هلأ.</p>`
        : '<p data-presentation="p006">ما في متاجر مقبولة بعد. تظهر هنا بعد قبول طلبات التسجيل.</p>';
      return;
    }
    const rows = stores.map((store) => `<tr>
        <td><strong>${quickAccountLink('store', store.id, store.name)}</strong>${verifiedBadge(store)}${store.publicId ? `<br><small dir="ltr">ID ${escapeHtml(store.publicId)}</small>` : ''}${store.description ? `<br><small>${escapeHtml(store.description)}</small>` : ''}</td>
        <td>${escapeHtml(store.sectionName || '—')}</td>
        <td>${escapeHtml(store.ownerName)}<br><small dir="ltr">${escapeHtml(store.email)}</small></td>
        <td dir="ltr">${escapeHtml(store.phone)}</td>
        <td>${escapeHtml(store.governorate)}<br><small>${escapeHtml(store.area)}</small></td>
        <td>${storeMapLink(store.location)}</td>
        <td>${adminAccountStatusBadge(store.status)}<br>${store.open ? '<span class="paid-badge">مفتوح</span>' : '<span class="unpaid-badge">مغلق</span>'}${storeUnreachedMark(store)}${store.pin ? `<br>${storePinnedChip(store.pin)}` : ''}</td>
        <td>${storeOrderCountsHtml(store.orders)}</td>
        ${freeMonthCell('store', store.id, store.freeMonth)}
        <td><button class="order-action-btn details" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="selectStoreFromList" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(store.id)}"><i class="fas fa-eye"></i> عرض</button></td>
      </tr>`).join('');
    container.innerHTML = `<h3>المتاجر المقبولة</h3>
      <div class="free-month-filter"><span data-help-part="free-month">الأيام المجانية:</span>${freeMonthFilterButton('stores')}</div>
      <table class="commissions-table">
        <thead><tr><th>المتجر</th><th>القسم</th><th>صاحب المتجر</th><th>هاتف المتجر</th><th>المحافظة والمنطقة</th><th>الموقع</th><th>الحالة</th><th>الطلبات</th><th>بلّش · صرله</th><th>شو بدك تعمل</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${listPagerHtml('stores', data, { onlyWhenSeveral: true })}`;
  } catch (_) {
    container.innerHTML = '<p data-presentation="p006">ما قدرنا نحمّل المتاجر</p>';
  }
}

searchWhenTyped('storeSearchInput', (page) => loadStoresList(page));
document.getElementById('storeOpenFilter')?.addEventListener('change', () => loadStoresList(1));

// ---- One store's file (like a driver's or a customer's card) ----
// Opened from the stores list: its details, owner and orders, and what
// staff may do with it (edit, freeze or activate, close it now, a new
// password, delete). Each button needs its own permission.
let storeFileId = '';
let storeFileSections = [];

function selectStoreFromList(id) {
  openAccountPopup('store', id);
}

async function openStoreFile(id) {
  const container = document.getElementById('storeResult');
  if (!container) return;
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      container.innerHTML = `<div class="not-found">${escapeHtml(data.message || 'المتجر غير موجود')}</div>`;
      container.classList.add('show');
      return;
    }
    storeFileId = data.store.id;
    storeFileSections = Array.isArray(data.sections) ? data.sections : [];
    renderStoreFile(data.store);
  } catch (_) {
    container.innerHTML = '<div class="not-found">ما قدرنا نحمّل ملف المتجر</div>';
    container.classList.add('show');
  }
}

function storeStatusButton(store) {
  const active = store.status === 'active';
  return active
    ? accountActionButton('freezeStore', [store.id, `${store.name} · ID ${store.publicId || ''}`], 'تجميد', 'snowflake', 'freeze')
    : accountActionButton('activateStore', [store.id], 'شغّل الحساب', 'unlock', 'activate');
}

function renderStoreFile(store) {
  const container = document.getElementById('storeResult');
  const id = store.id;
  const orders = store.orders || {};
  // Of its ready orders, «استلام من المحل» never went to a driver.
  // Nor did those the store delivers itself («بوصّلها أنا»).
  const sentToDrivers = (orders.ready || 0) - (orders.pickup || 0) - (orders.ownDelivery || 0);
  const ownWaiting = Number(orders.ownWaiting) || 0;
  // A pickup waiting for its customer is still at the store (and keeps the
  // store from being deleted, as the orders it has not finished do).
  const pickupWaiting = Number(orders.pickupWaiting) || 0;
  const atStore = (Number(orders.active) || 0) + pickupWaiting;
  const approved = store.approvedAt ? formatDisplayDate(store.approvedAt) : '';
  const lastOrder = orders.last ? formatDisplayDate(orders.last) : '';
  const openChip = store.open ? accountChip('مفتوح هلأ', 'ok', 'door-open') : accountChip('مسكّر', '', 'door-closed');

  container.innerHTML = accountPage({
    kind: 'store',
    id,
    header: accountHeader({
      name: store.name,
      badge: verifiedBadge(store),
      sub: `متجر · ${store.sectionName || 'بدون نوع'} · ID ${store.publicId || ''}${approved ? ` · منذ ${approved}` : ''}`,
      chips: [paymentPlanChip(store.paymentPlan?.plan, store.paymentPlan?.pendingPlan), accountStatusChip(store.status), accountVerifiedChip(store), openChip, store.pin ? storePinnedChip(store.pin) : '', store.directOrdersBlock ? accountChip('ممنوع يطلب سائق مباشرة', 'warn', 'ban') : '', store.openWithoutPhone ? accountChip('فاتح وما بتوصله إشعارات', 'bad', 'bell-slash') : '', emailStateChip(store.emailState)],
      phone: store.phone,
      email: store.email,
    }),
    quick: accountPageQuick('store', store.userId, [
      accountActionButton('openEditStore', [id], 'تعديل البيانات', 'pen-to-square', 'edit'),
    ], store.phone),
    sections: [
      accountSummarySection([
        accountKpi('كل الطلبات', escapeHtml(orders.total || 0)),
        accountKpi('عند المتجر هلأ', escapeHtml(atStore), atStore > 0 ? 'warn' : ''),
        accountKpi('انبعتت للسائقين', escapeHtml(sentToDrivers)),
        accountKpi('التقييم', storeRatingText(store.ratings)),
        accountKpi('بالمفضلة عند', `${escapeHtml(store.favoriteCount || 0)} زبون`),
        accountKpi('كم باع هالشهر', storeOrderPrice(store.salesMonth?.sales ?? 0)),
      ]),
      store.changeRequest && accountSection({
        key: 'change-request',
        icon: 'envelope-open-text',
        title: 'طلب تغيير بيانات',
        note: `أرسله المتجر ${formatDisplayDate(store.changeRequest.createdAt)}`,
        fields: `<p class="store-change-message">${escapeHtml(store.changeRequest.message)}</p>`,
        actions: [
          accountActionButton('approveStoreChange', [id], 'موافقة وتعديل', 'pen-to-square', 'success'),
          accountActionButton('rejectStoreChange', [id, store.changeRequest.id], 'رفض', 'times', 'danger'),
        ],
      }),
      accountSupportPart(store.userId),
      accountSection({
        key: 'orders',
        icon: 'basket-shopping',
        title: 'الطلبات',
        fields: accountFields([
          ['كل الطلبات', escapeHtml(orders.total || 0)],
          ['عند المتجر هلأ', escapeHtml(atStore)],
          pickupWaiting > ownWaiting ? ['منها الزبون جاي يستلمها بنفسه', escapeHtml(pickupWaiting - ownWaiting)] : null,
          ownWaiting > 0 ? ['منها طالع المتجر يوصّلها بنفسه', escapeHtml(ownWaiting)] : null,
          ['انبعتت للسائقين', escapeHtml(sentToDrivers)],
          orders.pickup > 0 ? ['استلام من المحل', escapeHtml(orders.pickup)] : null,
          orders.ownDelivery > 0 ? ['بيوصّلها المتجر بنفسه', escapeHtml(orders.ownDelivery)] : null,
          ['آخر طلب', escapeHtml(lastOrder || 'ما في طلبات بعد')],
          // What its «مبيعاتي» shows for this month (without delivery).
          ['طلبات هالشهر', escapeHtml(store.salesMonth?.orders ?? 0)],
          ['كم باع هالشهر', `${storeOrderPrice(store.salesMonth?.sales ?? 0)} <small>بدون التوصيل</small>`],
          ['طلبات ما تمّت هالشهر', escapeHtml(store.salesMonth?.notCompleted ?? 0)],
          store.salesMonth?.topItems?.length
            ? ['الأكثر طلباً', escapeHtml(store.salesMonth.topItems.map((item) => `${item.name} ×${item.quantity}`).join('، '))]
            : null,
          ['بالمفضلة عند', `${escapeHtml(store.favoriteCount || 0)} زبون`],
        ]),
        actions: [
          accountActionButton('viewStoreOrders', [id, store.name], 'طلبات المتجر', 'basket-shopping'),
        ],
      }),
      typeof storeSalesSection === 'function' ? storeSalesSection(id) : '',
      accountSection({
        key: 'money',
        icon: 'coins',
        title: 'المال',
        note: 'شو عليه لسويفورا، وشو دفع، وفواتيره',
        fields: store.freezePostponed ? accountFields([['تأجيل التجميد', postponedText(store.freezePostponed)]]) : '',
        actions: [
          accountActionButton('openStoreBilling', [id], 'حسابه مع سويفورا', 'file-invoice-dollar'),
          freezePostponeParts('stores', id, store.name, store.freezePostponed),
        ],
      }),
      accountInsuranceSection('store', store.userId),
      accountDirectPart('store', store.userId),
      accountSection({
        key: 'store',
        icon: 'store',
        title: 'بيانات المتجر',
        fields: accountFields([
          ['نوع المتجر', escapeHtml(store.sectionName || '—')],
          ['الوصف', escapeHtml(store.description || '—')],
          ['المحافظة', escapeHtml(store.governorate || '—')],
          ['المنطقة', escapeHtml(store.area || '—')],
          ['الموقع على الخريطة', storeMapLink(store.location)],
          ['صورة المتجر', store.logo?.url ? storeImageHtml(store.logo.url, 'صورة المتجر') : '—'],
          ['الغلاف', store.cover?.url ? storeImageHtml(store.cover.url, 'الغلاف') : '—'],
        ]),
        actions: [
          accountActionButton('openEditStore', [id], 'تعديل البيانات', 'pen-to-square', 'edit acct-phone-only'),
          accountActionButton('openStoreItems', [id, store.name], 'أصناف المتجر', 'list'),
        ],
      }),
      accountSection({
        key: 'hours',
        icon: 'clock',
        title: 'ساعات الدوام',
        note: store.autoOpen
          ? 'المتجر بيفتح وبيسكّر لحاله حسب هالساعات'
          : 'الساعات للعلم بس: صاحب المتجر بيفتح وبيسكّر بإيده',
        fields: storeHoursFields(store.hours),
        actions: [
          accountActionButton('openEditStore', [id], 'تعديل الساعات', 'pen-to-square'),
        ],
      }),
      accountSection({
        key: 'ratings',
        icon: 'star',
        title: 'تقييمات الزبائن',
        note: 'آخر 20 تقييم، وكل المخفي',
        fields: storeRatingsHtml(store.ratings, id),
      }),
      accountSection({
        key: 'owner',
        icon: 'user',
        title: 'صاحب المتجر',
        fields: accountFields([
          ['الاسم', escapeHtml(store.ownerName || '—')],
          ['الإيميل', `<span dir="ltr">${escapeHtml(store.email || '—')}</span>`],
          ['تاريخ القبول', escapeHtml(approved || '—')],
        ]),
      }),
      accountGovernoratePart('store', id),
      accountChangesPart('store', id),
      accountAccessParts('store', id, store.name),
      accountMoreParts('store', id, store.name),
      accountSection({
        key: 'manage',
        icon: 'sliders',
        title: 'إدارة الحساب',
        note: 'المتجر المجمّد بيتسكّر، وما بيبين للزبائن، وما بيستقبل طلبات',
        fields: accountFields([
          ['حالة الحساب', getStatusBadge(store.status)],
          ['المتجر الآن', store.open ? 'مفتوح ويستقبل طلبات' : 'مغلق'],
          store.pin && ['مثبّت أول القائمة', storePinText(store.pin)],
          store.openWithoutPhone && ['الإشعارات', 'ما في جوال مسجّل على حسابه: الطلب بييجي وهو ما بيعرف. اتصل فيه يفتح التطبيق ويسمح بالإشعارات.'],
          // «استلام من المحل»: can the store's app do it (not sent by an old server).
          ...(store.pickupApp ? [['استلام من المحل', escapeHtml(storePickupAppText(store.pickupApp, store.pickupEnabled))]] : []),
          ['طلب سائق مباشرة', storeDirectOrdersText(store.directOrdersBlock)],
          ['العلامة الزرقا', store.accountVerified ? 'موجودة: بتبيّن جنب اسمه بالتطبيق' : 'مش موجودة'],
          freezeReasonField(store),
        ].concat(freezeTimes(store))),
        actions: [
          accountVerifiedButton('store', { _id: id, accountVerified: store.accountVerified }),
          accountActionButton('changeStorePassword', [id], 'غيّر كلمة السر', 'key', 'change-password'),
          store.open ? accountActionButton('closeStoreNow', [id], 'سكّر المتجر هلأ', 'door-closed') : '',
          accountActionButton('pinStore', [id, store.name, store.pin?.until || ''], store.pin ? 'غيّر يوم التثبيت' : 'ثبّته أول القائمة', 'thumbtack'),
          store.pin ? accountActionButton('unpinStore', [id, store.name], 'إلغاء التثبيت', 'rotate-left') : '',
          storeDirectOrdersButton(id, store),
          store.pickupApp?.oldPhones > 0
            ? accountActionButton('clearStoreOldPhones', [id], 'انسى الجوال القديم', 'mobile-screen-button')
            : '',
          emailConfirmButton(store.userId, store.emailState),
          accountActivityButton(store.id, `المتجر ${store.name || ''} (${store.publicId || ''})`),
          freezeEndAction('store', id, store),
          storeStatusButton(store),
        ],
      }),
      accountNotesSection('store', id),
      accountDevicesSection('store', id),
      accountDangerZone(accountActionButton('deleteStore', [id, store.name], 'حذف المتجر', 'trash', 'delete')),
    ],
  });
  accountPageLoaded(container);
}

// A store's working hours (services/storeHours.js): 7 days, Saturday
// first, each [] (closed) or one or two { from, to } 'HH:MM' ranges; a
// `to` before its `from` ends after midnight.
const STORE_WEEKDAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];

/** A store's 'HH:MM' as this admin reads times: "9:00 AM" or "09:00". */
function storeHourText(time) {
  const [hour, minute] = String(time).split(':').map(Number);
  const minutes = String(minute).padStart(2, '0');
  if (adminTimeFormat === '24h') return `${String(hour).padStart(2, '0')}:${minutes}`;
  return `‎${hour % 12 || 12}:${minutes} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** The store's file: its hours day by day, or that it set none. */
function storeHoursFields(hours) {
  if (!Array.isArray(hours) || hours.length !== 7) return '<p class="muted">المتجر لسا ما حدد ساعات دوامه.</p>';
  return accountFields(STORE_WEEKDAYS.map((day, index) => {
    const ranges = Array.isArray(hours[index]) ? hours[index] : [];
    const text = ranges.length
      ? ranges.map((range) => `${storeHourText(range.from)} – ${storeHourText(range.to)}`).join('، ')
      : 'مغلق';
    return [day, escapeHtml(text)];
  }));
}

/** "4.5 ★ (12 تقييم)", or that nobody rated it yet. */
function storeRatingText(ratings) {
  const count = Number(ratings?.count) || 0;
  if (!count) return 'لسا ما في تقييمات';
  return `${escapeHtml(Number(ratings.average).toFixed(1))} ★ (${escapeHtml(count)} تقييم)`;
}

/** The store's latest ratings in its file: stars per value, then each one. */
function storeRatingsHtml(ratings, storeId) {
  const list = Array.isArray(ratings?.ratings) ? ratings.ratings : [];
  if (!list.length) return '<p class="muted">لسا ما في زبون قيّمه.</p>';
  const stars = ratings.stars || {};
  const spread = [5, 4, 3, 2, 1].map((n) => `${n}★: ${escapeHtml(stars[n] || 0)}`).join(' · ');
  const rows = ratingRows('store', storeId, list.map((item) => ({ ...item, raterName: item.customerName, raterPublicId: item.customerPublicId })));
  return `<p><strong>${storeRatingText(ratings)}</strong><br><small>${spread}</small></p>${rows}`;
}

/**
 * «استلام من المحل» at this store: can its app do it, and what stands in the
 * way. [enabled] false: the feature itself is switched off for every store
 * (the switch above «طلبات المتاجر»), so an updated app is ready for it, not
 * offering it. (Not sent by an older server: the app alone is spoken of.)
 */
function storePickupAppText(app, enabled) {
  if (!app) return '';
  if (app.oldPhones > 0) {
    return `غير متاح: ${app.oldPhones} جوال على نسخة قديمة من التطبيق`
      + (app.lastOldAt ? `، آخر استعمال ${formatDisplayDate(app.lastOldAt)}` : '');
  }
  if (!app.capableAt) return 'لأ: المتجر لسا ما فتح النسخة الجديدة من التطبيق';
  return enabled === false
    ? 'غير متاح الآن: الميزة متوقفة لكل المتاجر من «طلبات المتاجر» (تطبيق المتجر محدَّث وجاهز لها)'
    : 'متاح: تطبيق المتجر محدَّث';
}

function freezeStore(id, who) {
  openFreezeWindow('store', id, who);
}

function activateStore(id) {
  return activateAccount('stores', id, 'رجع المتجر شغّال، وصاحبه بيفتحه من التطبيق وقت ما بده.', afterStoreChange);
}

/** After a change: the card and the list show it. */
function afterStoreChange(id) {
  openStoreFile(id);
  loadStoresList();
}

async function storeRequest(id, path, options, refresh = true) {
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}${path}`, options);
    const data = await res.json().catch(() => ({}));
    adminAlert(data.message || (res.ok ? 'تم' : 'ما زبط.'));
    if (res.ok && data.success && refresh) afterStoreChange(id);
    return res.ok && data.success;
  } catch (_) {
    adminAlert('صار خطأ');
    return false;
  }
}

async function closeStoreNow(id) {
  if (!await adminConfirm('تسكّر المتجر هلأ؟ ما بيستقبل طلبات جديدة لحد ما صاحبه يفتحه من التطبيق.')) return;
  storeRequest(id, '/close', { method: 'PUT' });
}

// «ثبّته أول القائمة»: js/store-pin.js.
function pinStore(id, name, until) { openStorePin(id, name, until); }
function unpinStore(id, name) { removeStorePin(id, name); }

// «امنعه من طلب سائق مباشرة»: js/store-direct-orders.js.
function blockStoreDirectOrders(id, name) { openStoreDirectOrdersBlock(id, name); }
function allowStoreDirectOrders(id, name) { allowStoreDirectOrdersAgain(id, name); }

// «اخفِ التقييم» and «رجّعه» on a rating's row: js/ratings.js.
function hideRating(kind, accountId, id) { openHideRating(kind, accountId, id); }
function restoreRating(kind, accountId, id) { putRatingBack(kind, accountId, id); }

// «مسح الجوالات القديمة» (services/storePickup.js): the store's phone on an
// old app is gone, so «استلام من المحل» is not held back by it any more.
async function clearStoreOldPhones(id) {
  if (!await adminConfirm('امسحها بس إذا المتجر أكّدلك إنه الجوال القديم ما عاد يستعمله (بيع أو تعطّل أو حُدّث). بعدها لا يمنع هذا الجوال «استلام من المحل» عند هذا المتجر: يظهر للزبائن ما دامت الميزة مشغّلة من «طلبات المتاجر». متابعة؟')) return;
  storeRequest(id, '/pickup-app/old-phones', { method: 'DELETE' });
}

async function cancelStoreOrderByAdmin(id) {
  const reason = await adminPrompt('سبب إلغاء الطلب (يصل للزبون والمتجر):', { ready: 'store-order-cancel' });
  if (reason === null || reason === undefined) return;
  if (reason.trim().length < 3) { adminAlert('اكتب سبب الإلغاء (3 أحرف على الأقل).'); return; }
  try {
    const res = await adminFetch(`/admin/stores/orders/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: reason.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    adminAlert(data.message || (res.ok ? 'تم' : 'ما قدرنا نلغي الطلب.'));
    if (!res.ok) return;
    loadStoreOrders();
    // Shown in a popup: its order is read again, and the list of the orders
    // still at the stores no longer holds it.
    if (document.getElementById('quickStoreOrder')?.classList.contains('show')) window.openStoreOrderPopup?.(id);
    document.getElementById('storeOrdersPopup')?.classList.remove('show');
    if (activePageKeys().includes('orders')) loadOrders();
  } catch (_) {
    adminAlert('صار خطأ');
  }
}

async function changeStorePassword(id) {
  const password = await adminPrompt('اكتب كلمة السر الجديدة للمتجر:', { password: true });
  if (!password || password.trim() === '') { adminAlert('لازم تكتب كلمة السر.'); return; }
  const confirmPassword = await adminPrompt('اكتبها كمان مرة للتأكيد:', { password: true });
  if (!confirmPassword || password !== confirmPassword) { adminAlert('كلمتين السر مش زي بعض.'); return; }
  storeRequest(id, '/password', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, confirmPassword }),
  });
}

const STORE_DELETE_WARNING =
  'المتجر وحسابه بينحذفوا وبينتقلوا لـ«حسابات محذوفة» 3 شهور، وبتقدر ترجّعه فيها، وبعدها بينمسح نهائياً.\n'
  + 'طلباته القديمة بتضل محفوظة عنا.\n'
  + 'إذا بدك توقّفه لفترة بس، استعمل «جمّد الحساب» بدل الحذف.\n\nبدك تكمّل؟';

async function deleteStore(id, name) {
  if (!await adminConfirm(`${name ? `${name}\n\n` : ''}${STORE_DELETE_WARNING}`)) return;
  const deleted = await storeRequest(id, '', { method: 'DELETE' }, false);
  if (!deleted) return;
  const container = document.getElementById('storeResult');
  container.classList.remove('show');
  container.innerHTML = '';
  storeFileId = '';
  closeStorePopups();
  loadStoresList();
  loadDashboardStats();
}

/** The store is gone: its file and its account, open in a popup, close. */
function closeStorePopups() {
  for (const id of ['quickAccount-store', 'quickAccount-billing', 'storeItemFormPopup', 'storeItemPopup', 'storeItemsPopup']) {
    const popup = document.getElementById(id);
    if (popup?.classList.contains('show')) popup.querySelector('[data-quick-close-btn]')?.click();
  }
}

// ---- A store's items: the list and everything done to an item is in
// js/store-items.js; hiding one that breaks the rules, or showing it again,
// is here (services/storeCatalog.js setAdminHidden; the store is told why) ----
/** The popup of the store's items; without a name, only read again. */
async function openStoreItems(storeId, name = '') {
  await showStoreItems(storeId, name);
}

async function setStoreItemHidden(storeId, itemId, body) {
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(storeId)}/catalog/items/${encodeURIComponent(itemId)}/hidden`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) { adminAlert(data.message || 'ما قدرنا نغيّر الصنف. جرّب كمان مرة.'); return; }
    adminAlert(body.hidden ? 'أخفينا الصنف عن الزبائن، ووصل للمتجر السبب.' : 'رجع الصنف ظاهر للزبائن، ووصل للمتجر خبر.');
    openStoreItems(storeId);
  } catch (_) {
    adminAlert('ما قدرنا نغيّر الصنف. جرّب كمان مرة.');
  }
}

async function hideStoreItem(storeId, itemId) {
  const answer = await adminPrompt('ليش بدك تخفي هالصنف؟ (السبب بيوصل للمتجر)', { ready: 'item-hide' });
  if (answer === null || answer === undefined) return;
  const reason = String(answer).replace(/\s+/g, ' ').trim();
  if (reason.length < 3) { adminAlert('ما أخفيناه: اكتب السبب (3 أحرف على الأقل).'); return; }
  await setStoreItemHidden(storeId, itemId, { hidden: true, reason });
}

async function showStoreItem(storeId, itemId) {
  if (!await adminConfirm('نرجّع هالصنف ظاهر للزبائن؟')) return;
  await setStoreItemHidden(storeId, itemId, { hidden: false });
}

// ---- Editing a store: everything about it (the owner, 2026-12-17: full
// access, as for drivers and customers) ----
// [fromRequest]: opened from the store's «اطلب تغيير بيانات المتجر»
// («موافقة وتعديل»): its words show on top and saving closes the request.
async function openEditStore(id, fromRequest = '') {
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}`);
    const data = await res.json();
    if (!res.ok || !data.success) { adminAlert(data.message || 'ما قدرنا نحمّل بيانات المتجر.'); return; }
    await ensureAdminAreasLoaded();
    const store = data.store;
    document.getElementById('storeEditId').value = store.id;
    document.getElementById('storeEditSub').textContent = `${store.name} — ID ${store.publicId || ''}`;
    document.getElementById('storeEditName').value = store.name || '';
    document.getElementById('storeEditPhone').value = store.phone || '';
    document.getElementById('storeEditDescription').value = store.description || '';
    document.getElementById('storeEditOwner').value = store.ownerName || '';
    document.getElementById('storeEditEmail').value = store.email || '';
    document.getElementById('storeEditPublicId').value = store.publicId || '';
    const section = document.getElementById('storeEditSection');
    section.innerHTML = (data.sections || [])
      .map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`)
      .join('');
    section.value = store.sectionId;
    fillEditGovernorateSelect(store.governorate || '', 'storeEditGovernorate');
    fillEditAreaSelect(store.governorate || '', store.area || '', 'storeEditArea');
    watchGovernorateChange('storeEdit', { side: 'store', id: store.id, from: store.governorate });
    const place = document.getElementById('storeEditLocation');
    place.value = '';
    // Where «حدّد على الخريطة» starts (store-place-map.js).
    place.dataset.now = store.location ? `${Number(store.location.lat).toFixed(5)}, ${Number(store.location.lng).toFixed(5)}` : '';
    document.getElementById('storeEditLocationNote').hidden = true;
    document.getElementById('storeEditLocationNow').innerHTML = store.location
      ? `الحالي: ${storeMapLink(store.location)}`
      : '';
    renderHoursEditor(document.getElementById('storeEditHours'), store.hours, {
      note: store.autoOpen
        ? 'المتجر بيفتح وبيسكّر لحاله حسب هالساعات.'
        : 'صاحب المتجر بيفتح وبيسكّر بإيده من تطبيقه.',
    });
    showStoreEditImages(store);

    const request = fromRequest && store.changeRequest ? store.changeRequest : null;
    const box = document.getElementById('storeEditRequest');
    box.hidden = !request;
    document.getElementById('storeEditRequestId').value = request ? request.id : '';
    document.getElementById('storeEditRequestText').textContent = request ? request.message : '';
    document.getElementById('storeEditRequestTime').textContent = request?.createdAt
      ? `أُرسل ${formatDisplayDate(request.createdAt)}`
      : '';
    document.getElementById('storeEditSubmitText').textContent = request ? 'احفظ وخلّص الطلب' : 'حفظ التعديلات';

    const msg = document.getElementById('storeEditMsg');
    msg.textContent = '';
    msg.className = 'msg';
    document.getElementById('storeEditModal').classList.add('show');
  } catch (_) {
    adminAlert('ما قدرنا نحمّل بيانات المتجر.');
  }
}

/** The store's photo and cover in its edit window (what customers see). */
function showStoreEditImages(store) {
  for (const [kind, img, none] of [['logo', 'storeEditLogoImg', 'storeEditLogoNone'], ['cover', 'storeEditCoverImg', 'storeEditCoverNone']]) {
    const url = store[kind]?.url || '';
    const image = document.getElementById(img);
    image.hidden = !url;
    if (url) image.src = url; else image.removeAttribute('src');
    document.getElementById(none).hidden = Boolean(url);
    document.getElementById(`storeEdit${kind === 'logo' ? 'Logo' : 'Cover'}Remove`).hidden = !url;
  }
}

/** Puts [file] as the store's photo or cover at once, or removes it. */
async function changeStoreEditImage(kind, file) {
  const id = document.getElementById('storeEditId').value;
  const msg = document.getElementById('storeEditMsg');
  msg.textContent = file ? 'جاري رفع الصورة...' : 'جاري الحذف...';
  msg.className = 'msg';
  try {
    let res;
    if (file) {
      const formData = new FormData();
      formData.append('image', file);
      res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}/images/${kind}`, { method: 'PUT', body: formData });
    } else {
      if (!await adminConfirm(kind === 'logo' ? 'حذف صورة المتجر للمتجر؟' : 'حذف غلاف المتجر؟')) { msg.textContent = ''; return; }
      res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}/images/${kind}`, { method: 'DELETE' });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      msg.textContent = data.message || 'ما قدرنا نغيّر الصورة.';
      msg.className = 'msg error';
      return;
    }
    const fresh = await adminFetch(`/admin/stores/${encodeURIComponent(id)}`).then((reply) => reply.json()).catch(() => null);
    if (fresh?.store) showStoreEditImages(fresh.store);
    msg.textContent = file ? 'تغيّرت الصورة، والزبائن بيشوفوها هلأ.' : 'تم حذف الصورة.';
    msg.className = 'msg success';
    afterStoreChange(id);
  } catch (_) {
    msg.textContent = 'ما في اتصال بالسيرفر.';
    msg.className = 'msg error';
  }
}

for (const kind of ['logo', 'cover']) {
  const name = kind === 'logo' ? 'Logo' : 'Cover';
  document.getElementById(`storeEdit${name}File`)?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) changeStoreEditImage(kind, file);
  });
  document.getElementById(`storeEdit${name}Remove`)?.addEventListener('click', () => changeStoreEditImage(kind, null));
}

document.getElementById('storeEditGovernorate')?.addEventListener('change', (event) => {
  fillEditAreaSelect(event.target.value, '', 'storeEditArea');
});

// ---- Working hours in an edit window (a store's, or a driver's «مواعيد
// دوامي»): 7 days from Saturday, each closed or one or two ranges ----
/** Draws the hours editor in [container] from [hours] (null: none set). */
function renderHoursEditor(container, hours, { note = '', auto = null } = {}) {
  if (!container) return;
  const set = Array.isArray(hours) && hours.length === 7;
  const timeInput = (day, part, value, label) => `<input type="time" data-day="${day}" data-part="${part}" value="${escapeHtml(value || '')}" aria-label="${escapeHtml(label)}">`;
  const rows = STORE_WEEKDAYS.map((name, day) => {
    const ranges = set && Array.isArray(hours[day]) ? hours[day] : [];
    const [first = {}, second = {}] = ranges;
    return `<div class="hours-row"><span class="hours-day">${escapeHtml(name)}</span>
      <span class="hours-range">${timeInput(day, 'from1', first.from, `${name}: من`)}<span aria-hidden="true">–</span>${timeInput(day, 'to1', first.to, `${name}: إلى`)}</span>
      <span class="hours-range">${timeInput(day, 'from2', second.from, `${name}: فترة ثانية من`)}<span aria-hidden="true">–</span>${timeInput(day, 'to2', second.to, `${name}: فترة ثانية إلى`)}</span></div>`;
  }).join('');
  container.innerHTML = `<div class="hours-editor">
    <label class="checkbox-line"><input type="checkbox" data-hours-none${set ? '' : ' checked'}> بلا ساعات دوام</label>
    ${auto === null ? '' : `<label class="checkbox-line"><input type="checkbox" data-hours-auto${auto ? ' checked' : ''}> لحاله: بيبلّش وبيوقف حسبها</label>`}
    <div class="hours-rows"${set ? '' : ' hidden'}>${rows}<small>اترك اليوم فاضي إذا كان عطلة، والفترة الثانية اختيارية.</small></div>
    ${note ? `<small>${escapeHtml(note)}</small>` : ''}
  </div>`;
  const none = container.querySelector('[data-hours-none]');
  none.addEventListener('change', () => {
    container.querySelector('.hours-rows').hidden = none.checked;
  });
}

/** The hours the editor says: { hours } (null: none) or { error }. */
function readHoursEditor(container) {
  if (!container || container.querySelector('[data-hours-none]')?.checked) return { hours: null };
  const value = (day, part) => container.querySelector(`[data-day="${day}"][data-part="${part}"]`)?.value || '';
  const hours = [];
  for (let day = 0; day < 7; day += 1) {
    const ranges = [];
    for (const [from, to] of [['from1', 'to1'], ['from2', 'to2']]) {
      const start = value(day, from);
      const end = value(day, to);
      if (!start && !end) continue;
      if (!start || !end) return { error: `أكمل وقت البداية والنهاية ليوم ${STORE_WEEKDAYS[day]}.` };
      if (start === end) return { error: `البداية والنهاية ليوم ${STORE_WEEKDAYS[day]} نفس الوقت.` };
      ranges.push({ from: start, to: end });
    }
    hours.push(ranges);
  }
  if (hours.every((ranges) => ranges.length === 0)) return { hours: null };
  return { hours };
}

/** Whether the editor's «يشتغل ويطفي تلقائياً» is on. */
function hoursEditorAuto(container) {
  return container?.querySelector('[data-hours-auto]')?.checked === true;
}

/** The other numbers typed in [ids] (empty ones left out). */
function otherPhonesFromInputs(ids) {
  return ids
    .map((inputId) => document.getElementById(inputId)?.value.trim() || '')
    .filter(Boolean);
}

function closeStoreEdit() {
  document.getElementById('storeEditModal').classList.remove('show');
}

document.getElementById('storeEditForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = document.getElementById('storeEditId').value;
  const msg = document.getElementById('storeEditMsg');
  const hours = readHoursEditor(document.getElementById('storeEditHours'));
  if (hours.error) {
    msg.textContent = hours.error;
    msg.className = 'msg error';
    return;
  }
  const moved = governorateChangeSent('storeEdit');
  if (moved.error) {
    msg.textContent = moved.error;
    msg.className = 'msg error';
    return;
  }
  const changeRequestId = document.getElementById('storeEditRequestId').value;
  msg.textContent = 'جاري الحفظ...';
  msg.className = 'msg';
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: document.getElementById('storeEditName').value,
        sectionId: document.getElementById('storeEditSection').value,
        phone: document.getElementById('storeEditPhone').value,
        description: document.getElementById('storeEditDescription').value,
        ownerName: document.getElementById('storeEditOwner').value,
        email: document.getElementById('storeEditEmail').value,
        publicId: document.getElementById('storeEditPublicId').value.trim(),
        governorate: document.getElementById('storeEditGovernorate').value,
        area: document.getElementById('storeEditArea').value,
        ...moved,
        location: document.getElementById('storeEditLocation').value.trim(),
        hours: hours.hours,
        ...(changeRequestId ? { changeRequestId } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      msg.textContent = data.message || 'ما قدرنا نحفظ التعديلات.';
      msg.className = 'msg error';
      governorateRefused('storeEdit', data);
      await askForEmailApproval(data, id, document.getElementById('storeEditEmail').value);
      return;
    }
    closeStoreEdit();
    adminAlert(changeRequestId
      ? 'انحفظت التعديلات وخلص الطلب، ووصل للمتجر إشعار «تم تعديل بياناتك».'
      : (data.message || 'انحفظت بيانات المتجر.'));
    afterStoreChange(id);
    if (changeRequestId) loadStoreChanges();
  } catch (_) {
    msg.textContent = 'ما في اتصال بالسيرفر.';
    msg.className = 'msg error';
  }
});

// ---- One store's orders: the store orders page, for that store only ----
let storeOrdersStore = null;

function viewStoreOrders(id, name) {
  storeOrdersStore = { id, name: name || '' };
  // Opening the page loads its orders (for this store).
  navigateTo('store-orders');
}

function showAllStoreOrders() {
  storeOrdersStore = null;
  loadStoreOrders(1);
}

// ---- Orders from stores ----
const STORE_ORDER_STATUS_LABELS = Object.freeze({
  pending: 'بيستنى رد المتجر',
  priced: 'بيستنى موافقة الزبون',
  preparing: 'المتجر بيحضّره',
  ready: 'جاهز، وراح للسائقين',
  refused: 'رفضه المتجر',
  cancelled: 'انلغى',
  expired: 'خلص الوقت وما حدا رد',
});
const STORE_ORDER_CANCELLED_BY = Object.freeze({
  customer: 'لغاه الزبون',
  store: 'لغاه المتجر وهو بيحضّره',
  admin: 'لغاه فريق سويفورا',
});
// Still with the store: the team can cancel it (routes/adminStores.js). A
// ready «استلام من المحل» still waiting for its customer too: the server
// says so in the row's `adminCancellable`.
const STORE_ORDER_CANCELLABLE = new Set(['pending', 'priced', 'preparing']);
const DELIVERY_ORDER_STATUS_LABELS = Object.freeze({
  pending: 'بيستنى عروض السائقين',
  offered: 'وصلته عروض أسعار',
  accepted: 'الزبون اختار سائق',
  fulfilling: 'السائق بالطريق',
  completed: 'وصل',
  cancelled: 'انلغى التوصيل',
  expired: 'انتهى بدون سائق',
});

// Where the delivery of a ready store order stands (services/storeHandover.js).
const STORE_DELIVERY_STAGE_LABELS = Object.freeze({
  waiting_driver: 'بيستنى سائق',
  driver_on_way: 'السائق رايح على المتجر',
  picked_up: 'السائق استلم البضاعة من المتجر (برمز التسليم)',
  delivered: 'وصلت للزبون',
  returning: 'السائق بيرجّع البضاعة للمتجر',
  returned: 'السائق رجّع البضاعة، والمتجر أكّد إنه استلمها',
  kept_by_driver: 'المتجر ما قبل يسترجع البضاعة، فضلّت مع السائق',
  cancelled: 'انلغى التوصيل',
});

// Where a ready «استلام من المحل» stands (services/storePickup.js): no
// driver, the customer takes it from the store himself.
const STORE_PICKUP_STAGE_LABELS = Object.freeze({
  waiting_customer: 'جاهزة، وبتستنى الزبون ييجي يستلمها',
  handed_over: 'استلمها الزبون من المحل',
  no_show: 'الزبون ما إجا (ألغاها المتجر)',
});

/** The words of a store order's state; a pickup has its own once ready, and one a driver took follows its delivery. */
function storeOrderStatusText(order) {
  if (order.status === 'refused' && order.refusedBy === 'admin') return 'رفضها الفريق بدل المتجر';
  // «بوصّلها أنا»: the store's own delivery has its own words.
  if (order.fulfillment === 'store' && STORE_OWN_STAGE_LABELS[order.pickupStage]) return STORE_OWN_STAGE_LABELS[order.pickupStage];
  if (order.status === 'ready' && order.deliveryStage && order.deliveryStage !== 'waiting_driver' && STORE_DELIVERY_STAGE_LABELS[order.deliveryStage]) {
    return STORE_DELIVERY_STAGE_LABELS[order.deliveryStage];
  }
  return STORE_PICKUP_STAGE_LABELS[order.pickupStage] || STORE_ORDER_STATUS_LABELS[order.status] || order.status;
}

/** Where the store's own delivery stands («بوصّلها أنا», 2026-12-25). */
const STORE_OWN_STAGE_LABELS = {
  waiting_customer: 'المتجر بالطريق للزبون',
  handed_over: 'المتجر وصّلها',
  no_show: 'الزبون ما استلم',
};

/** That the store delivers it itself; «وصّلها» only once it did. */
const storeOwnDeliveryText = (order) => (order.pickupStage === 'handed_over' ? 'المتجر وصّلها بنفسه' : 'توصيل المتجر بنفسه');

// Still on its way, and ended without a sale; the rest are done.
const STORE_ORDER_MOVING_STAGES = new Set(['driver_on_way', 'picked_up', 'returning']);
const STORE_ORDER_ENDED_STAGES = new Set(['cancelled', 'returned', 'kept_by_driver']);

/** The state of a store order as a label; a pickup also says that it is one. */
function storeOrderStatusBadge(order) {
  const status = order.status;
  // Delivered by the store itself: one label says both.
  if (order.fulfillment === 'store' && order.pickupStage === 'handed_over') return `<span class="paid-badge">${storeOwnDeliveryText(order)}</span>`;
  const ended = status === 'ready' ? STORE_ORDER_ENDED_STAGES.has(order.deliveryStage) : ['refused', 'cancelled', 'expired'].includes(status);
  const done = status === 'ready' && order.pickupStage !== 'waiting_customer' && !STORE_ORDER_MOVING_STAGES.has(order.deliveryStage);
  const cls = ended ? 'unpaid-badge' : (done ? 'paid-badge' : 'reset-badge');
  const type = order.fulfillment === 'pickup' ? ' <span class="reset-badge">استلام من المحل</span>'
    : (order.fulfillment === 'store' ? ` <span class="reset-badge">${storeOwnDeliveryText(order)}</span>` : '');
  return `<span class="${cls}">${escapeHtml(storeOrderStatusText(order))}</span>${type}`;
}

/**
 * A store's order counts in the stores list. Of its ready orders, the
 * «استلام من المحل» ones and those the store delivers itself never went to a
 * driver: counted apart. Those of them not closed yet are at the store, as
 * the orders it has not finished are.
 */
function storeOrderCountsHtml(orders) {
  const counts = orders || {};
  if (!counts.total) return '<small>ما في طلبات</small>';
  const waiting = Number(counts.pickupWaiting) || 0;
  const ownWaiting = Number(counts.ownWaiting) || 0;
  const apart = (label, count, open, words) => (count > 0
    ? ` · ${label}: ${escapeHtml(count)}${open > 0 ? ` (${words}: ${escapeHtml(open)})` : ''}`
    : '');
  const pickup = apart('استلام من المحل', counts.pickup, waiting - ownWaiting, 'بيستنى الزبون')
    + apart('بيوصّلها المتجر بنفسه', counts.ownDelivery, ownWaiting, 'بالطريق');
  return `${escapeHtml(counts.total)} طلب<br><small>عند المتجر: ${escapeHtml((Number(counts.active) || 0) + waiting)} · انبعتت للسائقين: ${escapeHtml((counts.ready || 0) - (counts.pickup || 0) - (counts.ownDelivery || 0))}${pickup}</small>`;
}

function storeOrderPrice(value) {
  return value === null || value === undefined ? '—' : `${shekels(value)}`;
}

let storeOrdersAsked = 0;

async function loadStoreOrders(page) {
  const container = document.getElementById('storeOrdersList');
  if (!container) return;
  storeOrdersAsked += 1;
  const asked = storeOrdersAsked;
  const search = (document.getElementById('storeOrderSearchInput')?.value || '').trim();
  const status = document.getElementById('storeOrderStatusFilter')?.value || 'all';
  // توصيل، أو «استلام من المحل»، أو الاثنين.
  const fulfillment = document.getElementById('storeOrderFulfillmentFilter')?.value || 'all';
  try {
    const storeFilter = storeOrdersStore ? `&storeId=${encodeURIComponent(storeOrdersStore.id)}` : '';
    const res = await adminFetch(`/admin/stores/orders?status=${encodeURIComponent(status)}&fulfillment=${encodeURIComponent(fulfillment)}${storeFilter}${search ? `&q=${encodeURIComponent(search)}` : ''}&page=${listPageToLoad('store-orders', page)}`);
    const data = await res.json();
    if (asked !== storeOrdersAsked) return;
    if (!res.ok) throw new Error(`Store orders failed with HTTP ${res.status}`);
    const orders = Array.isArray(data.orders) ? data.orders : [];
    if (listPagePastEnd(data, orders)) {
      loadStoreOrders(data.pages);
      return;
    }
    const counts = data.counts || {};
    const countsBox = document.getElementById('storeOrdersCounts');
    if (countsBox) {
      // Of the ready ones, «استلام من المحل» never went to a driver: those
      // waiting for their customer and those he took are counted apart.
      const pickupCounts = data.pickupCounts || {};
      const ownCounts = data.ownDeliveryCounts || {};
      const pickupReady = [pickupCounts, ownCounts].reduce((sum, part) => sum + (Number(part.waiting) || 0) + (Number(part.handedOver) || 0), 0);
      const summary = Object.keys(STORE_ORDER_STATUS_LABELS)
        // Refused by the store, or by the team for it: one number for both.
        .map((key) => `${key === 'refused' ? 'مرفوضة' : STORE_ORDER_STATUS_LABELS[key]}: ${key === 'ready' ? Math.max(0, (counts.ready || 0) - pickupReady) : counts[key] || 0}`)
        .join(' · ')
        + ` · الزبون جاي يستلمها بنفسه: ${pickupCounts.waiting || 0}`
        + (pickupCounts.handedOver > 0 ? ` · ${STORE_PICKUP_STAGE_LABELS.handed_over}: ${pickupCounts.handedOver}` : '')
        + (ownCounts.waiting > 0 ? ` · ${STORE_OWN_STAGE_LABELS.waiting_customer}: ${ownCounts.waiting}` : '')
        + (ownCounts.handedOver > 0 ? ` · ${STORE_OWN_STAGE_LABELS.handed_over}: ${ownCounts.handedOver}` : '');
      countsBox.innerHTML = storeOrdersStore
        ? `<strong>طلبات متجر ${escapeHtml(storeOrdersStore.name)} فقط</strong> ${accountActionButton('showAllStoreOrders', [], 'عرض كل المتاجر', 'list')}<br>${escapeHtml(summary)}`
        : escapeHtml(summary);
    }
    if (orders.length === 0) {
      container.innerHTML = search
        ? '<p class="chat-empty">ما لقينا طلبات بهالبحث.</p>'
        : '<p data-presentation="p006">ما في طلبات متاجر بهالحالة.</p>';
      return;
    }
    const rows = orders.map((order) => {
      // «بوصّلها أنا» closes like a pickup: the store collects at the door.
      const isPickup = order.fulfillment === 'pickup' || order.fulfillment === 'store';
      // «استلام من المحل» has no delivery order: what the store takes from
      // the customer at the counter (the goods and the debt apart, as on the
      // store's card), and when it was ready and closed.
      const pickup = isPickup
        ? (order.goodsPrice != null ? `<br><small>ثمن البضاعة: ${storeOrderPrice(order.goodsPrice)}</small>` : '')
          + (order.fulfillment === 'store' ? `<br><small>توصيل المتجر: ${storeOrderPrice(order.storeDeliveryFee || 0)}</small>` : '')
          + (Number(order.insuranceFee) > 0 ? `<br><small>تأمين الطلب: ${storeOrderPrice(order.insuranceFee)}</small>` : '')
          + (Number(order.debtCharge) > 0 ? `<br><small>دين تأمين على الزبون: ${storeOrderPrice(order.debtCharge)}</small>` : '')
          + (order.collectTotal != null ? `<br><small>يقبض المتجر من الزبون: ${storeOrderPrice(order.collectTotal)}</small>` : '')
          + (order.readyAt ? `<br><small>جهزت: ${escapeHtml(formatDisplayDateTime(order.readyAt))}</small>` : '')
          + (order.handedOverAt ? `<br><small>سُلّمت: ${escapeHtml(formatDisplayDateTime(order.handedOverAt))}</small>` : '')
          + (order.noShowAt ? `<br><small>${order.fulfillment === 'store' ? 'الزبون ما استلم' : 'الزبون ما إجا'}: ${escapeHtml(formatDisplayDateTime(order.noShowAt))}</small>` : '')
        : '';
      const delivery = isPickup ? pickup : (order.orderId
        ? `<br><small>التوصيل: ${escapeHtml(DELIVERY_ORDER_STATUS_LABELS[order.orderStatus] || order.orderStatus || '—')}</small>`
          // From the driver on, the label itself says it.
          + (order.deliveryStage === 'waiting_driver' ? `<br><small>التسليم: ${escapeHtml(STORE_DELIVERY_STAGE_LABELS[order.deliveryStage] || order.deliveryStage)}</small>` : '')
          + (order.deliveryCancelReason ? `<br><small>ألغاه الزبون بعد التجهيز: ${escapeHtml(order.deliveryCancelReason)}</small>` : '')
          + (order.noDriverAlertAt ? '<br><small>10 دقايق وما حدا عرض: انبعت لكل سائقين المحافظة</small>' : '')
        : '');
      // The store pressed «جاهز» on this pickup from an old app and was
      // refused (routes/storeOrders.js): it stays until the store updates.
      const oldApp = order.oldAppBlockedAt
        ? `<br><small><strong>حاول المتجر تجهيزه من تطبيق قديم (${escapeHtml(formatDisplayDate(order.oldAppBlockedAt))}): لا يكتمل حتى يحدّث المتجر التطبيق، أو ألغِ الطلب.</strong></small>`
        : '';
      // «وقت التحضير» the store gave, and when it was ready.
      const prep = order.prepMinutes
        ? `<br><small>وقت التحضير: ${escapeHtml(order.prepMinutes)} د${order.agreedAt && order.readyAt ? ` · جهز فعلياً بـ${escapeHtml(Math.max(1, Math.round((new Date(order.readyAt) - new Date(order.agreedAt)) / 60000)))} د` : ''}</small>`
        : '';
      // «الزبون ما إجا» is not a store cancelling while it prepares: only the reason.
      const cancelled = order.status === 'cancelled'
        ? (order.pickupStage === 'no_show'
          ? (order.cancelReason ? `<br><small>السبب: ${escapeHtml(order.cancelReason)}</small>` : '')
          : `<br><small>${escapeHtml(STORE_ORDER_CANCELLED_BY[order.cancelledBy] || STORE_ORDER_CANCELLED_BY.customer)}${order.cancelReason ? `: ${escapeHtml(order.cancelReason)}` : ''}</small>`)
        : '';
      const cancelButton = STORE_ORDER_CANCELLABLE.has(order.status) || order.adminCancellable === true
        ? `<br>${accountActionButton('cancelStoreOrderByAdmin', [order.id], 'إلغاء الطلب', 'ban')}`
        : '';
      const refused = order.status === 'refused' && order.refuseReason
        ? `<br><small>السبب: ${escapeHtml(order.refuseReason)}</small>`
        : cancelled || (order.status === 'expired'
          ? `<br><small>${order.expiredWaitingFor === 'customer' ? 'الزبون ما وافق على السعر خلال' : 'المتجر ما رد خلال'} ${escapeHtml(minutesCount(order.answerMinutes))}</small>`
          : '');
      return `<tr>
        <td><strong>${quickAccountLink('store', order.storeId, order.storeName || '—')}</strong><br><small>${quickStoreOrderLink(order.id)}</small></td>
        <td>${order.customerPublicId ? quickAccountLink('user', order.customerElsewhere ? '' : order.customerPublicId, order.customerName || '—') : escapeHtml(order.customerName || '—')}${order.customerPublicId ? `<br><small dir="ltr">${escapeHtml(order.customerPublicId)}</small>` : ''}<br><small dir="ltr">${escapeHtml(order.phone)}</small></td>
        <td>${escapeHtml(order.description)}<br><small>العنوان: ${escapeHtml(order.location)}</small></td>
        <td>${storeOrderPrice(order.goodsPrice)}</td>
        <td>${storeOrderStatusBadge(order)}${oldApp}${prep}${refused}${delivery}${cancelButton}</td>
        ${timeCell(order.createdAt)}
        <td>${order.chatMessages > 0 ? accountActionButton('viewStoreOrderChat', [order.id], `${order.chatMessages} رسالة`, 'comments') : '<small>ما في رسائل</small>'}</td>
      </tr>`;
    }).join('');
    container.innerHTML = `<table class="commissions-table">
        <thead><tr><th>المتجر</th><th>الزبون</th><th>الطلب</th><th>ثمن البضاعة</th><th>الحالة</th><th>وقت الطلب</th><th>المحادثة</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${listPagerHtml('store-orders', data, { onlyWhenSeveral: true })}`;
  } catch (_) {
    container.innerHTML = '<p data-presentation="p006">ما قدرنا نحمّل طلبات المتاجر</p>';
  }
}

document.getElementById('storeOrderStatusFilter')?.addEventListener('change', () => loadStoreOrders(1));
document.getElementById('storeOrderFulfillmentFilter')?.addEventListener('change', () => loadStoreOrders(1));
searchWhenTyped('storeOrderSearchInput', (page) => loadStoreOrders(page));

// ---- What stores pay the platform (services/storeBilling.js) ----
const STORE_BILLING_STAGE_LABELS = Object.freeze({
  off: 'ما في موعد دفع',
  cycle: 'ماشي',
  grace: 'لازم يدفع قريب',
  frozen: 'مجمّد لعدم الدفع',
});
const STORE_BILLING_KIND_LABELS = Object.freeze({
  commission: 'عمولة طلب',
  subscription: 'اشتراك الشهر',
  adjustment: 'عدّله الفريق',
  insurance: 'تأمين طلب',
  insurance_debt: 'مبلغ قديم على زبون (المتجر أخذه منه لسويفورا)',
  own_delivery: 'عمولة توصيل المتجر بنفسه',
  payment: 'دفعة',
});
const STORE_BILLING_METHOD_LABELS = Object.freeze({
  manual_admin: 'سجّلها الفريق',
  store_code: 'برمز كتبه بالتطبيق',
  store_code_partial: 'جزء من اللي عليه، برمز',
});
let storeBillingOpenId = '';
let storeBillingOwed;

function storeMoney(value) {
  return shekels(value);
}

function storePlanText(billing) {
  if (billing.plan === 'subscription') {
    const pending = billing.pendingPlan ? ' (من الشهر الجاي بيصير يدفع على كل طلب)' : '';
    return `اشتراك ${storeMoney(billing.subscriptionAmount)} ${Number(billing.cycleDays) === 30 ? 'كل شهر' : `كل ${escapeHtml(billing.cycleDays)} يوم`}، ضريبته 0${pending}`;
  }
  if (billing.plan === 'commission') {
    return billing.commissionType === 'fixed'
      ? `عمولة ${storeMoney(billing.commissionValue)} لكل طلب + ضريبة القيمة المضافة`
      : `عمولة ${escapeHtml(billing.commissionValue)}% من ثمن البضاعة + ضريبة القيمة المضافة`;
  }
  return 'بلا رسوم';
}

function storeBillingStageBadge(billing) {
  const cls = billing.stage === 'frozen' ? 'unpaid-badge' : (billing.stage === 'grace' ? 'reset-badge' : 'paid-badge');
  return `<span class="${cls}">${escapeHtml(STORE_BILLING_STAGE_LABELS[billing.stage] || billing.stage)}</span>`;
}

function storeBillingDeadline(billing) {
  if (billing.stage === 'grace' && billing.graceEndsAt) return `آخر موعد للدفع: ${escapeHtml(formatDisplayDate(billing.graceEndsAt))}`;
  if (billing.stage === 'frozen' && billing.frozenAt) return `مجمّد منذ ${escapeHtml(formatDisplayDate(billing.frozenAt))}`;
  if (billing.stage === 'cycle' && billing.cycleEndsAt) return `آخر يوم بشهره ${escapeHtml(formatDisplayDate(billing.cycleEndsAt))}`;
  return '';
}

/** The search box above the accounts: the store's name or ID. */
function applyStoreBillingSearch() {
  const query = document.getElementById('storeBillingSearchInput')?.value || '';
  let shown = 0;
  document.querySelectorAll('#storeBillingList tr[data-billing-name]').forEach((row) => {
    row.hidden = !accountMatches({ name: row.dataset.billingName, publicId: row.dataset.billingId }, query);
    if (!row.hidden) shown += 1;
  });
  const none = document.querySelector('#storeBillingList [data-billing-none]');
  if (none) none.hidden = shown > 0;
}
document.getElementById('storeBillingSearchInput')?.addEventListener('input', applyStoreBillingSearch);

async function loadStoreBilling() {
  const container = document.getElementById('storeBillingList');
  if (!container) return;
  try {
    const res = await adminFetch('/admin/stores/billing');
    const data = await res.json();
    if (!res.ok || !data.success) {
      container.innerHTML = `<p class="store-billing-empty">${escapeHtml(data.message || 'ما قدرنا نحمّل حسابات المتاجر')}</p>`;
      return;
    }
    const stores = Array.isArray(data.stores) ? data.stores : [];
    const totals = document.getElementById('storeBillingTotals');
    if (totals) {
      const frozen = stores.filter((row) => row.stage === 'frozen').length;
      const grace = stores.filter((row) => row.stage === 'grace').length;
      totals.innerHTML = `كل اللي على المتاجر: <strong>${storeMoney(data.totalOwed)}</strong> · لازم يدفعوا قريب: ${escapeHtml(grace)} · مجمّدة: ${escapeHtml(frozen)}`;
    }
    if (stores.length === 0) {
      container.innerHTML = '<p class="store-billing-empty">لسا ما في متاجر.</p>';
      return;
    }
    const rows = stores.map((row) => {
      const deadline = storeBillingDeadline(row);
      return `<tr data-billing-name="${escapeHtml(row.name)}" data-billing-id="${escapeHtml(row.publicId)}">
        <td><strong>${quickAccountLink('store', row.id, row.name)}</strong>${row.publicId ? `<br><small dir="ltr">ID ${escapeHtml(row.publicId)}</small>` : ''}</td>
        <td>${storePlanText(row)}</td>
        <td>${storeBillingStageBadge(row)}${deadline ? `<br><small>${deadline}</small>` : ''}</td>
        <td><strong>${storeMoney(row.owed)}</strong></td>
        <td>${accountActionButton('openStoreBilling', [row.id], 'فتح الحساب', 'file-invoice-dollar')}</td>
      </tr>`;
    }).join('');
    container.innerHTML = `<table class="commissions-table">
        <thead><tr><th>المتجر</th><th>الاشتراك</th><th>موعد الدفع</th><th>عليه هلأ</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p class="chat-empty" data-billing-none hidden>ما لقينا متاجر بهالبحث.</p>`;
    applyStoreBillingSearch();
    if (storeBillingOpenId) loadStoreBillingDetail(storeBillingOpenId);
  } catch (_) {
    container.innerHTML = '<p class="store-billing-empty">ما قدرنا نحمّل حسابات المتاجر</p>';
  }
}

/** Opens one store's account (from the list or from the store's file). */
// ---- «مين عليه» (the owner, 2026-12-18): one list of the drivers and
// stores who owe; «استلام» opens the payment in a popup (a driver's payment
// code, a store's account), «تذكير» sends the account a message. ----
let moneyDueRows = [];
let moneyDueChip = 'all';
let moneyDueSums = { driver: null, store: null };
const MONEY_DUE_CHIPS = Object.freeze([
  ['all', 'الكل', () => true],
  ['driver', 'سائقين', (row) => row.kind === 'driver'],
  ['store', 'متاجر', (row) => row.kind === 'store'],
  ['grace', 'مهلتهم بتخلص قريب', (row) => row.stage === 'grace'],
  ['frozen', 'مجمّدين', (row) => row.stage === 'frozen'],
]);

function moneyAmount(value) {
  return shekels(value);
}

let moneyDueFailed = [];

async function loadMoneyDue() {
  const list = document.getElementById('moneyDueList');
  if (!list) return;
  // A part the server did not give is said, never read as «ما في حدا».
  const failed = [];
  const part = async (permission, url, who) => {
    if (!adminCan(permission)) return null;
    try {
      const res = await adminFetch(url);
      const data = await res.json();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return data;
    } catch (_) {
      failed.push(who);
      return null;
    }
  };
  const [drivers, stores] = await Promise.all([
    part('commissions.view', '/admin/commissions', 'السائقين'),
    part('storeBilling.view', '/admin/stores/billing', 'المتاجر'),
  ]);
  moneyDueFailed = failed;
  const rows = [];
  for (const driver of drivers?.driverRows || []) {
    if (!(Number(driver.commission) > 0)) continue;
    // Where his collection stands (an older server does not send it).
    const stage = ['grace', 'frozen'].includes(driver.billingStage) ? driver.billingStage : '';
    const deadline = stage ? storeBillingDeadline({ stage, graceEndsAt: driver.graceEndsAt }) : '';
    rows.push({ kind: 'driver', id: String(driver._id), userId: String(driver._id), name: driver.name || '', publicId: driver.driverId || '', phone: driver.phone || '', owed: Number(driver.commission) || 0, stage, canPostpone: driver.collecting !== false, postponed: driver.postponed || null, note: ['سائق', deadline].filter(Boolean).join(' · ') });
  }
  for (const store of stores?.stores || []) {
    if (!(Number(store.owed) > 0) && !['grace', 'frozen'].includes(store.stage)) continue;
    const deadline = typeof storeBillingDeadline === 'function' ? storeBillingDeadline(store) : '';
    rows.push({ kind: 'store', id: String(store.id), userId: String(store.userId || ''), name: store.name || '', publicId: store.publicId || '', owed: Number(store.owed) || 0, stage: store.stage, canPostpone: store.stage !== 'off', postponed: store.postponed || null, note: ['متجر', deadline].filter(Boolean).join(' · ') });
  }
  // The frozen first, then whose time runs out, then the biggest.
  const rank = (row) => (row.stage === 'frozen' ? 0 : row.stage === 'grace' ? 1 : 2);
  rows.sort((a, b) => rank(a) - rank(b) || b.owed - a.owed);
  moneyDueRows = rows;
  moneyDueSums = {
    driver: drivers ? Number(drivers.totalUnpaid) || 0 : null,
    store: stores ? Number(stores.totalOwed) || 0 : null,
  };
  renderMoneyDue();
}

// The four boxes on top are the filter too (the owner, 2026-12-20: no
// second row of the same chips): a box shows its people only, the same box
// again shows everyone.
function renderMoneyDueTotals(chip) {
  const totals = document.getElementById('moneyDueTotals');
  if (!totals) return;
  const count = (key) => moneyDueRows.filter((MONEY_DUE_CHIPS.find(([name]) => name === key) || MONEY_DUE_CHIPS[0])[2]).length;
  // A box with nobody in it is no use (the owner, 2026-12-21).
  const tile = (key, tone, icon, number, title, people) => {
    const selected = chip[0] === key;
    if (people === 0 && !selected) return '';
    const many = people > 0 ? ` <span class="home-counter-people">· ${escapeHtml(String(people))}</span>` : '';
    return `<button type="button" class="home-counter ${tone}${selected ? ' is-selected' : ''}" data-money-chip="${key}" aria-pressed="${selected}" title="${selected ? 'اكبس كمان مرة لترجع للكل' : 'اعرضهم بس'}"><span class="home-counter-icon"><i class="fas ${icon}" aria-hidden="true"></i></span><span class="home-counter-number">${number}</span><span class="home-counter-title">${escapeHtml(title)}${many}</span></button>`;
  };
  const hasStores = moneyDueSums.store !== null;
  // The two states: the stores have them, and the drivers once the server
  // sends theirs.
  const hasStates = hasStores || moneyDueRows.some((row) => row.stage);
  totals.innerHTML = [
    moneyDueSums.driver !== null ? tile('driver', 'tone-primary', 'fa-car-side', moneyAmount(moneyDueSums.driver), 'على السائقين', count('driver')) : '',
    hasStores ? tile('store', 'tone-gold', 'fa-store', moneyAmount(moneyDueSums.store), 'على المتاجر', count('store')) : '',
    hasStates ? tile('grace', 'tone-warning', 'fa-hourglass-half', escapeHtml(String(count('grace'))), 'مهلتهم بتخلص قريب', count('grace')) : '',
    hasStates ? tile('frozen', 'tone-danger', 'fa-snowflake', escapeHtml(String(count('frozen'))), 'مجمّدين لعدم الدفع', count('frozen')) : '',
  ].join('');
  const note = document.getElementById('moneyDueFilterNote');
  if (note) {
    note.hidden = chip[0] === 'all';
    note.innerHTML = chip[0] === 'all'
      ? ''
      : `معروض: <strong>${escapeHtml(chip[1])}</strong> بس. <button type="button" class="link-btn" data-money-chip="all">ارجع للكل (${escapeHtml(String(moneyDueRows.length))})</button>`;
  }
}

function renderMoneyDue() {
  const list = document.getElementById('moneyDueList');
  if (!list) return;
  const chip = MONEY_DUE_CHIPS.find(([key]) => key === moneyDueChip) || MONEY_DUE_CHIPS[0];
  renderMoneyDueTotals(chip);
  const shown = moneyDueRows.filter(chip[2]);
  const problem = moneyDueFailed.length
    ? `<p class="dash-problem" role="alert">ما قدرنا نحمّل اللي على ${escapeHtml(moneyDueFailed.join(' و'))}. حدّث الصفحة أو جرّب كمان شوي.</p>`
    : '';
  if (shown.length === 0) {
    list.innerHTML = problem || `<p class="follow-up-empty">${moneyDueRows.length ? 'ما في حدا هون.' : 'ما في حدا عليه فلوس لسويفورا هلأ.'}</p>`;
    return;
  }
  list.innerHTML = problem + shown.map((row) => {
    const initial = escapeHtml((String(row.name).trim()[0]) || '•');
    const state = row.stage === 'frozen'
      ? '<span class="money-due-state frozen">مجمّد</span>'
      : row.stage === 'grace' ? '<span class="money-due-state grace">لازم يدفع قريب</span>' : '';
    const receive = row.kind === 'driver'
      ? (adminCan('paymentCodes.generate') ? followUpQuickButton('openPaymentCodeWindow', [row.id], 'استلام', 'ok') : '')
      : `<button type="button" class="follow-up-quick ok" data-open-account="billing:${escapeHtml(row.id)}">استلام</button>`;
    const remind = row.userId && row.owed > 0 && adminCan(row.kind === 'driver' ? 'broadcast.oneDriver' : 'broadcast.oneStore')
      ? `<button type="button" class="follow-up-quick no" data-money-remind="${escapeHtml(`${row.kind}:${row.id}`)}">تذكير</button>`
      : '';
    const byHand = row.kind === 'driver' && adminCan('commissions.view') ? followUpQuickButton('markPaid', [row.id, row.name, row.owed], 'سجّل دفعة', 'ok') : '';
    const postpone = row.owed > 0 && row.canPostpone !== false && typeof postponeButtons === 'function'
      ? postponeButtons(row.kind === 'driver' ? 'drivers' : 'stores', row.id, row.name, row.postponed, 'follow-up-quick no')
      : '';
    const postponed = row.postponed && typeof postponedText === 'function' ? `<small>${postponedText(row.postponed)}</small>` : '';
    return `<div class="money-due-row${row.stage === 'frozen' ? ' is-frozen' : ''}">
      <span class="money-due-avatar ${row.kind}" aria-hidden="true">${initial}</span>
      <span class="money-due-who"><strong>${quickAccountLink(row.kind === 'driver' ? 'driver' : 'store', row.kind === 'driver' ? (row.publicId || row.id) : row.id, row.name)}</strong><small>${escapeHtml(row.note)}${row.publicId ? ` · ID ${escapeHtml(row.publicId)}` : ''}</small>${postponed}</span>
      <span class="money-due-amount">${moneyAmount(row.owed)}${state}</span>
      <span class="follow-up-quick-row">${receive}${byHand}${remind}${postpone}</span>
    </div>`;
  }).join('');
}

/** «تذكير»: the amount in a message to the account's app, after a yes. */
async function remindMoneyDue(key) {
  const row = moneyDueRows.find((item) => `${item.kind}:${item.id}` === key);
  if (!row) return;
  const title = 'تذكير: عليك مبلغ لسويفورا';
  const body = row.stage === 'frozen'
    ? `حسابك مجمّد لأن عليك ${shekels(row.owed)} لسويفورا. ادفعها ليرجع يشتغل حسابك.`
    : `عليك ${shekels(row.owed)} لسويفورا. يا ريت تدفعها بأقرب وقت. شكراً إلك.`;
  if (!await adminConfirm(`رح توصل لـ${row.name} هالرسالة:\n\n${title}\n${body}\n\nأبعتها؟`)) return;
  try {
    const target = row.kind === 'driver' ? 'drivers' : 'stores';
    const res = await adminFetch(`/admin/broadcast/${target}/to/${encodeURIComponent(row.userId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, body }),
    });
    const data = await res.json().catch(() => ({}));
    await adminAlert(res.ok && data.success ? (data.message || 'انبعت التذكير.') : (data.message || 'ما قدرنا نبعت التذكير.'));
  } catch (_) {
    await adminAlert('ما قدرنا نبعت التذكير. جرّب كمان مرة.');
  }
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const chip = target?.closest('[data-money-chip]');
  if (chip) {
    const picked = chip.dataset.moneyChip;
    moneyDueChip = picked === moneyDueChip ? 'all' : picked;
    renderMoneyDue();
    return;
  }
  const remind = target?.closest('[data-money-remind]');
  if (remind) remindMoneyDue(remind.dataset.moneyRemind);
});

function openStoreBilling(id) {
  storeBillingOpenId = String(id || '');
  if (!pages['store-billing']?.classList.contains('active-page')) {
    // Opening the page loads the list, then this store.
    navigateTo('store-billing');
    return;
  }
  loadStoreBillingDetail(storeBillingOpenId);
}

async function loadStoreBillingDetail(id) {
  const box = document.getElementById('storeBillingDetail');
  if (!box || !id) return;
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}/billing`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      box.innerHTML = `<div class="not-found">${escapeHtml(data.message || 'ما قدرنا نفتح حساب المتجر')}</div>`;
      box.classList.add('show');
      return;
    }
    renderStoreBillingDetail(id, data.name, data.billing);
  } catch (_) {
    box.innerHTML = '<div class="not-found">ما قدرنا نفتح حساب المتجر</div>';
    box.classList.add('show');
  }
}

// Why a line of a store's account was voided (services/storeBilling.js);
// anything else is the order's delivery that ended.
const STORE_VOID_REASONS = Object.freeze({
  // Ended before any delivery: by whom.
  store_cancelled: STORE_ORDER_CANCELLED_BY.store,
  customer_cancelled: STORE_ORDER_CANCELLED_BY.customer,
  admin_cancelled: STORE_ORDER_CANCELLED_BY.admin,
  order_undone: 'رجّع الفريق الطلب',
  payment_undone: 'تم التراجع عن الدفعة',
  exemption_undone: 'تراجعنا عن الإعفاء',
  goods_returned: 'رجعت البضاعة للمتجر',
  pickup_no_show: 'الزبون ما إجا يستلم',
  pickup_unconfirmed: 'ما تأكد الاستلام',
  store_delivery_not_received: 'الزبون ما استلم',
});

function storeBillingEntryRow(entry) {
  let what = escapeHtml(STORE_BILLING_KIND_LABELS[entry.kind] || entry.kind);
  // Whose order it is, on every line of one.
  if (entry.storeOrderId && entry.kind !== 'adjustment') what = `${what} ${quickOrderNumber(entry.storeOrderId)}`;
  if (entry.kind === 'commission') {
    const rate = entry.rateType === 'fixed'
      ? `${storeMoney(entry.rateValue)} للطلب`
      : `${escapeHtml(entry.rateValue)}% من ${storeMoney(entry.goodsPrice)}`;
    what = `${what} <small>(${rate})</small>`;
  } else if (entry.kind === 'adjustment') {
    what = `${what}: ${escapeHtml(entry.note)}`;
  } else if (entry.kind === 'payment') {
    what = `${what} <small>(${escapeHtml(STORE_BILLING_METHOD_LABELS[entry.method] || (entry.method ? OTHER_METHOD_LABEL : ''))}${escapeHtml(payHowText(entry))})</small>`;
  }
  const state = entry.voided
    ? `<small>ملغاة: ${escapeHtml(STORE_VOID_REASONS[entry.voidReason] || 'أُلغي التوصيل')}</small>`
    : (entry.invoiced ? '<small>مفوترة</small>' : '');
  const vat = Number(entry.vat) > 0 ? ` <small>(منها ضريبة ${storeMoney(entry.vat)})</small>` : '';
  return `<tr><td>${what}${vat}</td><td dir="ltr">${storeMoney(entry.amount)}</td>${timeCell(entry.at)}<td>${state}</td></tr>`;
}

function storeBillingOption(value, label, current) {
  return `<option value="${value}"${current === value ? ' selected' : ''}>${label}</option>`;
}

function renderStoreBillingDetail(id, name, billing) {
  storeBillingOwed = billing.owed;
  const box = document.getElementById('storeBillingDetail');
  const entries = Array.isArray(billing.entries) ? billing.entries : [];
  const invoices = Array.isArray(billing.invoices) ? billing.invoices : [];
  const due = ['grace', 'frozen'].includes(billing.stage);
  const deadline = storeBillingDeadline(billing);
  const canPlan = adminCan('storeBilling.plan');
  const canPay = adminCan('storeBilling.pay');
  const canCode = adminCan('storeBilling.code');
  const invoiceRows = invoices.map((invoice) => `<tr>
      <td dir="ltr">${escapeHtml(invoice.code)}${invoice.partial ? ' <small>(جزئية)</small>' : ''}${invoice.voided ? ' <small>(ملغاة)</small>' : ''}</td>
      <td>${storeMoney(invoice.totalDue)}</td><td>${storeMoney(invoice.paidAmount)}</td><td>${storeMoney(invoice.remaining)}</td>
      ${timeCell(invoice.issuedAt)}
      <td>${accountActionButton('viewStoreInvoice', [id, invoice.id], 'عرض', 'eye')}</td>
    </tr>`).join('');
  box.innerHTML = `
    <article class="acct-card" data-account="store-billing">
      <h2 class="store-billing-title"><i class="fas fa-file-invoice-dollar" aria-hidden="true"></i> حساب ${escapeHtml(name || 'المتجر')} مع سويفورا</h2>
      <div class="acct-kpis">
        ${accountKpi('عليه هلأ', storeMoney(billing.owed), billing.owed > 0 ? 'warn' : '')}
        ${accountKpi('الاشتراك', storePlanText(billing))}
        ${accountKpi('موعد الدفع', `${storeBillingStageBadge(billing)}${deadline ? `<br><small>${deadline}</small>` : ''}${billing.postponed && typeof postponedText === 'function' ? `<br><small>${postponedText(billing.postponed)}</small>` : ''}`)}
      </div>
      ${billing.stage !== 'off' && Number(billing.owed) > 0 ? `<div class="acct-quick">${freezePostponeParts('stores', id, name, billing.postponed)}</div>` : ''}
      <div class="store-billing-grid">
        ${canPlan ? `<section class="store-billing-box">
          <h3 data-help-part="store-billing-plan"><i class="fas fa-sliders" aria-hidden="true"></i> كيف بيدفعلنا</h3>
          <label>النوع <select id="storeBillingPlan">
            ${storeBillingOption('none', 'بلا رسوم', billing.plan)}
            ${storeBillingOption('subscription', 'اشتراك ثابت كل شهر', billing.plan)}
            ${storeBillingOption('commission', 'عمولة على كل طلب', billing.plan)}
          </select></label>
          <label>مبلغ الاشتراك (₪) <input id="storeBillingSubscription" type="text" data-number inputmode="decimal" dir="ltr" autocomplete="off" min="0" step="0.01" value="${escapeHtml(billing.subscriptionAmount ?? '')}"></label>
          <label>نوع العمولة <select id="storeBillingCommissionType">
            ${storeBillingOption('percent', 'نسبة % من ثمن البضاعة', billing.commissionType || 'percent')}
            ${storeBillingOption('fixed', 'مبلغ ثابت لكل طلب', billing.commissionType)}
          </select></label>
          <label>قيمة العمولة <input id="storeBillingCommissionValue" type="text" data-number inputmode="decimal" dir="ltr" autocomplete="off" min="0" step="0.01" value="${escapeHtml(billing.commissionValue ?? '')}"></label>
          <label>كل كم يوم بيدفع <small>30 = شهر كامل لآخر يوم فيه</small> <input id="storeBillingCycleDays" type="text" data-number inputmode="numeric" dir="ltr" autocomplete="off" min="1" max="365" step="1" value="${escapeHtml(billing.cycleDays || 30)}"></label>
          <label class="store-billing-check"><input id="storeBillingEnabled" type="checkbox"${billing.enabled ? ' checked' : ''}> جمّده لحاله إذا ما دفع: بيوصله تنبيه بآخر ${escapeHtml(billing.graceDays || 3)} أيام من الشهر، وبيتجمّد أول الشهر الجديد إذا ما دفع</label>
          ${accountActionButton('saveStoreBillingPlan', [id], 'حفظ', 'save', 'edit')}
        </section>` : ''}
        ${canPay || canCode ? `<section class="store-billing-box">
          <h3 data-help-part="store-billing-pay"><i class="fas fa-money-bill-wave" aria-hidden="true"></i> المتجر دفع؟</h3>
          <label>المبلغ <select id="storeBillingPayKind">
            <option value="full">كل اللي عليه (${storeMoney(billing.owed)})</option>
            <option value="partial">دفعة جزئية</option>
          </select></label>
          <label>كم دفع (₪) <input id="storeBillingPayAmount" type="text" data-number inputmode="decimal" dir="ltr" autocomplete="off" min="0" step="0.01"></label>
          <label>كم يوم بتعطيه ليدفع الباقي${due ? '' : ' <small>بس إذا كان مجمّد أو قرّب موعده</small>'} <input id="storeBillingGraceDays" type="text" data-number inputmode="numeric" dir="ltr" autocomplete="off" min="1" max="30" step="1" value="${due ? 3 : ''}"></label>
          ${canPay && typeof payExtraFields === 'function' ? payExtraFields('storePay') : ''}
          <div class="acct-quick">
            ${canPay ? accountActionButton('recordStoreBillingPayment', [id], 'سجّل دفعة استلمناها', 'check', 'activate') : ''}
            ${canCode ? accountActionButton('makeStoreBillingCode', [id], 'اعمل رمز الدفع', 'key') : ''}
          </div>
          <div id="storeBillingCodeResult" role="status"></div>
          ${typeof codeLockPart === 'function' ? codeLockPart('store', id, billing.codeLock) : ''}
          ${canPay && typeof storePaymentUndoPart === 'function' ? storePaymentUndoPart(id, billing.undoable) : ''}
        </section>` : ''}
        ${canPay ? `<section class="store-billing-box">
          <h3 data-help-part="store-billing-adjust"><i class="fas fa-pen" aria-hidden="true"></i> زيد أو نزّل اللي على المتجر</h3>
          <label>المبلغ (₪) <input id="storeBillingAdjustAmount" type="text" data-number inputmode="decimal" dir="ltr" autocomplete="off" min="0.01" step="0.01"></label>
          <label>السبب <small>المتجر بيشوف السبب بحسابه</small> <input id="storeBillingAdjustNote" type="text" maxlength="300" dir="auto"></label>
          <div class="acct-quick">
            ${accountActionButton('addStoreBillingAdjustment', [id, 'add'], 'زيده عليه', 'plus', 'danger')}
            ${accountActionButton('addStoreBillingAdjustment', [id, 'subtract'], 'نزّله عنه', 'minus', 'activate')}
          </div>
        </section>` : ''}
      </div>
      <h3><i class="fas fa-file-invoice" aria-hidden="true"></i> الفواتير</h3>
      ${invoices.length === 0 ? '<p>لسا ما في فواتير. بتطلع لحالها كل ما يدفع.</p>' : `<table class="commissions-table">
        <thead><tr><th>الفاتورة</th><th>اللي عليه</th><th>المدفوع</th><th>الباقي</th><th>التاريخ</th><th></th></tr></thead>
        <tbody>${invoiceRows}</tbody></table>`}
      <h3><i class="fas fa-list" aria-hidden="true"></i> الحركات</h3>
      ${entries.length === 0 ? '<p>لسا ما صار إشي.</p>' : `<table class="commissions-table">
        <thead><tr><th>الحركة</th><th>المبلغ</th><th>الوقت</th><th></th></tr></thead>
        <tbody>${entries.map(storeBillingEntryRow).join('')}</tbody></table>`}
    </article>`;
  box.classList.add('show');
  if (canPay && !adminAccount.isOwner && typeof fillApprovedStorePayment === 'function') fillApprovedStorePayment(id, billing);
}

function storeBillingValue(id) {
  const element = document.getElementById(id);
  return element ? String(element.value || '').trim() : '';
}

async function storeBillingRequest(id, path, body, success) {
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}/billing${path}`, {
      method: path === '' ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      adminAlert(data.message || data.error || 'ما قدرنا نحفظ التغيير.');
      return null;
    }
    if (success) adminAlert(success(data));
    loadStoreBilling();
    return data;
  } catch (_) {
    adminAlert('انقطع الاتصال. جرّب كمان مرة.');
    return null;
  }
}

function saveStoreBillingPlan(id) {
  storeBillingRequest(id, '', {
    plan: storeBillingValue('storeBillingPlan'),
    subscriptionAmount: storeBillingValue('storeBillingSubscription'),
    commissionType: storeBillingValue('storeBillingCommissionType'),
    commissionValue: storeBillingValue('storeBillingCommissionValue'),
    cycleDays: storeBillingValue('storeBillingCycleDays'),
    enabled: document.getElementById('storeBillingEnabled')?.checked === true,
  }, () => 'حُفظ اشتراك المتجر.');
}

function storeBillingPayBody() {
  const partial = storeBillingValue('storeBillingPayKind') === 'partial';
  const graceDays = storeBillingValue('storeBillingGraceDays');
  return {
    kind: partial ? 'partial' : 'full',
    amount: partial ? storeBillingValue('storeBillingPayAmount') : undefined,
    graceDays: graceDays === '' ? undefined : Number(graceDays),
  };
}

async function recordStoreBillingPayment(id) {
  const body = {
    ...storeBillingPayBody(),
    ...(typeof payExtraValues === 'function' ? payExtraValues('storePay') : {}),
    // What the page shows is owed: pressing twice never pays twice.
    due: storeBillingOwed,
  };
  const what = body.kind === 'partial' ? `دفعة ${body.amount ? shekels(body.amount) : '؟'}` : 'كل اللي عليه';
  if (await askOwnerFirst('storePay', {
    targetId: id, payKind: body.kind, amount: body.amount, graceDays: body.graceDays, payVia: body.payVia, note: body.note,
  }, `تسجيل أن المتجر دفع ${what}، وبتطلع فاتورة.`)) return;
  if (!await adminConfirm(`تسجيل أن المتجر دفع ${what}؟ بتطلع فيها فاتورة، وبيوصل المتجر خبر.`)) return;
  storeBillingRequest(id, '/payments', body,
    (data) => `سُجّلت الدفعة (${shekels(data.amount)}). الباقي ${shekels(data.remaining)}. الفاتورة ${data.invoice?.code || ''}.`);
}

async function makeStoreBillingCode(id) {
  const body = storeBillingPayBody();
  const what = body.kind === 'partial' ? `دفعة ${body.amount ? shekels(body.amount) : '؟'}` : 'كل اللي عليه';
  if (await askOwnerFirst('storeCode', { targetId: id, payKind: body.kind, amount: body.amount, graceDays: body.graceDays }, `عمل رمز دفع للمتجر بـ${what}.`)) return;
  const data = await storeBillingRequest(id, '/code', body);
  if (!data) return;
  // The list reloads the store's account; the code is shown after it.
  setTimeout(() => {
    const box = document.getElementById('storeBillingCodeResult');
    if (!box) return;
    box.innerHTML = `<div class="store-billing-code"><strong dir="ltr">${escapeHtml(data.code)}</strong>
      <p>أرسل الرمز للمتجر ليكتبه في «حسابي مع المنصة» في تطبيقه. يؤكد ${storeMoney(data.amount)}${data.graceDays ? ` وبيعطيه ${escapeHtml(data.graceDays)} يوم ليدفع الباقي` : ''}. يعمل مرة واحدة، لحد ${escapeHtml(formatDisplayDateTime(data.expiresAt))}، ولا يظهر مرة أخرى.</p></div>`;
  }, 800);
}

// "زيادة على المتجر" adds to what it owes, "خصم عن المتجر" takes off it:
// the amount is typed once, positive (the server keeps the sign).
async function addStoreBillingAdjustment(id, direction) {
  const amount = Number(storeBillingValue('storeBillingAdjustAmount'));
  const note = storeBillingValue('storeBillingAdjustNote');
  if (!(amount > 0)) { adminAlert('اكتب مبلغاً أكبر من صفر.'); return; }
  if (!note) { adminAlert('اكتب السبب: المتجر بيشوف السبب بحسابه.'); return; }
  const subtract = direction === 'subtract';
  const question = subtract
    ? `خصم ${storeMoney(amount)} من اللي على المتجر؟`
    : `زيادة ${storeMoney(amount)} على اللي على المتجر؟`;
  if (await askOwnerFirst('storeAdjust', { targetId: id, amount: subtract ? -amount : amount, note }, question.replace('؟', '.'))) return;
  if (!await adminConfirm(question)) return;
  storeBillingRequest(id, '/adjustments', {
    amount: String(subtract ? -amount : amount),
    note,
  }, () => (subtract ? 'نزل المبلغ عنه.' : 'انزاد المبلغ عليه.'));
}

async function viewStoreInvoice(id, invoiceId) {
  const modal = document.getElementById('listModal');
  const content = document.getElementById('listModalContent');
  document.getElementById('listModalTitle').textContent = 'فاتورة متجر';
  document.getElementById('listModalSub').textContent = 'ما سدّده المتجر لسويفورا بهذه الدفعة';
  content.innerHTML = '<p class="loading">جاري التحميل...</p>';
  showPopup(modal);
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(id)}/billing/invoices/${encodeURIComponent(invoiceId)}`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      content.innerHTML = `<p class="not-found">${escapeHtml(data.message || 'ما قدرنا نفتح الفاتورة.')}</p>`;
      return;
    }
    const invoice = data.invoice;
    const store = invoice.store || {};
    const lines = (invoice.lines || []).map((line) => `<tr>
        <td>${escapeHtml(line.description || STORE_BILLING_KIND_LABELS[line.kind] || line.kind)}${Number(line.vat) > 0 ? ` <small>(منها ضريبة ${storeMoney(line.vat)})</small>` : ''}</td>
        <td>${storeMoney(line.amount)}</td>${timeCell(line.at)}
      </tr>`).join('');
    // VAT: on the per-order commission; 0 on the subscription.
    const vatLine = Number(invoice.vatTotal) > 0
      ? `<p>المبلغ قبل الضريبة: <strong>${storeMoney(invoice.totalBeforeVat)}</strong> · ضريبة القيمة المضافة ${escapeHtml(invoice.vatPercent)}%: <strong>${storeMoney(invoice.vatTotal)}</strong></p>`
      : (invoice.plan === 'subscription' ? `<p>ضريبة القيمة المضافة: <strong>${shekels(0)}</strong></p>` : '');
    // The company's tax details: only when the server sends them.
    const company = invoice.company || null;
    const companyBlock = company
      ? `<div class="store-invoice-company">${company.showLogo ? '<img class="invoice-logo" src="/icons/icon-192.png" alt="سويفورا">' : ''}${company.name ? `<p><strong>${escapeHtml(company.name)}</strong></p>` : ''}${company.dealerNumber ? `<p>رقم المشتغل المرخص: <span dir="ltr">${escapeHtml(company.dealerNumber)}</span></p>` : ''}${company.address ? `<p>${escapeHtml(company.address)}</p>` : ''}${company.phone ? `<p>الهاتف: <span dir="ltr">${escapeHtml(company.phone)}</span></p>` : ''}</div>`
      : '';
    // The period's activity and its orders, as on the driver's invoice.
    const summary = Array.isArray(invoice.summaryRows) && invoice.summaryRows.length
      ? `<h4>نشاط المتجر في الفترة</h4><table class="commissions-table"><tbody>${invoice.summaryRows.map((row) => `<tr><td>${escapeHtml(row.label)}</td><td><strong>${escapeHtml(row.value)}</strong></td></tr>`).join('')}</tbody></table>`
      : '';
    const orderRows = (invoice.orders || []).map((order, index) => `<tr>
        <td>${index + 1}</td>
        <td dir="ltr">${escapeHtml(order.orderNumber)}</td>${timeCell(order.agreedAt)}
        <td>${escapeHtml(order.customerName || '—')}${order.customerPublicId ? `<br><small>ID <span dir="ltr">${escapeHtml(order.customerPublicId)}</span></small>` : ''}</td>
        <td>${escapeHtml(order.status || '—')}</td>
        <td>${storeMoney(order.goodsPrice)}</td>
        <td>${storeMoney(order.commission)}${Number(order.vat) > 0 ? ` <small>(منها ضريبة ${storeMoney(order.vat)})</small>` : ''}</td>
      </tr>`).join('');
    const orders = `<h4>الطلبات (${(invoice.orders || []).length})</h4>${orderRows
      ? `<table class="commissions-table"><thead><tr><th>#</th><th>رقم الطلب</th><th>الموافقة</th><th>الزبون</th><th>الحالة</th><th>ثمن البضاعة</th><th>عمولة سويفورا</th></tr></thead><tbody>${orderRows}</tbody></table>`
      : '<p>ما في طلبات في هذه الفترة.</p>'}`;
    const printUrl = `/admin/stores/${encodeURIComponent(id)}/billing/invoices/${encodeURIComponent(invoiceId)}/print`;
    content.innerHTML = `<div class="store-invoice">
      <p><a class="order-action-btn details" href="${printUrl}" target="_blank" rel="noopener">عرض / طباعة PDF</a></p>
      ${companyBlock}
      ${invoice.voided ? '<p class="unpaid-badge">فاتورة ملغاة: تم التراجع عن الدفعة</p>' : ''}
      <p><strong dir="ltr">${escapeHtml(invoice.code)}</strong> · ${escapeHtml(formatDisplayDate(invoice.issuedAt))}</p>
      <p>${escapeHtml(store.name || '')}${store.publicId ? ` · ID ${escapeHtml(store.publicId)}` : ''}${store.phone ? ` · <span dir="ltr">${escapeHtml(store.phone)}</span>` : ''}</p>
      <p>طريقة الدفع: ${escapeHtml(STORE_BILLING_METHOD_LABELS[invoice.method] || (invoice.method ? OTHER_METHOD_LABEL : '—'))}${escapeHtml(payHowText({ payVia: invoice.payVia }))}</p>
      ${summary}
      ${orders}
      <h4>بنود الحساب</h4>
      ${lines ? `<table class="commissions-table"><thead><tr><th>البند</th><th>المبلغ</th><th>الوقت</th></tr></thead><tbody>${lines}</tbody></table>` : '<p>ما في إشي جديد: هالدفعة عن مبلغ قديم.</p>'}
      ${vatLine}
      ${Number(invoice.goodsTotal) > 0 ? `<p>إجمالي ثمن البضاعة المباعة: <strong>${storeMoney(invoice.goodsTotal)}</strong></p>` : ''}
      <p>كان عليه: <strong>${storeMoney(invoice.totalDue)}</strong> · المدفوع: <strong>${storeMoney(invoice.paidAmount)}</strong> · الباقي: <strong>${storeMoney(invoice.remaining)}</strong>${invoice.partial ? ' (جزء من اللي عليه)' : ''}</p>
      ${company?.note ? `<p class="invoice-note">${escapeHtml(company.note)}</p>` : ''}
    </div>`;
  } catch (_) {
    content.innerHTML = '<p class="not-found">ما قدرنا نفتح الفاتورة.</p>';
  }
}

// The chat between the customer and the store about one order (read only).
async function viewStoreOrderChat(id) {
  const modal = document.getElementById('listModal');
  const content = document.getElementById('listModalContent');
  document.getElementById('listModalTitle').textContent = 'محادثة الزبون والمتجر';
  document.getElementById('listModalSub').textContent = 'للقراءة فقط: تنتهي المحادثة عندما يصبح الطلب جاهزاً للتسليم';
  content.innerHTML = '<p class="loading">جاري التحميل...</p>';
  showPopup(modal);
  try {
    const res = await adminFetch(`/admin/stores/orders/${encodeURIComponent(String(id))}/chat`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      content.innerHTML = `<p class="not-found">${escapeHtml(data.error || data.message || 'ما قدرنا نحمّل المحادثة.')}</p>`;
      return;
    }
    const messages = Array.isArray(data.messages) ? data.messages : [];
    if (messages.length === 0) {
      content.innerHTML = '<p class="not-found">ما في رسائل في هذه المحادثة.</p>';
      return;
    }
    const safeId = encodeURIComponent(String(id));
    content.innerHTML = messages.map((message) => {
      const who = message.sender === 'store'
        ? `المتجر ${data.storeName || ''}`
        : `الزبون ${data.customerName || ''}`;
      const src = message.imageId
        ? `/admin/stores/orders/${safeId}/chat/images/${encodeURIComponent(String(message.imageId))}`
        : '';
      const image = src
        ? `<a href="${src}" target="_blank" rel="noopener"><img class="order-chat-image" src="${src}" alt="صورة من المحادثة" loading="lazy"></a>`
        : '';
      return `<div class="order-offer-row order-chat-row ${message.sender === 'store' ? 'from-driver' : 'from-customer'}">
          <div class="line"><strong>${escapeHtml(who)}</strong><span class="muted">${escapeHtml(adminOrderDate(message.createdAt))}</span></div>
          ${message.text ? `<div class="line"><span>${escapeHtml(message.text)}</span></div>` : ''}
          ${image}
          ${chatRemovalHtml('storeOrder', id, message)}
        </div>`;
    }).join('');
  } catch (_) {
    content.innerHTML = '<p class="not-found">ما قدرنا نحمّل المحادثة.</p>';
  }
}

// ---- New store sign-ups ----
// The requests on screen, for the section asked on approval.
let storeRequestsShown = [];

// The section of a store being approved (the owner, 2026-12-17): the one it
// picked, changeable; without one, what it sells is shown and the team
// must pick one. Undefined when cancelled or impossible.
async function chooseStoreRequestSection(request) {
  let sections = [];
  try {
    const res = await adminFetch('/admin/stores/sections');
    if (!res.ok) throw new Error('sections');
    const list = await res.json();
    sections = Array.isArray(list) ? list : [];
  } catch (_) {
    adminAlert('ما قدرنا نحمّل أنواع المتاجر. جرّب كمان مرة.');
    return undefined;
  }
  if (sections.length === 0) {
    adminAlert('لسا ما في أنواع متاجر. ضيف نوع من صفحة «أنواع المتاجر»، ثم اقبل الطلب.');
    return undefined;
  }
  const what = request?.sectionNote ? `\nكتب المتجر أنه يبيع: «${request.sectionNote}»` : '';
  const options = [
    ...(request?.sectionId ? [] : [{ value: '', label: 'اختار نوع المتجر...' }]),
    ...sections.map((section) => ({
      value: section.id,
      label: section.active === false ? `${section.name} (مخفي)` : section.name,
    })),
  ];
  for (;;) {
    const chosen = await adminSelect(`نوع متجر «${request?.storeName || ''}» (يظهر فيه للزبائن):${what}`, options, request?.sectionId || '');
    if (chosen === null || chosen === undefined) return undefined;
    if (chosen) return chosen;
    adminAlert('اختار نوع المتجر قبل ما تقبله.');
  }
}

async function loadStoreRequests() {
  const container = document.getElementById('storeRequestsContent');
  try {
    const res = await adminFetch('/admin/stores/requests');
    const requests = await res.json();
    const list = Array.isArray(requests) ? requests : [];
    storeRequestsShown = list;
    refreshStoreRequestsBadge(list.length);
    if (!container) return;
    if (list.length === 0) {
      container.innerHTML = '<p data-presentation="p006">ما في طلبات تسجيل متاجر جديدة</p>';
      return;
    }
    const button = (action, id, tone, icon, label) => `<button class="action-btn ${tone}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${action}" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(id)}" data-presentation="p034"><i class="fas ${icon}"></i> ${label}</button>`;
    const rows = list.map((request) => `<tr>
        <td><strong>${escapeHtml(request.storeName)}</strong>${request.description ? `<br><small>${escapeHtml(request.description)}</small>` : ''}${banMatchNote(request.banMatch)}${request.returned ? returnedRequestNote(request.returned) : ''}</td>
        <td>${request.sectionName ? escapeHtml(request.sectionName) : '<strong>بدون نوع</strong>'}${request.sectionNote ? `<br><small>يبيع: ${escapeHtml(request.sectionNote)}</small>` : ''}</td>
        <td>${escapeHtml(request.ownerName)}<br><small dir="ltr">${escapeHtml(request.email)}</small>${emailConfirmNote(request)}</td>
        <td dir="ltr">${escapeHtml(request.phone)}</td>
        <td>${escapeHtml(request.governorate)}<br><small>${escapeHtml(request.area)}</small>${requestRepHtml(request.rep, request.deletedBefore)}</td>
        <td>${storeMapLink(request.location)}</td>
        ${timeCell(request.createdAt)}
        <td>${button('approveStoreRequest', request.id, 'success', 'fa-check', 'قبول')}${button('rejectStoreRequest', request.id, 'danger', 'fa-times', 'رفض')}</td>
      </tr>`).join('');
    container.innerHTML = `<div class="commissions-table-container">
      <h3>طلبات تسجيل المتاجر</h3>
      <table class="commissions-table">
        <thead><tr><th>المتجر</th><th>القسم</th><th>صاحب المتجر</th><th>هاتف المتجر</th><th>المحافظة والمنطقة</th><th>الموقع</th><th>وقت الطلب</th><th>شو بدك تعمل</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  } catch (_) {
    if (container) container.innerHTML = '<p data-presentation="p006">ما قدرنا نحمّل طلبات المتاجر</p>';
  }
}

// ---- «تغيير بيانات المتاجر» (the owner, 2026-12-17): a store cannot change
// its own details; it asks in its own words. «موافقة وتعديل» opens its edit
// window with the request on top (saving closes it and tells the store);
// «رفض» asks why and the store sees it. ----
async function loadStoreChanges() {
  const container = document.getElementById('storeChangesContent');
  try {
    const res = await adminFetch('/admin/stores/change-requests');
    const data = await res.json();
    const list = Array.isArray(data.requests) ? data.requests : [];
    refreshStoreChangesBadge(list.length);
    if (!container) return;
    if (list.length === 0) {
      container.innerHTML = '<p class="muted">ما في طلبات تغيير بيانات من المتاجر.</p>';
      return;
    }
    container.innerHTML = `<div class="store-change-list">${list.map((request) => `
      <article class="store-change-card">
        <header><strong>${quickAccountLink('store', request.storeId, request.storeName)}</strong> <small>ID ${escapeHtml(request.storePublicId || '')} · ${escapeHtml(formatDisplayDate(request.createdAt))}</small></header>
        <p class="store-change-message">${escapeHtml(request.message)}</p>
        <div class="acct-actions">
          ${accountActionButton('approveStoreChange', [request.storeId], 'موافقة وتعديل', 'pen-to-square', 'success')}
          ${accountActionButton('rejectStoreChange', [request.storeId, request.id], 'رفض', 'times', 'danger')}
          ${accountActionButton('openStoreChangeStore', [request.storeId], 'صفحة المتجر', 'store')}
        </div>
      </article>`).join('')}</div>`;
  } catch (_) {
    if (container) container.innerHTML = '<p class="muted">ما قدرنا نحمّل طلبات تغيير البيانات.</p>';
  }
}

async function refreshStoreChangesBadge(count) {
  const badge = document.getElementById('storeChangesBadge');
  if (!badge) return;
  let total = count;
  if (total === undefined) {
    if (!adminCan('stores.view')) return;
    try {
      const res = await adminFetch('/admin/stores/change-requests');
      const data = await res.json();
      total = Array.isArray(data.requests) ? data.requests.length : 0;
    } catch (_) {
      return;
    }
  }
  badge.textContent = total;
  setInlineDisplay(badge, total > 0);
}

/** The numbers beside the drivers' pages: names, licences, papers and what waits for review. */
async function refreshDriverWaitingBadges() {
  if (!adminCan('drivers.view')) return;
  try {
    const res = await adminFetch('/admin/drivers/waiting');
    const data = await res.json();
    if (!res.ok || !data.success) return;
    const reviews = data.reviews || 0;
    // The server's `papers` counts the reviews too, for a page open from before.
    for (const [id, count] of [['driverChangesBadge', data.changes], ['driverLicencesBadge', data.licences], ['driverPapersBadge', Math.max(0, (data.papers || 0) - reviews)], ['paperReviewsBadge', reviews]]) {
      const badge = document.getElementById(id);
      if (!badge) continue;
      badge.textContent = count;
      setInlineDisplay(badge, count > 0);
    }
  } catch (_) {
    // The numbers stay as they last came.
  }
}

/** «صفحة المتجر» from a request: the stores page, with its file open. */
function openStoreChangeStore(storeId) {
  navigateTo('stores');
  openStoreFile(storeId);
}

function approveStoreChange(storeId) {
  return openEditStore(storeId, 'request');
}

async function rejectStoreChange(storeId, requestId) {
  const answer = await adminPrompt('سبب رفض طلب تغيير البيانات (يصل للمتجر):', { ready: 'store-change' });
  if (answer === null || answer === undefined) return;
  const reason = String(answer).replace(/\s+/g, ' ').trim();
  if (reason.length < 3) {
    adminAlert('ما انرفض الطلب: اكتب السبب (3 أحرف على الأقل).');
    return;
  }
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(storeId)}/change-requests/${encodeURIComponent(requestId)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json().catch(() => ({}));
    adminAlert(data.success ? 'رُفض الطلب، ووصل للمتجر السبب.' : (data.message || 'ما قدرنا نرفض الطلب.'));
    loadStoreChanges();
    if (storeFileId === String(storeId)) openStoreFile(storeId);
  } catch (_) {
    adminAlert('صار خطأ');
  }
}

async function approveStoreRequest(id) {
  const request = storeRequestsShown.find((row) => String(row.id) === String(id));
  const sectionId = await chooseStoreRequestSection(request);
  if (!sectionId) return;
  if (!await adminConfirm('تقبل هالمتجر؟ صاحبه بيصير يقدر يدخل التطبيق كمتجر.')) return;
  try {
    const res = await adminFetch(`/admin/stores/requests/${encodeURIComponent(String(id))}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sectionId }),
    });
    const data = await res.json();
    if (data.success) loadStoreRequests();
    // Then a message to the owner, from the owner's phone (signup-message.js).
    if (data.success && data.contact) showSignupMessage(data.message, data.contact);
    else adminAlert(data.message || (data.success ? 'انقبل المتجر' : 'ما قدرنا نقبل المتجر'));
  } catch (_) {
    adminAlert('صار خطأ');
  }
}

// The reason a sign-up is refused: it reaches the person (signing in and
// email), so they know why and can sign up again. Ready reasons to pick, like
// the acceptance's ready texts (signup-message.js, the owner 2026-12-20).
async function askRejectionReason(what, role) {
  const answer = await askSignupRejection({ role, what });
  if (answer === null || answer === undefined) return null;
  return String(answer).replace(/\s+/g, ' ').trim();
}

async function rejectStoreRequest(id) {
  const reason = await askRejectionReason('طلب هذا المتجر', 'store');
  if (!reason) return;
  try {
    const res = await adminFetch(`/admin/stores/requests/${encodeURIComponent(String(id))}/reject`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json();
    if (data.success) loadStoreRequests();
    if (data.success && data.contact) showSignupMessage(data.message, data.contact);
    else adminAlert(data.message || (data.success ? 'انرفض الطلب' : 'ما قدرنا نرفض الطلب'));
  } catch (_) {
    adminAlert('صار خطأ');
  }
}

// ---- Pictures stores sent (the official store, owner 2026-12-15) ----
// Item pictures, logos and covers wait here, oldest first; customers see a
// picture only once it is approved. A refusal's reason reaches the store.
const STORE_IMAGE_KINDS = Object.freeze({ item: 'صورة صنف', logo: 'شعار المتجر', cover: 'صورة الغلاف' });

async function refreshStoreImagesBadge(count) {
  const badge = document.getElementById('storeImagesBadge');
  if (!badge) return;
  let total = count;
  if (total === undefined) {
    if (!adminCan('stores.view')) return;
    try {
      const res = await adminFetch('/admin/stores/image-reviews');
      const data = await res.json();
      total = Number(data.total) || 0;
    } catch (_) {
      return;
    }
  }
  badge.textContent = total;
  setInlineDisplay(badge, total > 0);
}

// Up to 3 pictures an item (the owner, 2026-12-20): which one it is.
const STORE_ITEM_IMAGE_SLOTS = Object.freeze(['الرئيسية', 'صورة 2', 'صورة 3']);

function storeImageWhat(image) {
  if (image.kind !== 'item') return STORE_IMAGE_KINDS[image.kind] || 'صورة';
  const slot = STORE_ITEM_IMAGE_SLOTS[Number(image.slot) || 0] || STORE_ITEM_IMAGE_SLOTS[0];
  return `${STORE_IMAGE_KINDS.item}: «${image.itemName || '—'}» · ${slot}`;
}

// Each store's pictures on their own (the owner, 2026-12-20): the page
// lists the stores; opening one shows only its pictures, with «قبول الكل».
let storeImagesStoreId = null;
// The open store's pictures as shown: «قبول الكل» approves exactly these.
let storeImagesShown = [];

function storeImagesCountText(count) {
  if (count === 1) return 'صورة وحدة';
  if (count === 2) return 'صورتين';
  return count <= 10 ? `${count} صور` : `${count} صورة`;
}

async function loadStoreImages() {
  if (storeImagesStoreId) {
    await loadStoreImagesOfStore(storeImagesStoreId);
    return;
  }
  const container = document.getElementById('storeImagesList');
  try {
    const res = await adminFetch('/admin/stores/image-reviews');
    const data = await res.json();
    if (!res.ok || data.success === false) throw new Error('image reviews');
    const stores = Array.isArray(data.stores) ? data.stores : [];
    refreshStoreImagesBadge(Number(data.total) || 0);
    if (!container || storeImagesStoreId) return;
    container.classList.remove('store-images-grid');
    if (stores.length === 0) {
      container.innerHTML = '<p data-presentation="p006">ما في صور بتستنى موافقتك</p>';
      return;
    }
    const cards = stores.map((store) => {
      const previews = (Array.isArray(store.previews) ? store.previews : [])
        .map((url) => `<img src="${escapeHtml(url)}" alt="" loading="lazy">`).join('');
      return `<button type="button" class="store-images-store" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="openStoreImages" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(store.storeId)}">
        <span class="store-images-previews" aria-hidden="true">${previews}</span>
        <span class="store-images-store-body">
          <strong>${escapeHtml(store.storeName || '—')}</strong>
          <span class="store-images-count">${escapeHtml(storeImagesCountText(store.count))} بتستنى</span>
          <small>أقدمها: ${escapeHtml(formatDisplayDateTime(store.oldestAt))}</small>
        </span>
        <span class="store-images-open"><i class="fas fa-chevron-left" aria-hidden="true"></i> افتح صوره</span>
      </button>`;
    }).join('');
    container.innerHTML = `<p class="store-images-hint">${escapeHtml(String(stores.length))} متجر عندهم صور بتستنى، الأقدم أولاً. افتح المتجر بتشوف صوره لحالها، وبتقدر تقبلهم كلهم مرة وحدة.</p>
      <div class="store-images-stores">${cards}</div>`;
  } catch (_) {
    if (container) container.innerHTML = '<p data-presentation="p006">ما قدرنا نحمّل الصور</p>';
  }
}

function openStoreImages(storeId) {
  storeImagesStoreId = String(storeId || '') || null;
  storeImagesShown = [];
  loadStoreImages();
}

function closeStoreImages() {
  storeImagesStoreId = null;
  storeImagesShown = [];
  loadStoreImages();
}

async function loadStoreImagesOfStore(storeId) {
  const container = document.getElementById('storeImagesList');
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(String(storeId))}/image-reviews`);
    const data = await res.json().catch(() => ({}));
    if (storeImagesStoreId !== storeId) return;
    if (res.status === 404) {
      closeStoreImages();
      return;
    }
    if (!res.ok || data.success === false) throw new Error('store image reviews');
    const list = Array.isArray(data.images) ? data.images : [];
    refreshStoreImagesBadge();
    // This store has nothing left: back to the stores.
    if (list.length === 0) {
      closeStoreImages();
      return;
    }
    storeImagesShown = list.map((image) => ({ kind: image.kind, itemId: image.itemId || null, pendingUrl: image.pendingUrl }));
    if (!container) return;
    const storeName = data.store?.name || list[0].storeName || '—';
    const approveAll = adminCan('stores.catalog')
      ? `<button type="button" class="action-btn success store-images-approve-all" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="approveAllStoreImages" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(storeId)}"><i class="fas fa-check-double" aria-hidden="true"></i> قبول الكل (${escapeHtml(String(list.length))})</button>`
      : '';
    const button = (action, image, tone, icon, label) => `<button type="button" class="action-btn ${tone}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${action}" data-admin-arg-count="4" data-admin-arg-1="${escapeHtml(image.storeId)}" data-admin-arg-2="${escapeHtml(image.kind)}" data-admin-arg-3="${escapeHtml(image.itemId || '')}" data-admin-arg-4="${escapeHtml(image.pendingUrl || '')}"><i class="fas ${icon}" aria-hidden="true"></i> ${label}</button>`;
    const header = `<div class="store-images-head">
        <button type="button" class="action-btn store-images-back" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="closeStoreImages" data-admin-arg-count="0"><i class="fas fa-arrow-right" aria-hidden="true"></i> كل المتاجر</button>
        <div class="store-images-title"><strong>${quickAccountLink('store', storeId, storeName)}</strong><span>${escapeHtml(storeImagesCountText(list.length))} بتستنى المراجعة</span></div>
        ${approveAll}
      </div>
      <p class="store-images-hint">شيّك عليهم، وإذا في وحدة مخالفة ارفضها لحالها، وبعدين «قبول الكل» بيقبل الباقي. صورة بعتها المتجر بعد ما فتحت الصفحة بتضل تستنى لحالها.</p>`;
    const cards = list.map((image) => {
      const what = escapeHtml(storeImageWhat(image));
      const current = image.currentUrl
        ? `<span class="store-image-current">تحلّ محل الصورة الحالية: <img class="ad-thumb" src="${escapeHtml(image.currentUrl)}" alt="الصورة الحالية" loading="lazy"></span>`
        : '';
      return `<article class="store-image-card" data-kind="${escapeHtml(image.kind)}">
        <a class="store-image-new" href="${escapeHtml(image.pendingUrl)}" target="_blank" rel="noopener noreferrer" title="فتح الصورة بحجمها"><img src="${escapeHtml(image.pendingUrl)}" alt="${what}" loading="lazy"></a>
        <div class="store-image-body">
          <strong>${what}</strong>
          <small>${escapeHtml(formatDisplayDateTime(image.at))}</small>
          ${current}
          <div class="store-image-actions">${button('approveStoreImage', image, 'success', 'fa-check', 'موافقة')}${button('rejectStoreImage', image, 'danger', 'fa-times', 'رفض')}</div>
        </div>
      </article>`;
    }).join('');
    container.classList.remove('store-images-grid');
    container.innerHTML = `${header}<div class="store-images-grid">${cards}</div>`;
  } catch (_) {
    if (container && storeImagesStoreId === storeId) {
      container.innerHTML = '<p data-presentation="p006">ما قدرنا نحمّل الصور</p>';
    }
  }
}

// «قبول الكل»: the open store's pictures, exactly as shown.
async function approveAllStoreImages(storeId) {
  if (String(storeId) !== storeImagesStoreId || storeImagesShown.length === 0) return;
  const seen = storeImagesShown.slice();
  const ok = await adminConfirm(`بدك تقبل ${storeImagesCountText(seen.length)} لهالمتجر مرة وحدة؟ بيظهروا للزبائن فوراً.`);
  if (!ok) return;
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(String(storeId))}/images/approve-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images: seen }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      adminAlert(data.message || 'ما قدرنا نقبل الصور');
    } else if (data.left > 0) {
      adminAlert(`انقبلت ${storeImagesCountText(data.approved)}. ${storeImagesCountText(data.left)} ما انقبلت لأنها تغيّرت أو حدا راجعها قبلك، شوفها من جديد.`);
    }
  } catch (_) {
    adminAlert('صار خطأ');
  }
  loadStoreImages();
}

async function reviewStoreImage(storeId, kind, itemId, pendingUrl, approve, reason) {
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(String(storeId))}/images/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // [pendingUrl]: exactly the picture shown (an item has up to 3).
      body: JSON.stringify({ kind, itemId: itemId || undefined, pendingUrl: pendingUrl || undefined, approve, reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      adminAlert(data.message || 'ما قدرنا نحفظ المراجعة');
    }
  } catch (_) {
    adminAlert('صار خطأ');
  }
  // Another member of the team may have reviewed it meanwhile.
  loadStoreImages();
}

async function approveStoreImage(storeId, kind, itemId, pendingUrl) {
  await reviewStoreImage(storeId, kind, itemId, pendingUrl, true);
}

async function rejectStoreImage(storeId, kind, itemId, pendingUrl) {
  const answer = await adminPrompt('سبب رفض الصورة (يصل إلى المتجر ليرفع صورة أخرى):', { ready: 'picture' });
  if (answer === null || answer === undefined) return;
  const reason = String(answer).replace(/\s+/g, ' ').trim();
  if (reason.length < 3) {
    adminAlert('ما انرفضت الصورة: اكتب السبب (3 أحرف على الأقل).');
    return;
  }
  await reviewStoreImage(storeId, kind, itemId, pendingUrl, false, reason);
}

// ---- «خصومات وعروض المتاجر» (the owner, 2026-12-17) ----
async function loadStoreDeals() {
  const container = document.getElementById('storeDealsList');
  if (!container) return;
  try {
    const res = await adminFetch('/admin/stores/deals');
    const data = await res.json();
    if (!res.ok || data.success === false) throw new Error('deals');
    const list = Array.isArray(data.deals) ? data.deals : [];
    if (list.length === 0) {
      container.innerHTML = '<p data-presentation="p006">ما في خصومات هلأ</p>';
      return;
    }
    container.innerHTML = list.map((deal) => {
      const picture = deal.imageUrl
        ? `<a class="store-image-new" href="${escapeHtml(deal.imageUrl)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(deal.imageUrl)}" alt="${escapeHtml(deal.itemName)}" loading="lazy"></a>`
        : '';
      return `<article class="store-image-card">
        ${picture}
        <div class="store-image-body">
          <strong>${escapeHtml(deal.itemName || '—')}</strong>
          <span>${quickAccountLink('store', deal.storeId, deal.storeName || '—')} · ${escapeHtml(deal.governorate || '')}</span>
          <span><b>${shekels(deal.price)}</b> بدل <s>${shekels(deal.listPrice)}</s> (خصم ${escapeHtml(String(deal.percent))}%)</span>
          <small>ينتهي ${escapeHtml(formatDisplayDateTime(deal.endsAt))}</small>
          <div class="store-image-actions"><button type="button" class="action-btn danger" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="removeStoreDeal" data-admin-arg-count="2" data-admin-arg-1="${escapeHtml(deal.storeId)}" data-admin-arg-2="${escapeHtml(deal.itemId)}"><i class="fas fa-times" aria-hidden="true"></i> إزالة العرض</button></div>
        </div>
      </article>`;
    }).join('');
  } catch (_) {
    container.innerHTML = '<p data-presentation="p006">ما قدرنا نحمّل العروض</p>';
  }
}

async function removeStoreDeal(storeId, itemId) {
  const answer = await adminPrompt('سبب إزالة العرض (يصل إلى المتجر):', { ready: 'deal-remove' });
  if (answer === null || answer === undefined) return;
  const reason = String(answer).replace(/\s+/g, ' ').trim();
  if (reason.length < 3) {
    adminAlert('ما انشال العرض: اكتب السبب (3 أحرف على الأقل).');
    return;
  }
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(String(storeId))}/catalog/items/${encodeURIComponent(String(itemId))}/deal`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) adminAlert(data.message || 'ما قدرنا نشيل العرض');
  } catch (_) {
    adminAlert('صار خطأ');
  }
  loadStoreDeals();
}

// ---- Sections of the تسوّق page ----
let storeSectionsCache = [];
// The add-item forms a section can give its stores (the owner, 2026-12-18).
let storeSectionKinds = [];

async function loadStoreSectionKinds() {
  if (storeSectionKinds.length) return;
  try {
    const res = await adminFetch('/admin/stores/section-kinds');
    const data = await res.json();
    storeSectionKinds = Array.isArray(data.kinds) ? data.kinds : [];
  } catch (_) {
    storeSectionKinds = [];
  }
  const select = document.getElementById('storeSectionKind');
  if (!select) return;
  for (const kind of storeSectionKinds) {
    const option = document.createElement('option');
    option.value = kind.id;
    option.textContent = kind.weight ? `${kind.label} (فيه بيع بالوزن)` : kind.label;
    select.appendChild(option);
  }
}

function storeSectionKindText(section) {
  const kind = storeSectionKinds.find((item) => item.id === section.kind);
  const label = kind ? kind.label : (section.kind || '—');
  return section.formKind ? label : `${label} (تلقائي)`;
}

function setStoreSectionMessage(message, type = '') {
  const element = document.getElementById('storeSectionMsg');
  if (!element) return;
  element.textContent = message || '';
  element.className = `settings-message full-width ${type}`.trim();
}

function resetStoreSectionForm() {
  const form = document.getElementById('storeSectionForm');
  if (!form) return;
  form.reset();
  form.dataset.editingId = '';
  document.getElementById('storeSectionActive').value = 'true';
  const kind = document.getElementById('storeSectionKind');
  if (kind) kind.value = '';
  setStoreSectionMessage('');
}

async function loadStoreSections() {
  const container = document.getElementById('storeSectionsList');
  if (!container) return;
  try {
    await loadStoreSectionKinds();
    const res = await adminFetch('/admin/stores/sections');
    const sections = await res.json();
    storeSectionsCache = Array.isArray(sections) ? sections : [];
    if (storeSectionsCache.length === 0) {
      container.innerHTML = '<p data-presentation="p006">لسا ما في أنواع. ضيف أول نوع (مثل: مطاعم) من فوق.</p>';
      return;
    }
    const button = (action, id, tone, icon, label) => `<button class="action-btn ${tone}" data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="${action}" data-admin-arg-count="1" data-admin-arg-1="${escapeHtml(id)}" data-presentation="p034"><i class="fas ${icon}"></i> ${label}</button>`;
    const rows = storeSectionsCache.map((section, index) => `<tr>
        <td>${storeSectionOrderHtml(section, index, storeSectionsCache.length)}</td>
        <td>${storeImageHtml(section.imageUrl, section.name)}<strong>${escapeHtml(section.name)}</strong></td>
        <td>${section.active ? '<span class="paid-badge">ظاهر</span>' : '<span class="unpaid-badge">مخفي</span>'}</td>
        <td>${escapeHtml(storeSectionKindText(section))}</td>
        <td>${escapeHtml(section.stores)}</td>
        <td>${escapeHtml(section.pending)}</td>
        <td>${button('editStoreSection', section.id, 'info', 'fa-pen', 'تعديل')}${button('deleteStoreSection', section.id, 'danger', 'fa-trash', 'حذف')}</td>
      </tr>`).join('');
    const backToArrow = keepStoreSectionArrow();
    container.innerHTML = `<h3>الأنواع الموجودة</h3>
      <p>هاد ترتيبها عند الزبون بصفحة «تسوّق»، وكل كبسة على سهم بتنحفظ فوراً. النوع اللي ما فيه متاجر بيضل بعد الأقسام اللي فيها متاجر.</p>
      <table class="commissions-table">
        <thead><tr><th>الترتيب</th><th>القسم</th><th>الحالة</th><th>شو خانات الصنف</th><th>المتاجر</th><th>متاجر بتستنى موافقتك</th><th>شو بدك تعمل</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
    backToArrow();
  } catch (_) {
    container.innerHTML = '<p data-presentation="p006">ما قدرنا نحمّل الأنواع. جرّب كمان مرة</p>';
  }
}

// The arrows of the order: js/store-section-order.js.
function moveStoreSection(id, way) { saveStoreSectionMove(id, way); }

function editStoreSection(id) {
  const section = storeSectionsCache.find((item) => item.id === String(id));
  const form = document.getElementById('storeSectionForm');
  if (!section || !form) return;
  form.dataset.editingId = section.id;
  document.getElementById('storeSectionName').value = section.name;
  document.getElementById('storeSectionImage').value = '';
  document.getElementById('storeSectionActive').value = section.active ? 'true' : 'false';
  const kind = document.getElementById('storeSectionKind');
  if (kind) kind.value = section.formKind || '';
  setStoreSectionMessage(`تعديل النوع: ${section.name}. إذا ما بدك تغيّر الصورة، اترك مكانها فاضي.`);
  form.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

async function deleteStoreSection(id) {
  const section = storeSectionsCache.find((item) => item.id === String(id));
  if (!await adminConfirm(`متأكد بدك تحذف هالنوع${section ? ` (${section.name})` : ''}؟`)) return;
  try {
    const res = await adminFetch(`/admin/stores/sections/${encodeURIComponent(String(id))}`, { method: 'DELETE' });
    const data = await res.json();
    adminAlert(data.message || (data.success ? 'انحذف النوع' : 'ما قدرنا نحذف النوع'));
    if (data.success) {
      if (document.getElementById('storeSectionForm')?.dataset.editingId === String(id)) resetStoreSectionForm();
      loadStoreSections();
    }
  } catch (_) {
    adminAlert('صار خطأ');
  }
}

async function saveStoreSection(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const editingId = form.dataset.editingId || '';
  const body = new FormData();
  body.append('name', document.getElementById('storeSectionName').value.trim());
  body.append('active', document.getElementById('storeSectionActive').value);
  const kind = document.getElementById('storeSectionKind');
  if (kind) body.append('formKind', kind.value);
  const image = document.getElementById('storeSectionImage').files[0];
  if (image) {
    if (image.size > 3 * 1024 * 1024) {
      setStoreSectionMessage('حجم الصورة أكبر من 3 ميغابايت', 'error');
      return;
    }
    body.append('image', image);
  }
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const res = await adminFetch(
      editingId ? `/admin/stores/sections/${encodeURIComponent(editingId)}` : '/admin/stores/sections',
      { method: editingId ? 'PUT' : 'POST', body },
    );
    const data = await res.json();
    if (data.success) {
      resetStoreSectionForm();
      setStoreSectionMessage(data.message, 'success');
      loadStoreSections();
    } else {
      setStoreSectionMessage(data.message || 'ما قدرنا نحفظ النوع', 'error');
    }
  } catch (_) {
    setStoreSectionMessage('ما قدرنا نحفظ النوع. جرّب كمان مرة', 'error');
  } finally {
    if (submit) submit.disabled = false;
  }
}

// Team notes on a file: add, count the characters, remove.
document.addEventListener('submit', (event) => {
  const form = event.target.closest?.('.acct-notes-form');
  if (!form) return;
  event.preventDefault();
  addAccountNote(form);
});
document.addEventListener('input', (event) => {
  if (event.target.classList?.contains('acct-notes-input')) updateAccountNoteCount(event.target);
});
// The notes archive loads when it is opened.
document.addEventListener('toggle', (event) => {
  const archive = event.target;
  if (!archive.classList?.contains('acct-notes-archive') || !archive.open) return;
  loadAccountNotesArchive(archive.closest('.acct-notes'));
}, true);
document.addEventListener('click', (event) => {
  const button = event.target.closest?.('[data-note-remove]');
  if (button) removeAccountNote(button);
  const lift = event.target.closest?.('[data-block-lift]');
  if (lift) liftAccountBlock(lift);
});
document.getElementById('storeSectionForm')?.addEventListener('submit', saveStoreSection);
document.getElementById('storeSectionCancel')?.addEventListener('click', resetStoreSectionForm);

// ================================================
// Live updates: the server sends admin_update { topics } whenever data
// changes; the page on screen (and the sidebar badges) reload at once.
// ================================================
const LIVE_PAGE_LOADERS = {
  home: () => { loadDashboardStats({ live: true }); loadFollowUp(); },
  dashboard: () => loadDashboardStats({ live: true }),
  orders: () => loadOrders(),
  drivers: () => loadDriversList(),
  users: () => loadUsersList(),
  commissions: () => loadCommissions(),
  'money-due': () => loadMoneyDue(),
  'money-account': () => window.refreshMoneyAccount?.(),
  'insurance-cases': () => loadInsuranceCasesPage(),
  'insurance-wallets': () => loadInsuranceWallets(),
  'pending-providers': () => loadPendingProviders(),
  'driver-reports': () => loadDriverReports(),
  'user-reports': () => loadUserReports(),
  'store-reports': () => loadStoreReports(),
  'deletion-requests': () => loadDeletionRequests(),
  'deleted-accounts': () => loadDeletedAccounts(),
  feedback: () => loadFeedback(),
  areas: () => loadAreas(),
  'support-chat': () => loadConversations(),
  'broadcast-drivers': () => loadBroadcastArchive('drivers'),
  'broadcast-users': () => loadBroadcastArchive('users'),
  'broadcast-stores': () => loadBroadcastArchive('stores'),
  stores: () => loadStoresList(),
  'store-requests': () => loadStoreRequests(),
  'store-changes': () => loadStoreChanges(),
  'driver-changes': () => loadDriverChanges(),
  'driver-licences': () => loadDriverLicences(),
  'stopped-accounts': () => loadStoppedAccounts(),
  'refused-signups': () => loadRefusedSignups(),
  'outside-drivers': () => loadOutsideDrivers(),
  'fake-places': () => loadFakePlaces(),
  'driver-papers': () => loadDriverPapers(),
  reps: () => window.refreshReps?.(),
  'driver-paper-reviews': () => loadPaperReviews(),
  'store-images': () => loadStoreImages(),
  'store-deals': () => loadStoreDeals(),
  'store-sections': () => loadStoreSections(),
  'store-orders': () => loadStoreOrders(),
  'store-billing': () => loadStoreBilling(),
  'app-update': () => loadAppUpdates(),
  ads: () => {
    const tracking = document.getElementById('adTrackingPanel');
    if (tracking && !tracking.hidden) loadAdStats();
    else loadAds();
  },
};

// Topics whose changes move the sidebar badges or the main counters.
const LIVE_BADGE_TOPICS = ['dashboard', 'pending-providers', 'store-requests', 'store-changes', 'driver-changes', 'driver-licences', 'driver-paper-reviews', 'store-images', 'driver-reports', 'user-reports', 'store-reports', 'deletion-requests', 'feedback'];

let liveTopics = new Set();
let liveConnectedBefore = false;
let liveRefreshTimer = null;

function setLiveStatus(connected) {
  const badge = document.getElementById('liveStatus');
  const text = document.getElementById('liveStatusText');
  if (!badge || !text) return;
  badge.classList.toggle('live-off', !connected);
  text.textContent = connected ? 'الأرقام بتتحدّث لحالها' : 'انقطع الاتصال، بنحاول نرجّعه…';
}

/** The pages on the screen: the door's, then the one in the window over it. */
function activePageKeys() {
  return [...document.querySelectorAll('.page-section.active-page')].map((page) => page.id.replace(/^page-/, ''));
}

function applyLiveTopics(topics) {
  const counts = LIVE_BADGE_TOPICS.some((topic) => topics.has(topic));
  if (counts) loadDashboardStats({ live: true });
  const open = activePageKeys();
  // A chat answered, solved or read by another employee: the support
  // number goes down too, not only up (support_message adds one at once).
  if (topics.has('support-chat') && !open.includes('support-chat')) loadConversations();
  // «بتستناك هلأ» follows every section it counts.
  if (open.includes('home') && (counts || topics.has('support-chat'))) loadFollowUp();
  open.forEach((page) => {
    if (page !== 'dashboard' && page !== 'home' && topics.has(page)) LIVE_PAGE_LOADERS[page]?.();
  });
  // The order window that is open (js/order-window.js).
  if (typeof orderWindowLive === 'function') orderWindowLive(topics);
  // The papers under review (js/paper-reviews.js).
  if (typeof paperReviewLive === 'function') paperReviewLive(topics);
  // A rep's window, or his invoice (js/reps.js).
  if (typeof repsLive === 'function') repsLive(topics);
}

/**
 * The sidebar badges and the bell, read again from the server (the owner,
 * 2026-12-22: «ما لازم اعمل تحديث عشان اشوف اشعارات»). Live notices move
 * them at once; this also catches what no database change announces (an
 * order turning «طوّلت» with time), a notice lost while the server
 * restarted, and a support count lowered by another employee.
 */
function refreshLiveBadges() {
  if (adminAccountRestricted()) return;
  loadDashboardStats({ live: true });
  if (!activePageKeys().includes('support-chat')) loadConversations();
}

// Every minute while the tab is in front. In the background the live notices
// (socket) still move the bell, the title and the sound; the reading every
// minute waits for the return to the tab, below (2026-12-23).
const LIVE_BADGES_EVERY_MS = 60 * 1000;
setInterval(() => {
  if (!document.hidden) refreshLiveBadges();
}, LIVE_BADGES_EVERY_MS);

// Back to the tab after a while away (another tab, the computer asleep):
// the badges and the page in front are read again at once.
const LIVE_AWAY_REFRESH_MS = 30 * 1000;
let liveHiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    liveHiddenAt = Date.now();
    return;
  }
  if (!liveHiddenAt || Date.now() - liveHiddenAt < LIVE_AWAY_REFRESH_MS) return;
  liveHiddenAt = 0;
  refreshLiveBadges();
  // The figures were read just now.
  activePageKeys().forEach((page) => {
    if (page === 'home') loadFollowUp();
    else if (page !== 'dashboard') LIVE_PAGE_LOADERS[page]?.();
  });
});

function onAdminUpdate(data) {
  const topics = Array.isArray(data?.topics) ? data.topics : [];
  topics.forEach((topic) => liveTopics.add(String(topic)));
  // Coalesce several updates arriving together into one refresh.
  clearTimeout(liveRefreshTimer);
  liveRefreshTimer = setTimeout(() => {
    const due = liveTopics;
    liveTopics = new Set();
    applyLiveTopics(due);
  }, 300);
}

// ================================================
// Presence: tells the server whether this tab is on screen and in use (for
// the owner's staff page, services/adminPresence.js). In use = touched in
// the last two minutes.
// ================================================
const PRESENCE_ACTIVE_MS = 2 * 60 * 1000;
let lastPresenceReport = '';

function reportPresence(force = false) {
  try {
    if (!supportSocket || !supportSocket.connected) return;
    const presence = {
      visible: document.visibilityState === 'visible',
      active: Date.now() - adminLastActivity() < PRESENCE_ACTIVE_MS,
    };
    const key = `${presence.visible}|${presence.active}`;
    if (!force && key === lastPresenceReport) return;
    lastPresenceReport = key;
    supportSocket.emit('admin_presence', presence);
  } catch (_) {
    // Presence is informative only.
  }
}

document.addEventListener('visibilitychange', () => reportPresence());
setInterval(() => reportPresence(), 15 * 1000);

// ================================================
// The owner: new staff activity (the badge on "سجل الحركات").
// ================================================
function setStaffActivityBadge(count) {
  const badge = document.getElementById('staffActivityBadge');
  if (!badge) return;
  const value = Math.max(0, Number(count) || 0);
  badge.textContent = String(value);
  setInlineDisplay(badge, value > 0);
}

async function loadStaffActivityBadge() {
  if (!adminAccount.isOwner || adminAccountRestricted()) {
    adminAlertsReady('staff');
    return;
  }
  try {
    const response = await adminFetch('/admin/staff/activity/unseen');
    if (response.ok) {
      const data = await response.json();
      setStaffActivityBadge(data.count);
    }
  } catch (_) {
    // The badge waits for the next update.
  }
  adminAlertsReady('staff');
}

/** The owner opened the log: everything up to now counts as seen. */
async function markStaffActivitySeen() {
  if (!adminAccount.isOwner) return;
  try {
    const response = await adminFetch('/admin/staff/activity/seen', { method: 'POST' });
    if (response.ok) setStaffActivityBadge(0);
  } catch (_) {
    // Stays as it was; the next visit tries again.
  }
}

// ================================================
// The owner: «طلبات الموظفين», requests for a sensitive action.
// ================================================
let staffRequestsFilter = 'pending';

function setStaffRequestsBadge(count) {
  const badge = document.getElementById('staffRequestsBadge');
  if (!badge) return;
  const value = Math.max(0, Number(count) || 0);
  const changed = badge.textContent !== String(value);
  badge.textContent = String(value);
  setInlineDisplay(badge, value > 0);
  // A request came or was decided: the staff cards (staff.js) show it too.
  if (changed) document.dispatchEvent(new CustomEvent('admin:staff-requests-changed'));
}

async function loadStaffRequestsBadge() {
  if (!adminAccount.isOwner || adminAccountRestricted()) return;
  try {
    const response = await adminFetch('/admin/staff-requests/count');
    if (response.ok) setStaffRequestsBadge((await response.json()).count);
  } catch (_) {
    // The badge waits for the next update.
  }
}

function staffRequestFileSize(bytes) {
  const size = Number(bytes) || 0;
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} ميغابايت`;
  if (size >= 1024) return `${Math.ceil(size / 1024)} كيلوبايت`;
  return `${size} بايت`;
}

/** The owner opens a request's attached files before deciding. */
function staffRequestFileLinks(request) {
  const files = (request.details?.files || []).filter((file) => file.id);
  if (!adminAccount.isOwner || !files.length || request.status !== 'pending') return '';
  const links = files.map((file) => `<a class="staff-btn" href="/admin/staff-requests/${encodeURIComponent(request.id)}/files/${encodeURIComponent(file.id)}" target="_blank" rel="noopener noreferrer"><i class="fas fa-paperclip" aria-hidden="true"></i> افتح ${escapeHtml(file.name)}</a>`).join(' ');
  return `<div class="staff-request-files"><strong>الملفات اللي معه (افتحها قبل ما تقرر):</strong> ${links}</div>`;
}

/** The facts of a request for a permission the staff member lacks. */
function permissionRequestFacts(request) {
  const details = request.details || {};
  const rows = [
    ['التاريخ والساعة', formatDisplayDateTime(request.createdAt)],
    ['يطلب', request.kind === 'view' ? 'يشوف (قراءة بس، 24 ساعة)' : (details.action || request.kindLabel)],
    request.byRule
      ? ['ليش بيستنى', 'إنت حاطه بقائمة «شو بده موافقتك»']
      : ['الإشي اللي مش مسموح إله', request.permissionLabel || request.permission],
  ];
  if (request.target?.label) rows.push(['على', request.target.label]);
  if (details.page) rows.push(['الصفحة', details.page]);
  // Everything the request sends, each field with its whole value.
  (details.fields || []).forEach((field) => rows.push([field.label, field.value]));
  (details.files || []).forEach((file) => {
    rows.push(['ملف معه', `${file.name} (${file.type}، ${staffRequestFileSize(file.size)})`]);
  });
  if (request.kind === 'action' && details.call?.path) {
    rows.push(['العنوان التقني', `${details.call.method || ''} ${details.call.path}`.trim()]);
  }
  if (request.kind === 'view' && request.status === 'approved' && request.approvedUntil) {
    rows.push(['بيقدر يشوفه لحد', formatDisplayDateTime(request.approvedUntil)]);
  }
  if (request.result?.message) {
    rows.push([request.status === 'failed' ? 'ليش ما زبط' : 'شو صار', request.result.message]);
  }
  // An action's fields are all listed above; a view says it in one line.
  if (request.kind !== 'action') rows.push(['بالتفصيل', request.summary]);
  return rows;
}

/** The facts of a request, one row each. */
// Who the request is about, by the kind of account the server names.
const STAFF_REQUEST_TARGETS = Object.freeze({ driver: 'السائق', store: 'المتجر', customer: 'الزبون', user: 'الزبون' });
// The details with a name of their own; any other one the server sends (a
// newer kind of request) is still shown to the owner before he decides.
const STAFF_REQUEST_DETAILS = Object.freeze({
  graceDays: ['كم يوم معه ليدفع الباقي', (value) => `${value} يوم`],
  payKind: ['الدفعة', (value) => (value === 'partial' ? 'جزء من اللي عليه' : 'كل اللي عليه')],
  payVia: ['كيف وصلت', (value) => (typeof PAY_VIA_LABELS === 'object' && PAY_VIA_LABELS[value]) || value],
  email: ['الإيميل', String],
  oldEmail: ['الإيميل الحالي', String],
  currentEmail: ['الإيميل الحالي', String],
  newEmail: ['الإيميل الجديد', String],
  phone: ['رقم الجوال', String],
  name: ['الاسم', String],
});
const STAFF_REQUEST_DETAILS_SHOWN = new Set(['mode', 'days', 'tell', 'from', 'to', 'amount', 'actionType', 'actionAt', 'note']);

function staffRequestMoreFacts(details) {
  return Object.entries(details)
    .filter(([key, value]) => !STAFF_REQUEST_DETAILS_SHOWN.has(key) && !/id$/i.test(key)
      && ['string', 'number', 'boolean'].includes(typeof value) && value !== '')
    .map(([key, value]) => {
      const [label, text] = STAFF_REQUEST_DETAILS[key] || [key, (raw) => (typeof raw === 'boolean' ? (raw ? 'نعم' : 'لا') : String(raw))];
      return [label, text(value)];
    });
}

function staffRequestFacts(request) {
  if (request.kind === 'action' || request.kind === 'view') return permissionRequestFacts(request);
  const details = request.details || {};
  // «من … إلى …» is money, except in a change of words (an email).
  const words = typeof details.to === 'string';
  const value = (raw) => (words ? String(raw || '—') : shekels(raw));
  const rows = [
    ['التاريخ والساعة', formatDisplayDateTime(request.createdAt)],
    ['يطلب', request.kindLabel || request.kind],
  ];
  if (request.target?.label) rows.push([STAFF_REQUEST_TARGETS[request.target.kind] || 'لمين', request.target.label]);
  if (['driverPostpone', 'storePostpone'].includes(request.kind)) {
    rows.push(['التأجيل', details.mode === 'cancel' ? 'إلغاء التأجيل' : `${details.days} يوم من يوم ما توافق`]);
  } else if (request.kind === 'customerRefund') {
    rows.push(['إشعار للزبون', details.mode === 'tell' ? 'بينبعتله' : 'ما بينبعت']);
  } else if (details.mode) {
    rows.push(['التعديل', details.mode === 'end' ? 'إنهاء الشهر المجاني اليوم' : `${details.mode === 'shorten' ? 'تقصير' : 'تمديد'} ${details.days} يوم`]);
    if (details.tell !== undefined) rows.push(['إشعار للمستخدم', details.tell ? 'بيوصله' : 'بدون إشعار']);
  }
  if (details.from !== undefined) rows.push([words ? 'الآن' : 'اللي عليه هلأ', value(details.from)]);
  if (details.to !== undefined) rows.push(['يريد أن يصبح', value(details.to)]);
  if (details.amount !== undefined) rows.push(['المبلغ', shekels(details.amount)]);
  if (details.actionType) {
    rows.push(['شو بده يتراجع عنه', `${details.actionType === 'payment' ? 'دفعة' : 'مسامحته باللي عليه'}${details.actionAt ? ` بتاريخ ${formatDisplayDateTime(details.actionAt)}` : ''}`]);
  }
  if (details.note) rows.push([request.kind === 'commissionPay' ? 'ملاحظة الدفعة' : 'ملاحظة التعديل', details.note]);
  staffRequestMoreFacts(details).forEach((fact) => rows.push(fact));
  if (request.summary) rows.push(['بالتفصيل', shekelSigns(request.summary)]);
  return rows;
}

// The card's colour by its state.
const STAFF_REQUEST_CLASSES = Object.freeze({
  pending: 'staff-request-pending',
  approved: 'staff-request-approved',
  used: 'staff-request-used',
  failed: 'staff-request-rejected',
  rejected: 'staff-request-rejected',
});

function staffRequestCard(request) {
  const facts = staffRequestFacts(request)
    .map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('');
  let decision = '';
  if (request.decidedAt) {
    const verb = { rejected: 'رفضه', failed: 'وافقت عليه، بس ما زبط' }[request.status]
      || (request.kind === 'action' && request.status === 'used' ? 'وافقت عليه، وصار' : 'وافق عليه');
    decision = `<p class="staff-request-decision">${escapeHtml(verb)} ${escapeHtml(request.decidedByName || 'المدير')} — ${escapeHtml(formatDisplayDateTime(request.decidedAt))}${request.decisionNote ? ` · ملاحظة المدير: ${escapeHtml(request.decisionNote)}` : ''}${request.usedAt && request.kind !== 'action' ? ` · عمله الموظف ${escapeHtml(formatDisplayDateTime(request.usedAt))}` : ''}</p>`;
  }
  const actions = request.status === 'pending'
    ? `<div class="staff-request-actions">${accountActionButton('approveStaffRequest', [request.id, request.kind, request.details?.upload ? '1' : ''], 'وافق على الطلب', 'check', 'activate')}${accountActionButton('rejectStaffRequest', [request.id], 'ارفض الطلب', 'xmark', 'danger')}</div>`
    : '';
  return `<article class="staff-request-card ${STAFF_REQUEST_CLASSES[request.status] || ''}">
    <header class="staff-request-head">
      <span class="staff-request-who"><i class="fas fa-user-tie" aria-hidden="true"></i> <strong>${escapeHtml(request.admin?.name || 'موظف')}</strong> <small dir="ltr">${escapeHtml(request.admin?.email || '')}</small></span>
      <span class="staff-request-status">${escapeHtml(request.statusLabel)}</span>
    </header>
    <dl class="staff-request-facts">${facts}</dl>
    ${staffRequestFileLinks(request)}
    <div class="staff-request-reason"><strong>ليش بده إياه (بكلامه):</strong><p>${escapeHtml(request.reason || 'ما كتب سبب.')}</p></div>
    ${decision}
    ${actions}
  </article>`;
}

async function loadStaffRequests() {
  const list = document.getElementById('staffRequestsList');
  if (!list || !adminAccount.isOwner) return;
  document.querySelectorAll('.staff-requests-filter').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.filter === staffRequestsFilter));
  });
  list.innerHTML = '<p class="loading">جاري التحميل...</p>';
  try {
    const res = await adminFetch(`/admin/staff-requests${staffRequestsFilter === 'pending' ? '?status=pending' : ''}`);
    const data = await res.json();
    if (!res.ok || !data.success) {
      list.innerHTML = `<p class="not-found">${escapeHtml(data.message || 'ما قدرنا نحمّل الطلبات.')}</p>`;
      return;
    }
    const requests = data.requests || [];
    if (staffRequestsFilter === 'pending') setStaffRequestsBadge(requests.length);
    list.innerHTML = requests.length
      ? requests.map(staffRequestCard).join('')
      : `<p class="follow-up-empty">${staffRequestsFilter === 'pending' ? 'ما في إشي بيستنى قرارك.' : 'لسا ما في طلبات.'}</p>`;
  } catch (_) {
    list.innerHTML = '<p class="not-found">ما قدرنا نحمّل الطلبات.</p>';
  }
}

// What approving does, by the kind of request.
function staffRequestApproveQuestion(kind, upload) {
  if (kind === 'action' && upload) return 'توافق؟ بيصير هلأ باسم الموظف، زي ما طلبه بالزبط ومع نفس الملفات.';
  if (kind === 'action') return 'توافق؟ بيصير هلأ باسم الموظف، زي ما طلبه بالزبط.';
  if (kind === 'view') return 'توافق؟ بيقدر يشوفه 24 ساعة، قراءة بس وبدون ما يغيّر إشي.';
  return 'توافق؟ بيقدر يعمل هالإشي بالزبط مرة وحدة خلال 24 ساعة.';
}

async function decideStaffRequest(id, approve, kind = '', upload = '') {
  let note = '';
  if (approve) {
    if (!await adminConfirm(staffRequestApproveQuestion(kind, upload === '1'))) return;
  } else {
    const answer = await adminPrompt('رفض الطلب. اكتبله ليش (إذا بدك):', { multiline: true });
    if (answer === null) return;
    note = String(answer).trim();
  }
  try {
    const res = await adminFetch(`/admin/staff-requests/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) adminAlert(data.message || 'ما قدرنا نحفظ القرار.');
    else if (!approve) adminAlert('انرفض الطلب، وبيوصل الموظف خبر.');
    else if (data.request?.status === 'used' && data.request.kind === 'action') {
      adminAlert(`وافقت، وصار.${data.request.result?.message ? `\n${data.request.result.message}` : ''}`);
    } else if (data.request?.status === 'failed') {
      adminAlert(`وافقت، بس ما زبط يصير:\n${data.request.result?.message || ''}`);
    } else if (data.request?.kind === 'view') {
      adminAlert('وافقت. بيقدر يشوفه 24 ساعة.');
    } else adminAlert('وافقت. بيقدر يعمله مرة وحدة خلال 24 ساعة.');
  } catch (_) {
    adminAlert('انقطع الاتصال وما انحفظ قرارك. جرّب كمان مرة.');
  }
  loadStaffRequests();
  loadStaffRequestsBadge();
}

function approveStaffRequest(id, kind = '', upload = '') {
  return decideStaffRequest(id, true, kind, upload);
}

function rejectStaffRequest(id) {
  return decideStaffRequest(id, false);
}

document.querySelectorAll('.staff-requests-filter').forEach((button) => {
  button.addEventListener('click', () => {
    staffRequestsFilter = button.dataset.filter === 'all' ? 'all' : 'pending';
    loadStaffRequests();
  });
});

let staffRequestsTimer = null;
function onStaffRequests(data) {
  // A new request: the owner hears it now (the phone gets its own alert).
  if (data?.created && adminAccount.isOwner && alertRings('staff-requests') && readAlertSettings().sound) playAlertSound();
  clearTimeout(staffRequestsTimer);
  staffRequestsTimer = setTimeout(() => {
    loadStaffRequestsBadge();
    if (document.getElementById('page-staff-requests')?.classList.contains('active-page')) loadStaffRequests();
    if (document.getElementById('page-home')?.classList.contains('active-page')) loadFollowUp();
  }, 500);
}

document.addEventListener('DOMContentLoaded', () => loadStaffRequestsBadge());

// ================================================
// A staff member: the owner's decision on their requests, as it comes
// (socket «staff_request_decided») and, for decisions made while they were
// away, on the next load. Remembered per browser.
// ================================================
const MY_DECISIONS_SEEN_KEY = 'swifora.admin.requestDecisionsSeen';

function myDecisionsSeenAt() {
  try {
    return Date.parse(localStorage.getItem(MY_DECISIONS_SEEN_KEY) || '') || 0;
  } catch (_) {
    return 0;
  }
}

function rememberMyDecisionsSeen(at) {
  try {
    if (Date.parse(at) > myDecisionsSeenAt()) localStorage.setItem(MY_DECISIONS_SEEN_KEY, new Date(at).toISOString());
  } catch (_) {
    // Shown again next time; nothing lost.
  }
}

/** The owner's decision on one request, in words. */
function myDecisionText(request) {
  const summary = request.summary || '';
  if (request.status === 'rejected') {
    return `المدير رفض طلبك:\n${summary}${request.decisionNote ? `\nملاحظة المدير: ${request.decisionNote}` : ''}`;
  }
  const note = request.decisionNote ? `\nملاحظة المدير: ${request.decisionNote}` : '';
  if (request.kind === 'action' && request.status === 'used') {
    return `المدير وافق على طلبك، وصار:\n${summary}${request.result?.message ? `\n${request.result.message}` : ''}${note}`;
  }
  if (request.status === 'failed') {
    return `المدير وافق على طلبك، بس ما زبط يصير:\n${summary}\n${request.result?.message || ''}${note}`;
  }
  if (request.kind === 'view') {
    return `المدير وافق على طلبك:\n${summary}\nبتقدر تشوفه 24 ساعة.${note}`;
  }
  if (request.status === 'used') return `المدير وافق على طلبك، وعملته:\n${summary}`;
  return `المدير وافق على طلبك:\n${summary}\nاعمله هلأ كمان مرة وبيزبط (مرة وحدة خلال 24 ساعة).${note}`;
}

async function showMyDecisions(requests) {
  const fresh = requests.filter((request) => request.decidedAt && Date.parse(request.decidedAt) > myDecisionsSeenAt()
    && request.status !== 'pending' && request.status !== 'cancelled');
  if (!fresh.length) return;
  fresh.forEach((request) => rememberMyDecisionsSeen(request.decidedAt));
  await adminAlert(fresh.map(myDecisionText).join('\n\n'));
  // A page the owner let this account see: the menus and the page need a reload.
  if (fresh.some((request) => request.kind === 'view' && request.status === 'approved')) location.reload();
}

async function checkMyDecisions() {
  if (adminAccount.isOwner || adminAccountRestricted()) return;
  try {
    const res = await adminFetch('/admin/staff-requests/mine');
    const data = await res.json();
    if (!res.ok || !data.success) return;
    // The first time on this browser: only what comes from now on.
    if (!myDecisionsSeenAt()) {
      rememberMyDecisionsSeen(new Date().toISOString());
      return;
    }
    showMyDecisions(data.requests || []);
  } catch (_) {
    // Checked again on the next load.
  }
}

function onMyRequestDecided(request) {
  if (adminAccount.isOwner || !request) return;
  showMyDecisions([request]);
}

document.addEventListener('DOMContentLoaded', () => checkMyDecisions());

let staffActivityTimer = null;
function onStaffActivity() {
  clearTimeout(staffActivityTimer);
  staffActivityTimer = setTimeout(() => {
    const open = document.getElementById('page-staff-activity')?.classList.contains('active-page');
    if (open && !document.hidden) {
      document.dispatchEvent(new CustomEvent('admin:staff-activity-new'));
    } else {
      loadStaffActivityBadge();
    }
    if (document.getElementById('page-home')?.classList.contains('active-page')) loadFollowUp();
  }, 800);
}

document.addEventListener('DOMContentLoaded', () => loadStaffActivityBadge());

function connectSupportSocket() {
  if (supportSocket) {
    if (!supportSocket.connected) supportSocket.connect();
    return;
  }

  supportSocket = io({ transports: ['websocket'], withCredentials: true });
  supportSocket.on('connect', () => {
    setLiveStatus(true);
    reportPresence(true);
    // After a reconnect, catch up on anything that changed meanwhile (the
    // first connection follows the page's own initial load).
    if (liveConnectedBefore) applyLiveTopics(new Set(Object.keys(LIVE_PAGE_LOADERS)));
    liveConnectedBefore = true;
  });
  supportSocket.on('disconnect', () => setLiveStatus(false));
  supportSocket.on('connect_error', () => setLiveStatus(false));
  supportSocket.on('admin_update', onAdminUpdate);
  // The owner changed this account's permissions: show the new menus.
  supportSocket.on('admin_permissions_changed', () => { location.reload(); });
  // The owner: staff activity and who is in the dashboard, live.
  supportSocket.on('staff_activity', onStaffActivity);
  supportSocket.on('staff_requests', onStaffRequests);
  // A staff member: the owner decided on one of their requests.
  supportSocket.on('staff_request_decided', onMyRequestDecided);
  supportSocket.on('admin_alert_wishes', (wishes) => {
    document.dispatchEvent(new CustomEvent('admin:alert-wishes', { detail: wishes }));
  });
  // The account's hours in the dashboard end soon, or are over (js/work-time.js).
  supportSocket.on('admin_work_time', (time) => {
    document.dispatchEvent(new CustomEvent('admin:work-time', { detail: time }));
  });
  supportSocket.on('staff_presence', (presence) => {
    document.dispatchEvent(new CustomEvent('admin:staff-presence', { detail: presence }));
  });
  supportSocket.on('support_message', (data) => {
    const badge = document.getElementById('chatBadge');
    if (badge) {
      const current = parseInt(badge.textContent || '0');
      badge.textContent = current + 1;
      setInlineDisplay(badge, true);
    }
    if (currentChatTarget && String(currentChatTarget.id) === String(data.userId)) {
      refreshLegacyChat();
    }
    if (document.getElementById('page-home')?.classList.contains('active-page')) loadFollowUp();
    if (document.getElementById('page-support-chat').classList.contains('active-page')) {
      loadConversations();
      if (activeChatUserId === data.userId && !chatLineShown(data._id)) {
        appendChatMessage('user', data.text, data.createdAt, null, { id: data._id, imageId: data.imageId, caption: data.caption });
        // The conversation is open in front of us: the user sees two blue ticks.
        markActiveChatSeen();
      }
    }
    if (typeof accountSupportLive === 'function') accountSupportLive({ ...data, sender: 'user' });
  });
  // A colleague (or this account elsewhere) answered: the line appears for
  // whoever has the conversation open (the owner, 2026-12-23).
  supportSocket.on('support_staff_reply', onSupportStaffReply);
  supportSocket.on('support_lock', (data) => {
    if (typeof onSupportLock === 'function') onSupportLock(data);
  });
  // The user opened the conversation in the app: our lines turn blue.
  supportSocket.on('support_read', (data) => {
    if (data?.sender === 'admin' && String(activeChatUserId) === String(data.userId)) {
      markChatTicksRead();
    }
  });
}

function onSupportStaffReply(data) {
  if (!data?.userId) return;
  const open = document.getElementById('page-support-chat')?.classList.contains('active-page');
  if (open && String(activeChatUserId) === String(data.userId) && !chatLineShown(data._id)) {
    appendChatMessage('admin', data.text, data.createdAt, data.signature || null, {
      kind: data.kind || null, id: data._id, imageId: data.imageId, caption: data.caption,
    });
  }
  // The list's last line follows too («تم الحل» takes the row away by itself).
  const row = data.kind ? null : conversations.find((item) => String(item.userId) === String(data.userId));
  if (row) {
    row.lastMessage = data.imageId ? `📷 ${data.caption || 'صورة'}` : data.text;
    row.lastTime = data.createdAt;
    if (open) renderConversations();
  }
  if (typeof accountSupportLive === 'function') accountSupportLive({ ...data, sender: 'admin' });
}

document.getElementById('conversationSearchInput')?.addEventListener('input', () => renderConversations());

async function loadConversations() {
  if (adminAccountRestricted() || !adminCan('chat.view')) {
    adminAlertsReady('chat');
    return;
  }
  try {
    const loadedAt = new Date().toISOString();
    const res = await adminFetch('/api/chat/admin/conversations');
    const list = await res.json();
    if (!res.ok || !Array.isArray(list)) throw new Error(`Conversations failed with HTTP ${res.status}`);
    conversations = list;
    conversationsLoadedAt = loadedAt;
    if (typeof rememberSupportLocks === 'function') rememberSupportLocks(list);
    renderConversations();
    updateSupportBadge();
    adminAlertsReady('chat');
  } catch (err) {
    adminAlertsReady('chat');
    console.error('Load conversations:', err);
    const container = document.getElementById('chatConversations');
    // Nothing loaded yet: say so, instead of loading for ever.
    if (container && !(conversations || []).length && supportChatView !== 'archive') {
      container.innerHTML = '<p class="chat-empty">ما قدرنا نحمّل المحادثات. حدّث الصفحة أو جرّب كمان شوي.</p>';
    }
  }
}

function updateSupportBadge() {
  const badge = document.getElementById('chatBadge');
  if (!badge) return;

  const total = (conversations || []).reduce(
    (sum, conversation) => sum + (conversation.unread || 0),
    0,
  );

  badge.textContent = String(total);
  setInlineDisplay(badge, total > 0);
}

function renderConversations() {
  updateResolveAllButton();
  if (supportChatView === 'archive') {
    renderArchivedConversations();
    return;
  }
  const container = document.getElementById('chatConversations');
  const status = document.getElementById('conversationSearchStatus');
  const query = document.getElementById('conversationSearchInput')?.value || '';

  if (!conversations || conversations.length === 0) {
    container.innerHTML = '<p data-presentation="p006">ما في محادثات هلأ</p>';
    if (status) status.textContent = '';
    return;
  }

  const shown = conversations.filter((conversation) => accountMatches({
    name: conversation.userName,
    publicId: conversation.userPublicId,
    email: conversation.userEmail,
    phones: conversation.userPhones,
  }, query));
  if (status) {
    status.textContent = query.trim()
      ? `${shown.length} من ${conversations.length} محادثة تطابق البحث.`
      : '';
  }

  container.innerHTML = '';
  if (shown.length === 0) {
    container.innerHTML = '<p data-presentation="p006">ما في محادثة تطابق البحث.</p>';
    return;
  }

  shown.forEach((conversation) => {
    const userId = String(conversation.userId || '');
    const userName = conversation.userName || 'Unknown';
    const initial = (userName || 'U')[0].toUpperCase();

    let role = 'مستخدم';
    if (conversation.userRole === 'provider') role = 'سائق';
    if (conversation.userRole === 'guest') role = 'زائر';
    if (conversation.userRole === 'store') role = 'متجر';

    const item = document.createElement('div');
    item.className =
      `conv-item ${activeChatUserId === userId ? 'active' : ''}`;

    const avatar = document.createElement('div');
    avatar.className = 'conv-avatar';
    avatar.textContent = initial;

    const info = document.createElement('div');
    info.className = 'conv-info';

    const name = document.createElement('div');
    name.className = 'conv-name';
    name.textContent = userName;

    const preview = document.createElement('div');
    preview.className = 'conv-preview';
    preview.textContent = conversation.lastMessage || '';

    info.appendChild(name);
    info.appendChild(preview);

    // Who is answering it now (support-lock.js).
    const lock = typeof supportLockOf === 'function' ? supportLockOf(userId) : null;
    if (lock) {
      const holder = document.createElement('div');
      holder.className = 'conv-lock';
      const lockIcon = document.createElement('i');
      lockIcon.className = 'fas fa-user-lock';
      lockIcon.setAttribute('aria-hidden', 'true');
      holder.append(lockIcon, supportLockIsMine(lock) ? ' معك' : ` مع ${lock.name || 'موظف ثاني'}`);
      info.appendChild(holder);
    }

    item.appendChild(avatar);
    item.appendChild(info);

    if ((conversation.unread || 0) > 0) {
      const badge = document.createElement('div');
      badge.className = 'conv-badge';
      badge.textContent = String(conversation.unread);
      item.appendChild(badge);
    }

    item.addEventListener('click', () => {
      openSupportChat(
        userId,
        userName,
        conversation.userPublicId || '',
        role,
      );
    });

    container.appendChild(item);
  });
}

async function openSupportChat(
  userId,
  userName,
  userPublicId,
  role,
) {
  activeChatUserId = userId;
  renderConversations();

  const windowEl = document.getElementById('chatWindow');
  const isPublicContact = userId.startsWith('contact:');

  windowEl.innerHTML = isPublicContact
    ? `
      <div class="chat-header">
        <i class="fas fa-user-circle"></i>
        <span id="chatHeaderIdentity"></span>
        <button id="resolveChatButton" data-presentation="p031" data-lock-box="${escapeHtml(userId)}">
          <i class="fas fa-check"></i> تم الحل
        </button>
      </div>
      <div class="chat-messages" id="chatMessagesArea">
        <p data-presentation="p006">جاري التحميل...</p>
      </div>
      <p class="guest-reply-note">
        زائر بدون حساب: ردّك بيوصله جوّا التطبيق بشاشة "التواصل مع الدعم"، وعلى إيميله إذا كتبه.
      </p>
      <div class="chat-lock" data-lock-of="${escapeHtml(userId)}" role="status" hidden></div>
      <div class="chat-input-area" data-lock-box="${escapeHtml(userId)}">
        ${adminCan('chat.send') ? '<button type="button" id="quickRepliesButton" class="quick-replies-button" aria-haspopup="dialog" aria-expanded="false" title="ردود جاهزة"><i class="fas fa-bolt" aria-hidden="true"></i><span>ردود جاهزة</span></button>' : ''}
        <input
          type="text"
          id="adminChatInput"
          placeholder="اكتب ردك للزائر..."
        >
        <button id="adminChatSendButton">
          <i class="fas fa-paper-plane"></i> إرسال
        </button>
      </div>
    `
    : `
      <div class="chat-header">
        <i class="fas fa-user-circle"></i>
        <span id="chatHeaderIdentity"></span>
        <button id="resolveChatButton" data-presentation="p031" data-lock-box="${escapeHtml(userId)}">
          <i class="fas fa-check"></i> تم الحل
        </button>
      </div>
      ${adminAccount.isOwner ? '<div class="chat-voice" id="chatVoice"></div>' : ''}
      <div class="chat-messages" id="chatMessagesArea">
        <p data-presentation="p006">جاري التحميل...</p>
      </div>
      <div class="chat-lock" data-lock-of="${escapeHtml(userId)}" role="status" hidden></div>
      <div class="chat-input-area" data-lock-box="${escapeHtml(userId)}">
        ${adminCan('chat.send') ? '<button type="button" id="quickRepliesButton" class="quick-replies-button" aria-haspopup="dialog" aria-expanded="false" title="ردود جاهزة"><i class="fas fa-bolt" aria-hidden="true"></i><span>ردود جاهزة</span></button>' : ''}
        ${adminCan('chat.send') ? supportPicturePickerHtml() : ''}
        <input
          type="text"
          id="adminChatInput"
          placeholder="اكتب ردك..."
        >
        <button id="adminChatSendButton">
          <i class="fas fa-paper-plane"></i> إرسال
        </button>
      </div>
    `;

  const identity =
    document.getElementById('chatHeaderIdentity');

  if (identity) {
    const publicIdText =
      userPublicId ? ` ID ${userPublicId}` : '';

    identity.textContent =
      `${userName}${publicIdText} (${role})`;
    // The name opens the account's file in a popup (the owner, 2026-12-18).
    const kind = { 'سائق': 'driver', 'مستخدم': 'user', 'متجر': 'store' }[role];
    if (kind && !isPublicContact && (userPublicId || userId)) {
      identity.innerHTML = `${quickAccountLink(kind, userPublicId || userId, userName)}${escapeHtml(publicIdText)} (${escapeHtml(role)})`;
    }
  }

  const resolveButton =
    document.getElementById('resolveChatButton');

  if (resolveButton) {
    resolveButton.addEventListener(
      'click',
      () => resolveChat(userId),
    );
  }

  {
    const input =
      document.getElementById('adminChatInput');

    const sendButton =
      document.getElementById('adminChatSendButton');

    if (input) {
      input.addEventListener('keypress', (event) => {
        if (event.key === 'Enter') {
          sendAdminReply();
        }
      });
    }

    if (sendButton) {
      sendButton.addEventListener(
        'click',
        () => sendAdminReply(),
      );
    }
  }

  // «باسم مين بترد» above the conversation, the owner only (support-voice.js).
  if (!isPublicContact && typeof window.renderSupportVoice === 'function') window.renderSupportVoice(userId);
  if (typeof drawSupportLocks === 'function') drawSupportLocks();
  loadChatMessages(userId);
}

// The whole conversation comes, with what was solved before (resolvedAt set).
// A solve from before «تم إنهاء المحادثة» existed (2026-12-21) has no end
// line: one is drawn after its last line, at the time it was solved.
function chatHistoryLines(messages) {
  const lines = [];
  (Array.isArray(messages) ? messages : []).forEach((m, i, all) => {
    lines.push(m);
    const next = all[i + 1];
    const solvedHere = m.resolvedAt && (!next || next.resolvedAt !== m.resolvedAt);
    if (solvedHere && m.kind !== 'end') {
      lines.push({ sender: 'admin', text: 'تم إنهاء المحادثة', createdAt: m.resolvedAt, kind: 'end' });
    }
  });
  return lines;
}

async function loadChatMessages(userId) {
  try {
    const res = await adminFetch(`/api/chat/admin/messages/${userId}`);
    const messages = await res.json();
    if (!res.ok || !Array.isArray(messages)) throw new Error(`Messages failed with HTTP ${res.status}`);
    // Another conversation was opened meanwhile: these lines are not its.
    if (activeChatUserId !== userId) return;
    const area = document.getElementById('chatMessagesArea');
    if (!area) return;
    area.innerHTML = '';
    chatHistoryLines(messages).forEach(m => appendChatMessage(m.sender, m.text, m.createdAt, m.signature, { read: m.read, kind: m.kind, id: m._id, imageId: m.imageId, caption: m.caption }));
    area.scrollTop = area.scrollHeight;

    const readRes = await adminFetch(
      `/api/chat/admin/messages/${userId}/read`,
      {
        method: 'POST',
      },
    );

    if (!readRes.ok) {
      console.error(
        `Mark-read failed with HTTP ${readRes.status}`,
      );
    } else {
      loadConversations();
    }
  } catch (err) {
    console.error(err);
    const area = document.getElementById('chatMessagesArea');
    // Only over «جاري التحميل», never over lines already shown.
    if (activeChatUserId === userId && area && !area.querySelector('.chat-msg, .chat-end')) {
      area.innerHTML = '<p class="chat-empty">ما قدرنا نحمّل المحادثة. افتحها كمان مرة.</p>';
    }
  }
}

// A user line came while their conversation is open: tell the server it was
// seen (their app turns its ticks blue). Only while the dashboard is in front
// of us; otherwise once it comes back.
let pendingSeenChat = null;
function markActiveChatSeen() {
  const userId = activeChatUserId;
  if (!userId || String(userId).startsWith('contact:')) return;
  if (document.visibilityState !== 'visible') {
    pendingSeenChat = userId;
    return;
  }
  pendingSeenChat = null;
  adminFetch(`/api/chat/admin/messages/${userId}/read`, { method: 'POST' })
    .then((res) => { if (res.ok) loadConversations(); })
    .catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && pendingSeenChat && pendingSeenChat === activeChatUserId) {
    markActiveChatSeen();
  }
});

// Ticks under our own (support) lines, like WhatsApp: one grey tick = it
// reached the user's conversation; two blue ticks = they saw it. Guests
// (contact:…) have no app to see it in, so their lines carry none.
function chatTicks(read) {
  const ticks = document.createElement('span');
  ticks.className = `chat-ticks${read ? ' read' : ''}`;
  ticks.textContent = read ? '✓✓' : '✓';
  ticks.title = read ? 'شافها' : 'وصلت ولسا ما شافها';
  ticks.setAttribute('aria-label', ticks.title);
  return ticks;
}

function markChatTicksRead() {
  document.querySelectorAll('#chatMessagesArea .chat-ticks:not(.read)').forEach((ticks) => {
    ticks.replaceWith(chatTicks(true));
  });
}

/**
 * The name on a support reply, as the app shows it: «سارة · موظفة دعم» (the
 * owner's choice) or «ملاك · فريق الدعم» (a staff account). '' for none.
 */
function supportSignatureText(signature) {
  if (!signature?.name || !signature?.title) return '';
  const title = signature.title === 'موظف' || signature.title === 'موظفة' ? `${signature.title} دعم` : signature.title;
  return `${signature.name} · ${title}`;
}

// [signature]: the name on a support line, as the app shows it
// (services/supportSignature.js). Every line shows its date and time.
// [kind] 'end': «تم إنهاء المحادثة», a grey line in the middle.
// [imageId], [caption]: its picture and what was written with it (the line's
// own text then is for an app that cannot show it; support-pictures.js).
// A copy mark on each support message, ours or theirs (the owner, 2026-12-21):
// it copies the whole text (copyable.js copies a .copy-mark's value).
function chatCopyMark(text) {
  const mark = document.createElement('span');
  mark.className = 'copy-mark chat-copy';
  mark.setAttribute('role', 'button');
  mark.setAttribute('tabindex', '0');
  mark.dataset.copyValue = String(text || '');
  mark.setAttribute('aria-label', 'نسخ الرسالة');
  mark.title = 'نسخ الرسالة';
  mark.innerHTML = '<i class="fas fa-copy" aria-hidden="true"></i>';
  return mark;
}

/** Whether the line [id] is already in the open conversation. */
function chatLineShown(id) {
  if (!id) return false;
  return [...(document.getElementById('chatMessagesArea')?.children || [])]
    .some((line) => line.dataset.messageId === String(id));
}

// The message that goes by itself outside support's hours, as the team sees it.
const SUPPORT_AUTO_NAME = 'رد لحاله · برّا الدوام';

function appendChatMessage(sender, text, time, signature = null, { read = false, kind = null, id = null, imageId = null, caption = '' } = {}) {
  const area = document.getElementById('chatMessagesArea');
  if (!area) return;
  const words = String((imageId ? caption : text) || '');

  if (kind === 'end') {
    const end = document.createElement('div');
    end.className = 'chat-end';
    const line = document.createElement('p');
    line.textContent = text || '';
    const when = document.createElement('small');
    when.textContent = time ? formatDisplayDateTime(time) : '';
    end.append(line, when);
    if (id) end.dataset.messageId = String(id);
    area.appendChild(end);
    area.scrollTop = area.scrollHeight;
    return;
  }

  const div = document.createElement('div');
  div.className = `chat-msg ${sender}`;
  // Sent by itself outside support's hours: nobody answered yet.
  if (kind === 'auto') {
    const sign = document.createElement('div');
    sign.className = 'chat-signature';
    sign.textContent = SUPPORT_AUTO_NAME;
    div.appendChild(sign);
  }
  if (id) div.dataset.messageId = String(id);

  if (signature?.name && signature?.title) {
    const sign = document.createElement('div');
    sign.className = 'chat-signature';
    sign.textContent = supportSignatureText(signature);
    div.appendChild(sign);
  }

  const body = document.createElement('div');
  body.className = 'chat-text';
  body.textContent = words;

  const timeEl = document.createElement('div');
  timeEl.className = 'chat-time';
  timeEl.textContent = time ? formatDisplayDateTime(time) : '';
  if (words.trim()) timeEl.prepend(chatCopyMark(words), ' ');
  if (sender === 'admin' && activeChatUserId && !String(activeChatUserId).startsWith('contact:')) {
    timeEl.append(' ', chatTicks(read === true));
  }

  if (words || !imageId) div.appendChild(body);
  if (imageId) {
    const picture = document.createElement('div');
    picture.innerHTML = supportPictureHtml({ imageId });
    div.appendChild(picture);
  }
  div.appendChild(timeEl);

  area.appendChild(div);
  area.scrollTop = area.scrollHeight;
}

// [presetText]: a ready reply sent as it is (quick-replies.js); otherwise
// what is typed in the box.
async function sendAdminReply(presetText = null) {
  const input =
    document.getElementById('adminChatInput');

  if (!input || !activeChatUserId) {
    return;
  }

  const preset = typeof presetText === 'string';
  const text = (preset ? presetText : input.value).trim();
  // A picture picked beside the box goes with what is typed, or alone; a
  // ready reply goes as it is.
  const pictureBox = preset ? null : input.parentElement;
  const picture = pictureBox ? pickedSupportPicture(pictureBox) : null;
  if (!text && !picture) return;
  // The conversation it was written in, whichever one is open afterwards.
  const userId = activeChatUserId;

  if (!preset) input.value = '';
  // Out of the picker while it goes: a second press does not send it twice.
  if (picture) setSupportPicture(pictureBox, picture, { sending: true });

  // Not sent: the text goes back to the box; or, when another conversation
  // is open by now or something new is typed there, it is in the message.
  const notSent = (why) => {
    const box = document.getElementById('adminChatInput');
    const back = Boolean(box) && activeChatUserId === userId && !box.value.trim();
    if (back) box.value = text;
    if (picture) setSupportPicture(pictureBox, picture);
    const kept = text ? (back ? '\nالنص رجع للمربع.' : `\nالنص اللي ما انبعت:\n${text}`) : '';
    adminAlert(`${why}${kept}${picture ? '\nوالصورة ما انبعتت.' : ''}`);
  };

  try {
    const res = await adminFetch(
      `/api/chat/admin/reply/${userId}`,
      picture ? supportReplyRequest({ text }, picture) : {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text }),
      },
    );

    // The saved line: its time, and the owner's name when set.
    const sent = await res.json().catch(() => ({}));
    if (!res.ok) {
      notSent(supportReplyRefused(userId, res.status, sent));
      return;
    }
    if (activeChatUserId === userId && !chatLineShown(sent._id)) {
      appendChatMessage(
        'admin',
        text,
        sent.createdAt || new Date().toISOString(),
        sent.signature || null,
        { id: sent._id, imageId: sent.imageId, caption: sent.caption },
      );
    }
    if (picture) setSupportPicture(pictureBox, null);
    loadConversations();
  } catch (err) {
    console.error(err);
    notSent('ما انبعت ردّك: ما في اتصال بالسيرفر. جرّب كمان مرة.');
  }
}

// ---- Support chat archive: resolved conversations, read only ----

function supportChatEmptyState() {
  return '<div class="chat-empty-state"><i class="fas fa-comments" data-presentation="p007"></i><p data-presentation="p008">اختر محادثة من القائمة لعرضها</p></div>';
}

function showSupportChatView(view) {
  supportChatView = view === 'archive' ? 'archive' : 'open';
  const archive = supportChatView === 'archive';
  const openTab = document.getElementById('supportTabOpen');
  const archiveTab = document.getElementById('supportTabArchive');
  openTab.classList.toggle('active', !archive);
  archiveTab.classList.toggle('active', archive);
  openTab.setAttribute('aria-selected', String(!archive));
  archiveTab.setAttribute('aria-selected', String(archive));
  document.getElementById('supportArchiveNote').hidden = !archive;
  activeChatUserId = null;
  activeArchiveKey = null;
  document.getElementById('chatWindow').innerHTML = supportChatEmptyState();
  if (archive) {
    loadArchivedConversations();
  } else {
    renderConversations();
  }
}

document.getElementById('supportTabOpen')?.addEventListener('click', () => showSupportChatView('open'));
document.getElementById('supportTabArchive')?.addEventListener('click', () => showSupportChatView('archive'));

async function loadArchivedConversations() {
  const container = document.getElementById('chatConversations');
  container.innerHTML = '<p data-presentation="p006">جاري التحميل...</p>';
  try {
    const res = await adminFetch('/api/chat/admin/archive');
    if (!res.ok) throw new Error(`Archive failed with HTTP ${res.status}`);
    archivedConversations = await res.json();
  } catch (err) {
    console.error('Load archive:', err);
    archivedConversations = null;
    if (supportChatView === 'archive') {
      container.innerHTML = '<p data-presentation="p006">ما قدرنا نحمّل المحادثات المنتهية. جرّب كمان مرة.</p>';
    }
    return;
  }
  if (supportChatView === 'archive') renderArchivedConversations();
}

function supportRoleLabel(role) {
  if (role === 'provider') return 'سائق';
  if (role === 'guest') return 'زائر';
  if (role === 'store') return 'متجر';
  return 'مستخدم';
}

function renderArchivedConversations() {
  const container = document.getElementById('chatConversations');
  const status = document.getElementById('conversationSearchStatus');
  const query = document.getElementById('conversationSearchInput')?.value || '';
  const list = archivedConversations || [];

  if (list.length === 0) {
    container.innerHTML = '<p data-presentation="p006">ما في محادثات منتهية.</p>';
    if (status) status.textContent = '';
    return;
  }

  const shown = list.filter((conversation) => accountMatches({
    name: conversation.userName,
    publicId: conversation.userPublicId,
    email: conversation.userEmail,
    phones: conversation.userPhones,
  }, query));
  if (status) {
    status.textContent = query.trim()
      ? `${shown.length} من ${list.length} محادثة منتهية بهالبحث.`
      : '';
  }

  container.innerHTML = '';
  if (shown.length === 0) {
    container.innerHTML = '<p data-presentation="p006">ما في محادثة منتهية بهالبحث.</p>';
    return;
  }

  shown.forEach((conversation) => {
    const key = String(conversation.key || '');
    const userName = conversation.userName || 'Unknown';

    const item = document.createElement('div');
    item.className = `conv-item ${activeArchiveKey === key ? 'active' : ''}`;

    const avatar = document.createElement('div');
    avatar.className = 'conv-avatar';
    avatar.textContent = (userName || 'U')[0].toUpperCase();

    const info = document.createElement('div');
    info.className = 'conv-info';

    const name = document.createElement('div');
    name.className = 'conv-name';
    name.textContent = `${userName} (${supportRoleLabel(conversation.userRole)})`;

    const preview = document.createElement('div');
    preview.className = 'conv-preview';
    preview.textContent = conversation.lastMessage || '';

    const meta = document.createElement('div');
    meta.className = 'archive-meta';
    meta.textContent = `حُلّت ${formatDisplayDateTime(conversation.resolvedAt)}`;

    info.appendChild(name);
    info.appendChild(preview);
    info.appendChild(meta);
    item.appendChild(avatar);
    item.appendChild(info);

    item.addEventListener('click', () => openArchivedConversation(conversation));
    container.appendChild(item);
  });
}

async function openArchivedConversation(conversation) {
  activeArchiveKey = String(conversation.key || '');
  renderArchivedConversations();

  const windowEl = document.getElementById('chatWindow');
  windowEl.innerHTML = `
    <div class="chat-header">
      <i class="fas fa-box-archive"></i>
      <span id="chatHeaderIdentity"></span>
    </div>
    <div class="chat-messages" id="chatMessagesArea">
      <p data-presentation="p006">جاري التحميل...</p>
    </div>
    <p class="archive-readonly-note" id="archiveReadonlyNote"></p>
  `;

  const publicIdText = conversation.userPublicId ? ` ID ${conversation.userPublicId}` : '';
  document.getElementById('chatHeaderIdentity').textContent =
    `${conversation.userName || 'Unknown'}${publicIdText} (${supportRoleLabel(conversation.userRole)})`;
  document.getElementById('archiveReadonlyNote').textContent = [
    `محادثة منتهية، للقراءة بس — انحلّت ${formatDisplayDateTime(conversation.resolvedAt)}`,
    conversation.expiresAt ? `بتنحذف لحالها يوم ${formatDisplayDate(conversation.expiresAt)}` : '',
  ].filter(Boolean).join(' — ');

  const key = activeArchiveKey;
  try {
    const res = await adminFetch(`/api/chat/admin/archive/${encodeURIComponent(key)}`);
    if (!res.ok) throw new Error(`Archive conversation failed with HTTP ${res.status}`);
    const messages = await res.json();
    if (activeArchiveKey !== key) return;
    const area = document.getElementById('chatMessagesArea');
    area.innerHTML = '';
    messages.forEach((m) => appendChatMessage(m.sender, m.text, m.createdAt, m.signature, { kind: m.kind, imageId: m.imageId, caption: m.caption }));
    area.scrollTop = area.scrollHeight;
  } catch (err) {
    console.error(err);
    if (activeArchiveKey !== key) return;
    const area = document.getElementById('chatMessagesArea');
    if (area) area.innerHTML = '<p data-presentation="p006">ما قدرنا نفتح المحادثة. ربما حُذفت بعد انتهاء مدة الحفظ.</p>';
  }
}

async function resolveChat(userId) {
  if (!adminCan('chat.resolve') && !adminCanAskOwner('chat.resolve')) {
    adminAlert(PERMISSION_DENIED_MESSAGE);
    return;
  }
  if (!await adminConfirm('خلصت هالمحادثة؟ بتنبعتله رسالة «تم إنهاء المحادثة» بآخر المحادثة، وبتنتقل لـ«المنتهية» وبتضل محفوظة سنة كاملة، ثم تُحذف تلقائياً. وبتضل ظاهرة بتطبيقه لحد ما يشوف الرد، وبعدها 24 ساعة ثم تختفي منه.')) return;
  try {
    const res = await adminFetch(`/api/chat/admin/resolve/${userId}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.code === 'CHAT_LOCKED' && typeof setSupportLock === 'function') setSupportLock(userId, data.lock);
      adminAlert(data.code === 'CHAT_LOCKED'
        ? `${data.lock?.text || 'موظف ثاني عم يحكي معه'}، وهو اللي بيحلّها. المحادثة لسا مفتوحة.`
        : `ما زبط، والمحادثة لسا مفتوحة. ${data.message || 'جرّب كمان مرة.'}`);
      return;
    }
    archivedConversations = null;
    loadConversations();
    // Another conversation was opened meanwhile: it stays in front of us.
    if (activeChatUserId !== userId) return;
    activeChatUserId = null;
    document.getElementById('chatWindow').innerHTML = '<div class="chat-empty-state"><i class="fas fa-check-circle" data-presentation="p033"></i><p data-presentation="p008">خلصت المحادثة، وانبعتله «تم إنهاء المحادثة»، وانتقلت المحادثة لـ«المنتهية» وبتضل سنة. بتضل عنده لحد ما يشوف الرد، وبعدها 24 ساعة ثم تختفي من تطبيقه.</p></div>';
  } catch (err) {
    console.error(err);
    adminAlert('ما زبط: ما في اتصال بالسيرفر. المحادثة لسا مفتوحة، جرّب كمان مرة.');
  }
}

// «تم الحل للكل» (the owner, 2026-12-21): above the open conversations, for
// whoever may solve them all (chat.resolveAll); every open one at once, each with «تم إنهاء
// المحادثة». One that gets a new line meanwhile stays open (the server).
function updateResolveAllButton() {
  const bulk = document.getElementById('supportBulk');
  if (!bulk) return;
  const count = (conversations || []).length;
  bulk.hidden = supportChatView === 'archive' || !count || !adminCan('chat.resolveAll');
  const label = document.getElementById('resolveAllChatsLabel');
  if (label) label.textContent = `تم الحل للكل (${count})`;
}

async function resolveAllChats() {
  const ids = (conversations || []).map((conversation) => conversation.userId);
  if (!ids.length || !adminCan('chat.resolveAll')) return;
  if (!await adminConfirm(`تخلّص كل المحادثات المفتوحة (${ids.length}) دفعة وحدة؟ كل واحد بتوصله «تم إنهاء المحادثة»، والمحادثات بتنتقل لـ«المنتهية» وبتضل محفوظة سنة. المحادثة اللي بتوصلها رسالة جديدة هلّق بتضل مفتوحة.`)) return;
  const button = document.getElementById('resolveAllChatsButton');
  if (button) button.disabled = true;
  try {
    const res = await adminFetch('/api/chat/admin/resolve-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, seenAt: conversationsLoadedAt || new Date().toISOString() }),
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      adminAlert(data.message || 'ما قدرنا نخلّص المحادثات. جرّب كمان مرة.');
      return;
    }
    activeChatUserId = null;
    archivedConversations = null;
    document.getElementById('chatWindow').innerHTML = supportChatEmptyState();
    adminAlert(data.message);
    await loadConversations();
  } catch (err) {
    console.error(err);
    adminAlert('ما قدرنا نخلّص المحادثات. جرّب كمان مرة.');
  } finally {
    if (button) button.disabled = false;
  }
}
document.getElementById('resolveAllChatsButton')?.addEventListener('click', () => resolveAllChats());

// Dates are shown as numbers everywhere: DD/MM/YYYY, plus HH:mm when the
// time matters. Values that are not dates (e.g. "غير محدد") are shown as is.
function toDisplayDateValue(value) {
  if (value instanceof Date) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day);
  }
  return new Date(value);
}

function escapeHtml(value) {
  return String(
    value ?? '',
  )
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ================================================
// 19. طلبات تسجيل السائقين
// ================================================
async function loadPendingProviders() {
  try {
    const res =
      await adminFetch(
        '/admin/drivers/pending',
      );

    const pending =
      await res.json();

    if (!res.ok || !Array.isArray(pending)) {
      throw new Error(`Pending drivers failed with HTTP ${res.status}`);
    }

    const badge =
      document.getElementById(
        'pendingBadge',
      );

    badge.textContent =
      pending.length;

    setInlineDisplay(
      badge,
      pending.length > 0,
    );

    if (pending.length === 0) {
      document
        .getElementById(
          'pendingProvidersContent',
        )
        .innerHTML =
          '<p data-presentation="p006">'
          + 'ما في طلبات تسجيل جديدة'
          + '</p>';

      return;
    }

    let rows = '';

    // An applicant's documents are asked for only when the team opens them
    // («مراجعة الوثائق»): the staff log says who really looked (2026-12-23).
    pending.forEach(
      (provider) => {
        const canApprove = true;
        const withPapers =
          provider.papers?.state === 'sent';

        const approveButton =
          canApprove
            ? (
                `<button class="action-btn success" `
                + `data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="approveProvider" `
                + `data-admin-arg-count="${withPapers ? 2 : 1}" `
                + `data-admin-arg-1="${escapeHtml(String(provider._id))}" `
                + (withPapers ? 'data-admin-arg-2="papers" ' : '')
                + `data-presentation="p034">`
                + `<i class="fas fa-check"></i> قبول`
                + `</button>`
              )
            : (
                `<button class="action-btn success" `
                + `type="button" disabled `
                + `title="لازم الرخصة تكون كاملة قبل ما تقبله، أو يكون مسجّل «بدون رخصة»" `
                + `data-presentation="p034">`
                + `<i class="fas fa-check"></i> قبول`
                + `</button>`
              );

        rows +=
          `<tr>`
          + `<td><strong>${escapeHtml(provider.fullName)}</strong>${banMatchNote(provider.banMatch)}${provider.returned ? returnedRequestNote(provider.returned) : ''}</td>`
          + `<td>${escapeHtml(provider.email)}${emailConfirmNote(provider)}</td>`
          + `<td>${escapeHtml(provider.phone)}</td>`
          + `<td>${escapeHtml(provider.governorate || 'مش محدد')}${requestRepHtml(provider.rep, provider.deletedBefore)}</td>`
          + `<td>${escapeHtml(provider.city || provider.area || 'مش محدد')}</td>`
          + `<td>${escapeHtml(formatDisplayDate(provider.createdAt))}</td>`
          + timeCell(provider.createdAt)
          + `<td>${signupPapersCell(provider)}</td>`
          + `<td>`
          + `<button class="action-btn info" `
          + `data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="viewPendingProviderDocuments" `
          + `data-admin-arg-count="2" `
          + `data-admin-arg-1="${escapeHtml(String(provider._id))}" `
          + `data-admin-arg-2="${escapeHtml(String(provider.fullName || ''))}" `
          + `data-presentation="p034">`
          + `<i class="fas fa-file-alt"></i> مراجعة الوثائق`
          + `</button>`
          + approveButton
          + `<button class="action-btn danger" `
          + `data-admin-capability="${escapeHtml(adminActionCapability || '')}" data-admin-action="rejectProvider" `
          + `data-admin-arg-count="1" `
          + `data-admin-arg-1="${escapeHtml(String(provider._id))}" `
          + `data-presentation="p034">`
          + `<i class="fas fa-times"></i> رفض`
          + `</button>`
          + `</td>`
          + `</tr>`;
      },
    );

    document
      .getElementById(
        'pendingProvidersContent',
      )
      .innerHTML =
        `<div class="commissions-table-container">`
        + `<h3>قائمة طلبات التسجيل</h3>`
        + `<table class="commissions-table">`
        + `<thead><tr>`
        + `<th>الاسم</th>`
        + `<th>الإيميل</th>`
        + `<th>الجوال</th>`
        + `<th>المحافظة</th>`
        + `<th>المدينة / القرية</th>`
        + `<th>تاريخ التسجيل</th>`
        + `<th>وقت التسجيل</th>`
        + `<th>المركبة والوثائق</th>`
        + `<th>شو بدك تعمل</th>`
        + `</tr></thead>`
        + `<tbody>${rows}</tbody>`
        + `</table>`
        + `</div>`;
  } catch (err) {
    console.error(
      'Error loading pending providers:',
      err,
    );
    const container =
      document.getElementById('pendingProvidersContent');
    if (container) {
      container.innerHTML =
        '<p class="chat-empty">ما قدرنا نحمّل طلبات التسجيل. حدّث الصفحة أو جرّب كمان شوي.</p>';
    }
  }
}

/** [papers]: his vehicle and its papers came with the request, and are accepted with it. */
async function approveProvider(id, papers = '') {
  try {
    const encodedId =
      encodeURIComponent(
        String(id),
      );

    // Papers never gate the approval: an app from before sends none
    // (services/signupPapers.js), and he sends them later from his own page.
    if (
      !await adminConfirm(
        papers
          ? 'تقبل هالسائق؟ القبول بيقبل مركبته ووثائقه اللي بعتها معه.'
          : 'تقبل هالسائق؟',
      )
    ) {
      return;
    }

    decidingSignupPapers(id, true);
    const res =
      await adminFetch(
        `/admin/drivers/pending/${encodedId}/approve`,
        {
          method: 'POST',
        },
      );

    const data =
      await res.json();

    if (data.success) {
      closeSignupPapers(id);
      loadPendingProviders();
      loadDashboardStats();
      // Then a message to the driver, from the owner's phone (signup-message.js).
      if (data.contact) showSignupMessage(data.message, data.contact);
      else adminAlert(data.message);
    } else if (res.status === 404) {
      signupDecidedBefore(id);
    } else {
      adminAlert(
        data.message
        || 'ما قدرنا نقبل السائق',
      );
    }
  } catch (_) {
    adminAlert('صار خطأ');
  } finally {
    decidingSignupPapers(id, false);
  }
}

/** A colleague accepted or refused the request while it was on this screen. */
function signupDecidedBefore(id) {
  if (!signupPapersGone(id)) adminAlert('زميلك قرّر بهالطلب قبلك، وما عاد بيستنى.');
  loadPendingProviders();
  loadDashboardStats();
}

async function rejectProvider(id) {
  const reason = await askRejectionReason('طلب هذا السائق', 'provider');
  if (!reason) return;
  decidingSignupPapers(id, true);
  try {
    const res = await adminFetch(`/admin/drivers/pending/${id}/reject`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json();
    if (data.success) {
      closeSignupPapers(id);
      loadPendingProviders();
      if (data.contact) showSignupMessage(data.message, data.contact);
      else adminAlert(data.message);
    } else if (res.status === 404) {
      signupDecidedBefore(id);
    } else {
      adminAlert(data.message);
    }
  } catch (err) { adminAlert('صار خطأ'); } finally {
    decidingSignupPapers(id, false);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  loadDashboardStats();
  loadCommissions();
  loadAreasForDropdown();
  initSupportChat();
});

let adminAreasByGovernorate = {};
// The Arabic name of each stored (English) village value, by its
// governorate: two governorates may have a village of the same name.
let adminAreaNatives = {};
// Where each governorate and village is, named the same way, and the edges a
// store's place must lie in (the server's; these until it answers).
let adminPlacePoints = {};
let adminPlaceBounds = { minLat: 31.0, maxLat: 32.8, minLng: 34.0, maxLng: 35.8 };

// Folds the spellings people type either way (أ/ا, ة/ه, ى/ي, no diacritics,
// no spaces or dashes), for the village search box above each list.
function normalizeAreaSearch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\s\-'`’ʼ_.,()/&]+/g, '');
}

// Shows only the villages matching the box and picks the first of them.
function filterAreaOptions(areaSelect, query) {
  const q = normalizeAreaSearch(query);
  let first = null;
  for (const option of areaSelect.options) {
    if (!option.value) continue;
    const match = !q
      || normalizeAreaSearch(option.textContent).includes(q)
      || normalizeAreaSearch(option.value).includes(q);
    option.hidden = !match;
    if (match && !first) first = option;
  }
  if (q) areaSelect.value = first ? first.value : '';
}

// Empties and shuts the search box of [areaSelect] (after a form reset).
function resetAreaSearch(areaSelect) {
  const search = document.getElementById(`${areaSelect.id}Search`);
  if (!search) return;
  search.value = '';
  search.disabled = areaSelect.disabled;
}

async function loadAreasForDropdown() {
  try {
    // With the owner's places and fixed names («القرى والمدن»); the file the
    // server ships when they cannot be read.
    let res = await adminFetch('/admin/places/catalog');
    if (!res.ok) res = await adminFetch('/data/areas.json');
    const data = await res.json();
    const states = Array.isArray(data.states) ? data.states : [];
    adminAreasByGovernorate = Object.fromEntries(
      states.map((state) => [
        state.name,
        Array.isArray(state.cities) ? state.cities : [],
      ]),
    );
    adminAreaNatives = {};
    adminPlacePoints = {};
    adminPlaceBounds = data.bounds || adminPlaceBounds;
    const keepPoint = (state, place, point) => {
      if (point) adminPlacePoints[`${state.name}|${place}`] = { lat: point[0], lng: point[1] };
    };
    for (const state of states) {
      (state.cities || []).forEach((city, i) => {
        if (state.natives && state.natives[i]) adminAreaNatives[`${state.name}|${city}`] = state.natives[i];
        keepPoint(state, city, state.points?.[i]);
      });
      keepPoint(state, state.name, state.point);
    }

    // The driver's form and the store's form.
    for (const [governorateId, areaId] of [['driverGovernorateSelect', 'driverAreaSelect'], ['storeGovernorateSelect', 'storeAreaSelect'], ['demoGovernorateSelect', 'demoAreaSelect']]) {
      fillGovernorateAndArea(document.getElementById(governorateId), document.getElementById(areaId));
    }
  } catch (_) {}
}

function fillGovernorateAndArea(governorateSelect, areaSelect) {
  if (!governorateSelect || !areaSelect) return;
  {
    const groups = {
      'الضفة الغربية': ['القدس','رام الله والبيرة','الخليل','نابلس','بيت لحم','أريحا','سلفيت','جنين','طولكرم','قلقيلية','طوباس'],
      'قطاع غزة': ['غزة','خان يونس','رفح','دير البلح','شمال غزة'],
      'الداخل المحتل': ['حيفا','عكا','الناصرة','يافا'],
    };

    governorateSelect.innerHTML = '<option value="">اختر المحافظة...</option>';
    for (const [groupLabel, groupAreas] of Object.entries(groups)) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = groupLabel;
      for (const name of groupAreas) {
        if (!adminAreasByGovernorate[name]) continue;
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        optgroup.appendChild(option);
      }
      governorateSelect.appendChild(optgroup);
    }

    const populateCities = () => {
      const governorate = governorateSelect.value;
      areaSelect.innerHTML = '<option value="">اختر القرية أو المدينة...</option>';

      if (!governorate) {
        areaSelect.disabled = true;
        resetAreaSearch(areaSelect);
        return;
      }

      areaSelect.disabled = false;
      const itself = document.createElement('option');
      itself.value = governorate;
      itself.textContent = `من ${governorate} نفسها`;
      areaSelect.appendChild(itself);

      const label = (city) => adminAreaNatives[`${governorate}|${city}`] || city;
      const cities = [...(adminAreasByGovernorate[governorate] || [])]
        .sort((a, b) => label(a).localeCompare(label(b), 'ar'));
      for (const city of cities) {
        const option = document.createElement('option');
        option.value = city;
        option.textContent = label(city);
        areaSelect.appendChild(option);
      }
      resetAreaSearch(areaSelect);
    };

    const search = document.getElementById(`${areaSelect.id}Search`);
    if (search && search.dataset.bound !== '1') {
      search.dataset.bound = '1';
      search.addEventListener('input', () => filterAreaOptions(areaSelect, search.value));
    }

    if (governorateSelect.dataset.changeBound !== '1') {
      governorateSelect.dataset.changeBound = '1';
      governorateSelect.addEventListener('change', populateCities);
    }

    governorateSelect.value = '';
    populateCities();
  }
}
