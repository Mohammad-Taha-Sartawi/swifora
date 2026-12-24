// المزيد ← الأعطال: errors come back grouped and stay hidden once solved
// until they happen again; a failed email is sent again as a new one, only
// where it is still wanted, once per press; staff see nothing of it. Real
// routes and services, in-memory MongoDB, a stand-in mail server.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'swifora-integration-jwt-secret-2026-12-problems-page';
process.env.SESSION_SECRET = 'swifora-integration-session-secret-2026-12-problems-page';
process.env.PASSWORD_RECOVERY_SECRET = 'swifora-integration-recovery-secret-2026-12-problems-page';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const ContactRequest = require('../src/models/ContactRequest');
const EmailVerification = require('../src/models/EmailVerification');
const FailedMail = require('../src/models/FailedMail');
const PasswordRecoveryChallenge = require('../src/models/PasswordRecoveryChallenge');
const RejectedSignup = require('../src/models/RejectedSignup');
const ServerProblem = require('../src/models/ServerProblem');
const User = require('../src/models/User');
const requireAdminPermission = require('../src/middleware/requireAdminPermission');
const { sendInternalServerError } = require('../src/security/errorResponse');
const { getPasswordRecoveryMailer, setMailerForTests } = require('../src/services/passwordRecoveryMailer');
const { sendVerificationEmail } = require('../src/services/emailVerification');
const { MAX_GROUPS, flushProblems, noteProblem, resetProblemsForTesting } = require('../src/services/serverProblems');
const { forgetFailedMails } = require('../src/services/failedMails');

const EMAIL = 'someone@example.test';
let mongo;
let app;
let adminUser;
let sent;
let mailError;
const realLog = console.error;

const read = async () => (await request(app).get('/admin/problems').expect(200)).body;
const resend = (row) => request(app).post(`/admin/problems/mails/${row.id}/resend`).send({});
const account = (more = {}) => User.collection.insertOne({
  email: EMAIL, fullName: 'Test Person', role: 'customer', status: 'active', password: 'x', sessionVersion: 0, verified: false, ...more,
});

before(async () => {
  mongo = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongo.getUri('swifora_problems_page'));
  await Promise.all([FailedMail.init(), ServerProblem.init()]);
  app = express();
  app.use(express.json());
  app.get('/api/orders/:id', (req, res) => sendInternalServerError(res, new TypeError(`bad ${req.params.id} 0599123456`)));
  app.use('/admin/problems', (req, _res, next) => {
    req.adminUser = adminUser;
    next();
  }, requireAdminPermission, require('../src/routes/adminProblems'));
  console.error = () => {};
});

after(async () => {
  console.error = realLog;
  setMailerForTests(null);
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  resetProblemsForTesting();
  await mongoose.connection.db.dropDatabase();
  await Promise.all([FailedMail, ServerProblem, EmailVerification].map((Model) => Model.createIndexes()));
  adminUser = { id: String(new mongoose.Types.ObjectId()), isOwner: true, permissions: [] };
  sent = [];
  mailError = Object.assign(new Error('down'), { code: 'ETIMEDOUT' });
  setMailerForTests(new Proxy({}, {
    get: (_target, kind) => async (message) => {
      if (mailError) throw mailError;
      sent.push({ ...message, kind });
    },
  }));
});

test('errors are grouped, hold nothing personal, and «حلّيتها» hides one until it happens again', async () => {
  for (const id of ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439022', '507f1f77bcf86cd799439033']) {
    await request(app).get(`/api/orders/${id}?code=secret`).expect(500);
  }
  const { problems } = await read();
  assert.equal(problems.length, 1);
  assert.equal(problems[0].count, 3);
  assert.equal(problems[0].where, 'طلبات التوصيل');
  assert.equal(problems[0].route, 'GET /api/orders/:id');
  assert.doesNotMatch(JSON.stringify(await ServerProblem.find({}).lean()), /507f1f|0599|secret/);

  // It happened again after the page was read: not hidden unseen.
  await request(app).get('/api/orders/507f1f77bcf86cd799439044').expect(500);
  const solve = (row) => request(app).post(`/admin/problems/server/${row.id}/solved`).send({ lastAt: row.lastAt });
  await solve(problems[0]).expect(409);
  const again = (await read()).problems[0];
  await solve(again).expect(200);
  assert.deepEqual(await read(), { problems: [], hidden: 1, mails: [] });
  await request(app).get('/api/orders/507f1f77bcf86cd799439055').expect(500);
  const back = await read();
  assert.equal(back.problems[0].cameBack, true);
  assert.equal(back.problems[0].count, 5);
  await request(app).post('/admin/problems/server/nope/solved').send({}).expect(404);
});

test('no more than the maximum of kinds is kept: the oldest go', async () => {
  const old = new Date(Date.now() - 1000 * 60 * 60);
  await ServerProblem.insertMany(Array.from({ length: MAX_GROUPS }, (_, i) => ({
    key: `old${i}`, category: 'other', count: 1, firstAt: old, lastAt: new Date(old.getTime() + i),
  })));
  noteProblem(new Error('new'), { source: 'job' });
  await flushProblems();
  assert.equal(await ServerProblem.countDocuments({}), MAX_GROUPS);
  assert.equal(await ServerProblem.countDocuments({ key: 'old0' }), 0);
});

