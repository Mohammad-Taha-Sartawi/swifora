// The server's own room: disk, memory and processor, how fast the disk
// fills, and an alert to the owner before anything runs out (the owner,
// 2026-12-22). Read every five minutes; the disk is written down once a day
// (models/ServerHealthSample.js) to tell its growth. Shown in the
// dashboard: المزيد ← السيرفر (routes/adminServerHealth.js).
//
// It runs on the server it watches, so it cannot tell that the server
// itself is down: that needs a check from outside.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');
const ServerHealthSample = require('../models/ServerHealthSample');
const ServerHealthAlert = require('../models/ServerHealthAlert');
const { notifyAdmins } = require('./adminAlerts');
const { checkBackup } = require('./backupStatus');
const { noteProblem } = require('./serverProblems');

const FIRST_CHECK_MS = 60 * 1000;
const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const GB = 1024 ** 3;

const RESOURCES = Object.freeze(['disk', 'memory', 'cpu']);
// Percent of each resource. The processor is the 15-minute load against the
// cores: 100 means every core was busy the whole time, more means a queue.
const THRESHOLDS = Object.freeze({
  disk: Object.freeze({ warning: 70, critical: 85 }),
  memory: Object.freeze({ warning: 85, critical: 95 }),
  cpu: Object.freeze({ warning: 100, critical: 200 }),
});
// A level goes down only this far under its line: a reading that hovers
// around the line does not alert again and again.
const CLEAR_MARGIN = 3;
// Memory jumps for a moment (a backup, a deploy): it has to stay high for
// this many readings. The disk does not jump, and the load is an average.
const READINGS_NEEDED = Object.freeze({ disk: 1, memory: 3, cpu: 1 });
// While nothing is done about it, the owner is reminded.
const REMIND_MS = Object.freeze({ warning: 7 * DAY_MS, critical: DAY_MS });

// Growth is told from at least this many days, over the last month.
const GROWTH_MIN_DAYS = 3;
const GROWTH_WINDOW_DAYS = 30;

const RANK = Object.freeze({ ok: 0, warning: 1, critical: 2 });

const UPLOADS_DIR = path.join(__dirname, '..', '..', 'uploads');
// The folders are walked at most once an hour: they may hold many files.
const FOLDERS_TTL_MS = 60 * 60 * 1000;

const percentOf = (used, total) => (total > 0 ? Math.round((used / total) * 1000) / 10 : 0);

/** The level of [percent], given the level it had before. */
function levelFor(resource, percent, previous = 'ok') {
  const lines = THRESHOLDS[resource];
  const reached = (level) => percent >= lines[level]
    - (RANK[previous] >= RANK[level] ? CLEAR_MARGIN : 0);
  if (reached('critical')) return 'critical';
  if (reached('warning')) return 'warning';
  return 'ok';
}

/** Used and free as `df` counts them: what is reserved for root is not free. */
async function readDisk(dir = fs.existsSync(UPLOADS_DIR) ? UPLOADS_DIR : __dirname) {
  const stats = await fs.promises.statfs(dir);
  const used = (stats.blocks - stats.bfree) * stats.bsize;
  const free = stats.bavail * stats.bsize;
  return { used, free, total: used + free, percent: percentOf(used, used + free) };
}

/** Linux: MemAvailable, as memory used for the file cache is given back. */
function parseMeminfo(text) {
  const field = (name) => {
    const match = new RegExp(`^${name}:\\s+(\\d+) kB`, 'm').exec(text);
    return match ? Number(match[1]) * 1024 : null;
  };
  const total = field('MemTotal');
  const available = field('MemAvailable');
  return total && available !== null ? { total, available } : null;
}

async function readMemory() {
  const text = await fs.promises.readFile('/proc/meminfo', 'utf8').catch(() => '');
  const { total, available } = parseMeminfo(text) || { total: os.totalmem(), available: os.freemem() };
  const used = total - available;
  return { used, free: available, total, percent: percentOf(used, total) };
}

function readCpu() {
  const cores = os.cpus().length || 1;
  const load = os.loadavg()[2];
  return { cores, load: Math.round(load * 100) / 100, percent: percentOf(load, cores) };
}

/** Database size on disk (records and indexes), or null when not known. */
async function readDatabaseBytes(connection = mongoose.connection) {
  if (connection.readyState !== 1) return null;
  const stats = await connection.db.command({ dbStats: 1 });
  return (stats.storageSize || 0) + (stats.indexSize || 0);
}

