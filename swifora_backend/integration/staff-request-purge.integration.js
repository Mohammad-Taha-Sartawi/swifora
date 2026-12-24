// What staff asked the owner about an account goes when the account is
// deleted for good: names, words and email addresses, in every kind of
// request and in the staff log. The amounts stay.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const h = require('./staffHarness');
const AccountDeletionRequest = require('../src/models/AccountDeletionRequest');
const BroadcastRecipient = require('../src/models/BroadcastRecipient');
const DeletedAccount = require('../src/models/DeletedAccount');
const FailedMail = require('../src/models/FailedMail');
const Feedback = require('../src/models/Feedback');
const InsuranceCase = require('../src/models/InsuranceCase');
const LegalAcceptance = require('../src/models/LegalAcceptance');
const LegalAppSeen = require('../src/models/LegalAppSeen');
const PendingProvider = require('../src/models/PendingProvider');
const RejectedSignup = require('../src/models/RejectedSignup');
const Report = require('../src/models/Report');
const StaffActivity = require('../src/models/StaffActivity');
const StaffRequest = require('../src/models/StaffRequest');
const StaffRequestFile = require('../src/models/StaffRequestFile');
const { KINDS } = require('../src/services/staffRequests');
const { purgeDeletedAccount } = require('../src/services/deletedAccounts');

before(() => h.start('swifora_staff_request_purge'));
after(h.stop);
beforeEach(h.clean);

const REASON = 'السائق أبو ليلى حكى معنا اليوم وطلب هالشي';

test('every kind of request about a purged account loses its words and keeps its figures', async () => {
  const driver = await h.user('provider', { fullName: 'أبو ليلى' });
  const other = await h.user('provider', { fullName: 'سائق باقي' });
  const staff = await h.staffAccount();
  const archive = await DeletedAccount.create({
    userId: driver._id, role: 'provider', fullName: driver.fullName, publicId: driver.publicId, account: driver.toObject(), deletedAt: new Date(), purgeAt: new Date(),
  });
  const deletion = await AccountDeletionRequest.create({ userId: driver._id, role: 'provider', fullName: driver.fullName, email: driver.email });
  const ask = (kind, target, details = { amount: 12.5, note: 'أبو ليلى' }) => StaffRequest.create({
    adminId: staff.id, adminName: staff.name, kind, target: { kind: 'driver', id: target, label: 'أبو ليلى (ID 5)' },
    details, summary: `${kind}: السائق أبو ليلى`, reason: REASON, decisionNote: 'أبو ليلى منيح', call: { body: '{"n":"أبو ليلى"}' },
    ...(kind === 'action' ? { result: { ok: true, message: 'أبو ليلى' } } : {}),
  });
  for (const kind of Object.keys(KINDS)) {
    const email = kind.endsWith('Email');
    await ask(kind, driver._id, email ? { from: 'layla@example.test', to: 'new-layla@example.test' } : undefined);
  }
  const due = await ask('driverDueAdjust', driver._id, { from: 10, to: 12 });
  const onArchive = await ask('action', archive._id, { action: 'استرجاع حساب محذوف', fields: [{ label: 'x', value: 'أبو ليلى' }], files: [] });
  await StaffRequestFile.create({ requestId: onArchive._id, field: 'f', name: 'أبو ليلى.png', type: 'image/png', size: 1, sha256: 'x', data: Buffer.from('1') });
  await ask('action', deletion._id, { action: 'حذف', fields: [], files: [] });
  const stays = await StaffRequest.create({
    adminId: staff.id, kind: 'commissionReset', target: { kind: 'driver', id: other._id, label: 'سائق باقي' }, details: { amount: 3 }, summary: 'تصفير سائق باقي', reason: REASON.replace('أبو ليلى', 'الباقي'),
  });

  await purgeDeletedAccount(archive.toObject());

  const left = await StaffRequest.find({ _id: { $ne: stays._id } }).lean();
  assert.equal(left.length, Object.keys(KINDS).length + 3);
  const text = JSON.stringify(left);
  for (const said of ['ليلى', 'layla', 'ID 5']) assert.ok(!text.includes(said), said);
  assert.ok(left.every((row) => row.status === 'cancelled'), 'nothing is left to approve');
  assert.equal(left.find((row) => row.kind === 'commissionPay').details.amount, 12.5);
  assert.deepEqual((await StaffRequest.findById(due._id).lean()).details, { from: 10, to: 12 });
  assert.equal(await StaffRequestFile.countDocuments(), 0);
  const kept = await StaffRequest.findById(stays._id).lean();
  assert.deepEqual([kept.status, kept.summary], ['pending', 'تصفير سائق باقي']);
});

