// The file tidied (the owner, 2026-12-21, «رتب الملف الشخصي»): one card on
// top, the key figures under it, then tabs that show one group of sections
// at a time; phones keep their tiles.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const main = fs.readFileSync(path.join(root, 'src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');
const pageJs = fs.readFileSync(path.join(root, 'src/public/js/account-page.js'), 'utf8').replace(/\r\n/g, '\n');
const css = fs.readFileSync(path.join(root, 'src/public/css/style.css'), 'utf8').replace(/\r\n/g, '\n');

function fnIn(source, name) {
  const match = source.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}
const groups = pageJs.slice(pageJs.indexOf('const ACCOUNT_TAB_GROUPS'), pageJs.indexOf(']);', pageJs.indexOf('const ACCOUNT_TAB_GROUPS')) + 3);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function load(names) {
  const context = { escapeHtml };
  vm.runInNewContext(`${groups}\n${names.map((name) => fnIn(pageJs, name)).join('\n')}\nthis.out = { ${names.join(', ')}, ACCOUNT_TAB_GROUPS };`, context);
  return context.out;
}

test('the page: the top card, then the figures, then the tabs and the sections', () => {
  const context = { escapeHtml };
  vm.runInNewContext(`${fnIn(main, 'accountPage')}\nthis.accountPage = accountPage;`, context);
  const section = (key) => `<section class="acct-section" data-section="${key}"></section>`;
  const html = context.accountPage({ kind: 'driver', id: 'd1', header: '<header class="acct-head"></header>', quick: '<div class="acct-quick"></div>', sections: [section('summary'), section('orders'), '', section('notes')] });
  const at = (text) => html.indexOf(text);
  assert.ok(at('class="acct-top"') < at('acct-head') && at('acct-head') < at('acct-quick'));
  assert.ok(at('acct-quick') < at('data-section="summary"') && at('data-section="summary"') < at('class="acct-layout"'));
  assert.ok(at('class="acct-tabs" role="tablist"') > at('class="acct-layout"'));
  assert.equal(html.split('data-section="summary"').length, 2, 'the figures once, above the tabs');
  assert.ok(at('data-section="orders"') > at('class="acct-body"') && at('data-section="notes"') > at('data-section="orders"'));
});

test('each section goes to its tab; anything else to «البيانات والحساب»', () => {
  const { accountTabOf, ACCOUNT_TAB_GROUPS } = load(['accountTabOf']);
  assert.deepEqual([...ACCOUNT_TAB_GROUPS].map((group) => group.label), ['الطلبات', 'المتجر', 'الفلوس والتأمين', 'التواصل', 'التقييمات', 'الشكاوى', 'البيانات والحساب', 'ملاحظات الفريق']);
  const expect = { orders: 'orders', driverRatings: 'orders', store: 'store', hours: 'store', ratings: 'store', 'driver-ratings': 'ratings', owner: 'store', money: 'money', insurance: 'money', support: 'contact', direct: 'contact', reports: 'reports', personal: 'account', 'name-request': 'account', changes: 'account', manage: 'account', devices: 'account', danger: 'account', notes: 'notes', other: 'account' };
  for (const [key, tab] of Object.entries(expect)) assert.equal(accountTabOf(key), tab, key);
});

/** A tiny stand-in for the page: sections and a tab bar. */
function fakeCard(keys, counts = {}) {
  const el = (dataset = {}) => {
    const classes = new Set();
    const attrs = {};
    return { dataset, classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) }, setAttribute: (k, v) => { attrs[k] = v; }, attrs };
  };
  const parts = keys.map((key) => el(Object.assign({ section: key }, counts[key] ? { indexCount: String(counts[key]) } : {})));
  const bar = { innerHTML: '' };
  const badges = {};
  const card = {
    dataset: { accountId: 'a1' },
    parts,
    badges,
    querySelector(selector) {
      if (selector === '.acct-tabs') return bar;
      if (selector === '.acct-body') return { children: parts };
      const badge = selector.match(/data-tab-for="([a-z]+)"\] \.acct-index-count/);
      if (badge && bar.innerHTML.includes(`data-tab-for="${badge[1]}"`)) return (badges[badge[1]] ||= { hidden: true, textContent: '' });
      return null;
    },
    querySelectorAll(selector) {
      if (selector === '.acct-body > [data-section]') return parts;
      const tab = selector.match(/\[data-tab="([a-z]+)"\]/);
      if (tab) return parts.filter((part) => part.dataset.tab === tab[1]);
      if (selector === '.acct-tabs [data-tab-for]') return [];
      return [];
    },
  };
  return { card, bar };
}

test('the tabs: only those with sections, the first open, one group shown, the waiting count on its tab', () => {

  const { card, bar } = fakeCard(['support', 'orders', 'reports', 'money', 'insurance', 'direct', 'personal', 'manage', 'notes', 'devices', 'danger'], { support: 3 });
  const context = { escapeHtml, accountTabOpen: null };
  vm.runInNewContext(`${groups}\n${['accountTabOf', 'buildAccountTabs', 'openAccountTab', 'updateAccountTabCount'].map((n) => fnIn(pageJs, n)).join('\n')}\nthis.build = buildAccountTabs; this.open = openAccountTab;`, context);
  context.build(card);
  const tabs = [...bar.innerHTML.matchAll(/data-tab-for="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabs, ['orders', 'money', 'contact', 'reports', 'account', 'notes'], 'no «المتجر» tab on a driver');
  assert.equal(card.dataset.tabOpen, 'orders');
  const shown = () => card.parts.filter((part) => part.classList.contains('acct-tab-current')).map((part) => part.dataset.section);
  assert.deepEqual(shown(), ['orders']);
  assert.equal(card.badges.contact.textContent, '3');
  assert.equal(card.badges.contact.hidden, false);
  assert.equal(card.badges.orders.hidden, true);
  context.open(card, 'account');
  assert.deepEqual(shown(), ['personal', 'manage', 'devices', 'danger']);
  // Drawn again after an action: the same tab stays open.
  const again = fakeCard(['orders', 'personal', 'notes']);
  again.card.dataset.accountId = 'a1';
  context.build(again.card);
  assert.equal(again.card.dataset.tabOpen, 'account');
});

test('wiring: tab clicks, jumps open the right tab, the counts reach the tab; CSS only on a computer', () => {
  assert.match(pageJs, /buildAccountIndex\(card\);\n\s*buildAccountTabs\(card\);/);
  assert.match(pageJs, /const tab = event\.target\.closest\('\.acct-tabs \[data-tab-for\]'\);\n\s*if \(tab\) \{\n\s*openAccountTab\(card, tab\.dataset\.tabFor\);/);
  assert.match(fnIn(pageJs, 'jumpToAccountSection'), /if \(part\.dataset\.tab\) openAccountTab\(card, part\.dataset\.tab\);/);
  assert.match(fnIn(pageJs, 'setAccountIndexCount'), /updateAccountTabCount\(card, accountTabOf\(key\)\)/);
  assert.match(css, /\.acct-tabs \{ display: none; \}\n@media \(min-width: 761px\) \{/);
  const desktop = css.slice(css.indexOf('@media (min-width: 761px) {\n  .acct-top'));
  for (const rule of ['.acct-layout > .acct-index { display: none; }', '.acct-page[data-tab-open] .acct-body > [data-section]:not(.acct-tab-current) { display: none; }', '.acct-page > .acct-summary > h5 { display: none; }']) {
    assert.ok(desktop.includes(rule), rule);
  }
});
