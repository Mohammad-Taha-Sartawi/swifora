// Owner request 2026-12-04: a new staff account starts with the
// permissions the newest staff account has now, so the owner only adds or
// removes what differs; the form says whose they are. Editing an account
// shows that account's own permissions. Runs staff.js's own code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const staffJs = fs.readFileSync(path.join(root, 'src/public/js/staff.js'), 'utf8');
const view = fs.readFileSync(path.join(root, 'src/views/admin/index.ejs'), 'utf8');

/** A function of staff.js (indented inside its wrapper), by name. */
function fn(name) {
  const match = staffJs.match(new RegExp(`\\n  function ${name}\\([\\s\\S]*?\\r?\\n  \\}\\r?\\n`));
  assert.ok(match, name);
  return match[0];
}

function editor(accounts) {
  const element = () => ({ textContent: '', value: '', hidden: false, readOnly: false, title: '', className: '', classList: { add() {} }, focus() {} });
  const context = {
    state: { accounts, editingId: null },
    editorTitle: element(),
    nameInput: element(),
    emailInput: element(),
    editorMsg: element(),
    permFrom: element(),
    editor: element(),
    shown: null,
    renderPermissionGroups(selected) { context.shown = [...selected]; },
    staffPlaces: { show(governorates) { context.places = [...governorates]; } },
  };
  vm.createContext(context);
  vm.runInContext(`${fn('newestStaffAccount')}${fn('openEditor')}`, context);
  return context;
}

const OWNER = { id: 'o', fullName: 'صاحب المنصة', isOwner: true, permissions: [], createdAt: '2026-01-01T00:00:00Z' };
const RANA = { id: 'r', fullName: 'رنا خليل', permissions: ['drivers.view', 'orders.view'], governorates: ['نابلس'], createdAt: '2026-11-01T00:00:00Z' };
const OMAR = { id: 'm', fullName: 'عمر حسن', permissions: ['drivers.view', 'drivers.status', 'commissions.view'], createdAt: '2026-12-01T00:00:00Z' };

test('a new account starts with the newest staff account\'s permissions, and says whose', () => {
  const page = editor([OWNER, OMAR, RANA]);
  vm.runInContext('openEditor(null)', page);
  assert.deepEqual(page.shown, ['drivers.view', 'drivers.status', 'commissions.view']);
  assert.equal(page.permFrom.hidden, false);
  assert.match(page.permFrom.textContent, /عمر حسن/);
  assert.equal(page.editorTitle.textContent, 'حساب جديد');
});

test('editing an account shows its own permissions, with no "copied from" line', () => {
  const page = editor([OWNER, OMAR, RANA]);
  vm.runInContext('openEditor(state.accounts[2])', page);
  assert.deepEqual(page.shown, ['drivers.view', 'orders.view']);
  assert.equal(page.permFrom.hidden, true);
  assert.equal(page.permFrom.textContent, '');
});

test('the governorates: an account shows its own, and a new one starts with all of them', () => {
  const page = editor([OWNER, { ...RANA, createdAt: '2026-12-20T00:00:00Z' }, OMAR]);
  vm.runInContext('openEditor(state.accounts[1])', page);
  assert.deepEqual(page.places, ['نابلس']);
  // Though its permissions are copied from an account of one governorate.
  vm.runInContext('openEditor(null)', page);
  assert.deepEqual(page.shown, RANA.permissions);
  assert.deepEqual(page.places, []);
});

test('with no staff account yet, a new account starts with none', () => {
  const page = editor([OWNER]);
  vm.runInContext('openEditor(null)', page);
  assert.deepEqual(page.shown, []);
  assert.equal(page.permFrom.hidden, true);
});

test('the form has the line that says whose permissions were copied', () => {
  assert.match(view, /<p id="staffPermFrom" class="staff-hint staff-perm-from" hidden><\/p>/);
  assert.match(staffJs, /permFrom\.textContent = template/);
});
