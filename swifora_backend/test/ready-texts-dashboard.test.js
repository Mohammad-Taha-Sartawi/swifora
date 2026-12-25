'use strict';

// The page «الأسباب والرسائل الجاهزة» (public/js/ready-texts-page.js) and the
// ready buttons in the windows (public/js/ready-texts.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const ready = require('../src/services/readyTexts');
const { openPage } = require('./pageDom');

/** The page over a server that keeps what it is sent. */
function managePage() {
  let saved = {};
  let version = 2;
  return openPage({
    files: ['ready-texts.js', 'ready-texts-page.js'],
    ids: ['readyTextsBody', 'listModal', 'listModalTitle', 'listModalSub', 'listModalContent'],
    answers: async (url, init) => {
      if (init.method !== 'PUT') return { body: { success: true, version, ...ready.pageOf(saved) } };
      const key = url.split('/').at(-1);
      const body = JSON.parse(init.body);
      const input = body.reset ? { value: null } : ready.inputOf(key, body.items);
      if (input.error) return { status: 400, body: { success: false, message: input.error } };
      saved = { ...saved, [key]: input.value || undefined };
      version += 1;
      return { body: { success: true, version, list: ready.pageOf(saved).lists.find((list) => list.key === key), lists: ready.offeredFrom(saved) } };
    },
  });
}
const rows = (window) => window.querySelectorAll('.ready-item');
const textIn = (row) => row.querySelectorAll('input').at(-1) || row.querySelector('textarea');

test('a list is reworded, ordered, hidden and added to, and the windows offer it at once', async () => {
  const page = managePage();
  await page.open('ready-texts');
  const { readyTextsBody: box, listModal, listModalContent: window } = page.elements;
  assert.equal(box.querySelectorAll('.text-entry').length, ready.pageOf({}).lists.length);
  await page.press('إلغاء طلببطلب', box);
  assert.equal(page.popups[0], listModal);
  assert.equal(page.button('رجّع الأصلية', window), undefined, 'nothing to give back yet');
  await page.type(textIn(rows(window)[0]), 'الزبون غيّر رأيه');
  await page.press('▼', rows(window)[0]);
  await page.press('اخفيه', rows(window)[2]);
  assert.equal(rows(window)[2].classList.contains('is-hidden'), true);
  await page.press('ضيف سبب', window);
  await page.submit(window);
  assert.match(window.querySelector('.form-error').textContent, /فاضي/);
  assert.equal(listModal.classList.contains('show'), true);
  await page.type(textIn(rows(window).at(-1)), 'عنوان غلط');
  await page.submit(window);
  assert.equal(listModal.classList.contains('show'), false);
  assert.deepEqual(page.context.readyTexts('order-cancel').map((item) => item.text),
    ['الطلب مكرر', 'الزبون غيّر رأيه', 'ما في سائق متاح للطلب', 'عنوان غلط']);
  assert.match(box.textContent, /عنوان غلط/);

  // The added one can go; the usual ones come back with one press.
  await page.press('إلغاء طلبالطلب مكرر', box);
  await page.press('احذفه', rows(window).at(-1));
  await page.press('رجّع الأصلية', window);
  assert.deepEqual(page.asked.at(-1).body, { reset: true, version: 3 });
  assert.equal(page.context.readyTexts('order-cancel')[0].text, 'بطلب من الزبون');
});

test('the fixed money reason cannot be typed over or hidden, and its order can change', async () => {
  const page = managePage();
  await page.open('ready-texts');
  await page.press('تجميد سائق', page.elements.readyTextsBody);
  const window = page.elements.listModalContent;
  const row = rows(window).find((one) => textIn(one).value === 'عدم دفع عمولة المنصة');
  assert.equal(textIn(row).disabled, true);
  assert.equal(page.button('اخفيه', row), undefined);
  assert.match(row.textContent, /ثابت/);
  await page.press('▲', row);
  assert.equal(rows(window)[4], row);
});

test('a message shows how it arrives, with its parts filled', async () => {
  const page = managePage();
  await page.open('ready-texts');
  await page.press('بعد قبول سائق', page.elements.readyTextsBody);
  const window = page.elements.listModalContent;
  assert.match(window.querySelector('.freeze-preview').textContent, /أهلاً أحمد، تمت الموافقة على تسجيلك كسائق/);
  await page.press('{الاسم}', rows(window)[3]);
  assert.match(rows(window)[3].querySelector('textarea').value, /\{الاسم\}$/);
});

test('in a window: a press writes the reason, typing another takes the mark off; no list, no row', () => {
  const page = managePage();
  const { context, document } = page;
  const input = document.createElement('input');
  input.value = '';
  assert.equal(context.readyReasonButtons('order-cancel', input), null);
  context.setReadyTexts(ready.offeredFrom({}));
  const row = context.readyReasonButtons('order-cancel', input);
  const [first, second] = row.querySelectorAll('button');
  first.fire('click');
  assert.deepEqual([input.value, first.getAttribute('aria-pressed'), second.getAttribute('aria-pressed')], ['بطلب من الزبون', 'true', 'false']);
  input.value = 'غيره';
  input.fire('input');
  assert.equal(first.getAttribute('aria-pressed'), 'false');
});
