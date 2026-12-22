// «لمين الرسالة؟» on the messages pages (the owner, 2026-12-22): three
// choices for drivers, customers and stores, each with how many it reaches;
// the send button names the group and the archive says which group got it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'src');
const view = fs.readFileSync(path.join(root, 'views/admin/index.ejs'), 'utf8').replace(/\r\n/g, '\n');
const main = fs.readFileSync(path.join(root, 'public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');

for (const [target, prefix, name] of [['drivers', 'driver', 'السائقين'], ['users', 'user', 'الزبائن'], ['stores', 'store', 'المتاجر']]) {
  test(`${target}: all, verified, unverified`, () => {
    const page = view.slice(view.indexOf(`id="page-broadcast-${target}"`));
    const box = page.slice(page.indexOf('<fieldset'), page.indexOf('</fieldset>'));
    assert.match(box, new RegExp(`data-broadcast-audience="${target}"`));
    const values = [...box.matchAll(new RegExp(`name="${prefix}BroadcastAudience" value="(\\w+)"`, 'g'))].map((m) => m[1]);
    assert.deepEqual(values, ['all', 'verified', 'unverified']);
    assert.match(box, new RegExp(`كل ${name}`));
    assert.match(box, new RegExp(`${name} غير الموثّقين`));
    assert.match(box, /value="all" checked/, 'everyone stays the default');
    assert.match(page.slice(0, page.indexOf('</button>')), /data-broadcast-send-label/);
  });
}

test('the choice is sent, counted and shown in the archive', () => {
  assert.match(main, /body: JSON\.stringify\(\{ title, body, audience \}\)/);
  assert.match(main, /adminFetch\(`\/admin\/broadcast\/counts\/\$\{target\}`\)/);
  assert.match(main, /BROADCAST_GROUP_NAMES\[target\]\[message\.audience\]/);
  assert.match(main, /loadBroadcastCounts\(broadcastTarget\);/);
});
