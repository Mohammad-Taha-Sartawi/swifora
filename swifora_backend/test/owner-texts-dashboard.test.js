'use strict';

// The page «الإشعارات التلقائية» (public/js/text-settings.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const notices = require('../src/services/noticeTexts');
const { openPage } = require('./pageDom');

function noticesPage(saved = {}, answer = null) {
  const page = openPage({
    files: ['text-settings.js'],
    ids: ['page-notice-texts', 'listModal', 'listModalTitle', 'listModalSub', 'listModalContent'],
    answers: (url, init) => (init.method === 'PUT'
      ? answer(url, JSON.parse(init.body))
      : { body: { success: true, version: 3, ...notices.pageOf(saved) } }),
  });
  const section = page.elements['page-notice-texts'];
  section.dataset.texts = 'notices';
  const box = page.document.createElement('div');
  box.className = 'text-settings-body';
  section.append(box);
  return { page, box };
}

test('every notice is listed under who gets it, with an example and not with its parts', async () => {
  const { page, box } = noticesPage({ new_rating: { off: true }, new_offer: { title: 'إجاك عرض', body: '{السعر} ₪' } });
  await page.open('notice-texts');
  assert.equal(box.querySelectorAll('.text-entry').length, notices.pageOf({}).entries.length);
  assert.doesNotMatch(box.textContent, /[{}]/);
  assert.match(box.textContent, /إجاك عرض: 15\.00 ₪/);
  await page.press('رنّتها مطفية', box);
  assert.equal(box.querySelectorAll('.text-entry').length, 1);
  await page.press('غيّرت كلامها', box);
  assert.equal(box.querySelectorAll('.text-entry').length, 1);
});

test('a notice is reworded with its parts as buttons; what the server says stays in the window', async () => {
  let refuse = true;
  const { page, box } = noticesPage({}, (url, body) => {
    if (refuse) return { status: 400, body: { success: false, message: 'لازم يضل بالنص: {السعر}.' } };
    return { body: { success: true, version: 4, entry: notices.viewOf('new_offer', { title: body.title, body: body.body }) } };
  });
  await page.open('notice-texts');
  await page.press('سائق بعث عرض سعر على الطلب', box);
  const { listModal, listModalContent: window } = page.elements;
  assert.equal(page.popups[0], listModal);
  // Important: said, and no switch.
  assert.match(window.textContent, /ما بينطفي/);
  assert.equal(window.querySelectorAll('input').filter((input) => input.type === 'checkbox').length, 0);
  const text = window.querySelector('textarea');
  await page.type(text, 'السعر ');
  await page.press('{السعر}', window);
  assert.equal(text.value, 'السعر {السعر}');
  assert.match(window.querySelector('.text-preview').textContent, /السعر 15\.00/);
  await page.submit(window);
  assert.match(window.querySelector('.form-error').textContent, /لازم يضل/);
  assert.equal(listModal.classList.contains('show'), true);
  refuse = false;
  await page.submit(window);
  assert.equal(listModal.classList.contains('show'), false);
  assert.deepEqual(page.asked.at(-1), {
    url: '/admin/texts/notices/new_offer', method: 'PUT', body: { title: 'عرض سعر جديد', body: 'السعر {السعر}', version: 3 },
  });
  assert.match(box.textContent, /السعر 15\.00/);
  // The next save goes with the version it left.
  await page.press('سائق بعث عرض سعر على الطلب', box);
  await page.press('رجّع الأصلي', window);
  assert.deepEqual(page.asked.at(-1).body, { reset: true, version: 4 });
});
