// The dashboard bell (the owner, 2026-12-21): its number counted waiting
// things, but opening it showed only the sound / device settings, so the
// number looked like it came from nowhere. Now «الجديد عندك» lists what it
// counts, each line opening its page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');
const view = read('src/views/admin/index.ejs');

function fnIn(source, name) {
  const match = source.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

// A tiny stand-in for the few DOM calls renderAlertList makes.
function fakeElement(tag) {
  return {
    tag, children: [], dataset: {}, textContent: '', className: '', type: '',
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren() { this.children = []; },
  };
}

function render(counts) {
  const list = fakeElement('div');
  const sources = main.match(/const ALERT_SOURCES = \[[\s\S]*?\n\];/)[0];
  const context = {
    document: { getElementById: (id) => (id === 'alertsList' ? list : null), createElement: fakeElement },
    adminAlertState: { counts: new Map(Object.entries(counts)) },
  };
  vm.runInNewContext(`${sources}\n${fnIn(main, 'renderAlertList')}\nrenderAlertList();`, context);
  return list.children.map((child) => (child.tag === 'button'
    ? { page: child.dataset.alertPage, label: child.children[0].textContent, count: child.children[1].textContent }
    : { empty: child.textContent }));
}

test('every kind the bell counts has a name to show', () => {
  const sources = main.match(/const ALERT_SOURCES = \[([\s\S]*?)\n\];/)[1].split('\n').filter((l) => l.includes('badge:'));
  assert.ok(sources.length >= 12);
  sources.forEach((line) => assert.match(line, /label: '[^']+'/, line));
});

test('the bell lists what its number counts, each opening its page', () => {
  const out = render({ chatBadge: 2, staffActivityBadge: 2, pendingBadge: 0 });
  assert.deepEqual(out, [
    { page: 'support-chat', label: 'رسائل الدعم', count: '2' },
    { page: 'staff-activity', label: 'حركات الموظفين', count: '2' },
  ]);
});

test('nothing waiting says so', () => {
  assert.deepEqual(render({ chatBadge: 0 }), [{ empty: 'ما في اشي جديد بيستنّاك ✓' }]);
});

test('the bell panel shows the list above the settings, and a line opens its page', () => {
  const panel = view.slice(view.indexOf('id="alertsPanel"'), view.indexOf('id="alertsStatus"'));
  assert.ok(panel.indexOf('id="alertsList"') < panel.indexOf('id="alertsSound"'));
  assert.match(panel, /الجديد عندك/);
  assert.match(fnIn(main, 'renderAlertBell'), /renderAlertList\(\);/);
  const setup = fnIn(main, 'setUpAlertsPanel');
  assert.match(setup, /closest\('\[data-alert-page\]'\)/);
  assert.match(setup, /navigateTo\(item\.dataset\.alertPage\)/);
});
