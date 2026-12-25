// A staff member of some governorates on the screens: no button and no link
// that is always refused, and a refusal in the server's own words. The
// server's side: integration/staff-places-offered.integration.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const { openPage } = require('./pageDom');
const { dashboardAccount } = require('../src/services/dashboardAccount');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const quick = read('src/public/js/quick-access.js');
/** A function of main.js, whole. */
const fn = (name) => main.match(new RegExp(`\\n(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`))[0];
const render = (adminAccount) => ejs.render(read('src/views/admin/index.ejs'), {
  csrfToken: 't', assetVersion: 'v1', adminTimeFormat: '12h', adminAccount,
}, { filename: path.join(root, 'src/views/admin/index.ejs') });
const NABLUS = { isOwner: false, permissions: ['orders.view', 'ads.view', 'ads.manage', 'drivers.view', 'areas.view', 'areas.places'], governorates: ['نابلس'] };
const EVERYWHERE = { ...NABLUS, governorates: [] };
const [FAR_ORDER, STORE_ORDER] = ['a'.repeat(16) + '386a1102', 'b'.repeat(24)];
const opens = (html) => [...String(html).matchAll(/data-(?:open-account|open-order|open-store-order)="([^"]+)"/g)].map((match) => match[1]);
const pressed = (html) => [...String(html).matchAll(/data-admin-action="([^"]+)"/g)].map((match) => match[1]);

/** Functions [names] of main.js with quick-access.js, on a page of [elements]; the server answers [answer]. */
function screen(names, { elements = {}, answer = () => ({}), globals = {}, more = '' } = {}) {
  const said = [];
  const asked = [];
  const context = vm.createContext({
    window: {}, URLSearchParams, encodeURIComponent, console,
    document: { readyState: 'loading', addEventListener() {}, getElementById: (id) => elements[id] || null, querySelector: () => null, querySelectorAll: () => [] },
    adminActionCapability: 'cap',
    adminFetch: async (url, init = {}) => {
      asked.push({ url, method: init.method || 'GET' });
      const { status = 200, ...body } = answer(url);
      return { ok: status < 400, status, json: async () => body };
    },
    adminAlert: (text) => said.push(text),
    adminConfirm: async (text) => { said.push(text); return false; },
    formatDisplayDate: () => 'يوم', formatDisplayDateTime: () => 'وقت', timeCell: () => '<td></td>',
    ...globals,
  });
  vm.runInContext([quick, ...['escapeHtml', 'shekels', 'accountActionButton', 'adCount', ...names].map(fn), more].join('\n'), context);
  return { said, asked, run: (code) => vm.runInContext(code, context) };
}
const box = () => ({ innerHTML: '', textContent: '', className: '', value: '', hidden: false, classList: { add() {} } });

test('a name of another governorate is only a name: who sees all of them still opens it', () => {
  const page = screen(['adminOrderCustomer', 'adminOrderProvider', 'reportReporterName', 'reportReporterLink']);
  const link = (code) => opens(page.run(code));
  assert.deepEqual(link("quickAccountLink('user', fileKey({ _id: 'x', publicId: '7001' }), 'سارة')"), ['user:7001']);
  assert.deepEqual(link("quickAccountLink('user', fileKey({ _id: 'x' }), 'سارة')"), ['user:x']);
  assert.equal(page.run("quickAccountLink('user', fileKey({ _id: 'x', publicId: '7001', elsewhere: true }), 'سارة')"), 'سارة');
  assert.equal(page.run("fileKey(adminOrderCustomer({ customerId: { _id: 'x', publicId: '7001', elsewhere: true } }))"), '');
  assert.equal(page.run("fileKey(adminOrderProvider({ providerId: { _id: 'x', publicId: '7001', elsewhere: true } }))"), '');
  assert.equal(page.run("fileKey(adminOrderProvider({ providerId: { _id: 'x' } }))"), 'x');
  const reporter = (extra) => link(`reportReporterLink({ reporterId: ${JSON.stringify({ role: 'customer', fullName: 'سارة', publicId: '7001', ...extra })} })`);
  assert.deepEqual([reporter({}), reporter({ elsewhere: true })], [['user:7001'], []]);
  // A store that asked for the driver itself.
  const mark = (elsewhere) => link(`storeRequestMark({ byStore: { storeId: 's1', name: 'ورد' }, customerId: { elsewhere: ${elsewhere} } })`);
  assert.deepEqual([mark(false), mark(true)], [['store:s1'], []]);
});

