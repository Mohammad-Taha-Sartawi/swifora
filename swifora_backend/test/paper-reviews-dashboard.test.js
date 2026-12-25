// The window «مراجعة وثائق السائقين» and the papers of a sign-up
// (src/public/js/paper-reviews.js), run as they are on a small page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openPage } = require('./pageDom');
const { LISTS } = require('../src/services/readyTextLists');
const { VEHICLE_LICENCE_TOO } = require('../src/services/paperReviews');

const main = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const URL_OF = '/admin/driver-papers/reviews';
const SENT = {
  id: 's1', status: 'waiting', vehicleType: 'private_car', vehicleLabel: 'خصوصي', orders: 'منتجات وبضائع', way: 'licence', wayLabel: 'رخصته الشخصية',
  licenceDay: '2030-05-20', licenceOver: false, sentAt: '2026-12-25T10:00:00.000Z', decidedAt: null, decidedBy: '', reason: '',
  pictures: [{ id: 'p1', part: 'licenceFront', label: 'رخصة القيادة من قدّام' }, { id: 'p2', part: 'licenceBack', label: 'رخصة القيادة من ورا' }],
};
const DRIVER = { id: 'd1', name: 'سامر <b>', publicId: '60001', phone: '0590100001', governorate: 'نابلس', area: 'بيتا', frozen: false, vehicleType: '', vehicleLabel: '' };
const row = (id, extra = {}) => ({ ...DRIVER, id, name: `سائق ${id}`, submission: { ...SENT, id: `s-${id}`, ...extra } });
const listOf = (rows) => ({ success: true, rows, total: rows.length, page: 1, pages: 1 });

/** The page with one driver under review; [decide](url, body) answers the two buttons. */
async function review({ submission = {}, driver = {}, rows = [], decide = () => ({ body: { success: true, message: 'تم القرار' } }) } = {}) {
  const calls = { changed: [], file: [] };
  const state = { rows, opened: { ...SENT, ...submission } };
  const page = openPage({
    files: ['account-lists.js', 'ready-texts.js', 'paper-reviews.js'],
    ids: [],
    answers: (url, init) => {
      if (init.method === 'POST') return decide(url, JSON.parse(init.body));
      if (url.startsWith(`${URL_OF}/`)) return { body: { success: true, driver: { ...DRIVER, id: url.split('/').pop(), ...driver }, submission: state.opened, inFile: [], waiting: 2 } };
      if (url === '/admin/drivers/pending') return state.pending ? { body: state.pending } : { status: 500, body: {} };
      return { body: listOf(state.rows) };
    },
    globals: {
      escapeHtml,
      driverDocumentLabels: { driver_license: 'رخصة القيادة', other: 'وثيقة' },
      driverDocumentLabel: (document) => document.kind,
      formatDisplayDate: (value) => `[${value}]`,
      formatDisplayDateTime: (value) => `[${value}]`,
      accountChip: (text, tone) => `<b data-tone="${tone}">${escapeHtml(text)}</b>`,
      accountActionButton: (action, args, label) => `<button data-admin-action="${action}" data-args="${escapeHtml(args.join('|'))}">${escapeHtml(label)}</button>`,
      quickAccountLink: (kind, id, name) => `<button data-open-account="${kind}">${escapeHtml(name)}</button>`,
      papersChanged: (id) => calls.changed.push(id),
      searchDriverById: (id) => calls.file.push(id),
      accountListPage: () => () => {},
      viewPendingProviderDocuments() {},
    },
  });
  const popup = () => page.document.getElementById('paperReviewPopup');
  const act = async (name) => {
    const button = popup().querySelector(`[data-paper-review-do="${name}"]`);
    await page.document.fire('click', { target: button });
    await page.settle();
  };
  const show = async () => { for (const image of popup().querySelectorAll('img')) await image.fire('load'); };
  page.context.setReadyTexts({ 'driver-papers': LISTS['driver-papers'].items.map((item) => ({ ...item })) });
  await page.context.openPaperReview('d1');
  await page.settle();
  return { page, popup, act, show, calls, state, sent: () => page.asked.filter((one) => one.method === 'POST'), text: () => popup().textContent, submit: () => page.submit(popup()) };
}

