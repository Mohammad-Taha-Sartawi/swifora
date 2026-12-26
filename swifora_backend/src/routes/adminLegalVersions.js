// المزيد ← نسخ الشروط والموافقات: every saved version of the terms and the
// privacy policy, asking everyone to accept the newest again, and who did
// (services/legalVersions.js, legalConsent.js). The owner only, behind the
// admin session and permission checks at /admin/legal-versions.
const express = require('express');
const LegalVersion = require('../models/LegalVersion');
const { LEGAL_DOCUMENT_KEYS } = require('../models/LegalDocument');
const { consentPage, resetLegalConsent } = require('../services/legalConsent');
const { sendLegalNotices } = require('../services/legalNotices');
const { LEGAL_TITLES, currentVersion } = require('../services/legalVersions');
const { pageRequest } = require('../services/listPage');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();
const ROLE_NAMES = Object.freeze({ customer: 'الزبائن', provider: 'السائقين', store: 'المتاجر' });
const STATES = Object.freeze(['waiting', 'accepted', 'old']);

const refuse = (res, status, message) => res.status(status).json({ success: false, error: message, message });

router.param('key', (req, res, next, key) => (
  LEGAL_DOCUMENT_KEYS.includes(key) ? next() : refuse(res, 404, 'هالنص مش موجود.')));

/** The apps read what they are asked; the stores that wait look closed to customers. */
function tellApps(req) {
  resetLegalConsent();
  const io = req.app.get('io');
  if (!io) return;
  io.to(Object.keys(ROLE_NAMES).map((role) => `role:${role}`)).emit('legal_changed');
  io.to('role:customer').emit('stores_changed');
}

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const texts = [];
    for (const key of ['terms', 'privacy']) {
      const { number } = await currentVersion(key);
      const versions = await LegalVersion.find({ key }).select('-content').sort({ number: -1 }).lean();
      texts.push({
        key,
        title: LEGAL_TITLES[key],
        current: number,
        versions: versions.map((version) => ({
          number: version.number,
          savedAt: version.savedAt,
          savedBy: version.savedByName,
          asks: version.asks.map(({ role, at, byName, noticeDoneAt }) => ({ role, at, by: byName, told: Boolean(noticeDoneAt) })),
        })),
      });
    }
    return res.json({ texts });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// GET /admin/legal-versions/terms/people?role=&state=&page=
router.get('/:key/people', async (req, res) => {
  try {
    const { role, state } = req.query;
    if (!Object.hasOwn(ROLE_NAMES, role) || !STATES.includes(state)) return refuse(res, 400, 'اختار مين بدك تشوف.');
    res.set('Cache-Control', 'no-store');
    const page = await consentPage({ key: req.params.key, role, state, paging: pageRequest(req.query, { defaultSize: 20 }) });
    return page ? res.json(page) : refuse(res, 404, `ما طلبت موافقة ${ROLE_NAMES[role]}.`);
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/:key/:number', async (req, res) => {
  try {
    const version = await LegalVersion.findOne({ key: req.params.key, number: Number(req.params.number) || 0 }).lean();
    if (!version) return refuse(res, 404, 'هالنسخة مش موجودة.');
    return res.json({ title: LEGAL_TITLES[version.key], number: version.number, content: version.content, savedAt: version.savedAt });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// POST /admin/legal-versions/terms/ask { number, roles: ['customer', ...] }
router.post('/:key/ask', async (req, res) => {
  try {
    const { key } = req.params;
    const roles = Array.isArray(req.body?.roles) ? [...new Set(req.body.roles)] : [];
    if (roles.length === 0 || !roles.every((role) => typeof role === 'string' && Object.hasOwn(ROLE_NAMES, role))) {
      return refuse(res, 400, 'اختار مين بدك تطلب موافقته: الزبائن أو السائقين أو المتاجر.');
    }
    const version = await currentVersion(key);
    if (version.number !== req.body.number) return refuse(res, 409, 'النص تغيّر بعد ما فتحت الشاشة. افتحها من جديد.');
    if (!version.content.trim()) return refuse(res, 409, 'النص فاضي. اكتبه واحفظه أول.');
    const ask = { at: new Date(), byName: String(req.adminUser?.fullName || '').slice(0, 120) };
    const added = [];
    for (const role of roles) {
      // One at a time: a role asked already (a double press) is left as it is.
      const { modifiedCount } = await LegalVersion.updateOne(
        { _id: version._id, 'asks.role': { $ne: role } },
        { $push: { asks: { role, ...ask } } },
      );
      if (modifiedCount === 1) added.push(ROLE_NAMES[role]);
    }
    if (added.length === 0) return refuse(res, 409, 'طلبت موافقتهم على هالنسخة من قبل.');
    tellApps(req);
    // The notices take a while; a stopped server goes on with them.
    sendLegalNotices(req.app.get('io'));
    return res.json({ success: true, message: `طلبنا موافقة ${added.join(' و')} على «${LEGAL_TITLES[key]}» نسخة ${version.number}.` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// POST /admin/legal-versions/terms/stop-asking { role }: for every version,
// or an older one would still be asked.
router.post('/:key/stop-asking', async (req, res) => {
  try {
    const { key } = req.params;
    const role = req.body?.role;
    if (typeof role !== 'string' || !Object.hasOwn(ROLE_NAMES, role)) return refuse(res, 400, 'اختار مين بدك تبطّل تطلب موافقته.');
    const { modifiedCount } = await LegalVersion.updateMany({ key, 'asks.role': role }, { $pull: { asks: { role } } });
    if (modifiedCount === 0) return refuse(res, 409, 'ما في طلب موافقة لنوقفه. افتح الشاشة من جديد.');
    tellApps(req);
    return res.json({ success: true, message: `بطّلنا نطلب موافقة ${ROLE_NAMES[role]} على «${LEGAL_TITLES[key]}». اللي وافقوا موافقتهم محفوظة.` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
