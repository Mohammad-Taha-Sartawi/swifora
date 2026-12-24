// Where the packages of 2026-12-24 meet: the pages, permissions, alerts,
// notices, emails and reasons one of them brought are known to the parts
// another one built. (What they do together: integration/staff-work-time,
// staff-alerts, staff-approval-rules, staff-request-purge, driver-papers,
// outside-governorate and legal-consent.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const { PAGES } = require('../src/services/adminUiLabels');
const { ALL_PERMISSIONS, PERMISSION_GROUPS, ROUTE_RULES, ruleFor } = require('../src/services/adminPermissions');
const { ACTIONS } = require('../src/services/approvalRules');
const { KINDS } = require('../src/services/adminAlerts');
const { pageOf: emailsPage } = require('../src/services/emailTexts');
const { NOTICES } = require('../src/services/noticeRegistry');
const { listTemplates } = require('../src/services/permissionTemplates');

const src = path.join(__dirname, '../src');
const read = (file) => fs.readFileSync(path.join(src, file), 'utf8').replace(/\r\n/g, '\n');
const page = (adminAccount) => ejs.render(read('views/admin/index.ejs'), {
  csrfToken: 'x', assetVersion: '1', adminTimeFormat: '12h', adminAccount,
}, { filename: path.join(src, 'views/admin/index.ejs') });

// The page -> what its list is read from.
const NEW_PAGES = Object.freeze({
  'refused-signups': 'GET /admin/refused-signups', 'outside-drivers': 'GET /admin/drivers/outside', 'fake-places': 'GET /admin/drivers/fake-places',
  'driver-papers': 'GET /admin/driver-papers', 'add-customer': 'POST /admin/users', 'notice-texts': 'GET /admin/texts/notices',
  'email-texts': 'GET /admin/texts/emails', 'ready-texts': 'GET /admin/ready-texts/manage', 'support-names': 'GET /admin/money-settings/support-names',
  'legal-versions': 'GET /admin/legal-versions', 'ad-display': 'GET /admin/money-settings/ad-display',
  'app-features': 'PUT /admin/maintenance/features/chat', problems: 'GET /admin/problems', 'backup-status': 'GET /admin/server-health/backup',
  'staff-approvals': 'GET /admin/approval-rules',
});

test('every page is named in the staff log, sits in the menu and the search, and opens for whoever may read it', () => {
  const html = page({ isOwner: true });
  const drawn = [...html.matchAll(/id="page-([a-z-]+)"/g)].map((match) => match[1]);
  assert.deepEqual(drawn.filter((name) => !PAGES[name]), []);
  // The search offers the tabs of the menu; an adding panel has a button in it.
  const tabs = new Set([...html.matchAll(/class="subject-tab" data-page="([a-z-]+)"/g)].map((match) => match[1]));
  const staff = page({ isOwner: false, permissions: [...ALL_PERMISSIONS] });
  for (const [name, call] of Object.entries(NEW_PAGES)) {
    // («إضافة زبون» is a window over the page, opened by a tile.)
    const tile = name === 'add-customer';
    assert.ok(tile || drawn.includes(name), name);
    assert.ok(tile ? html.includes('data-subject-action="add-customer"') : tabs.has(name), `${name} in the menu`);
    const { permission } = ruleFor(...call.split(' ')).rule;
    const [, opens] = PAGES[name];
    if (permission !== 'self') assert.deepEqual(opens, [permission], name);
    // An owner's page is not even in what a staff member gets.
    if (!tile) assert.equal(staff.includes(`id="page-${name}"`), !opens.includes('owner'), name);
  }
});

