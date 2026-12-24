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
function load(extra = {}) {
  const bodyClasses = new Set();
  const context = {
    bodyClasses,
    document: {
      addEventListener() {},
      getElementById: () => null,
      body: { classList: { toggle: (name, on) => (on ? bodyClasses.add(name) : bodyClasses.delete(name)) } },
    },
    window: {},
    crypto: globalThis.crypto,
    Uint8Array,
    escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]),
    shekels: (value) => `${Number(value)} ₪`,
    formatDisplayDateTime: (value) => `D(${value})`,
    accountActionButton: (action, args, label) => `<button data-admin-action="${action}">${label}</button>`,
    ...extra,
  };
  vm.createContext(context);
  vm.runInContext(`${SCRIPT}\n;Object.assign(globalThis, { storeItemsView, storeItemsShown, storeItemsListHtml, storeItemChipsHtml, storeItemDetailsHtml, storeItemFormHtml, storeItemChanges, storeItemNumber, newStoreItemId, storeItemGroupsOf, storeItemsStep, saveStoreItemForm });`, context);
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

/** A question of the form as the browser holds it. */
function questionElement({ max, count, many, options }) {
  const input = (value) => ({ value });
  return {
    dataset: { max: String(max), count: String(count) },
    querySelector: (selector) => input(selector === '[data-group-many]' ? (many ? '1' : '') : 'إضافات'),
    querySelectorAll: () => options.map(([name, price]) => ({
      querySelector: (selector) => input(selector === '[data-option-name]' ? name : price),
    })),
  };
}

test('«لحد 2» set by the store stays when the team adds or removes a choice', () => {
  const { storeItemGroupsOf } = load();
  const maxOf = (question) => storeItemGroupsOf({ querySelectorAll: () => [questionElement(question)] })[0].max;
  const options = [['زعتر', '1'], ['جبنة', '٢'], ['بيض', ''], ['بندورة', '1,5']];
  assert.equal(maxOf({ max: 2, count: 3, many: true, options }), 2);
  assert.equal(maxOf({ max: 2, count: 3, many: true, options: options.slice(0, 1) }), 1);
  // Any of them: any of them still, the new one too.
  assert.equal(maxOf({ max: 3, count: 3, many: true, options }), 4);
  assert.equal(maxOf({ max: 1, count: 2, many: true, options }), 4);
  assert.equal(maxOf({ max: 2, count: 3, many: false, options }), 1);
  const [group] = plain(storeItemGroupsOf({ querySelectorAll: () => [questionElement({ max: 1, count: 2, many: false, options: [...options, ['', '']] })] }));
  assert.deepEqual(group.options.map((option) => option.price), ['1', '2', 0, '1.5']);
});

test('one step at a time: another press waits visibly, and a failed step frees the buttons', async () => {
  const { storeItemsStep, bodyClasses } = load();
  const done = [];
  let finish;
  const first = storeItemsStep(async () => { await new Promise((resolve) => { finish = resolve; }); done.push('first'); });
  assert.ok(bodyClasses.has('store-items-busy'));
  await storeItemsStep(async () => { done.push('second'); });
  finish();
  await first;
  assert.deepEqual(done, ['first']);
  assert.equal(bodyClasses.size, 0);
  await assert.rejects(storeItemsStep(async () => { throw new Error('x'); }), /x/);
  await storeItemsStep(async () => { done.push('third'); });
  assert.deepEqual(done, ['first', 'third']);
});

test('saving without «stores.items»: the form does not say it failed under the request sent to the owner', async () => {
  const alerts = [];
  let sent;
  const answer = (status, body) => async (url, init) => {
    sent = JSON.parse(init.body);
    return { ok: status < 400, status, json: async () => body };
  };
  const message = { textContent: '', className: '' };
  const form = {
    querySelector: (selector) => (selector === '#storeItemMsg' ? message : { value: 'x', disabled: false }),
    querySelectorAll: () => [],
  };
  const popup = { dataset: {}, classList: { remove() {}, contains: () => true } };
  const page = load({
    FormData: class {},
    adminAlert: async (text) => { alerts.push(text); },
    adminFetch: answer(403, { success: false, code: 'ADMIN_PERMISSION_DENIED', message: 'أنت غير مخوّل' }),
  });
  page.document.getElementById = () => popup;
  page.storeItemsView.data = { ...catalog(), categories: [{ id: 'x', name: 'معجنات', items: [] }] };
  await page.saveStoreItemForm(form);
  // The owner reads the section's name, not its id only.
  assert.deepEqual([sent.categoryId, sent.categoryName], ['x', 'معجنات']);
  // main.js skips this one alert after its own words about the request.
  assert.deepEqual(alerts, ['أنت غير مخوّل']);
  assert.equal(message.textContent, '');
  assert.equal(popup.dataset.dirty, '1');
  page.adminFetch = answer(400, { success: false, message: 'اسم الصنف مطلوب' });
  await page.saveStoreItemForm(form);
  assert.equal(message.textContent, 'اسم الصنف مطلوب');
  assert.equal(alerts.length, 1);
});
