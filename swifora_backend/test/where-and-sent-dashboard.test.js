// The dashboard side of 2026-12-24: «وين؟» of a group message, «عدّل النص»
// and «اسحب الرسالة», «دوام الدعم», and «وين بيظهر؟» of an ad. The server's
// side: integration/broadcast-places, support-hours, ad-store-link.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const { ruleFor, requiredPermission } = require('../src/services/adminPermissions');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const picks = read('src/public/js/place-picks.js');
const changes = read('src/public/js/broadcast-changes.js');
const render = (adminAccount) => ejs.render(read('src/views/admin/index.ejs'), {
  csrfToken: 't', assetVersion: 'v1', adminTimeFormat: '12h', adminAccount,
}, { filename: path.join(root, 'src/views/admin/index.ejs') });

test('who may: a sent message as sending to its group; the support hours the owner', () => {
  const need = (method, url, params) => requiredPermission(ruleFor(method, url), params);
  assert.equal(need('GET', '/admin/broadcast/places'), 'self');
  assert.equal(need('GET', '/admin/money-settings/support-hours'), 'owner');
  assert.equal(need('PUT', '/admin/money-settings/support-hours'), 'owner');
  const context = vm.createContext({});
  vm.runInContext(`${main.match(/const ACTION_PERMISSIONS = [\s\S]*?\n\}(?:\))?;\n/)[0]}; this.p = ACTION_PERMISSIONS;`, context);
  for (const action of ['sendBroadcast', 'editBroadcast', 'withdrawBroadcast']) {
    assert.deepEqual(['drivers', 'users', 'stores'].map((t) => context.p[action](t)), ['broadcast.drivers', 'broadcast.users', 'broadcast.stores'], action);
  }
});

test('the page: everywhere is the default in every form; staff never get the support hours', () => {
  const owner = render();
  for (const target of ['drivers', 'users', 'stores']) {
    assert.match(owner, new RegExp(`data-broadcast-where="${target}"[\\s\\S]{0,200}<option value="">كل المحافظات</option></select>\\s*<div class="place-picks" data-where-places hidden>`));
  }
  assert.match(owner, /<select id="adWhere">\s*<option value="">كل المحافظات<\/option>/);
  assert.match(owner, /id="adGovernorates"[^>]*hidden/);
  assert.match(owner, /id="page-support-hours" class="page-section"/);
  for (const name of ['place-picks', 'broadcast-changes']) assert.ok(owner.indexOf(`/js/${name}.js?v=v1`) > owner.indexOf('/js/main.js'), name);
  assert.doesNotMatch(render({ isOwner: false, permissions: ['broadcast.view', 'chat.view'] }), /support-hours/);
  for (const source of [picks, changes]) assert.doesNotMatch(source, /\.style\.|style=|\son[a-z]+=/);
});

// ---- the scripts, against a stand-in for the page ----

function setUp(script, extra = {}) {
  const calls = [];
  const said = [];
  const asked = [];
  let answer = () => ({ success: true });
  const context = vm.createContext({
    URLSearchParams,
    document: { querySelectorAll: () => [], querySelector: () => null, getElementById: () => null, addEventListener: () => {} },
    adminFetch: async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', body: init.body && JSON.parse(init.body) });
      const { status = 200, ...data } = answer();
      return { ok: status < 400, status, json: async () => data };
    },
    adminConfirm: async (text) => { asked.push(text); return context.yes !== false; },
    adminAlert: (text) => said.push(text),
    formatDisplayDateTime: (value) => `[${value}]`,
    adminActionCapability: 'cap',
    loadBroadcastArchive: (target) => calls.push({ archive: target }),
    // js/broadcast-form.js, without a picture.
    broadcastRequest: async (method, fields) => ({ method, body: JSON.stringify(fields) }),
    ...extra,
  });
  vm.runInContext(main.match(/function escapeHtml\([\s\S]*?\n\}\n/)[0], context);
  vm.runInContext(script, context);
  return { context, calls, said, asked, answers: (next) => { answer = next; }, run: (code) => vm.runInContext(code, context) };
}