test('what he wrote beside his pictures; «قبول» waits until every picture was seen', async () => {
  const { popup, text, show, act, sent, calls } = await review({ rows: [row('d9', { sentAt: '2026-12-25T11:00:00.000Z' })] });
  for (const words of ['بتستناك 2', 'سامر <b>', 'خصوصي', 'منتجات وبضائع', 'رخصته الشخصية', '[2030-05-20]', 'نابلس · بيتا', 'قارنوا الاسم والتاريخ']) assert.ok(text().includes(words), words);
  assert.deepEqual(popup().querySelectorAll('img').map((image) => image.src), [`${URL_OF}/d1/files/p1`, `${URL_OF}/d1/files/p2`]);
  const accept = popup().querySelector('[data-paper-review-do="accept"]');
  await popup().querySelectorAll('img')[0].fire('load');
  await act('accept');
  assert.equal(accept.disabled, true);
  assert.deepEqual(sent(), [], 'one picture is not on the screen yet');
  await popup().querySelectorAll('img')[1].fire('load');
  assert.equal(accept.disabled, false);
  await act('accept');
  assert.deepEqual(sent(), [{ url: `${URL_OF}/d1/accept`, method: 'POST', body: { submission: 's1' } }]);
  assert.deepEqual(calls.changed, ['d1']);
  // The next one is a press of its own: a second press on «قبول» decides nothing.
  assert.equal(popup().querySelector('form'), null);
  assert.match(text(), /تم القرار.*التالي: سائق d9/s);
  await show();
  await act('next');
  assert.match(popup().querySelectorAll('img')[0].src, /\/d9\//);
});

test('a refusal needs a reason, and a ready one writes what he will read', async () => {
  const { page, popup, submit, sent, text } = await review();
  await submit();
  assert.deepEqual(sent(), []);
  assert.match(text(), /اختار سبب الرفض/);
  await page.press('الصورة مش واضحة', popup());
  assert.doesNotMatch(text(), /اختار سبب الرفض/);
  await submit();
  const reason = LISTS['driver-papers'].items.find((item) => item.label === 'الصورة مش واضحة').text;
  assert.deepEqual(sent(), [{ url: `${URL_OF}/d1/refuse`, method: 'POST', body: { submission: 's1', reason } }]);
  assert.match(text(), /تم القرار.*ما في غيرها بتستنى/s);
});

test('the vehicle\'s licence is asked for only of who sent his own without it', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/public/js/paper-reviews.js'), 'utf8');
  assert.ok(source.includes(`VEHICLE_LICENCE_TOO_REASON = '${VEHICLE_LICENCE_TOO}'`), 'the words the server knows it by');
  const offered = async (submission) => (await review({ submission })).text().includes('اطلب رخصة المركبة');
  assert.equal(await offered({}), true);
  assert.equal(await offered({ way: 'identity', vehicleType: 'ebike' }), false);
  assert.equal(await offered({ pictures: [...SENT.pictures, { id: 'p3', part: 'vehicleLicence', label: 'رخصة المركبة' }] }), false);
});

test('a licence that ended while it waited cannot be accepted', async () => {
  const { popup, show, text } = await review({ submission: { licenceOver: true } });
  await show();
  assert.equal(popup().querySelector('[data-paper-review-do="accept"]').disabled, true);
  assert.match(text(), /خلصت.*ما بتنقبل/s);
});

test('what is no longer the one that waits is not decided on: replaced, decided by a colleague, or gone meanwhile', async () => {
  const replaced = await review({ decide: () => ({ status: 409, body: { success: false, code: 'SUBMISSION_REPLACED', message: 'بعت غيرها' } }) });
  await replaced.show();
  await replaced.act('accept');
  assert.match(replaced.text(), /بعت غيرها.*اعرض الجديد/s);
  assert.equal(replaced.popup().querySelector('[data-paper-review-do="accept"]').disabled, true);
  assert.deepEqual(replaced.calls.changed, []);

  const late = await review({ decide: () => ({ status: 409, body: { success: false, code: 'ALREADY_DECIDED', message: 'قبلها زميلك' } }) });
  await late.show();
  await late.act('accept');
  assert.equal(late.popup().querySelector('form'), null);
  assert.deepEqual(late.calls.changed, ['d1']);

  // The live notice: the same one still waits, then another came.
  const live = await review({ rows: [row('d1', { id: 's1' })] });
  await live.show();
  const topics = new Set(['driver-paper-reviews']);
  await live.page.context.paperReviewLive(topics);
  assert.equal(live.popup().querySelector('[data-paper-review-do="accept"]').disabled, false);
  live.state.rows = [row('d1', { id: 's2' })];
  await live.page.context.paperReviewLive(topics);
  assert.match(live.text(), /بعت وثائق جديدة/);
  assert.equal(live.popup().querySelector('[data-paper-review-do="accept"]').disabled, true);
  assert.equal(live.page.asked.filter((one) => one.url === `${URL_OF}/d1`).length, 1, 'opened once: each opening is a line in the staff log');
});

