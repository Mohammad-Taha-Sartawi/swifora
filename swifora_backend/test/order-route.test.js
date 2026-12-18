// The routing answer (services/orderRoute.js): the OSRM line as [lat, lng],
// the road time with town traffic, a minute's cache, and the straight-line
// estimate when the routing server fails.
const test = require('node:test');
const assert = require('node:assert/strict');
const { routeThrough, forgetRoutes, TRAFFIC_FACTOR } = require('../src/services/orderRoute');

const A = { lat: 31.9038, lng: 35.2034 };
const B = { lat: 31.9100, lng: 35.2137 };

test('the OSRM way, in [lat, lng], with town traffic; kept a minute', async () => {
  forgetRoutes();
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    return { ok: true, json: async () => ({ code: 'Ok', routes: [{ distance: 1520.4, duration: 300, geometry: { coordinates: [[35.2034, 31.9038], [35.21, 31.905], [35.2137, 31.91]] } }] }) };
  };
  const route = await routeThrough([A, B], { fetchImpl, now: 1000 });
  assert.deepEqual(route.points, [[31.9038, 35.2034], [31.905, 35.21], [31.91, 35.2137]]);
  assert.equal(route.distanceMeters, 1520);
  assert.equal(route.durationSeconds, Math.round(300 * TRAFFIC_FACTOR));
  assert.equal(route.approximate, false);
  assert.match(asked[0], /\/route\/v1\/driving\/35\.2034,31\.9038;35\.2137,31\.91\?overview=full&geometries=geojson/);
  await routeThrough([A, B], { fetchImpl, now: 50_000 });
  assert.equal(asked.length, 1, 'kept');
  await routeThrough([A, B], { fetchImpl, now: 70_000 });
  assert.equal(asked.length, 2, 'asked again after a minute');
});

test('the routing server failing gives the straight-line estimate', async () => {
  forgetRoutes();
  const route = await routeThrough([A, B], { fetchImpl: async () => { throw new Error('down'); } });
  assert.equal(route.approximate, true);
  assert.deepEqual(route.points, [[A.lat, A.lng], [B.lat, B.lng]]);
  assert.ok(route.distanceMeters > 1200 && route.distanceMeters < 1800, String(route.distanceMeters));
  assert.ok(route.durationSeconds > 120 && route.durationSeconds < 300, String(route.durationSeconds));
});

test('fewer than two known points: no way', async () => {
  assert.equal(await routeThrough([A]), null);
  assert.equal(await routeThrough([A, { lat: NaN, lng: 1 }]), null);
});
