// The filters above the drivers, customers and stores lists (the owner,
// 2026-12-24), and the mark «مش عم توصله طلبات» in the drivers list. The
// server does the filtering (services/accountListFilters.js); every choice
// adds to the others, to the search and to the pages.
// Uses main.js: adminFetch, adminAlert, adminCanOpenPage, escapeHtml, navigateTo,
// formatDisplayDateTime, ensureAdminAreasLoaded, adminAreasByGovernorate,
// adminAreaNatives, VEHICLE_TYPES, vehicleTypeLabel, and the three loaders.
const LIST_FILTER_STATE = [['active', 'شغّال'], ['frozen', 'مجمّد']];
const LIST_FILTER_VERIFIED = [['yes', 'موجودة'], ['no', 'مش موجودة']];
// name: the query's key; options: [value, words]; a function: read when opened.
const LIST_FILTERS = Object.freeze({
  drivers: {
    load: () => loadDriversList(1),
    search: true,
    waitingPage: 'pending-providers',
    fields: [
      { name: 'account', label: 'حالة الحساب', options: [...LIST_FILTER_STATE, ['waiting', 'بيستنّوا الموافقة']] },
      { name: 'availability', label: 'التوفر', options: [['available', 'متاح هلأ'], ['unavailable', 'مش متاح']] },
      { name: 'unreached', label: 'وصول الطلبات', options: [['yes', 'مش عم توصله طلبات']] },
      { name: 'licence', label: 'الرخصة', options: [['expired', 'خلصت'], ['soon', 'بتخلص خلال شهر'], ['unwritten', 'تاريخها مش مكتوب']] },
      { name: 'vehicle', label: 'نوع المركبة', options: () => [...VEHICLE_TYPES.map((type) => [type, vehicleTypeLabel(type)]), ['unset', 'مش محدد']] },
      { name: 'verified', label: 'العلامة الزرقا', options: LIST_FILTER_VERIFIED },
    ],
  },
  users: {
    load: () => loadUsersList(1),
    search: true,
    fields: [
      { name: 'account', label: 'حالة الحساب', options: [...LIST_FILTER_STATE, ['waiting', 'بيستنّى مراجعتنا']] },
      { name: 'verified', label: 'العلامة الزرقا', options: LIST_FILTER_VERIFIED },
      { name: 'joined', label: 'وقت التسجيل', options: [['month', 'جديد هالشهر']] },
    ],
  },
  stores: {
    load: () => loadStoresList(1),
    waitingPage: 'store-requests',
    fields: [
      { name: 'account', label: 'حالة الحساب', options: [...LIST_FILTER_STATE, ['waiting', 'بيستنّوا الموافقة']] },
      { name: 'section', label: 'نوع المتجر', options: storeSectionChoices },
    ],
  },
});
const listFiltersChosen = { drivers: {}, users: {}, stores: {} };

async function storeSectionChoices() {
  const res = await adminFetch('/admin/stores/sections');
  const data = await res.json();
  return data.map((section) => [section.id, section.name]);
}

const listFilterBox = (list) => document.querySelector(`[data-list-filters="${list}"]`);

/** The chosen filters as the list's query: "&governorate=…&licence=soon", or ''. */
function chosenListFilters(list) {
  return Object.entries(listFiltersChosen[list])
    .map(([name, value]) => `&${name}=${encodeURIComponent(value)}`).join('');
}

const listFilterCount = (list) => Object.keys(listFiltersChosen[list]).length;

/** After the list is read: how many match, and «شيل الفلترة» while anything is chosen. */
function showListFilterResult(list, total) {
  const box = listFilterBox(list);
  const count = listFilterCount(list);
  const result = box?.querySelector('[data-filter-result]');
  if (!result) return;
  result.textContent = count > 0 ? `طلع ${Number(total || 0).toLocaleString('en-US')}` : '';
  box.querySelector('[data-filter-clear]').hidden = count === 0;
  box.querySelector('[data-filter-count]').textContent = count > 0 ? `(${count})` : '';
}

const filterOptions = (options, all) => `<option value="">${escapeHtml(all)}</option>${options.map(([value, words]) => `<option value="${escapeHtml(value)}">${escapeHtml(words)}</option>`).join('')}`;
const filterField = (name, label, control) => `<label>${escapeHtml(label)}${control}</label>`;

