// A setting the owner changes from the dashboard and the app's requests read
// all the time: kept in memory for a few seconds, so a request costs no
// database read. Saving it replaces the kept value at once (another server
// process sees the change within CACHE_MS). When the database cannot be
// read, the last known value (else [fallback]): a database problem never
// stops the app by itself.
const CACHE_MS = 5000;

function createLiveSetting({ read, fallback, cacheMs = CACHE_MS }) {
  let cached = null; // { value, until }
  let reading = null;
  let started = 0;
  let newest = 0;

  // Two readings may end out of order: one that began before a save never
  // replaces what was read after it.
  const keep = (number) => (value) => {
    if (number < newest) return cached ? cached.value : value;
    newest = number;
    cached = { value, until: Date.now() + cacheMs };
    return value;
  };

  async function get({ fresh = false } = {}) {
    if (!fresh && cached && cached.until > Date.now()) return cached.value;
    if (!fresh && reading) return reading;
    started += 1;
    const asked = Promise.resolve()
      .then(read)
      .then(keep(started))
      .catch(() => (cached ? cached.value : fallback))
      .finally(() => {
        if (reading === asked) reading = null;
      });
    reading = asked;
    return asked;
  }

  function reset() {
    cached = null;
    reading = null;
  }

  return { get, reset };
}

module.exports = { CACHE_MS, createLiveSetting };
