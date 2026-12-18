const { sendInternalServerError, sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const { notificationExpiry } = require('../services/notificationWindow');
const router = express.Router();
const Report = require('../models/Report');
const { CLOSED_REPORT_STATUSES, retentionEnd } = require('../services/dataRetention');
const {
  createUserNotification,
} = require('../services/mobileNotifications');
const { sendSupportMessage } = require('../services/supportMessage');

// A reply opens with the report it answers (the support chat holds them all).
const replyHeading = (reportId) => `بخصوص بلاغك #${reportId}:\n`;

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
    const report = await Report.findOne({ reportId: req.params.id });
    if (!report) return res.json({ error: 'الإبلاغ غير موجود' });
    res.json({ report });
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
    const message = replyHeading(report.reportId) + text;
    if (!text || message.length > 2000) {
      return res.status(400).json({
        success: false,
        message: `نص الرد مطلوب وبحد أقصى ${2000 - replyHeading(report.reportId).length} حرف`,
      });
    }
    report.replies.push({
      sender: 'admin',
      text,
      time: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' })
    });
    await report.save();

    // Into the reporter's support chat (the owner, 2026-12-18), where they
    // can answer; the report keeps its copy above.
    await sendSupportMessage({
      io: req.app.get('io'),
      userId: report.reporterId,
      text: message,
      adminUser: req.adminUser,
    });

    res.json({ success: true, report });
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
