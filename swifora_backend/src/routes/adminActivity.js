// What a dashboard account opened, and what it tried without permission:
// the dashboard reports both here, and they go to the staff activity log
// (services/staffActivity.js) as plain sentences ("فتح صفحة الطلبات",
// "حاول: حذف سائق — غير مخوّل"). Only pages and buttons listed in
// services/adminUiLabels.js are logged, and an attempt only when the
// account really lacks the permission, so nobody can write made-up lines.
// The owner's own page visits are not logged (the log is about staff).
const express = require('express');
const { adminCan } = require('../services/adminPermissions');
const { ACTIONS, PAGES, actionPermission } = require('../services/adminUiLabels');
const {
  actorFields,
  recordStaffActivity,
  requestFields,
  snapshot,
  targetLabel,
} = require('../services/staffActivity');

const router = express.Router();

// The same page or attempt again within a few minutes is counted on its
// line, never dropped (services/staffActivity.js recordStaffActivity).

const text = (value) => (typeof value === 'string' ? value.slice(0, 100) : '');

// The record a button acts on, from the last word of its name ("حذف سائق")
// and its first argument: so an attempt on a driver's card is found under
// that driver in the log.
const TARGET_WORDS = [['سائق', 'driver'], ['مستخدم', 'user'], ['زبون', 'user'], ['طلب', 'order'], ['إعلان', 'ad']];

async function attemptTarget(action, arg) {
  const word = TARGET_WORDS.find(([name]) => action.endsWith(` ${name}`));
  if (!word || !/^[a-f0-9]{24}$/i.test(arg)) return null;
  const [, kind] = word;
  const record = await snapshot(kind, arg);
  return record ? { kind, id: arg, label: targetLabel(kind, record, arg) } : null;
}

function canOpenPage(admin, page) {
  const [, permissions] = PAGES[page];
  return permissions.length === 0 || permissions.some((permission) => adminCan(admin, permission));
}

function log(req, fields, at = new Date()) {
  return recordStaffActivity({
    ...actorFields(req.adminUser),
    ...requestFields(req),
    at,
    target: { kind: '', id: '', label: '' },
    changes: [],
    details: [],
    statusCode: 200,
    message: '',
    ...fields,
  });
}

router.post('/page', async (req, res) => {
  const page = text(req.body?.page);
  if (!Object.hasOwn(PAGES, page)) {
    return res.status(400).json({ success: false, message: 'صفحة غير معروفة' });
  }
  const admin = req.adminUser;
  const at = new Date();
  if (admin.isOwner !== true && canOpenPage(admin, page)) {
    await log(req, {
      action: `فتح صفحة ${PAGES[page][0]}`,
      permission: '',
      success: true,
      denied: false,
      view: true,
      repeatKey: `page|${page}`,
    }, at);
  }
  return res.json({ success: true });
});

router.post('/attempt', async (req, res) => {
  const kind = text(req.body?.kind);
  const name = text(req.body?.name);
  const arg = text(req.body?.arg);
  let action;
  let permission;
  if (kind === 'page' && Object.hasOwn(PAGES, name)) {
    action = `فتح صفحة ${PAGES[name][0]}`;
    [permission] = PAGES[name][1];
    if (canOpenPage(req.adminUser, name)) permission = null;
  } else if (kind === 'action' && Object.hasOwn(ACTIONS, name)) {
    action = ACTIONS[name][0];
    permission = actionPermission(name, arg);
    if (adminCan(req.adminUser, permission)) permission = null;
  } else {
    return res.status(400).json({ success: false, message: 'محاولة غير معروفة' });
  }
  // Logged only when the account really lacks the permission.
  if (permission && req.adminUser.isOwner !== true) {
    const at = new Date();
    const target = kind === 'action' ? await attemptTarget(action, arg) : null;
    await log(req, {
      repeatKey: `attempt|${kind}|${name}|${arg}`,
      action,
      permission,
      ...(target ? { target } : {}),
      statusCode: 403,
      success: false,
      denied: true,
      view: false,
    }, at);
  }
  return res.json({ success: true });
});

module.exports = router;
