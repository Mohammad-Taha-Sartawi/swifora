// الرئيسية: one big circle of the accounts (the owner, 2026-12-21): stores
// blue, drivers yellow, customers green, the total inside, nothing else.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

function renderDashboard(adminAccount) {
  return ejs.render(read('src/views/admin/index.ejs'), {
    csrfToken: 'test-token',
    assetVersion: 'abc123',
    adminTimeFormat: '12h',
    adminAccount,
  }, { filename: path.join(root, 'src/views/admin/index.ejs') });
}

// renderHomeCircle from main.js, run against a small fake page.
function circlePage() {
  const main = read('src/public/js/main.js').replace(/\r\n/g, '\n');
  const start = main.indexOf('function renderHomeCircle(data) {');
  const source = main.slice(start, main.indexOf('\n}\n', start) + 3);
  const element = () => ({
    hidden: false,
    textContent: '',
    attributes: {},
    props: {},
    classes: new Set(),
    style: { setProperty(name, value) { this.owner.props[name] = value; } },
    classList: { toggle(name, on) { this.owner.classes[on ? 'add' : 'delete'](name); } },
    setAttribute(name, value) { this.attributes[name] = value; },
  });
  const make = () => {
    const e = element();
    e.style.owner = e;
    e.classList.owner = e;
    return e;
  };
  const byId = {};
  for (const id of ['homeCircle', 'homeCircleTotal', 'homeCircleStores', 'homeCircleDrivers', 'homeCircleUsers', 'homeCircleNote']) byId[id] = make();
  const items = { stores: make(), drivers: make(), users: make() };
  const document = {
    getElementById: (id) => byId[id] || null,
    querySelector: (selector) => items[selector.match(/data-home-kind="([a-z]+)"/)[1]],
  };
  const render = new Function('document', `${source}\nreturn renderHomeCircle;`)(document);
  return { render, byId, items };
}

test('the circle: each kind takes its share, in order stores, drivers, customers', () => {
  const { render, byId, items } = circlePage();
  render({ totalStores: 1, totalDrivers: 60, totalUsers: 24 });
  assert.equal(byId.homeCircleTotal.textContent, '85');
  assert.equal(byId.homeCircleStores.textContent, '1');
  assert.equal(byId.homeCircleDrivers.textContent, '60');
  assert.equal(byId.homeCircleUsers.textContent, '24');
  assert.deepEqual(byId.homeCircle.props, {
    '--home-stores-end': `${(1 / 85 * 360).toFixed(2)}deg`,
    '--home-drivers-end': `${(61 / 85 * 360).toFixed(2)}deg`,
    '--home-users-end': '360.00deg',
  });
  assert.equal(byId.homeCircle.attributes['aria-label'], 'المتاجر 1، السائقين 60، الزبائن 24');
  assert.ok(Object.values(items).every((item) => !item.hidden));
  assert.equal(byId.homeCircleNote.hidden, true);
  assert.equal(byId.homeCircle.classes.has('home-circle-empty'), false);
});

test('the circle: a kind this account may not see stays out; none at all says so', () => {
  const page = circlePage();
  // No stores.view: the answer has no totalStores.
  page.render({ totalDrivers: 3, totalUsers: 1 });
  assert.equal(page.items.stores.hidden, true);
  assert.equal(page.byId.homeCircleTotal.textContent, '4');
  assert.equal(page.byId.homeCircle.props['--home-stores-end'], '0.00deg');
  assert.equal(page.byId.homeCircle.props['--home-drivers-end'], '270.00deg');

  const none = circlePage();
  none.render({});
  assert.ok(Object.values(none.items).every((item) => item.hidden));
  assert.equal(none.byId.homeCircleNote.hidden, false);
  assert.equal(none.byId.homeCircle.classes.has('home-circle-empty'), true);
  assert.equal(none.byId.homeCircleTotal.textContent, '0');
});

test('الرئيسية is the circle alone and the dashboard opens on it', () => {
  const html = renderDashboard();
  const home = html.slice(html.indexOf('<div id="page-home" class="page-section">'), html.indexOf('<div id="page-dashboard"'));
  assert.match(home, /id="homeCircle" role="img"/);
  // Each number opens its list (the owner: link everything).
  assert.match(home, /data-goto-page="stores" data-home-kind="stores"/);
  assert.match(home, /data-goto-page="drivers" data-home-kind="drivers"/);
  assert.match(home, /data-goto-page="users" data-home-kind="users"/);
  assert.doesNotMatch(home, /followUp|homeCounters|stat-card/);

  const css = read('src/public/css/style.css');
  assert.match(css, /\.subject-head\.subject-head-bare \{ display: none; \}/);
  assert.match(css, /--home-stores-color: #2f80ed;/);
  assert.match(css, /--home-drivers-color: #f2c94c;/);
  assert.match(css, /--home-users-color: #27ae60;/);
  assert.match(css, /conic-gradient\(var\(--home-stores\) 0deg var\(--home-stores-end\), var\(--home-drivers\) var\(--home-stores-end\) var\(--home-drivers-end\), var\(--home-users\) var\(--home-drivers-end\) var\(--home-users-end\)\)/);

  const main = read('src/public/js/main.js');
  assert.match(main, /home: document\.getElementById\('page-home'\),/);
  assert.match(main, /if \(page === 'dashboard' \|\| page === 'home'\) loadDashboardStats\(\{ live: true \}\);/);
  // Every stats load (and the live updates that trigger it) redraws it.
  assert.match(main, /showDashboardStatsProblem\(false\);\r?\n\s+renderHomeCircle\(data\);/);
  assert.match(main, /navigateTo\('home', \{ push: false \}\);/);
});

test('the top bar names الرئيسية once (not «الرئيسية · الرئيسية»)', () => {
  const main = read('src/public/js/main.js');
  assert.match(main, /const sameName = section === subject;\r?\n\s+titleEl\.textContent = subject;\r?\n\s+subtitleEl\.textContent = sameName \? '' : section;/);
  assert.match(main, /setBaseDocumentTitle\(sameName \? `\$\{subject\} — سويفورا` : `\$\{section\} — \$\{subject\} — سويفورا`\);/);
  // An empty subtitle drops its «·» too.
  assert.match(read('src/public/css/style.css'), /\.app-topbar p#pageSubtitle:empty::before \{ content: none; \}/);
});
