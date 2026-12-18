const { sendInternalServerError, sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const { notificationExpiry } = require('../services/notificationWindow');
const router = express.Router();
const Report = require('../models/Report');
const { incidentFile, replyPeople, personLabel } = require('../services/reportIncident');
const { CLOSED_REPORT_STATUSES, retentionEnd } = require('../services/dataRetention');
const {
  createUserNotification,
} = require('../services/mobileNotifications');

router.get('/:type', async (req, res) => {
  try {
    const reports = await Report.find({ reportType: req.params.type })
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
    if (!report) return res.json({ error: 'الإبلاغ غير موجود' });
    // The incident file: people, order, what happened when.
    const incident = await incidentFile(report.toObject());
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

    if (!text || text.length > 2000) {
      return res.status(400).json({
        success: false,
        message: 'نص الرد مطلوب وبحد أقصى 2000 حرف',
      });
    }

    const report = await Report.findOne({ reportId: req.params.id });
    if (!report) return res.json({ success: false, message: 'الإبلاغ غير موجود' });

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

    const io = req.app.get('io');
    for (const person of recipients) {
      await createUserNotification({
        io,
        userId: person.id,
        orderId: order?._id || null,
        type: 'report_reply',
        title: person.reporter
          ? 'رد فريق سويفورا على بلاغك'
          : order ? 'رسالة من فريق سويفورا عن طلبك' : 'رسالة من فريق سويفورا',
        body: text,
        expireAt: notificationExpiry(),
      }).catch(() => {});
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
    await Report.findOneAndDelete({ reportId: req.params.id });
    res.json({ success: true });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
