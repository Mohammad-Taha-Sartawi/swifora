// Emails the server's operator about the scheduled backup
// (deployment/backup/swifora-backup): a run that failed, no successful
// backup for too long, or a test message. Sent with the backend's own SMTP
// settings, read from its environment file.
//
// usage: node src/scripts/backupAlert.js <failed|late|test> --env-file <file>
//          [--last <ISO time of the last successful backup>]
//          [--max-age-hours <n>] [--host <name>] [--local-repository]
//
// The recipient is BACKUP_ALERT_TO (from the backup settings, passed in the
// environment) or else ADMIN_OWNER_EMAIL from the backend's file.
const fs = require('fs');
const os = require('os');
const dotenv = require('dotenv');

const { loadPasswordRecoveryMailConfig } = require('../config');
const { createPasswordRecoveryMailer } = require('../services/passwordRecoveryMailer');

const KINDS = new Set(['failed', 'late', 'test']);
const TIME_ZONE = 'Asia/Hebron';

function parseArgs(argv) {
  const [kind, ...rest] = argv;
  if (!KINDS.has(kind)) {
    throw new Error('Usage: backupAlert.js <failed|late|test> --env-file <file> [--last <time>] [--max-age-hours <n>] [--host <name>] [--local-repository]');
  }
  const options = { kind, localRepository: false };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === '--local-repository') {
      options.localRepository = true;
    } else if (['--env-file', '--last', '--max-age-hours', '--host'].includes(flag) && i + 1 < rest.length) {
      options[flag.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = rest[i + 1];
      i += 1;
    } else {
      throw new Error(`Unknown or incomplete option: ${flag}`);
    }
  }
  if (!options.envFile) throw new Error('--env-file is required');
  return options;
}

/** "2026-12-03 02:30" in Palestine time, or null for a missing/bad time. */
function palestineTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!value || Number.isNaN(date.getTime())) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

function hoursAgo(value, now) {
  const time = new Date(value).getTime();
  if (!value || Number.isNaN(time)) return null;
  return Math.max(0, Math.floor((now.getTime() - time) / (60 * 60 * 1000)));
}

/** Subject and text of the alert (Arabic, as read by the owner). */
function backupAlertMessage({
  kind,
  host = os.hostname(),
  lastBackupAt = null,
  maxAgeHours = 26,
  localRepository = false,
  now = new Date(),
}) {
  const last = palestineTime(lastBackupAt);
  const lastLine = last
    ? `آخر نسخة احتياطية ناجحة: ${last} بتوقيت فلسطين (قبل ${hoursAgo(lastBackupAt, now)} ساعة).`
    : 'لا توجد أي نسخة احتياطية ناجحة حتى الآن.';
  const logLine = 'لمعرفة السبب على الخادم: sudo journalctl -u swifora-backup -n 100';
  const localLine = localRepository
    ? 'تنبيه: النسخ محفوظة على قرص الخادم نفسه فقط، ولن تحمي البيانات إذا تعطّل الخادم. أضف مكان تخزين خارجياً في إعدادات النسخ الاحتياطي.'
    : null;

  let subject;
  let lines;
  if (kind === 'failed') {
    subject = 'تنبيه سويفورا: فشلت النسخة الاحتياطية';
    lines = [
      `فشلت النسخة الاحتياطية لبيانات سويفورا (قاعدة البيانات ووثائق السائقين والصور) على الخادم ${host} في ${palestineTime(now)} بتوقيت فلسطين.`,
      lastLine,
      'النسخ السابقة ما زالت محفوظة، لكن البيانات الجديدة غير محفوظة حتى تنجح نسخة جديدة.',
      logLine,
    ];
  } else if (kind === 'late') {
    subject = 'تنبيه سويفورا: لا توجد نسخة احتياطية حديثة';
    lines = [
      `لم تنجح نسخة احتياطية لبيانات سويفورا على الخادم ${host} خلال آخر ${maxAgeHours} ساعة، والمتوقع نسخة كل ليلة.`,
      lastLine,
      'تأكد أن مؤقت النسخ يعمل: sudo systemctl status swifora-backup.timer',
      logLine,
    ];
  } else {
    subject = 'سويفورا: رسالة تجربة من النسخ الاحتياطي';
    lines = [
      `هذه رسالة تجربة من النسخ الاحتياطي على الخادم ${host}. ستصلك رسالة مثلها إذا فشلت نسخة أو تأخرت.`,
      lastLine,
    ];
  }
  if (localLine) lines.push(localLine);
  return { subject, text: `${lines.join('\n\n')}\n` };
}

/**
 * Values of the backend's environment file, plus BACKUP_ALERT_TO from the
 * backup settings (passed in [env]).
 */
function readEnvFile(file, env = process.env) {
  const values = dotenv.parse(fs.readFileSync(file));
  if (env.BACKUP_ALERT_TO?.trim()) values.BACKUP_ALERT_TO = env.BACKUP_ALERT_TO.trim();
  return values;
}

function alertRecipient(env) {
  const to = (env.BACKUP_ALERT_TO || env.ADMIN_OWNER_EMAIL || '').trim();
  if (!to) throw new Error('No recipient: set BACKUP_ALERT_TO in the backup settings or ADMIN_OWNER_EMAIL in the backend environment.');
  return to;
}

async function sendBackupAlert(argv, {
  env = process.env,
  now = new Date(),
  createMailer = createPasswordRecoveryMailer,
} = {}) {
  const options = parseArgs(argv);
  const merged = readEnvFile(options.envFile, env);
  const to = alertRecipient(merged);
  const message = backupAlertMessage({
    kind: options.kind,
    host: options.host || os.hostname(),
    lastBackupAt: options.last && options.last !== 'none' ? options.last : null,
    maxAgeHours: Number(options.maxAgeHours) || 26,
    localRepository: options.localRepository,
    now,
  });
  const mailer = createMailer({ config: loadPasswordRecoveryMailConfig(merged) });
  await mailer.sendOperatorAlert({ to, ...message });
  return { to, ...message };
}

if (require.main === module) {
  sendBackupAlert(process.argv.slice(2))
    .then(({ to, subject }) => console.log(`Backup alert sent to ${to}: ${subject}`))
    .catch((error) => {
      console.error(`Backup alert failed: ${error.message}`);
      process.exitCode = 1;
    });
}

module.exports = {
  parseArgs,
  backupAlertMessage,
  readEnvFile,
  alertRecipient,
  sendBackupAlert,
};
