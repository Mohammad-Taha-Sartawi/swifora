'use strict';

// The dashboard's part of a group message's picture, button, time and
// readers (public/js/broadcast-form.js, broadcast-reads.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { BUTTON_SCREENS } = require('../src/services/broadcastButton');
const { openPage } = require('./pageDom');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const TARGETS = {
  drivers: { title: 'driverBroadcastTitle', body: 'driverBroadcastBody', result: 'driverBroadcastResult' },
  users: { title: 'userBroadcastTitle', body: 'userBroadcastBody', result: 'userBroadcastResult' },
};
class FakeFormData {
  constructor() { this.parts = []; }
  append(name, value) { this.parts.push([name, value]); }
}

function formPage({ answers = () => ({ body: { success: true, messages: [], stores: [{ _id: 's1', name: 'متجر الورد', area: 'نابلس' }] } }), owner = true } = {}) {
  let document;
  const page = openPage({
    files: [],
    ids: ['driverForm', 'userForm', 'listModal', 'listModalTitle', 'listModalSub', 'listModalContent'],
    answers,
    globals: {
      FormData: FakeFormData,
      FileReader: class {
        addEventListener(_, listener) { this.done = listener; }
        readAsDataURL(file) { this.result = `data:image/jpeg;base64,${file.name}`; this.done(); }
      },
      adminCan: () => owner,
      adminAccount: { governorates: [] },
      adminActionCapability: 'cap',
      adImageShapeProblem: async ([file]) => (file.square ? 'الصورة مش بالعرض.' : ''),
      lightAdImage: async (file) => ({ light: file.name }),
      palestineInputValue: () => '2026-12-28T20:00',
      formatDisplayDateTime: () => 'الاثنين 8:00 PM',
      adLinkLabel: (link, store) => `${link}/${store}`,
      BROADCAST_TARGETS: TARGETS,
      BROADCAST_GROUP_NAMES: { users: { all: 'كل الزبائن' }, drivers: { all: 'كل السائقين' } },
      AD_SCREEN_LABELS: { create_order: 'إنشاء طلب جديد', my_orders: 'طلباتي', support: 'الدعم', notifications: 'الإشعارات' },
      renderBroadcastAudience() {},
      broadcastWhereBox: () => null,
      openBroadcastWhere: async () => {},
    },
  });
  ({ document } = page);
  for (const [form, names] of [['driverForm', TARGETS.drivers], ['userForm', TARGETS.users]]) {
    for (const [name, id] of Object.entries(names)) {
      const group = document.createElement('div');
      const input = Object.assign(document.createElement(name === 'result' ? 'div' : 'input'), { id });
      group.append(input);
      page.elements[form].append(group);
      page.elements[id] = input;
    }
  }
  for (const file of ['broadcast-form.js', 'broadcast-reads.js']) vm.runInContext(read(`src/public/js/${file}`), page.context, { filename: file });
  const run = (code) => vm.runInContext(code, page.context);
  const field = (form, name) => page.elements[form].all().find((node) => node.tagName === 'LABEL' && node.children[0]?.textContent === name)?.children[1];
  return { page, run, field };
}

test('a form left as it was sends what it always sent', async () => {
  const { run } = formPage();
  assert.deepEqual(structuredClone(run('broadcastExtras("users")')), { fields: { link: '', buttonLabel: '' }, file: null });
  const [url, request] = await run('broadcastCall("users", { title: "أ", body: "ب", audience: "all" }, broadcastExtras("users"))');
  assert.equal(url, '/admin/broadcast/users');
  assert.equal(request.method, 'POST');
  assert.deepEqual(JSON.parse(request.body), { title: 'أ', body: 'ب', audience: 'all', link: '', buttonLabel: '' });
  assert.equal(run('broadcastExtrasText(broadcastExtras("users"), "users")'), '');
});

test('the screens a button can open are the server\'s, for each group', () => {
  const { run, field } = formPage();
  assert.deepEqual(structuredClone(run('BROADCAST_SCREENS')), structuredClone(BUTTON_SCREENS));
  const types = (form) => field(form, 'الزر').options.map((option) => option.value);
  assert.deepEqual(types('userForm'), ['', 'app', 'store', 'url']);
  assert.deepEqual(types('driverForm'), ['', 'app', 'url'], 'a store opens for customers only');
});

