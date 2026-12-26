// «مين على نسخة قديمة», beside the app update: how many customers, drivers and
// stores are up to date, old or unknown, and the old ones by name; a name
// opens the account's file. The server: GET /admin/app-update/old-apps.
// Uses main.js: adminFetch, escapeHtml, formatDisplayDateTime,
// listPageToLoad, listPagePastEnd, listPagerHtml; quick-access.js opens
// data-open-account. main.js calls loadOldApps for the list's pages.
const OLD_APP_ROLES = Object.freeze({
  customer: { many: 'الزبائن', one: 'زبون', open: 'user' },
  provider: { many: 'السائقين', one: 'سائق', open: 'driver' },
  store: { many: 'المتاجر', one: 'متجر', open: 'store' },
});
const OLD_APP_PLATFORMS = Object.freeze({ android: 'أندرويد', ios: 'آيفون' });
let oldAppsRole = '';
let oldAppsAsked = 0;

function oldAppsCountsHtml(counts) {
  return Object.entries(OLD_APP_ROLES).map(([role, words]) => {
    const row = counts[role] || {};
    return `<div class="old-apps-count"><strong>${escapeHtml(words.many)}</strong>
      <span class="is-old">قديمة <b>${escapeHtml(String(row.old || 0))}</b></span>
      <span>جديدة <b>${escapeHtml(String(row.new || 0))}</b></span>
      <span>مش معروفة <b>${escapeHtml(String(row.unknown || 0))}</b></span></div>`;
  }).join('');
}

function oldAppsRowHtml(row) {
  const words = OLD_APP_ROLES[row.role] || OLD_APP_ROLES.customer;
  const build = row.build ? `نسخة ${row.build}` : 'نسخة قديمة بدون رقم';
  return `<div class="money-due-row"><div class="money-due-who">
      <strong><button type="button" class="qa-link" data-open-account="${escapeHtml(`${words.open}:${row.fileId}`)}" title="افتح الملف">${escapeHtml(row.name || 'بدون اسم')}</button></strong>
      <small>${escapeHtml(words.one)}${row.publicId ? ` · ID ${escapeHtml(row.publicId)}` : ''} · ${escapeHtml(OLD_APP_PLATFORMS[row.platform] || '')} · ${escapeHtml(build)}</small>
      <small>آخر مرة فتح التطبيق: ${escapeHtml(formatDisplayDateTime(row.lastSeen) || '—')}</small>
    </div></div>`;
}

async function loadOldApps(page) {
  const list = document.getElementById('oldAppsList');
  const counts = document.getElementById('oldAppsCounts');
  const hint = document.getElementById('oldAppsNewest');
  if (!list) return;
  oldAppsAsked += 1;
  const mine = oldAppsAsked;
  const query = new URLSearchParams({ page: String(listPageToLoad('old-apps', page)) });
  if (oldAppsRole) query.set('role', oldAppsRole);
  for (const platform of Object.keys(OLD_APP_PLATFORMS)) {
    const wanted = document.getElementById(`oldApps-${platform}`).value.trim();
    if (wanted) query.set(platform, wanted);
  }
  try {
    const response = await adminFetch(`/admin/app-update/old-apps?${query}`);
    const data = await response.json().catch(() => ({}));
    if (mine !== oldAppsAsked) return;
    if (!response.ok) throw new Error(data.message || '');
    if (listPagePastEnd(data, data.rows)) {
      await loadOldApps(data.pages);
      return;
    }
    hint.textContent = Object.entries(OLD_APP_PLATFORMS)
      .map(([platform, name]) => `${name}: ${data.builds[platform] || 'مش معروفة'}`)
      .join(' · ');
    counts.innerHTML = oldAppsCountsHtml(data.counts);
    const hidden = Object.keys(OLD_APP_ROLES).filter((role) => (!oldAppsRole || oldAppsRole === role) && !data.namesOf.includes(role));
    const hiddenNote = hidden.length
      ? `<p class="report-sub">أسماء ${escapeHtml(hidden.map((role) => OLD_APP_ROLES[role].many).join(' و'))} مش مسموحة لحسابك.</p>`
      : '';
    list.innerHTML = hiddenNote + (data.rows.length
      ? `<div class="money-due-list">${data.rows.map(oldAppsRowHtml).join('')}</div>${listPagerHtml('old-apps', data)}`
      : '<p class="empty-state">ما في حدا على نسخة قديمة هون.</p>');
  } catch (error) {
    if (mine !== oldAppsAsked) return;
    list.innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'ما قدرنا نحمّل. افتح الصفحة كمان مرة.')}</p>`;
  }
}

document.getElementById('oldAppsRoles')?.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-old-apps-role]');
  if (!chip) return;
  oldAppsRole = chip.dataset.oldAppsRole;
  document.querySelectorAll('[data-old-apps-role]').forEach((item) => {
    item.classList.toggle('active', item === chip);
    item.setAttribute('aria-pressed', String(item === chip));
  });
  loadOldApps(1);
});
document.getElementById('oldAppsForm')?.addEventListener('submit', (event) => {
  event.preventDefault();
  loadOldApps(1);
});
document.addEventListener('admin:page-open', (event) => {
  if (event.detail?.page === 'old-apps') loadOldApps();
});
