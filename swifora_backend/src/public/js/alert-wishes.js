// Which new things make a sound or a notification in the open dashboard of
// this account: what the owner ticked for it, and its quiet hours
// (services/staffAlertSettings.js). The numbers and the bell's list always
// show everything.
// Uses main.js: palestineParts.
let alertWishes = { offPages: [], quiet: null, loudPages: [] };
try {
  alertWishes = { ...alertWishes, ...JSON.parse(document.querySelector('meta[name="admin-alerts"]')?.content || '{}') };
} catch {
  // As before: everything rings.
}

function inQuietHours(quiet, now = new Date()) {
  if (!quiet) return false;
  const { hour, minute } = palestineParts(now);
  const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const [at, from, to] = [hour * 60 + minute, minutes(quiet.from), minutes(quiet.to)];
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/** Whether something new on [page] may be heard now. */
function alertRings(page) {
  if (alertWishes.offPages.includes(page)) return false;
  return !inQuietHours(alertWishes.quiet) || alertWishes.loudPages.includes(page);
}

// The owner changed them while the dashboard is open.
document.addEventListener('admin:alert-wishes', (event) => { alertWishes = event.detail; });
