// The whole support conversation in the dashboard (the owner, 2026-12-21):
// when the person writes again after «تم الحل», the old part shows too, not
// only the new one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const chat = read('src/routes/chat.js');

function fnIn(source, name) {
  const match = source.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

const lines = (messages) => {
  const context = {};
  vm.runInNewContext(`${fnIn(main, 'chatHistoryLines')}\nthis.run = chatHistoryLines;`, context);
  return JSON.parse(JSON.stringify(context.run(messages)));
};

test('an old solve with no end line gets one, at the time it was solved', () => {
  const out = lines([
    { sender: 'user', text: 'قديم', resolvedAt: 'r1' },
    { sender: 'admin', text: 'رد قديم', resolvedAt: 'r1' },
    { sender: 'user', text: 'جديد', resolvedAt: null },
  ]);
  assert.deepEqual(out.map((m) => m.text), ['قديم', 'رد قديم', 'تم إنهاء المحادثة', 'جديد']);
  assert.equal(out[2].kind, 'end');
  assert.equal(out[2].createdAt, 'r1');
});

test('a solve that has its end line, or nothing solved, adds nothing', () => {
  const withEnd = [
    { sender: 'user', text: 'أ', resolvedAt: 'r1' },
    { sender: 'admin', text: 'تم إنهاء المحادثة من فريق الدعم', kind: 'end', resolvedAt: 'r1' },
    { sender: 'user', text: 'ب', resolvedAt: null },
  ];
  assert.equal(lines(withEnd).length, 3);
  assert.equal(lines([{ sender: 'user', text: 'مفتوح', resolvedAt: null }]).length, 1);
  assert.deepEqual(lines(null), []);
});

test('two solves one after the other each end with their own line', () => {
  const out = lines([
    { sender: 'user', text: '1', resolvedAt: 'r1' },
    { sender: 'user', text: '2', resolvedAt: 'r2' },
  ]);
  assert.deepEqual(out.map((m) => m.kind || m.text), ['1', 'end', '2', 'end']);
});

test('the server sends the whole conversation, newest 200, oldest first', () => {
  const route = chat.slice(chat.indexOf("router.get('/admin/messages/:userId'"), chat.indexOf("router.post('/admin/messages/:userId/read'"));
  assert.match(route, /ChatMessage\.find\(\{ userId: rawConversationId \}\)/);
  assert.match(route, /\.sort\(\{ createdAt: -1, _id: -1 \}\)\n\s+\.limit\(200\)\n\s+\.lean\(\)\)\.reverse\(\)/);
  assert.match(main, /chatHistoryLines\(messages\)\.forEach\(m => appendChatMessage\(/);
});
