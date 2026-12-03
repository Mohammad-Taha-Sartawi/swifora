// The backup's alert email (src/scripts/backupAlert.js): what the owner
// reads when a backup fails, is late, or is still kept on the server only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  backupAlertMessage,
  readEnvFile,
  alertRecipient,
  sendBackupAlert,
  parseArgs,
} = require('../src/scripts/backupAlert');

const NOW = new Date('2026-12-03T06:00:00Z'); // 08:00 in Palestine

test('a failed backup says when, what was not saved, and where to look', () => {
  const { subject, text } = backupAlertMessage({
    kind: 'failed',
    host: 'mail',
    lastBackupAt: '2026-12-02T00:31:00Z',
    now: NOW,
  });
  assert.match(subject, /فشلت النسخة الاحتياطية/);
  assert.match(text, /الخادم mail/);
  assert.match(text, /2026-12-02 02:31 بتوقيت فلسطين \(قبل 29 ساعة\)/);
  assert.match(text, /journalctl -u swifora-backup/);
  assert.doesNotMatch(text, /قرص الخادم نفسه/);
});

test('a late backup names the limit, and says when none ever succeeded', () => {
  const late = backupAlertMessage({ kind: 'late', host: 'mail', maxAgeHours: 26, now: NOW });
  assert.match(late.subject, /لا توجد نسخة احتياطية حديثة/);
  assert.match(late.text, /خلال آخر 26 ساعة/);
  assert.match(late.text, /لا توجد أي نسخة احتياطية ناجحة حتى الآن/);
  assert.match(late.text, /systemctl status swifora-backup\.timer/);
});

test('every alert reminds the owner while backups are on the server only', () => {
  for (const kind of ['failed', 'late', 'test']) {
    const { text } = backupAlertMessage({ kind, localRepository: true, now: NOW });
    assert.match(text, /على قرص الخادم نفسه فقط/, kind);
  }
});

function envFile(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-alert-'));
  const file = path.join(dir, 'swifora.env');
  fs.writeFileSync(file, contents);
  return file;
}

const BACKEND_ENV = [
  '# backend settings (systemd syntax)',
  'MONGODB_URI="mongodb://u:p@127.0.0.1:27017/stars_delivery?replicaSet=rs0&authSource=admin"',
  'SMTP_HOST=mail.swifora.com',
  'SMTP_PORT=587',
  'SMTP_SECURE=false',
  'SMTP_FROM=Swifora <no-reply@swifora.com>',
  'SMTP_USER=no-reply@swifora.com',
  'SMTP_PASS=secret-value',
  'ADMIN_OWNER_EMAIL=owner@example.test',
  '',
].join('\n');

test('the recipient is BACKUP_ALERT_TO, else the dashboard owner', () => {
  const file = envFile(BACKEND_ENV);
  assert.equal(alertRecipient(readEnvFile(file, {})), 'owner@example.test');
  assert.equal(
    alertRecipient(readEnvFile(file, { BACKUP_ALERT_TO: ' ops@example.test ' })),
    'ops@example.test',
  );
  // Values with spaces, <> and & read as written.
  const values = readEnvFile(file, {});
  assert.equal(values.SMTP_FROM, 'Swifora <no-reply@swifora.com>');
  assert.match(values.MONGODB_URI, /&authSource=admin$/);
  assert.throws(() => alertRecipient({}), /No recipient/);
});

test('the alert goes out through the backend SMTP settings', async () => {
  const file = envFile(BACKEND_ENV);
  const sent = [];
  let usedConfig;
  const result = await sendBackupAlert(
    ['failed', '--env-file', file, '--last', 'none', '--host', 'mail', '--local-repository'],
    {
      env: {},
      now: NOW,
      createMailer: ({ config }) => {
        usedConfig = config;
        return { sendOperatorAlert: async (message) => { sent.push(message); } };
      },
    },
  );
  assert.equal(usedConfig.smtpHost, 'mail.swifora.com');
  assert.equal(usedConfig.smtpPort, 587);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.test');
  assert.match(sent[0].subject, /فشلت/);
  assert.match(sent[0].text, /لا توجد أي نسخة احتياطية ناجحة/);
  assert.match(sent[0].text, /على قرص الخادم نفسه فقط/);
  assert.equal(result.to, 'owner@example.test');
});

test('the mailer sends operator alerts as written', async () => {
  const { createPasswordRecoveryMailer } = require('../src/services/passwordRecoveryMailer');
  const mails = [];
  const mailer = createPasswordRecoveryMailer({
    config: {
      smtpHost: 'mail.swifora.com', smtpPort: 587, smtpSecure: false,
      smtpFrom: 'no-reply@swifora.com', smtpUser: '', smtpPass: '',
    },
    nodemailerModule: { createTransport: () => ({ sendMail: async (m) => { mails.push(m); } }) },
  });
  await mailer.sendOperatorAlert({ to: 'owner@example.test', subject: 'S', text: 'T' });
  assert.deepEqual(mails, [{ from: 'no-reply@swifora.com', to: 'owner@example.test', subject: 'S', text: 'T' }]);
});

test('unknown alert kinds and options are refused', () => {
  assert.throws(() => parseArgs(['other', '--env-file', 'x']), /Usage/);
  assert.throws(() => parseArgs(['late']), /--env-file is required/);
  assert.throws(() => parseArgs(['late', '--env-file', 'x', '--bogus']), /Unknown/);
});