async function folderBytes(dir) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return 0;
    throw err;
  }
  let bytes = 0;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) bytes += await folderBytes(full);
    // A file deleted while the folder is read counts as nothing.
    else if (entry.isFile()) bytes += (await fs.promises.stat(full).catch(() => ({ size: 0 }))).size;
  }
  return bytes;
}

let folders = { at: 0, bytes: null };

/** The uploaded pictures and the drivers' documents kept as files. */
async function readFilesBytes(now = Date.now()) {
  if (folders.bytes !== null && now - folders.at < FOLDERS_TTL_MS) return folders.bytes;
  const documents = String(process.env.PROVIDER_DOCUMENTS_DIR || '').trim();
  const sizes = await Promise.all([UPLOADS_DIR, documents].filter(Boolean).map(folderBytes));
  folders = { at: now, bytes: sizes.reduce((sum, size) => sum + size, 0) };
  return folders.bytes;
}

async function readServer(now = Date.now()) {
  // A size that cannot be read must not hide how full the disk is.
  const optional = (promise) => promise.catch(() => null);
  const [disk, memory, databaseBytes, filesBytes] = await Promise.all([
    readDisk(),
    readMemory(),
    optional(readDatabaseBytes()),
    optional(readFilesBytes(now)),
  ]);
  return { disk, memory, cpu: readCpu(), databaseBytes, filesBytes };
}

/**
 * How fast the disk fills, from [samples] (oldest first), and in how many
 * days it reaches the critical line. null until enough days are written
 * down; daysLeft is null when it is not growing.
 */
function diskGrowth(samples, disk) {
  const last = samples[samples.length - 1];
  const first = last && samples.find((s) => last.at - s.at <= GROWTH_WINDOW_DAYS * DAY_MS);
  const days = first ? (last.at - first.at) / DAY_MS : 0;
  if (days < GROWTH_MIN_DAYS) return null;
  const perDay = (last.diskUsed - first.diskUsed) / days;
  const line = (disk.total * THRESHOLDS.disk.critical) / 100;
  return {
    days: Math.round(days),
    bytesPerDay: Math.round(perDay),
    daysLeft: perDay > 0 ? Math.max(0, Math.floor((line - disk.used) / perDay)) : null,
  };
}

const gb = (bytes) => `${(bytes / GB).toFixed(1)} GB`;

/** What the owner reads on the phone. */
function alertText(resource, level, reading) {
  const now = level === 'critical';
  if (resource === 'disk') {
    return `مساحة السيرفر امتلأت ${Math.round(reading.percent)}%، والباقي ${gb(reading.free)}. ${now
      ? 'زد المساحة الآن قبل أن يتوقف التطبيق.' : 'ابدأ التخطيط لزيادة المساحة.'}`;
  }
  if (resource === 'memory') {
    return `ذاكرة السيرفر مستخدمة ${Math.round(reading.percent)}% منذ أكثر من 10 دقائق. ${now
      ? 'قد يتوقف التطبيق، راجع السيرفر الآن.' : 'إن تكرر ذلك فالسيرفر يحتاج ذاكرة أكبر.'}`;
  }
  return `معالج السيرفر تحت ضغط متواصل منذ ربع ساعة. ${now
    ? 'التطبيق بطيء على المستخدمين، راجع السيرفر الآن.' : 'إن تكرر ذلك فالسيرفر يحتاج قدرة أكبر.'}`;
}

// Readings in a row above the kept level, for each resource.
const rising = new Map();

/**
 * Compares one reading with the kept level: keeps the new level, and tells
 * the owner when it rose or when a reminder is due. An alert that reached
 * no device is tried again at the next check.
 */
async function updateAlert(resource, reading, { now = Date.now(), notify = notifyAdmins } = {}) {
  const kept = await ServerHealthAlert.findOne({ resource }).lean();
  const before = kept?.level || 'ok';
  let level = levelFor(resource, reading.percent, before);
  const readings = RANK[level] > RANK[before] ? (rising.get(resource) || 0) + 1 : 0;
  rising.set(resource, readings);
  if (readings > 0 && readings < READINGS_NEEDED[resource]) level = before;

  const rose = RANK[level] > RANK[before];
  let notifiedAt = level === 'ok' || rose ? null : kept?.notifiedAt || null;
  const due = level !== 'ok' && (!notifiedAt || now - notifiedAt.getTime() >= REMIND_MS[level]);
  if (due) {
    const result = await notify('server-health', {
      now,
      body: alertText(resource, level, reading),
      tag: `${resource}-${level}`,
    });
    if (result?.sent > 0) notifiedAt = new Date(now);
  }
  await ServerHealthAlert.updateOne(
    { resource },
    { $set: { level, percent: reading.percent, notifiedAt } },
    { upsert: true },
  );
  return level;
}

