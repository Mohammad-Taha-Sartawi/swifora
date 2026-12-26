// «مبيعات المتاجر» and «تقرير المنصة» in the dashboard: who gets the pages,
// what the period buttons send, and what is drawn. The server's side:
// integration/any-period-reports.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { ruleFor, requiredPermission } = require('../src/services/adminPermissions');
const { VIEW_PERMISSIONS } = require('../src/services/permissionRequests');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const scripts = ['report-period', 'store-sales', 'platform-report'].map((name) => read(`src/public/js/${name}.js`));
const fn = (name) => main.match(new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}\\n`))[0];

/** An element of the picker, as far as the script needs one. */
function element(dataset = {}) {
  return {
    dataset, attributes: {}, textContent: '', innerHTML: '', className: '', value: '', hidden: false,
    setAttribute(name, value) { this.attributes[name] = value; },
    focus() {},
  };
}

/** The scripts with a page standing in; [answer](url) is the server. */
function run(answer) {
  const listeners = {};
  const urls = [];
  const context = vm.createContext({
    URLSearchParams,
    document: { addEventListener: (type, handler) => { listeners[type] = handler; }, querySelector: () => null },
    formatDisplayDate: (day) => day.split('-').reverse().join('/'),
    quickAccountLink: (kind, id, label) => `<a ${kind}:${id}>${context.escapeHtml(label)}</a>`,
    adminFetch: async (url) => {
      urls.push(url);
      const { status = 200, ...data } = await answer(url);
      return { ok: status < 400, status, json: async () => data };
    },
  });
  vm.runInContext(['escapeHtml', 'money', 'shekels', 'accountKpi', 'accountFields', 'accountSection'].map(fn).join('\n'), context);
  scripts.forEach((script) => vm.runInContext(script, context));

  function host(report, target = '') {
    const quick = ['today', 'week', 'month', 'lastMonth', 'days'].map((key) => element({ reportQuick: key }));
    const inputs = { from: element(), to: element() };
    const parts = { '.report-message': element(), '.report-out': element(), '.report-days': element() };
    const form = parts['.report-days'];
    form.hidden = true;
    const pick = (selector) => parts[selector] || inputs[selector.match(/data-report-day="(\w+)"/)?.[1]];
    const box = { ...element({ report, reportTarget: target }), querySelector: pick, querySelectorAll: () => quick };
    form.querySelector = pick;
    form.matches = (selector) => selector === '.report-days';
    form.closest = () => box;
    quick.forEach((button) => { button.closest = (selector) => (selector === '.report-host' ? box : button); });
    return {
      inputs,
      quick,
      form,
      message: parts['.report-message'],
      out: parts['.report-out'],
      press: (key) => listeners.click({ target: quick.find((button) => button.dataset.reportQuick === key) }),
      submit: () => listeners.submit({ target: form, preventDefault() {} }),
    };
  }
  return { context, urls, host };
}
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

const RANGE = { key: 'month', fromDay: '2026-12-01', toDay: '2026-12-24', days: 24 };
const SALES = {
  success: true, range: RANGE, store: null, orders: 1204, done: 1000, onTheWay: 204, pickup: 0, notCompleted: 3,
  notCompletedWhy: [{ key: 'refused', label: 'رفضها المتجر', count: 3 }],
  sales: 15000.5, discounts: 12, averageOrder: 12.46, moneyHidden: false,
  topStores: [{ storeId: 's1', storeName: '<b>مخبز</b>', storeDeleted: false, orders: 9, sales: 90, discounts: 1 }, { storeId: 's2', storeName: 'متجر محذوف', storeDeleted: true, orders: 1, sales: 5, discounts: 0 }],
  topItems: [{ name: '<i>جبنة</i>', storeId: 's1', storeName: 'مخبز', byWeight: true, quantity: 2.5, orders: 2, sales: 40 }],
};

test('who gets each: the rule on the server and the page in the menu', () => {
  const need = (url) => requiredPermission(ruleFor('GET', url));
  assert.equal(need('/admin/api/store-sales'), 'stores.view');
  // Checked in the route, so that «dashboard.view» stays one nobody asks for.
  assert.equal(need('/admin/api/platform-report'), 'self');
  assert.equal(VIEW_PERMISSIONS.includes('dashboard.view'), false);
  assert.match(main, /'store-sales': \['stores\.view'\]/);
  assert.match(main, /'platform-report': \['dashboard\.view'\]/);
  assert.match(main, /typeof storeSalesSection === 'function' \? storeSalesSection\(id\) : ''/);
  for (const script of scripts) assert.doesNotMatch(script, /\.style\.|style=|\son[a-z]+=|insertAdjacentHTML/);
});

test('a period pressed is asked for and drawn; names are text', async () => {
  const { host, urls } = run(() => SALES);
  const page = host('store-sales');
  page.press('month');
  assert.equal(page.message.textContent, 'جاري التحميل...');
  await settle();
  assert.deepEqual(urls, ['/admin/api/store-sales?range=month']);
  assert.deepEqual(page.quick.map((button) => button.attributes['aria-pressed']), ['false', 'false', 'true', 'false', 'false']);
  assert.equal(page.message.textContent, '');
  const html = page.out.innerHTML;
  assert.match(html, /من 01\/12\/2026 لـ 24\/12\/2026 \(24 يوم\)/);
  assert.match(html, /1,204/);
  assert.match(html, /15,000\.50 ₪/);
  assert.match(html, /رفضها المتجر/);
  assert.match(html, /<a store:s1>&lt;b&gt;مخبز/);
  assert.match(html, /<em>متجر محذوف<\/em>/);
  assert.match(html, /&lt;i&gt;جبنة/);
  assert.match(html, /2\.5 كيلو/);
  assert.doesNotMatch(html, /<b>مخبز|<i>جبنة/);
});

test('without the money permission no amount and no empty column is drawn', async () => {
  const strip = ({ sales, discounts, ...rest }) => rest;
  const { averageOrder, ...counts } = strip(SALES);
  const { host } = run(() => ({ ...counts, topStores: SALES.topStores.map(strip), topItems: SALES.topItems.map(strip), moneyHidden: true }));
  const page = host('store-sales');
  page.press('today');
  await settle();
  assert.doesNotMatch(page.out.innerHTML, /₪|المبيعات<|الخصومات|المبلغ</);
  assert.match(page.out.innerHTML, /للي مسموح إله يشوف أرباح سويفورا/);
  assert.match(page.out.innerHTML, /1,204/);
});

test('«من يوم ليوم»: the days are typed, a wrong one is not sent, the server\'s words are shown', async () => {
  const { host, urls } = run(() => ({ status: 400, success: false, message: 'أطول فترة سنة وحدة (366 يوم). قصّر الفترة.' }));
  const page = host('store-sales', 's 1');
  page.press('days');
  assert.equal(page.form.hidden, false);
  page.inputs.from.value = 'مبارح';
  page.inputs.to.value = '24/12/2026';
  page.submit();
  assert.match(page.message.textContent, /يوم\/شهر\/سنة/);
  assert.deepEqual(urls, []);
  page.inputs.from.value = '1/2/2025';
  page.submit();
  await settle();
  assert.deepEqual(urls, ['/admin/api/store-sales?from=2025-02-01&to=2026-12-24&store=s%201'], 'one store, inside its file');
  assert.match(page.message.textContent, /أطول فترة سنة/);
  assert.match(page.message.className, /error/);
  page.press('today');
  assert.equal(page.form.hidden, true);
});

test('two periods pressed quickly: only the last one is drawn', async () => {
  const waiting = [];
  const { host } = run((url) => new Promise((resolve) => { waiting.push(() => resolve({ ...SALES, orders: url.includes('today') ? 7 : 555 })); }));
  const page = host('store-sales');
  page.press('month');
  page.press('today');
  await settle();
  waiting[1]();
  await settle();
  waiting[0]();
  await settle();
  assert.match(page.out.innerHTML, /<strong>7<\/strong>/);
  assert.doesNotMatch(page.out.innerHTML, /555/);
});

const platform = (orders, extra = {}) => ({
  range: RANGE,
  orders: {
    total: orders, completed: 5, completedPercent: 50, results: { completed: 5, expired: 2 },
    types: { product: { total: orders, completed: 5 }, people: { total: 0, completed: 0 }, goods: { total: 0, completed: 0 } },
    cancelReasons: [{ label: '<u>سبب</u>', count: 2 }],
  },
  storeOrders: { total: 4, notCompleted: 1 },
  returns: { total: 1, reasons: [{ label: 'الزبون لا يرد', count: 1 }] },
  newAccounts: { customers: 3, drivers: 1, stores: 0 },
  active: { customers: 8, drivers: 2 },
  governorates: [{ name: 'نابلس', orders, completed: 5, customers: 3, drivers: 1, stores: 0 }],
  ...extra,
});
const LABELS = { completed: 'تمّت', expired: 'ما لقت سائق' };

test('the platform: each number beside the period before it, and the commission only when it is sent', async () => {
  const commission = { driverOrders: 10, driverSubscriptions: 0, stores: 5, total: 15 };
  let answer = { success: true, resultLabels: LABELS, now: platform(10, { commission }), previous: platform(8, { commission }), sameLastMonth: null };
  const { host, urls } = run(() => answer);
  const page = host('platform-report');
  page.press('month');
  await settle();
  assert.deepEqual(urls, ['/admin/api/platform-report?range=month']);
  const html = page.out.innerHTML;
  assert.match(html, /كل الطلبات<\/td><td><strong>10<\/strong><\/td><td>8<\/td><td><span class="report-change"><i class="fas fa-arrow-up" aria-hidden="true"><\/i> زاد 2 <small>\(25٪\)/);
  assert.match(html, /ما لقت سائق<\/td><td><strong>2<\/strong><\/td><td>2<\/td><td>مثلها/);
  assert.match(html, /دخل سويفورا[\s\S]*15\.00 ₪/);
  assert.match(html, /&lt;u&gt;سبب/);
  assert.match(html, /<progress class="report-bar" max="10" value="10"/);
  assert.doesNotMatch(html, /<th>قبل شهر|NaN|undefined|لسا ما خلص/);

  answer = { success: true, resultLabels: LABELS, now: platform(0), previous: platform(8), sameLastMonth: platform(3), unfinished: true };
  page.press('today');
  await settle();
  assert.match(page.out.innerHTML, /<th>قبل شهر/);
  assert.match(page.out.innerHTML, /نقص 8 <small>\(100٪\)/);
  assert.match(page.out.innerHTML, /اليوم لسا ما خلص/, 'part of a day beside whole days is said');
  assert.doesNotMatch(page.out.innerHTML, /₪|NaN|undefined/);
});

test('an order ended by the store: the window says the store, and the reason says where the goods went', () => {
  const context = vm.createContext({ adminOrderDate: () => '10/12' });
  vm.runInContext([fn('escapeHtml'), fn('adminOrderEnding')].join('\n'), context);
  const html = context.adminOrderEnding({ cancelledAt: 1, cancelledBy: 'store', cancelReason: 'رفض المتجر استرجاع البضاعة، فبقيت مع السائق.' });
  assert.match(html, /لغاه المتجر<\/strong><p>السبب: رفض المتجر استرجاع البضاعة/);
  assert.doesNotMatch(html, /أعاد السائق/);
});
