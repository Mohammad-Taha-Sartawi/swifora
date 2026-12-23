// The dashboard updates itself (the owner, 2026-12-22: «ما لازم اعمل تحديث
// عشان اشوف اشعارات»): the badges and the bell are read again every minute
// and on return to the tab; a support chat handled by another employee
// lowers the support number.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, '..', 'src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');
const fnIn = (name) => main.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`))[0];

function harness(...open) {
  const calls = [];
  const listeners = {};
  const timers = [];
  const context = {
    calls,
    Date,
    adminAccountRestricted: () => false,
    activePageKeys: () => open,
    loadDashboardStats: () => calls.push('stats'),
    loadConversations: () => calls.push('chat'),
    loadFollowUp: () => calls.push('follow-up'),
    LIVE_BADGE_TOPICS: ['dashboard', 'feedback'],
    LIVE_PAGE_LOADERS: { orders: () => calls.push('orders'), 'support-chat': () => calls.push('chat-page') },
    document: {
      hidden: false,
      addEventListener: (type, fn) => { listeners[type] = fn; },
      getElementById: () => null,
    },
    setInterval: (fn, ms) => timers.push([fn, ms]),
  };
  vm.createContext(context);
  const block = main.slice(main.indexOf('function refreshLiveBadges()'), main.indexOf('function onAdminUpdate(data) {'));
  vm.runInContext(`${block}\n${fnIn('applyLiveTopics')}`, context);
  return { context, calls, listeners, timers };
}

test('every minute the badges and the support number are read again', () => {
  const { calls, timers } = harness('orders');
  assert.equal(timers.length, 1);
  assert.equal(timers[0][1], 60000);
  timers[0][0]();
  assert.deepEqual(calls, ['stats', 'chat']);
});

test('while nobody looks at the tab nothing is read every minute', () => {
  const { context, calls, timers } = harness('orders');
  context.document.hidden = true;
  timers[0][0]();
  assert.deepEqual(calls, []);
});

test('on the support page the page itself reloads the chats', () => {
  const { calls, timers } = harness('support-chat');
  timers[0][0]();
  assert.deepEqual(calls, ['stats']);
});

test('back to the tab after a while: badges and the page in front', () => {
  const { context, calls, listeners } = harness('orders');
  context.document.hidden = true;
  listeners.visibilitychange();
  // A quick look elsewhere: nothing reloads.
  context.document.hidden = false;
  listeners.visibilitychange();
  assert.deepEqual(calls, []);

  context.document.hidden = true;
  listeners.visibilitychange();
  vm.runInContext('liveHiddenAt -= 31000', context);
  context.document.hidden = false;
  listeners.visibilitychange();
  assert.deepEqual(calls, ['stats', 'chat', 'orders']);
});

test('a chat handled elsewhere lowers the support number on any page', () => {
  const { context, calls } = harness('orders');
  vm.runInContext("applyLiveTopics(new Set(['support-chat']))", context);
  assert.deepEqual(calls, ['chat']);
});

test('the page under an option\'s window follows too', () => {
  const { context, calls } = harness('home', 'orders');
  vm.runInContext("applyLiveTopics(new Set(['orders', 'feedback']))", context);
  assert.deepEqual(calls, ['stats', 'follow-up', 'orders']);
});
