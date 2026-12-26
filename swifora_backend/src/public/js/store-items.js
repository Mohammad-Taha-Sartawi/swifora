// «أصناف المتجر» in the dashboard (the owner, 2026-12-24): a store's whole
// list in a popup, with a search and a filter when it is long; «نفد» or
// «متوفر» beside each item; pressing an item opens everything about it
// (pictures, description, choices and their prices, its offer); and the team
// adds, changes or deletes an item and its pictures for the store.
// The server: routes/adminStoreItems.js (every rule is the store's own).
// Each change is sent with the item's version: when the store changed it
// meanwhile the server refuses, and the list is read again.
// Opened by main.js openStoreItems. Uses main.js: adminFetch, adminAlert,
// adminConfirm, adminDialog, accountActionButton, approveStoreImage,
// rejectStoreImage, removeStoreDeal, escapeHtml, shekels,
// formatDisplayDateTime. A staff member without «stores.items» still presses
// the buttons: the server refuses and offers to ask the owner (adminFetch).

const STORE_ITEM_STATES = Object.freeze({
  available: ['متوفر', 'ok'],
  sold_out: ['نفد', 'warn'],
  hidden: ['مخفي', ''],
});
const STORE_ITEM_FILTERS = Object.freeze([
  ['all', 'الكل', () => true],
  ['sold_out', 'نفد', (item) => item.status === 'sold_out'],
  ['hidden', 'مخفي', (item) => item.status === 'hidden' || item.adminHidden],
  ['no_picture', 'بدون صورة', (item) => storeItemPictures(item).every((image) => !image.url)],
]);
// Fewer items than this are read at a glance: no search, no filter.
const STORE_ITEMS_LONG_LIST = 6;
const STORE_ITEM_PICTURE_TYPES = 'image/jpeg,image/png,image/webp';

// What the popups show: the store, its list as the server sent it, and the
// item that is open (its id).
const storeItemsView = { storeId: '', data: null, filter: 'all', query: '', openId: '' };
let storeItemsBusy = false;

// ---- Reading an item ----

/** An item's pictures in order, the main one first (no empty places). */
function storeItemPictures(item) {
  return [item.image, ...(item.moreImages || [])].filter((image) => image && (image.url || image.pendingUrl));
}

function storeItemsAll() {
  return (storeItemsView.data?.categories || []).flatMap((category) => category.items.map((item) => ({ ...item, categoryName: category.name })));
}

function storeItemById(id) {
  return storeItemsAll().find((item) => item.id === id) || null;
}

