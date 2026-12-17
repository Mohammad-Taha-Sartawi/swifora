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

module.exports = { takeCodeTry, lockCodeTries, giveBackCodeTry };