test('a picture and a button: said, shown as in the app, and sent as a form', async () => {
  const { page, run, field } = formPage();
  const form = page.elements.userForm;
  assert.match(form.textContent, /التطبيقات القديمة بتعرض النص لحاله/);
  await page.type(page.elements.userBroadcastTitle, 'عرض');
  await page.type(page.elements.userBroadcastBody, 'الكلام');
  const picture = field('userForm', 'صورة وحدة بالعرض (مثل 1200 × 540)');
  picture.files = [{ name: 'a.png' }];
  await picture.fire('change');
  const type = field('userForm', 'الزر');
  type.value = 'store';
  await type.fire('change');
  await page.settle();
  assert.equal(run('broadcastExtras("users")').error, 'اختر المتجر اللي بيفتحه الزر.');
  const store = field('userForm', 'أي متجر؟');
  assert.deepEqual(store.options.map((option) => option.textContent), ['— اختر المتجر —', 'متجر الورد · نابلس']);
  store.value = 's1';
  assert.equal(run('broadcastExtras("users")').error, 'اكتب الكلام اللي على الزر.');
  await page.type(field('userForm', 'الكلام اللي على الزر'), 'افتح المتجر');

  const look = form.querySelector('.broadcast-look');
  assert.equal(look.querySelector('img').src, 'data:image/jpeg;base64,a.png');
  assert.equal(look.textContent, 'عرضالكلامافتح المتجرتم');
  assert.equal(run('broadcastExtrasText(broadcastExtras("users"), "users")'), '\nومعها صورة. وزر «افتح المتجر».');

  const [, request] = await run('broadcastCall("users", { title: "أ", areas: ["x", "y"] }, broadcastExtras("users"))');
  assert.equal(request.headers, undefined, 'the browser writes the form\'s own');
  assert.deepEqual(structuredClone(request.body.parts), [['title', 'أ'], ['areas', 'x|y'], ['link', 'store:s1'], ['buttonLabel', 'افتح المتجر'], ['images', { light: 'a.png' }]]);

  picture.files = [{ name: 'b.png', square: true }];
  await assert.rejects(run('broadcastCall("users", {}, broadcastExtras("users"))'), /الصورة مش بالعرض/);

  type.value = 'url';
  await page.type(field('userForm', 'الرابط'), 'http://example.com');
  assert.match(run('broadcastExtras("users")').error, /https/);
});

test('at a day and a time; a waiting one is changed in the form and saved with its version', async () => {
  const waiting = {
    _id: 'm1', state: 'waiting', title: 'عرض', body: 'الكلام', audience: 'all', governorate: '', areas: [], where: '',
    image: '/uploads/ads/a.jpg', link: 'app:support', buttonLabel: 'احكي معنا', sendAt: '2026-12-28T18:00:00Z', version: 4, byName: 'سمير', problem: '',
  };
  const missed = { ...waiting, _id: 'm2', state: 'missed', image: '', link: '', buttonLabel: '', problem: 'السيرفر كان واقف وقتها.' };
  const { page, run, field } = formPage({ answers: () => ({ body: { success: true, messages: [missed, waiting] } }) });
  await run('loadScheduledBroadcasts("users")');
  const list = page.elements.userForm.parentElement.querySelectorAll('.broadcast-scheduled').find((node) => !node.hidden);
  assert.match(list.textContent, /ما انبعتت \(موعدها كان الاثنين 8:00 PM\)\. السيرفر كان واقف وقتها/);
  assert.match(list.textContent, /بتنبعت الاثنين 8:00 PM/);
  // As main.js reads them when a button is pressed (adminActionArgs).
  const main = read('src/public/js/main.js');
  const from = main.indexOf('function adminActionArgs(');
  const argsOf = vm.runInNewContext(`(${main.slice(from, main.indexOf('\n}', from) + 2)})`);
  const pressed = (text) => list.querySelectorAll('button').filter((node) => node.textContent === text).map((node) => [node.dataset.adminAction, ...argsOf(node)]);
  assert.deepEqual(pressed('عدّلها'), [['editScheduledBroadcast', 'users', 'm1']]);
  assert.deepEqual(pressed('اختر لها وقت جديد'), [['editScheduledBroadcast', 'users', 'm2']]);
  assert.deepEqual(pressed('تمام، شفتها'), [['seenScheduledBroadcast', 'users', 'm2']]);
  assert.equal(pressed('ألغيها').length, 2);

  await run('openScheduledEdit("users", "m1")');
  assert.equal(page.elements.userBroadcastTitle.value, 'عرض');
  assert.equal(field('userForm', 'الكلام اللي على الزر').value, 'احكي معنا');
  const extras = structuredClone(run('broadcastExtras("users")'));
  assert.deepEqual(extras, { fields: { link: 'app:support', buttonLabel: 'احكي معنا' }, file: null, sendAt: '2026-12-28T20:00', editing: { id: 'm1', version: 4 } });
  await page.press('شيل الصورة', page.elements.userForm);
  const [url, request] = await run('broadcastCall("users", { title: "عرض" }, broadcastExtras("users"))');
  assert.deepEqual([url, request.method], ['/admin/broadcast/users/scheduled/m1', 'PUT']);
  assert.deepEqual(JSON.parse(request.body), { title: 'عرض', link: 'app:support', buttonLabel: 'احكي معنا', removePicture: true, sendAt: '2026-12-28T20:00', seen: 4 });

  // «هلأ» while a waiting one is open would send it and leave it waiting too.
  run('broadcastForms.users.later.checked = false');
  assert.match(run('broadcastExtras("users")').error, /اترك التعديل/);
  await page.press('اترك التعديل', page.elements.userForm);
  assert.equal(page.elements.userBroadcastTitle.value, '');
  assert.equal(run('broadcastExtras("users")').sendAt, undefined);
  run('broadcastForms.users.later.checked = true');
  assert.equal(run('broadcastExtras("users")').error, 'اختر اليوم والساعة.');

  await run('confirmScheduledCancel("users", "m1")');
  assert.match(page.said.at(-1), /ما رح تنبعت لحدا/);
  assert.ok(page.asked.some((one) => one.url === '/admin/broadcast/users/scheduled/m1/cancel' && one.method === 'POST'));
});

