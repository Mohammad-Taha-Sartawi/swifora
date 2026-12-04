require('dotenv').config();

const mongoose = require('mongoose');
const User = require('../models/User');
const { requiredValue } = require('../config');

// A bcrypt hash: $2a$, $2b$ or $2y$, then the two-digit cost and a $.
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$/;

/** The report of the legacy guest accounts; no password leaves it. */
function buildReport(users) {
  const report = users.map((user) => ({
    id: user._id,
    email: user.email,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
    passwordUsesBcrypt: BCRYPT_HASH.test(user.password || ''),
  }));

  return {
    legacyGuestUsers: report.length,
    nonBcryptPasswordUsers: report.filter(
      (user) => !user.passwordUsesBcrypt,
    ).length,
    users: report,
  };
}

async function auditLegacyContactUsers() {
  await mongoose.connect(requiredValue('MONGODB_URI'));

  const users = await User.find({
    email: /@guest\.local$/i,
  })
    .select('_id email role status +password createdAt')
    .lean();

  console.log(JSON.stringify(buildReport(users), null, 2));
}

if (require.main === module) {
  auditLegacyContactUsers()
    .catch((err) => {
      console.error(
        `Legacy contact user audit failed: ${err.message}`,
      );
      process.exitCode = 1;
    })
    .finally(async () => {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
    });
}

module.exports = { buildReport };
