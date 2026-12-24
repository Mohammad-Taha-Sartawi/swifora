// «أصناف المتجر» in the dashboard (public/js/store-items.js, the owner
// 2026-12-24): the list and its filters, what an item shows, and what an
// edit sends. Loaded alone here; main.js gives it the shared helpers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { PERMISSION_LABELS, requiredPermission, ruleFor } = require('../src/services/adminPermissions');

const SRC = path.join(__dirname, '..', 'src');
const SCRIPT = fs.readFileSync(path.join(SRC, 'public/js/store-items.js'), 'utf8');

/** The page's functions, with main.js's helpers standing in. */
function load() {
  const context = {
    document: { addEventListener() {}, getElementById: () => null },
    window: {},
    crypto: globalThis.crypto,
    Uint8Array,
    escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]),
    shekels: (value) => `${Number(value)} ₪`,
    formatDisplayDateTime: (value) => `D(${value})`,
    accountActionButton: (action, args, label) => `<button data-admin-action="${action}">${label}</button>`,
  };
  vm.createContext(context);
  vm.runInContext(`${SCRIPT}\n;Object.assign(globalThis, { storeItemsView, storeItemsShown, storeItemsListHtml, storeItemChipsHtml, storeItemDetailsHtml, storeItemFormHtml, storeItemChanges, storeItemNumber, newStoreItemId, STORE_ITEM_ACTIONS });`, context);
  return context;
}

const LIMITS = { categories: 30, items: 300, images: 3, groups: 5, options: 15, price: 10000, optionPrice: 1000, categoryName: 40, name: 60, description: 300, unit: 20, optionName: 40 };
const picture = (url, more = {}) => ({ url, pendingUrl: '', rejectReason: '', ...more });
function item(over = {}) {
  return {
    id: 'a'.repeat(24), categoryId: 'c1', name: 'كعك', description: '', price: 5, sellBy: 'piece', unit: '', status: 'available',
    adminHidden: false, adminHiddenReason: '', optionGroups: [], image: picture(''), moreImages: [], deal: null,
    version: '2026-12-24T10:00:00.000Z', updatedAt: '2026-12-24T10:00:00.000Z', ...over,
  };
}
const catalog = (...items) => ({ categories: [{ id: 'c1', name: 'معجنات', items }, { id: 'c2', name: 'حلويات', items: [] }], sellsByWeight: false, limits: LIMITS });
const plain = (value) => JSON.parse(JSON.stringify(value));

