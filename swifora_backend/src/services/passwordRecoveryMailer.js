const nodemailer = require('nodemailer');

const {
  loadPasswordRecoveryMailConfig,
} = require('../config');
const { isPhoneSignIn } = require('./phoneSignIn');
const { emailWords } = require('./emailTexts');
const { watchedMailer } = require('./failedMails');

function createPasswordRecoveryMailer({
  config =
    loadPasswordRecoveryMailConfig(),

  nodemailerModule =
    nodemailer,
} = {}) {
  const {
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpFrom,
    smtpUser,
    smtpPass,
  } = config;

  const transportOptions = {
    host: smtpHost,
    port: smtpPort,
    secure: smtpSecure,

    // Explicit STARTTLS transports must fail closed if
    // encryption cannot be negotiated.
    requireTLS:
      !smtpSecure,

    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
    },
  };

  if (
    smtpUser
    && smtpPass
  ) {
    transportOptions.auth = {
      user: smtpUser,
      pass: smtpPass,
    };
  }

  const transporter =
    nodemailerModule.createTransport(
      transportOptions,
    );

  // A customer without an email has a sign-in name, not a mailbox
  // (services/phoneSignIn.js): nothing is sent to it.
  async function deliver(mail) {
    return isPhoneSignIn(mail.to) ? null : transporter.sendMail(mail);
  }

  /** To a user: the words of emailTexts.js, with [parts] written in. */
  async function sendWords(to, key, parts) {
    return deliver({ from: smtpFrom, to, ...await emailWords(key, parts) });
  }

  const sendRecoveryCode = ({ to, code }) => sendWords(to, 'recovery_code', { الرمز: code });

  const sendPasswordChangedNotice = ({ to }) => sendWords(to, 'password_changed', {});

  const sendSupportReply = ({ to, name, text }) => sendWords(to, 'support_reply', { الاسم: name, الرد: text });

  // A driver's or store's sign-up the team refused, with the reason.
  const sendSignupRejected = ({ to, name, kind, reason }) => sendWords(
    to, kind === 'store' ? 'signup_rejected_store' : 'signup_rejected_driver', { الاسم: name, السبب: reason },
  );

  // A driver's or store's sign-up the team accepted: they can sign in now.
  const sendSignupApproved = ({ to, name, kind }) => sendWords(
    to, kind === 'store' ? 'signup_approved_store' : 'signup_approved_driver', { الاسم: name },
  );

  // The link that confirms a new account's email (services/emailVerification.js).
  const sendEmailVerification = ({ to, name, link }) => sendWords(to, 'email_verification', { الاسم: name, الرابط: link });

  // The link that confirms a deletion request sent from the web page
  // /delete-account (services/webDeletion.js).
  const sendDeletionConfirmation = ({ to, name, link }) => sendWords(to, 'deletion_confirmation', { الاسم: name, الرابط: link });

  // «نسيت كلمة المرور؟» on the dashboard, for the owner
  // (services/adminPasswordReset.js).
  async function sendAdminPasswordReset({
    to,
    name,
    link,
  }) {
    return deliver({
      from: smtpFrom,
      to,
      subject:
        'إعادة تعيين كلمة مرور لوحة تحكم Swifora',
      text:
        `مرحباً ${name || ''}،\n\n`
        + 'وصلنا طلب لإعادة تعيين كلمة مرور حسابك في لوحة تحكم Swifora. لاختيار كلمة مرور جديدة افتح الرابط التالي:\n\n'
        + `${link}\n\n`
        + 'الرابط صالح لمدة 30 دقيقة ويعمل مرة واحدة فقط. بعد تغيير كلمة المرور يُسجَّل خروجك من كل الأجهزة، وتبقى المصادقة الثنائية مطلوبة عند الدخول.\n'
        + 'إن لم تطلب ذلك فتجاهل هذه الرسالة، ولن يتغير شيء.\n\n'
        + 'فريق Swifora',
    });
  }

  async function sendAdminPasswordChanged({
    to,
    name,
  }) {
    return deliver({
      from: smtpFrom,
      to,
      subject:
        'تم تغيير كلمة مرور لوحة تحكم Swifora',
      text:
        `مرحباً ${name || ''}،\n\n`
        + 'تم تغيير كلمة مرور حسابك في لوحة تحكم Swifora عبر رابط إعادة التعيين، وسُجّل خروجك من كل الأجهزة.\n'
        + 'إن لم تكن أنت فادخل فوراً إلى بريدك واطلب رابطاً جديداً لتغيير كلمة المرور، وراجع سجل النشاط.\n\n'
        + 'فريق Swifora',
    });
  }

  // Notices to whoever runs the server (for example a failed backup), and
  // the owner's trial of an email he is writing (routes/adminTexts.js).
  async function sendOperatorAlert({
    to,
    subject,
    text,
  }) {
    return deliver({
      from: smtpFrom,
      to,
      subject,
      text,
    });
  }

  return {
    sendRecoveryCode,
    sendPasswordChangedNotice,
    sendSupportReply,
    sendSignupRejected,
    sendSignupApproved,
    sendEmailVerification,
    sendDeletionConfirmation,
    sendAdminPasswordReset,
    sendAdminPasswordChanged,
    sendOperatorAlert,
  };
}

let defaultMailer = null;

// What fails to go out is kept for the owner's «الأعطال» page.
const mailer = watchedMailer(() => {
  if (!defaultMailer) {
    defaultMailer =
      createPasswordRecoveryMailer();
  }

  return defaultMailer;
});

function getPasswordRecoveryMailer() {
  return mailer;
}

/** Tests: what sends the server's emails (null: the real one). */
function setMailerForTests(fake) {
  defaultMailer = fake;
}

module.exports = {
  createPasswordRecoveryMailer,
  getPasswordRecoveryMailer,
  setMailerForTests,
};