const whereBox = (governorate, ticked = []) => ({
  querySelector: (selector) => (selector === 'select'
    ? { value: governorate }
    : { querySelectorAll: () => ticked.map((value) => ({ value })) }),
});

test('«وين؟»: nothing chosen is everywhere; a place goes to the counts, the question and the message', () => {
  const page = setUp(picks);
  page.run("pickableGovernorates = [{ name: 'نابلس', places: [{ key: 'Beita', name: 'بيتا' }, { key: 'Huwara', name: 'حوارة' }] }]");
  const at = (governorate, ticked) => {
    page.context.document.querySelector = () => whereBox(governorate, ticked);
    return ['broadcastPlace', 'broadcastPlaceQuery', 'broadcastPlaceText'].map((name) => page.run(`JSON.stringify(${name}('users'))`)).map((text) => JSON.parse(text));
  };
  assert.deepEqual(at(''), [null, '', '']);
  assert.deepEqual(at('نابلس'), [{ governorate: 'نابلس', areas: [] }, `?governorate=${encodeURIComponent('نابلس')}`, ' في محافظة نابلس']);
  assert.deepEqual(at('نابلس', ['Beita', 'Huwara']), [
    { governorate: 'نابلس', areas: ['Beita', 'Huwara'] },
    `?governorate=${encodeURIComponent('نابلس')}&area=Beita&area=Huwara`,
    ' في نابلس: بيتا، حوارة',
  ]);
  assert.match(main, /const groupName = `\$\{BROADCAST_GROUP_NAMES\[target\]\[audience\]\}\$\{broadcastPlaceText\(target\)\}`/, 'the question names the group with its place');
});

test('numbers of the place before never land on the new one', async () => {
  let query = '?governorate=A';
  const context = vm.createContext({
    broadcastPlaceQuery: () => query,
    renderBroadcastAudience: () => {}, broadcastAudienceBox: () => ({}),
    adminFetch: async () => { query = '?governorate=B'; return { ok: true, json: async () => ({ all: 9 }) }; },
  });
  vm.runInContext(`const broadcastCounts = {}; ${main.match(/async function loadBroadcastCounts\([\s\S]*?\n\}\n/)[0]}; this.counts = broadcastCounts;`, context);
  await vm.runInContext("loadBroadcastCounts('users')", context);
  assert.deepEqual(Object.keys(context.counts), []);
});

test('an ad: all, some, or none ticked', () => {
  const page = setUp(picks);
  const elements = { adWhere: { value: '' }, adGovernorates: { querySelectorAll: () => [{ value: 'نابلس' }, { value: 'جنين' }] } };
  page.context.document.getElementById = (id) => elements[id];
  assert.equal(page.run('adGovernoratesFromForm()'), '', 'everywhere is sent, so an edit can go back to it');
  elements.adWhere.value = 'some';
  assert.equal(page.run('adGovernoratesFromForm()'), 'نابلس، جنين');
  elements.adGovernorates.querySelectorAll = () => [];
  assert.equal(page.run('adGovernoratesFromForm()'), null);
  assert.equal(page.run('adGovernoratesLabel([])'), 'كل المحافظات');
  assert.equal(page.run('adGovernoratesLabel(undefined)'), 'كل المحافظات');
  assert.equal(page.run("adGovernoratesLabel(['نابلس'])"), 'نابلس');
  page.run("setAdGovernorates(['نابلس'])");
  assert.equal(elements.adWhere.value, 'some');
  assert.match(elements.adGovernorates.innerHTML, /value="نابلس" checked/);
  page.run('setAdGovernorates()');
  assert.equal(elements.adWhere.value, '');
  assert.equal(elements.adGovernorates.hidden, true);
});

