'use strict';

// PUT /:id/freeze-postponement on a driver ('drivers') or a store ('stores'):
// { mode: 'postpone', days } or { mode: 'cancel' }. A staff member asks the
// owner each time (services/adminPermissions.js).
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { formatDeadline } = require('./billingMonth');
const {
  PostponementError, cancelPostponement, postponeFreeze, postponeInput,
} = require('./freezePostponement');

module.exports = function freezePostponementRoutes(kind) {
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id']);
  const who = kind === 'stores' ? 'المتجر' : 'السائق';

  router.put('/:id/freeze-postponement', async (req, res) => {
    try {
      const input = postponeInput(req.body);
      if (input.error) return res.status(400).json({ success: false, message: input.error });
      const by = { admin: req.adminUser, io: req.app.get('io') };
      if (input.mode === 'cancel') {
        const result = await cancelPostponement(kind, req.params.id, by);
        const next = result.freezesNow
          ? '، وإذا ما دفع بيتجمّد خلال دقايق'
          : (result.deadline ? `، ورجع موعده ${formatDeadline(result.deadline)}` : '');
        return res.json({ success: true, message: `انلغى تأجيل تجميد ${who} ${result.name}${next}.` });
      }
      const result = await postponeFreeze(kind, req.params.id, input.days, by);
      return res.json({
        success: true,
        until: result.until,
        message: `تأجّل تجميد ${who} ${result.name} لحد ${formatDeadline(result.until)}${result.unfrozen ? '، وانفتح حسابه من جديد' : ''}.`,
      });
    } catch (err) {
      if (err instanceof PostponementError) return res.status(err.status).json({ success: false, message: err.message });
      return sendInternalServerFailure(res, err);
    }
  });

  return router;
};