test('the search in the top bar finds the new pages and «إضافة زبون», only what this account sees', () => {
  const main = read('public/js/main.js');
  const from = main.indexOf('function globalSearchOptions(query)');
  const html = page({ isOwner: true });
  const classList = (hidden) => ({ contains: (name) => hidden && name === 'perm-hidden' });
  const search = (query, hidden = []) => {
    const context = vm.createContext({
      normalizeAreaSearch: (text) => String(text),
      pageNameOf: (name) => PAGES[name][0],
      document: {
        querySelectorAll: (selector) => (selector.startsWith('.subject-tab')
          ? [...html.matchAll(/class="subject-tab" data-page="([a-z-]+)"/g)].map(([, name]) => ({ dataset: { page: name }, classList: classList(hidden.includes(name)) }))
          : [...html.matchAll(/data-subject-action="([a-z-]+)">[\s\S]*?option-tile-name">([^<]+)</g)].map(([, name, label]) => ({ dataset: { subjectAction: name }, textContent: label, classList: classList(hidden.includes(name)) }))),
      },
    });
    vm.runInContext(main.slice(from, main.indexOf('\n}', from) + 2), context);
    return Array.from(context.globalSearchOptions(query), (option) => option.page);
  };
  for (const name of Object.keys(NEW_PAGES)) assert.ok(search(PAGES[name][0]).includes(name), name);
  assert.deepEqual(search('إضافة زبون', ['add-customer']), []);
});

test('every new permission is explained, asked for and in a ready template', async () => {
  const known = new Set(PERMISSION_GROUPS.flatMap((group) => group.permissions.map((permission) => permission.key)));
  const templates = await listTemplatesUsual();
  for (const key of ['users.add', 'reports.open', 'reports.assign', 'feedback.reply']) {
    assert.ok(known.has(key), key);
    assert.ok(templates.some((template) => template.permissions.includes(key)), `${key} in a template`);
    assert.ok([...ACTIONS.values()].some((action) => action.permissions.includes(key)), `${key} in «شو بده موافقتك»`);
  }
  for (const rule of ['POST /admin/refused-signups/drivers/:id/return', 'POST /admin/refused-signups/stores/:id/return',
    'PUT /admin/drivers/:id/outside/ban', 'PUT /admin/drivers/:id/badge-conditions/:key', 'POST /admin/driver-papers/:id/seen',
    'POST /admin/broadcast/:target/scheduled', 'PUT /admin/reports/:id/holder']) {
    assert.ok([...ACTIONS.values()].some((action) => action.rules.includes(rule)), rule);
  }
  // Nothing of the owner's alone is offered there.
  const owners = new Set(ROUTE_RULES.filter((rule) => rule.permission === 'owner').map((rule) => `${rule.method} ${rule.path}`));
  assert.deepEqual([...ACTIONS.values()].flatMap((action) => action.rules).filter((rule) => owners.has(rule)), []);
});

/** The ready templates, without the database (the owner's own are none). */
async function listTemplatesUsual() {
  const settings = require('../src/models/OwnerSetting');
  const { findOne } = settings;
  settings.findOne = () => ({ lean: async () => null, select() { return this; } });
  try {
    return await listTemplates();
  } finally {
    settings.findOne = findOne;
  }
}

test('the page an alert opens is there, and the notices about work, freezes and terms are only reworded', () => {
  for (const [kind, { page: opens }] of Object.entries(KINDS)) assert.ok(PAGES[opens], kind);
  for (const key of ['papers_asked', 'papers_day_before', 'papers_stopped', 'papers_back', 'papers_day_cancelled',
    'outside_switched_off', 'outside_forbidden', 'outside_still_forbidden', 'outside_allowed', 'legal_changed']) {
    assert.equal(NOTICES[key].lock, true, key);
  }
});

test('every email to a customer, a driver or a store has its words on the owner\'s page', () => {
  const mailer = read('services/passwordRecoveryMailer.js');
  const listed = emailsPage({}).entries.map((entry) => entry.key).sort();
  const sent = [...mailer.matchAll(/sendWords\(([\s\S]*?)\);/g)].flatMap((call) => [...call[1].matchAll(/'([a-z]+_[a-z_]+)'/g)].map((match) => match[1]));
  assert.deepEqual([...new Set(sent)].sort(), listed);
  // Written there and not on the page: the dashboard's own password (its link, and that it changed) and the server's alerts, all to the owner.
  assert.equal((mailer.match(/return deliver\(\{/g) || []).length - 1, 3);
  // And nobody else sends mail.
  const senders = fs.readdirSync(src, { recursive: true }).filter((file) => file.endsWith('.js') && !file.startsWith('public'))
    .filter((file) => /createTransport\(|\.sendMail\(/.test(read(file)));
  assert.deepEqual(senders.map((file) => path.basename(file)), ['passwordRecoveryMailer.js']);
});

test('forbidding a driver outside his governorate offers the owner\'s ready reasons', () => {
  const asked = [];
  const listeners = {};
  const button = { disabled: false };
  const reason = { value: 'سبب', closest: () => ({ after: (row) => { asked.push(row); } }) };
  const form = { elements: { reason }, addEventListener: (type, run) => { listeners[type] = run; }, querySelector: () => button };
  const calls = [];
  let closed = 0;
  const context = vm.createContext({
    escapeHtml: String, document: { addEventListener() {}, querySelectorAll: () => [] }, console, encodeURIComponent,
    openActionPopup: () => ({ content: { querySelector: () => form }, close: () => { closed += 1; } }),
    readyReasonButtons: (key, input) => { assert.equal(input, reason); return `row of ${key}`; },
    adminFetch: async (url, options) => { calls.push([options.method, url, JSON.parse(options.body)]); return { ok: true, json: async () => ({ success: true, message: 'x' }) }; },
    adminAlert: async () => {},
  });
  vm.runInContext(read('public/js/account-parts.js'), context);
  context.openOutsideForbid({ kind: 'driver', id: 'd1', name: 'سامي' });
  assert.deepEqual(asked, ['row of outside-ban']);
  return listeners.submit({ preventDefault() {} }).then(() => {
    assert.deepEqual(calls[0], ['PUT', '/admin/drivers/d1/outside/ban', { reason: 'سبب' }]);
    assert.equal(closed, 1);
  });
});

test('every action of the dashboard is there when main.js loads, before the scripts after it', () => {
  // A name that only a later script has stops main.js in the middle, and the whole dashboard with it.
  const main = read('public/js/main.js');
  const from = main.indexOf('const adminActionHandlers = Object.freeze({');
  const names = [...main.slice(from, main.indexOf('\n});', from)).matchAll(/^ {2}(\w+),$/gm)].map(([, name]) => name);
  assert.ok(names.length > 170, String(names.length));
  assert.deepEqual(names.filter((name) => !new RegExp(`^(?:async )?function ${name}\\(`, 'm').test(main)), []);
  // And no later script takes the place of one of them.
  const later = fs.readdirSync(path.join(src, 'public/js')).filter((file) => file.endsWith('.js') && file !== 'main.js').map((file) => read(`public/js/${file}`)).join('\n');
  assert.deepEqual(names.filter((name) => new RegExp(`^(?:async )?function ${name}\\(`, 'm').test(later)), []);
});

test('a hidden button of the team\'s windows is not seen, and the hint under a list does not climb on it', () => {
  const css = read('public/css/style.css');
  assert.match(css, /^\.staff-btn\[hidden\] \{ display: none; \}$/m);
  assert.match(css, /^\.badge-conditions \+ \.acct-hint \{ margin-top: 8px; \}$/m);
});
