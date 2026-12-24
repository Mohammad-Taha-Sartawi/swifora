const { sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const User = require('../models/User');
const BroadcastMessage = require('../models/BroadcastMessage');
const {
  BROADCAST_AUDIENCES,
  BROADCAST_GROUPS,
  accountsIn,
  broadcastCounts,
  placesText,
  placesToChoose,
  wantedPlaces,
} = require('../services/broadcastAudience');
const { canChange, changeText, deliver, withdraw } = require('../services/broadcastDelivery');
const { pageRequest, pageInfo } = require('../services/listPage');
const { PlaceError } = require('../services/placeChanges');

/** The title and text sent, or the answer refusing them. */
function readMessage(reqBody) {
  const { title, body } = reqBody || {};
  if (!title || !body) {
    return { status: 200, refusal: { success: false, message: 'الرجاء إدخال عنوان ونص للرسالة' } };
  }
  if (
    typeof title !== 'string'
    || typeof body !== 'string'
    || title.trim().length === 0
    || body.trim().length === 0
    || title.trim().length > 150
    || body.trim().length > 2000
  ) {
    return {
      status: 400,
      refusal: { success: false, message: 'عنوان الرسالة أو نصها أطول من الحد المسموح' },
    };
  }
  return { title: title.trim(), body: body.trim() };
}

/** Answers a place that was refused in its own words. */
function failed(res, err) {
  if (err instanceof PlaceError) return res.status(err.status).json({ success: false, message: err.message });
  return sendInternalServerFailure(res, err);
}

router.post('/:target', async (req, res) => {
  try {
    // Only these audiences exist; anything else must not fall through to
    // "customers".
    if (!BROADCAST_AUDIENCES[req.params.target]) {
      return res.status(400).json({ success: false, message: 'جهة الإرسال غير صالحة' });
    }

    const message = readMessage(req.body);
    if (message.refusal) return res.status(message.status).json(message.refusal);
    const { title: normalizedTitle, body: normalizedBody } = message;

    const { label } = BROADCAST_AUDIENCES[req.params.target];
    const audience = req.body?.audience === undefined || req.body?.audience === '' ? 'all' : req.body.audience;
    if (typeof audience !== 'string' || !Object.hasOwn(BROADCAST_GROUPS, audience)) {
      return res.status(400).json({ success: false, message: 'اختر لمين الرسالة: الكل، الموثّقين، أو غير الموثّقين.' });
    }

    // Where: everywhere unless a governorate was chosen (2026-12-24).
    const place = await wantedPlaces(req.body);
    const where = await placesText(place);
    const users = await accountsIn(req.params.target, audience, place);
    if (users.length === 0) {
      return res.status(409).json({
        success: false,
        code: 'NO_RECIPIENTS',
        message: `ما في ولا ${label} ${BROADCAST_GROUPS[audience].label}`.trim() + `${where ? ` في ${where}` : ''} حالياً، فما انبعتت الرسالة.`,
      });
    }

    const archiveEntry = await BroadcastMessage.create({
      target: req.params.target,
      audience,
      ...place,
      title: normalizedTitle,
      body: normalizedBody,
      recipientCount: users.length,
      textVersion: 1,
    });

    const reachedAll = await deliver(req.app.get('io'), users, archiveEntry);
    if (!reachedAll) {
      return res.status(409).json({
        success: false,
        code: 'WITHDRAWN',
        message: 'الرسالة انسحبت وهي بتنبعت، فما ضلّت عند حدا.',
      });
    }

    res.json({
      success: true,
      message: `تم إرسال الرسالة بنجاح إلى ${users.length} ${label}${BROADCAST_GROUPS[audience].label ? ` ${BROADCAST_GROUPS[audience].label}` : ''}${where ? ` في ${where}` : ''}`,
      audience,
      title: normalizedTitle,
      count: users.length,
      sentAt: new Date().toISOString(),
      archiveId: archiveEntry._id.toString(),
    });
  } catch (err) {
    failed(res, err);
  }
});

/** The group message a button was pressed on, or null after refusing it. */
async function changeable(req, res) {
  const refuse = (status, code, message) => {
    res.status(status).json({ success: false, code, message });
    return null;
  };
  const { target, id } = req.params;
  const message = BROADCAST_AUDIENCES[target] && mongoose.isValidObjectId(id)
    ? await BroadcastMessage.findOne({ _id: id, target, recipientId: null }).lean()
    : null;
  if (!message) return refuse(404, 'NOT_FOUND', 'الرسالة مش موجودة. حدّث الصفحة.');
  if (!message.withdrawnAt && !canChange(message)) {
    return refuse(409, 'TOO_OLD', 'هالرسالة راحت من التطبيقات لحالها (بتضل 72 ساعة)، أو انبعتت قبل ما ينزل هالزر، فما بتتغيّر.');
  }
  return message;
}

const staffName = (req) => String(req.adminUser?.fullName || '');

// «عدّل النص»: inside the app for everyone who got it. No new push, and one
// who read it is not told again.
router.put('/:target/messages/:id', async (req, res) => {
  try {
    const text = readMessage(req.body);
    if (text.refusal) return res.status(400).json(text.refusal);
    const message = await changeable(req, res);
    if (!message) return undefined;
    if (message.withdrawnAt) {
      return res.status(409).json({ success: false, code: 'WITHDRAWN', message: 'الرسالة انسحبت، فما بتتعدّل.' });
    }
    if (text.title === message.title && text.body === message.body) {
      return res.status(400).json({ success: false, message: 'ما غيّرت إشي بالنص.' });
    }
    const seen = req.body.seen;
    const changed = Number.isInteger(seen) && await changeText(message, { ...text, seen, byName: staffName(req) });
    if (!changed) {
      return res.status(409).json({ success: false, code: 'CHANGED', message: 'الرسالة تغيّرت من شاشة ثانية. حدّث الصفحة وشوفها.' });
    }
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
    const message = readMessage(req.body);
    if (message.refusal) return res.status(message.status).json(message.refusal);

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

    res.json({
      messages: await Promise.all(messages.map(async (message) => ({
        _id: message._id.toString(),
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
