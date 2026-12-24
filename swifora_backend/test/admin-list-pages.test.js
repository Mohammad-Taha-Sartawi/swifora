// Dashboard lists come in pages (services/listPage.js): the request's page
// and page size are clamped, and every list the dashboard shows has a pager
// instead of a fixed limit that hid the rows past it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backendRoot = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(backendRoot, file), 'utf8');

const { pageRequest, pageInfo, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MAX_PAGE } = require('../src/services/listPage');

test('pageRequest: page 1 of 50 by default, values clamped, repeated keys use the first', () => {
  assert.equal(DEFAULT_PAGE_SIZE, 50);
  assert.equal(MAX_PAGE_SIZE, 100);
  assert.deepEqual(pageRequest({}), { page: 1, pageSize: 50, skip: 0 });
  assert.deepEqual(pageRequest({ page: '3' }), { page: 3, pageSize: 50, skip: 100 });
  assert.deepEqual(pageRequest({ page: '2', pageSize: '10' }), { page: 2, pageSize: 10, skip: 10 });
  assert.equal(pageRequest({ pageSize: '100000' }).pageSize, MAX_PAGE_SIZE);
  assert.equal(pageRequest({ pageSize: '0' }).pageSize, 1);
  assert.equal(pageRequest({ page: '0' }).page, 1);
  assert.equal(pageRequest({ page: '-4' }).page, 1);
  assert.equal(pageRequest({ page: 'abc' }).page, 1);
  assert.equal(pageRequest({ page: '99999999' }).page, MAX_PAGE);
  assert.equal(pageRequest({ page: ['2', '7'] }).page, 2);
  assert.equal(pageRequest({ page: { $gt: 1 } }).page, 1);
  assert.equal(pageRequest({}, { defaultSize: 20 }).pageSize, 20);
  assert.equal(pageRequest(undefined).page, 1);
});

test('pageInfo: total, page, pages (at least 1) and the page size', () => {
  assert.deepEqual(pageInfo(0, { page: 1, pageSize: 50 }), { total: 0, page: 1, pages: 1, pageSize: 50 });
  assert.deepEqual(pageInfo(120, { page: 2, pageSize: 50 }), { total: 120, page: 2, pages: 3, pageSize: 50 });
  assert.deepEqual(pageInfo(100, { page: 1, pageSize: 50 }), { total: 100, page: 1, pages: 2, pageSize: 50 });
});

test('no dashboard list stops at a fixed number of rows any more', () => {
  const paged = [
    'src/routes/adminOrders.js',
    'src/routes/adminUsers.js',
    'src/routes/adminDrivers.js',
    'src/routes/adminAccountReports.js',
    'src/routes/adminChat.js',
    'src/routes/adminDeletionRequests.js',
    'src/routes/adminFeedback.js',
    'src/routes/adminBroadcast.js',
  ];
  for (const file of paged) {
    const source = read(file);
    assert.match(source, /require\('\.\.\/services\/listPage'\)/, file);
    assert.match(source, /pageRequest\(/, file);
    assert.match(source, /pageInfo\(total, paging\)/, file);
    assert.doesNotMatch(source, /\.limit\((?:200|300|500|LIST_LIMIT)\)/, file);
  }
});

test('the dashboard shows a pager under every paged list', () => {
  const main = read('src/public/js/main.js');
  const css = read('src/public/css/style.css');

  assert.match(main, /function listPagerHtml\(list, data/);
  assert.match(main, /صفحة \$\{escapeHtml\(page\)\} من \$\{escapeHtml\(pages\)\}/);
  assert.match(main, /العدد الكلي: /);
  assert.match(main, /data-admin-action="goToListPage"/);
  assert.match(main, /const adminActionHandlers = Object\.freeze\(\{[\s\S]*?\bgoToListPage,[\s\S]*?\}\);/);
  assert.match(main, /goToListPage: \(list\) => LIST_PAGER_PERMISSIONS\[list\] \|\| 'owner',/);

  const loaders = main.match(/const LIST_PAGER_LOADERS = Object\.freeze\(\{([\s\S]*?)\}\);/)[1];
  const permissions = main.match(/const LIST_PAGER_PERMISSIONS = Object\.freeze\(\{([\s\S]*?)\}\);/)[1];
  const lists = [
    'orders', 'drivers', 'users', 'driversModal', 'invoices', 'feedback',
    'deletion-requests', 'broadcast-drivers', 'broadcast-users', 'chat',
  ];
  for (const list of lists) {
    const key = list.includes('-') ? `'${list}'` : list;
    assert.ok(loaders.includes(`${key}: (page) =>`), `loader for ${list}`);
    assert.ok(permissions.includes(`${key}: '`), `permission for ${list}`);
    assert.ok(main.includes(`listPagerHtml('${list}'`) || list.startsWith('broadcast-'), `pager for ${list}`);
  }
  assert.match(main, /listPagerHtml\(list, data\)/, 'broadcast archive pager');

  // Each list asks the server for a page.
  assert.match(main, /params\.set\('page', String\(listPageToLoad\('orders', page\)\)\);/);
  // With «بالشهر المجاني بس» on: &free=on (2026-12-19). The filters chosen
  // above the list come after it (2026-12-24).
  assert.match(main, /adminFetch\(`\/admin\/drivers\?page=\$\{listPageToLoad\('drivers', page\)\}\$\{freeMonthFilter\.drivers \? '&free=on' : ''\}\$\{listFilterQuery\('drivers'\)\}`\)/);
  assert.match(main, /adminFetch\(`\/admin\/users\?page=\$\{listPageToLoad\('users', page\)\}\$\{listFilterQuery\('users'\)\}`\)/);
  // A new search or filter starts from page 1.
  assert.match(main, /addEventListener\('click', \(\) => loadOrders\(1\)\)/);
  assert.match(main, /addEventListener\('change', \(\) => loadFeedback\(1\)\)/);

  assert.match(css, /\.list-pager \{/);
  assert.match(css, /\.list-pager-btn:disabled \{/);
});
