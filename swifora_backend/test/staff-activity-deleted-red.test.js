// The staff log's account list (the owner, 2026-12-16): a deleted account is
// red, so it is not mixed up with an active one; active ones keep their colour.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const staffJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'js', 'staff.js'), 'utf8').replace(/\r\n/g, '\n');
const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'css', 'style.css'), 'utf8');

test('a deleted account is marked, the owner and active ones are not', () => {
  const start = staffJs.indexOf('  function fillActors(actors) {');
  const end = staffJs.indexOf('\n  }\n', start) + 4;
  const select = {
    innerHTML: '', value: '', classes: new Set(),
    get selectedOptions() { return []; },
    classList: { toggle(name, on) { if (on) select.classes.add(name); else select.classes.delete(name); } },
  };
  const context = { actorSelect: select, state: {}, escapeHtml: (s) => String(s), markDeletedActor() {} };
  vm.runInNewContext(`${staffJs.slice(start, end)}\nfillActors(actors);`, {
    ...context,
    actors: [
      { id: 'o', fullName: 'Swifora Admin', isOwner: true },
      { id: 'd', fullName: 'ملاك', deleted: true },
      { id: 'a', fullName: 'محمد طه' },
    ],
  });
  assert.match(select.innerHTML, /<option value="d" class="activity-actor-deleted">ملاك \(محذوف\)<\/option>/);
  assert.match(select.innerHTML, /<option value="a">محمد طه<\/option>/);
  assert.match(select.innerHTML, /<option value="o">Swifora Admin \(المدير\)<\/option>/);
});

test('the red uses the theme colour, on the option and on the box while one is chosen', () => {
  assert.match(css, /#activityActor option\.activity-actor-deleted, #activityActor\.activity-actor-deleted \{ color: var\(--danger-text\); \}/);
  assert.match(staffJs, /actorSelect\.addEventListener\('change', markDeletedActor\)/);
});
