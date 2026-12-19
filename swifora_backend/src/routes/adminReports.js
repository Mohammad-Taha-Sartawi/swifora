const mongoose = require('mongoose');
const { sendInternalServerError, sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const { notificationExpiry } = require('../services/notificationWindow');
const router = express.Router();
const Report = require('../models/Report');
const { incidentFile, incidentForStaff, replyPeople, personLabel } = require('../services/reportIncident');
const { adminCan } = require('../services/adminPermissions');
const { CLOSED_REPORT_STATUSES, retentionEnd } = require('../services/dataRetention');
const {
  createUserNotification,
} = require('../services/mobileNotifications');
const { sendSupportMessage } = require('../services/supportMessage');

// A reply opens with the report it answers (the support chat holds them all).
const SOS_CATEGORY = 'طوارئ';
const replyHeading = (reportId) => `بخصوص بلاغك #${reportId}:\n`;

router.get('/:type', async (req, res) => {
  try {
    const filter = { reportType: req.params.type };
    // Hidden «طوارئ» reports: the owner's eyes only.
    if (!req.adminUser?.isOwner) filter.hiddenAt = null;
    const reports = await Report.find(filter)
      .populate('reporterId', 'fullName publicId role')
      .sort({ createdAt: -1 });
    res.json({ reports });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/detail/:id', async (req, res) => {
  try {
    const report = await Report.findOne({ reportId: req.params.id })
      .populate('reporterId', 'fullName publicId role')
      .populate('reportedUserId', 'fullName publicId role');
    if (!report || (report.hiddenAt && !req.adminUser?.isOwner)) return res.json({ error: 'الإبلاغ غير موجود' });
    // The incident file: people, order, what happened when.
    const incident = incidentForStaff(
      await incidentFile(report.toObject()),
      adminCan(req.adminUser, 'drivers.view') || adminCan(req.adminUser, 'users.view'),
    );
    res.json({ report, incident, people: incident.people, order: incident.order });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.post('/reply/:id', async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string'
      ? req.body.text.trim()
      : '';

    const report = await Report.findOne({ reportId: req.params.id });
    if (!report) return res.json({ success: false, message: 'الإبلاغ غير موجود' });
    if (!text || (replyHeading(report.reportId) + text).length > 2000) {
      return res.status(400).json({
        success: false,
        message: `نص الرد مطلوب وبحد أقصى ${2000 - replyHeading(report.reportId).length} حرف`,
      });
    }

    // To whom: people of this report only; without a choice, the reporter
    // (as before).
    const { people, order } = await replyPeople(report);
    const asked = Array.isArray(req.body?.to) ? req.body.to.map(String) : null;
    const recipients = asked
      ? people.filter((p) => asked.includes(p.id))
      : people.filter((p) => p.reporter);
    if (recipients.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'اختار لمين بدك تبعت الرد.',
      });
    }

    report.replies.push({
      sender: 'admin',
      text,
      time: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
      to: recipients.map(personLabel),
    });
    await report.save();

    // Into each one's support chat (the owner, 2026-12-18), where they can
    // answer; the report keeps its copy above. Each line says what it is
    // about: the reporter's report, or the order.
    const io = req.app.get('io');
    for (const person of recipients) {
      const heading = person.reporter
        ? replyHeading(report.reportId)
        : order ? `بخصوص طلبك رقم ${String(order._id).slice(-8).toUpperCase()}:\n` : '';
      await sendSupportMessage({
        io,
        userId: person.id,
        text: heading + text,
        adminUser: req.adminUser,
      });
    }

    res.json({ success: true, report, sentTo: recipients.map(personLabel) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.put('/:id/status', async (req, res) => {
  try {
    const allowedStatuses = [
      'in-review',
      'in-progress',
      'resolved',
      'rejected',
    ];

    if (!allowedStatuses.includes(req.body?.status)) {
      return res.status(400).json({
        success: false,
        message: 'حالة البلاغ غير صالحة',
      });
    }

    const report = await Report.findOne({ reportId: req.params.id });
    if (!report) return res.json({ success: false, message: 'الإبلاغ غير موجود' });
    report.status = req.body.status;
    // A closed report is kept a year from closing; reopened, it stays.
    if (CLOSED_REPORT_STATUSES.includes(report.status)) {
      if (!report.closedAt) {
        report.closedAt = new Date();
        report.expiresAt = retentionEnd(report.closedAt);
      }
    } else {
      report.closedAt = null;
      report.expiresAt = null;
    }
    await report.save();

    const io = req.app.get('io');
    const statusLabel = {
      'in-review': 'قيد المراجعة',
      'in-progress': 'قيد المعالجة',
      resolved: 'تم الحل',
      rejected: 'مرفوض',
    }[report.status] || report.status;

    await createUserNotification({
      io,
      userId: report.reporterId,
      type: 'report_reply',
      title: 'تحديث حالة البلاغ',
      body: `أصبحت حالة بلاغك: ${statusLabel}.`,
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.json({ success: true });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const report = await Report.findOne({ reportId: req.params.id }).select('category').lean();
    if (report?.category === SOS_CATEGORY) {
      await Report.updateOne(
        { _id: report._id },
        { $set: { hiddenAt: new Date(), hiddenBy: mongoose.isValidObjectId(req.adminUser?.id) ? req.adminUser.id : null } },
      );
      return res.json({ success: true, hidden: true });
    }
    await Report.findOneAndDelete({ reportId: req.params.id });
    res.json({ success: true });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// The owner brings a hidden «طوارئ» report back.
router.put('/:id/restore', async (req, res) => {
  try {
    const result = await Report.updateOne(
      { reportId: req.params.id, hiddenAt: { $ne: null } },
      { $set: { hiddenAt: null, hiddenBy: null } },
    );
    if (result.matchedCount !== 1) return res.status(404).json({ error: 'البلاغ غير مخفي أو غير موجود' });
    res.json({ success: true });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
