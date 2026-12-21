// The "بانتظارك" page (الرئيسية, layout B): every kind that waits for a
// decision, each behind the permission of its page; the dashboard opens
// on it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

const { ATTENTION_GROUPS, ITEMS_PER_GROUP, attentionSummary, unseenStaffActivityFilter } = require('../src/services/adminAttention');
const { ruleFor, requiredPermission, ALL_PERMISSIONS } = require('../src/services/adminPermissions');

function renderDashboard(adminAccount) {
  return ejs.render(read('src/views/admin/index.ejs'), {
    csrfToken: 'test-token',
    assetVersion: 'abc123',
    adminTimeFormat: '12h',
    adminAccount,
  }, { filename: path.join(root, 'src/views/admin/index.ejs') });
}

// The kinds: kind -> the page that handles it.
const KIND_PAGES = {
  registrations: 'pending-providers',
  support: 'support-chat',
  'driver-reports': 'driver-reports',
  'user-reports': 'user-reports',
  'deletion-requests': 'deletion-requests',
  'staff-activity': 'staff-activity',
  'staff-requests': 'staff-requests',
  feedback: 'feedback',
  'overdue-orders': 'orders',
  'store-requests': 'store-requests',
  'store-changes': 'store-changes',
  'store-reports': 'store-reports',
  'insurance-cases': 'insurance-cases',
};

