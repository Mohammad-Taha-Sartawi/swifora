// Pictures in the support chat and with reports, both ways (the dashboard
// controls everything, 2026-12-24; services/supportImages.js): the same
// limits as the order chat, opened only by the account they belong to and by
// staff with the chat's or the reports' permission, readable words for an app
// that cannot show them, and gone with their conversation, report or account.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const world = require('./orderWindowHarness');
const { account, dashboard, eventsTo, reset, start, stop } = world;

const mongoose = require('mongoose');
const User = require('../src/models/User');
const ChatMessage = require('../src/models/ChatMessage');
const Report = require('../src/models/Report');
const SupportImage = require('../src/models/SupportImage');
const SupportLock = require('../src/models/SupportLock');
const DeletedAccount = require('../src/models/DeletedAccount');
const { deleteAccount } = require('../src/services/accountDeletion');
const { purgeExpiredDeletedAccounts } = require('../src/services/deletedAccounts');
const { incidentFile } = require('../src/services/reportIncident');

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(80, 3)]);
const UPDATE = 'وصلتك صورة، حدّث التطبيق لتشوفها';
const WIDE = ['chat.view', 'chat.send', 'chat.resolve', 'reports.view', 'reports.reply', 'reports.status', 'reports.delete'];

before(async () => {
  await start('swifora_support_pictures');
  const requireAdminSession = require('../src/middleware/requireAdminSession');
  const { adminCsrfProtection } = require('../src/security/adminCsrf');
  const requireAdminPermission = require('../src/middleware/requireAdminPermission');
  world.world.app.use('/api/chat', require('../src/routes/chat'));
  world.world.app.use('/api/reports', require('../src/routes/reports'));
  world.world.app.use('/admin/chat', requireAdminSession, adminCsrfProtection, requireAdminPermission, require('../src/routes/adminChat'));
  await SupportImage.createIndexes();
});
after(stop);
beforeEach(reset);

const history = async (person) => (await person.get('/api/chat/history').expect(200)).body;

