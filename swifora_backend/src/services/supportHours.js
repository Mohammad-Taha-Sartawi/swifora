// The hours support answers (the owner, 2026-12-24), and the message that
// goes by itself to whoever writes outside them: once in each closed period.
// Off until the owner turns it on. Set in the dashboard: «الدعم» ← «دوام
// الدعم» (routes/adminMoneySettings.js, js/money-settings.js).
//
// The message is a line of the team's side with its own kind ('auto'), not
// an answer: the person's line stays unread, nobody takes or frees the
// conversation, it is not closed, and nobody on the team is told.
const ChatMessage = require('../models/ChatMessage');
const ContactRequest = require('../models/ContactRequest');
const SupportAutoReply = require('../models/SupportAutoReply');
const { contactConversationId } = require('./contactRequest');
const { isoDay, palestineMoment } = require('./displayTime');
const { ownerValue } = require('./ownerSettings');
const { isWithinHours, normalizeHours } = require('./storeHours');
const { showToSupport } = require('./supportMessage');

const KEY = 'supportHours';
const TEXT_MAX = 600;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_MS = 30 * DAY_MS;
// The shape of services/storeHours.js: Saturday first.
const WEEKDAYS = ['السبت', 'الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];

const DEFAULT = Object.freeze({
  enabled: false,
  hours: WEEKDAYS.map(() => [{ from: '09:00', to: '22:00' }]),
  text: 'وصلتنا رسالتك، شكراً لك. الدعم خارج ساعات الدوام الآن، وسنرد عليك هنا عند بدء الدوام.',
  textEn: 'We got your message, thank you. Support is closed right now; we will answer you here as soon as we are back.',
});

function cleanText(value) {
  return typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
}

/** What the owner typed: { value } or { error }. */
function parse(body = {}) {
  if (typeof body?.enabled !== 'boolean') return { error: 'اختر: الدوام شغّال أو مطفي.' };
  const checked = normalizeHours(body.hours ?? null);
  if (checked.error) return { error: checked.error };
  const hours = checked.hours || WEEKDAYS.map(() => []);
  if (body.enabled && hours.every((day) => day.length === 0)) {
    return { error: 'اكتب الدوام ليوم واحد على الأقل، أو طفّي الدوام.' };
  }
  const text = cleanText(body.text);
  const textEn = cleanText(body.textEn);
  if (!text) return { error: 'اكتب نص الرسالة التلقائية.' };
  if (text.length > TEXT_MAX || textEn.length > TEXT_MAX) return { error: `نص الرسالة ${TEXT_MAX} حرف كحد أقصى.` };
  return { value: { enabled: body.enabled, hours, text, textEn } };
}

const dayText = (ranges) => (ranges.length ? ranges.map(({ from, to }) => `${from}-${to}`).join(' و') : 'مسكّر');

function changes(before, after) {
  const rows = [
    ['دوام الدعم', before.enabled ? 'شغّال' : 'مطفي', after.enabled ? 'شغّال' : 'مطفي'],
    ...WEEKDAYS.map((name, day) => [name, dayText(before.hours[day]), dayText(after.hours[day])]),
    ['نص الرسالة', before.text, after.text],
    ['النص الإنجليزي', before.textEn || 'فاضي', after.textEn || 'فاضي'],
  ];
  return rows.filter(([, from, to]) => from !== to).map(([label, from, to]) => ({ label, from, to }));
}

/**
 * When the closed period [now] is in began (the end of the last open range
 * before it, on the clock in Palestine), or null while support is open.
 */
function closedSince(hours, now = new Date()) {
  if (isWithinHours(hours, now)) return null;
  // The calendar days in Palestine, as UTC midnights: only counted with.
  const today = Date.parse(`${isoDay(now)}T00:00:00Z`);
  const weekday = (new Date(today).getUTCDay() + 1) % 7;
  let latest = null;
  // A range that began up to a week and a day ago may be the last one.
  for (let ago = 0; ago <= 8; ago += 1) {
    for (const { from, to } of hours[(weekday - ago + 14) % 7]) {
      const endsOn = today - (ago - (to < from ? 1 : 0)) * DAY_MS;
      const end = palestineMoment(`${new Date(endsOn).toISOString().slice(0, 10)}T${to}`);
      if (end && end <= now && (!latest || end > latest)) latest = end;
    }
  }
  return latest;
}

/** The first to ask in this closed period: true for one caller only. */
async function takeTurn(key, since, now) {
  try {
    await SupportAutoReply.updateOne(
      { _id: key, toldAt: { $lt: since } },
      { $set: { toldAt: now, expireAt: new Date(now.getTime() + KEEP_MS) } },
      { upsert: true },
    );
    return true;
  } catch (error) {
    // Told in this period already: its row is there, and is not older.
    if (error?.code === 11000) return false;
    throw error;
  }
}

/** The message, when support is closed now and [key] did not get it yet; else ''. */
async function textFor(key, now) {
  const setting = await ownerValue(KEY);
  if (!setting?.enabled) return '';
  const since = closedSince(setting.hours, now);
  if (!since || !await takeTurn(key, since, now)) return '';
  return setting.textEn ? `${setting.text}\n\n${setting.textEn}` : setting.text;
}

/**
 * After a signed-in person wrote to support. A «حساب عرض» gets nothing: it
 * is closed on itself. No push either: the person is in the chat, where the
 * line shows at once.
 */
async function answerOutsideHours({ io, user, now = new Date() }) {
  if (user.demoKitId) return;
  const userId = String(user._id);
  const text = await textFor(userId, now);
  if (!text) return;
  const line = await ChatMessage.create({ userId, sender: 'admin', kind: 'auto', text });
  io?.to(`user:${userId}`).emit('support_reply', {
    _id: line._id, userId, sender: 'admin', kind: 'auto', text, createdAt: line.createdAt,
  });
  showToSupport(io, userId, line);
}

/** After a guest wrote (no account): the same line, in the conversation their app reads. */
async function answerGuestOutsideHours({ io, contactId, now = new Date() }) {
  const key = contactConversationId(contactId);
  const text = await textFor(key, now);
  if (!text) return;
  const contact = await ContactRequest.findByIdAndUpdate(
    contactId,
    { $push: { messages: { sender: 'admin', kind: 'auto', text } } },
    { returnDocument: 'after' },
  ).select('messages').lean();
  const line = contact?.messages.at(-1);
  if (line) showToSupport(io, key, line);
}

/** A guest conversation's last line that somebody wrote (the first message is apart). */
function lastWrittenLine(messages) {
  return (messages || []).filter((message) => message.kind !== 'auto').at(-1);
}

module.exports = {
  DEFAULT,
  KEY,
  answerGuestOutsideHours,
  answerOutsideHours,
  changes,
  closedSince,
  lastWrittenLine,
  parse,
};
