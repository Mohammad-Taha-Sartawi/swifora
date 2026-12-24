// «شو بده موافقتك» (services/approvalRules.js): the owner only.
const express = require('express');
const mongoose = require('mongoose');
const { sendInternalServerFailure } = require('../security/errorResponse');
const {
  ApprovalRulesError, resetRules, rulesPage, saveExemptions, saveRules,
} = require('../services/approvalRulesPage');

const router = express.Router();

/** Every answer carries the page as it is now. */
const answering = (work) => async (req, res) => {
  try {
    const { changes, message } = await work(req);
    if (changes) req.activityStory = { changes, details: [] };
    return res.json({ success: true, message, ...await rulesPage() });
  } catch (error) {
    if (error instanceof ApprovalRulesError) {
      return res.status(error.status).json({ success: false, message: error.message, code: error.code });
    }
    return sendInternalServerFailure(res, error);
  }
};

router.get('/', answering(async () => ({})));
router.put('/', answering((req) => saveRules(req.adminUser.id, req.body || {})));
router.post('/reset', answering((req) => resetRules(req.adminUser.id, req.body || {})));
router.put('/staff/:id', answering((req) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApprovalRulesError(404, 'الموظف غير موجود.');
  return saveExemptions(req.params.id, req.body || {});
}));

module.exports = router;
