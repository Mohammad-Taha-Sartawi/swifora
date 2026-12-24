'use strict';

// The dashboard's ready reasons and messages (services/readyTexts.js).
// Mounted at /admin/ready-texts behind the admin session, CSRF and
// permission checks.
//   GET /        what the windows offer: anybody signed in
//   GET /manage  the owner's page
//   PUT /:list   the owner: { items, version } or { reset: true, version }
const express = require('express');
const mongoose = require('mongoose');
const { readFresh } = require('../services/ownerSettings');
const readyTexts = require('../services/readyTexts');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

router.get('/', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, lists: await readyTexts.offered() });
});

router.get('/manage', async (_req, res) => {
  try {
    const doc = await readFresh(readyTexts.KEY);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, version: doc?.version || 0, ...readyTexts.pageOf(doc?.value || {}) });
  } catch (error) {
    sendInternalServerFailure(res, error);
  }
});

router.put('/:list', async (req, res) => {
  const { list: key } = req.params;
  if (!readyTexts.has(key)) return res.status(404).json({ success: false, message: 'هالقائمة مش موجودة.' });
  try {
    const adminId = req.adminUser?.id;
    const result = await readyTexts.saveList(key, req.body || {}, mongoose.isValidObjectId(adminId) ? adminId : null);
    if (result.error) return res.status(400).json({ success: false, message: result.error });
    if (result.stale) {
      return res.status(409).json({ success: false, code: 'SETTING_CHANGED', message: 'القوائم تغيّرت من شاشة ثانية. سكّر الشاشة وافتحها من جديد.' });
    }
    const { list, version, changes, offered } = result;
    // For the staff log too.
    const message = changes.length > 0 ? `«${list.name}»: ${changes.join('، ')}` : 'ما تغيّر إشي.';
    return res.json({ success: true, version, list, lists: offered, message: message.length > 900 ? `${message.slice(0, 900)}…` : message });
  } catch (error) {
    return sendInternalServerFailure(res, error);
  }
});

module.exports = router;
