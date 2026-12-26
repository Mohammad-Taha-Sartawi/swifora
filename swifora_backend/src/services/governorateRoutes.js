// «غيّر المحافظة» on the file of a driver or a store ([side]), and the record
// of every change of it (services/governorateChanges.js):
//   GET /:id/governorate
//   PUT /:id/governorate { governorate, area, governorateReason, leaveRep }
const express = require('express');
const User = require('../models/User');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { publicMobileUser } = require('./mobileSession');
const { changeGovernorate, governorateView, leftRepDetails } = require('./governorateChanges');
const { moveDriverRooms } = require('./driverRooms');
const { sendMoneyFailure } = require('./moneyFailure');
const { actorOf } = require('./orderEvents');

function governorateRoutes(side) {
  const router = express.Router();
  rejectInvalidObjectIdParams(router, ['id']);

  router.get('/:id/governorate', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      return res.json({ success: true, ...await governorateView(side, req.params.id) });
    } catch (err) {
      return sendMoneyFailure(res, err);
    }
  });

  router.put('/:id/governorate', async (req, res) => {
    try {
      const { change, userId, message } = await changeGovernorate({ side, id: req.params.id, body: req.body || {}, admin: actorOf(req) });
      req.activityMore = leftRepDetails(change);
      const user = await User.findById(userId).lean();
      const io = req.app.get('io');
      // His open app follows at once: its orders and what it shows.
      await moveDriverRooms(io, user);
      if (side === 'driver') io?.to(`user:${userId}`).emit('provider_profile_updated', { user: publicMobileUser(user) });
      return res.json({ success: true, message, change });
    } catch (err) {
      return sendMoneyFailure(res, err);
    }
  });
  return router;
}

module.exports = { governorateRoutes };
