// «باسم مين بترد» inside a user's file too (the owner, 2026-12-21: «نفس
// الموضوع اعمله لمن ابعت رسالة دعم من داخل ملف مستخدم»): the same three
// boxes above the reply in the tab «الدعم», for the owner; they show and
// change the conversation's voice, which signs the reply on the server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const voiceJs = read('src/public/js/support-voice.js');
const pageJs = read('src/public/js/account-page.js');
const css = read('src/public/css/style.css');

function fnIn(source, name) {
  const match = source.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

/** Just enough DOM for support-voice.js. */
function element(tag) {
  return {
    tag, children: [], dataset: {}, attrs: {}, textContent: '', className: '', disabled: false, listeners: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    append(...c) { this.children.push(...c); },
    replaceChildren(...c) { this.children = [...c]; },
    querySelector(sel) { return this.all().find((e) => e.className && sel === `.${e.className.split(' ')[0]}`) || null; },
    querySelectorAll(sel) { return this.all().filter((e) => sel === 'button' && e.tag === 'button'); },
    all() { return this.children.flatMap((c) => (typeof c === 'object' ? [c, ...c.all()] : [])); },
  };
}

function load(answers) {
  const calls = [];
  const window = {};
  const context = {
    window,
    document: { createElement: element, getElementById: () => null },
    activeChatUserId: null,
    supportSignatureText: (s) => `${s.name} · ${s.title}`,
    adminFetch: async (url, options = {}) => {
      calls.push({ url, method: options.method || 'GET', body: options.body });
      return { json: async () => answers.shift() };
    },
  };
  vm.runInNewContext(voiceJs, context);
  return { window, calls };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('the file\'s box shows the conversation\'s voice and changes it', async () => {
  const { window, calls } = load([
    { success: true, mode: 'staff', staffName: 'دانة', signature: { name: 'دانة', title: 'موظفة' } },
    { success: true, mode: 'ai', staffName: 'دانة', signature: { name: 'ميرنا', title: 'مساعدة ذكاء اصطناعي' } },
  ]);
  const box = element('div');
  box.isConnected = true;
  await window.renderSupportVoiceIn(box, 'u42');
  assert.deepEqual(calls[0], { url: '/api/chat/admin/voice/u42', method: 'GET', body: undefined });
  const buttons = box.all().filter((e) => e.tag === 'button');
  assert.deepEqual(buttons.map((b) => b.textContent), ['موظفات · دانة', 'المدير', 'ذكاء اصطناعي']);
  assert.deepEqual(buttons.map((b) => b.attrs['aria-pressed']), ['true', 'false', 'false']);
  assert.match(box.all().find((e) => e.className === 'chat-voice-note').textContent, /«دانة · موظفة»/);

  buttons[2].listeners.click();
  await flush();
  assert.equal(calls[1].url, '/api/chat/admin/voice/u42');
  assert.equal(calls[1].method, 'PUT');
  assert.deepEqual(JSON.parse(calls[1].body), { mode: 'ai' });
  const after = box.all().filter((e) => e.tag === 'button');
  assert.deepEqual(after.map((b) => b.attrs['aria-pressed']), ['false', 'false', 'true']);
  assert.match(box.all().find((e) => e.className === 'chat-voice-note').textContent, /«ميرنا · مساعدة ذكاء اصطناعي»/);
});

test('a file closed before the answer comes is left alone', async () => {
  const { window } = load([{ success: true, mode: 'manager', signature: { name: 'المدير', title: 'فريق سويفورا' } }]);
  const box = element('div');
  box.isConnected = false;
  await window.renderSupportVoiceIn(box, 'u1');
  assert.equal(box.children.length, 0);
});

test('a guest conversation or no user draws nothing', async () => {
  const { window, calls } = load([]);
  const box = element('div');
  box.isConnected = true;
  await window.renderSupportVoiceIn(box, 'contact:abc');
  await window.renderSupportVoiceIn(box, '');
  assert.equal(calls.length, 0);
});

test('the support page keeps its box, following the open conversation', () => {
  assert.match(voiceJs, /window\.renderSupportVoice = function renderSupportVoice\(userId\) \{\n\s+return load\(document\.getElementById\('chatVoice'\), userId, \(\) => userId === activeChatUserId\);/);
  assert.doesNotMatch(voiceJs, /innerHTML/);
});

test('the file: the boxes above the reply, for the owner who may reply', () => {
  assert.match(pageJs, /const voice = canSend && adminAccount\?\.isOwner === true && typeof window\.renderSupportVoiceIn === 'function';/);
  assert.match(pageJs, /\$\{voice \? '<div class="chat-voice acct-voice"><\/div>' : ''\}\n\s+\$\{canSend \? `\n\s+<form class="acct-support-form"/);
  assert.match(pageJs, /if \(voice\) window\.renderSupportVoiceIn\(body\.querySelector\('\.acct-voice'\), userId\);/);
  assert.match(css, /\.acct-voice \{/);
});

test('the file\'s thread says who each of our lines went out as', () => {
  const context = {
    escapeHtml: (v) => String(v).replace(/</g, '&lt;'),
    formatDisplayDateTime: (v) => v,
    supportSignatureText: (s) => `${s.name} · ${s.title}`,
  };
  vm.runInNewContext(`${fnIn(pageJs, 'accountSupportWho')}\n${fnIn(pageJs, 'accountThreadHtml')}\nthis.html = accountThreadHtml;`, context);
  const html = context.html([
    { sender: 'admin', text: 'أهلا', signature: { name: 'ميرنا', title: 'مساعدة ذكاء اصطناعي' }, createdAt: 't' },
    { sender: 'admin', text: 'قديمة', createdAt: 't' },
    { sender: 'user', text: 'شكرا', createdAt: 't' },
  ]);
  const who = [...html.matchAll(/<span class="acct-msg-who">([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(who, ['ميرنا · مساعدة ذكاء اصطناعي', 'الدعم', 'هو']);
});
