// The support chat in the dashboard (the owner, 2026-12-23): a reply that was
// not sent comes back to the box with a warning; lines never show under
// another customer's name; and while one employee answers, the others see
// «الموظف … يباشر مع المستخدم» instead of the box (js/support-lock.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const lockJs = read('src/public/js/support-lock.js');
const pageJs = read('src/public/js/account-page.js');

function fn(name) {
  const match = main.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

function element(dataset = {}) {
  return {
    dataset, children: [], value: '', hidden: false, listeners: {}, innerHTML: '',
    setAttribute() {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    append(...c) { this.children.push(...c); },
    replaceChildren(...c) { this.children = c; },
    querySelector() { return null; },
    all() { return this.children.flatMap((c) => (typeof c === 'object' ? [c, ...c.all()] : [])); },
    querySelectorAll(sel) { return this.all().filter((e) => sel === 'button' && e.tag === 'button'); },
    words() { return this.all().map((e) => e.textContent).filter(Boolean); },
  };
}

/** The support page with one conversation open, and answers the test holds. */
function page({ isOwner = false, id = 'rima', confirm = true } = {}) {
  const input = element();
  const area = element();
  const bar = element({ lockOf: 'u1' });
  const box = element({ lockBox: 'u1' });
  const alerts = [];
  const calls = [];
  const shown = [];
  const context = {
    activeChatUserId: 'u1',
    archivedConversations: null,
    conversations: [],
    adminAccount: { id, isOwner },
    adminAlert: (text) => { alerts.push(text); },
    adminConfirm: async () => confirm,
    adminCan: () => true,
    adminCanAskOwner: () => false,
    PERMISSION_DENIED_MESSAGE: 'لا',
    adminFetch: (url, options = {}) => new Promise((resolve, reject) => {
      calls.push({ url, method: options.method || 'GET', body: options.body, answer: (status, data) => resolve({ ok: status < 400, status, json: async () => data }), fail: () => reject(new Error('offline')) });
    }),
    appendChatMessage: (sender, text, time, signature, extra = {}) => {
      shown.push({ under: context.activeChatUserId, sender, text, id: extra.id });
      area.children.push(element({ messageId: String(extra.id || '') }));
    },
    chatHistoryLines: (messages) => messages,
    loadConversations: () => {},
    renderConversations: () => {},
    formatDisplayDateTime: () => '5:00',
    console: { error() {} },
    setInterval: () => 0,
    document: {
      hidden: false,
      createElement: (tag) => Object.assign(element(), { tag }),
      getElementById: (name) => ({
        adminChatInput: input, chatMessagesArea: area, chatWindow: area,
        'page-support-chat': { classList: { contains: () => true } },
      }[name] || null),
      querySelectorAll: (sel) => (sel === '.chat-lock' ? [bar] : sel === '[data-lock-box]' ? [box] : []),
    },
  };
  vm.createContext(context);
  vm.runInContext([lockJs, ...['chatLineShown', 'sendAdminReply', 'loadChatMessages', 'resolveChat', 'onSupportStaffReply'].map(fn)].join('\n'), context);
  return { context, input, area, bar, box, alerts, calls, shown };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const LOCK = { adminId: 'suad', name: 'سعاد', isOwner: false, text: 'الموظف سعاد يباشر مع المستخدم', freesAt: null };

test('a reply that failed returns to the box, and the employee is told', async () => {
  for (const break_ of [(call) => call.answer(500, {}), (call) => call.fail()]) {
    const p = page();
    p.input.value = 'أهلاً وسهلاً';
    const sending = p.context.sendAdminReply();
    assert.equal(p.input.value, '');
    break_(p.calls[0]);
    await sending;
    assert.equal(p.input.value, 'أهلاً وسهلاً');
    assert.match(p.alerts[0], /ما انبعت ردّك[\s\S]*النص رجع للمربع/);
    assert.equal(p.shown.length, 0);
  }
});

test('something newer in the box is not overwritten: the lost text is in the warning', async () => {
  const p = page();
  p.input.value = 'الأول';
  const sending = p.context.sendAdminReply();
  p.input.value = 'الثاني';
  p.calls[0].answer(500, {});
  await sending;
  assert.equal(p.input.value, 'الثاني');
  assert.match(p.alerts[0], /النص اللي ما انبعت:\nالأول$/);
});

test('a reply goes to, and shows under, the conversation it was written in', async () => {
  const p = page();
  p.input.value = 'لزبون واحد';
  const sending = p.context.sendAdminReply();
  assert.equal(p.calls[0].url, '/api/chat/admin/reply/u1');
  p.context.activeChatUserId = 'u2';
  p.calls[0].answer(201, { _id: 'm1' });
  await sending;
  assert.deepEqual(p.shown, []);

  // Its failure does not put the first customer's answer in the second's box.
  const q = page();
  q.input.value = 'لزبون واحد';
  const failing = q.context.sendAdminReply();
  q.context.activeChatUserId = 'u2';
  q.calls[0].answer(500, {});
  await failing;
  assert.equal(q.input.value, '');
  assert.match(q.alerts[0], /لزبون واحد/);
});

test('a conversation that loads late does not show under another name', async () => {
  const p = page();
  const first = p.context.loadChatMessages('u1');
  p.context.activeChatUserId = 'u2';
  const second = p.context.loadChatMessages('u2');
  p.calls[1].answer(200, [{ sender: 'user', text: 'أنا الثاني', _id: 'b' }]);
  await flush();
  p.calls[0].answer(200, [{ sender: 'user', text: 'أنا الأول', _id: 'a' }]);
  await first;
  p.calls.at(-1).answer(200, {});
  await second;
  assert.deepEqual(p.shown.map((line) => line.text), ['أنا الثاني']);
  assert.ok(!p.calls.some((call) => call.url === '/api/chat/admin/messages/u1/read'), 'not marked read unseen');
});

test('a colleague\'s reply appears once, and only in its conversation', () => {
  const p = page();
  p.context.conversations = [{ userId: 'u9', lastMessage: 'قديم' }];
  p.context.onSupportStaffReply({ _id: 'm1', userId: 'u1', text: 'من سعاد' });
  p.context.onSupportStaffReply({ _id: 'm1', userId: 'u1', text: 'من سعاد' });
  p.context.onSupportStaffReply({ _id: 'm2', userId: 'u9', text: 'لغيره' });
  assert.deepEqual(p.shown.map((line) => line.text), ['من سعاد']);
  assert.equal(p.context.conversations[0].lastMessage, 'لغيره', 'the list\'s last line follows');
});

test('held by a colleague: the line instead of the box; refused text comes back', async () => {
  const p = page();
  p.input.value = 'أهلاً';
  const sending = p.context.sendAdminReply();
  p.calls[0].answer(409, { code: 'CHAT_LOCKED', message: 'x', lock: LOCK });
  await sending;
  assert.equal(p.input.value, 'أهلاً');
  assert.match(p.alerts[0], /الموظف سعاد يباشر مع المستخدم/);
  assert.equal(p.box.hidden, true);
  assert.equal(p.bar.hidden, false);
  assert.ok(p.bar.words().includes('الموظف سعاد يباشر مع المستخدم'));
  assert.equal(p.bar.querySelectorAll('button').length, 0);
  // Freed, live: the box is back with the text.
  p.context.onSupportLock({ userId: 'u1', lock: null });
  assert.equal(p.box.hidden, false);
  assert.equal(p.bar.hidden, true);
  assert.equal(p.input.value, 'أهلاً');
});

test('its holder hands it over; the owner writes, takes it or opens it for all', async () => {
  const mine = page({ id: 'suad' });
  mine.context.onSupportLock({ userId: 'u1', lock: LOCK });
  assert.equal(mine.box.hidden, false);
  assert.deepEqual(mine.bar.querySelectorAll('button').map((b) => b.dataset.lockAct), ['release']);
  assert.ok(mine.bar.words().includes('سلّم المحادثة'));

  const owner = page({ id: 'boss', isOwner: true });
  owner.context.onSupportLock({ userId: 'u1', lock: LOCK });
  assert.equal(owner.box.hidden, false, 'the owner can always write');
  const [take] = owner.bar.querySelectorAll('button');
  assert.deepEqual(owner.bar.querySelectorAll('button').map((b) => b.dataset.lockAct), ['take', 'release']);
  take.listeners.click();
  await flush();
  assert.equal(owner.calls[0].url, '/api/chat/admin/lock/u1/take');
  owner.calls[0].answer(200, { success: true, lock: { ...LOCK, adminId: 'boss', isOwner: true } });
  await flush();
  assert.deepEqual(owner.bar.querySelectorAll('button').map((b) => b.dataset.lockAct), ['release']);
});

test('an hour without an answer opens the box by itself', () => {
  const p = page();
  p.context.onSupportLock({ userId: 'u1', lock: { ...LOCK, freesAt: new Date(Date.now() + 60000).toISOString() } });
  assert.equal(p.box.hidden, true);
  const lock = vm.runInContext("supportLockOf('u1', Date.now() + 61000)", p.context);
  assert.equal(lock, null);
});

test('«تم الحل» that failed says so and leaves the conversation open', async () => {
  const p = page();
  const solving = p.context.resolveChat('u1');
  await flush();
  p.calls[0].answer(500, {});
  await solving;
  assert.equal(p.context.activeChatUserId, 'u1');
  assert.match(p.alerts[0], /المحادثة لسا مفتوحة/);
  const q = page();
  const refused = q.context.resolveChat('u1');
  await flush();
  q.calls[0].answer(409, { code: 'CHAT_LOCKED', lock: LOCK });
  await refused;
  assert.match(q.alerts[0], /سعاد يباشر مع المستخدم، وهو اللي بيحلّها/);
});

test('the same rule in an account\'s file, and names are never HTML', () => {
  assert.match(pageJs, /class="chat-lock acct-lock" data-lock-of="\$\{escapeHtml\(userId\)\}"/);
  assert.match(pageJs, /<form class="acct-support-form" data-lock-box="\$\{escapeHtml\(userId\)\}"/);
  assert.match(pageJs, /supportReplyRefused\(section\.dataset\.supportUser, res\.status, data\)/);
  assert.doesNotMatch(lockJs, /innerHTML/);
  assert.match(main, /supportSocket\.on\('support_staff_reply', onSupportStaffReply\);/);
});
