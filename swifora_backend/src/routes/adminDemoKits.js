// «حساب عرض» in the dashboard (the owner, 2026-12-18): make one, stop it,
// start it again, give it more days or a new password. Owner only
// (services/adminPermissions.js). See services/demoKits.js.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const demoKits = require('../services/demoKits');

const router = express.Router();

function adminOf(req) {
  return { id: req.adminUser?.id, name: req.adminUser?.fullName || req.adminUser?.name || '' };
}

function answer(res, err) {
  if (err instanceof demoKits.DemoKitError) {
    return res.status(err.status).json({ success: false, error: err.message, message: err.message, field: err.field || null });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ success: false, error: 'اسم المستخدم مستعمل.', message: 'اسم المستخدم مستعمل.', field: 'login' });
  }
  return sendInternalServerFailure(res, err);
}

router.get('/', async (req, res) => {
  try {
    return res.json({ kits: await demoKits.listKits(), domain: demoKits.DEMO_DOMAIN });
  } catch (err) {
    return answer(res, err);
  }
});

router.post('/', async (req, res) => {
  try {
    const kit = await demoKits.createKit(req.body || {}, { admin: adminOf(req) });
    return res.json({ success: true, id: String(kit._id), username: `${kit.login}@${demoKits.DEMO_DOMAIN}` });
  } catch (err) {
    return answer(res, err);
  }
});

router.post('/:id/stop', async (req, res) => {
  try {
    await demoKits.stopKit(req.params.id, { io: req.app.get('io'), reason: 'team' });
    return res.json({ success: true });
  } catch (err) {
    return answer(res, err);
  }
});

router.post('/:id/start', async (req, res) => {
  try {
    await demoKits.startKit(req.params.id, { days: req.body?.days });
    return res.json({ success: true });
  } catch (err) {
    return answer(res, err);
  }
});

router.post('/:id/extend', async (req, res) => {
  try {
    await demoKits.extendKit(req.params.id, { days: req.body?.days });
    return res.json({ success: true });
  } catch (err) {
    return answer(res, err);
  }
});

router.post('/:id/password', async (req, res) => {
  try {
    await demoKits.setKitPassword(req.params.id, req.body?.password, { io: req.app.get('io') });
    return res.json({ success: true });
  } catch (err) {
    return answer(res, err);
  }
});

module.exports = router;
