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
    assert.match(box, new RegExp(`${name} اللي بدون العلامة`));
    assert.match(box, /value="all" checked/, 'everyone stays the default');
    assert.match(page.slice(0, page.indexOf('</button>')), /data-broadcast-send-label/);
  });
}

test('the choice is sent, counted and shown in the archive', () => {
  // With the chosen place since 2026-12-24 (js/place-picks.js).
  // And the picture, button and time (js/broadcast-form.js).
  assert.match(main, /broadcastCall\(target, \{ title, body, audience, \.\.\.place \}, extras\)/);
  assert.match(main, /adminFetch\(`\/admin\/broadcast\/counts\/\$\{target\}\$\{place\}`\)/);
  assert.match(main, /BROADCAST_GROUP_NAMES\[target\]\[message\.audience\]/);
  assert.match(main, /loadBroadcastCounts\(broadcastTarget\);/);
});

test('counts read right in Arabic: «5 سائقين», «73 سائق», «زبون واحد»', () => {
  const vm = require('node:vm');
  const context = {};
  vm.createContext(context);
  vm.runInContext([
    main.match(/const BROADCAST_GROUP_NAMES = Object\.freeze\(\{[\s\S]*?\n\}\);/)[0],
    main.match(/function broadcastPeople\([\s\S]*?\n\}\n/)[0],
    main.match(/function broadcastCountText\([\s\S]*?\n\}\n/)[0],
  ].join('\n'), context);
  const say = (target, n) => vm.runInContext(`broadcastCountText('${target}', ${n})`, context);
  assert.equal(say('drivers', 5), '5 سائقين');
  assert.equal(say('drivers', 68), '68 سائق');
  assert.equal(say('drivers', 10), '10 سائقين');
  assert.equal(say('users', 1), '1 زبون');
  assert.equal(say('users', 24), '24 زبون');
  assert.equal(say('stores', 4), '4 متاجر');
  assert.equal(say('stores', 0), 'ولا حدا هلأ');
  // The sent result and the archive say it the same way.
  assert.match(main, /escapeHtml\(broadcastPeople\(target, data\.count\)\)/);
  assert.match(main, /escapeHtml\(broadcastPeople\(target, message\.recipientCount\)\)/);
});