test('the moment is said on Palestine\'s clock, as the form has it', () => {
  const { run } = formPage();
  assert.equal(run('broadcastMomentText("2026-12-28T20:05")'), 'يوم الاثنين 28/12/2026 الساعة 8:05 PM');
  assert.equal(run('broadcastMomentText("2027-01-01T00:00")'), 'يوم الجمعة 01/01/2027 الساعة 12:00 AM');
});

test('who read it: only what is known is said', () => {
  const { run } = formPage();
  const said = (reads) => run(`broadcastReadsHtml("users", ${JSON.stringify({ _id: 'm1', reads })})`).replace(/<[^>]+>/g, '').trim();
  assert.match(said({ state: 'counted', read: 40, total: 62 }), /^قرأها 40 من 62 · شوف مين لسا/);
  assert.equal(said({ state: 'counted', read: 62, total: 62 }), 'قرأها 62 من 62');
  assert.match(said({ state: 'atLeast', read: 12 }), /^12 كبسوا «تم» لحد هلأ\. انبعتت قبل ما نصير نعدّ/);
  assert.equal(said({ state: 'unknown' }), 'انبعتت قبل ما نصير نعدّ مين قرأ.');
  assert.equal(said(undefined), 'انبعتت قبل ما نصير نعدّ مين قرأ.');
});

test('the window of who did not read it: more by a press, and a search starts over', async () => {
  const { page, run } = formPage({
    answers: (url) => {
      const query = new URL(url, 'http://x').searchParams;
      const name = query.get('q') || `<b>${query.get('page')}</b>`;
      return { body: { success: true, people: [{ id: '1', name, publicId: '777', place: 'نابلس - بيتا', frozen: true }], total: 2, page: Number(query.get('page')), pages: query.get('q') ? 1 : 2 } };
    },
  });
  await run('openBroadcastUnread("users", "m1")');
  const window = page.elements.listModalContent;
  const names = () => window.querySelectorAll('strong').map((node) => node.textContent);
  assert.equal(page.elements.listModalSub.textContent, 'عددهم 2');
  assert.deepEqual(names(), ['<b>1</b>']);
  assert.match(window.textContent, /ID 777 · نابلس - بيتا · حسابه مجمّد/);
  await page.press('كمان', window);
  assert.deepEqual(names(), ['<b>1</b>', '<b>2</b>']);
  assert.equal(page.button('كمان', window).hidden, true);
  await page.type(window.querySelector('input'), 'سامي');
  await page.settle();
  assert.deepEqual(names(), ['سامي']);
});
