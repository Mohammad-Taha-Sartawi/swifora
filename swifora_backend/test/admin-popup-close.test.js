// Every popup of the dashboard closes by a click outside it, Esc or the ×
// on top (the owner, 2026-12-18: «بدون استثناء»); a forced step stays.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const root = path.resolve(__dirname, '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const render = (adminAccount) => ejs.render(read('src/views/admin/index.ejs'), {
  csrfToken: 'test-token', assetVersion: 'abc123', adminTimeFormat: '12h', adminAccount,
}, { filename: path.join(root, 'src/views/admin/index.ejs') });

test('popup-close.js is loaded before main.js', () => {
  const html = render();
  const close = html.indexOf('/js/popup-close.js?v=abc123');
  assert.ok(close > 0 && html.indexOf('/js/main.js?v=abc123') > close);
});

test('outside click, Esc and the × close through the popup\'s own close button', () => {
  const js = read('src/public/js/popup-close.js');
  assert.match(js, /if \(!overlay\.classList\.contains\('show'\) \|\| pressedOn !== overlay\) return;/);
  assert.match(js, /if \(event\.key !== 'Escape' \|\| event\.defaultPrevented\) return;/);
  assert.match(js, /button\.className = 'modal-x';/);
  // No visible close button (the forced 2FA step): nothing closes it.
  assert.match(js, /const button = closeButtonOf\(overlay\);\r?\n\s+if \(!button\) return;/);
  assert.match(js, /button\.getAttribute\('type'\) !== 'submit'/);
  assert.match(js, /في تعديلات ما انحفظت\. بدك تسكّر بدون حفظ؟/);
  assert.match(render({ isOwner: true }), /id="staffPasswordModal" class="modal-overlay staff-modal" data-quick-confirm="[^"]+"/);
  assert.match(js, /\}\)\.observe\(document\.body, \{ childList: true \}\);/);
  assert.match(read('src/public/css/style.css'), /\.modal-x \{ position: sticky; top: 0;/);
});

test('every popup of the dashboard has a close button the script finds', () => {
  const html = render({ isOwner: true }) + read('src/views/admin/partials/modals.ejs');
  const ids = [...html.matchAll(/<div id="([A-Za-z]+)" class="modal-overlay/g)].map((m) => m[1]);
  assert.ok(ids.length >= 14, String(ids.length));
  for (const id of ids) {
    const start = html.indexOf(`<div id="${id}" class="modal-overlay`);
    const next = html.indexOf('class="modal-overlay', html.indexOf('class="modal-overlay', start) + 5);
    const block = html.slice(start, next > 0 ? next : undefined);
    assert.match(block, /class="modal-close-btn|data-staff-action="close-(editor|password)"|data-quick-close-btn/, id);
  }
});
