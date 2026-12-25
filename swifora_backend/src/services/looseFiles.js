// The disk and the database are two places, and the server may stop between
// them: a picture saved for a submission that was never written, or an old one
// whose account let go of it a moment before. Neither may stay on the disk: it
// is somebody's ID. So a file is written down here before it is saved or let
// go of (models/LooseFile.js), and what is still written down after an hour is
// looked at again: a file an account, a sign-up or a deleted account holds
// stays, the others are removed.
const DeletedAccount = require('../models/DeletedAccount');
const LooseFile = require('../models/LooseFile');
const PendingProvider = require('../models/PendingProvider');
const User = require('../models/User');
const { deleteProviderDocuments, persistProviderDocumentFiles } = require('./providerDocumentStorage');

const WAIT_MS = 60 * 60 * 1000;
const AT_A_TIME = 200;

const keysOf = (files) => (files || []).map((file) => file.storageKey).filter(Boolean);

/** Writes [files] down, before anything is done with them. */
async function noteLoose(files, now = new Date()) {
  const keys = keysOf(files);
  if (keys.length === 0) return;
  await LooseFile.bulkWrite(keys.map((storageKey) => ({
    updateOne: { filter: { storageKey }, update: { $set: { at: now } }, upsert: true },
  })));
}

/** [files] are where they belong. A failure only means they are looked at again. */
async function settled(files) {
  await LooseFile.deleteMany({ storageKey: { $in: keysOf(files) } })
    .catch((error) => console.error('Loose files not settled:', error.message));
}

/** Saves inspected pictures on the disk; written down till [settled]. */
async function saveFiles(inspected) {
  return persistProviderDocumentFiles(inspected, { beforeWrite: noteLoose });
}

/** Removes [files] nobody holds any more; one that cannot be removed now is tried again by the round. */
async function dropFiles(files) {
  if (keysOf(files).length === 0) return;
  try {
    await deleteProviderDocuments(files);
  } catch (error) {
    console.error('Paper file not removed:', error.code || error.message);
    return;
  }
  await settled(files);
}

async function isHeld(storageKey) {
  const held = await Promise.all([
    User.exists({ $or: [{ 'providerDocuments.storageKey': storageKey }, { 'papersSent.documents.storageKey': storageKey }] }),
    PendingProvider.exists({ 'providerDocuments.storageKey': storageKey }),
    DeletedAccount.exists({ 'documents.storageKey': storageKey }),
  ]);
  return held.some(Boolean);
}

/** One round over what is written down for an hour. Returns how many files were removed. */
async function sweepLooseFiles({ now = new Date() } = {}) {
  const lines = await LooseFile.find({ at: { $lte: new Date(now.getTime() - WAIT_MS) } }).sort({ at: 1 }).limit(AT_A_TIME).lean();
  let removed = 0;
  for (const { storageKey } of lines) {
    if (await isHeld(storageKey)) {
      await settled([{ storageKey }]);
    } else {
      await dropFiles([{ storageKey }]);
      removed += 1;
    }
  }
  return removed;
}

module.exports = { dropFiles, noteLoose, saveFiles, settled, sweepLooseFiles };
