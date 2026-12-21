// «باسم مين بترد» above each support conversation (the owner, 2026-12-21):
// «موظفات» (a name by turn), «المدير» or «ميرنا»; it replaced «اسمك بمحادثات
// الدعم» (services/supportVoice.js, public/js/support-voice.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { AI, MANAGER, MODES, STAFF_NAMES, signatureOfVoice } = require('../src/services/supportVoice');
const { STAFF_TITLE, signatureFor } = require('../src/services/supportSignature');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

test('the owner\'s five names, by turn, and the three choices', () => {
  assert.deepEqual(STAFF_NAMES, ['ريم', 'لانا', 'دانة', 'شهيناز', 'جنى']);
  assert.deepEqual(MODES, ['staff', 'manager', 'ai']);
});

test('each choice signs its lines as the app shows them', () => {
  assert.deepEqual(signatureOfVoice({ mode: 'staff', staffName: 'شهيناز' }), { title: 'موظفة', name: 'شهيناز' });
  assert.deepEqual(signatureOfVoice({ mode: 'manager', staffName: 'ريم' }), { title: 'فريق سويفورا', name: 'المدير' });
  assert.deepEqual(signatureOfVoice({ mode: 'ai', staffName: 'ريم' }), { title: 'مساعدة ذكاء اصطناعي', name: 'ميرنا' });
  assert.deepEqual(MANAGER, { title: 'فريق سويفورا', name: 'المدير' });
  assert.deepEqual(AI, { title: 'مساعدة ذكاء اصطناعي', name: 'ميرنا' });
  // A copy each time: nobody can change the shared one.
  assert.notEqual(signatureOfVoice({ mode: 'ai' }), signatureOfVoice({ mode: 'ai' }));
});

test('no account signs nothing; staff lines say «فريق الدعم»', async () => {
  assert.equal(await signatureFor(null, 'u1'), null);
  assert.equal(await signatureFor({}, 'u1'), null);
  assert.equal(STAFF_TITLE, 'فريق الدعم');
});

test('the dashboard: the three boxes above the chat for the owner, «اسمك» gone', () => {
  const main = read('src/public/js/main.js');
  const page = read('src/views/admin/index.ejs');
  const voice = read('src/public/js/support-voice.js');
  assert.doesNotMatch(page, /supportSignatureOpen|support-signature\.js/);
  assert.ok(!fs.existsSync(path.join(root, 'src/public/js/support-signature.js')));
  assert.match(page, /<% if \(isOwner\) \{ %><script src="\/js\/support-voice\.js\?v=<%= assetVersion %>"><\/script><% \} %>/);
  assert.match(main, /\$\{adminAccount\.isOwner \? '<div class="chat-voice" id="chatVoice"><\/div>' : ''\}/);
  assert.match(main, /if \(!isPublicContact && typeof window\.renderSupportVoice === 'function'\) window\.renderSupportVoice\(userId\);/);
  for (const label of ["'موظفات'", "'المدير'", "'ذكاء اصطناعي'"]) assert.ok(voice.includes(label), label);
  // Text only, never HTML from the server.
  assert.doesNotMatch(voice, /innerHTML/);
});