test('a code that failed is sent again as a new one, never shown, once for two presses', async () => {
  const { insertedId } = await account();
  await assert.rejects(getPasswordRecoveryMailer().sendRecoveryCode({ to: EMAIL, code: '11112222' }));
  await assert.rejects(getPasswordRecoveryMailer().sendRecoveryCode({ to: EMAIL, code: '11112222' }));
  const [row] = (await read()).mails;
  assert.equal(row.to, 'so***@example.test');
  assert.equal(row.count, 2);
  assert.doesNotMatch(JSON.stringify(row), /someone|1111/);
  assert.doesNotMatch(JSON.stringify(await FailedMail.find({}).select('+email').lean()), /1111/);

  mailError = null;
  const answers = await Promise.all([resend(row), resend(row)]);
  assert.equal(answers.filter((a) => a.status === 200).length, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0].code, /^\d{8}$/);
  assert.notEqual(sent[0].code, '11112222');
  assert.ok(!JSON.stringify(answers.map((a) => a.body)).includes(sent[0].code));
  assert.ok(await PasswordRecoveryChallenge.exists({ _id: insertedId }));
  assert.deepEqual((await read()).mails, []);
});

test('it fails again: the line stays with the new reason, and the next press waits a minute', async () => {
  await account();
  await assert.rejects(getPasswordRecoveryMailer().sendRecoveryCode({ to: EMAIL, code: '11112222' }));
  mailError = Object.assign(new Error('no'), { code: 'EAUTH' });
  const [row] = (await read()).mails;
  await resend(row).expect(502);
  const [after1] = (await read()).mails;
  assert.match(after1.why, /كلمة سر سويفورا/);
  assert.equal(await PasswordRecoveryChallenge.countDocuments({}), 0, 'a code nobody got does not stay');
  await resend(row).expect(429);
});

test('an email with no use any more is not sent: its line goes', async () => {
  await assert.rejects(getPasswordRecoveryMailer().sendSignupApproved({ to: EMAIL, kind: 'store' }));
  mailError = null;
  const { body } = await resend((await read()).mails[0]).expect(200);
  assert.match(body.message, /ما عاد إله لزوم/);
  assert.equal(sent.length, 0);
  assert.equal(await FailedMail.countDocuments({}), 0);
});

test('a confirmation link is a new one, and a later one that arrives clears the line', async () => {
  await account();
  assert.equal((await sendVerificationEmail({ email: EMAIL })).sent, false);
  assert.equal((await read()).problems.length, 0, 'not counted as a server error too');
  const [row] = (await read()).mails;
  mailError = null;
  await resend(row).expect(429); // the person's own limit: one a minute
  await mongoose.connection.collection('emailverifications').updateMany({}, { $set: { sends: [] } });
  assert.equal((await sendVerificationEmail({ email: EMAIL })).sent, true);
  await new Promise((done) => { setTimeout(done, 100); });
  assert.deepEqual((await read()).mails, []);
});

test('the reason of a refusal and the support answer are read again, not kept here', async () => {
  await RejectedSignup.create({ email: EMAIL, role: 'store', password: 'x', reason: 'صورة ناقصة' });
  const contact = await ContactRequest.create({
    name: 'Guest', email: EMAIL, text: 'hi', messages: [{ sender: 'admin', text: 'one', emailed: true }, { sender: 'admin', text: 'two' }],
  });
  await assert.rejects(getPasswordRecoveryMailer().sendSignupRejected({ to: EMAIL, reason: 'صورة ناقصة' }));
  await assert.rejects(getPasswordRecoveryMailer().sendSupportReply({ to: EMAIL, text: 'two' }));
  assert.doesNotMatch(JSON.stringify(await FailedMail.find({}).lean()), /صورة|two/);
  mailError = null;
  for (const row of (await read()).mails) await resend(row).expect(200);
  assert.equal(sent.find((m) => m.kind === 'sendSignupRejected').reason, 'صورة ناقصة');
  assert.equal(sent.find((m) => m.kind === 'sendSupportReply').text, 'two');
  assert.equal((await ContactRequest.findById(contact._id)).messages[1].emailed, true);
});

test('a support answer that did not arrive is not forgotten because the next one did', async () => {
  await ContactRequest.create({
    name: 'Guest', email: EMAIL, text: 'hi', messages: [{ sender: 'admin', text: 'the lost one' }],
  });
  await assert.rejects(getPasswordRecoveryMailer().sendSupportReply({ to: EMAIL, text: 'the lost one' }));
  mailError = null;
  await getPasswordRecoveryMailer().sendSupportReply({ to: EMAIL, text: 'the next one' });
  await new Promise((done) => { setTimeout(done, 100); });
  const [row] = (await read()).mails;
  assert.ok(row, 'still on the page');
  await resend(row).expect(200);
  assert.equal(sent.at(-1).text, 'the lost one');
  assert.deepEqual((await read()).mails, []);
});

test('an account that is deleted leaves no line, and staff open nothing here', async () => {
  await assert.rejects(getPasswordRecoveryMailer().sendRecoveryCode({ to: EMAIL, code: '1' }));
  await forgetFailedMails(EMAIL);
  assert.equal(await FailedMail.countDocuments({}), 0);
  adminUser = { id: String(new mongoose.Types.ObjectId()), isOwner: false, permissions: ['settings.view'] };
  await request(app).get('/admin/problems').expect(403);
  await request(app).post(`/admin/problems/mails/${new mongoose.Types.ObjectId()}/resend`).send({}).expect(403);
});
