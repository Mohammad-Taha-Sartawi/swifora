// A setting kept in memory for a few seconds (services/liveSetting.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const { createLiveSetting } = require('../src/services/liveSetting');

/** A setting whose readings end when the test says so. */
function manual() {
  const pending = [];
  const setting = createLiveSetting({
    read: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    fallback: 'fallback',
  });
  return { setting, pending };
}
const started = () => new Promise((resolve) => setImmediate(resolve));

test('a reading from before a save never replaces what was read after it', async () => {
  const { setting, pending } = manual();
  const before = setting.get();
  await started();
  const after = setting.get({ fresh: true });
  await started();
  pending[1].resolve('stopped');
  assert.equal(await after, 'stopped');
  pending[0].resolve('open');
  assert.equal(await before, 'stopped');
  assert.equal(await setting.get(), 'stopped');
  assert.equal(pending.length, 2, 'the kept value costs no reading');
});

test('a database that cannot be read: the fallback, then the last known value', async () => {
  const { setting, pending } = manual();
  const first = setting.get();
  await started();
  pending[0].reject(new Error('down'));
  assert.equal(await first, 'fallback');
  const second = setting.get();
  await started();
  pending[1].resolve('stopped');
  await second;
  const third = setting.get({ fresh: true });
  await started();
  pending[2].reject(new Error('down'));
  assert.equal(await third, 'stopped');
});
