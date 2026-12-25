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
const { assertMayWrite, sendLockedError } = require('../services/supportLock');
const { sendImage } = require('../services/orderChat');
const supportImages = require('../services/supportImages');
const { wordsOf } = require('../services/readyTexts');
const { CAME_BY, openTeamReport, peopleToChoose, readForm } = require('../services/teamReports');
const { HolderError, hand, handBack, releaseIfGone, staffToChoose } = require('../services/reportHolders');
const { accountNotesRoutes, removeNotesOf } = require('../services/accountNotes');
const { markElsewhere, mayOpen } = require('../services/placeScope');
const { formRefusal } = require('../services/routePlaces');
const { limitOf } = require('../services/staffPlaces');

// Team notes on a report, by its database id (services/accountNotes.js).
router.use(accountNotesRoutes('report'));

// A reply opens with the report it answers (the support chat holds them all).
const replyHeading = (reportId) => `بخصوص بلاغك #${reportId}:\n`;

// ---- Opened by the team (services/teamReports.js) ----

router.get('/find/kinds', async (_req, res) => {
  res.json({ success: true, kinds: await wordsOf('report-kinds'), cameBy: CAME_BY });
});

router.get('/find/people', async (req, res) => {
  try {
    res.json({ success: true, people: await peopleToChoose(req.query.type, req.query.q) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.post('/', supportImages.readPictures, async (req, res) => {
  try {
    const notHis = await formRefusal(req.adminUser, 'teamReport', req.body);
    if (notHis) return res.status(notHis.status).json({ success: false, message: notHis.message, code: notHis.code });
    const { error, status, ...fields } = await readForm(req.body, limitOf(req.adminUser));
    if (error) return res.status(status).json({ success: false, message: error });
    const { report, existing } = await openTeamReport(fields, req.pictures || [], req.adminUser);
    // The staff log knows it by its number.
    req.activityTarget = ['report', report.reportId];
    if (!existing && req.body.mine === '1') {
      // The report is there whatever happens to this.
      await hand(report.reportId, String(req.adminUser.id), { by: req.adminUser }).catch(() => {});
    }
    return res.status(existing ? 200 : 201).json({
      success: true, reportId: report.reportId, message: `انفتح البلاغ ${report.reportId}.`,
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// ---- Who has it (services/reportHolders.js) ----

function sendHolderError(res, err) {
  if (err instanceof HolderError) return res.status(err.status).json({ success: false, message: err.message });
  return sendInternalServerFailure(res, err);
}

// For one report: only those who have its governorate. (A page from before
// that names none: those of all the governorates.)
router.get('/find/staff', async (req, res) => {
  try {
    const reportId = String(req.query.report || '');
    if (!await mayOpen(limitOf(req.adminUser), 'report', reportId)) {
      return res.status(404).json({ success: false, message: 'الإبلاغ غير موجود' });
    }
    return res.json({ success: true, staff: await staffToChoose(reportId) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.put('/:id/holder', async (req, res) => {
  try {
    const report = await hand(req.params.id, req.body?.to, { seen: req.body?.seen, by: req.adminUser });
    res.json({ success: true, message: `صار البلاغ مع ${report.holderName}.` });
  } catch (err) {
    sendHolderError(res, err);
  }
});

router.delete('/:id/holder', async (req, res) => {
  try {
    await handBack(req.params.id, { seen: req.body?.seen, by: req.adminUser });
    res.json({ success: true, message: 'البلاغ صار مش مع حدا.' });
  } catch (err) {
    sendHolderError(res, err);
  }
});

router.post('/:id/holder/mine', async (req, res) => {
  try {
    await hand(req.params.id, String(req.adminUser.id), { by: req.adminUser });
    res.json({ success: true, message: 'صار البلاغ معك.' });
  } catch (err) {
    sendHolderError(res, err);
  }
});

router.delete('/:id/holder/mine', async (req, res) => {
  try {
    await handBack(req.params.id, { by: req.adminUser, mine: true });
    res.json({ success: true, message: 'رجع البلاغ، وصار مش مع حدا.' });
  } catch (err) {
    sendHolderError(res, err);
  }
});

router.get('/:type', async (req, res) => {
  try {
    const reports = await Report.find({ reportType: req.params.type })
      .populate('reporterId', 'fullName publicId role')
      .sort({ createdAt: -1 });
    const rows = reports.map((report) => report.toJSON());
    await markElsewhere(rows.map((report) => report.reporterId));
    res.json({ reports: rows });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

router.get('/detail/:id', async (req, res) => {
  try {
    const found = await Report.findOne({ reportId: req.params.id })
      .populate('reporterId', 'fullName publicId role')
      .populate('reportedUserId', 'fullName publicId role');
    if (!found) return res.json({ error: 'الإبلاغ غير موجود' });
    const report = found.toObject();
    await markElsewhere([report.reporterId]);
    // The incident file: people, order, what happened when.
    const incident = incidentForStaff(
      await incidentFile(report),
      adminCan(req.adminUser, 'drivers.view') || adminCan(req.adminUser, 'users.view'),
    );
    res.json({ report, incident, people: incident.people, order: incident.order });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// A picture sent with a report, or with the team's reply to one.
router.get('/images/:imageId', async (req, res) => {
  try {
    const image = await supportImages.reportPicture(req.params.imageId);
    if (!image) return res.status(404).json({ error: 'الصورة غير موجودة' });
    return sendImage(res, image);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

/** The people ticked: a list, or one alone from a form with a picture. */
function askedRecipients(to) {
  if (Array.isArray(to)) return to.map(String);
  return typeof to === 'string' && to ? [to] : null;
}

router.post('/reply/:id', supportImages.readPicture, async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string'
      ? req.body.text.trim()
      : '';

    const report = await Report.findOne({ reportId: req.params.id });
    if (!report) return res.status(404).json({ success: false, message: 'الإبلاغ غير موجود' });
    if ((!text && !req.picture) || (replyHeading(report.reportId) + text).length > 2000) {
      return res.status(400).json({
        success: false,
        message: `نص الرد مطلوب وبحد أقصى ${2000 - replyHeading(report.reportId).length} حرف`,
      });
    }

    // To whom: people of this report only; without a choice, the reporter
    // (as before).
    const { people, order } = await replyPeople(report);
    const asked = askedRecipients(req.body?.to);
    const recipients = asked
      ? people.filter((p) => asked.includes(p.id))
      : people.filter((p) => p.reporter);
    if (recipients.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'اختار لمين بدك تبعت الرد.',
      });
    }

    // The reply goes into each one's support chat, so not while a colleague
    // answers them there (services/supportLock.js); before anything is saved.
    for (const person of recipients) await assertMayWrite(person.id, req.adminUser);

    // The report keeps its own copy of the picture; the reporter's app may
    // open it when the reply was sent to them.
    const reporter = recipients.find((person) => person.reporter);
    await supportImages.withPicture(req.picture, {
      userId: reporter?.id || null, reportId: report._id, uploadedBy: 'admin', expiresAt: report.expiresAt,
    }, (imageId) => {
      report.replies.push({
        sender: 'admin',
        ...supportImages.pictureFields(imageId, text, 'admin'),
        ...(imageId ? { imageForReporter: Boolean(reporter) } : {}),
        time: new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }),
        to: recipients.map(personLabel),
      });
      return report.save();
    });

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
        text: (heading + text).trim(),
        adminUser: req.adminUser,
        picture: req.picture,
      });
    }

    res.json({ success: true, report, sentTo: recipients.map(personLabel) });
  } catch (err) {
    if (sendLockedError(res, err)) return;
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
    if (!report) return res.status(404).json({ success: false, message: 'الإبلاغ غير موجود' });
    // Already so (two employees at once): nothing new to tell the reporter.
    if (report.status === req.body.status) return res.json({ success: true, status: report.status });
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
    if (!report.closedAt) await releaseIfGone(report.reportId, report.holderId);
    await supportImages.keepReportPicturesUntil(report._id, report.expiresAt);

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
      notice: 'report_status',
      parts: { الحالة: statusLabel },
      expireAt: notificationExpiry(),
    }).catch(() => {});

    res.json({ success: true, status: report.status });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const report = await Report.findOneAndDelete({ reportId: req.params.id });
    if (!report) return res.status(404).json({ success: false, message: 'الإبلاغ غير موجود. حدّث القائمة.' });
    await removeNotesOf('report', [report._id]);
    await supportImages.deleteReportPictures([report._id]);
    res.json({ success: true });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