test('the staff log forgets the asking, the answer and an approved purge', async () => {
  const boss = await h.owner();
  const account = await h.staffAccount(['users.view', 'users.edit', 'deletedAccounts.view']);
  const staff = await h.browserOf(account);
  const customer = await h.user('customer', { fullName: 'ليان المحذوفة', email: 'layan@example.test' });
  await staff.post('/admin/staff-requests', {
    kind: 'customerEmail', targetId: String(customer._id), to: 'layan2@example.test', reason: 'الزبونة غيرت إيميلها وبعتت صورة هويتها',
  }).expect(200);
  const [asked] = (await boss.get('/admin/staff-requests')).body.requests;
  await boss.post(`/admin/staff-requests/${asked.id}/reject`, { note: 'خلي ليان تحكي معي' }).expect(200);
  assert.ok(await h.logged({ action: 'رفض طلب موظف', message: /layan2/ }));

  await boss.del(`/admin/users/${customer._id}`).expect(200);
  const archive = await DeletedAccount.findOne({ userId: customer._id }).lean();
  await staff.del(`/admin/deleted-accounts/${archive._id}`, h.askOwner('ليان بدها ينمحى كل شي')).expect(202);
  const [purge] = (await boss.get('/admin/staff-requests?status=pending')).body.requests;
  assert.match(purge.summary, /حذف حساب نهائياً/);
  await boss.post(`/admin/staff-requests/${purge.id}/approve`).expect(200);
  assert.equal(await DeletedAccount.countDocuments(), 0);
  assert.equal((await StaffRequest.findById(purge.id).lean()).status, 'used');
  assert.ok(await h.logged({ action: 'قبول طلب موظف' }));
  assert.ok(await h.logged({ action: 'حذف حساب نهائياً', denied: false }));
  const kept = [...await StaffActivity.find().lean(), ...await StaffRequest.find().lean()].map((row) => JSON.stringify(row));
  assert.deepEqual(kept.filter((row) => /ليان|layan/.test(row)), []);
});

test('a report, a suggestion and an insurance case of the purged account are forgotten too', async () => {
  const boss = await h.owner();
  const staff = await h.browserOf(await h.staffAccount(['reports.view', 'feedback.view', 'insurance.view']));
  const customer = await h.user('customer', { fullName: 'رهف المحذوفة' });
  const driver = await h.user('provider', { fullName: 'سائق باقي' });
  const report = await Report.create({
    reportId: 'RPT-1', reportType: 'driver', reporterId: customer._id, reporter: customer.fullName, reportedPublicId: driver.publicId, reportedUserId: driver._id, category: 'سلوك', content: 'تأخر كثير على الطلب',
  });
  const suggestion = await Feedback.create({ userId: customer._id, role: 'customer', fullName: customer.fullName, category: 'suggestion', message: 'لو في زر أكبر' });
  const refused = await InsuranceCase.create({ customerId: customer._id, orderId: customer._id, providerId: driver._id, status: 'open' });
  const why = h.askOwner('رهف حكت معنا وطلبت هالشي');
  await staff.put(`/admin/reports/${report._id}/status`, { status: 'resolved' }, why).expect(202);
  await staff.put(`/admin/feedback/${suggestion._id}/read`, {}, why).expect(202);
  await staff.post(`/admin/insurance/cases/${refused._id}/decide`, { action: 'waive' }, why).expect(202);
  const asked = (await boss.get('/admin/staff-requests')).body.requests;
  assert.equal(asked.length, 3);
  assert.ok(await h.logged({ statusCode: 202 }));

  await boss.del(`/admin/users/${customer._id}`).expect(200);
  await purgeDeletedAccount(await DeletedAccount.findOne({ userId: customer._id }).lean());
  const left = await StaffRequest.find().lean();
  assert.deepEqual(left.map((row) => row.status), ['cancelled', 'cancelled', 'cancelled']);
  const kept = [...left, ...await StaffActivity.find().lean()].map((row) => JSON.stringify(row));
  assert.deepEqual(kept.filter((row) => /رهف/.test(row)), []);
});

