// A scheduled group message that could not be sent is on the owner's page
// «الأعطال» like every round of the server (services/broadcastSchedule.js).
const { afterEach, test } = require('node:test');
const assert = require('node:assert/strict');

const BroadcastMessage = require('../src/models/BroadcastMessage');
const ScheduledBroadcast = require('../src/models/ScheduledBroadcast');
const ServerProblem = require('../src/models/ServerProblem');
const mongoose = require('mongoose');
const { sendDue, startBroadcastSchedule, stopBroadcastSchedule } = require('../src/services/broadcastSchedule');
const { flushProblems, resetProblemsForTesting } = require('../src/services/serverProblems');

afterEach(() => { stopBroadcastSchedule(); resetProblemsForTesting(); });

/** What the page would keep: [{ where, route, count }]. */
async function kept(t) {
  const rows = [];
  t.mock.method(ServerProblem, 'bulkWrite', async (writes) => { rows.push(...writes.map(({ updateOne: { update } }) => ({ where: update.$set.where, count: update.$inc.count }))); return { upsertedCount: 0 }; });
  const state = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
  try { await flushProblems(); } finally { if (state) Object.defineProperty(mongoose.connection, 'readyState', state); else delete mongoose.connection.readyState; }
  return rows;
}

test('one message that failed, and a round that did not start', async (t) => {
  t.mock.method(console, 'error', () => {});
  const taken = [{ _id: new mongoose.Types.ObjectId(), messageId: new mongoose.Types.ObjectId() }];
  const take = t.mock.method(ScheduledBroadcast, 'findOneAndUpdate', () => ({ lean: async () => taken.shift() || null }));
  t.mock.method(BroadcastMessage, 'exists', async () => { throw new Error('not reached'); });
  assert.equal(await sendDue(), 1);
  assert.deepEqual(await kept(t), [{ where: 'الرسائل المجدولة', count: 1 }]);

  t.mock.timers.enable({ apis: ['setInterval'] });
  take.mock.mockImplementation(() => ({ lean: async () => { throw new TypeError('no list'); } }));
  startBroadcastSchedule();
  t.mock.timers.tick(20 * 1000);
  await new Promise(setImmediate);
  assert.deepEqual(await kept(t), [{ where: 'الرسائل المجدولة', count: 1 }]);
});
