// Staff accounts and their activity log. The owner only: the permission
// check in front of this router (middleware/requireAdminPermission.js)
// refuses every other account.
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const AdminPushSubscription = require('../models/AdminPushSubscription');
const StaffActivity = require('../models/StaffActivity');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { PERMISSION_GROUPS } = require('../services/adminPermissions');
const { PERMISSIONS_VERSION, expandPermissions, permissionsOf } = require('../services/permissionVersions');
const { dayStart, dayEnd } = require('../services/displayTime');
const adminPresence = require('../services/adminPresence');
const { outsideWork, workTimeOf } = require('../services/staffWorkTime');
const { alertSettingsOf } = require('../services/staffAlertSettings');
const { staffAccountStory } = require('../services/staffAccountStory');
const { listTemplates } = require('../services/permissionTemplates');
const { unseenStaffActivityFilter } = require('../services/adminAttention');
const { clearWords } = require('../services/clearWords');
const { presentActivity } = require('../services/staffActivity');
const { PRIMARY_GOVERNORATES } = require('../services/registrationLocation');
const { releaseIfNeeded } = require('../services/reportHolders');
const { cleanGovernorates } = require('../services/staffPlaces');
const { SUBJECT_TYPES, notQuietFilter, subjectOf } = require('../services/activitySentence');

const { applySupportChatAccess } = require('../socket/adminSocketSession');

const router = express.Router();

const PAGE_SIZE = 100;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A random temporary password (18 characters), shown to the owner once. */
function temporaryPassword() {
  return crypto.randomBytes(14).toString('base64url').slice(0, 18);
}

function accountView(admin, presence = null) {
  return {
    presence: presence || { id: String(admin._id), state: 'offline', since: null },
    lastSeenAt: admin.lastSeenAt || null,
    id: String(admin._id),
    fullName: admin.fullName || '',
    email: admin.email || '',
    isOwner: admin.isOwner === true,
    status: admin.status === 'active' ? 'active' : 'frozen',
    permissions: permissionsOf(admin),
    // [] is «كل المحافظات» (services/staffPlaces.js).
    governorates: admin.governorates || [],
    mustChangePassword: admin.mustChangePassword === true,
    twoFactor: admin.adminTotpEnabled === true,
    lastLoginAt: admin.lastLoginAt || null,
    frozenAt: admin.frozenAt || null,
    createdAt: admin.createdAt || null,
    ...workTimeOf(admin),
    alerts: alertSettingsOf(admin),
    // 'hours' or 'ended': he cannot come in now.
    outsideWork: outsideWork(admin),
  };
}

/** A staff account the owner may change: never the owner, never deleted. */
async function findStaff(id) {
  if (!mongoose.isValidObjectId(id)) return null;
  return Admin.findOne({ _id: id, deleted: { $ne: true }, isOwner: { $ne: true } });
}

/** Signs the account out everywhere, now. */
function disconnect(req, adminId) {
  const io = req.app?.get?.('io');
  if (io) io.in(`admin:${adminId}`).disconnectSockets(true);
}

function notFound(res) {
  return res.status(404).json({ success: false, message: 'الحساب غير موجود.' });
}

/**
 * The ticks the page sent, as they are kept. A page opened before a split
 * does not say its version: its ticks mean what they meant there.
 */
function sentPermissions(body) {
  return {
    permissions: expandPermissions(body?.permissions, body?.permissionsVersion),
    permissionsVersion: PERMISSIONS_VERSION,
  };
}

function validName(value) {
  const name = String(value || '').trim();
  return name.length >= 2 && name.length <= 120 ? name : '';
}

/** A line of the log in the words the dashboard uses now; what people wrote stays as it is. */
function inClearWords(said) {
  const labelled = (list) => list.map((one) => ({ ...one, label: clearWords(one.label) }));
  return {
    ...said,
    sentence: clearWords(said.sentence),
    needs: clearWords(said.needs),
    headline: clearWords(said.headline),
    note: clearWords(said.note),
    changes: labelled(said.changes),
    details: labelled(said.details),
  };
}

