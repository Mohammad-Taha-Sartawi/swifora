// Pictures in the dashboard's support chat and report window
// (js/support-pictures.js): shown under a line with what was written, picked
// beside the reply box, sent once, and back in the box when not sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const pictures = read('src/public/js/support-pictures.js');
const accountPage = read('src/public/js/account-page.js');
const lockJs = read('src/public/js/support-lock.js');
const index = read('src/views/admin/index.ejs');
const modals = read('src/views/admin/partials/modals.ejs');

function fn(source, name) {
  const match = source.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

/** A picker's box, with the parts the script asks for. */
function pickerBox() {
  const parts = {
    '.support-picture-chosen': { hidden: true, innerHTML: '' },
    '[data-support-picture="pick"]': { disabled: false },
    input: { value: 'C:\\fake\\a.jpg' },
  };
  const picker = { querySelector: (sel) => parts[sel] };
  const box = { value: '', querySelector: (sel) => (sel === '.support-picture' ? picker : null) };
  picker.parentElement = box;
  return { box, picker, parts };
}

class FakeForm {
  constructor() { this.entries = []; }
  append(name, value) { this.entries.push([name, value]); }
}

function load(extra = {}, sources = []) {
  const alerts = [];
  const context = {
    escapeHtml: (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    adminAlert: (text) => alerts.push(text),
    lightAdImage: async (file) => file,
    FormData: FakeForm,
    encodeURIComponent,
    WeakMap,
    document: { addEventListener() {} },
    console: { error() {} },
    ...extra,
  };
  vm.createContext(context);
  vm.runInContext([pictures, ...sources].join('\n'), context);
  return { context, alerts };
}

test('a picture opens from the chat\'s or the report\'s own address, and only when there is one', () => {
  const { context } = load();
  assert.equal(context.supportPictureHtml({ text: 'مرحبا' }), '');
  assert.match(context.supportPictureHtml({ imageId: 'a1' }), /href="\/api\/chat\/admin\/images\/a1" target="_blank" rel="noopener"/);
  assert.match(context.supportPictureHtml({ imageId: 'a"1' }, 'report'), /src="\/admin\/reports\/images\/a%221"/);
});

test('text alone goes as JSON as before; a picture goes as a form with every field', () => {
  const { context } = load();
  const plain = context.supportReplyRequest({ text: 'أهلاً' }, null);
  assert.equal(plain.headers['Content-Type'], 'application/json');
  assert.equal(plain.body, '{"text":"أهلاً"}');
  const file = { name: 'a.jpg' };
  const form = context.supportReplyRequest({ text: 'هاي', to: ['1', '2'] }, file);
  assert.equal('headers' in form, false, 'the browser writes the boundary');
  assert.deepEqual(form.body.entries, [['text', 'هاي'], ['to', '1'], ['to', '2'], ['image', file]]);
});

test('picking: a kind the server refuses or a large one is said at once', async () => {
  const { context, alerts } = load();
  const { box, picker, parts } = pickerBox();
  await context.pickSupportPicture(picker, { name: 'a.pdf', type: 'application/pdf', size: 10 });
  await context.pickSupportPicture(picker, { name: 'a.jpg', type: 'image/jpeg', size: 4 * 1024 * 1024 });
  assert.deepEqual(alerts, ['أرسل صورة بصيغة JPG أو PNG.', 'الصورة كبيرة: الحد 3 ميغابايت.']);
  assert.equal(context.pickedSupportPicture(box), null);
  const file = { name: '<b>.jpg', type: 'image/jpeg', size: 10 };
  await context.pickSupportPicture(picker, file);
  assert.equal(context.pickedSupportPicture(box), file);
  assert.match(parts['.support-picture-chosen'].innerHTML, /&#60;b&#62;\.jpg/);
  context.setSupportPicture(box, null);
  assert.equal(context.pickedSupportPicture(box), null);
  assert.equal(parts['.support-picture-chosen'].hidden, true);
});

/** The inbox's reply box with a picture picked. */
function inbox() {
  const { box, parts } = pickerBox();
  const input = { value: '', parentElement: box };
  const calls = [];
  const shown = [];
  const loaded = load({
    activeChatUserId: 'u1',
    adminFetch: (url, options) => new Promise((resolve, reject) => {
      calls.push({ url, options, answer: (status, data) => resolve({ ok: status < 400, status, json: async () => data }), fail: () => reject(new Error('offline')) });
    }),
    appendChatMessage: (...args) => shown.push(args),
    chatLineShown: () => false,
    loadConversations() {},
    supportReplyRefused: (_id, _status, data) => `ما انبعت ردّك. ${data.message}`,
  }, [fn(main, 'sendAdminReply')]);
  loaded.context.document.getElementById = () => input;
  return { ...loaded, box, parts, input, calls, shown };
}

test('a picture alone is sent, once however many times it is pressed, and shows in the chat', async () => {
  const { context, box, parts, calls, shown } = inbox();
  const file = { name: 'a.jpg' };
  context.setSupportPicture(box, file);
  const first = context.sendAdminReply();
  await context.sendAdminReply();
  assert.equal(calls.length, 1);
  assert.match(parts['.support-picture-chosen'].innerHTML, /عم تنبعت/);
  assert.equal(parts['[data-support-picture="pick"]'].disabled, true);
  calls[0].answer(201, { _id: 'm1', imageId: 'i1', text: 'x', createdAt: 't' });
  await first;
  assert.equal(shown[0][4].imageId, 'i1');
  assert.equal(parts['.support-picture-chosen'].hidden, true);
  assert.equal(parts['[data-support-picture="pick"]'].disabled, false);
});

test('not sent: the words and the picture are back, and why is said', async () => {
  const { context, box, input, calls, alerts } = inbox();
  const file = { name: 'a.jpg' };
  context.setSupportPicture(box, file);
  input.value = 'شوف';
  const sending = context.sendAdminReply();
  calls[0].fail();
  await sending;
  assert.equal(input.value, 'شوف');
  assert.equal(context.pickedSupportPicture(box), file);
  assert.match(alerts[0], /والصورة ما انبعتت/);
});

test('a ready reply does not take the picked picture with it', async () => {
  const { context, box, calls } = inbox();
  context.setSupportPicture(box, { name: 'a.jpg' });
  context.sendAdminReply('رد جاهز');
  assert.equal(calls[0].options.body, '{"text":"رد جاهز"}');
  assert.ok(context.pickedSupportPicture(box));
});

test('a line with a picture shows what was written with it, not the words for an old app', () => {
  const { context } = load({
    accountSupportWho: () => 'الدعم', formatDisplayDateTime: () => 'now',
  }, [fn(accountPage, 'accountThreadHtml')]);
  const html = context.accountThreadHtml([
    { sender: 'admin', text: 'من هون\nوصلتك صورة، حدّث التطبيق لتشوفها', caption: 'من هون', imageId: 'i1' },
  ]);
  assert.match(html, /<p>من هون<\/p>/);
  assert.match(html, /images\/i1/);
  assert.doesNotMatch(html, /حدّث التطبيق/);
  assert.match(html, /data-copy-value="من هون"/);
});

test('the server\'s reason for a refused picture is what the team reads', () => {
  const { context } = load({ setInterval: () => 0 }, [fn(lockJs, 'supportReplyRefused')]);
  assert.match(context.supportReplyRefused('u1', 413, { code: 'IMAGE_TOO_LARGE', message: 'الصورة كبيرة: الحد 3 ميغابايت.' }), /الحد 3 ميغابايت/);
  assert.match(context.supportReplyRefused('u1', 500, {}), /صار خطأ بالسيرفر/);
});

test('the picker is beside every reply box but a guest\'s, and the script is loaded', () => {
  assert.match(index, /js\/support-pictures\.js/);
  assert.match(modals, /id="replyPicture"/);
  assert.match(accountPage, /إرسال الرد<\/button>\$\{supportPicturePickerHtml\(\)\}/);
  const open = fn(main, 'openSupportChat');
  const [guest, person] = open.split('    : `');
  assert.doesNotMatch(guest, /supportPicturePickerHtml/);
  assert.match(person, /adminCan\('chat\.send'\) \? supportPicturePickerHtml\(\)/);
});
