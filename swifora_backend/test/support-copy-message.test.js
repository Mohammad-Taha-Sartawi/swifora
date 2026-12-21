// Copy a support message, ours or theirs (the owner, 2026-12-21): a copy
// mark beside the time of each message, in the support chat and in the
// account page's support tab. It copies the whole text (copyable.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const pageJs = read('src/public/js/account-page.js');
const copyable = read('src/public/js/copyable.js');
const css = read('src/public/css/style.css');

function fnIn(source, name) {
  const match = source.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

function fakeDocument() {
  const make = (tag) => ({
    tag, className: '', textContent: '', title: '', innerHTML: '', children: [], dataset: {}, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...c) { this.children.push(...c); },
    prepend(...c) { this.children.unshift(...c); },
    appendChild(c) { this.children.push(c); },
  });
  const area = make('div');
  area.scrollHeight = 10;
  return { area, document: { createElement: make, getElementById: (id) => (id === 'chatMessagesArea' ? area : null) } };
}

function draw() {
  const { area, document } = fakeDocument();
  const context = { document, formatDisplayDateTime: (v) => `[${v}]`, activeChatUserId: 'u1', supportSignatureText: () => '', chatTicks: () => 'ticks' };
  vm.runInNewContext(`${fnIn(main, 'chatCopyMark')}\n${fnIn(main, 'appendChatMessage')}\nthis.add = appendChatMessage;`, context);
  return { area, add: context.add };
}

test('every message, ours and theirs, gets a mark that copies its whole text', () => {
  const { area, add } = draw();
  const long = 'سطر أول\nسطر ثاني فيه "علامات" و<b>وسوم</b>';
  add('user', long, 't1');
  add('admin', 'ردنا', 't2');
  for (const [index, text] of [[0, long], [1, 'ردنا']]) {
    const time = area.children[index].children.find((c) => c.className === 'chat-time');
    const [mark] = time.children;
    assert.equal(mark.className, 'copy-mark chat-copy');
    assert.equal(mark.dataset.copyValue, text, 'the text exactly as it was written');
    assert.equal(mark.attrs['aria-label'], 'نسخ الرسالة');
    assert.equal(mark.attrs.role, 'button');
    assert.equal(mark.attrs.tabindex, '0');
  }
  // Ours keeps its ticks after the time.
  const ours = area.children[1].children.find((c) => c.className === 'chat-time');
  assert.equal(ours.children.at(-1), 'ticks');
});

test('an empty message and the end line have no mark', () => {
  const { area, add } = draw();
  add('user', '   ', 't');
  add('admin', 'تم إنهاء المحادثة', 't', null, { kind: 'end' });
  const time = area.children[0].children.find((c) => c.className === 'chat-time');
  assert.equal(time.children.length, 0);
  assert.equal(area.children[1].className, 'chat-end');
  assert.ok(!JSON.stringify(area.children[1]).includes('copy-mark'));
});

test('the account page support tab: a mark on each message, its text escaped in the attribute', () => {
  const escapeHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  const context = { escapeHtml, formatDisplayDateTime: (v) => v };
  vm.runInNewContext(`${fnIn(pageJs, 'accountSupportWho')}\n${fnIn(pageJs, 'accountThreadHtml')}\nthis.html = accountThreadHtml;`, context);
  const html = context.html([
    { sender: 'user', text: 'قال "مرحبا" <x>', createdAt: 't' },
    { sender: 'admin', text: 'ردنا', createdAt: 't' },
    { sender: 'admin', kind: 'end', text: 'انتهت', createdAt: 't' },
  ]);
  assert.equal((html.match(/class="copy-mark chat-copy"/g) || []).length, 2);
  assert.ok(html.includes('data-copy-value="قال &quot;مرحبا&quot; &lt;x&gt;"'));
  assert.ok(html.includes('data-copy-value="ردنا"'));
});

test('copyable.js copies a mark\'s value and leaves the marks alone; the mark is sized', () => {
  assert.match(copyable, /button\.dataset\.copyValue/);
  assert.match(copyable, /closest\('\.copy-mark'\)/);
  assert.match(copyable, /\.copy-mark/);
  assert.match(css, /\.chat-copy \{/);
});
