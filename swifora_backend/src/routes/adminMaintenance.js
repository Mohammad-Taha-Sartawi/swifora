// Maintenance mode in the dashboard's settings (services/maintenance.js):
// the switch and the message the app shows while it is on. Mounted at
// /admin/maintenance behind the admin session, CSRF and permission checks:
// every account reads it (the banner at the top of the dashboard), only
// "settings.maintenance" changes it, and every change is in the staff
// activity log (middleware/requireAdminPermission.js).
const express = require('express');
const {
  DEFAULT_MESSAGE,
  MESSAGE_MAX,
  maintenanceInput,
  maintenanceState,
  setMaintenance,
} = require('../services/maintenance');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

function payload(state) {
  return {
    enabled: state.enabled,
    text: state.customMessage,
    defaultText: DEFAULT_MESSAGE,
    maxLength: MESSAGE_MAX,
    updatedAt: state.updatedAt,
  };
}

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(payload(await maintenanceState({ fresh: true })));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/', async (req, res) => {
  try {
    const input = maintenanceInput(req.body);
    if (input.error) return res.status(400).json({ success: false, message: input.error });
    const before = await maintenanceState({ fresh: true });
    const state = await setMaintenance(input);
    let message = 'تم حفظ رسالة الصيانة.';
    if (state.enabled && !before.enabled) message = 'تم تشغيل وضع الصيانة: التطبيق متوقف لكل المستخدمين.';
    if (!state.enabled && before.enabled) message = 'تم إيقاف وضع الصيانة: التطبيق يعمل من جديد.';
    return res.json({ success: true, ...payload(state), message });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
