const { sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const User = require('../models/User');
const BroadcastMessage = require('../models/BroadcastMessage');
const { broadcastPicture, keepPicture } = require('../middleware/broadcastPicture');
const { deleteAdImageByUrl } = require('../services/adImageStorage');
const {
  BROADCAST_AUDIENCES,
  broadcastCounts,
  placesText,
  placesToChoose,
  wantedPlaces,
} = require('../services/broadcastAudience');
const { storesToOpen, wantedButton } = require('../services/broadcastButton');
const { canChange, changeText, deliver, withdraw } = require('../services/broadcastDelivery');
const { notReadYet, readsOf } = require('../services/broadcastReads');
const schedule = require('../services/broadcastSchedule');
const { groupName, readForm, readText, sendToGroup } = require('../services/broadcastSending');
const { formatDateTime } = require('../services/displayTime');
const { pageRequest, pageInfo } = require('../services/listPage');
const { PlaceError } = require('../services/placeChanges');
const { formRefusal } = require('../services/routePlaces');

const refuse = (res, status, message, code) => {
  res.status(status).json({ success: false, ...(code ? { code } : {}), message });
  return null;
};

/** Answers a place that was refused in its own words. */
function failed(res, err) {
  if (err instanceof PlaceError) return res.status(err.status).json({ success: false, message: err.message });
  return sendInternalServerFailure(res, err);
}

/** The form of a message to a group, checked: the fields, or null after refusing it. */
async function formOf(req, res) {
  // Only these audiences exist; anything else must not fall through to
  // "customers".
  if (!BROADCAST_AUDIENCES[req.params.target]) return refuse(res, 400, 'جهة الإرسال غير صالحة');
  // A staff member of some governorates writes to one of them.
  const notHis = await formRefusal(req.adminUser, 'groupMessage', req.body);
  if (notHis) return refuse(res, notHis.status, notHis.message, notHis.code);
  const form = await readForm(req.body || {}, req.params.target);
  if (form.error) return refuse(res, form.status, form.error);
  return { ...form, target: req.params.target, image: req.picture || '' };
}

router.post('/:target', broadcastPicture, async (req, res) => {
  try {
    const form = await formOf(req, res);
    if (!form) return undefined;
    const group = await groupName(form);
    keepPicture(req);
    const { count, message, gone } = await sendToGroup(req.app.get('io'), form);
    if (count === 0) {
      deleteAdImageByUrl(form.image);
      return refuse(res, 409, `ما في ولا ${group} حالياً، فما انبعتت الرسالة.`, 'NO_RECIPIENTS');
    }
    if (gone) return refuse(res, 409, 'الرسالة انسحبت وهي بتنبعت، فما ضلّت عند حدا.', 'WITHDRAWN');

    return res.json({
      success: true,
      message: `تم إرسال الرسالة بنجاح إلى ${count} ${group}`,
      audience: form.audience,
      title: form.title,
      count,
      sentAt: new Date().toISOString(),
      archiveId: message._id.toString(),
    });
  } catch (err) {
    return failed(res, err);
  }
});

// ---- a message with a day and a time (services/broadcastSchedule.js) ----

/** The form of a message for later: the fields with sendAt, or null after refusing it. */
async function laterForm(req, res) {
  const form = await formOf(req, res);
  if (!form) return null;
  const { sendAt, error } = schedule.wantedMoment(req.body.sendAt);
  return error ? refuse(res, 400, error) : { ...form, sendAt };
}

const sender = (req) => ({ admin: req.adminUser, run: req.staffRun });
const CHANGED = ['الرسالة تغيّرت أو انبعتت بهالوقت. شوف القائمة.', 'CHANGED'];

router.post('/:target/scheduled', broadcastPicture, async (req, res) => {
  try {
    const form = await laterForm(req, res);
    if (!form) return undefined;
    const message = await schedule.schedule(form, sender(req));
    keepPicture(req);
    return res.status(201).json({
      success: true,
      id: String(message._id),
      message: `انحفظت، وبتنبعت لحالها ${formatDateTime(form.sendAt, req.adminUser?.timeFormat)}.`,
    });
  } catch (err) {
    return failed(res, err);
  }
});

const isId = (value) => mongoose.isValidObjectId(value);

router.put('/:target/scheduled/:id', broadcastPicture, async (req, res) => {
  try {
    if (!isId(req.params.id)) return refuse(res, 404, 'الرسالة مش موجودة. حدّث الصفحة.', 'NOT_FOUND');
    const form = await laterForm(req, res);
    if (!form) return undefined;
    const seen = Number(req.body.seen ?? NaN);
    if (!Number.isInteger(seen)) return refuse(res, 409, ...CHANGED);
    const { image, ...fields } = form;
    // Without a new picture it keeps the one it has, unless it is taken off.
    const newPicture = Boolean(image) || wantsNoPicture(req.body);
    const before = await schedule.reschedule(
      { id: req.params.id, target: req.params.target, seen },
      newPicture ? form : fields,
      sender(req),
    );
    if (!before) return refuse(res, 409, ...CHANGED);
    keepPicture(req);
    if (newPicture && before.image) await deleteAdImageByUrl(before.image);
    return res.json({ success: true, message: `انحفظ التعديل، وبتنبعت ${formatDateTime(form.sendAt, req.adminUser?.timeFormat)}.` });
  } catch (err) {
    return failed(res, err);
  }
});

router.post('/:target/scheduled/:id/cancel', async (req, res) => {
  try {
    const { id, target } = req.params;
    if (!isId(id) || !await schedule.cancel({ id, target })) return refuse(res, 409, ...CHANGED);
    return res.json({ success: true, message: 'انلغت، وما رح تنبعت.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// «تمام، شفتها» on one that was not sent: the owner's.
router.post('/:target/scheduled/:id/seen', async (req, res) => {
  try {
    if (!isId(req.params.id) || !await schedule.markSeen(req.params.id)) return refuse(res, 409, ...CHANGED);
    return res.json({ success: true });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/scheduled/:target', async (req, res) => {
  try {
    if (!BROADCAST_AUDIENCES[req.params.target]) return res.status(400).json({ error: 'Invalid broadcast target' });
    return res.json({ messages: await schedule.listed(req.params.target) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// The stores the button of a message can open.
router.get('/stores', async (req, res) => {
  try {
    res.json({ stores: await storesToOpen() });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

const wantsNoPicture = (body) => body?.removePicture === true || body?.removePicture === 'true';

/** A sent message as the address names it, or null. */
const sentMessage = ({ target, id }) => (BROADCAST_AUDIENCES[target] && isId(id)
  ? BroadcastMessage.findOne({ _id: id, target, recipientId: null }).lean()
  : null);

// Who did not read it yet, by name, with a search.
router.get('/:target/messages/:id/unread', async (req, res) => {
  try {
    const message = await sentMessage(req.params);
    if (!message) return refuse(res, 404, 'الرسالة مش موجودة. حدّث الصفحة.', 'NOT_FOUND');
    if (!message.readsCounted) return refuse(res, 409, 'هالرسالة انبعتت قبل ما نصير نعدّ مين قرأ.', 'NOT_COUNTED');
    return res.json(await notReadYet(message, req.query));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

/** The group message a button was pressed on, or null after refusing it. */
async function changeable(req, res) {
  const message = await sentMessage(req.params);
  if (!message) return refuse(res, 404, 'الرسالة مش موجودة. حدّث الصفحة.', 'NOT_FOUND');
  if (!message.withdrawnAt && !canChange(message)) {
    return refuse(res, 409, 'هالرسالة راحت من التطبيقات لحالها (بتضل 72 ساعة)، أو انبعتت قبل ما ينزل هالزر، فما بتتغيّر.', 'TOO_OLD');
  }
  return message;
}

const staffName = (req) => String(req.adminUser?.fullName || '');

/** What a change says of the picture and the button; a form without them leaves them. */
async function pictureAndButton(req) {
  const extra = {};
  if (req.picture || wantsNoPicture(req.body)) extra.image = req.picture || '';
  if (req.body.link === undefined && req.body.buttonLabel === undefined) return extra;
  const button = await wantedButton(req.body, req.params.target);
  return button.error ? button : { ...extra, ...button };
}

// «عدّل النص»: inside the app for everyone who got it. No new push, and one
// who read it is not told again.
router.put('/:target/messages/:id', broadcastPicture, async (req, res) => {
  try {
    const text = readText(req.body);
    if (text.error) return refuse(res, 400, text.error);
    const message = await changeable(req, res);
    if (!message) return undefined;
    if (message.withdrawnAt) return refuse(res, 409, 'الرسالة انسحبت، فما بتتعدّل.', 'WITHDRAWN');
    const extra = await pictureAndButton(req);
    if (extra.error) return refuse(res, 400, extra.error);
    const wanted = { title: text.title, body: text.body, ...extra };
    if (Object.entries(wanted).every(([field, value]) => value === (message[field] || ''))) {
      return refuse(res, 400, 'ما غيّرت إشي بالنص.');
    }
    // A form with a picture sends every field as text.
    const seen = Number(req.body.seen ?? NaN);
    const changed = Number.isInteger(seen) && await changeText(message, { ...text, extra, seen, byName: staffName(req) });
    if (!changed) return refuse(res, 409, 'الرسالة تغيّرت من شاشة ثانية. حدّث الصفحة وشوفها.', 'CHANGED');
    keepPicture(req);
    if (extra.image !== undefined && message.image) await deleteAdImageByUrl(message.image);
    return res.json({ success: true, message: 'تعدّل النص عند كل اللي وصلتهم.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// «اسحب الرسالة»: gone from the apps. The phone's own notice that already
// arrived stays on the phone; the dashboard says so before.
router.post('/:target/messages/:id/withdraw', async (req, res) => {
  try {
    const message = await changeable(req, res);
    if (!message) return undefined;
    const removed = await withdraw(message, { io: req.app.get('io'), byName: staffName(req) });
    if (removed === null) {
      return res.status(409).json({ success: false, code: 'WITHDRAWN', message: 'الرسالة انسحبت من قبل.' });
    }
    return res.json({ success: true, removed, message: 'انسحبت الرسالة من التطبيق عند كل اللي وصلتهم.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// One account (owner 2026-12-16): from the account's page, the same message
// as «رسالة لكل ...», to this account only; its app shows it the same way.
router.post('/:target/to/:userId', async (req, res) => {
  try {
    const audience = BROADCAST_AUDIENCES[req.params.target];
    if (!audience) {
      return res.status(400).json({ success: false, message: 'جهة الإرسال غير صالحة' });
    }
    if (!mongoose.isValidObjectId(req.params.userId)) {
      return res.status(400).json({ success: false, message: 'الحساب غير صالح' });
    }
    const message = readText(req.body);
    if (message.error) return refuse(res, message.status, message.error);

    const user = await User.findOne({ _id: req.params.userId, role: audience.role, deleted: { $ne: true } })
      .select('_id status fullName')
      .lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'الحساب غير موجود' });
    }
    // As a message to everyone: an account frozen from the dashboard cannot
    // open the app.
    if (user.status !== 'active') {
      return res.status(409).json({
        success: false,
        code: 'ACCOUNT_NOT_ACTIVE',
        message: 'الحساب غير مفعّل، فلن تصله الرسالة.',
      });
    }

    const archiveEntry = await BroadcastMessage.create({
      target: req.params.target,
      recipientId: user._id,
      title: message.title,
      body: message.body,
      recipientCount: 1,
      textVersion: 1,
    });
    await deliver(req.app.get('io'), [user], archiveEntry);

    res.json({
      success: true,
      message: `تم إرسال الرسالة إلى ${user.fullName || audience.label}`,
      title: message.title,
      count: 1,
      sentAt: archiveEntry.sentAt,
      archiveId: archiveEntry._id.toString(),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// What was sent to this account alone, newest first (its page).
router.get('/to/:userId', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.userId)) {
      return res.status(400).json({ error: 'الحساب غير صالح' });
    }
    const filter = { recipientId: req.params.userId };
    const paging = pageRequest(req.query);
    const [messages, total] = await Promise.all([
      BroadcastMessage.find(filter)
        .sort({ sentAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .lean(),
      BroadcastMessage.countDocuments(filter),
    ]);
    res.json({
      messages: messages.map((message) => ({
        _id: message._id.toString(),
        title: message.title,
        body: message.body,
        sentAt: message.sentAt,
      })),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// The governorates and their places, for «وين؟» in the forms: names only.
router.get('/places', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ governorates: await placesToChoose() });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// How many each choice reaches, shown on the choices before sending.
router.get('/counts/:target', async (req, res) => {
  try {
    if (!BROADCAST_AUDIENCES[req.params.target]) return res.status(400).json({ error: 'Invalid broadcast target' });
    // ?governorate=…&area=…&area=…: in that place only.
    const place = await wantedPlaces({ governorate: req.query.governorate, areas: [req.query.area ?? []].flat() });
    res.json(await broadcastCounts(req.params.target, place));
  } catch (err) {
    failed(res, err);
  }
});

router.get('/archive/:target', async (req, res) => {
  try {
    const target = req.params.target;
    if (!BROADCAST_AUDIENCES[target]) {
      return res.status(400).json({ error: 'Invalid broadcast target' });
    }

    const since = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    // Messages to everyone only; one account's are on its page.
    const filter = {
      target,
      recipientId: null,
      sentAt: { $gte: since },
    };
    const paging = pageRequest(req.query);
    const [messages, total] = await Promise.all([
      BroadcastMessage.find(filter)
        .sort({ sentAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .lean(),
      BroadcastMessage.countDocuments(filter),
    ]);
    const reads = await readsOf(messages);

    res.json({
      messages: await Promise.all(messages.map(async (message) => ({
        _id: message._id.toString(),
        reads: reads.get(String(message._id)),
        image: message.image || '',
        link: message.link || '',
        buttonLabel: message.buttonLabel || '',
        title: message.title,
        body: message.body,
        audience: message.audience || 'all',
        where: await placesText(message),
        recipientCount: message.recipientCount || 0,
        sentAt: message.sentAt,
        canChange: canChange(message),
        version: message.textVersion || 0,
        editedAt: message.editedAt || null,
        editedByName: message.editedByName || '',
        withdrawnAt: message.withdrawnAt || null,
        withdrawnByName: message.withdrawnByName || '',
      }))),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