test('the script and its style are on the page once, the script after main.js', () => {
  const page = fs.readFileSync(path.join(SRC, 'views/admin/index.ejs'), 'utf8');
  assert.equal(page.split('/js/store-items.js?v=').length, 2);
  assert.equal(page.split('/css/store-items.css?v=').length, 2);
  assert.ok(page.indexOf('/js/store-items.js') > page.indexOf('/js/main.js'));
  const main = fs.readFileSync(path.join(SRC, 'public/js/main.js'), 'utf8');
  assert.match(main, /async function openStoreItems\(storeId, name = ''\) \{\s*await showStoreItems\(storeId, name\);/);
  // Nothing inline, no fixed colours, no names shared with main.js.
  assert.doesNotMatch(SCRIPT, / on(click|change|input|submit)=| style="/);
  assert.doesNotMatch(fs.readFileSync(path.join(SRC, 'public/css/store-items.css'), 'utf8'), /#[0-9a-f]{3,8}\b/i);
  for (const [, name] of SCRIPT.matchAll(/^(?:async )?(?:function|const|let) ([A-Za-z_]+)/gm)) {
    assert.doesNotMatch(main, new RegExp(`^(?:async )?(?:function|const|let) ${name}\\b`, 'm'), name);
  }
});

test('every change needs «stores.items», the list «stores.view»', () => {
  assert.equal(PERMISSION_LABELS.get('stores.items'), 'إضافة وتعديل وحذف أصناف المتاجر وصورها');
  const store = 'b'.repeat(24);
  const one = `/admin/store-items/${store}/items/${'a'.repeat(24)}`;
  for (const [method, url] of [
    ['POST', `/admin/store-items/${store}/categories`], ['POST', `/admin/store-items/${store}/items`], ['PUT', one], ['DELETE', one],
    ['PUT', `${one}/status`], ['POST', `${one}/pictures`], ['DELETE', `${one}/pictures`], ['PUT', `${one}/pictures/main`],
  ]) assert.equal(requiredPermission(ruleFor(method, url)), 'stores.items', `${method} ${url}`);
  assert.equal(requiredPermission(ruleFor('GET', `/admin/stores/${store}/catalog`)), 'stores.view');
});

test('the search and the filters: نفد، مخفي، بدون صورة', () => {
  const page = load();
  page.storeItemsView.data = catalog(
    item({ id: '1', name: 'كعكة بالسمسم', image: picture('/uploads/stores/1.jpg') }),
    item({ id: '2', name: 'خبز', status: 'sold_out' }),
    item({ id: '3', name: 'معمول', status: 'hidden', image: picture('', { pendingUrl: '/uploads/stores/3.jpg' }) }),
    item({ id: '4', name: 'أقراص', adminHidden: true, image: picture('/uploads/stores/4.jpg') }),
  );
  const shown = (filter, query = '') => {
    Object.assign(page.storeItemsView, { filter, query });
    return page.storeItemsShown().flatMap((category) => category.items.map((entry) => entry.id)).join('');
  };
  assert.equal(shown('all'), '1234');
  assert.equal(shown('sold_out'), '2');
  assert.equal(shown('hidden'), '34');
  // A picture still waiting is not one customers see.
  assert.equal(shown('no_picture'), '23');
  assert.equal(shown('all', 'كعكه'), '1');
  assert.equal(shown('all', 'اقراص'), '4');
  assert.equal(shown('sold_out', 'كعك'), '');
  assert.match(page.storeItemsListHtml(), /ما في صنف/);
  assert.match(page.storeItemChipsHtml(), /مخفي <span class="status-chip-count">2</);
});

test('a row: the picture, the price with its offer, «نفد» or «متوفر», hiding; names are escaped', () => {
  const page = load();
  page.storeItemsView.data = catalog(
    item({ name: '<img src=x onerror=alert(1)>', image: picture('/uploads/stores/1.jpg'), deal: { price: 4, listPrice: 5, percent: 20, endsAt: 'E' } }),
    item({ status: 'sold_out' }),
    item({ status: 'hidden', adminHidden: true }),
  );
  const rows = page.storeItemsListHtml().split('<div class="store-item-row">').slice(1);
  assert.doesNotMatch(rows[0], /<img src=x/);
  assert.match(rows[0], /<b>4 ₪<\/b> <s>5 ₪<\/s>/);
  assert.match(rows[0], /data-status="sold_out"/);
  assert.match(rows[1], /data-status="available"[^>]*>.*رجّعه متوفر/);
  // Hidden by the store itself: «نفد» says nothing there.
  assert.doesNotMatch(rows[2], /data-store-item-do="stock"/);
  assert.match(rows[2], /data-admin-action="showStoreItem"/);
});

test('an item opened: pictures, description, choices, section, its offer, when it changed', () => {
  const page = load();
  page.storeItemsView.data = catalog();
  const html = page.storeItemDetailsHtml(item({
    categoryName: 'معجنات', description: 'طازة <b>',
    image: picture('/uploads/stores/1.jpg', { pendingUrl: '/uploads/stores/9.jpg' }),
    moreImages: [picture('/uploads/stores/2.jpg')],
    optionGroups: [{ id: 'g', name: 'الحجم', max: 1, options: [{ id: 'o', name: 'كبير', price: 3 }, { id: 'p', name: 'صغير', price: 0 }] }],
    deal: { price: 4, listPrice: 5, percent: 20, endsAt: 'E' },
  }));
  for (const text of ['الصورة الرئيسية', '2 من 3', 'ضيف صورة', 'خليها الرئيسية', 'طازة &lt;b&gt;', 'معجنات', '+3 ₪', 'بدون زيادة', '4 ₪ بدل 5 ₪ (خصم 20%)', 'D(E)', 'D(2026-12-24T10:00:00.000Z)', 'إزالة العرض']) {
    assert.ok(html.includes(text), text);
  }
  // Only the second picture can be made the main one; the waiting one is
  // approved or refused by its own address.
  assert.equal(html.split('data-store-item-do="main"').length, 2);
  assert.match(html, /data-store-item-do="approve"[^>]*data-url="\/uploads\/stores\/9\.jpg"/);
  // Three pictures: no more.
  const full = page.storeItemDetailsHtml(item({ image: picture('/1.jpg'), moreImages: [picture('/2.jpg'), picture('', { pendingUrl: '/3.jpg' })] }));
  assert.doesNotMatch(full, /ضيف صورة/);
});

test('an edit sends only what was changed', () => {
  const { storeItemChanges } = load();
  const before = item({ unit: 'حبة', optionGroups: [{ id: 'g', name: 'إضافات', min: 0, max: 2, options: [{ id: 'o', name: 'زعتر', price: 1 }] }] });
  const form = (over = {}) => ({
    name: 'كعك', price: '5', sellBy: 'piece', unit: 'حبة', status: 'available', categoryId: 'c1', description: '',
    optionGroups: [{ name: 'إضافات', max: 2, options: [{ name: 'زعتر', price: '1' }] }], ...over,
  });
  assert.deepEqual(plain(storeItemChanges(before, form())), {});
  assert.deepEqual(plain(storeItemChanges(before, form({ price: '5.0' }))), {});
  assert.deepEqual(plain(storeItemChanges(before, form({ price: '6.5', categoryId: 'c2' }))), { categoryId: 'c2', price: '6.5' });
  // A wrong or empty price is sent: the server says what is wrong.
  assert.deepEqual(plain(storeItemChanges(before, form({ price: '' }))), { price: '' });
  assert.deepEqual(plain(storeItemChanges(before, form({ price: 'x' }))), { price: 'x' });
  assert.deepEqual(plain(storeItemChanges(before, form({ sellBy: 'weight', unit: '' }))), { sellBy: 'weight', unit: '' });
  assert.deepEqual(Object.keys(storeItemChanges(before, form({ optionGroups: [] }))), ['optionGroups']);
  // Already by the kilo: its «كيلو» is not a change.
  assert.deepEqual(plain(storeItemChanges({ ...before, sellBy: 'weight', unit: 'كيلو' }, form({ sellBy: 'weight', unit: '' }))), {});
});

test('the form: the store\'s sections and limits; «بالوزن» only where the store has it', () => {
  const { storeItemFormHtml, storeItemNumber, newStoreItemId } = load();
  const data = catalog();
  const html = storeItemFormHtml(item({ name: '"كعك"', categoryId: 'c2' }), data);
  assert.match(html, /value="&quot;كعك&quot;"/);
  assert.match(html, /<option value="c2" selected>حلويات/);
  assert.match(html, /id="storeItemName"[^>]*maxlength="60"/);
  assert.doesNotMatch(html, /storeItemSellBy/);
  assert.match(storeItemFormHtml(null, { ...data, sellsByWeight: true }), /id="storeItemSellBy"/);
  assert.match(storeItemFormHtml(item({ sellBy: 'weight', unit: 'كيلو' }), data), /id="storeItemUnitGroup" hidden/);
  assert.match(storeItemFormHtml(null, { ...data, categories: [] }), /ما في أقسام، ضيف قسم/);
  assert.equal(storeItemNumber(' ٣٫٥ '), '3.5');
  assert.equal(storeItemNumber('12,25'), '12.25');
  assert.match(newStoreItemId(), /^[a-f0-9]{24}$/);
});
