'use strict';

// «افتح بلاغ» and who has a report, in the dashboard (public/js/team-reports.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { CAME_BY } = require('../src/services/teamReports');
const { offeredFrom } = require('../src/services/readyTexts');

const KINDS = offeredFrom({})['report-kinds'].map((kind) => kind.text);
const { openPage } = require('./pageDom');

const PEOPLE = [{ id: 'a1', name: 'سامي السائق', role: 'provider', publicId: '777', place: 'نابلس' }];
class FakeFormData {
  constructor() { this.parts = []; }
  append(name, value) { this.parts.push([name, value]); }
}

function reportsPage(answers) {
  const reloaded = [];
  const page = openPage({
    files: ['support-pictures.js', 'team-reports.js'],
    ids: ['listModal', 'listModalTitle', 'listModalSub', 'listModalContent', 'reportDetailModal'],
    answers: async (url, init) => {
      if (url.endsWith('/find/kinds')) return { body: { success: true, kinds: KINDS, cameBy: CAME_BY } };
      if (url.includes('/find/people')) return { body: { success: true, people: PEOPLE } };
      return answers(url, init);
    },
    globals: {
      FormData: FakeFormData,
      adminAccount: { id: 'me' },
      adminCan: () => true,
      accountActionButton: (action, args, label) => `[${action}(${args.join(',')}):${label}]`,
      formatDisplayDateTime: () => '24/12/2026',
      lightAdImage: async (file) => file,
      reloadReports: (type) => reloaded.push(type),
      loadDashboardStats() {},
      openReplyModal: (type, id) => reloaded.push(`open ${type} ${id}`),
      File: class {},
      Element: class {},
    },
  });
  return { page, reloaded };
}
const field = (root, name) => root.all().find((node) => node.tagName === 'LABEL' && node.children[0]?.textContent.startsWith(name))?.children[1];

test('the form: whom, from whom, and one report however many times it is pressed', async () => {
  let answer = { status: 400, body: { success: false, message: 'ما لقينا طلب بهالرقم للحساب اللي الشكوى عليه.' } };
  const { page, reloaded } = reportsPage(async () => answer);
  const { context, elements } = page;
  await context.openReportForm('driver');
  const window = elements.listModalContent;
  assert.match(window.textContent, /اللي الشكوى عنه ما بيوصله إشي/);
  const said = () => window.querySelector('.form-error').textContent;
  await page.submit(window);
  assert.equal(said(), 'اختر الحساب اللي الشكوى عنه.');

  await page.type(field(window, 'اختر الحساب'), 'سامي');
  await page.settle();
  assert.match(page.asked.at(-1).url, /type=driver&q=/);
  await page.press('سامي السائق · سائق · ID 777 · نابلس', window);
  await page.submit(window);
  assert.equal(said(), 'اختر مين اشتكى، أو اكتب اسمه.');
  await page.type(field(window, 'أو اكتب اسمه'), ' أم أحمد ');
  field(window, 'شو نوعها').value = KINDS[0];
  await page.type(field(window, 'شو صار'), 'تأخر ساعة');
  await page.type(field(window, 'رقم الطلب'), 'abcdef12');
  field(window, 'صور').files = [{ name: '1.jpg' }, { name: '2.jpg' }];
  await page.submit(window);
  assert.match(said(), /ما لقينا طلب/);
  assert.deepEqual(reloaded, []);

  answer = { status: 201, body: { success: true, message: 'انفتحت الشكوى RPT-1.' } };
  await page.submit(window);
  const posts = page.asked.filter((one) => one.url === '/admin/reports' && one.method === 'POST').map((one) => Object.fromEntries(one.body.parts.filter(([name]) => name !== 'images')));
  assert.equal(posts.length, 2);
  assert.match(posts[0].key, /^\d{13}-[a-z0-9]{6}$/);
  assert.equal(posts[0].key, posts[1].key, 'the same form is the same report');
  const { key, ...rest } = posts[1];
  assert.deepEqual(rest, { type: 'driver', aboutId: 'a1', fromId: '', fromName: 'أم أحمد', cameBy: 'phone', category: KINDS[0], order: 'abcdef12', content: 'تأخر ساعة', mine: '' });
  assert.deepEqual(reloaded, ['driver']);
  assert.equal(page.said.at(-1), 'انفتحت الشكوى RPT-1.');
});

test('the one who complained has an account: his name is not asked, and it is said what he sees', async () => {
  const { page } = reportsPage(async () => ({ body: { success: true } }));
  await page.context.openReportForm('store');
  const window = page.elements.listModalContent;
  assert.equal(field(window, 'عن مين').value, 'store');
  await page.type(field(window, 'مين اشتكى'), '777');
  await page.settle();
  await page.press('سامي السائق', window);
  const note = window.querySelectorAll('p').find((node) => node.textContent.startsWith('إله حساب'));
  assert.equal(note.hidden, false);
  await page.press('غيّره', window);
  assert.equal(note.hidden, true);
});

test('who has it: what each may do, and every name escaped by the page', async () => {
  const { page, reloaded } = reportsPage(async (url, init) => ({ body: { success: true, message: `${init.method} ${url}`, staff: [{ id: 's1', name: 'سمير', isOwner: false }, { id: 's2', name: 'لينا', isOwner: false }] } }));
  const html = (report) => page.context.reportTeamHtml({ reportId: 'RPT-1', status: 'in-review', ...report }, 'driver');
  assert.match(html({}), /لسا مش مع حدا.*takeReport\(driver,RPT-1,\).*سلّمه لموظف/);
  assert.match(html({ holderId: 'me', holderName: 'أنا' }), /<strong>معك<\/strong>.*handBackMyReport/);
  assert.match(html({ holderId: 's1', holderName: 'سمير' }), /<strong>سمير<\/strong>.*freeReport\(driver,RPT-1,s1\).*سلّمه لموظف ثاني/);
  const closed = html({ status: 'resolved', holderId: 's1', holderName: 'سمير' });
  assert.match(closed, /سمير/);
  assert.doesNotMatch(closed, /\[/, 'a closed one is not handed around');
  assert.match(html({ madeByTeam: true, openedByName: 'لينا', cameBy: 'whatsapp', moreImageIds: ['p2'] }), /سجّله فريقنا: <strong>لينا<\/strong> · وصلت الشكوى: واتساب.*images\/p2/);

  await page.context.openHolderChoice('driver', 'RPT-1', 's1');
  const window = page.elements.listModalContent;
  assert.equal(window.textContent, 'لينا', 'not the one who has it');
  await page.press('لينا', window);
  assert.deepEqual(page.asked.at(-1), { url: '/admin/reports/RPT-1/holder', method: 'PUT', body: { to: 's2', seen: 's1' } });
  assert.deepEqual(reloaded, ['driver']);
});
