// المزيد ← الأعطال: what is kept of a server error says what and where, and
// nothing about anybody; recording never throws and stays small.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const ServerProblem = require('../src/models/ServerProblem');
const problems = require('../src/services/serverProblems');
const { logServerError } = require('../src/services/errorLog');
const { maskEmail, reasonOf, watchedMailer, KINDS } = require('../src/services/failedMails');
const { createPasswordRecoveryMailer } = require('../src/services/passwordRecoveryMailer');

/** The database answers, for one test. */
function connected(t) {
  Object.defineProperty(mongoose.connection, 'readyState', { configurable: true, get: () => 1 });
  t.after(() => { delete mongoose.connection.readyState; });
}

afterEach(() => problems.resetProblemsForTesting());

test('nothing a person wrote, no phone, email, code, id, link or name is kept', () => {
  const secrets = ['0599123456', '+970599123456', 'someone@example.com', '12345678', '507f1f77bcf86cd799439011',
    'eyJhbGciOiJIUzI1NiJ9.eyJpZCI6IjEifQ.abc', 'https://api.example.com/x?token=abcdef', 'احمد', 'Ahmad', 'Nablus', '10.0.0.7', '//files/ali.jpg'];
  for (const secret of secrets) {
    const text = problems.scrubText(`Cannot read ${secret} from the order`);
    assert.ok(!text.includes(secret), `${secret} kept in "${text}"`);
  }
  // What stands between quotes or braces is somebody's value, whatever it is.
  assert.equal(problems.scrubText('Cast to ObjectId failed for value "my secret note" (type string) at path "_id"').includes('secret'), false);
  assert.equal(problems.scrubText('Unexpected token in JSON {"password":"hunter two"} at end').includes('hunter'), false);
  assert.equal(problems.scrubText('E11000 duplicate key error collection: swifora.users index: email_1 dup key: { email: "a@b.co" }').includes('a@b'), false);
  assert.equal(problems.scrubText(`"it's a \n private 'text`).includes('private'), false);
  assert.ok(problems.scrubText('word '.repeat(5000)).length <= 201);
  assert.equal(problems.scrubText("Cannot read properties of undefined (reading 'price')").startsWith('Cannot read properties of undefined'), true);
});

const request = (method, originalUrl, path) => ({ method, originalUrl, route: { path }, body: { phone: '0599000000' } });

test('the same error on two orders is one group, named by its route, without the id', () => {
  const error = new TypeError('x is undefined');
  const one = problems.describeProblem(error, { req: request('POST', '/api/orders/507f1f77bcf86cd799439011/accept?token=abc', '/:id/accept') });
  const two = problems.describeProblem(error, { req: request('POST', '/api/orders/507f1f77bcf86cd799439022/accept', '/:id/accept') });
  assert.equal(one.key, two.key);
  assert.equal(one.route, 'POST /api/orders/:id/accept');
  assert.equal(one.where, 'طلبات التوصيل');
  assert.equal(problems.CATEGORIES[one.category], 'غلط بالبرمجة');
  assert.ok(!JSON.stringify(one).includes('507f') && !JSON.stringify(one).includes('0599'));
  const other = problems.describeProblem(error, { req: request('GET', '/api/orders', '/') });
  assert.notEqual(one.key, other.key);
  assert.equal(problems.describeProblem(error, { req: request('PUT', '/admin/ads/507f1f77bcf86cd799439011', '/:id') }).where.startsWith('لوحة التحكم'), true);
});

test('each kind of error has its own plain words', () => {
  const kind = (fields, source) => problems.describeProblem(Object.assign(new Error('x'), fields), { source }).category;
  assert.equal(kind({ code: 11000, name: 'MongoServerError' }), 'duplicate');
  assert.equal(kind({ name: 'MongoNetworkError' }), 'database');
  assert.equal(kind({ code: 'ENOSPC' }), 'space');
  assert.equal(kind({ code: 'ENOENT' }), 'file');
  assert.equal(kind({ code: 'ETIMEDOUT' }), 'network');
  assert.equal(kind({ name: 'ValidationError' }), 'invalid');
  assert.equal(kind({}, 'uncaught exception (restarting)'), 'crash');
  assert.equal(kind({}), 'other');
});

