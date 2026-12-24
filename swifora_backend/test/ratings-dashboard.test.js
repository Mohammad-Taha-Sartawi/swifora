// A rating's row in the dashboard's files (js/ratings.js): what it shows,
// the greyed hidden one, and what each press sends and opens again.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function page({ status = 200, confirm = true, allowed = true } = {}) {
  const sent = [];
  const opened = [];
  const popups = [];
  const form = { elements: { reason: { value: 'كلام مش لائق' } }, querySelector: () => ({ disabled: false }), addEventListener: (type, run) => { form.submit = () => run({ preventDefault() {} }); } };
  const context = vm.createContext({
    escapeHtml: (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    adminOrderDate: () => '1/12/2026',
    formatDisplayDateTime: () => '2/12/2026 5:00 م',
    quickAccountLink: (kind, id, name) => `<link ${kind} ${id}>${context.escapeHtml(name)}</link>`,
    accountActionButton: (action, args, label) => (allowed ? `<button ${action} ${args.join(' ')}>${label}</button>` : ''),
    adminAlert: () => {},
    adminConfirm: async () => confirm,
    adminFetch: async (url, options) => { sent.push([url, options.method, options.body]); return { ok: status < 400, status, json: async () => ({}) }; },
    openActionPopup: (title, body) => { const popup = { title, body, closed: false, content: { querySelector: () => form }, close: () => { popup.closed = true; } }; popups.push(popup); return popup; },
    afterStoreChange: (id) => opened.push(['store', id]),
    searchDriverById: (id) => opened.push(['driver', id]),
    searchUserById: (id) => opened.push(['customer', id]),
  });
  vm.runInContext(read('src/public/js/ratings.js'), context);
  return { context, sent, opened, popups, form };
}

const RATING = { id: 'r1', rating: 2, comment: '<b>سيئ</b>', createdAt: '2026-12-01', raterName: '<i>أحمد', raterPublicId: '12', hidden: null };

test('a shown rating: stars, who, the words as text, and «اخفِ التقييم»', () => {
  const { context } = page();
  const html = context.ratingRow('store', 's1', RATING);
  assert.match(html, /★★☆☆☆/);
  assert.match(html, /<link user 12>/);
  assert.match(html, /<button hideRating store s1 r1>/);
  assert.doesNotMatch(html, /<b>|<i>|rating-hidden/);
  // A customer was rated by a driver.
  assert.match(context.ratingRow('customer', 'c1', RATING), /<link driver 12>/);
  assert.match(context.ratingRow('driver', 'd1', { ...RATING, raterName: '', raterPublicId: '' }), /زبون/);
  assert.match(context.ratingRows('store', 's1', [], 'ما في'), /ما في/);
});

test('a hidden one: greyed, by whom, when and why, and «رجّعه»', () => {
  const hidden = { ...RATING, hidden: { at: '2026-12-02', by: 'سامي', reason: '<u>شتيمة' } };
  const html = page().context.ratingRow('store', 's1', hidden);
  assert.match(html, /order-offer-row rating-hidden/);
  assert.match(html, /أخفاه سامي 2\/12\/2026 5:00 م · السبب: &lt;u>شتيمة/);
  assert.match(html, /<button restoreRating store s1 r1>/);
  assert.doesNotMatch(page({ allowed: false }).context.ratingRow('store', 's1', hidden), /<button/);
});

test('hiding sends the reason and opens the file again; putting it back asks first', async () => {
  const { context, sent, opened, popups, form } = page();
  context.openHideRating('store', 's1', 'r1');
  assert.match(popups[0].body, /ما بيوصل خبر لحدا/);
  await form.submit();
  assert.deepEqual(sent, [['/admin/ratings/store/s1/r1', 'PUT', '{"hidden":true,"reason":"كلام مش لائق"}']]);
  assert.deepEqual(opened, [['store', 's1']]);
  assert.equal(popups[0].closed, true);

  await context.putRatingBack('customer', 'c1', 'r1');
  await new Promise(setImmediate);
  assert.deepEqual(sent[1], ['/admin/ratings/customer/c1/r1', 'PUT', '{"hidden":false}']);
  assert.deepEqual(opened[1], ['customer', 'c1']);
  const kept = page({ confirm: false });
  await kept.context.putRatingBack('driver', 'd1', 'r1');
  assert.equal(kept.sent.length, 0);
  // A colleague was first: the file shows how it is now.
  const late = page({ status: 409 });
  assert.equal(await late.context.sendRatingHidden('driver', 'd1', 'r1', { hidden: true }), false);
  assert.deepEqual(late.opened, [['driver', 'd1']]);
});

test('the files draw their ratings with it', () => {
  const main = read('src/public/js/main.js');
  assert.match(main, /ratingRows\('store', storeId,/);
  assert.match(main, /ratingRows\('customer', id, user\.ratings,/);
  assert.match(read('src/views/admin/index.ejs'), /\/js\/ratings\.js/);
});