test('a refused press leaves the window as it was; a lost connection asks to look again', async () => {
  const denied = await review({ decide: () => ({ status: 403, body: { success: false, code: 'ADMIN_PERMISSION_DENIED', message: 'ما عندك صلاحية' } }) });
  await denied.show();
  await denied.act('accept');
  assert.deepEqual(denied.page.said, ['ما عندك صلاحية']);
  assert.equal(denied.popup().querySelector('[data-paper-review-do="accept"]').disabled, false);

  const lost = await review({ decide: () => { throw new Error('offline'); } });
  await lost.show();
  await lost.act('accept');
  assert.match(lost.text(), /ممكن يكون القرار انحفظ/);
});

test('one that was decided already shows by whom, without buttons', async () => {
  const { popup, text } = await review({ submission: { status: 'refused', decidedBy: 'سعاد', decidedAt: '2026-12-25T12:00:00.000Z', reason: 'مش واضحة', pictures: [] } });
  assert.equal(popup().querySelector('form'), null);
  assert.match(text(), /رفضها سعاد.*السبب: مش واضحة/);
});

test('a row of the list: who, the vehicle and what it was, and since when', async () => {
  const { page } = await review();
  const html = page.context.paperReviewRow({ ...row('d1'), name: 'سامر <b>', vehicleType: 'motorcycle', vehicleLabel: 'دراجة نارية', frozen: true });
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /خصوصي \(كان دراجة نارية\) · بعت رخصته الشخصية.*من \[2026-12-25.*حسابه مجمّد.*data-admin-action="reviewDriverPapers" data-args="d1"/s);
});

