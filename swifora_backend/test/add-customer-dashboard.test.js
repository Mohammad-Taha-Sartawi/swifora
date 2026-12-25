// «إضافة زبون»: the sign-in name of a customer without an email, and the
// dashboard's form (js/add-customer.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { isPhoneSignIn, phoneSignInName } = require('../src/services/phoneSignIn');
const { emailStateFields, emailStateOf, isOldUnconfirmed } = require('../src/services/oldAccountsEmail');
const { newAccountEmailProblem } = require('../src/services/emailCheck');
const { createPasswordRecoveryMailer } = require('../src/services/passwordRecoveryMailer');
const { isValidMobileEmail } = require('../src/security/mobileEmail');
const { ruleFor, requiredPermission, ALL_PERMISSIONS } = require('../src/services/adminPermissions');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');

test('a customer without an email gets a sign-in name from his phone, and the next one when it is taken', async () => {
  const name = await phoneSignInName('0599000111', async () => false);
  assert.equal(name, '0599000111@phone.swifora.com');
  assert.ok(isPhoneSignIn(name));
  assert.ok(isPhoneSignIn(name.toUpperCase()));
  assert.ok(isValidMobileEmail(name), 'the server takes it at sign-in');
  // The app's own check at sign-in (lib/screens/auth/login_screen.dart).
  assert.match(name, /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/);
  const taken = new Set([name]);
  assert.equal(await phoneSignInName('0599000111', async (value) => taken.has(value)), '0599000111.2@phone.swifora.com');
  assert.equal(isPhoneSignIn('someone@example.test'), false);
  assert.equal(isPhoneSignIn('phone.swifora.com@example.test'), false);
  assert.equal(isPhoneSignIn(undefined), false);
});

test('it is never asked to be confirmed, and nobody signs up with it', async () => {
  const user = { role: 'customer', email: '0599000111@phone.swifora.com' };
  assert.equal(isOldUnconfirmed(user), false);
  assert.equal(emailStateOf(user), 'none');
  assert.equal(emailStateFields(user).emailConfirmationSuggested, false);
  assert.equal(emailStateOf({ role: 'customer', email: 'real@example.test' }), 'old');
  assert.equal((await newAccountEmailProblem(user.email)).code, 'EMAIL_INVALID');
});

test('no mail is sent to a sign-in name', async () => {
  const sent = [];
  const mailer = createPasswordRecoveryMailer({
    config: { smtpHost: 'mail.example.test', smtpPort: 587, smtpSecure: false, smtpFrom: 'a@example.test' },
    nodemailerModule: { createTransport: () => ({ sendMail: async (mail) => { sent.push(mail.to); return {}; } }) },
  });
  await mailer.sendRecoveryCode({ to: '0599000111@phone.swifora.com', code: '123456' });
  await mailer.sendSupportReply({ to: '0599000111@phone.swifora.com', name: 'س', text: 'مرحبا' });
  assert.deepEqual(sent, []);
  await mailer.sendRecoveryCode({ to: 'real@example.test', code: '123456' });
  assert.deepEqual(sent, ['real@example.test']);
});

test('adding a customer has a permission of its own', () => {
  assert.ok(ALL_PERMISSIONS.includes('users.add'));
  assert.equal(requiredPermission(ruleFor('POST', '/admin/users')), 'users.add');
  const page = read('src/views/admin/index.ejs');
  assert.match(page, /page: 'add-store'[^\n]*\n\s+\{ page: 'add-customer', icon: 'fa-user-plus', label: 'إضافة زبون' \}/);
});

