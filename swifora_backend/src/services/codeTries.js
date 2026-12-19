// Tries at a payment code (a driver's commission, a store's bill): one try
// is taken, in one write, before the code is compared, so codes sent
// together cannot get past the limit (the old read-then-write let a burst
// of guesses through on one count). The account keeps
// `<path>.codeFailures` and `<path>.codeLockedUntil`.

function fields(path) {
  return { failures: `${path}.codeFailures`, lockedUntil: `${path}.codeLockedUntil` };
}

function notLocked(path, now) {
  const { lockedUntil } = fields(path);
  return { $or: [{ [lockedUntil]: null }, { [lockedUntil]: { $lte: now } }] };
}

function valueAt(doc, path) {
  return path.split('.').reduce((value, key) => (value == null ? value : value[key]), doc);
}

/**
 * Takes one try for the account [filter] of [Model]. Returns
 * `{ ok: true, used }` (the tries taken, this one included), or
 * `{ ok: false, lockedUntil }` when the account is locked: by now, or
 * because the tries were used up (it is locked for [lockMs] then).
 */
async function takeCodeTry({ Model, filter, path, max, lockMs, now = new Date() }) {
  const { failures, lockedUntil } = fields(path);
  const taken = await Model.findOneAndUpdate(
    { ...filter, ...notLocked(path, now), [failures]: { $not: { $gte: max } } },
    { $inc: { [failures]: 1 } },
    { returnDocument: 'after', projection: { [path]: 1 } },
  ).lean();
  if (taken) return { ok: true, used: Number(valueAt(taken, failures)) || 1 };
  // Used up without a lock yet: lock now.
  await lockCodeTries({ Model, filter, path, max, lockMs, now });
  const current = await Model.findOne(filter).select(path).lean();
  return { ok: false, lockedUntil: valueAt(current, lockedUntil) || new Date(now.getTime() + lockMs) };
}

/** The last try was wrong: locked for [lockMs], the count starts again. */
async function lockCodeTries({ Model, filter, path, max, lockMs, now = new Date() }) {
  const { failures, lockedUntil } = fields(path);
  const until = new Date(now.getTime() + lockMs);
  await Model.updateOne(
    { ...filter, ...notLocked(path, now), [failures]: { $gte: max } },
    { $set: { [failures]: 0, [lockedUntil]: until } },
  );
  return until;
}

/** The code was right: the try taken for it is given back. */
function giveBackCodeTry({ Model, filter, path }) {
  const { failures } = fields(path);
  return Model.updateOne({ ...filter, [failures]: { $gt: 0 } }, { $inc: { [failures]: -1 } });
}

/**
 * The same for a code kept on the document itself, with its tries in
 * [attemptsField] and its pause in [lockedField] (a customer's delivery
 * code, a store's hand-over code). One try is taken in one write before the
 * code is compared; the last try allowed pauses the code as it is taken.
 * Returns `{ doc, used, lastTry, lockedUntil }` with [select] read from the
 * document, or `{ locked: until }` when it is paused (by an earlier guess or
 * one sent at the same moment), or `{ gone: true }` when [filter] no longer
 * matches.
 */
async function takeFieldTry({ Model, filter, attemptsField, lockedField, max, lockMs, select, now = new Date() }) {
  const open = { ...filter, $or: [{ [lockedField]: null }, { [lockedField]: { $lte: now } }] };
  const lockedUntil = new Date(now.getTime() + lockMs);
  const projection = `${select} ${attemptsField}`;
  let doc = await Model.findOneAndUpdate(
    { ...open, [attemptsField]: { $not: { $gte: max - 1 } } },
    { $inc: { [attemptsField]: 1 } },
    { returnDocument: 'after' },
  ).select(projection).lean();
  if (doc) return { doc, used: Number(doc[attemptsField]) || 1, lastTry: false, lockedUntil };
  doc = await Model.findOneAndUpdate(
    { ...open, [attemptsField]: { $gte: max - 1 } },
    { $set: { [attemptsField]: 0, [lockedField]: lockedUntil } },
    { returnDocument: 'after' },
  ).select(projection).lean();
  if (doc) return { doc, used: max, lastTry: true, lockedUntil };
  const current = await Model.findOne(filter).select(lockedField).lean();
  if (!current) return { gone: true };
  return { locked: current[lockedField] && current[lockedField] > now ? current[lockedField] : lockedUntil };
}

module.exports = { takeCodeTry, lockCodeTries, giveBackCodeTry, takeFieldTry };
