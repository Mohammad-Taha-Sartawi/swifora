// The dashboard owner: one account with every permission, the only one that
// manages staff accounts and reads their activity log.
const Admin = require('../models/Admin');

function normalizedEmail(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Makes sure an owner exists: ADMIN_OWNER_EMAIL when set, otherwise the
 * only admin account when there is exactly one (installs from before staff
 * accounts). Returns the owner's email when one was set now.
 */
async function ensureAdminOwner({ env = process.env, AdminModel = Admin } = {}) {
  if (await AdminModel.exists({ isOwner: true, deleted: { $ne: true } })) return null;
  const email = normalizedEmail(env.ADMIN_OWNER_EMAIL);
  let owner = email
    ? await AdminModel.findOne({ email, deleted: { $ne: true } }).select('_id email').lean()
    : null;
  if (!owner) {
    const admins = await AdminModel.find({ deleted: { $ne: true } }).select('_id email').limit(2).lean();
    if (admins.length === 1) [owner] = admins;
  }
  if (!owner) return null;
  await AdminModel.updateOne(
    { _id: owner._id },
    { $set: { isOwner: true, status: 'active', frozenAt: null, frozenBy: null, mustChangePassword: false } },
  );
  return owner.email;
}

/**
 * Makes [email] the owner and every other account staff (server script,
 * e.g. when the owner account has to change hands).
 */
async function setAdminOwner(email, { AdminModel = Admin } = {}) {
  const target = normalizedEmail(email);
  const owner = await AdminModel.findOne({ email: target, deleted: { $ne: true } }).select('_id email').lean();
  if (!owner) throw new Error('No administrator with this email');
  await AdminModel.updateMany({ _id: { $ne: owner._id }, isOwner: true }, { $set: { isOwner: false } });
  await AdminModel.updateOne(
    { _id: owner._id },
    {
      $set: { isOwner: true, status: 'active', frozenAt: null, frozenBy: null },
      $inc: { sessionVersion: 1 },
    },
  );
  return owner.email;
}

module.exports = { ensureAdminOwner, setAdminOwner };
