// The web page /delete-account (2026-12-12, for Google Play): an account's
// owner asks for its deletion without the app. An emailed link confirms it;
// the request then reaches the dashboard like one from the app (via 'web').
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

process.env.NODE_ENV = 'test';

const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

const User = require('../src/models/User');
const WebDeletionLink = require('../src/models/WebDeletionLink');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const { webDeletionRouter, setWebDeletionMailerForTests } = require('../src/services/webDeletion');

let mongoServer;
let app;
let sent = [];
let ip = 0;
const from = () => { ip += 1; return `203.0.113.${ip % 250}`; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_web_deletion'));
  await Promise.all([User.init(), WebDeletionLink.init(), AccountDeletionRequest.init()]);
  setWebDeletionMailerForTests({ async sendDeletionConfirmation(mail) { sent.push(mail); } });
  app = express();
  app.set('trust proxy', 'loopback');
  app.use(express.urlencoded({ extended: true }));
  app.use('/delete-account', webDeletionRouter());
});

after(async () => {
  setWebDeletionMailerForTests(null);
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  sent = [];
  await Promise.all([User.deleteMany({}), WebDeletionLink.deleteMany({}), AccountDeletionRequest.deleteMany({})]);
});

async function account(role, email) {
  return User.create({
    fullName: 'ريم ناصر',
    email,
    password: 'x'.repeat(60),
    role,
    status: 'active',
    governorate: 'رام الله والبيرة',
    area: 'Al-Bireh',
    publicId: String(60000 + Math.floor(Math.random() * 9999)),
  });
}

const ask = (email) => request(app).post('/delete-account').set('X-Forwarded-For', from()).type('form').send({ email });
const tokenOf = (mail) => new URL(mail.link).searchParams.get('token');

test('the page explains the steps and asks only for the email', async () => {
  const res = await request(app).get('/delete-account').expect(200);
  assert.match(res.headers['content-type'], /html/);
  assert.match(res.headers['content-security-policy'], /form-action 'self'/);
  assert.match(res.text, /name="email"/);
  assert.match(res.text, /3 أشهر/);
  // What Google Play asks the page to say: what is deleted, what is kept, in English too.
  assert.match(res.text, /يُحذف:<\/strong> الاسم/);
  assert.match(res.text, /lang="en"[\s\S]*Deleted:[\s\S]*Retention:/);
  assert.doesNotMatch(res.text, /password/);
});

test('an account gets a link; an unknown email gets the same answer and no mail', async () => {
  const user = await account('customer', 'reem@example.test');

  const known = await ask('  Reem@Example.test ').expect(200);
  const unknown = await ask('nobody@example.test').expect(200);
  assert.equal(known.text, unknown.text, 'the page never tells who has an account');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'reem@example.test');
  assert.match(sent[0].link, /\/delete-account\/confirm\?token=/);

  // Asking again at once sends nothing more (the same answer).
  await ask('reem@example.test').expect(200);
  assert.equal(sent.length, 1);

  // A bad email is refused on the page.
  assert.equal((await ask('not-an-email')).status, 400);

  // Opening the link changes nothing; the button sends the request.
  const token = tokenOf(sent[0]);
  const opened = await request(app).get(`/delete-account/confirm?token=${token}`).set('X-Forwarded-For', from()).expect(200);
  assert.match(opened.text, /تأكيد طلب الحذف/);
  // Not no-referrer: the browser would then send the form's Origin as "null".
  assert.equal(opened.headers['referrer-policy'], 'same-origin');
  assert.equal(await AccountDeletionRequest.countDocuments(), 0);

  const confirmed = await request(app).post('/delete-account/confirm').set('X-Forwarded-For', from())
    .type('form').send({ token, reason: '  ما عدت أستعمله  ' }).expect(200);
  assert.match(confirmed.text, /وصل طلب حذف حسابك/);
  const saved = await AccountDeletionRequest.findOne({ userId: user._id }).lean();
  assert.equal(saved.status, 'pending');
  assert.equal(saved.via, 'web');
  assert.equal(saved.role, 'customer');
  assert.equal(saved.reason, 'other');
  assert.equal(saved.reasonText, 'ما عدت أستعمله');

  // The link works once.
  const reused = await request(app).post('/delete-account/confirm').set('X-Forwarded-For', from())
    .type('form').send({ token });
  assert.equal(reused.status, 400);
  assert.equal((await request(app).get(`/delete-account/confirm?token=${token}`).set('X-Forwarded-For', from())).status, 400);
  assert.equal(await AccountDeletionRequest.countDocuments(), 1);
});

test('a store can ask too; a request already waiting is not doubled; a made-up or old link does nothing', async () => {
  const store = await account('store', 'shop@example.test');
  await AccountDeletionRequest.create({ userId: store._id, role: 'store', fullName: 'x' });
  await ask('shop@example.test').expect(200);
  assert.equal(sent.length, 1);
  const already = await request(app).post('/delete-account/confirm').set('X-Forwarded-For', from())
    .type('form').send({ token: tokenOf(sent[0]) }).expect(200);
  assert.match(already.text, /قيد المراجعة/);
  assert.equal(await AccountDeletionRequest.countDocuments({ userId: store._id }), 1);

  const fake = await request(app).post('/delete-account/confirm').set('X-Forwarded-For', from())
    .type('form').send({ token: 'a'.repeat(43) });
  assert.equal(fake.status, 400);

  // Expired: no longer works.
  const customer = await account('customer', 'late@example.test');
  await ask('late@example.test').expect(200);
  await WebDeletionLink.updateOne({ userId: customer._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const late = await request(app).post('/delete-account/confirm').set('X-Forwarded-For', from())
    .type('form').send({ token: tokenOf(sent[1]) });
  assert.equal(late.status, 400);
  assert.equal(await AccountDeletionRequest.countDocuments({ userId: customer._id }), 0);
});
