// GET /:id/changes on a driver's, a customer's or a store's file: the names
// and phones it had before (services/accountChanges.js), for whoever may open
// the file. [ownerOf]: the account behind a store's id.
const { sendInternalServerFailure } = require('../security/errorResponse');
const { changesOf } = require('./accountChanges');

function accountChangesRoute(ownerOf = async (id) => id) {
  return async (req, res) => {
    try {
      const userId = await ownerOf(req.params.id);
      if (!userId) return res.status(404).json({ success: false, message: 'الحساب غير موجود' });
      res.set('Cache-Control', 'no-store');
      return res.json({ success: true, changes: await changesOf(userId) });
    } catch (err) {
      return sendInternalServerFailure(res, err);
    }
  };
}

module.exports = { accountChangesRoute };
