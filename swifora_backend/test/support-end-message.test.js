// «تم إنهاء المحادثة» (the owner, 2026-12-21): «تم الحل» in support chat
// sends it at the bottom of the conversation; the app shows it as a support
// line, the dashboard as a grey line in the middle.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT } = require('../src/services/supportNames');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const pageJs = read('src/public/js/account-page.js');
const css = read('src/public/css/style.css');
const chat = read('src/routes/chat.js');

function fnIn(source, name) {
  const match = source.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

/** A small stand-in for the chat area. */
function fakeDocument() {
  const make = (tag) => ({ tag, className: '', textContent: '', children: [], append(...c) { this.children.push(...c); }, prepend(...c) { this.children.unshift(...c); }, appendChild(c) { this.children.push(c); } });
  const area = make('div');
  area.scrollHeight = 10;
  return { area, document: { createElement: make, getElementById: (id) => (id === 'chatMessagesArea' ? area : null) } };
}

test('the dashboard draws the end line in the middle, as text (never HTML)', () => {
  const { area, document } = fakeDocument();
  const context = { document, formatDisplayDateTime: (v) => `[${v}]`, activeChatUserId: 'u1', supportSignatureText: () => '', chatTicks: () => '', chatCopyMark: () => 'copy' };
  vm.runInNewContext(`${fnIn(main, 'appendChatMessage')}\nthis.add = appendChatMessage;`, context);
  context.add('admin', '<b>تم إنهاء المحادثة</b>', '2026-12-21', { name: 'سارة', title: 'موظفة' }, { kind: 'end' });
  const [end] = area.children;
  assert.equal(end.className, 'chat-end');
  assert.equal(end.children[0].textContent, '<b>تم إنهاء المحادثة</b>');
  assert.equal(end.children[1].textContent, '[2026-12-21]');
  context.add('admin', 'رد عادي', '2026-12-21', null, {});
  assert.equal(area.children[1].className, 'chat-msg admin');
});

test('the account page thread and the archive pass the marker; the line is escaped', () => {
  const context = { escapeHtml: (v) => String(v).replace(/</g, '&lt;'), formatDisplayDateTime: (v) => v };
  vm.runInNewContext(`${fnIn(pageJs, 'accountThreadHtml')}\nthis.html = accountThreadHtml;`, context);
  const html = context.html([{ sender: 'admin', kind: 'end', text: '<i>انتهت', createdAt: 't' }]);
  assert.match(html, /^<li class="acct-msg-end"><p>&lt;i>انتهت<\/p><time>t<\/time><\/li>$/);
  assert.match(main, /appendChatMessage\(m\.sender, m\.text, m\.createdAt, m\.signature, \{ read: m\.read, kind: m\.kind, id: m\._id, imageId: m\.imageId, caption: m\.caption \}\)/);
  assert.match(main, /appendChatMessage\(m\.sender, m\.text, m\.createdAt, m\.signature, \{ kind: m\.kind, imageId: m\.imageId, caption: m\.caption \}\)/);
  assert.match(css, /\.chat-end, \.acct-msg-end \{/);
});

test('the server: one end line before the conversation is archived, for users and guests', () => {
  // The guest and user «تم الحل», shared by one and «تم الحل للكل».
  const resolve = chat.slice(chat.indexOf('async function resolveContactConversation('), chat.indexOf("router.delete('/admin/resolve/:userId'"));
  assert.match(resolve, /\$push: \{ messages: \{ sender: 'admin', text, kind: 'end' \} \}/);
  assert.ok(resolve.indexOf("kind: 'end',") < resolve.indexOf('await ChatMessage.updateMany('), 'sent before archiving, so it is archived with it');
  assert.match(resolve, /if \(await ChatMessage\.exists\(\{ userId, resolvedAt: null \}\)\)/);
  assert.match(chat, /const supportEndText = async \(\) => \(await supportNames\(\)\)\.endText;/);
  assert.equal(DEFAULT.endText, 'تم إنهاء المحادثة من فريق الدعم. إذا احتجت أي مساعدة أخرى، أرسل لنا رسالة جديدة.');
});