test('the store order’s window: a delivery of another governorate is a number, not a link', () => {
  const page = screen([], { more: quick.slice(quick.indexOf('  function quickStoreOrderHtml(order) {'), quick.indexOf('  // ---- The search in the top bar')) });
  const order = { id: STORE_ORDER, storeId: 's1', storeName: 'ورد', status: 'ready', customerPublicId: '7001', customerName: 'سارة', orderId: FAR_ORDER, orderStatus: 'completed' };
  const html = (extra) => page.run(`quickStoreOrderHtml(${JSON.stringify({ ...order, ...extra })})`);
  assert.deepEqual(opens(html({})), ['store:s1', 'user:7001', FAR_ORDER]);
  const far = html({ deliveryElsewhere: true, customerElsewhere: true });
  assert.deepEqual(opens(far), ['store:s1']);
  assert.match(far, /386a1102/);
  assert.match(far, /سارة/);
});

test('a report whose order is from elsewhere: no button to it, above or below, and no link to who is not his', () => {
  const page = screen(['reportReporterName', 'reportReporterLink', 'reportContextHtml', 'incidentRow', 'mapPointLink', 'incidentPersonHtml', 'incidentHtml'], {
    globals: { getReportStatusBadge: () => '' }, more: "const ROLE_KINDS = { provider: 'driver', customer: 'user', store: 'store' };",
  });
  const report = { reportId: 'R1', orderId: FAR_ORDER, category: 'بلاغ', reporterId: { role: 'customer', publicId: '7001', fullName: 'سارة' } };
  const file = (elsewhere) => page.run(`incidentHtml(${JSON.stringify({ ...report, reporterId: { ...report.reporterId, elsewhere } })}, ${JSON.stringify({
    order: { _id: FAR_ORDER, number: '386a1102', area: 'رام الله', elsewhere },
    people: [{ role: 'customer', publicId: '7001', name: 'سارة', area: elsewhere ? '' : 'رام الله', phones: [], elsewhere }],
  })}, 'driver')`);
  assert.equal(pressed(file(false)).filter((name) => name === 'openOrderDetails').length, 2);
  assert.deepEqual(opens(file(false)), ['user:7001', 'user:7001']);
  const far = file(true);
  assert.ok(!pressed(far).includes('openOrderDetails'));
  assert.deepEqual(opens(far), []);
  assert.match(far, /تفاصيله ما بتظهرلك/);
});

test('the driver’s orders: the totals say how many orders they count from elsewhere', async () => {
  const elements = Object.fromEntries(['reportDriverName', 'reportContent', 'reportModal'].map((id) => [id, box()]));
  const open = async (extra, transactions = [{ id: FAR_ORDER, desc: 'طلب', amount: 20 }]) => {
    const page = screen(['viewDriverOrdersViaDB'], { elements, answer: () => ({ driver: { name: 'سامي', driverId: '9', financial: { transactions } }, netProfit: 47, last30Profit: 47, totalCommission: 3, ...extra }) });
    await page.run("viewDriverOrdersViaDB('9')");
    assert.deepEqual(page.said, []);
    return elements.reportContent.innerHTML;
  };
  assert.doesNotMatch(await open({}), /محافظات ثانية/);
  assert.match(await open({ ordersElsewhere: 2 }), /المجاميع بتشمل كمان طلبين من محافظات ثانية/);
  assert.match(await open({ ordersElsewhere: 5 }), /كمان 5 طلبات من/);
  assert.doesNotMatch(await open({ ordersElsewhere: 2, moneyHidden: true }), /المجاميع/, 'no totals, nothing to explain');
  assert.match(await open({ ordersElsewhere: 2 }, []), /لا توجد معاملات مسجلة بمحافظاتك/);
});