/** A name as it is searched: any alef, ة or ه, ى or ي, no marks. */
function storeItemSearchText(value) {
  return String(value || '').toLowerCase().replace(/[ً-ْـ]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
}

function storeItemUnit(item) {
  return item.sellBy === 'weight' ? 'للكيلو' : item.unit;
}

function storeItemPriceHtml(item) {
  const unit = storeItemUnit(item);
  const price = item.deal
    ? `<b>${shekels(item.deal.price)}</b> <s>${shekels(item.price)}</s>`
    : `<b>${shekels(item.price)}</b>`;
  return `<span class="store-item-price">${price}${unit ? ` <small>${escapeHtml(unit)}</small>` : ''}</span>`;
}

function storeItemStateHtml(item) {
  const [label, tone] = STORE_ITEM_STATES[item.status] || [item.status, ''];
  const chip = (text, kind) => `<span class="acct-chip"${kind ? ` data-tone="${kind}"` : ''}>${escapeHtml(text)}</span>`;
  return [
    chip(label, tone),
    item.adminHidden ? chip('أخفيناه عن الزبائن', 'bad') : '',
    item.deal ? chip(`عليه عرض ${item.deal.percent}%`, 'info') : '',
    storeItemPictures(item).some((image) => image.pendingUrl) ? chip('صورة بتستنى المراجعة', 'warn') : '',
  ].join('');
}

/** A button of these popups: [what] it does, to the open store's item [id]. */
function storeItemButton(what, id, label, icon, tone = '', extra = '') {
  return `<button type="button" class="action-btn${tone ? ` ${tone}` : ''}" data-store-item-do="${what}" data-item="${escapeHtml(id)}"${extra}><i class="fas fa-${icon}" aria-hidden="true"></i> ${escapeHtml(label)}</button>`;
}

/** «نفد» on an available item, «متوفر» on one that ran out. */
function storeItemStockButton(item) {
  if (item.status === 'hidden') return '';
  return item.status === 'sold_out'
    ? storeItemButton('stock', item.id, 'رجّعه متوفر', 'circle-check', '', ' data-status="available"')
    : storeItemButton('stock', item.id, 'نفد', 'ban', '', ' data-status="sold_out"');
}

/** Hiding an item that breaks the rules, or showing it again (main.js). */
function storeItemHideButton(item) {
  return item.adminHidden
    ? accountActionButton('showStoreItem', [storeItemsView.storeId, item.id], 'رجّعه للزبائن', 'eye')
    : accountActionButton('hideStoreItem', [storeItemsView.storeId, item.id], 'إخفاء', 'eye-slash');
}

// ---- The list ----

function storeItemRowHtml(item) {
  const picture = storeItemPictures(item).find((image) => image.url)?.url || '';
  return `<div class="store-item-row">
      <button type="button" class="store-item-open" data-store-item-do="open" data-item="${escapeHtml(item.id)}" title="افتح الصنف">
        <span class="store-item-thumb">${picture ? `<img src="${escapeHtml(picture)}" alt="" loading="lazy">` : '<i class="fas fa-image" aria-hidden="true"></i>'}</span>
        <span class="store-item-what"><strong>${escapeHtml(item.name)}</strong>${storeItemPriceHtml(item)}<span class="store-item-chips">${storeItemStateHtml(item)}</span></span>
      </button>
      <span class="store-item-buttons">${storeItemStockButton(item)}${storeItemHideButton(item)}</span>
    </div>`;
}

/** The sections with the items the search and the filter leave. */
function storeItemsShown() {
  const matches = (STORE_ITEM_FILTERS.find(([key]) => key === storeItemsView.filter) || STORE_ITEM_FILTERS[0])[2];
  const query = storeItemSearchText(storeItemsView.query);
  return (storeItemsView.data?.categories || [])
    .map((category) => ({
      name: category.name,
      items: category.items.filter((item) => matches(item) && (!query || storeItemSearchText(item.name).includes(query))),
    }))
    .filter((category) => category.items.length > 0);
}

function storeItemsListHtml() {
  if (!storeItemsAll().length) return '<p class="follow-up-empty">ما في أصناف عند هالمتجر. ضيف أول صنف من الزر فوق.</p>';
  const shown = storeItemsShown();
  if (!shown.length) return '<p class="follow-up-empty">ما في صنف بهالاسم أو بهالحالة.</p>';
  return shown.map((category) => `<h3 class="edit-part-title">${escapeHtml(category.name)} <small>${category.items.length}</small></h3>${category.items.map(storeItemRowHtml).join('')}`).join('');
}

function storeItemChipsHtml() {
  const items = storeItemsAll();
  return STORE_ITEM_FILTERS.map(([key, label, matches]) => {
    const active = storeItemsView.filter === key;
    return `<button type="button" class="status-chip${active ? ' active' : ''}" data-store-item-do="filter" data-filter="${key}" aria-pressed="${active}">${label} <span class="status-chip-count">${items.filter(matches).length}</span></button>`;
  }).join('');
}

/** A popup made here once, with its own close button (popup-close.js). */
function storeItemsPopup(id, label, body, boxClass) {
  let overlay = document.getElementById(id);
  if (overlay) return overlay;
  overlay = document.createElement('div');
  overlay.id = id;
  overlay.className = 'modal-overlay quick-popup store-items-popup';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', label);
  overlay.innerHTML = `<div class="modal-box ${boxClass}"><h2 class="quick-list-title"></h2>${body}<button type="button" class="modal-close-btn" data-quick-close-btn><i class="fas fa-times" aria-hidden="true"></i> إغلاق</button></div>`;
  overlay.querySelector('[data-quick-close-btn]').addEventListener('click', () => overlay.classList.remove('show'));
  document.body.append(overlay);
  return overlay;
}

function storeItemsListPopup() {
  return storeItemsPopup('storeItemsPopup', 'أصناف المتجر', `
      <p class="help-line" data-help-part="store-items">شو يعني متوفر، ونفد، ومخفي؟</p>
      <div class="store-items-tools" hidden>
        <button type="button" class="action-btn info" data-store-item-do="new"><i class="fas fa-plus" aria-hidden="true"></i> صنف جديد</button>
        <input type="search" class="store-items-search" maxlength="60" placeholder="ابحث عن صنف بالاسم" aria-label="ابحث عن صنف بالاسم">
      </div>
      <div class="status-chips store-items-chips" aria-label="تصفية الأصناف"></div>
      <div class="store-items-list" aria-live="polite"></div>`, 'quick-list-box');
}

function renderStoreItemsList() {
  const overlay = storeItemsListPopup();
  const isLong = storeItemsAll().length >= STORE_ITEMS_LONG_LIST;
  overlay.querySelector('.store-items-tools').hidden = false;
  overlay.querySelector('.store-items-search').hidden = !isLong;
  if (!isLong) {
    Object.assign(storeItemsView, { filter: 'all', query: '' });
    overlay.querySelector('.store-items-search').value = '';
  }
  overlay.querySelector('.store-items-chips').innerHTML = isLong ? storeItemChipsHtml() : '';
  overlay.querySelector('.store-items-list').innerHTML = storeItemsListHtml();
}

/** Reads the store's list again; false when it could not be read. */
async function reloadStoreItems() {
  const { storeId } = storeItemsView;
  const overlay = storeItemsListPopup();
  try {
    const res = await adminFetch(`/admin/stores/${encodeURIComponent(storeId)}/catalog`);
    const data = await res.json();
    if (!res.ok || !data.success) throw new Error(`Catalogue failed with HTTP ${res.status}`);
    // Another store was opened meanwhile.
    if (storeItemsView.storeId !== storeId) return false;
    storeItemsView.data = data;
  } catch (_) {
    if (storeItemsView.storeId !== storeId) return false;
    overlay.querySelector('.store-items-list').innerHTML = '<p class="dash-problem" role="alert">ما قدرنا نحمّل أصناف المتجر. جرّب كمان شوي.</p>';
    return false;
  }
  renderStoreItemsList();
  renderOpenStoreItem();
  return true;
}

/**
 * The list of a store ([name]: its name for the title). Called again without
 * a name after a change: only read again, what is open stays on top.
 */
async function showStoreItems(storeId, name) {
  const overlay = storeItemsListPopup();
  const shown = overlay.classList.contains('show');
  if (storeItemsView.storeId !== storeId || !shown) {
    Object.assign(storeItemsView, { storeId, data: null, filter: 'all', query: '', openId: '' });
    overlay.querySelector('.store-items-search').value = '';
    overlay.querySelector('.store-items-tools').hidden = true;
    overlay.querySelector('.store-items-chips').innerHTML = '';
    overlay.querySelector('.store-items-list').innerHTML = '<p class="quick-loading">جاري التحميل…</p>';
    overlay.querySelector('.quick-list-title').textContent = `أصناف ${name || 'المتجر'}`;
  }
  if (!shown) overlay.classList.add('show');
  else if (name) window.popupToTop?.(overlay);
  await reloadStoreItems();
}

// ---- One item ----

function storeItemPictureHtml(item, image, index) {
  const shown = image.url || image.pendingUrl;
  const review = image.pendingUrl
    ? `<div class="store-item-waiting"><small>${image.url ? 'المتجر بعت صورة بدالها، بتستنى المراجعة:' : 'بتستنى المراجعة، والزبائن لسا ما بيشوفوها'}</small>
        ${image.url ? `<button type="button" class="store-item-zoom small" data-store-item-do="zoom" data-url="${escapeHtml(image.pendingUrl)}" title="كبّر الصورة"><img src="${escapeHtml(image.pendingUrl)}" alt="الصورة الجديدة" loading="lazy"></button>` : ''}
        ${storeItemButton('approve', item.id, 'موافقة', 'check', 'success', ` data-url="${escapeHtml(image.pendingUrl)}"`)}${storeItemButton('reject', item.id, 'رفض', 'times', 'danger', ` data-url="${escapeHtml(image.pendingUrl)}"`)}</div>`
    : '';
  const team = image.url
    ? `${index > 0 ? storeItemButton('main', item.id, 'خليها الرئيسية', 'star', '', ` data-url="${escapeHtml(image.url)}"`) : ''}${storeItemButton('unpicture', item.id, 'حذف', 'trash', 'delete', ` data-url="${escapeHtml(image.url)}"`)}`
    : '';
  return `<figure class="store-item-picture">
      <button type="button" class="store-item-zoom" data-store-item-do="zoom" data-url="${escapeHtml(shown)}" title="كبّر الصورة"><img src="${escapeHtml(shown)}" alt="${escapeHtml(`${item.name}، صورة ${index + 1}`)}" loading="lazy"></button>
      ${index === 0 ? '<figcaption><span class="acct-chip" data-tone="info">الصورة الرئيسية</span></figcaption>' : ''}
      ${team}${review}
    </figure>`;
}

function storeItemPicturesHtml(item) {
  const pictures = storeItemPictures(item);
  const max = storeItemsView.data?.limits?.images || 3;
  const refused = [item.image, ...(item.moreImages || [])].map((image) => image?.rejectReason).filter(Boolean);
  const add = pictures.length < max
    ? `<label class="action-btn store-item-add-picture"><i class="fas fa-upload" aria-hidden="true"></i> ضيف صورة<input type="file" accept="${STORE_ITEM_PICTURE_TYPES}" data-store-item-picture="${escapeHtml(item.id)}" hidden></label><small>بتظهر للزبائن فوراً، بدون مراجعة. JPG أو PNG أو WebP لحد 3 ميغابايت.</small>`
    : `<small>للصنف ${max} صور على الأكثر. احذف وحدة إذا بدك تضيف غيرها.</small>`;
  return `<h3 class="edit-part-title" data-help-part="store-item-pictures">الصور <small>${pictures.length} من ${max}</small></h3>
    ${pictures.length ? `<div class="store-item-pictures">${pictures.map((image, index) => storeItemPictureHtml(item, image, index)).join('')}</div>` : '<p class="follow-up-empty">ما في صور لهالصنف.</p>'}
    ${refused.length ? `<p class="store-item-note">آخر صورة رفضناها للمتجر: ${escapeHtml(refused[0])}</p>` : ''}
    <div class="store-item-add">${add}</div>`;
}

function storeItemOptionsHtml(groups) {
  if (!groups.length) return '<p class="follow-up-empty">ما في خيارات لهالصنف.</p>';
  return groups.map((group) => `<div class="store-item-group">
      <strong>${escapeHtml(group.name)}</strong> <small>${group.max > 1 ? `الزبون بيختار لحد ${group.max}` : 'الزبون بيختار واحد'}</small>
      <ul>${group.options.map((option) => `<li><span>${escapeHtml(option.name)}</span><b>${option.price > 0 ? `+${shekels(option.price)}` : 'بدون زيادة'}</b></li>`).join('')}</ul>
    </div>`).join('');
}

function storeItemDetailsHtml(item) {
  const row = (label, html) => `<div class="row"><span class="label">${label}</span><span class="value">${html}</span></div>`;
  const deal = item.deal
    ? `${shekels(item.deal.price)} بدل ${shekels(item.deal.listPrice)} (خصم ${item.deal.percent}%)<br>لحد ${escapeHtml(formatDisplayDateTime(item.deal.endsAt))}`
    : 'ما عليه عرض';
  return `
    <div class="store-item-chips">${storeItemStateHtml(item)}</div>
    ${item.adminHidden && item.adminHiddenReason ? `<p class="store-item-note">سبب الإخفاء: ${escapeHtml(item.adminHiddenReason)}</p>` : ''}
    <div class="store-item-actions">
      ${storeItemButton('edit', item.id, 'تعديل', 'pen-to-square', 'info')}
      ${storeItemStockButton(item)}
      ${storeItemHideButton(item)}
      ${storeItemButton('delete', item.id, 'حذف الصنف', 'trash', 'delete')}
    </div>
    ${row('السعر', `${shekels(item.price)}${storeItemUnit(item) ? ` <small>${escapeHtml(storeItemUnit(item))}</small>` : ''}`)}
    ${row('العرض', deal)}
    ${item.deal ? `<div class="store-item-actions">${storeItemButton('undeal', item.id, 'إزالة العرض', 'times')}</div>` : ''}
    ${row('القسم', escapeHtml(item.categoryName))}
    ${row('الوصف', escapeHtml(item.description || '—'))}
    ${row('آخر تغيير', escapeHtml(item.updatedAt ? formatDisplayDateTime(item.updatedAt) : '—'))}
    ${storeItemPicturesHtml(item)}
    <h3 class="edit-part-title" data-help-part="store-item-options">الخيارات</h3>
    ${storeItemOptionsHtml(item.optionGroups || [])}`;
}

function storeItemPopup() {
  return storeItemsPopup('storeItemPopup', 'الصنف', '<div class="store-item-body"></div>', 'quick-order-box');
}

function openStoreItem(id) {
  const item = storeItemById(id);
  if (!item) return;
  storeItemsView.openId = id;
  const overlay = storeItemPopup();
  overlay.querySelector('.quick-list-title').textContent = item.name;
  overlay.querySelector('.store-item-body').innerHTML = storeItemDetailsHtml(item);
  if (overlay.classList.contains('show')) window.popupToTop?.(overlay);
  else overlay.classList.add('show');
}

/** The open item after the list was read again; closed when it is gone. */
function renderOpenStoreItem() {
  const overlay = document.getElementById('storeItemPopup');
  if (!overlay?.classList.contains('show')) return;
  const item = storeItemById(storeItemsView.openId);
  if (!item) { overlay.classList.remove('show'); return; }
  overlay.querySelector('.quick-list-title').textContent = item.name;
  overlay.querySelector('.store-item-body').innerHTML = storeItemDetailsHtml(item);
}

function zoomStoreItemPicture(url) {
  const overlay = storeItemsPopup('storeItemZoomPopup', 'صورة الصنف', '<img class="store-item-big" alt="صورة الصنف">', 'quick-list-box');
  overlay.querySelector('.quick-list-title').textContent = 'صورة الصنف';
  overlay.querySelector('.store-item-big').src = url;
  overlay.classList.add('show');
}

// ---- Changes ----

/**
 * One step at a time, from its press (its question too) until the list is
 * read again: another press meanwhile does nothing, and the buttons show
 * it. So a step the team said yes to is never dropped in silence.
 */
async function storeItemsStep(work) {
  if (storeItemsBusy) return;
  const show = (busy) => {
    storeItemsBusy = busy;
    document.body.classList.toggle('store-items-busy', busy);
  };
  show(true);
  try {
    await work();
  } finally {
    show(false);
  }
}

/** Sends one change; the server's answer. */
async function sendStoreItem(path, method, body) {
  try {
    const isForm = body instanceof FormData;
    const res = await adminFetch(`/admin/store-items/${encodeURIComponent(storeItemsView.storeId)}${path}`, {
      method,
      ...(isForm ? {} : { headers: { 'Content-Type': 'application/json' } }),
      body: isForm ? body : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) return { ok: true, ...data };
    return { ok: false, code: data.code || '', message: data.message || 'ما زبط التغيير. جرّب كمان مرة.' };
  } catch (_) {
    return { ok: false, code: '', message: 'ما في اتصال بالخادم. جرّب كمان مرة.' };
  }
}

/** The item as it is on the page: what a change is made on. */
function seenStoreItem(item) {
  return { version: item.version, itemName: item.name };
}

/** A change of [item] from the popups; the list is read again after it. */
async function changeStoreItem(item, path, method, body = {}) {
  const result = await sendStoreItem(`/items/${encodeURIComponent(item.id)}${path}`, method, { ...seenStoreItem(item), ...body });
  if (!result.ok) await adminAlert(result.message);
  await reloadStoreItems();
}

async function deleteStoreItem(item) {
  if (!await adminConfirm(`حذف «${item.name}» من قائمة المتجر نهائياً؟ بينحذف مع صوره، وبيوصل للمتجر خبر.\nإذا بس خلص عنده، اكبس «نفد» بدل الحذف.`)) return;
  await changeStoreItem(item, '', 'DELETE');
}

async function addStoreItemPicture(id, file) {
  const item = storeItemById(id);
  if (!item || !file) return;
  const form = new FormData();
  // The fields first: the server reads them with the picture.
  for (const [key, value] of Object.entries(seenStoreItem(item))) form.append(key, value);
  form.append('image', file);
  const result = await sendStoreItem(`/items/${encodeURIComponent(id)}/pictures`, 'POST', form);
  if (!result.ok) await adminAlert(result.message);
  await reloadStoreItems();
}

// ---- «صنف جديد» and «تعديل» ----

/** A number as people type it: 3,5 or ٣٫٥ is 3.5. */
function storeItemNumber(text) {
  return String(text ?? '').trim()
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[,٫]/g, '.');
}

/** A new record's id, so pressing «حفظ» twice adds one (the server keeps it). */
function newStoreItemId() {
  return [...crypto.getRandomValues(new Uint8Array(12))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function storeItemOptionRowHtml(option, limits) {
  return `<div class="store-item-option">
      <input type="text" data-option-name maxlength="${limits.optionName}" value="${escapeHtml(option.name)}" placeholder="الخيار (مثلاً: كبير)" aria-label="اسم الخيار">
      <input type="text" data-option-price inputmode="decimal" maxlength="8" dir="ltr" value="${option.price > 0 ? option.price : ''}" placeholder="+ ₪" aria-label="كم بيزيد السعر">
      <button type="button" class="action-btn" data-store-item-do="remove-option" aria-label="شيل الخيار" title="شيل الخيار"><i class="fas fa-times" aria-hidden="true"></i></button>
    </div>`;
}

function storeItemGroupHtml(group, limits) {
  // [data-max], [data-count]: «لحد 2» set by the store stays as it was,
  // also when a choice is added or taken away.
  return `<div class="store-item-group-edit" data-max="${group.max}" data-count="${group.options.length}">
      <div class="store-item-group-head">
        <input type="text" data-group-name maxlength="${limits.optionName}" value="${escapeHtml(group.name)}" placeholder="السؤال (مثلاً: الحجم)" aria-label="اسم السؤال">
        <select data-group-many aria-label="كم بيختار الزبون"><option value="">بيختار واحد</option><option value="1"${group.max > 1 ? ' selected' : ''}>أكثر من واحد</option></select>
        <button type="button" class="action-btn delete" data-store-item-do="remove-group" aria-label="شيل السؤال" title="شيل السؤال"><i class="fas fa-trash" aria-hidden="true"></i></button>
      </div>
      <div class="store-item-options">${group.options.map((option) => storeItemOptionRowHtml(option, limits)).join('')}</div>
      <button type="button" class="action-btn" data-store-item-do="add-option"><i class="fas fa-plus" aria-hidden="true"></i> خيار كمان</button>
    </div>`;
}

const EMPTY_STORE_OPTION = Object.freeze({ name: '', price: 0 });
const EMPTY_STORE_GROUP = Object.freeze({ name: '', max: 1, options: [EMPTY_STORE_OPTION, EMPTY_STORE_OPTION] });

function storeItemFormHtml(item, data) {
  const { limits, categories } = data;
  const choice = (value, label, selected) => `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  const byWeight = item?.sellBy === 'weight';
  // As in the store's own form: asked only where food is sold by the kilo.
  const asksWeight = data.sellsByWeight || byWeight;
  return `<form class="store-item-form" novalidate>
      <div class="form-grid">
        <div class="form-group"><label for="storeItemName">اسم الصنف</label><input id="storeItemName" type="text" maxlength="${limits.name}" value="${escapeHtml(item?.name || '')}"></div>
        <div class="form-group"><label for="storeItemPrice">السعر (₪)</label><input id="storeItemPrice" type="text" inputmode="decimal" maxlength="8" dir="ltr" value="${item ? item.price : ''}"></div>
        ${asksWeight ? `<div class="form-group"><label for="storeItemSellBy">كيف بينباع؟</label><select id="storeItemSellBy">${choice('piece', 'بالحبة', byWeight ? 'weight' : 'piece')}${choice('weight', 'بالوزن (السعر للكيلو)', byWeight ? 'weight' : 'piece')}</select></div>` : ''}
        <div class="form-group" id="storeItemUnitGroup"${byWeight ? ' hidden' : ''}><label for="storeItemUnit">وحدة البيع (اختياري)</label><input id="storeItemUnit" type="text" maxlength="${limits.unit}" value="${escapeHtml(byWeight ? '' : item?.unit || '')}" placeholder="مثلاً: حبة، علبة"></div>
        <div class="form-group"><label for="storeItemStatus">الحالة</label><select id="storeItemStatus">${Object.entries(STORE_ITEM_STATES).map(([key, [label]]) => choice(key, label, item?.status || 'available')).join('')}</select></div>
        <div class="form-group"><label for="storeItemCategory">تحت أي عنوان بقائمته</label><select id="storeItemCategory">${categories.length ? '' : '<option value="">ما في أقسام، ضيف قسم</option>'}${categories.map((category) => choice(category.id, category.name, item?.categoryId || categories[0].id)).join('')}</select>
          <button type="button" class="action-btn" data-store-item-do="new-category"><i class="fas fa-plus" aria-hidden="true"></i> قسم جديد</button></div>
        <div class="form-group full-width"><label for="storeItemDescription">الوصف (اختياري)</label><textarea id="storeItemDescription" rows="3" maxlength="${limits.description}">${escapeHtml(item?.description || '')}</textarea></div>
      </div>
      <h3 class="edit-part-title" data-help-part="store-item-options">الخيارات <small>مثل الحجم والإضافات، والزبون حر يختار أو لا</small></h3>
      <div id="storeItemGroups">${(item?.optionGroups || []).map((group) => storeItemGroupHtml(group, limits)).join('')}</div>
      <button type="button" class="action-btn" data-store-item-do="add-group"><i class="fas fa-plus" aria-hidden="true"></i> سؤال جديد للزبون</button>
      <div class="msg" id="storeItemMsg" role="alert"></div>
      <button type="submit" class="btn-submit-driver"><i class="fas fa-save" aria-hidden="true"></i> حفظ الصنف</button>
    </form>`;
}

function storeItemFormPopup() {
  return storeItemsPopup('storeItemFormPopup', 'تعديل الصنف', '<div class="store-item-form-host"></div>', 'driver-edit-modal');
}

// The form that is open: the item it changes (null: a new one), and the new
// one's id.
let storeItemForm = { item: null, newId: '' };

function openStoreItemForm(item) {
  if (!storeItemsView.data) return;
  storeItemForm = { item, newId: item ? '' : newStoreItemId() };
  const overlay = storeItemFormPopup();
  overlay.querySelector('.quick-list-title').textContent = item ? `تعديل ${item.name}` : 'صنف جديد';
  overlay.querySelector('.store-item-form-host').innerHTML = storeItemFormHtml(item, storeItemsView.data);
  overlay.classList.add('show');
}

/** The questions as written; rows with no name at all are left out. */
function storeItemGroupsOf(form) {
  return [...form.querySelectorAll('.store-item-group-edit')].map((element) => {
    const options = [...element.querySelectorAll('.store-item-option')]
      .map((row) => ({
        name: row.querySelector('[data-option-name]').value.trim(),
        price: storeItemNumber(row.querySelector('[data-option-price]').value),
      }))
      .filter((option) => option.name || option.price)
      .map((option) => ({ name: option.name, price: option.price === '' ? 0 : option.price }));
    const many = element.querySelector('[data-group-many]').value === '1';
    const most = Number(element.dataset.max);
    const limited = most > 1 && most < Number(element.dataset.count);
    return {
      name: element.querySelector('[data-group-name]').value.trim(),
      max: many ? Math.max(limited ? Math.min(most, options.length) : options.length, 1) : 1,
      options,
    };
  });
}

/** Everything the form holds, as the server takes it. */
function storeItemFormFields(form) {
  const value = (id) => form.querySelector(`#${id}`)?.value ?? '';
  const sellBy = value('storeItemSellBy') || 'piece';
  return {
    name: value('storeItemName').trim(),
    price: storeItemNumber(value('storeItemPrice')),
    sellBy,
    // By the kilo the server writes «كيلو».
    unit: sellBy === 'weight' ? '' : value('storeItemUnit').trim(),
    status: value('storeItemStatus'),
    categoryId: value('storeItemCategory'),
    description: value('storeItemDescription').trim(),
    optionGroups: storeItemGroupsOf(form),
  };
}

/**
 * Only what was changed of [item]: what the form does not show is never
 * sent, and choices left alone keep their ids (they are in customers' carts).
 */
function storeItemChanges(item, fields) {
  const plainGroups = (groups) => JSON.stringify(groups.map((group) => [group.name, group.max, group.options.map((option) => [option.name, Number(option.price)])]));
  const body = {};
  for (const key of ['name', 'status', 'categoryId', 'description']) {
    if (fields[key] !== item[key]) body[key] = fields[key];
  }
  if (fields.price === '' || Number(fields.price) !== item.price) body.price = fields.price;
  const unit = item.sellBy === 'weight' ? '' : item.unit;
  if (fields.sellBy !== item.sellBy || fields.unit !== unit) Object.assign(body, { sellBy: fields.sellBy, unit: fields.unit });
  if (plainGroups(fields.optionGroups) !== plainGroups(item.optionGroups)) body.optionGroups = fields.optionGroups;
  return body;
}

function storeItemFormMessage(form, text) {
  const message = form.querySelector('#storeItemMsg');
  message.textContent = text;
  message.className = text ? 'msg error' : 'msg';
}

function closeStoreItemForm() {
  const overlay = storeItemFormPopup();
  overlay.dataset.dirty = '';
  overlay.classList.remove('show');
}

async function saveStoreItemForm(form) {
  const { item, newId } = storeItemForm;
  const fields = storeItemFormFields(form);
  const changes = item ? storeItemChanges(item, fields) : fields;
  if (item && !Object.keys(changes).length) { closeStoreItemForm(); return; }
  // Its name too: the owner reads it when a staff member asks for this.
  const section = storeItemsView.data.categories.find((category) => category.id === changes.categoryId);
  if (section) changes.categoryName = section.name;
  const button = form.querySelector('[type="submit"]');
  storeItemFormMessage(form, '');
  button.disabled = true;
  const result = item
    ? await sendStoreItem(`/items/${encodeURIComponent(item.id)}`, 'PUT', { ...seenStoreItem(item), ...changes })
    : await sendStoreItem('/items', 'POST', { ...changes, newId });
  button.disabled = false;
  if (!result.ok) {
    // Still not saved: closing asks first (popup-close.js).
    storeItemFormPopup().dataset.dirty = '1';
    // No permission: adminFetch already offered to ask the owner and said
    // what became of it (this alert is then skipped).
    if (result.code === 'ADMIN_PERMISSION_DENIED') { await adminAlert(result.message); return; }
    storeItemFormMessage(form, result.message);
    if (!['ITEM_CHANGED', 'ITEM_NOT_FOUND', 'ITEM_ALREADY_ADDED'].includes(result.code)) return;
    // What the form was opened on is gone: the item as it is now shows.
    await adminAlert(result.message);
    closeStoreItemForm();
    await reloadStoreItems();
    return;
  }
  closeStoreItemForm();
  // The new item opens, to put its pictures.
  if (await reloadStoreItems() && !item) openStoreItem(result.item.id);
}

/** «قسم جديد» in the store's list, chosen in the form at once. */
async function addStoreItemCategory(form) {
  const max = storeItemsView.data.limits.categoryName;
  const answer = await adminDialog({ message: `اسم القسم الجديد بقائمة المتجر (${max} حرف على الأكثر):`, kind: 'prompt' });
  const name = String(answer ?? '').trim();
  if (!name) return;
  const result = await sendStoreItem('/categories', 'POST', { name, newId: newStoreItemId() });
  if (!result.ok) { await adminAlert(result.message); return; }
  storeItemsView.data.categories.push({ ...result.category, items: [] });
  const select = form.querySelector('#storeItemCategory');
  select.querySelector('option[value=""]')?.remove();
  const option = document.createElement('option');
  option.value = result.category.id;
  option.textContent = result.category.name;
  select.append(option);
  select.value = result.category.id;
}

function addStoreItemGroup(form) {
  const { limits } = storeItemsView.data;
  const host = form.querySelector('#storeItemGroups');
  if (host.children.length >= limits.groups) { adminAlert(`الصنف بيقبل ${limits.groups} أسئلة على الأكثر.`); return; }
  host.insertAdjacentHTML('beforeend', storeItemGroupHtml(EMPTY_STORE_GROUP, limits));
}

function addStoreItemOption(button) {
  const { limits } = storeItemsView.data;
  const host = button.closest('.store-item-group-edit').querySelector('.store-item-options');
  if (host.children.length >= limits.options) { adminAlert(`السؤال بيقبل ${limits.options} خيار على الأكثر.`); return; }
  host.insertAdjacentHTML('beforeend', storeItemOptionRowHtml(EMPTY_STORE_OPTION, limits));
}

// ---- The buttons ----

/** Runs main.js's own step for a picture or an offer, then reads again. */
async function thenReloadStoreItems(step) {
  await step;
  await reloadStoreItems();
}

// What each button that changes an item does: (item, button).
const STORE_ITEM_ACTIONS = Object.freeze({
  delete: (item) => deleteStoreItem(item),
  stock: (item, button) => changeStoreItem(item, '/status', 'PUT', { status: button.dataset.status }),
  main: (item, button) => changeStoreItem(item, '/pictures/main', 'PUT', { url: button.dataset.url }),
  unpicture: async (item, button) => {
    if (await adminConfirm(`حذف هالصورة من «${item.name}»؟ ما بترجع بعد الحذف.`)) await changeStoreItem(item, '/pictures', 'DELETE', { url: button.dataset.url });
  },
  approve: (item, button) => thenReloadStoreItems(approveStoreImage(storeItemsView.storeId, 'item', item.id, button.dataset.url)),
  reject: (item, button) => thenReloadStoreItems(rejectStoreImage(storeItemsView.storeId, 'item', item.id, button.dataset.url)),
  undeal: (item) => thenReloadStoreItems(removeStoreDeal(storeItemsView.storeId, item.id)),
});

document.addEventListener('click', (event) => {
  const button = event.target instanceof Element ? event.target.closest('[data-store-item-do]') : null;
  if (!button) return;
  const what = button.dataset.storeItemDo;
  const form = button.closest('.store-item-form');
  if (what === 'zoom') zoomStoreItemPicture(button.dataset.url);
  else if (what === 'new') openStoreItemForm(null);
  else if (what === 'filter') {
    storeItemsView.filter = button.dataset.filter;
    renderStoreItemsList();
  } else if (form) {
    if (what === 'new-category') storeItemsStep(() => addStoreItemCategory(form));
    if (what === 'add-group') addStoreItemGroup(form);
    if (what === 'add-option') addStoreItemOption(button);
    if (what === 'remove-group') button.closest('.store-item-group-edit').remove();
    if (what === 'remove-option') button.closest('.store-item-option').remove();
    storeItemFormPopup().dataset.dirty = '1';
  } else {
    const item = storeItemById(button.dataset.item);
    if (!item) return;
    if (what === 'open') openStoreItem(item.id);
    else if (what === 'edit') openStoreItemForm(item);
    else storeItemsStep(() => STORE_ITEM_ACTIONS[what](item, button));
  }
});

document.addEventListener('input', (event) => {
  if (!event.target.classList?.contains('store-items-search')) return;
  storeItemsView.query = event.target.value;
  storeItemsListPopup().querySelector('.store-items-list').innerHTML = storeItemsListHtml();
});

document.addEventListener('change', (event) => {
  if (event.target.id === 'storeItemSellBy') {
    document.getElementById('storeItemUnitGroup').hidden = event.target.value === 'weight';
  }
  const pictureOf = event.target.dataset?.storeItemPicture;
  if (pictureOf) {
    const [file] = event.target.files;
    event.target.value = '';
    storeItemsStep(() => addStoreItemPicture(pictureOf, file));
  }
});

document.addEventListener('submit', (event) => {
  if (!event.target.classList?.contains('store-item-form')) return;
  event.preventDefault();
  // popup-close.js takes a sent form as saved; this one waits, unsaved.
  if (storeItemsBusy) { storeItemFormPopup().dataset.dirty = '1'; return; }
  storeItemsStep(() => saveStoreItemForm(event.target));
});