test('a sign-up: its vehicle and papers in the list, and the same window with the buttons of the request', async () => {
  const { page, popup, text } = await review();
  const { signupPapersCell, openSignupPapers, closeSignupPapers } = page.context;
  assert.match(signupPapersCell({ papers: { ...SENT, state: 'sent', vehicleLabel: '<i>', licenceOver: true } }), /&#60;i&#62;.*بعت رخصته الشخصية · بتخلص \[2030-05-20\].*رخصته خلصت/s);
  assert.match(signupPapersCell({ papers: { state: 'none' }, licenseNotAvailable: true }), /ما بعت وثائق \(نسخة قديمة\).*لا يملك رخصة/s);
  assert.match(signupPapersCell({ papers: { state: 'lost' } }), /صوره انحذفت لما انرفض الطلب/);
  assert.match(signupPapersCell({ papers: { state: 'full' } }), /ما انحفظت/);
  assert.match(signupPapersCell({}), /ما بعت وثائق/);

  openSignupPapers('a1', 'رامي', { papers: { ...SENT, state: 'sent' }, documents: [{ id: 'x1', kind: 'driver_license' }], applicant: { name: 'رامي <b>', governorate: 'جنين', area: 'قباطية' } });
  assert.equal(popup().querySelector('img').src, '/admin/drivers/pending/a1/documents/files/x1');
  assert.match(text(), /رامي <b>.*جنين · قباطية/s);
  assert.deepEqual(popup().querySelectorAll('[data-admin-action]').map((button) => [button.dataset.adminAction, button.dataset.args]), [['approveProvider', 'a1|papers'], ['rejectProvider', 'a1']]);
  closeSignupPapers('other');
  assert.equal(popup().classList.contains('show'), true);
  closeSignupPapers('a1');
  assert.equal(popup().classList.contains('show'), false);
  assert.equal(popup().querySelector('img'), null, 'the pictures go with the window');
});

test('a sign-up a colleague decided first: its buttons close and the window says so', async () => {
  const { page, popup, text, show, state } = await review();
  const { openSignupPapers, paperReviewLive, signupPapersGone } = page.context;
  const open = () => openSignupPapers('a1', 'رامي', { papers: { ...SENT, state: 'sent' }, documents: [{ id: 'x1', kind: 'driver_license' }], applicant: { name: 'رامي' } });
  const buttons = () => popup().querySelectorAll('[data-admin-action]').map((button) => button.disabled);
  open();
  await show();
  const topics = new Set(['pending-providers']);
  state.pending = [{ _id: 'a1' }, { _id: 'a2' }];
  await paperReviewLive(topics);
  assert.deepEqual(buttons(), [false, false]);
  // Another page's news is not about it, and a list that did not come says nothing.
  state.pending = [];
  await paperReviewLive(new Set(['orders']));
  state.pending = null;
  await paperReviewLive(topics);
  assert.deepEqual(buttons(), [false, false]);
  state.pending = [{ _id: 'a2' }];
  await paperReviewLive(topics);
  assert.deepEqual(buttons(), [true, true]);
  assert.match(text(), /زميلك قرّر بهالطلب قبلك/);
  // Pressed before the news came: the answer says the same.
  open();
  assert.equal(signupPapersGone('a2'), false, 'another request');
  assert.equal(signupPapersGone('a1'), true);
  assert.deepEqual(buttons(), [true, true]);
});

test('a sign-up whose licence ended while it waited is not accepted from its window', async () => {
  const { page, popup, text } = await review();
  page.context.openSignupPapers('a1', 'رامي', { papers: { ...SENT, state: 'sent', licenceOver: true }, documents: [], applicant: {} });
  assert.deepEqual(popup().querySelectorAll('[data-admin-action]').map((button) => button.dataset.adminAction), ['rejectProvider']);
  assert.match(text(), /الرخصة خلصت.*ما بينقبل/s);
});

test('a picture opens large: the others beside it, turned and zoomed', async () => {
  const { page, act } = await review();
  await act('large');
  const large = page.document.getElementById('paperPicturePopup');
  const press = (name) => page.document.fire('click', { target: large.querySelector(`[data-paper-review-do="${name}"]`) });
  assert.equal(large.classList.contains('show'), true);
  assert.match(large.textContent, /من قدّام \(1 من 2\)/);
  await press('turn');
  await press('zoom');
  assert.equal(large.querySelector('.paper-picture-frame').dataset.turn, '1');
  assert.equal(large.querySelector('[data-paper-review-do="zoom"]').getAttribute('aria-pressed'), 'true');
  await press('following');
  assert.match(large.textContent, /من ورا \(2 من 2\)/);
  assert.equal(large.querySelector('.paper-picture-frame').dataset.turn, '0');
  await page.document.fire('keydown', { key: 'ArrowLeft' });
  assert.match(large.textContent, /\(1 من 2\)/);
});

test('who waits is counted on its own tile, not on «وثائق السائقين» as well', async () => {
  const vm = require('node:vm');
  const badges = { driverPapersBadge: {}, paperReviewsBadge: {} };
  const context = vm.createContext({
    adminCan: () => true, setInlineDisplay: (badge, on) => { badge.shown = on; }, document: { getElementById: (id) => badges[id] || null },
    adminFetch: async () => ({ ok: true, json: async () => ({ success: true, changes: 0, licences: 0, papers: 5, reviews: 3 }) }),
  });
  vm.runInContext(main.match(/async function refreshDriverWaitingBadges\(\) \{[\s\S]*?\n\}\n/)[0], context);
  await context.refreshDriverWaitingBadges();
  assert.deepEqual([badges.driverPapersBadge.textContent, badges.paperReviewsBadge.textContent, badges.paperReviewsBadge.shown], [2, 3, true]);
});

test('his details window sends the vehicle it opened with, so accepted papers are not written over', () => {
  assert.match(main, /id="inlineDriverSeenVehicleType" value="\$\{escapeHtml\(driver\.vehicleType \|\| ''\)\}"/);
  assert.match(main, /seenVehicleType: document\.getElementById\('inlineDriverSeenVehicleType'\)\.value,/);
});