const SENT = { _id: 'm1', title: 'ت<b>', body: 'نص', canChange: true, version: 3 };

test('a sent message: buttons only while it can be changed, and what happened to it', () => {
  const page = setUp(changes);
  const html = (message) => page.run(`broadcastChangesHtml('users', ${JSON.stringify(message)})`);
  assert.match(html(SENT), /data-admin-action="editBroadcast"[^>]*data-admin-arg-1="users" data-admin-arg-2="m1"[\s\S]*data-admin-action="withdrawBroadcast"/);
  assert.equal(html({ ...SENT, canChange: false }), '', 'an old message: nothing');
  assert.match(html({ ...SENT, editedAt: 'x', editedByName: 'س<i>' }), /تعدّلت<\/strong> \[x\] · س&lt;i&gt;/);
  const gone = html({ ...SENT, canChange: false, editedAt: 'x', withdrawnAt: 'y', withdrawnByName: 'ريما' });
  assert.match(gone, /انسحبت<\/strong> \[y\] · ريما/);
  assert.doesNotMatch(gone, /button/);
});

test('«اسحب الرسالة» says what cannot be pulled, asks, sends once, and reads the list again', async () => {
  const page = setUp(changes);
  page.run(`broadcastChangesHtml('users', ${JSON.stringify(SENT)})`);
  page.context.yes = false;
  await page.run("confirmBroadcastWithdraw('m1')");
  assert.deepEqual(page.calls, []);
  assert.match(page.asked[0], /شاشة الجوال ما بينسحب/);

  page.context.yes = true;
  await page.run("Promise.all([confirmBroadcastWithdraw('m1'), confirmBroadcastWithdraw('m1')])");
  assert.deepEqual(page.calls, [{ url: '/admin/broadcast/users/messages/m1/withdraw', method: 'POST', body: {} }, { archive: 'users' }]);
  assert.match(page.said[0], /انسحبت/);

  page.answers(() => ({ status: 409, message: 'انسحبت من قبل.' }));
  await page.run("confirmBroadcastWithdraw('m1')");
  assert.equal(page.said.at(-1), 'انسحبت من قبل.');
  assert.deepEqual(page.calls.at(-1), { archive: 'users' }, 'the screen was behind');
});

test('«عدّل النص» sends the text with the version that was on the screen', async () => {
  const page = setUp(changes);
  page.run(`broadcastChangesHtml('stores', ${JSON.stringify(SENT)})`);
  const done = await page.run("sendBroadcastChange('m1', '', 'PUT', { title: 'أ', body: 'ب', seen: 3 }, adminAlert)");
  assert.equal(done, true);
  assert.deepEqual(page.calls[0], { url: '/admin/broadcast/stores/messages/m1', method: 'PUT', body: { title: 'أ', body: 'ب', seen: 3 } });
  assert.match(changes, /seen: Number\(version\)/);
  assert.match(changes, /بدون إشعار جديد/);
});

test('the message that went by itself is signed as such in every support chat of the dashboard', () => {
  assert.match(main, /const SUPPORT_AUTO_NAME = 'رسالة تلقائية/);
  assert.match(main.match(/function appendChatMessage\([\s\S]*?\n\}\n/)[0], /kind === 'auto'[\s\S]*SUPPORT_AUTO_NAME/);
  assert.match(main, /msg\.kind === 'auto' \? SUPPORT_AUTO_NAME/);
  assert.match(read('src/public/js/account-page.js'), /message\.kind === 'auto' \? SUPPORT_AUTO_NAME/);
  assert.match(read('src/routes/adminChat.js'), /kind: message\.kind/);
  // And in the archive of a deleted account.
  assert.match(main, /class="dacc-msg"[^\n]*message\.kind === 'auto' \? `\$\{SUPPORT_AUTO_NAME\}/);
  assert.match(read('src/routes/adminDeletedAccounts.js'), /kind: message\.kind/);
});