test('a person sends a picture: the team sees it, nobody else can open it', async () => {
  const customer = await account('customer');
  const other = await account('customer');
  const team = await dashboard(['chat.view', 'chat.send']);

  const sent = (await customer.form('/api/chat/send', { text: 'شوفوا الغلط' }, JPG).expect(201)).body;
  assert.equal(sent.caption, 'شوفوا الغلط');
  assert.equal(sent.text, '📷 شوفوا الغلط');
  await customer.form('/api/chat/send', {}, PNG).expect(201);

  // The inbox: a row that reads well, the lines, and the picture itself.
  const [row] = (await team.get('/api/chat/admin/conversations').expect(200)).body;
  assert.equal(row.lastMessage, '📷 صورة');
  assert.equal(row.unread, 2);
  const lines = (await team.get(`/api/chat/admin/messages/${customer.id}`).expect(200)).body;
  assert.deepEqual(lines.map((line) => [line.text, line.caption, Boolean(line.imageId)]), [
    ['📷 شوفوا الغلط', 'شوفوا الغلط', true], ['📷 صورة', undefined, true],
  ]);
  const shown = await team.get(`/api/chat/admin/images/${sent.imageId}`).expect(200);
  assert.equal(shown.headers['content-type'], 'image/jpeg');
  assert.match(shown.headers['cache-control'], /private/);
  assert.equal(shown.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(shown.body, JPG);
  assert.equal((await customer.get(`/api/chat/images/${sent.imageId}`).expect(200)).body.length, JPG.length);
  // Live to the support page too.
  const live = world.world.emitted.filter((e) => e.event === 'support_message');
  assert.equal(String(live[0].data.imageId), sent.imageId);

  assert.equal((await other.get(`/api/chat/images/${sent.imageId}`)).status, 404);
  assert.equal((await other.get('/api/chat/images/not-an-id')).status, 404);
  const accountsOnly = await dashboard(['users.view', 'reports.view']);
  assert.equal((await accountsOnly.get(`/api/chat/admin/images/${sent.imageId}`)).status, 403);
  // A chat's picture is not a report's.
  assert.equal((await accountsOnly.get(`/admin/reports/images/${sent.imageId}`)).status, 404);
});

test('the team sends a picture: an old app reads words, a new one shows it; the lock is the same', async () => {
  const driver = await account('provider');
  const team = await dashboard(WIDE);
  const colleague = await dashboard(WIDE);
  await driver.post('/api/chat/send', { text: 'كيف بغيّر الصورة؟' }).expect(201);

  await team.form(`/api/chat/admin/reply/${driver.id}`, {}, PNG).expect(201);
  await team.form(`/api/chat/admin/reply/${driver.id}`, { text: 'من هون' }, PNG).expect(201);
  const lines = (await history(driver)).slice(1);
  assert.deepEqual(lines.map((line) => line.text), [UPDATE, `من هون\n${UPDATE}`]);
  assert.deepEqual(lines.map((line) => line.caption), [undefined, 'من هون']);
  // The team's name is on it like on any line.
  assert.equal(lines[1].signature.title, 'فريق الدعم');
  const live = eventsTo(driver).filter((e) => e.event === 'support_reply');
  assert.equal(String(live[1].data.imageId), String(lines[1].imageId));
  assert.equal(live[1].data.caption, 'من هون');
  assert.equal((await driver.get(`/api/chat/images/${lines[1].imageId}`).expect(200)).headers['content-type'], 'image/png');

  // Held by the first one who answered: the picture is refused and not kept.
  const kept = await SupportImage.countDocuments({});
  const refused = await colleague.form(`/api/chat/admin/reply/${driver.id}`, { text: 'وأنا' }, PNG).expect(409);
  assert.equal(refused.body.code, 'CHAT_LOCKED');
  assert.equal(await SupportImage.countDocuments({}), kept);
  // Without the permission to write: refused as a text is.
  const reader = await dashboard(['chat.view']);
  assert.equal((await reader.form(`/api/chat/admin/reply/${driver.id}`, {}, PNG)).status, 403);
  // The account's own chat window reads them.
  const opened = (await team.get(`/admin/chat/messages/driver/${driver.id}`).expect(200)).body;
  assert.equal(String(opened.messages[2].imageId), String(lines[1].imageId));
});

test('text alone is exactly as before', async () => {
  const customer = await account('customer');
  const team = await dashboard(WIDE);
  const sent = (await customer.post('/api/chat/send', { text: 'مرحبا' }).expect(201)).body;
  assert.equal('imageId' in sent, false);
  assert.equal('caption' in sent, false);
  const reply = (await team.post(`/api/chat/admin/reply/${customer.id}`, { text: 'أهلاً' }).expect(201)).body;
  assert.equal(reply.text, 'أهلاً');
  assert.equal('imageId' in reply, false);
  assert.equal((await customer.post('/api/chat/send', { text: ' ' })).status, 400);
  assert.equal((await team.post(`/api/chat/admin/reply/${customer.id}`, {})).status, 400);
});

test('what is not a picture, too large, or for a guest: refused in words, nothing kept', async () => {
  const customer = await account('customer');
  const team = await dashboard(WIDE);
  const fake = await customer.form('/api/chat/send', { text: 'x' }, Buffer.from('<svg onload=alert(1)>aaaaaaaa')).expect(400);
  assert.equal(fake.body.code, 'IMAGE_INVALID');
  assert.equal(fake.body.error, 'أرسل صورة بصيغة JPG أو PNG.');
  const large = await customer.form('/api/chat/send', {}, Buffer.concat([JPG, Buffer.alloc(3 * 1024 * 1024)])).expect(413);
  assert.equal(large.body.error, 'الصورة كبيرة: الحد 3 ميغابايت.');
  assert.equal((await customer.form('/api/chat/send', { text: 'ط'.repeat(2001) }, JPG)).status, 400);
  const guest = (await customer.post('/api/chat/contact', { name: 'زائر', phone: '0590000033', text: 'مرحبا' }).expect(201)).body;
  const toGuest = await team.form(`/api/chat/admin/reply/contact:${guest.contactId}`, {}, JPG).expect(400);
  assert.equal(toGuest.body.code, 'GUEST_NO_PICTURES');
  assert.equal(await SupportImage.countDocuments({}), 0);
  assert.equal(await ChatMessage.countDocuments({}), 0);
});

test('a line that could not be saved leaves no picture behind', async () => {
  const customer = await account('customer');
  const create = ChatMessage.create;
  ChatMessage.create = async () => { throw new Error('down'); };
  try {
    assert.equal((await customer.form('/api/chat/send', {}, JPG)).status, 500);
  } finally {
    ChatMessage.create = create;
  }
  assert.equal(await SupportImage.countDocuments({}), 0);
});

test('«تم الحل»: the pictures go with the lines a year later; the archive opens them', async () => {
  const customer = await account('customer');
  const team = await dashboard(WIDE);
  const sent = (await customer.form('/api/chat/send', {}, JPG).expect(201)).body;
  assert.equal((await SupportImage.findById(sent.imageId).lean()).expiresAt, null);
  await team.del(`/api/chat/admin/resolve/${customer.id}`).expect(200);
  const line = await ChatMessage.findById(sent._id).lean();
  assert.ok(line.expiresAt > new Date(Date.now() + 360 * 24 * 3600 * 1000));
  assert.deepEqual((await SupportImage.findById(sent.imageId).lean()).expiresAt, line.expiresAt);
  const [archived] = (await team.get('/api/chat/admin/archive').expect(200)).body;
  const opened = (await team.get(`/api/chat/admin/archive/${archived.key}`).expect(200)).body;
  assert.equal(String(opened[0].imageId), sent.imageId);
  await team.get(`/api/chat/admin/images/${sent.imageId}`).expect(200);
});

test('a report with a picture, and a reply with one', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const team = await dashboard(WIDE);
  const sent = (await customer.form('/api/reports', {
    reportedPublicId: driver.publicId, content: 'وصل مكسور', reportType: 'driver',
  }, JPG).expect(201)).body.report;
  const reportId = sent.reportId;

  const detail = (await team.get(`/admin/reports/detail/${reportId}`).expect(200)).body.report;
  assert.equal(detail.imageId, sent.imageId);
  await team.get(`/admin/reports/images/${sent.imageId}`).expect(200);
  await customer.get(`/api/chat/images/${sent.imageId}`).expect(200);
  assert.equal((await driver.get(`/api/chat/images/${sent.imageId}`)).status, 404);
  const chatOnly = await dashboard(['chat.view']);
  assert.equal((await chatOnly.get(`/admin/reports/images/${sent.imageId}`)).status, 403);
  assert.equal((await chatOnly.get(`/api/chat/admin/images/${sent.imageId}`)).status, 404);

  // To the reporter and the driver: one each in their chats, one on the report.
  await team.form(`/admin/reports/reply/${reportId}`, { text: 'هاي الصورة', to: [String(customer.id), String(driver.id)] }, PNG).expect(200);
  const [toReporter] = (await history(customer)).slice(-1);
  assert.equal(toReporter.caption, `بخصوص بلاغك #${reportId}:\nهاي الصورة`);
  await customer.get(`/api/chat/images/${toReporter.imageId}`).expect(200);
  const [toDriver] = (await history(driver)).slice(-1);
  assert.equal((await customer.get(`/api/chat/images/${toDriver.imageId}`)).status, 404);

  // To the driver only: the reporter's list says so without the picture.
  await team.form(`/admin/reports/reply/${reportId}`, { to: String(driver.id) }, PNG).expect(200);
  const [mine] = (await customer.get('/api/reports/my').expect(200)).body;
  assert.equal(mine.imageId, sent.imageId);
  assert.equal(mine.replies[0].text, `هاي الصورة\n${UPDATE}`);
  await customer.get(`/api/chat/images/${mine.replies[0].imageId}`).expect(200);
  assert.equal(mine.replies[1].imageId, undefined);
  assert.equal(mine.replies[1].text, 'صورة');
  const saved = await Report.findOne({ reportId }).lean();
  assert.equal((await customer.get(`/api/chat/images/${saved.replies[1].imageId}`)).status, 404);
  await team.get(`/admin/reports/images/${saved.replies[1].imageId}`).expect(200);
  // The incident's timeline reads in words.
  const { timeline } = await incidentFile(saved);
  assert.ok(timeline.some((event) => event.text.includes('📷 هاي الصورة')), JSON.stringify(timeline));

  // Closed: kept a year; reopened: kept; deleted: gone with it, the chats keep theirs.
  await team.put(`/admin/reports/${reportId}/status`, { status: 'resolved' }).expect(200);
  const { expiresAt } = await Report.findOne({ reportId }).lean();
  assert.deepEqual(await SupportImage.distinct('expiresAt', { reportId: saved._id }), [expiresAt]);
  await team.put(`/admin/reports/${reportId}/status`, { status: 'in-progress' }).expect(200);
  assert.deepEqual(await SupportImage.distinct('expiresAt', { reportId: saved._id }), [null]);
  await team.del(`/admin/reports/${reportId}`).expect(200);
  assert.equal(await SupportImage.countDocuments({ reportId: saved._id }), 0);
  assert.equal(await SupportImage.countDocuments({ reportId: null }), 3);
});

