// The way a driver drives to a place, on the streets, and how long it takes
// (the owner, 2026-12-18: a blue line on the street between the driver and
// the customer or the store, with the time of arrival).
//
// It asks an OSRM server (OpenStreetMap roads, the same map the apps show):
// ROUTING_URL, by default the public one, which allows light use only; set
// ROUTING_URL to our own OSRM (or "off") without a code change. Answers are
// kept a minute for the same points (rounded to about 50 m), so a screen
// asking every 10 seconds asks the server about once a minute. When the
// routing server does not answer, a straight line with an estimate is
// given instead, marked [approximate].

const DEFAULT_ROUTING_URL = 'https://router.project-osrm.org';
const TIMEOUT_MS = 4000;
const CACHE_MS = 60 * 1000;
const CACHE_MAX = 500;
// Driving in town takes longer than the free-flow road time: lights,
// parking, the last metres on foot.
const TRAFFIC_FACTOR = 1.2;
// The straight-line estimate: roads are about 1.35 times longer than the
// straight line, at about 30 km/h in town.
const STRAIGHT_ROAD_FACTOR = 1.35;
const STRAIGHT_SPEED_MPS = 30000 / 3600;

const cache = new Map();

function routingUrl() {
  const value = (process.env.ROUTING_URL || DEFAULT_ROUTING_URL).trim();
  return value === 'off' ? '' : value.replace(/\/+$/, '');
}

function isPoint(point) {
  return point
    && Number.isFinite(point.lat) && Number.isFinite(point.lng)
    && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;
}

/** Metres between two { lat, lng } (haversine). */
function metresBetween(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function straightRoute(points) {
  let metres = 0;
  for (let i = 1; i < points.length; i += 1) metres += metresBetween(points[i - 1], points[i]);
  const distance = metres * STRAIGHT_ROAD_FACTOR;
  return {
    points: points.map((point) => [point.lat, point.lng]),
    distanceMeters: Math.round(distance),
    durationSeconds: Math.round(distance / STRAIGHT_SPEED_MPS),
    approximate: true,
  };
}

const keyOf = (points) => points.map((point) => `${point.lat.toFixed(3)},${point.lng.toFixed(3)}`).join(";");

async function askRoutingServer(base, points, fetchImpl) {
  const coordinates = points.map((point) => `${point.lng},${point.lat}`).join(';');
  const res = await fetchImpl(
    `${base}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false`,
    { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': 'swifora-delivery' } },
  );
  if (!res.ok) throw new Error(`routing ${res.status}`);
  const data = await res.json();
  const route = data?.code === 'Ok' ? data.routes?.[0] : null;
  const line = route?.geometry?.coordinates;
  if (!route || !Array.isArray(line) || line.length < 2) throw new Error('no route');
  return {
    points: line.map(([lng, lat]) => [lat, lng]),
    distanceMeters: Math.round(route.distance),
    durationSeconds: Math.round(route.duration * TRAFFIC_FACTOR),
    approximate: false,
  };
}

/**
 * The way through [points] ({ lat, lng }, the driver first): { points:
 * [[lat, lng], ...], distanceMeters, durationSeconds, approximate }, or
 * null when fewer than two points are known.
 */
async function routeThrough(points, { fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  const shown = points.filter(isPoint);
  if (shown.length < 2) return null;
  const key = keyOf(shown);
  const kept = cache.get(key);
  if (kept && now - kept.at < CACHE_MS) return kept.route;

  const base = routingUrl();
  let route;
  try {
    if (!base || typeof fetchImpl !== 'function') throw new Error('routing off');
    route = await askRoutingServer(base, shown, fetchImpl);
  } catch (_) {
    route = straightRoute(shown);
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: now, route });
  return route;
}

function forgetRoutes() {
  cache.clear();
}

module.exports = { routeThrough, straightRoute, metresBetween, forgetRoutes, TRAFFIC_FACTOR };