test('everything the packages of 2026-12-24 keep about a person goes with his account', async () => {
  const boss = await h.owner();
  const staff = await h.browserOf(await h.staffAccount(['registrations.view', 'reports.view', 'feedback.view', 'feedback.reply', 'broadcast.view', 'drivers.view']));
  const NAME = 'وديع المحذوف';
  const email = 'wadee@example.test';
  // Refused once and put back: the log says so with his name, long before his account.
  const signup = await PendingProvider.create({ fullName: NAME, email, password: 'x', phone: '0590000771', area: 'Al-Bireh', governorate: 'رام الله والبيرة' });
  await boss.del(`/admin/drivers/pending/${signup._id}/reject`).send({ reason: 'الصورة غير واضحة' }).expect(200);
  const first = await RejectedSignup.findOne({ email }).lean();
  await boss.post(`/admin/refused-signups/drivers/${first._id}/return`).expect(200);
  assert.ok(await h.logged({ action: 'ترجيع طلب سائق مرفوض' }));
  assert.ok((await StaffActivity.find().lean()).some((row) => JSON.stringify(row).includes(NAME)));
  await PendingProvider.deleteMany({});

  const driver = await h.user('provider', {
    fullName: NAME, email, phoneNumbers: [{ number: '0590000771', primary: true }],
    outsideBan: { at: new Date(), reason: 'وديع رفض طلبين' }, papersDue: { day: '2027-01-10', kinds: ['driver_license'], setAt: new Date() }, fakePlace: { count: 3 },
  });
  const other = await h.user('provider', { fullName: 'سائق باقي' });
  const suggestion = await Feedback.create({ userId: driver._id, role: 'provider', fullName: NAME, category: 'suggestion', message: 'وديع بده زر' });
  await staff.put(`/admin/feedback/${suggestion._id}/reply`, { text: 'أهلاً وديع', seen: 0 }).expect(200);
  const message = new mongoose.Types.ObjectId();
  const later = new Date(Date.now() + 1e9);
  for (const person of [driver, other]) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.all([
      BroadcastRecipient.create({ broadcastId: message, userId: person._id, copied: true, expireAt: later }),
      FailedMail.create({ email: person.email, kind: 'recovery_code', reason: 'x', count: 1, firstAt: new Date(), lastAt: new Date() }),
      LegalAcceptance.create({ userId: person._id, key: 'terms', number: 1, at: new Date(), via: 'app' }),
      LegalAppSeen.create({ userId: person._id, seenAt: new Date() }),
    ]);
  }
  await boss.del(`/admin/drivers/${driver._id}`).expect(200);
  // After it: a mail that did not reach him, and he applied again and was refused.
  await FailedMail.create({ email, kind: 'deletion_confirmation', reason: 'x', count: 1, firstAt: new Date(), lastAt: new Date() });
  const again = await RejectedSignup.create({ email, role: 'provider', password: 'x', reason: 'حساب مكرر', name: NAME, phone: '0590000771' });
  await staff.post(`/admin/refused-signups/drivers/${again._id}/return`, {}, h.askOwner('وديع حكى معنا')).expect(202);
  assert.ok(await h.logged({ statusCode: 202 }));

  await purgeDeletedAccount(await DeletedAccount.findOne({ userId: driver._id }).lean());
  for (const Model of [BroadcastRecipient, LegalAcceptance, LegalAppSeen]) {
    // eslint-disable-next-line no-await-in-loop
    assert.deepEqual((await Model.find().lean()).map((row) => String(row.userId)), [String(other._id)], Model.modelName);
  }
  assert.deepEqual((await FailedMail.find().select('+email').lean()).map((row) => row.email), [other.email]);
  // Nothing in the whole database says his name, his email or his number.
  const left = [];
  for (const collection of await mongoose.connection.db.collections()) {
    // eslint-disable-next-line no-await-in-loop
    for (const row of await collection.find().toArray()) {
      if (/وديع|wadee|0590000771/.test(JSON.stringify(row))) left.push(`${collection.collectionName}: ${JSON.stringify(row)}`);
    }
  }
  assert.deepEqual(left, []);
});