async function saveSample(server, now) {
  const at = new Date(now);
  await ServerHealthSample.updateOne(
    { day: at.toISOString().slice(0, 10) },
    {
      $set: {
        at,
        diskUsed: server.disk.used,
        diskTotal: server.disk.total,
        databaseBytes: server.databaseBytes,
        filesBytes: server.filesBytes,
      },
    },
    { upsert: true },
  );
}

/** One round: read, write the day down, alert. */
async function runServerHealthCheck({ now = Date.now(), notify = notifyAdmins, read = readServer } = {}) {
  const server = await read(now);
  await saveSample(server, now);
  for (const resource of RESOURCES) await updateAlert(resource, server[resource], { now, notify });
  return server;
}

/** What the dashboard shows (routes/adminServerHealth.js). */
async function serverHealth({ now = Date.now(), read = readServer } = {}) {
  const since = new Date(now - (GROWTH_WINDOW_DAYS + 1) * DAY_MS);
  const [server, samples, alerts] = await Promise.all([
    read(now),
    ServerHealthSample.find({ at: { $gte: since } }).sort({ at: 1 }).select('at diskUsed').lean(),
    serverAlerts(),
  ]);
  const kept = new Map(alerts.map((alert) => [alert.resource, alert.level]));
  const withLevel = (resource) => ({
    ...server[resource],
    level: levelFor(resource, server[resource].percent, kept.get(resource) || 'ok'),
    thresholds: THRESHOLDS[resource],
  });
  return {
    checkedAt: new Date(now),
    disk: withLevel('disk'),
    memory: withLevel('memory'),
    cpu: withLevel('cpu'),
    databaseBytes: server.databaseBytes,
    filesBytes: server.filesBytes,
    growth: diskGrowth(samples, server.disk),
    alerts,
  };
}

/** The resources above their line now, the worst first (the banner). */
async function serverAlerts() {
  const rows = await ServerHealthAlert.find({ resource: { $in: RESOURCES }, level: { $ne: 'ok' } }).select('resource level percent').lean();
  return rows
    .map(({ resource, level, percent }) => ({ resource, level, percent }))
    .sort((a, b) => RANK[b.level] - RANK[a.level]
      || RESOURCES.indexOf(a.resource) - RESOURCES.indexOf(b.resource));
}

let firstTimer = null;
let checkTimer = null;

/** Checks (the backup too) soon after the start, then every five minutes while connected. */
function startServerHealthChecks({ isConnected = () => true } = {}) {
  if (checkTimer) return;
  let running = false;
  const step = (name, run) => run().catch((err) => {
    noteProblem(err, { source: 'server check' });
    console.error(`${name} check failed:`, String(err?.message || err).split('\n')[0]);
  });
  const tick = async () => {
    if (running || !isConnected()) return;
    running = true;
    await step('Server health', runServerHealthCheck);
    await step('Backup', checkBackup);
    running = false;
  };
  firstTimer = setTimeout(tick, FIRST_CHECK_MS);
  firstTimer.unref?.();
  checkTimer = setInterval(tick, CHECK_INTERVAL_MS);
  checkTimer.unref?.();
}

/** Stops the checks (server shutdown). */
function stopServerHealthChecks() {
  clearTimeout(firstTimer);
  clearInterval(checkTimer);
  firstTimer = null;
  checkTimer = null;
}

function resetForTesting() {
  rising.clear();
  folders = { at: 0, bytes: null };
}

module.exports = {
  THRESHOLDS,
  REMIND_MS,
  alertText,
  diskGrowth,
  folderBytes,
  levelFor,
  parseMeminfo,
  readServer,
  resetForTesting,
  runServerHealthCheck,
  serverAlerts,
  serverHealth,
  startServerHealthChecks,
  stopServerHealthChecks,
};