test('recording never throws, whatever it is given, and nothing waits for it', () => {
  const bad = { get message() { throw new Error('no'); }, get name() { throw new Error('no'); } };
  for (const value of [undefined, null, 'text', 7, {}, bad, Object.create(null)]) problems.noteProblem(value);
  problems.noteProblem(new Error('x'), { req: {} });
  problems.noteProblem(new Error('x'), { req: { originalUrl: 5, route: { path: ['/a', '/b'] } } });
});

test('a storm of errors is one short write, with every error counted', async (t) => {
  const writes = [];
  connected(t);
  t.mock.method(ServerProblem, 'bulkWrite', async (operations) => { writes.push(operations); return { upsertedCount: 0 }; });
  for (let i = 0; i < 20000; i += 1) problems.noteProblem(new Error('same'), { source: 'order sweep: x' });
  for (let i = 0; i < 1000; i += 1) problems.noteProblem(new Error('x'), { source: `job ${i}` });
  await problems.flushProblems();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].length, problems.MAX_WAITING);
  assert.equal(writes[0][0].updateOne.update.$inc.count, 20000);
});

test('while the database is down errors wait, and are all counted when it is back', async (t) => {
  let up = false;
  const written = [];
  connected(t);
  t.mock.method(ServerProblem, 'bulkWrite', async (operations) => {
    if (!up) throw new Error('down');
    written.push(...operations);
    return { upsertedCount: 0 };
  });
  problems.noteProblem(new Error('x'), { source: 'job', now: 1000 });
  await problems.flushProblems();
  problems.noteProblem(new Error('x'), { source: 'job', now: 2000 });
  up = true;
  await problems.flushProblems();
  assert.equal(written.length, 1);
  assert.equal(written[0].updateOne.update.$inc.count, 2);
  assert.equal(written[0].updateOne.update.$setOnInsert.firstAt.getTime(), 1000);
  assert.equal(written[0].updateOne.update.$set.lastAt.getTime(), 2000);
});

test('an email that failed is on the page as an email, not as a server error too', async (t) => {
  const writes = [];
  connected(t);
  t.mock.method(ServerProblem, 'bulkWrite', async (operations) => { writes.push(...operations); return { upsertedCount: 0 }; });
  logServerError(new Error('mail'), { source: 'email-verification', problem: false, write: () => {} });
  await problems.flushProblems();
  assert.equal(writes.length, 0);
  logServerError(new Error('other'), { write: () => {} });
  await problems.flushProblems();
  assert.equal(writes.length, 1);
});

test('an address is masked, and why an email failed is in plain words', () => {
  assert.equal(maskEmail('someone@example.com'), 'so***@example.com');
  assert.equal(maskEmail('abc@example.com'), 'a***@example.com');
  assert.equal(reasonOf(new Error('SMTP_HOST is required')), 'setup');
  assert.equal(reasonOf(Object.assign(new Error('x'), { code: 'EAUTH', responseCode: 535 })), 'login');
  assert.equal(reasonOf(Object.assign(new Error('x'), { code: 'EENVELOPE', responseCode: 550 })), 'address');
  assert.equal(reasonOf(Object.assign(new Error('x'), { code: 'EENVELOPE', responseCode: 451 })), 'busy');
  assert.equal(reasonOf(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), 'unreachable');
});

test('every email the server sends is watched, and a failure still reaches whoever asked', async () => {
  const real = createPasswordRecoveryMailer({
    config: { smtpHost: 'mail.test', smtpPort: 587, smtpSecure: false, smtpFrom: 'a@b.test' },
    nodemailerModule: { createTransport: () => ({ sendMail: async () => ({}) }) },
  });
  // The operator's alert is the backup script's, and the owner's trial of an
  // email, who sees there that it failed (routes/adminTexts.js).
  assert.deepEqual([...Object.keys(KINDS), 'sendOperatorAlert'].sort(), Object.keys(real).sort());
  const failing = watchedMailer(() => { throw new Error('no settings'); });
  await assert.rejects(failing.sendRecoveryCode({ to: 'a@b.test', code: '1' }), /no settings/);
  await assert.rejects(failing.sendOperatorAlert({ to: 'a@b.test', subject: 'S', text: 'T' }), /no settings/);
  const sent = [];
  const working = watchedMailer(() => ({ sendOperatorAlert: async (message) => sent.push(message.subject) }));
  await working.sendOperatorAlert({ to: 'a@b.test', subject: 'S', text: 'T' });
  assert.deepEqual(sent, ['S']);
});