test('the page shows the server\'s kinds, in their order, each behind its page permission', () => {
  const main = read('src/public/js/main.js');
  const groups = main.match(/const FOLLOW_UP_GROUPS = Object\.freeze\(\{([\s\S]*?)\n\}\);/)[1];
  const shown = [...groups.matchAll(/^\s+'?([a-z-]+)'?: \{ title: '[^']+',[^\n]*page: '([a-z-]+)'/gm)].map((m) => [m[1], m[2]]);
  assert.deepEqual(shown, ATTENTION_GROUPS.map((group) => [group.key, KIND_PAGES[group.key]]));

  const pagePermissions = (page) => {
    const match = main.match(new RegExp(`\\n  '?${page}'?: \\[([^\\]]*)\\]`));
    return match ? [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : null;
  };
  for (const group of ATTENTION_GROUPS) {
    assert.ok(group.permission === 'owner' || ALL_PERMISSIONS.includes(group.permission), group.key);
    assert.deepEqual(pagePermissions(KIND_PAGES[group.key]), [group.permission], `${group.key} matches its page`);
  }
  assert.equal(ITEMS_PER_GROUP, 5);
});

test('an account allowed none of the kinds gets nothing, and nothing is read for it', async () => {
  // Without a database connection a query would wait forever: the answer
  // comes at once because no kind is loaded at all.
  const none = await attentionSummary({ isOwner: false, permissions: ['drivers.view', 'users.view'] });
  assert.deepEqual(none, { groups: [], total: 0 });
  assert.deepEqual(await attentionSummary(null), { groups: [], total: 0 });
});

test('staff activity waits until the owner has seen it, the owner\'s own never does', () => {
  // Opening a page or a record is in the log, but is not news.
  assert.deepEqual(unseenStaffActivityFilter(null), { actorIsOwner: { $ne: true }, view: { $ne: true } });
  const seen = new Date('2026-12-01T10:00:00Z');
  assert.deepEqual(unseenStaffActivityFilter(seen), { actorIsOwner: { $ne: true }, view: { $ne: true }, at: { $gt: seen } });
  assert.match(read('src/routes/adminStaff.js'), /const unseenFilter = unseenStaffActivityFilter;/);
});

test('the API is open to every signed-in account and filters inside', () => {
  assert.equal(requiredPermission(ruleFor('GET', '/admin/api/attention')), 'self');
  const api = read('src/routes/adminApi.js');
  assert.match(api, /router\.get\('\/attention', async \(req, res\) => \{\r?\n\s+try \{\r?\n\s+const summary = await attentionSummary\(req\.adminUser\);/);
  const service = read('src/services/adminAttention.js');
  assert.match(service, /ATTENTION_GROUPS\.filter\(\(group\) => adminCan\(adminUser, group\.permission\)\)/);
});

test('the page: the first tab of «المتابعة والأرقام», open to whoever may see a kind', () => {
  // The home page is the accounts circle since 2026-12-21 (the owner).
  const html = renderDashboard({ isOwner: true, permissions: [] });
  const home = html.match(/<section class="subject-head" data-subject="overview"[\s\S]*?<\/section>/)[0];
  assert.match(home, /^[\s\S]*?class="subject-tab" data-page="([a-z-]+)"/);
  assert.equal(home.match(/class="subject-tab" data-page="([a-z-]+)"/)[1], 'follow-up');
  assert.match(html, /id="page-follow-up" class="page-section"/);
  assert.match(html, /id="followUpContent"/);

  const main = read('src/public/js/main.js');
  // Any one kind's permission opens the page.
  const page = main.match(/'follow-up': \[([^\]]*)\]/)[1];
  const kindPermissions = [...new Set(ATTENTION_GROUPS.map((group) => group.permission).filter((p) => p !== 'owner'))].sort();
  assert.deepEqual([...page.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(), kindPermissions);

  assert.match(main, /'follow-up': document\.getElementById\('page-follow-up'\)/);
  assert.match(main, /if \(page === 'follow-up'\) loadFollowUp\(\);/);
  assert.match(main, /adminFetch\('\/admin\/api\/attention'\)/);
  assert.match(main, /openFollowUpList: \(key\) => FOLLOW_UP_PERMISSIONS\[key\] \|\| 'owner',/);
  assert.match(main, /openFollowUpChat: 'chat\.view',/);
  assert.match(main, /const adminActionHandlers = Object\.freeze\(\{[\s\S]*?\bopenFollowUpChat,\s+openFollowUpList,[\s\S]*?\}\);/);

  const permissions = main.match(/const FOLLOW_UP_PERMISSIONS = Object\.freeze\(\{([\s\S]*?)\}\);/)[1];
  for (const group of ATTENTION_GROUPS) {
    const key = group.key.includes('-') ? `'${group.key}'` : group.key;
    assert.ok(permissions.includes(`${key}: '${group.permission}'`), group.key);
    assert.match(main, new RegExp(`\\n  ${key.replace(/[-']/g, (c) => `\\${c}`)}: \\{ title: '`), `${group.key} has a title`);
  }

  // A staff account: the page is in the menu like every page; opening one
  // it may not open says so (test/admin-activity-log.test.js).
  const staff = renderDashboard({ isOwner: false, permissions: ['drivers.view'] });
  assert.match(staff, /class="subject-tab" data-page="follow-up"/);
  assert.match(main, /each\('\.subject-tab\[data-page\]', \(element\) => \{\r?\n[^\n]*\r?\n\s+if \(pagesOfTab\.every\(\(page\) => pageHidden\(page\)\)\) hide\(element\);/);
});

test('home shows only the kinds with something waiting, and one all-clear line when none wait', () => {
  // The owner, 2026-12-21: boxes that say 0 are no use on the home page.
  const main = read('src/public/js/main.js');
  const load = main.slice(main.indexOf('async function loadFollowUp()'));
  const body = load.slice(0, load.indexOf('\n}\n'));
  assert.match(body, /const ordered = groups\.filter\(\(g\) => Number\(g\.count\) > 0\);/);
  assert.doesNotMatch(body, /!\(Number\(g\.count\) > 0\)/);
  assert.match(body, /ordered\.length\s*\?\s*ordered\.map\(followUpGroupHtml\)\.join\(''\)\s*:\s*'<p class="follow-up-all-clear">/);
  assert.match(read('src/public/css/style.css'), /\.follow-up-all-clear \{/);
});
