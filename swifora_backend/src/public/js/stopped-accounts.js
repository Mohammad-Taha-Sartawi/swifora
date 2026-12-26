// «المجمّدين والمحظورين» (the owner, 2026-12-24): every customer, driver and
// store that is stopped from something, in one list: who, which kind of stop,
// why, by whom and since when. A name opens its file.
// The server: GET /admin/stopped-accounts (services/stoppedAccounts.js).
// Uses main.js: adminFetch, adminCan, escapeHtml, formatDisplayDateTime,
// listPageToLoad, listPagePastEnd, rememberListPage; quick-access.js:
// quickAccountLink.
const STOPPED_ROLES = Object.freeze({
  customer: { many: 'الزبائن', one: 'زبون', file: 'user' },
  provider: { many: 'السائقين', one: 'سائق', file: 'driver' },
  store: { many: 'المتاجر', one: 'متجر', file: 'store' },
});
// Without «رؤية المبالغ» the server says 'held', never 'dues'.
const STOPPED_KINDS = Object.freeze({
  open: { name: 'تجميد مفتوح', tone: 'cancelled' },
  timed: { name: 'تجميد لأيام', tone: 'cancelled' },
  dues: { name: 'مجمّد لأنه ما دفع', tone: 'pending' },
  held: { name: 'موقوفة عنه الطلبات', tone: 'pending' },
  blocked: { name: 'رقمه أو تلفونه ممنوع', tone: 'cancelled' },
  partial: { name: 'ممنوع من إشي واحد', tone: 'offered' },
  licence: { name: 'رخصته خلصت', tone: 'pending' },
  papers: { name: 'ناقصه وثائق', tone: 'pending' },
});
const stoppedChosen = { role: '', kind: '', search: '' };
let stoppedAsked = 0;

function stoppedChip(field, value, label, count) {
  const active = stoppedChosen[field] === value;
  const number = count === undefined ? '' : ` <span class="status-chip-count">${escapeHtml(String(count))}</span>`;
  return `<button type="button" class="status-chip${active ? ' active' : ''}" data-stopped-field="${field}" data-stopped-value="${escapeHtml(value)}" aria-pressed="${active}">${escapeHtml(label)}${number}</button>`;
}

function stoppedKindText(row) {
  const { name } = STOPPED_KINDS[row.kind] || STOPPED_KINDS.open;
  if (row.kind === 'partial') return `ممنوع: ${row.what}`;
  return name;
}

function stoppedRowHtml(row) {
  const role = STOPPED_ROLES[row.role] || STOPPED_ROLES.customer;
  const tone = (STOPPED_KINDS[row.kind] || STOPPED_KINDS.open).tone;
  const who = row.fileId ? quickAccountLink(role.file, row.fileId, row.name || 'بدون اسم') : escapeHtml(row.name || 'حساب محذوف');
  const about = [role.one, row.publicId && `ID ${row.publicId}`].filter(Boolean).join(' · ');
  const ends = ['timed', 'partial'].includes(row.kind)
    ? (row.until ? `لحد ${formatDisplayDateTime(row.until)}` : 'مفتوح: لحد ما نرجّعه')
    : '';
  const blocks = (row.blocks || []).map((block) => `${block.kind === 'phone' ? 'رقم' : 'جهاز'} <bdi dir="ltr">${escapeHtml(block.label)}</bdi>`).join('، ');
  const since = [`من ${row.since ? formatDisplayDateTime(row.since) : 'وقت مش مسجّل'}`, row.by || 'مش مسجّل مين'].join(' · ');
  return `<div class="money-due-row"><div class="money-due-who">
      <strong>${who} <span class="order-status-badge ${tone}">${escapeHtml(stoppedKindText(row))}</span></strong>
      <small>${escapeHtml(about)}${row.phone ? ` · <bdi dir="ltr">${escapeHtml(row.phone)}</bdi>` : ''}</small>
      ${blocks ? `<span>${blocks}</span>` : ''}
      <span>${row.why ? `السبب: ${escapeHtml(row.why)}` : 'بدون سبب مكتوب'}</span>
      <small>${escapeHtml([since, ends].filter(Boolean).join(' · '))}</small>
    </div></div>`;
}

