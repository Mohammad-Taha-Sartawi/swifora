// Maintenance mode in the dashboard's settings (services/maintenance.js):
// the switch and the message the app shows while it is on. Mounted at
// /admin/maintenance behind the admin session, CSRF and permission checks:
// every account reads it (the banner at the top of the dashboard), only
// "settings.maintenance" changes it, and every change is in the staff
// activity log (middleware/requireAdminPermission.js).
//
// Beside it, one part of the app stopped alone (services/appPauses.js), one
// kind of order (services/typeStops.js, the owner only), one feature
// (services/featureSwitches.js, the owner only), and what is stopped now, places too (services/placeStops.js), for the banner.
const express = require('express');
const {
  DEFAULT_MESSAGE,
  MESSAGE_MAX,
  maintenanceInput,
  maintenanceState,
  setMaintenance,
} = require('../services/maintenance');
const { PARTS, pauseInput, pauseStates, setPause } = require('../services/appPauses');
const { formatDateTime } = require('../services/displayTime');
const { isOnNow, isSwitchedOn } = require('../services/pauseWindow');
const { stoppedList } = require('../services/placeStops');
const { FEATURES, featureStates, setFeature } = require('../services/featureSwitches');
const { TYPES, setTypeStop, stopName, typeStates, typeStopInput } = require('../services/typeStops');
const { PRIMARY_GOVERNORATES } = require('../services/registrationLocation');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

/**
 * A stop as the page shows it: [enabled] is the switch (on, or waiting for
 * its start), [active] is now. One that is over leaves no times behind.
 */
function stopPayload(state, defaultText) {
  const enabled = isSwitchedOn(state);
  return {
    enabled,
    active: isOnNow(state),
    startsAt: enabled ? state.startsAt : null,
    endsAt: enabled ? state.endsAt : null,
    text: state.customMessage,
    defaultText,
    maxLength: MESSAGE_MAX,
    updatedAt: state.updatedAt,
  };
}

const payload = (state) => stopPayload(state, DEFAULT_MESSAGE);

const partsPayload = (states) => Object.fromEntries(
  Object.entries(PARTS).map(([part, { name, defaultMessage }]) => [part, { name, ...stopPayload(states[part], defaultMessage) }]),
);

/** Each kind of order as a part is, named with where it is stopped; its address is its name here. */
const typesPayload = (states) => Object.fromEntries(Object.entries(TYPES).map(([type, { defaultMessage }]) => [
  `types/${type}`,
  { name: stopName(type, states[type]), governorates: states[type].governorates, ...stopPayload(states[type], defaultMessage) },
]));

/** Each feature as a part is; its address is its name here. */
const featuresPayload = (states) => Object.fromEntries(Object.entries(FEATURES).map(([name, feature]) => [
  `features/${name}`, { name: feature.name, ...stopPayload(states[name], feature.defaultMessage) },
]));

router.get('/', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const [state, parts, types, features, places] = await Promise.all([
      maintenanceState({ fresh: true }), pauseStates({ fresh: true }), typeStates({ fresh: true }), featureStates({ fresh: true }), stoppedList(),
    ]);
    return res.json({ ...payload(state), parts: { ...partsPayload(parts), ...typesPayload(types), ...featuresPayload(features) }, places, governorates: PRIMARY_GOVERNORATES });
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
    if (isOnNow(state) && !isOnNow(before)) message = 'تم تشغيل وضع الصيانة: التطبيق متوقف لكل المستخدمين.';
    if (isSwitchedOn(state) && !isOnNow(state)) message = `انحفظ الموعد: وضع الصيانة بيبلّش لحاله ${formatDateTime(state.startsAt)}.`;
    if (!state.enabled && isSwitchedOn(before)) message = 'تم إيقاف وضع الصيانة: التطبيق يعمل من جديد.';
    return res.json({ success: true, ...payload(state), message });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

const RUNNING_GO_ON = ' الطلبات الجارية بتكمل عادي.';

const partStopped = (name, state, after = RUNNING_GO_ON) => {
  if (!isSwitchedOn(state)) return `رجعت ${name} تشتغل.`;
  const until = state.endsAt ? ` وبترجع لحالها ${formatDateTime(state.endsAt)}` : '';
  return isOnNow(state)
    ? `وقفت ${name}${until}.${after}`
    : `انحفظ الموعد: بتوقف ${name} لحالها ${formatDateTime(state.startsAt)}${until}.`;
};

// PUT /admin/maintenance/stores and /orders { paused, text, startsAt, endsAt }
for (const [part, { name }] of Object.entries(PARTS)) {
  router.put(`/${part}`, async (req, res) => {
    try {
      const input = pauseInput(req.body);
      if (input.error) return res.status(400).json({ success: false, message: input.error });
      const before = (await pauseStates({ fresh: true }))[part];
      const state = await setPause(part, input);
      const changed = isSwitchedOn(state) || isSwitchedOn(before);
      return res.json({
        success: true,
        parts: partsPayload(await pauseStates()),
        message: changed ? partStopped(name, state) : 'تم حفظ الرسالة.',
      });
    } catch (err) {
      return sendInternalServerFailure(res, err);
    }
  });
}

// PUT /admin/maintenance/types/people { paused, text, governorates, startsAt, endsAt }
router.put('/types/:type', async (req, res) => {
  try {
    const { type } = req.params;
    if (!Object.hasOwn(TYPES, type)) return res.status(404).json({ success: false, message: 'هالنوع غير موجود.' });
    const input = typeStopInput(req.body);
    if (input.error) return res.status(400).json({ success: false, message: input.error });
    const before = (await typeStates({ fresh: true }))[type];
    const state = await setTypeStop(type, input);
    const changed = isSwitchedOn(state) || isSwitchedOn(before);
    return res.json({
      success: true,
      parts: typesPayload(await typeStates()),
      message: changed ? partStopped(stopName(type, state), state) : 'تم حفظ الرسالة.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// PUT /admin/maintenance/features/chat { paused, text, startsAt, endsAt }
router.put('/features/:feature', async (req, res) => {
  try {
    const { feature } = req.params;
    if (!Object.hasOwn(FEATURES, feature)) return res.status(404).json({ success: false, message: 'هالميزة غير موجودة.' });
    const input = pauseInput(req.body);
    if (input.error) return res.status(400).json({ success: false, message: input.error });
    const before = (await featureStates({ fresh: true }))[feature];
    const state = await setFeature(feature, input);
    const changed = isSwitchedOn(state) || isSwitchedOn(before);
    return res.json({
      success: true,
      parts: featuresPayload(await featureStates()),
      message: changed ? partStopped(FEATURES[feature].name, state, '') : 'تم حفظ الرسالة.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