router.get('/', async (req, res) => {
  try {
    const admins = await Admin.find({ deleted: { $ne: true } })
      .sort({ isOwner: -1, createdAt: 1 })
      .lean();
    const presence = adminPresence.presenceOf(admins.map((admin) => admin._id));
    res.json({
      accounts: admins.map((admin) => accountView(admin, presence.get(String(admin._id)))),
      groups: PERMISSION_GROUPS,
      // To choose from: «كل المحافظات» or some of them.
      governorates: PRIMARY_GOVERNORATES,
      permissionsVersion: PERMISSIONS_VERSION,
      templates: await listTemplates(),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Staff entries the owner has not seen yet: activity after the last visit
 * (shared with the "تحتاج متابعة" page, services/adminAttention.js).
 */
const unseenFilter = unseenStaffActivityFilter;

router.get('/activity/unseen', async (req, res) => {
  try {
    const owner = await Admin.findById(req.adminUser.id).select('staffActivitySeenAt').lean();
    const count = await StaffActivity.countDocuments(unseenFilter(owner?.staffActivitySeenAt || null));
    res.set('Cache-Control', 'no-store');
    res.json({ count });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.post('/activity/seen', async (req, res) => {
  try {
    await Admin.updateOne({ _id: req.adminUser.id }, { $set: { staffActivitySeenAt: new Date() } });
    res.json({ success: true, count: 0 });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

const SUBJECTS_PAGE_SIZE = 30;

/**
 * The log filter from the page's choices: account, days, words, result,
 * the kind of record ("type"), one record ("subject": an id, or
 * "topic:<action>" for what was done on no record), and whether the
 * account's own sessions and opened pages are included ("all").
 */
function activityFilter(query) {
  const conditions = [];
  // Staff only: the owner's own actions are not in his staff log (the
  // owner, 2026-12-21: «يجيب حركات الموظفين لوحدهم»).
  const filter = { actorIsOwner: { $ne: true } };
  const actor = String(query.actor || '');
  if (actor && mongoose.isValidObjectId(actor)) filter.actorId = actor;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(String(query.from || '')) ? dayStart(query.from) : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(query.to || '')) ? dayEnd(query.to) : null;
  if (from || to) {
    filter.at = {};
    if (from) filter.at.$gte = from;
    if (to) filter.at.$lt = to;
  }
  const q = String(query.q || '').trim().slice(0, 100);
  if (q) {
    const pattern = new RegExp(escapeRegex(q), 'i');
    conditions.push({ $or: [{ action: pattern }, { 'target.label': pattern }, { actorName: pattern }, { message: pattern }] });
  }
  if (query.result === 'denied') filter.denied = true;
  if (query.result === 'failed') filter.success = false;
  // "بدون فتح الصفحات" (older pages of the dashboard ask for it this way).
  if (query.result === 'actions') filter.view = { $ne: true };
  if (query.all !== '1') conditions.push(notQuietFilter());
  const type = String(query.type || '');
  if (type === 'settings') conditions.push({ $or: [{ 'target.id': '' }, { 'target.id': null }] });
  else if (Object.hasOwn(SUBJECT_TYPES, type)) filter['target.kind'] = { $in: SUBJECT_TYPES[type] };
  const subject = String(query.subject || '').slice(0, 200);
  if (subject.startsWith('topic:')) {
    filter.action = subject.slice('topic:'.length);
    conditions.push({ $or: [{ 'target.id': '' }, { 'target.id': null }] });
  } else if (subject) {
    filter['target.id'] = subject;
  }
  if (conditions.length) filter.$and = conditions;
  return filter;
}

router.get('/activity', async (req, res) => {
  try {
    const filter = activityFilter(req.query);

    const page = Math.max(1, Math.min(10000, Number.parseInt(req.query.page, 10) || 1));
    const [entries, total, actors] = await Promise.all([
      StaffActivity.find(filter).sort({ at: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      StaffActivity.countDocuments(filter),
      Admin.find({ isOwner: { $ne: true } }).select('fullName email originalEmail deleted isOwner').sort({ deleted: 1, createdAt: 1 }).lean(),
    ]);

    res.json({
      entries: entries.map((entry) => ({
        id: String(entry._id),
        at: entry.at,
        actorId: entry.actorId ? String(entry.actorId) : '',
        actorName: entry.actorName,
        actorEmail: entry.actorEmail,
        actorIsOwner: entry.actorIsOwner === true,
        action: entry.action,
        // The same entry as one plain sentence, with only what a person
        // can read (services/staffActivity.js presentActivity).
        ...inClearWords(presentActivity(entry)),
        success: entry.success !== false,
        denied: entry.denied === true,
        view: entry.view === true,
        message: clearWords(entry.message || ''),
        // The same thing again within minutes: how many more times, the last one.
        repeats: Number(entry.repeats) || 0,
        lastAt: entry.lastAt || null,
        ip: entry.ip || '',
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
      actors: actors.map((admin) => ({
        id: String(admin._id),
        fullName: admin.fullName || '',
        email: admin.deleted ? admin.originalEmail || '' : admin.email || '',
        deleted: admin.deleted === true,
        isOwner: admin.isOwner === true,
      })),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

/**
 * "حسب الحساب": every record the log is about (a driver, a customer, an
 * order, an ad, a staff account...) with how many lines, by how many
 * accounts, and the latest of them; what was done on no record (a setting
 * of the platform) is grouped by what was done. Same filters as the log.
 */
router.get('/activity/subjects', async (req, res) => {
  try {
    const filter = activityFilter(req.query);
    const page = Math.max(1, Math.min(1000, Number.parseInt(req.query.page, 10) || 1));
    const [result] = await StaffActivity.aggregate([
      { $match: filter },
      { $sort: { at: -1, _id: -1 } },
      {
        $group: {
          _id: {
            $cond: [
              { $gt: [{ $ifNull: ['$target.id', ''] }, ''] },
              '$target.id',
              { $concat: ['topic:', { $ifNull: ['$action', ''] }] },
            ],
          },
          count: { $sum: 1 },
          actors: { $addToSet: '$actorName' },
          denied: { $sum: { $cond: ['$denied', 1, 0] } },
          lastAt: { $first: '$at' },
          last: { $first: '$$ROOT' },
        },
      },
      { $sort: { lastAt: -1, _id: 1 } },
      {
        $facet: {
          rows: [{ $skip: (page - 1) * SUBJECTS_PAGE_SIZE }, { $limit: SUBJECTS_PAGE_SIZE }],
          total: [{ $count: 'n' }],
        },
      },
    ]);
    const total = result?.total?.[0]?.n || 0;
    res.json({
      subjects: (result?.rows || []).map((row) => {
        const subject = subjectOf(row.last);
        const latest = inClearWords(presentActivity(row.last));
        return {
          key: String(row._id),
          type: subject.type,
          label: subject.label,
          count: row.count,
          denied: row.denied,
          actors: row.actors.filter(Boolean),
          lastAt: row.lastAt,
          latest: { headline: latest.headline, tone: latest.tone, actorName: row.last.actorName || '' },
        };
      }),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / SUBJECTS_PAGE_SIZE)),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.post('/', async (req, res) => {
  try {
    const fullName = validName(req.body?.fullName);
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!fullName) return res.json({ success: false, message: 'الاسم يجب أن يكون بين حرفين و120 حرفاً.' });
    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
      return res.json({ success: false, message: 'البريد الإلكتروني غير صالح.' });
    }
    if (await Admin.exists({ email })) {
      return res.json({ success: false, message: 'يوجد حساب بهذا البريد الإلكتروني.' });
    }
    const places = cleanGovernorates(req.body?.governorates);
    if (places.error) return res.status(400).json({ success: false, message: places.error });
    const password = temporaryPassword();
    const admin = await Admin.create({
      fullName,
      email,
      password: await bcrypt.hash(password, 12),
      status: 'active',
      isOwner: false,
      ...sentPermissions(req.body),
      governorates: places.governorates,
      mustChangePassword: true,
      temporaryPasswordSetAt: new Date(),
      createdBy: req.adminUser.id,
    });
    return res.json({
      success: true,
      message: `تم إنشاء حساب ${fullName}.`,
      account: accountView(admin.toObject()),
      temporaryPassword: password,
    });
  } catch (error) {
    if (error?.code === 11000) return res.json({ success: false, message: 'يوجد حساب بهذا البريد الإلكتروني.' });
    return sendInternalServerFailure(res, error);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const admin = await findStaff(req.params.id);
    if (!admin) return notFound(res);
    const before = admin.toObject();
    if (req.body?.fullName !== undefined) {
      const fullName = validName(req.body.fullName);
      if (!fullName) return res.json({ success: false, message: 'الاسم يجب أن يكون بين حرفين و120 حرفاً.' });
      admin.fullName = fullName;
    }
    if (req.body?.permissions !== undefined) {
      Object.assign(admin, sentPermissions(req.body));
    }
    // A page from before the governorates says nothing of them: they stay.
    if (req.body?.governorates !== undefined) {
      const places = cleanGovernorates(req.body.governorates);
      if (places.error) return res.status(400).json({ success: false, message: places.error });
      admin.governorates = places.governorates;
    }
    await admin.save();
    await releaseIfNeeded(req.app.get('io'), admin);
    req.activityStory = staffAccountStory(before, admin.toObject());
    // Permissions are read on every request: the change applies at once.
    // The open dashboard reloads to show the new menus.
    const io = req.app?.get?.('io');
    if (io) io.to(`admin:${admin._id}`).emit('admin_permissions_changed', { at: new Date().toISOString() });
    // Support messages stop (or start) now, not when the page reloads.
    applySupportChatAccess(io, admin);
    return res.json({ success: true, message: 'تم حفظ الحساب والصلاحيات.', account: accountView(admin.toObject()) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/:id/freeze', async (req, res) => {
  try {
    const admin = await findStaff(req.params.id);
    if (!admin) return notFound(res);
    admin.status = 'inactive';
    admin.frozenAt = new Date();
    admin.frozenBy = req.adminUser.id;
    admin.sessionVersion = (Number(admin.sessionVersion) || 0) + 1;
    await admin.save();
    // The reports he had are free again (services/reportHolders.js).
    await releaseIfNeeded(req.app.get('io'), admin);
    disconnect(req, admin._id);
    return res.json({ success: true, message: `تم تجميد حساب ${admin.fullName}.`, account: accountView(admin.toObject()) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/:id/unfreeze', async (req, res) => {
  try {
    const admin = await findStaff(req.params.id);
    if (!admin) return notFound(res);
    admin.status = 'active';
    admin.frozenAt = null;
    admin.frozenBy = null;
    await admin.save();
    return res.json({ success: true, message: `تم إلغاء تجميد حساب ${admin.fullName}.`, account: accountView(admin.toObject()) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/:id/reset-password', async (req, res) => {
  try {
    const admin = await findStaff(req.params.id);
    if (!admin) return notFound(res);
    const password = temporaryPassword();
    admin.password = await bcrypt.hash(password, 12);
    admin.mustChangePassword = true;
    admin.temporaryPasswordSetAt = new Date();
    // A member who lost the phone with the authenticator gets in again
    // this way: the two-factor setup starts over at the next sign-in.
    const hadTwoFactor = admin.adminTotpEnabled === true;
    admin.adminTotpEnabled = false;
    admin.adminTotpEnabledAt = null;
    admin.adminTotpSecret = '';
    admin.adminTotpRecoveryCodeHashes = [];
    admin.sessionVersion = (Number(admin.sessionVersion) || 0) + 1;
    await admin.save();
    disconnect(req, admin._id);
    return res.json({
      success: true,
      message: hadTwoFactor
        ? `تم إنشاء كلمة مرور مؤقتة جديدة لحساب ${admin.fullName}، وأُلغيت مصادقته الثنائية ليعيد إعدادها عند الدخول.`
        : `تم إنشاء كلمة مرور مؤقتة جديدة لحساب ${admin.fullName}.`,
      account: accountView(admin.toObject()),
      temporaryPassword: password,
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const admin = await findStaff(req.params.id);
    if (!admin) return notFound(res);
    const name = admin.fullName;
    admin.originalEmail = admin.email;
    // Frees the email for a new account; the record (and its name in the
    // activity log) stays.
    admin.email = `deleted.${admin._id}.${admin.email}`.slice(0, 254);
    admin.deleted = true;
    admin.deletedAt = new Date();
    admin.deletedBy = req.adminUser.id;
    admin.status = 'inactive';
    admin.permissions = [];
    admin.sessionVersion = (Number(admin.sessionVersion) || 0) + 1;
    await admin.save();
    await AdminPushSubscription.deleteMany({ adminId: admin._id });
    await releaseIfNeeded(req.app.get('io'), admin);
    disconnect(req, admin._id);
    return res.json({ success: true, message: `تم حذف حساب ${name}.` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
