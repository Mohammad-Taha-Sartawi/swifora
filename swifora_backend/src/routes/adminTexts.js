'use strict';

// The texts the owner writes in the dashboard, each kind a page of its own:
// the automatic notices (services/noticeTexts.js) and the emails
// (services/emailTexts.js). Mounted at /admin/texts
// behind the admin session, CSRF and permission checks: the owner only.
//   GET /:kind       { entries, groups, version, ... }
//   PUT /:kind/:key  one text: its fields, or { reset: true }, and { version }
//   POST /emails/:key/try  what is typed, sent to the owner's own address
const express = require('express');
const mongoose = require('mongoose');
const { readFresh, saveOwnerValue } = require('../services/ownerSettings');
const { getPasswordRecoveryMailer } = require('../services/passwordRecoveryMailer');
const { sendInternalServerFailure } = require('../security/errorResponse');

const KINDS = Object.freeze({
  notices: require('../services/noticeTexts'),
  emails: require('../services/emailTexts'),
});

const LOG_TEXT = 160;
const short = (text) => (text.length > LOG_TEXT ? `${text.slice(0, LOG_TEXT)}…` : text);

const router = express.Router();

/** «العنوان: من «…» إلى «…»»: what changed between two views of one text. */
function changesOf(before, after, fields) {
  return Object.entries(fields)
    .filter(([field]) => before[field] !== after[field])
    .map(([field, label]) => {
      const said = (value) => (typeof value === 'boolean' ? (value ? 'مطفية' : 'شغّالة') : short(value));
      return `${label} من «${said(before[field])}» إلى «${said(after[field])}»`;
    });
}

for (const [kind, texts] of Object.entries(KINDS)) {
  router.get(`/${kind}`, async (req, res) => {
    try {
      const doc = await readFresh(texts.KEY);
      res.set('Cache-Control', 'no-store');
      return res.json({ success: true, version: doc?.version || 0, ...texts.pageOf(doc?.value || {}) });
    } catch (error) {
      return sendInternalServerFailure(res, error);
    }
  });

  router.put(`/${kind}/:key`, async (req, res) => {
    try {
      const { key } = req.params;
      if (!texts.has(key)) return res.status(404).json({ success: false, message: 'هالنص مش موجود.' });
      const input = req.body?.reset === true ? { value: null } : texts.inputOf(key, req.body);
      if (input.error) return res.status(400).json({ success: false, message: input.error });
      const doc = await readFresh(texts.KEY);
      const version = doc?.version || 0;
      if (req.body?.version !== version) return stale(res);
      const saved = doc?.value || {};
      const before = texts.viewOf(key, saved[key]);
      const entry = texts.viewOf(key, input.value);
      const changed = changesOf(before, entry, texts.FIELDS);
      if (changed.length === 0) return res.json({ success: true, version, entry, message: 'ما تغيّر إشي.' });
      // A text from an older version of the server is dropped with the save.
      const next = Object.fromEntries(Object.entries({ ...saved, [key]: input.value }).filter(([name, value]) => value && texts.has(name)));
      const adminId = req.adminUser?.id;
      const kept = await saveOwnerValue(texts.KEY, next, { version, adminId: mongoose.isValidObjectId(adminId) ? adminId : null });
      if (!kept) return stale(res);
      // For the staff log too.
      return res.json({ success: true, version: kept.version, entry, message: `«${entry.when}»: ${changed.join('، ')}` });
    } catch (error) {
      return sendInternalServerFailure(res, error);
    }
  });
}

// One trial at a time, and not one after the other: a press held down must
// not fill the owner's inbox or tire the mail server.
const TRIAL_GAP_MS = 15 * 1000;
let lastTrialAt = 0;

router.post('/emails/:key/try', async (req, res) => {
  const { key } = req.params;
  if (!KINDS.emails.has(key)) return res.status(404).json({ success: false, message: 'هالنص مش موجود.' });
  const { error, subject, text } = KINDS.emails.trialOf(key, req.body);
  if (error) return res.status(400).json({ success: false, message: error });
  // His own address, never one that came with the request.
  const to = req.adminUser?.email;
  if (!to) return res.status(409).json({ success: false, message: 'ما في إيميل على حسابك.' });
  const now = Date.now();
  if (now - lastTrialAt < TRIAL_GAP_MS) return res.status(429).json({ success: false, message: 'انبعتت تجربة قبل شوي. استنى ربع دقيقة.' });
  lastTrialAt = now;
  try {
    await (req.app.get('trialMailer') || getPasswordRecoveryMailer()).sendOperatorAlert({ to, subject, text });
    return res.json({ success: true, message: `انبعتت تجربة إلى ${to}. ما انحفظ إشي بعد.` });
  } catch (err) {
    console.error('Trial email failed:', err.message);
    lastTrialAt = 0;
    return res.status(502).json({ success: false, message: 'ما انبعت الإيميل. جرّب كمان شوي.' });
  }
});

function stale(res) {
  return res.status(409).json({
    success: false,
    code: 'SETTING_CHANGED',
    message: 'هالنصوص تغيّرت من شاشة ثانية. سكّر الشاشة وافتحها من جديد.',
  });
}

module.exports = router;