/** The pages under the list: open to whoever opened it, so without a permission of its own. */
function stoppedPagerHtml(data) {
  const { page, pages, total } = rememberListPage('stopped-accounts', data);
  if (pages <= 1) return '';
  const button = (target, label, disabled) => `<button type="button" class="list-pager-btn" data-stopped-page="${target}"${disabled ? ' disabled' : ''}>${label}</button>`;
  return `<nav class="list-pager" aria-label="صفحات القائمة">
    ${button(page - 1, 'السابق', page <= 1)}
    <span class="list-pager-info">صفحة ${escapeHtml(page)} من ${escapeHtml(pages)}<small>العدد الكلي: ${escapeHtml(total)}</small></span>
    ${button(page + 1, 'التالي', page >= pages)}
  </nav>`;
}

async function loadStoppedAccounts(page) {
  const list = document.getElementById('stoppedAccountsList');
  if (!list) return;
  stoppedAsked += 1;
  const mine = stoppedAsked;
  const query = new URLSearchParams({ page: String(listPageToLoad('stopped-accounts', page)) });
  Object.entries(stoppedChosen).forEach(([field, value]) => { if (value) query.set(field, value); });
  try {
    const res = await adminFetch(`/admin/stopped-accounts?${query}`);
    const data = await res.json().catch(() => ({}));
    if (mine !== stoppedAsked) return;
    if (!res.ok || !data.success) throw new Error(data.message);
    if (listPagePastEnd(data, data.rows)) {
      await loadStoppedAccounts(data.pages);
      return;
    }
    document.getElementById('stoppedRoles').innerHTML = data.roles.length > 1
      ? [stoppedChip('role', '', 'الكل'), ...data.roles.map((role) => stoppedChip('role', role, STOPPED_ROLES[role].many))].join('')
      : '';
    const hidden = adminCan('dashboard.money') ? 'held' : 'dues';
    document.getElementById('stoppedKinds').innerHTML = [
      stoppedChip('kind', '', 'كل الأنواع', data.counts.all),
      ...Object.entries(STOPPED_KINDS).filter(([kind]) => kind !== hidden)
        .map(([kind, { name }]) => stoppedChip('kind', kind, name, data.counts[kind] || 0)),
    ].join('');
    list.innerHTML = data.rows.length
      ? `<div class="money-due-list">${data.rows.map(stoppedRowHtml).join('')}</div>${stoppedPagerHtml(data)}`
      : '<p class="empty-state">ما في حدا هون.</p>';
  } catch (error) {
    if (mine !== stoppedAsked) return;
    list.innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'ما قدرنا نحمّل القائمة. جرّب كمان مرة.')}</p>`;
  }
}

document.addEventListener('admin:page-open', (event) => {
  if (event.detail?.page === 'stopped-accounts') loadStoppedAccounts();
});
document.getElementById('page-stopped-accounts')?.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-stopped-field]');
  const pager = event.target.closest('[data-stopped-page]');
  if (chip) stoppedChosen[chip.dataset.stoppedField] = chip.dataset.stoppedValue;
  if (chip || pager) loadStoppedAccounts(chip ? 1 : pager.dataset.stoppedPage);
});
document.getElementById('stoppedSearchForm')?.addEventListener('submit', (event) => {
  event.preventDefault();
  stoppedChosen.search = document.getElementById('stoppedSearch').value.trim();
  loadStoppedAccounts(1);
});
// Emptied with the box's own ×: the whole list again.
document.getElementById('stoppedSearch')?.addEventListener('input', (event) => {
  if (event.target.value || !stoppedChosen.search) return;
  stoppedChosen.search = '';
  loadStoppedAccounts(1);
});