test('a refused report keeps no picture; a report without one is as before', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  assert.equal((await customer.form('/api/reports', { reportedPublicId: '1', content: 'x' }, JPG)).status, 400);
  assert.equal((await customer.form('/api/reports', { reportedPublicId: driver.publicId, content: '' }, JPG)).status, 400);
  assert.equal(await SupportImage.countDocuments({}), 0);
  const plain = (await customer.post('/api/reports', { reportedPublicId: driver.publicId, content: 'تأخر' }).expect(201)).body.report;
  assert.equal(plain.imageId, null);
});

test('a deleted account: its pictures stay with its archive, then go for good', async () => {
  const customer = await account('customer');
  const driver = await account('provider');
  const team = await dashboard(WIDE);
  const mine = (await customer.form('/api/chat/send', {}, JPG).expect(201)).body;
  await customer.form('/api/reports', { reportedPublicId: driver.publicId, content: 'x' }, JPG).expect(201);
  await driver.form('/api/reports', { reportedPublicId: customer.publicId, content: 'y', reportType: 'user' }, JPG).expect(201);
  const kept = (await driver.form('/api/chat/send', {}, JPG).expect(201)).body;
  await SupportLock.deleteMany({});

  await deleteAccount(await User.findById(customer.id));
  const archive = await DeletedAccount.findOne({ userId: customer.id }).lean();
  assert.ok(archive, 'archived');
  await team.get(`/api/chat/admin/images/${mine.imageId}`).expect(200);

  await DeletedAccount.updateOne({ _id: archive._id }, { $set: { purgeAt: new Date(Date.now() - 1000) } });
  assert.equal(await purgeExpiredDeletedAccounts(), 1);
  const left = await SupportImage.find({}).lean();
  assert.deepEqual(left.map((image) => String(image._id)), [kept.imageId]);
});

test('the pictures are removed by the database on their date', async () => {
  const indexes = await mongoose.connection.collection('supportimages').indexes();
  assert.ok(indexes.some((index) => index.key.expiresAt === 1 && index.expireAfterSeconds === 0));
});
