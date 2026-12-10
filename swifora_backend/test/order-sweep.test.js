// Review finding 10 (2026-12-04): the 30-second order sweep ran its steps
// in one try with an empty catch, so one failing step silently skipped the
// steps after it, every time, and nothing reached the log.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const indexSource = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');

function sweepModule() {
  return require('../src/services/orderSweep');
}

test('a failing step is logged with its name and the steps after it still run', async () => {
  const { createOrderSweep } = sweepModule();
  const ran = [];
  const logged = [];
  const sweep = createOrderSweep([
    ['first', async () => { ran.push('first'); }],
    ['broken', async () => { ran.push('broken'); throw new Error('bad order data\nstack line'); }],
    ['last', async () => { ran.push('last'); }],
  ], { log: (line) => logged.push(line) });

  const failed = await sweep.run();
  assert.deepEqual(ran, ['first', 'broken', 'last']);
  assert.deepEqual(failed, ['broken']);
  assert.deepEqual(logged, ['Order sweep step "broken" failed: bad order data']);
});

test('the same failure is logged once per 10 minutes, not every 30 seconds', async () => {
  const { createOrderSweep, LOG_REPEAT_MS } = sweepModule();
  let clock = 0;
  const logged = [];
  const sweep = createOrderSweep([
    ['broken', async () => { throw new Error('down'); }],
  ], { log: (line) => logged.push(line), now: () => clock });

  await sweep.run();
  clock += 30 * 1000;
  await sweep.run();
  assert.equal(logged.length, 1);
  clock += LOG_REPEAT_MS;
  await sweep.run();
  assert.equal(logged.length, 2);
});

test('a sweep still running is not started a second time', async () => {
  const { createOrderSweep } = sweepModule();
  let release;
  let starts = 0;
  const sweep = createOrderSweep([
    ['slow', () => { starts += 1; return new Promise((resolve) => { release = resolve; }); }],
  ], { log: () => {} });

  const first = sweep.run();
  assert.equal(await sweep.run(), null, 'skipped while the first runs');
  release();
  await first;
  assert.equal(starts, 1);
  const again = sweep.run();
  release();
  await again;
  assert.equal(starts, 2);
});

test('the server runs all its steps through the sweep, without swallowing errors', () => {
  const start = indexSource.indexOf('function startOfferCleanup()');
  const end = indexSource.indexOf('function stopOfferCleanup()');
  const body = indexSource.slice(start, end);
  assert.match(body, /createOrderSweep\(\[/);
  for (const step of [
    'autoConfirmDeliveriesAndNotify({ io })',
    'dispatchLateCrossGovernorateOrders(io)',
    'expireStaleOffers()',
    'reopenOrdersWithoutLiveOffers()',
    'endUnansweredOrdersAndNotify({ io })',
    'finalizeExpiredOrders({ io })',
  ]) {
    assert.ok(body.includes(step), step);
  }
  assert.doesNotMatch(body, /catch \(_\) \{\}/);
});
