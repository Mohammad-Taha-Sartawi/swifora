const nodemailer = require('nodemailer');

const {
  loadPasswordRecoveryMailConfig,
} = require('../config');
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

  async function sendRecoveryCode({
    to,
    code,
  }) {
    return transporter.sendMail({
      from: smtpFrom,
      to,
      subject:
        'Swifora password recovery code',
      text:
        `Your Swifora password recovery code is ${code}.\n\n`
        + 'This code expires in 10 minutes and can be used only once.\n\n'
        + 'If you did not request a password reset, ignore this email.',
    });
  }

  async function sendPasswordChangedNotice({
    to,
  }) {
    return transporter.sendMail({
      from: smtpFrom,
      to,
      subject:
        'Swifora password changed',
      text:
        'Your Swifora password was changed using the password recovery flow.\n\n'
        + 'If you did not perform this action, contact support immediately.',
    });
  }

  async function sendSupportReply({
    to,
    name,
    text,
  }) {
    return transporter.sendMail({
      from: smtpFrom,
      to,
      subject:
        'رد فريق دعم Swifora',
      text:
        `مرحباً ${name || ''}،\n\n${text}\n\n`
        + 'يمكنك متابعة المحادثة من نافذة "التواصل مع الدعم" في تطبيق Swifora.\n\n'
        + 'فريق Swifora',
    });
  }

  // A driver's or store's sign-up the team refused, with the reason.
  async function sendSignupRejected({
    to,
    name,
    kind,
    reason,
  }) {
    const what = kind === 'store' ? 'طلب تسجيل متجرك' : 'طلب تسجيلك كسائق';
    return transporter.sendMail({
      from: smtpFrom,
      to,
      subject:
        'طلب التسجيل في Swifora',
      text:
        `مرحباً ${name || ''}،\n\n`
        + `نأسف، لم تتم الموافقة على ${what} في Swifora.\n`
        + `السبب: ${reason}\n\n`
        + 'يمكنك التسجيل من جديد من التطبيق بعد معالجة السبب.\n\n'
        + 'فريق Swifora',
    });
  }

  // A driver's or store's sign-up the team accepted: they can sign in now.
  async function sendSignupApproved({
    to,
    name,
    kind,
  }) {
    const what = kind === 'store' ? 'طلب تسجيل متجرك' : 'طلب تسجيلك كسائق';
    const next = kind === 'store'
      ? 'سجّل دخولك في تطبيق Swifora بنفس البريد وكلمة المرور، ثم افتح متجرك لتبدأ باستقبال الطلبات.'
      : 'سجّل دخولك في تطبيق Swifora بنفس البريد وكلمة المرور، ثم شغّل «استقبال الطلبات» لتبدأ.';
    return transporter.sendMail({
      from: smtpFrom,
      to,
      subject:
        'تم قبول تسجيلك في Swifora',
      text:
        `مرحباً ${name || ''}،\n\n`
        + `يسعدنا إخبارك بأنه تم قبول ${what} في Swifora.\n`
        + `${next}\n\n`
        + 'فريق Swifora',
    });
  }

  // The link that confirms a new account's email (services/emailVerification.js).
  async function sendEmailVerification({
    to,
    name,
    link,
  }) {
    return transporter.sendMail({
      from: smtpFrom,
      to,
      subject:
        'أكّد بريدك الإلكتروني في Swifora',
      text:
        `مرحباً ${name || ''}،\n\n`
        + 'شكراً لتسجيلك في Swifora. لتأكيد أن هذا البريد لك، افتح الرابط التالي:\n\n'
        + `${link}\n\n`
        + 'الرابط صالح لمدة 24 ساعة ويعمل مرة واحدة فقط.\n'
        + 'إن لم تسجّل في Swifora فتجاهل هذه الرسالة.\n\n'
        + 'فريق Swifora',
    });
  }

  // The link that confirms a deletion request sent from the web page
  // /delete-account (services/webDeletion.js).
  async function sendDeletionConfirmation({
    to,
    name,
    link,
  }) {
    return transporter.sendMail({
      from: smtpFrom,
      to,
      subject:
        'تأكيد طلب حذف حسابك في Swifora',
      text:
        `مرحباً ${name || ''}،\n\n`
        + 'وصلنا طلب لحذف حسابك في Swifora من صفحة الموقع. لتأكيد أنك صاحب الطلب، افتح الرابط التالي واضغط «تأكيد طلب الحذف»:\n\n'
        + `${link}\n\n`
        + 'الرابط صالح لمدة 24 ساعة ويعمل مرة واحدة فقط. بعد التأكيد يراجع فريق Swifora الطلب ثم يُحذف الحساب.\n'
        + 'إن لم تطلب حذف حسابك فتجاهل هذه الرسالة، ولن يتغير شيء.\n\n'
        + 'فريق Swifora',
    });
  }

  // «نسيت كلمة المرور؟» on the dashboard, for the owner
  // (services/adminPasswordReset.js).
  async function sendAdminPasswordReset({
    to,
    name,
    link,
  }) {
    return transporter.sendMail({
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
    return transporter.sendMail({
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

  // Notices to whoever runs the server (for example a failed backup).
  async function sendOperatorAlert({
    to,
    subject,
    text,
  }) {
    return transporter.sendMail({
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
