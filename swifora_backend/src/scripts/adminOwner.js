// Makes an administrator the dashboard owner (every permission, manages
// staff accounts and reads their activity log). Every other account becomes
// staff. Signs the new owner out everywhere.
// usage: ADMIN_OWNER_EMAIL=... npm run admin:owner
require('dotenv').config();
const mongoose = require('mongoose');
const { requiredValue } = require('../config');
const { setAdminOwner } = require('../services/adminOwner');

async function main() {
  const email = requiredValue('ADMIN_OWNER_EMAIL');
  await mongoose.connect(requiredValue('MONGODB_URI'));
  const owner = await setAdminOwner(email);
  console.log(`Dashboard owner is now ${owner}`);
}

main()
  .catch((err) => {
    console.error(`Setting the owner failed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  });
