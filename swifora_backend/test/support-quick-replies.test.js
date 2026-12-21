// Ready replies in support chats (the owner, 2026-12-17): the ⚡ button in
// both chat windows (users and guests), sending one as it is, and the
// 24-hour stay of a solved conversation in the user's app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const main = read('src/public/js/main.js');
const quick = read('src/public/js/quick-replies.js');
const chat = read('src/routes/chat.js');

test('the ready replies button is in both chat windows, for those who may answer', () => {
  const buttons = main.match(/adminCan\('chat\.send'\) \? '<button type="button" id="quickRepliesButton"/g) || [];
  assert.equal(buttons.length, 2);
  assert.match(read('src/views/admin/index.ejs'), /<script src="\/js\/quick-replies\.js\?v=<%= assetVersion %>"><\/script>/);
});

test('«أرسل» sends the reply as it is; typing still sends the box', () => {
  assert.match(main, /async function sendAdminReply\(presetText = null\)/);
  assert.match(main, /const text = \(preset \? presetText : input\.value\)\.trim\(\);/);
  assert.match(main, /if \(!preset\) input\.value = '';/);
  assert.match(quick, /sendAdminReply\(reply\.text\);/);
  // Only the owner gets «إدارة الردود» (the server says canManage).
  assert.match(quick, /if \(canManage && !panel\.querySelector\('\.quick-replies-manage'\)\)/);
});

test('a solved conversation stays in the app for 24 hours, and until its answer is seen', () => {
  assert.match(chat, /const RESOLVED_VISIBLE_MS = 24 \* 60 \* 60 \* 1000;/);
  assert.match(chat, /ChatMessage\.find\(await visibleToUser\(req\.userId\)\)/);
  assert.match(chat, /\.\.\.\(await visibleToUser\(req\.userId\)\),/);
  assert.match(chat, /\$or: \[\{ read: false \}, \{ readAt: \{ \$gt: dayAgo \} \}\],/);
  // Solving no longer marks the support replies read.
  assert.doesNotMatch(chat, /\$set: \{ resolvedAt, expiresAt: retentionEnd\(resolvedAt\), read: true \}/);
});
