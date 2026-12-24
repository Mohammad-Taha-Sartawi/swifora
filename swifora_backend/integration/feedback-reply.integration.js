// The team's answer to a suggestion (the owner, 2026-12-24):
// services/feedbackReplies.js. What the writer's app and phone get, a
// correction, and who may.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');

const { account, dashboard, eventsTo, reset, settle, start, stop } = require('./orderWindowHarness');
const Feedback = require('../src/models/Feedback');
const Notification = require('../src/models/Notification');
const PushToken = require('../src/models/PushToken');
const { deleteAccount } = require('../src/services/accountDeletion');
const User = require('../src/models/User');
const { setMessagingClientForTesting } = require('../src/services/pushNotifications');

const pushed = [];
before(async () => {
  await start('swifora_feedback_reply');
  setMessagingClientForTesting({
    sendEachForMulticast: async (message) => {
      if (message.notification) pushed.push(message.notification);
      return { responses: message.tokens.map(() => ({ success: true })) };
    },
  });
});
after(async () => { setMessagingClientForTesting(null); await stop(); });
beforeEach(async () => { await reset(); pushed.length = 0; });

async function suggestion(role = 'customer') {
  const writer = await account(role);
  await PushToken.create({ userId: writer.id, token: `phone-${writer.publicId}`, platform: 'android' });
  const { id } = (await writer.post('/api/feedback', { category: 'suggestion', message: 'ضيفوا دفع بالبطاقة' }).expect(201)).body;
  return { writer, id, url: `/admin/feedback/${id}/reply` };
}
const inApp = async (writer) => (await writer.get('/api/notifications').expect(200)).body.map((one) => [one.type, one.title, one.body, one.read]);

test('the answer reaches its writer whole, in the app and on the phone, and stands beside the suggestion', async () => {
  const owner = await dashboard();
  const { writer, url } = await suggestion('provider');
  const text = `شكراً على فكرتك.\n${'نشتغل عليها. '.repeat(40)}`.trim();
  const { item } = (await owner.put(url, { text, seen: 0 }).expect(200)).body;
  assert.deepEqual([item.reply.text, item.reply.byName, item.reply.version, item.status, item.canReply], [text, 'صاحب المنصة', 1, 'read', true]);
  await settle();
  const body = `اقتراحك: «ضيفوا دفع بالبطاقة»\n\n${text}`;
  assert.deepEqual(await inApp(writer), [['feedback_reply', 'رد على اقتراحك', body, false]]);
  assert.equal(pushed.length, 1);
  assert.ok(eventsTo(writer).some(({ event }) => event === 'notification_new'));
  const [listed] = (await owner.get('/admin/feedback').expect(200)).body.items;
  assert.equal(listed.reply.text, text);
});

test('a correction takes its place without a ring; removed by the writer, it comes as a new one', async () => {
  const owner = await dashboard();
  const { writer, id, url } = await suggestion();
  await owner.put(url, { text: 'الرد الاول', seen: 0 }).expect(200);
  await Notification.updateMany({}, { $set: { read: true } });
  assert.equal((await owner.put(url, { text: 'الرد الأول', seen: 1 }).expect(200)).body.message, 'تعدّل الرد.');
  await settle();
  const list = await inApp(writer);
  assert.equal(list.length, 1);
  assert.match(list[0][2], /الرد الأول$/);
  assert.equal(list[0][3], false);
  assert.equal(pushed.length, 1);
  assert.match((await owner.put(url, { text: 'الرد الأول', seen: 2 }).expect(400)).body.message, /ما تغيّر/);

  await Notification.deleteMany({});
  await owner.put(url, { text: 'نص ثالث', seen: 2 }).expect(200);
  await settle();
  assert.equal((await inApp(writer)).length, 1);
  assert.equal(pushed.length, 2);
  const { reply } = await Feedback.findById(id).lean();
  assert.equal(reply.version, 3);
  assert.ok(reply.firstAt < reply.at);
  await owner.put(url, { text: 'نص رابع', seen: 3 }).expect(200);
  assert.equal((await inApp(writer)).length, 1, 'the new notice is the one that changes now');
});

test('a correction of an answer that newer notices pushed out of his list comes as a new one', async () => {
  const owner = await dashboard();
  const { writer, url } = await suggestion('provider');
  await owner.put(url, { text: 'الرد الأول', seen: 0 }).expect(200);
  await Notification.insertMany(Array.from({ length: 30 }, (_, i) => ({
    userId: writer.id, type: 'new_rating', title: 'تقييم', body: `${i}`, createdAt: new Date(Date.now() + 1000 + i),
  })));
  assert.ok((await inApp(writer)).every(([type]) => type !== 'feedback_reply'));
  await Notification.updateMany({ type: 'new_rating' }, { $set: { createdAt: new Date(Date.now() - 60 * 1000) } });
  await Notification.updateMany({ type: 'feedback_reply' }, { $set: { createdAt: new Date(Date.now() - 120 * 1000) } }, { timestamps: false });
  await owner.put(url, { text: 'الرد الثاني', seen: 1 }).expect(200);
  const replies = (await inApp(writer)).filter(([type]) => type === 'feedback_reply');
  assert.equal(replies.length, 1);
  assert.match(replies[0][2], /الرد الثاني$/);
  assert.equal(await Notification.countDocuments({ type: 'feedback_reply' }), 1);
});

test('two at once, or an old page: one answer, and the page gets what there is', async () => {
  const owner = await dashboard();
  const { writer, url } = await suggestion();
  const both = await Promise.all(['واحد', 'اثنين'].map((text) => owner.put(url, { text, seen: 0 })));
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  const refused = both.find((res) => res.status === 409).body;
  assert.equal(refused.item.reply.version, 1);
  await settle();
  assert.equal((await inApp(writer)).length, 1);
  assert.equal(pushed.length, 1);
});

test('refused: no text, too long, no permission, no suggestion, or a writer who is gone', async () => {
  const owner = await dashboard();
  const { writer, url } = await suggestion();
  await owner.put(url, { text: '  ', seen: 0 }).expect(400);
  await owner.put(url, { text: 'ا'.repeat(1001), seen: 0 }).expect(400);
  await owner.put('/admin/feedback/6b2d66621fd10887877783ff/reply', { text: 'أهلا', seen: 0 }).expect(404);
  const staff = await dashboard(['feedback.view', 'feedback.manage']);
  assert.equal((await staff.put(url, { text: 'أهلا', seen: 0 }).expect(403)).body.requestable, true);
  await (await dashboard(['feedback.reply', 'feedback.view'])).put(url, { text: 'أهلا', seen: 0 }).expect(200);
  await deleteAccount(await User.findById(writer.id), { source: 'users_page' });
  const refused = (await owner.put(url, { text: 'كمان', seen: 1 }).expect(409)).body;
  assert.match(refused.message, /محذوف/);
  assert.equal(refused.item.canReply, false);
});
