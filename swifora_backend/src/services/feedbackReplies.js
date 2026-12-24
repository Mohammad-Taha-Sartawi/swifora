// The team's answer to a suggestion (the owner, 2026-12-24). It reaches the
// writer as a notice in the app, with its whole text (the apps have no list
// of one's own suggestions), and on the phone. One answer: a correction
// takes the place of the first in his notices, without another ring; when
// he removed it, or newer ones pushed it out of his list, it comes as a new one.
const Feedback = require('../models/Feedback');
const Notification = require('../models/Notification');
const User = require('../models/User');
const { createUserNotification, emitUnreadNotificationCount } = require('./mobileNotifications');
const { noticeWords, quotedText } = require('./noticeTexts');
const { visibleNotifications } = require('./notificationWindow');
const { lines } = require('./textParts');

const REPLY_MAX = 1000;
const TYPE = 'feedback_reply';

class ReplyError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Puts [words] in the notice he still sees; false when he sees none, and an unseen one goes. */
async function correctNotice({ io, noticeId, userId, words }) {
  if (!noticeId) return false;
  const shown = (await visibleNotifications(userId)).some((notice) => String(notice._id) === String(noticeId));
  if (!shown) {
    await Notification.deleteOne({ _id: noticeId, userId, type: TYPE });
    return false;
  }
  const { matchedCount } = await Notification.updateOne(
    { _id: noticeId, userId, type: TYPE },
    { $set: { title: words.title, body: words.body, read: false } },
  );
  if (matchedCount) await emitUnreadNotificationCount(io, userId).catch(() => {});
  return matchedCount === 1;
}

/**
 * Answers the suggestion [id], or corrects its answer. [seen]: the version of
 * the answer on the screen, 0 for none.
 */
async function reply(id, { text, seen }, { io, admin, now = new Date() }) {
  const answer = typeof text === 'string' ? lines(text) : '';
  if (!answer) throw new ReplyError('اكتب الرد.');
  if (answer.length > REPLY_MAX) throw new ReplyError(`الرد أطول من ${REPLY_MAX} حرف.`);
  const version = Number.isInteger(seen) && seen > 0 ? seen : 0;

  const item = await Feedback.findById(id).lean();
  if (!item) throw new ReplyError('الاقتراح غير موجود', 404);
  if (!await User.exists({ _id: item.userId, deleted: { $ne: true } })) {
    throw new ReplyError('حساب صاحب الاقتراح محذوف، فما في لمين يوصل الرد.', 409);
  }
  if (version && item.reply?.text === answer) throw new ReplyError('ما تغيّر إشي بالرد.');

  const before = item.reply || null;
  const written = await Feedback.updateOne(
    { _id: id, 'reply.version': version || { $exists: false } },
    {
      $set: {
        reply: {
          text: answer, byId: admin.id, byName: admin.fullName || '', at: now, version: version + 1,
          firstAt: before?.firstAt || now, noticeId: before?.noticeId || null,
        },
        status: 'read',
        ...(item.readAt ? {} : { readAt: now }),
      },
    },
  );
  if (!written.matchedCount) throw new ReplyError('في رد انكتب أو تغيّر قبلك. شوفه وبعدين غيّره إذا لازم.', 409);

  const parts = { الاقتراح: quotedText(item.message), الرد: answer };
  try {
    const corrected = before && await correctNotice({
      io, noticeId: before.noticeId, userId: item.userId, words: await noticeWords(TYPE, parts),
    });
    if (!corrected) {
      const notice = await createUserNotification({ io, userId: item.userId, type: TYPE, notice: TYPE, parts });
      await Feedback.updateOne({ _id: id, 'reply.version': version + 1 }, { $set: { 'reply.noticeId': notice._id } });
    }
  } catch (error) {
    // It did not reach him, so it is not said that it did.
    await Feedback.updateOne({ _id: id, 'reply.version': version + 1 }, before ? { $set: { reply: before } } : { $unset: { reply: 1 } });
    throw error;
  }
}

module.exports = { ReplyError, reply };
