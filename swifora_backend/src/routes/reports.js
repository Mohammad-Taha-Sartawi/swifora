const { sendInternalServerError } = require('../security/errorResponse');
const { alertAdmins } = require('../services/adminAlerts');
const express = require('express');
const mongoose = require('mongoose');
const Report = require('../models/Report');
const User = require('../models/User');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const { readPicture, withPicture } = require('../services/supportImages');
const { forReporter } = require('../services/teamReports');
const { ReportContextError, hasReportContext, resolveReportContext } = require('../services/reportContext');
const {
  reportCreateLimiter,
  reportCreateIpLimiter,
} = require('../security/actionRateLimit');

const router = express.Router();
router.use(auth, requireRole('customer', 'provider', 'store'));

router.post('/', reportCreateLimiter, reportCreateIpLimiter, readPicture, async (req, res) => {
  try {
    const reportedPublicId =
      typeof req.body?.reportedPublicId === 'string'
        ? req.body.reportedPublicId.trim()
        : '';
    const content =
      typeof req.body?.content === 'string'
        ? req.body.content.trim()
        : '';
    const reportType = req.body?.reportType;

    // From an order, a store's page or an item: the server finds who it
    // is about (services/reportContext.js); else by the typed ID.
    const fromContext = hasReportContext(req.body);
    if ((!reportedPublicId && !fromContext) || !content) {
      return res.status(400).json({ error: 'ID ووصف المشكلة مطلوبان' });
    }

    if (reportedPublicId.length > 50 || content.length > 2000) {
      return res.status(400).json({
        error: 'المحتوى أطول من الحد المسموح.',
        code: 'REPORT_TOO_LONG',
      });
    }

    // About a driver (the default), a customer ('user') or a store.
    const normalizedReportType =
      reportType === 'user' || reportType === 'store' ? reportType : 'driver';
    const targetRole = { driver: 'provider', user: 'customer', store: 'store' }[normalizedReportType];
    let context = {};
    if (fromContext) {
      try {
        context = await resolveReportContext(req.userId, normalizedReportType, req.body);
      } catch (err) {
        if (err instanceof ReportContextError) return res.status(err.status).json({ error: err.message });
        throw err;
      }
    }
    const target = await User.findOne({
      ...(fromContext ? { _id: context.targetUserId } : { publicId: reportedPublicId }),
      role: targetRole,
      deleted: { $ne: true },
    }).select('_id publicId').lean();

    if (!target) {
      return res.status(400).json({
        error: 'لا يوجد حساب مطابق لهذا المعرف.',
      });
    }

    const reportId = `RPT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const _id = new mongoose.Types.ObjectId();
    const report = await withPicture(req.picture, {
      userId: req.userId, reportId: _id, uploadedBy: 'user',
    }, (imageId) => Report.create({
      _id,
      reportId,
      reportType: normalizedReportType,
      reporterId: req.userId,
      reporter: req.userId,
      reportedPublicId: target.publicId || reportedPublicId,
      reportedUserId: target._id,
      orderId: context.orderId || null,
      storeOrderId: context.storeOrderId || null,
      itemId: context.itemId || null,
      itemName: context.itemName || '',
      category: { driver: 'الابلاغ عن سائق', user: 'الابلاغ عن زبون', store: 'الابلاغ عن متجر' }[normalizedReportType],
      content,
      imageId,
    }));
    alertAdmins(`${normalizedReportType}-report`, [['account', target._id]]);

    res.status(201).json({ success: true, report });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

/**
 * A team reply as the reporter's app gets it: the picture of a reply that
 * went only to the others stays with them.
 */
function replyForReporter({ imageForReporter, ...reply }) {
  if (!reply.imageId || imageForReporter) return reply;
  const { imageId, ...rest } = reply;
  return { ...rest, text: reply.caption || 'صورة' };
}

router.get('/my', async (req, res) => {
  try {
    const reports = await Report.find({ reporterId: req.userId })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();
    res.json(reports.map((report) => ({
      ...forReporter(report),
      replies: (report.replies || []).map(replyForReporter),
    })));
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

module.exports = router;