test('a group message: he is asked for the governorate before anything is asked or sent', async () => {
  const elements = { t: { value: 'عنوان' }, b: { value: 'نص' }, r: box() };
  const label = box();
  const picks = read('src/public/js/place-picks.js');
  const send = async (governorates, chosen) => {
    const page = screen(['broadcastPeople', 'broadcastCountText', 'renderBroadcastAudience', 'loadBroadcastCounts', 'sendBroadcast', 'setBroadcastButtonBusy'], {
      elements,
      answer: () => ({ all: 3 }),
      globals: { adminAccount: { governorates }, broadcastExtras: () => ({ fields: {} }), broadcastExtrasText: () => '', selectedBroadcastAudience: () => 'all', where: chosen },
      more: `const broadcastsSending = new Set(); const broadcastCounts = {};
        const BROADCAST_TARGETS = { drivers: { title: 't', body: 'b', result: 'r' } };
        const BROADCAST_GROUP_NAMES = { drivers: { all: 'كل السائقين', one: 'سائق', many: 'سائقين' } };
        const broadcastAudienceBox = () => ({ querySelectorAll: () => [] });
        ${picks.slice(0, picks.indexOf('function drawBroadcastPlaces')).replace(/^document\.[\s\S]*?\n\}\);\n/gm, '')}`,
    });
    page.run('document.querySelector = (selector) => (/broadcast-where/.test(selector) ? { querySelector: (one) => (one === "select" ? { value: where } : { querySelectorAll: () => [] }) } : label)'.replace('label', 'globalThis.label'));
    page.run('globalThis').label = label;
    elements.r.textContent = '';
    await page.run("sendBroadcast('drivers')");
    page.run("renderBroadcastAudience('drivers')");
    return { asked: page.said, sent: page.asked.filter((call) => call.method !== 'GET').length, says: elements.r.textContent, button: label.textContent };
  };
  const none = await send(['نابلس', 'جنين'], '');
  assert.deepEqual([none.asked, none.sent], [[], 0]);
  assert.match(none.says, /اختار المحافظة/);
  assert.doesNotMatch(none.button, /كل السائقين/);
  const chosen = await send(['نابلس', 'جنين'], 'جنين');
  assert.match(chosen.asked[0], /كل السائقين في محافظة جنين/);
  assert.match(chosen.button, /في محافظة جنين/);
  // Of all the governorates: everywhere, as before.
  const all = await send([], '');
  assert.match(all.asked[0], /إلى: كل السائقين \(/);
  assert.match(all.button, /^إرسال إلى كل السائقين/);
});

test('the form empty again keeps the only governorate of who has one', () => {
  const source = read('src/public/js/broadcast-form.js');
  const back = (governorates) => {
    const chosen = [];
    const context = vm.createContext({
      adminAccount: { governorates },
      broadcastForms: { users: { now: {}, later: {}, when: {}, box: { set() {} } } },
      broadcastFields: () => ({ title: {}, body: {} }),
      chooseBroadcastWhere: (_target, governorate = '') => chosen.push(governorate),
      chooseBroadcastAudience() {}, drawBroadcastWhen() {},
    });
    vm.runInContext(`${source.match(/function clearBroadcastForm\([\s\S]*?\n\}\n/)[0]}; clearBroadcastForm('users');`, context);
    return chosen;
  };
  assert.deepEqual([back([]), back(['نابلس']), back(['نابلس', 'جنين'])], [[''], ['نابلس'], ['']]);
});

test('«القرى والمدن»: opens on his governorate; adding and fixing only for whoever may, or may ask', async () => {
  const ids = ['page-places', 'placesGovernorate', 'placesSearch', 'placesStopped', 'placesWhole', 'placesList', 'placesStatus', 'placeForm', 'placeFormTitle', 'placeName', 'placeEnglish', 'placeEnglishGroup', 'placeLocationGroup', 'placeLocation', 'placeFormError', 'placeAdd', 'placeFormCancel'];
  const open = async ({ governorates = [], may = false, mayAsk = false }) => {
    const page = openPage({
      files: ['places.js'], ids,
      answers: (url) => ({ body: { governorate: decodeURIComponent(url.split('=')[1]), governorates: [], stopped: [], places: [{ key: 'Beita', name: 'بيتا', fixable: true }] } }),
      globals: { adminAccount: { governorates }, adminCan: (name) => name === 'areas.places' && may, adminCanAskOwner: (name) => name === 'areas.places' && mayAsk, normalizeAreaSearch: (text) => text, formatDisplayDateTime: () => 'وقت' },
    });
    // The rows are written as HTML.
    const { placesList: list, placeAdd: add, placesSearch: search } = page.elements;
    await page.open('places');
    const fix = /صلّح الاسم/.test(list.innerHTML);
    await page.type(search, 'مش موجودة');
    return { asked: decodeURIComponent(page.asked[0].url.split('=')[1]), add: !add.hidden, fix, hint: /أضف قرية/.test(list.innerHTML) };
  };
  assert.deepEqual(await open({ may: true }), { asked: 'القدس', add: true, fix: true, hint: true });
  assert.deepEqual(await open({ governorates: ['نابلس', 'جنين'] }), { asked: 'نابلس', add: false, fix: false, hint: false });
  assert.deepEqual(await open({ governorates: ['نابلس'], mayAsk: true }), { asked: 'نابلس', add: true, fix: true, hint: true });
});

test('the ads: the tracking is not offered to him, and a refusal of it is the server’s words', async () => {
  const tabs = (account) => render(account).match(/<div class="ad-tabs"[^>]*aria-label="الإعلانات"[^>]*>/)[0];
  assert.match(tabs(NABLUS), / hidden>/);
  for (const account of [undefined, EVERYWHERE]) assert.doesNotMatch(tabs(account), / hidden>/);
  assert.match(read('src/public/css/style.css'), /\.ad-tabs\[hidden\] \{ display: none; \}/);

  const elements = Object.fromEntries(['adStatsTotals', 'adStatsList', 'adStatsDaily'].map((id) => [id, box()]));
  const refused = screen(['adStatsDays', 'loadAdStats', 'showAdDaily'], { elements, answer: () => ({ status: 403, success: false, message: 'هاد لكل المنصة' }) });
  await refused.run('loadAdStats()');
  assert.match(elements.adStatsList.innerHTML, /هاد لكل المنصة/);
  await refused.run("showAdDaily('1', 'إعلان')");
  assert.match(elements.adStatsDaily.innerHTML, /هاد لكل المنصة/);
});

test('a form that is for the whole platform is not shown to him: he would fill it in and be refused', () => {
  const more = ['adminAccountRestricted', 'adminCanAskOwner', 'isMoneyPermission', 'adminCan', 'askableChange'].map(fn).join('\n');
  const shown = (governorates, permissions) => {
    const account = dashboardAccount({ id: '1', isOwner: false, permissions, governorates });
    const page = screen([], { more, globals: { adminAccount: { ...account, permissions: new Set(account.permissions), viewPermissions: new Set(account.viewPermissions), notForHim: new Set(account.notForHim) } } });
    const html = render(account);
    return ['id="adForm"', 'id="appUpdateSendButton"'].map((inside) => {
      const card = html.slice(0, html.indexOf(inside)).match(/<div class="(?:add-driver-form|broadcast-form)"[^>]*>/g).pop();
      const permission = card.match(/data-perm="([^"]+)"/)?.[1];
      return !permission || page.run(`adminCan('${permission}') || askableChange('${permission}')`);
    });
  };
  const all = ['ads.view', 'ads.create', 'ads.edit', 'appUpdate.view', 'appUpdate.send'];
  assert.deepEqual(shown(['نابلس'], all), [false, false]);
  assert.deepEqual(shown([], all), [true, true]);
  // Without the permission he may still ask the owner, as before.
  assert.deepEqual(shown([], ['ads.view', 'appUpdate.view']), [true, true]);
});

