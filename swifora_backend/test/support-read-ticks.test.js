// Seen ticks under support lines in the dashboard (the owner, 2026-12-16):
// one grey tick sent, two blue ticks once the user saw it, live by socket.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../src/public/css/style.css'), 'utf8');

function fn(name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start > 0, name);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(name);
}

test('one grey tick, then two blue ticks, each with its words', () => {
  const document = {
    createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }),
  };
  const chatTicks = new Function('document', `${fn('chatTicks')}; return chatTicks;`)(document);
  const sent = chatTicks(false);
  assert.equal(sent.className, 'chat-ticks');
  assert.equal(sent.textContent, '✓');
  assert.equal(sent.attrs['aria-label'], 'وصلت ولسا ما شافها');
  const seen = chatTicks(true);
  assert.equal(seen.className, 'chat-ticks read');
  assert.equal(seen.textContent, '✓✓');
  assert.equal(seen.attrs['aria-label'], 'شافها');
  assert.match(css, /\.chat-window \.chat-ticks\.read \{ color: var\(--info-text\); \}/);
});

test('only support lines in an app conversation get ticks; the socket turns them blue', () => {
  assert.match(src, /sender === 'admin' && activeChatUserId && !String\(activeChatUserId\)\.startsWith\('contact:'\)/);
  assert.match(src, /supportSocket\.on\('support_read', \(data\) => \{\s*if \(data\?\.sender === 'admin' && String\(activeChatUserId\) === String\(data\.userId\)\) \{\s*markChatTicksRead\(\);/);
  // A user line arriving in the open conversation is marked seen (only while the page is in front).
  assert.match(fn('markActiveChatSeen'), /document\.visibilityState !== 'visible'/);
  assert.match(src, /appendChatMessage\('user', data\.text, data\.createdAt, null, \{ id: data\._id, imageId: data\.imageId, caption: data\.caption \}\);\s*\/\/[^\n]*\n\s*markActiveChatSeen\(\);/);
});
