// What the owner decides about an account's way into the dashboard, apart
// from its permissions: the browsers it is signed in on (his own account
// too, but never the browser he is using), a staff member's hours and last
// day, and which alerts reach the account. The owner only.
const { isDeepStrictEqual } = require('node:util');
const express = require('express');
const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const adminDevices = require('../services/adminDevices');
const { alertSettingsChanges, alertSettingsOf, dashboardAlertsOf, parseAlertSettings } = require('../services/staffAlertSettings');
const { applyWorkTime, parseWorkTime, workTimeChanges, workTimeOf } = require('../services/staffWorkTime');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

/** The staff account, or the owner's own; anything else is not found. */
async function accountOf(req) {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  const admin = await Admin.findOne({ _id: req.params.id, deleted: { $ne: true } }).lean();
  return admin && (!admin.isOwner || String(admin._id) === req.adminUser.id) ? admin : null;
}

/** A handler that has the account as its third argument. */
const forAccount = (handler) => async (req, res) => {
  try {
    const admin = await accountOf(req);
    if (!admin) return res.status(404).json({ success: false, message: 'الحساب غير موجود.' });
    return await handler(req, res, admin);
  } catch (error) {
    return sendInternalServerFailure(res, error);
  }
};

const changedMeanwhile = (res) => res.status(409).json({
  success: false, code: 'SETTING_CHANGED', message: 'هالإعداد تغيّر من شاشة ثانية. سكّر الشاشة وافتحها من جديد.',
});
const mine = (req, admin) => String(admin._id) === req.adminUser.id;
const here = (req) => adminDevices.sessionKey(req.sessionID);
/** The browser the owner is on, when the account is his own: it stays in. */
const keepHere = (req, admin) => (mine(req, admin) ? { key: here(req), device: adminDevices.deviceHashOf(req) } : null);

router.get('/:id/devices', forAccount(async (req, res, admin) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ success: true, devices: await adminDevices.signedInNow(admin._id, { here: here(req) }) });
}));

router.delete('/:id/devices/:device', forAccount(async (req, res, admin) => {
  const key = String(req.params.device);
  if (mine(req, admin) && key === here(req)) {
    return res.status(409).json({ success: false, message: 'هاد الجهاز اللي إنت عليه هلأ. إذا بدك تطلع منه اضغط «تسجيل الخروج» من القائمة.' });
  }
  const gone = await adminDevices.signOutDevice(req.app.get('io'), admin._id, key, { keep: keepHere(req, admin) });
  if (!gone) return res.status(409).json({ success: false, code: 'DEVICE_GONE', message: 'هالجهاز طالع من الحساب أصلاً.' });
  return res.json({ success: true, message: `طلّعت جهاز (${gone.name}) من حساب ${admin.fullName}. كلمة السر زي ما هي.` });
}));

router.delete('/:id/devices', forAccount(async (req, res, admin) => {
  const own = mine(req, admin);
  const count = await adminDevices.signOutEverywhere(req.app.get('io'), admin._id, { keep: keepHere(req, admin) });
  return res.json({
    success: true,
    message: own
      ? `طلّعت حسابك من باقي الأجهزة (${count})، وضل هالجهاز. كلمة السر زي ما هي.`
      : `طلّعت حساب ${admin.fullName} من كل الأجهزة (${count}). كلمة السر زي ما هي.`,
  });
}));

router.put('/:id/work-time', forAccount(async (req, res, admin) => {
  if (admin.isOwner) return res.status(409).json({ success: false, message: 'ساعات الدوام للموظفين بس. حسابك إنت مفتوح دايماً.' });
  const before = workTimeOf(admin);
  const input = parseWorkTime(req.body, before);
  if (input.error) return res.status(400).json({ success: false, message: input.error });
  // What the form was opened with: another screen may have changed it.
  if (!isDeepStrictEqual(req.body?.seen, before)) return changedMeanwhile(res);
  const changes = workTimeChanges(before, input.value);
  if (!changes.length) return res.json({ success: true, message: 'ما تغيّر إشي.' });
  const saved = await Admin.findOneAndUpdate(
    { _id: admin._id, workHours: admin.workHours ?? null, lastWorkDay: admin.lastWorkDay ? admin.lastWorkDay : { $in: ['', null] } },
    { $set: input.value },
    { returnDocument: 'after' },
  ).lean();
  if (!saved) return changedMeanwhile(res);
  await applyWorkTime(req.app.get('io'), saved);
  req.activityStory = { changes, details: [] };
  return res.json({ success: true, message: `دوام ${saved.fullName}: ${changes.map(({ label, to }) => `${label}: ${to}`).join('، ')}.` });
}));

const RISKY_MESSAGE = 'هدول التنبيهات بيحكولك إذا السيرفر قرّب يوقف أو النسخة الاحتياطية ما زبطت أو حدا عم يغيّر كلمة سرّك. إذا سكّتهم ممكن يصير إشي منهم وما تعرف. متأكد؟';

router.put('/:id/alerts', forAccount(async (req, res, admin) => {
  const input = parseAlertSettings(admin, req.body);
  if (input.error) return res.status(400).json({ success: false, message: input.error });
  const shown = alertSettingsOf(admin);
  const before = { off: shown.kinds.filter((kind) => !kind.on).map((kind) => kind.kind), quietHours: shown.quietHours };
  if (!isDeepStrictEqual(req.body?.seen, before)) return changedMeanwhile(res);
  if (input.risky && req.body?.sure !== true) return res.status(409).json({ success: false, code: 'SURE', message: RISKY_MESSAGE });
  const changes = alertSettingsChanges(admin, input.value);
  if (!changes.length) return res.json({ success: true, message: 'ما تغيّر إشي.' });
  const saved = await Admin.findOneAndUpdate(
    {
      _id: admin._id,
      ...(admin.alertsOff?.length ? { alertsOff: admin.alertsOff } : { 'alertsOff.0': { $exists: false } }),
      quietHours: admin.quietHours ?? null,
    },
    { $set: input.value },
    { returnDocument: 'after' },
  ).lean();
  if (!saved) return changedMeanwhile(res);
  req.app.get('io')?.to(`admin:${admin._id}`).emit('admin_alert_wishes', dashboardAlertsOf(saved));
  req.activityStory = { changes, details: [] };
  return res.json({ success: true, message: `تنبيهات ${saved.fullName}: ${changes.map(({ label, to }) => `${label}: ${to}`).join('، ')}.` });
}));

module.exports = router;
