// PUT /:id/freeze-end on a driver, a customer or a store that is frozen:
// { days (1-365 from now; '' for an open freeze), seen (the end on the
// screen, '' for an open one) }. The same permission as freezing
// (services/adminPermissions.js); activating is PUT /:id/status as before.
const { sendInternalServerFailure } = require('../security/errorResponse');
const { formatDateTime } = require('./displayTime');
const { TimedFreezeError, changeFreezeEnd } = require('./timedFreeze');

const ALREADY_FROZEN = 'الحساب مجمّد أصلاً. افتح ملفه وغيّر مدة التجميد من هناك.';

/** What a freeze adds to its line on the statement: the reason and the end. */
function statusReason({ reason = '', until = null }) {
  const text = [reason, until ? `لحد ${formatDateTime(until)}` : ''].filter(Boolean).join(' · ');
  return text ? { reason: text } : {};
}

/** [ownerOf]: the account behind a store's id; the others are accounts themselves. */
function freezeEndRoute(role, ownerOf = async (id) => id) {
  return async (req, res) => {
    try {
      const result = await changeFreezeEnd({
        io: req.app.get('io'),
        userId: await ownerOf(req.params.id),
        role,
        days: req.body?.days,
        seen: req.body?.seen,
        admin: req.adminUser,
      });
      return res.json({
        success: true,
        until: result.until,
        message: result.until
          ? `صار تجميد ${result.name} لحد ${formatDateTime(result.until)}، وبعدها بيرجع لحاله.`
          : `صار تجميد ${result.name} مفتوح: بيضل لحد ما تفعّلوه.`,
      });
    } catch (err) {
      if (err instanceof TimedFreezeError) return res.status(err.status).json({ success: false, message: err.message });
      return sendInternalServerFailure(res, err);
    }
  };
}

module.exports = { ALREADY_FROZEN, freezeEndRoute, statusReason };
