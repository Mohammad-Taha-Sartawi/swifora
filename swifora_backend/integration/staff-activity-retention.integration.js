// The staff log keeps each line 60 days, then MongoDB deletes it (owner,
// 2026-12-12; it was two years). A database made before keeps the old
// index until start-up changes it, on a real MongoDB (in-memory).
const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

const StaffActivity = require('../src/models/StaffActivity');
const { applyStaffActivityRetention, staffActivityKeepSeconds } = require('../src/services/staffActivity');

const SIXTY_DAYS = 60 * 24 * 60 * 60;
const TWO_YEARS = 2 * 365 * 24 * 60 * 60;

let mongoServer;

before(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.2.6', downloadDir: path.join(os.tmpdir(), 'swifora-mongodb-binaries') },
  });
  await mongoose.connect(mongoServer.getUri('swifora_staff_activity_retention'));
});

after(async () => {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

async function ttlSeconds() {
  const indexes = await StaffActivity.collection.indexes();
  // The TTL index is { at: -1 } alone (others end with at too).
  return indexes.find((index) => index.name === 'at_-1')?.expireAfterSeconds;
}

test('the log keeps 60 days; a database from before is moved to 60 days at start-up', async () => {
  assert.equal(staffActivityKeepSeconds(), SIXTY_DAYS);

  // No log yet (mongoose may have made it on connect): nothing to change.
  await StaffActivity.init();
  await StaffActivity.collection.drop().catch(() => {});
  assert.equal(await applyStaffActivityRetention(), false);

  // The log as it was: kept two years.
  await StaffActivity.collection.createIndex({ at: -1 }, { expireAfterSeconds: TWO_YEARS });
  assert.equal(await ttlSeconds(), TWO_YEARS);
  await assert.rejects(StaffActivity.createIndexes(), /expireAfterSeconds|IndexOptionsConflict|already exists with different options/i);

  assert.equal(await applyStaffActivityRetention(), true);
  assert.equal(await ttlSeconds(), SIXTY_DAYS);
  await StaffActivity.createIndexes();
  assert.equal(await ttlSeconds(), SIXTY_DAYS);
  // Already 60 days: nothing to do.
  assert.equal(await applyStaffActivityRetention(), false);
});

test('an account not allowed collMod (the live one): the old index is dropped and made again', async () => {
  await StaffActivity.collection.dropIndex('at_-1');
  await StaffActivity.collection.createIndex({ at: -1 }, { expireAfterSeconds: TWO_YEARS });
  const db = StaffActivity.db.db;
  const command = db.command.bind(db);
  db.command = async (cmd, ...rest) => {
    if (cmd.collMod) throw Object.assign(new Error('not authorized on stars_delivery to execute command'), { code: 13, codeName: 'Unauthorized' });
    return command(cmd, ...rest);
  };
  try {
    assert.equal(await applyStaffActivityRetention(), true);
  } finally {
    db.command = command;
  }
  assert.equal(await ttlSeconds(), undefined, 'dropped');
  await StaffActivity.createIndexes();
  assert.equal(await ttlSeconds(), SIXTY_DAYS);
});