/** The bar: closed to one button until it is needed, so a phone keeps its list. */
function drawListFilters(list) {
  const box = listFilterBox(list);
  const { fields, search } = LIST_FILTERS[list];
  if (!box) return;
  const select = (name, options = '', off = false) => `<select data-filter="${name}"${off ? ' disabled' : ''}>${options}</select>`;
  box.innerHTML = `<div class="list-filters-head">
      <button type="button" class="order-action-btn" data-help-part="accounts-filters" data-filter-toggle aria-expanded="false"><i class="fas fa-filter" aria-hidden="true"></i> فلترة <span data-filter-count></span></button>
      <button type="button" class="order-action-btn" data-filter-clear hidden><i class="fas fa-xmark" aria-hidden="true"></i> شيل الفلترة</button>
      <strong data-filter-result role="status"></strong>
    </div>
    <div class="list-filters-fields" hidden>
      ${search ? filterField('q', 'ابحث جوّا القائمة', '<input type="search" dir="auto" data-filter="q" maxlength="100" placeholder="اسم، ID، جوال، أو إيميل" autocomplete="off">') : ''}
      ${filterField('governorate', 'المحافظة', select('governorate', filterOptions([], 'الكل')))}
      ${filterField('area', 'القرية / المدينة', select('area', filterOptions([], 'الكل'), true))}
      ${fields.map(({ name, label, options }) => filterField(name, label, select(name, Array.isArray(options) ? filterOptions(options, 'الكل') : filterOptions([], 'الكل')))).join('')}
    </div>`;
}

/** The choices read when the bar opens: places, vehicle types, sections. */
async function fillListFilters(list) {
  const box = listFilterBox(list);
  if (box.dataset.filled) return;
  box.dataset.filled = 'yes';
  try {
    await ensureAdminAreasLoaded();
    const control = (name) => box.querySelector(`[data-filter="${name}"]`);
    control('governorate').innerHTML = filterOptions(Object.keys(adminAreasByGovernorate).sort().map((name) => [name, name]), 'الكل');
    for (const { name, options } of LIST_FILTERS[list].fields) {
      if (typeof options === 'function') control(name).innerHTML = filterOptions(await options(), 'الكل');
    }
  } catch (_) {
    // Asked again the next time the bar opens.
    delete box.dataset.filled;
  }
}

function fillAreaFilter(list) {
  const area = listFilterBox(list).querySelector('[data-filter="area"]');
  const governorate = listFiltersChosen[list].governorate || '';
  delete listFiltersChosen[list].area;
  const places = (adminAreasByGovernorate[governorate] || [])
    .map((place) => [place, adminAreaNatives[`${governorate}|${place}`] || place]);
  area.innerHTML = filterOptions(places, 'الكل');
  area.disabled = !governorate;
}

function chooseListFilter(list, control) {
  const name = control.dataset.filter;
  const value = control.value.trim();
  const { waitingPage, load } = LIST_FILTERS[list];
  // Who waits for approval has no account yet: they are on their own page.
  if (name === 'account' && value === 'waiting' && waitingPage) {
    control.value = listFiltersChosen[list].account || '';
    if (adminCanOpenPage(waitingPage)) navigateTo(waitingPage);
    else adminAlert('طلبات الانضمام مش مسموحة لحسابك.');
    return;
  }
  if (value) listFiltersChosen[list][name] = value;
  else delete listFiltersChosen[list][name];
  if (name === 'governorate') fillAreaFilter(list);
  load();
}

/** Nothing chosen any more; the list is read by whoever asked. */
function emptyListFilters(list) {
  listFiltersChosen[list] = {};
  listFilterBox(list).querySelectorAll('[data-filter]').forEach((control) => { control.value = ''; });
  fillAreaFilter(list);
}

/**
 * «مش عم توصله طلبات» with the reasons, and when he last used the app: the
 * server's words, by the rules the sending itself uses (services/driverReach.js).
 */
function driverReachHtml(driver) {
  const reasons = Array.isArray(driver.stopped) ? driver.stopped : [];
  const mark = reasons.length
    ? `<br><span class="unpaid-badge">مش عم توصله طلبات</span>${reasons.map((reason) => `<br><small>${escapeHtml(reason)}</small>`).join('')}`
    : '';
  return `${mark}<br><small>آخر مرة فتح التطبيق: ${escapeHtml(driver.lastSeenAt ? formatDisplayDateTime(driver.lastSeenAt) : 'ولا مرة')}</small>`;
}

Object.keys(LIST_FILTERS).forEach(drawListFilters);

document.addEventListener('click', (event) => {
  const box = event.target instanceof Element ? event.target.closest('[data-list-filters]') : null;
  if (!box) return;
  const list = box.dataset.listFilters;
  const toggle = event.target.closest('[data-filter-toggle]');
  if (toggle) {
    const fields = box.querySelector('.list-filters-fields');
    fields.hidden = !fields.hidden;
    toggle.setAttribute('aria-expanded', String(!fields.hidden));
    if (!fields.hidden) fillListFilters(list);
  } else if (event.target.closest('[data-filter-clear]')) {
    emptyListFilters(list);
    LIST_FILTERS[list].load();
  }
});
document.addEventListener('change', (event) => {
  const control = event.target instanceof Element ? event.target.closest('[data-list-filters] select[data-filter]') : null;
  if (control) chooseListFilter(control.closest('[data-list-filters]').dataset.listFilters, control);
});
let listFilterTyping = null;
document.addEventListener('input', (event) => {
  const control = event.target instanceof Element ? event.target.closest('[data-list-filters] input[data-filter]') : null;
  if (!control) return;
  clearTimeout(listFilterTyping);
  listFilterTyping = setTimeout(() => chooseListFilter(control.closest('[data-list-filters]').dataset.listFilters, control), 400);
});