test('what a page says of itself is what he finds in it', () => {
  const [his, whole] = [render(NABLUS), render(EVERYWHERE)];
  for (const words of ['أضف الناقص وصلّح الاسم الغلط', 'أضف، صلّح اسم، أو وقّف منطقة', 'وكم واحد شافها وضغط عليها', 'ومين شافها وضغطها', 'أصحاب المتاجر: إضافتها وتعديلها']) {
    assert.ok(whole.includes(words) && !his.includes(words), words);
  }
});

test('the money page’s styles: for the owner, whose page it is', () => {
  assert.match(render(undefined), /css\/money-account\.css/);
  assert.match(render({ isOwner: true }), /css\/money-account\.css/);
  for (const account of [NABLUS, EVERYWHERE]) assert.doesNotMatch(render(account), /css\/money-account\.css/);
});

test('an option opened directly: its tab is scrolled to once the window is there', () => {
  const steps = [];
  const optionWindow = { dataset: {}, classList: { contains: () => false, add: () => steps.push('shown') }, querySelector: () => ({}) };
  const page = screen(['showOptionPage'], {
    elements: { optionWindowName: box() },
    globals: {
      optionWindow, switchPage() {}, updatePageTitle() {}, pageNameOf: () => '', loadPageData() {}, history: {},
      markActiveNavigation() {}, subjectTabOf: () => ({ scrollIntoView: () => steps.push('scrolled') }),
    },
    more: "let basePageId = 'home';",
  });
  page.run("showOptionPage('staff', false)");
  assert.deepEqual(steps, ['shown', 'scrolled']);
});
