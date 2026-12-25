// «القرى والمدن» in the dashboard: a governorate's places, adding one and
// fixing a name (services/placeChanges.js), and stopping new orders in a
// governorate or one place of it (services/placeStops.js; the owner only).
// Mounted at /admin/places behind the admin session, CSRF and permission
// checks.
const express = require('express');
const { getGovernorates } = require('../services/locationCatalog');
const { PlaceError, addPlace, fixPlace, governorateCounts, isMainCity, wantedGovernorate } = require('../services/placeChanges');
const { openPlace, stopPlace, stoppablePlaces, stoppedList } = require('../services/placeStops');
const { townKey } = require('../services/registrationLocation');
const { canonicalGovernorate } = require('../services/registrationLocation');
const { BOUNDS } = require('../services/storeFields');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();

const staffName = (req) => String(req.adminUser?.fullName || '').slice(0, 120);

/** [lat, lng] of a governorate or a place, or null when not known. */
const pointOf = ({ latitude, longitude }) => (
  Number.isFinite(latitude) && Number.isFinite(longitude) ? [latitude, longitude] : null
);

/** Runs [work]; what it refuses is answered with its own words. */
function answered(work) {
  return async (req, res) => {
    try {
      return await work(req, res);
    } catch (err) {
      if (err instanceof PlaceError) return res.status(err.status).json({ success: false, message: err.message });
      return sendInternalServerFailure(res, err);
    }
  };
}

// The places of every governorate for the forms' lists (adding a driver or a
// store, editing an account), as public/data/areas.json has them, with the
// owner's changes; and where each is, for the map a store's place is chosen
// on (js/store-place-map.js), with the edges every place must lie in.
router.get('/catalog', answered(async (req, res) => {
  const governorates = await getGovernorates();
  res.set('Cache-Control', 'no-store');
  return res.json({
    states: governorates.map((row) => ({
      name: canonicalGovernorate(row.name),
      cities: row.cities.map((city) => city.name),
      natives: row.cities.map((city) => city.native || city.name),
      point: pointOf(row),
      points: row.cities.map(pointOf),
    })),
    bounds: BOUNDS,
  });
}));

// The governorates, what is stopped, and the places of the chosen one.
router.get('/', answered(async (req, res) => {
  const governorate = wantedGovernorate(req.query.governorate);
  const [governorates, places, stopped] = await Promise.all([
    governorateCounts(), stoppablePlaces(governorate), stoppedList({ fresh: true }),
  ]);
  const own = new Set(stopped.filter((stop) => stop.governorate === governorate).map((stop) => stop.area));
  res.set('Cache-Control', 'no-store');
  return res.json({
    governorate,
    governorates,
    stopped,
    places: places
      .map((place) => ({
        key: place.name,
        name: place.native || place.name,
        // The governorate's own city keeps its English name; the row that only
        // stands for the governorate itself has no name to fix.
        main: isMainCity(place.name),
        fixable: place.itself !== true,
        located: Number.isFinite(place.latitude) && Number.isFinite(place.longitude),
        stopped: own.has(townKey(governorate, place.name)),
      }))
      .sort((a, b) => Number(b.main) - Number(a.main) || a.name.localeCompare(b.name, 'ar')),
  });
}));

router.post('/', answered(async (req, res) => {
  const { governorate, name, englishName, location } = req.body || {};
  const place = await addPlace({ governorate, name, englishName, location, byName: staffName(req) });
  return res.status(201).json({
    success: true,
    place,
    message: `انضافت «${place.native}». بتظهر بالتطبيق لما الواحد يسكّره ويفتحه من جديد.`,
  });
}));

router.put('/', answered(async (req, res) => {
  const { governorate, place: key, seenName, name, englishName } = req.body || {};
  const place = await fixPlace({
    governorate, key, seenName, name, englishName, io: req.app.get('io'), byName: staffName(req),
  });
  return res.json({ success: true, place, message: `تصلّح الاسم: «${place.native}».` });
}));

router.put('/stop', answered(async (req, res) => {
  const { governorate, place, message } = req.body || {};
  const stopped = await stopPlace({ governorate, place, message, byName: staffName(req) });
  return res.json({
    success: true,
    message: `وقفت الطلبات الجديدة في ${stopped.name}. الطلبات الجارية بتكمل عادي.`,
  });
}));

router.put('/open', answered(async (req, res) => {
  const { governorate, place } = req.body || {};
  const opened = await openPlace({ governorate, place });
  let message = `انفتحت ${opened.name}، والطلبات فيها رجعت.`;
  if (opened.stillStopped > 0) message = `انفتحت ${opened.name}، بس لسا في ${opened.stillStopped} من قراها ومدنها موقوف لحاله.`;
  if (opened.underGovernorate) message = `انفتحت ${opened.name} لحالها، بس المحافظة كلها لسا موقوفة.`;
  return res.json({ success: true, message });
}));

module.exports = router;
