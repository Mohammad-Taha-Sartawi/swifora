// Team notes on a file: who may read and write them on each kind of file,
// what a note may hold, and where the dashboard shows them.
// (integration/account-notes.integration.js runs them against MongoDB.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ruleFor, requiredPermission } = require('../src/services/adminPermissions');
const { noteText, canRemove, accountNotesRoutes, NOTE_MAX_LENGTH } = require('../src/services/accountNotes');

const ID = '507f1f77bcf86cd799439011';
const NOTE = '507f1f77bcf86cd799439012';

test('whoever may open a file reads, writes and removes its notes', () => {
  for (const [base, permission, target] of [
    ['/admin/drivers', 'drivers.view', 'driver'],
    ['/admin/users', 'users.view', 'user'],
    ['/admin/stores', 'stores.view', 'store'],
    ['/admin/orders', 'orders.view', 'order'],
    ['/admin/stores/orders', 'stores.view', 'storeOrder'],
    ['/admin/reports', 'reports.view', 'report'],
  ]) {
    for (const [method, url] of [['GET', `${base}/${ID}/notes`], ['POST', `${base}/${ID}/notes`], ['DELETE', `${base}/${ID}/notes/${NOTE}`]]) {
      const matched = ruleFor(method, url);
      assert.ok(matched, `${method} ${url}`);
      assert.equal(requiredPermission(matched), permission, `${method} ${url}`);
      // Writing and removing are logged on the file they are about.
      if (method !== 'GET') assert.deepEqual(matched.rule.target, [target, 'id']);
    }
  }
  assert.throws(() => accountNotesRoutes('invoice'), /unknown note kind/);
});

test('a note is trimmed text of at most 1000 characters; its writer or the owner removes it', () => {
  assert.equal(NOTE_MAX_LENGTH, 1000);
  assert.deepEqual(noteText('  سطر\r\nثاني  '), { text: 'سطر\nثاني' });
  for (const bad of ['', '   ', null, 5, ['x'], 'x'.repeat(1001)]) assert.ok(noteText(bad).error, JSON.stringify(bad));
  assert.deepEqual(noteText('x'.repeat(1000)), { text: 'x'.repeat(1000) });

  const note = { authorId: ID };
  assert.equal(canRemove(note, { id: ID }), true);
  assert.equal(canRemove(note, { id: NOTE }), false);
  assert.equal(canRemove(note, { id: NOTE, isOwner: true }), true);
  assert.equal(canRemove({ authorId: null }, { id: ID }), false);
});

test('the driver, customer and store files show the notes, loaded when the file opens', () => {
  // Line ends as Git checks the file out on Windows (CRLF) or elsewhere.
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'js', 'main.js'), 'utf8')
    .replace(/\r\n/g, '\n');
  for (const [head, kind] of [
    ['function renderDriverResultFromDB(data) {', 'driver'],
    ['function renderUserResultFromDB(user) {', 'user'],
    ['function renderStoreFile(store) {', 'store'],
  ]) {
    const start = main.indexOf(head);
    const body = main.slice(start, main.indexOf('\n}\n', start));
    assert.ok(body.includes(`accountNotesSection('${kind}', id),`), kind);
    assert.ok(body.trimEnd().endsWith('accountPageLoaded(container);'), kind);
  }
  assert.match(main, /function accountPageLoaded\(container\) \{[\s\S]*?loadAccountNotes\(container\);/);
  // The note's text and its writer's name are escaped before they are shown.
  assert.match(main, /<p class="acct-note-text">\$\{escapeHtml\(note\.text\)\}<\/p>/);
  assert.match(main, /const who = `\$\{escapeHtml\(note\.authorName\)\}/);
});
