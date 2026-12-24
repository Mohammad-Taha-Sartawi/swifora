/**
 * The order sweep the server runs every 30 seconds: auto-confirmed
 * deliveries, expired offers, orders left without a live offer, orders no
 * driver answered, expired orders.
 *
 * Each step runs on its own: one that fails is written to the log (with its
 * name) and the others still run. The same failure is written once per
 * LOG_REPEAT_MS, not every 30 seconds. A sweep that is still running when
 * the next one is due is not started twice.
 */

const { noteProblem } = require('./serverProblems');

const LOG_REPEAT_MS = 10 * 60 * 1000;

function createOrderSweep(steps, { log = console.error, now = () => Date.now() } = {}) {
  const lastLogged = new Map();
  let running = false;

  function report(name, error) {
    noteProblem(error, { source: `order sweep: ${name}` });
    const reason = String(error?.message || error || 'unknown error').split('\n')[0];
    const key = `${name}\u0000${reason}`;
    const at = now();
    const last = lastLogged.get(key);
    if (last !== undefined && at - last < LOG_REPEAT_MS) return;
    lastLogged.set(key, at);
    log(`Order sweep step "${name}" failed: ${reason}`);
  }

  /** One sweep. Returns the names of the steps that failed. */
  async function run() {
    if (running) return null;
    running = true;
    const failed = [];
    try {
      for (const [name, step] of steps) {
        try {
          await step();
        } catch (error) {
          failed.push(name);
          report(name, error);
        }
      }
    } finally {
      running = false;
    }
    return failed;
  }

  return { run };
}

module.exports = { LOG_REPEAT_MS, createOrderSweep };
