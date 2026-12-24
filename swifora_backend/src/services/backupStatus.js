'use strict';

// The light of the nightly backup (the owner, 2026-12-24): green or red with
// the time and size of the last good one. The backup runs as root, outside
// this program (deployment/mongodb/swifora-mongo-backup, or deployment/backup/
// swifora-backup once installed) and leaves a small file that everyone on
// the server may read: { result, at, lastGoodAt, lastGoodBytes }. No path,
// address or password is in it, and none is shown here.
const fs = require('node:fs');
const ServerHealthAlert = require('../models/ServerHealthAlert');
const { notifyAdmins } = require('./adminAlerts');
const { formatDateTime } = require('./displayTime');

const DEFAULT_FILE = '/var/lib/swifora-backup-status/status.json';
const HOUR_MS = 60 * 60 * 1000;
// One runs every night: two hours of delay is still the same night's.
const MAX_AGE_HOURS = 26;
const REMIND_MS = 24 * HOUR_MS;
const MAX_FILE_BYTES = 4096;
// A clock a little ahead; anything later was not written by the backup.
const FUTURE_MS = 10 * 60 * 1000;

const statusFile = () => String(process.env.SWIFORA_BACKUP_STATUS || '').trim() || DEFAULT_FILE;

/** What the script wrote, or null when it is not what the script writes. */
function parseStatus(text, now) {
  let written;
  try {
    written = JSON.parse(text);
  } catch {
    return null;
  }
  const time = (value) => {
    const at = typeof value === 'string' ? new Date(value) : null;
    return at && !Number.isNaN(at.getTime()) && at.getTime() <= now + FUTURE_MS ? at : null;
  };
  const at = time(written?.at);
  if (!at || !['ok', 'failed'].includes(written.result)) return null;
  const lastGoodAt = time(written.lastGoodAt);
  const bytes = written.lastGoodBytes;
  return {
    at,
    failed: written.result === 'failed',
    lastGoodAt,
    lastGoodBytes: lastGoodAt && Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null,
  };
}

/**
 * { light: 'unknown' | 'ok' | 'bad', reason: '' | 'failed' | 'late' |
 *   'unreadable', at, lastGoodAt, lastGoodBytes, maxAgeHours }.
 * unknown: the script has not written its file yet.
 */
async function backupStatus({ now = Date.now(), file = statusFile() } = {}) {
  const none = { at: null, lastGoodAt: null, lastGoodBytes: null, maxAgeHours: MAX_AGE_HOURS };
  let text;
  try {
    const { size } = await fs.promises.stat(file);
    text = size <= MAX_FILE_BYTES ? await fs.promises.readFile(file, 'utf8') : '';
  } catch (error) {
    if (error.code === 'ENOENT') return { light: 'unknown', reason: '', ...none };
    text = '';
  }
  const status = parseStatus(text, now);
  if (!status) return { light: 'bad', reason: 'unreadable', ...none };
  const late = !status.lastGoodAt || now - status.lastGoodAt.getTime() > MAX_AGE_HOURS * HOUR_MS;
  const reason = status.failed ? 'failed' : late ? 'late' : '';
  const { at, lastGoodAt, lastGoodBytes } = status;
  return { light: reason ? 'bad' : 'ok', reason, at, lastGoodAt, lastGoodBytes, maxAgeHours: MAX_AGE_HOURS };
}

/** What the owner reads on the phone. */
function alertText({ reason, lastGoodAt }) {
  const what = {
    failed: 'آخر نسخة احتياطية ما نجحت.',
    late: `صار أكثر من ${MAX_AGE_HOURS} ساعة ما انعملت نسخة احتياطية.`,
    unreadable: 'ما قدرنا نعرف إذا النسخة الاحتياطية انعملت.',
  }[reason];
  return `${what} ${lastGoodAt ? `آخر نسخة منيحة: ${formatDateTime(lastGoodAt)}.` : 'ما في أي نسخة منيحة لسا.'}`;
}

/**
 * One look at the file: red tells the owner's devices, and again every day
 * it stays red. What was told is kept, so a restart does not repeat it; an
 * alert that reached no device is tried again at the next look.
 */
async function checkBackup({ now = Date.now(), notify = notifyAdmins, file } = {}) {
  const status = await backupStatus({ now, ...(file ? { file } : {}) });
  const bad = status.light === 'bad';
  const kept = await ServerHealthAlert.findOne({ resource: 'backup' }).lean();
  let notifiedAt = bad ? kept?.notifiedAt || null : null;
  if (bad && (!notifiedAt || now - notifiedAt.getTime() >= REMIND_MS)) {
    const result = await notify('backup', { now, body: alertText(status) });
    if (result?.sent > 0) notifiedAt = new Date(now);
  }
  if (!bad && !kept) return status;
  await ServerHealthAlert.updateOne(
    { resource: 'backup' },
    { $set: { level: bad ? 'critical' : 'ok', notifiedAt } },
    { upsert: true },
  );
  return status;
}

module.exports = { MAX_AGE_HOURS, alertText, backupStatus, checkBackup, parseStatus };