/** The form of the popup, with [values] in it. */
function openForm(values, answer) {
  const field = (name) => ({ name, value: values[name] ?? '' });
  const names = ['fullName', 'phone', 'governorate', 'area', 'email', 'password', 'passwordConfirm'];
  const elements = Object.fromEntries(names.map((name) => [name, field(name)]));
  const button = { disabled: false };
  const state = { sent: [], marked: [], filled: 0, opened: [], reloaded: 0 };
  const message = { innerHTML: '', className: '', scrollIntoView() {}, addEventListener: (type, run) => { state.click = run; } };
  const form = {
    elements,
    querySelectorAll: () => names.filter((name) => name !== 'email').map((name) => elements[name]),
    querySelector: () => button,
    addEventListener: (type, run) => { state.submit = () => run({ preventDefault() {} }); },
    reset: () => { names.forEach((name) => { elements[name].value = ''; }); },
  };
  const popup = {
    content: { querySelector: (selector) => (selector === 'form' ? form : message) },
    close: () => { state.closed = true; },
  };
  const context = vm.createContext({
    FormData: class { entries() { return names.map((name) => [name, elements[name].value]); } },
    escapeHtml: (value) => String(value ?? '').replace(/</g, '&lt;'),
    reportAdminActivity() {},
    openActionPopup: (title, body) => { state.title = title; state.body = body; return popup; },
    fillGovernorateAndArea: () => { state.filled += 1; },
    emptyFields: (fields) => fields.filter((item) => !String(item.value).trim()),
    missingFieldsMessage: (fields) => `ناقص ${fields.length}`,
    markMissingFields: (fields) => { state.marked = fields.map((item) => item.name); },
    quickAccountLink: (kind, id, label) => `[${kind}:${id}:${label}]`,
    navigateTo: (page) => state.opened.push(page),
    loadUsersList: () => { state.reloaded += 1; },
    loadDashboardStats() {},
    adminFetch: async (url, options) => {
      state.sent.push([url, options.method, JSON.parse(options.body)]);
      return { ok: answer.status < 400, json: async () => answer.body };
    },
  });
  vm.runInContext(read('src/public/js/add-customer.js'), context);
  context.openAddCustomer();
  return { state, message, button };
}

const FULL = {
  fullName: 'زبون تجربة', phone: '0599000111', governorate: 'نابلس', area: 'Nablus', email: '',
  password: 'Olive-Tree-2026', passwordConfirm: 'Olive-Tree-2026',
};

test('the form names what is missing before sending', async () => {
  const { state, message } = openForm({ ...FULL, phone: '' }, {});
  assert.equal(state.title, 'إضافة زبون');
  assert.equal(state.filled, 1);
  await state.submit();
  assert.deepEqual(state.sent, []);
  assert.equal(state.marked.join(), 'phone');
  assert.match(message.innerHTML, /ناقص 1/);

  const other = openForm({ ...FULL, passwordConfirm: 'x' }, {});
  await other.state.submit();
  assert.match(other.message.innerHTML, /غير متطابقتين/);
  const short = openForm({ ...FULL, password: 'abc', passwordConfirm: 'abc' }, {});
  await short.state.submit();
  assert.match(short.message.innerHTML, /12 حرف/);
  assert.deepEqual([...other.state.sent, ...short.state.sent], []);
});

test('it sends the form once, says the sign-in name and opens the new file', async () => {
  const { state, message, button } = openForm(FULL, { status: 201, body: { success: true, id: 'u1', message: 'تمت <b>' } });
  await state.submit();
  assert.deepEqual(state.sent, [['/admin/users', 'POST', FULL]]);
  assert.equal(message.innerHTML, 'تمت &lt;b> [user:u1:افتح ملفه]');
  assert.equal(message.className, 'settings-message success');
  assert.equal(state.reloaded, 1);
  assert.equal(button.disabled, false);
});

test('a taken phone or email shows the account that has it', async () => {
  const taken = openForm(FULL, { status: 409, body: { success: false, message: 'مستخدم', existing: { kind: 'driver', fileId: 'd1', pending: false } } });
  await taken.state.submit();
  assert.equal(taken.message.innerHTML, 'مستخدم [driver:d1:افتح الحساب الموجود]');
  const waiting = openForm(FULL, { status: 409, body: { success: false, message: 'قيد المراجعة', existing: { kind: 'store', fileId: 'p1', pending: true } } });
  await waiting.state.submit();
  assert.match(waiting.message.innerHTML, /data-go-page="store-requests"/);
  waiting.state.click({ target: { closest: () => ({ dataset: { goPage: 'store-requests' } }) } });
  assert.deepEqual(waiting.state.opened, ['store-requests']);
  assert.equal(waiting.state.closed, true);
});
