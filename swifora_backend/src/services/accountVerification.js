// The blue "verified account" badge. Only an admin grants or removes it;
// the apps and the dashboard show it next to the user's name. The change
// reaches the user's app through the live-updates stream (account_changed).

const User = require('../models/User');

/**
 * Grants ([verified] true) or removes the badge on a customer, a driver or
 * a store (its owner's account).
 * Returns `{ accountVerified, accountVerifiedAt }`, or null when no live
 * account of that [role] has that id.
 */
async function setAccountVerified({ userId, role, verified }) {
  const updated = await User.findOneAndUpdate(
    { _id: userId, role, deleted: { $ne: true } },
    {
      $set: {
        accountVerified: verified,
        accountVerifiedAt: verified ? new Date() : null,
      },
    },
    { returnDocument: 'after' },
  )
    .select('accountVerified accountVerifiedAt')
    .lean();

  if (!updated) return null;
  return {
    accountVerified: updated.accountVerified === true,
    accountVerifiedAt: updated.accountVerifiedAt || null,
  };
}

/**
 * The shared admin route: PUT /admin/{users|drivers}/:id/account-verified
 * with `{ verified: true|false }`.
 */
function accountVerifiedRoute({ role, notFoundMessage, sendFailure }) {
  return async (req, res) => {
    try {
      const verified = req.body?.verified;
      if (typeof verified !== 'boolean') {
        return res.status(400).json({ success: false, message: 'قيمة التوثيق غير صالحة' });
      }

      const result = await setAccountVerified({ userId: req.params.id, role, verified });
      if (!result) {
        return res.status(404).json({ success: false, message: notFoundMessage });
      }

      res.json({ success: true, ...result });
    } catch (err) {
      sendFailure(res);
    }
  };
}

module.exports = {
  setAccountVerified,
  accountVerifiedRoute,
};
