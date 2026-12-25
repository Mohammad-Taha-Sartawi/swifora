// The accounts' extra lists (the owner, 2026-12-24): one way for them all to
// load, search, filter and turn pages, each drawing its own rows.
// A page (id="page-<name>") has [data-list-rows], and may have
// form[data-list-search], [data-list-chips] and [data-list-summary].
// Its answer: { success, rows, page, pages, total, … }.
// Uses main.js: adminFetch, escapeHtml, listPageToLoad, listPagePastEnd,
// rememberListPage.

/** The buttons under a list: open to whoever opened it. */
function accountListPager(name, data) {
  const { page, pages, total } = rememberListPage(name, data);
  if (pages <= 1) return '';
  const button = (target, label, disabled) => `<button type="button" class="list-pager-btn" data-list-page="${target}"${disabled ? ' disabled' : ''}>${label}</button>`;
  return `<nav class="list-pager" aria-label="صفحات القائمة">
    ${button(page - 1, 'السابق', page <= 1)}
    <span class="list-pager-info">صفحة ${escapeHtml(page)} من ${escapeHtml(pages)}<small>العدد الكلي: ${escapeHtml(total)}</small></span>
    ${button(page + 1, 'التالي', page >= pages)}
  </nav>`;
}

/** A filter button of a list; [chosen]: what is filtered now. */
function accountListChip(chosen, field, value, label) {
  const active = (chosen[field] || '') === value;
  return `<button type="button" class="status-chip${active ? ' active' : ''}" data-list-filter="${escapeHtml(field)}" data-list-value="${escapeHtml(value)}" aria-pressed="${active}">${escapeHtml(label)}</button>`;
}

/**
 * Sets up the list page [name] read from [url]. [row](item): its HTML;
 * [empty]: said when there is nothing; [chips](data, chosen) and
 * [summary](data): HTML above the list; [refused](data): HTML for an answer
 * that is not a list, or '' for its own words. Returns load(page).
 */
function accountListPage({ name, url, row, empty, chips = null, summary = null, refused = null }) {
  const host = document.getElementById(`page-${name}`);
  if (!host) return () => {};
  const part = (key) => host.querySelector(`[data-list-${key}]`);
  const chosen = {};
  let asked = 0;

  async function load(page) {
    asked += 1;
    const mine = asked;
    const query = new URLSearchParams({ page: String(listPageToLoad(name, page)) });
    Object.entries(chosen).forEach(([field, value]) => { if (value) query.set(field, value); });
    const list = part('rows');
    try {
      const res = await adminFetch(`${url}?${query}`);
      const data = await res.json().catch(() => ({}));
      if (mine !== asked) return;
      if (!res.ok || !data.success) {
        const instead = refused?.(data);
        if (!instead) throw new Error(data.message);
        list.innerHTML = instead;
        return;
      }
      if (listPagePastEnd(data, data.rows)) {
        await load(data.pages);
        return;
      }
      if (chips) part('chips').innerHTML = chips(data, chosen);
      if (summary) part('summary').innerHTML = summary(data);
      list.innerHTML = data.rows.length
        ? `<div class="money-due-list">${data.rows.map(row).join('')}</div>${accountListPager(name, data)}`
        : `<p class="empty-state">${escapeHtml(chosen.search ? 'ما لقينا حدا بهالبحث.' : empty)}</p>`;
    } catch (error) {
      if (mine !== asked) return;
      list.innerHTML = `<p class="empty-state">${escapeHtml(error.message || 'ما قدرنا نحمّل القائمة. جرّب كمان مرة.')}</p>`;
    }
  }

  document.addEventListener('admin:page-open', (event) => {
    if (event.detail?.page === name) load();
  });
  host.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-list-filter]');
    const pager = event.target.closest('[data-list-page]');
    if (chip) chosen[chip.dataset.listFilter] = chip.dataset.listValue;
    if (chip || pager) load(chip ? 1 : pager.dataset.listPage);
  });
  const form = part('search');
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    chosen.search = form.querySelector('input').value.trim();
    load(1);
  });
  // Emptied with the box's own ×: the whole list again.
  form?.addEventListener('input', (event) => {
    if (event.target.value || !chosen.search) return;
    chosen.search = '';
    load(1);
  });
  return load;
}
