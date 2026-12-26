// «إضافة زبون» from the dashboard: the account, its first password, one
// phone and one email = one account, and a customer without an email.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const harness = require('./orderWindowHarness');
const User = require('../src/models/User');
const PendingStore = require('../src/models/PendingStore');
const StaffActivity = require('../src/models/StaffActivity');
const { setEmailDomainLookupForTests } = require('../src/services/emailCheck');
const { oldUnconfirmedCounts } = require('../src/services/oldAccountsEmail');

const { AREA, GOVERNORATE } = harness;
const FIRST = 'Olive-Tree-Morning-26';
const FORM = Object.freeze({
  fullName: 'زبون تجربة', phone: '0599000111', governorate: GOVERNORATE, area: AREA, email: '',
  password: FIRST, passwordConfirm: FIRST,
});

const signIn = (email, password) => request(harness.world.app).post('/api/auth/login')
  .set('X-Forwarded-For', '198.51.200.9').send({ email, password, role: 'customer' });

before(async () => {
  setEmailDomainLookupForTests(async () => 'ok');
  await harness.start('add_customer');
});
beforeEach(harness.reset);
after(harness.stop);

test('without an email: a sign-in name from the phone opens the app, and asks for a new password', async () => {
  const owner = await harness.dashboard();
  const made = await owner.post('/admin/users', { ...FORM });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.signInName, '0599000111@phone.swifora.com');
  assert.match(made.body.message, /0599000111@phone\.swifora\.com/);

  const user = await User.findById(made.body.id).lean();
  assert.equal(user.role, 'customer');
  assert.equal(user.status, 'active');
  assert.equal(user.mustChangePassword, true);
  assert.equal(user.area, AREA);
  assert.match(user.publicId, /^\d+$/);

  const login = await signIn(made.body.signInName, FIRST);
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.user.mustChangePassword, true);
  // Nothing to confirm: there is no mailbox.
  assert.equal(login.body.user.emailVerificationPending, false);
  assert.equal(login.body.user.emailConfirmationSuggested, false);
  assert.equal((await oldUnconfirmedCounts()).customer, 0);
  const file = await owner.get(`/admin/users/search?id=${made.body.publicId}`);
  assert.equal(file.body.emailState ?? file.body.user?.emailState, 'none', JSON.stringify(file.body));

  await harness.settle();
  const log = await StaffActivity.findOne({ action: 'إضافة زبون' }).lean();
  assert.ok(log, 'the staff log has it');
  assert.doesNotMatch(JSON.stringify(log), new RegExp(FIRST));
});

test('with an email he signs in with it', async () => {
  const owner = await harness.dashboard();
  const made = await owner.post('/admin/users', { ...FORM, email: ' New.One@Example.Test ' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.signInName, 'new.one@example.test');
  assert.equal((await signIn('new.one@example.test', FIRST)).status, 200);
});

test('a phone or an email another account has is refused, with a link to it', async () => {
  const owner = await harness.dashboard();
  const driver = await harness.account('provider', { phoneNumbers: [{ number: '+970599000111', primary: true }] });
  const taken = await owner.post('/admin/users', { ...FORM });
  assert.equal(taken.status, 409);
  assert.match(taken.body.message, new RegExp(`حساب سائق \\(ID ${driver.publicId}\\)`));
  assert.deepEqual(taken.body.existing, { kind: 'driver', fileId: String(driver.id), publicId: driver.publicId, pending: false });

  // A store's file opens by the store's id.
  const shop = await harness.store();
  const shopUser = await User.findById(shop.id).lean();
  const byEmail = await owner.post('/admin/users', { ...FORM, phone: '0599000222', email: shopUser.email });
  assert.equal(byEmail.status, 409);
  assert.equal(byEmail.body.existing.kind, 'store');
  assert.equal(byEmail.body.existing.fileId, String(shop.storeId));

  await PendingStore.collection.insertOne({ email: 'waiting@example.test', phone: '0599000333' });
  const waiting = await owner.post('/admin/users', { ...FORM, phone: '0599000333' });
  assert.equal(waiting.status, 409);
  assert.equal(waiting.body.existing.pending, true);
  assert.equal(await User.countDocuments({ role: 'customer' }), 0);
});

test('two presses at once make one account', async () => {
  const owner = await harness.dashboard();
  const answers = await Promise.all([owner.post('/admin/users', { ...FORM }), owner.post('/admin/users', { ...FORM })]);
  assert.deepEqual(answers.map((answer) => answer.status).sort(), [201, 409]);
  assert.equal(await User.countDocuments({ role: 'customer' }), 1);
});

test('wrong input is refused in words, and staff need the permission', async () => {
  const owner = await harness.dashboard();
  const wrong = [
    [{ fullName: '' }, /الاسم/], [{ phone: '12' }, /./], [{ area: 'Nowhere' }, /المحافظة/],
    [{ password: 'short', passwordConfirm: 'short' }, /كلمة المرور/], [{ passwordConfirm: 'other' }, /مش زي بعض/],
    [{ email: 'not-an-email' }, /الإيميل/], [{ email: 'x@phone.swifora.com' }, /الإيميل/],
  ];
  for (const [change, words] of wrong) {
    const res = await owner.post('/admin/users', { ...FORM, ...change });
    assert.equal(res.status, 400, JSON.stringify(change));
    assert.match(res.body.message, words);
  }
  const viewer = await harness.dashboard(['users.view']);
  const refused = await viewer.post('/admin/users', { ...FORM });
  assert.equal(refused.status, 403);
  assert.equal(await User.countDocuments({ role: 'customer' }), 0);
  const adder = await harness.dashboard(['users.view', 'users.add']);
  assert.equal((await adder.post('/admin/users', { ...FORM })).status, 201);
});

test('the governorate is kept by its one name, whichever way it was sent', async () => {
  const owner = await harness.dashboard();
  const made = await owner.post('/admin/users', { ...FORM, governorate: 'Nablus', area: 'Nablus' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await User.findById(made.body.id).lean()).governorate, 'نابلس');
});
