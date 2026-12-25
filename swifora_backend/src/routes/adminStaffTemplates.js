// «قوالب الصلاحيات» (services/permissionTemplates.js): the owner only.
// Every answer carries the whole list, as the form of a staff account shows it.
const express = require('express');
const { sendInternalServerFailure } = require('../security/errorResponse');
const {
  TemplateError, addTemplate, changeTemplate, listTemplates, removeTemplate,
} = require('../services/permissionTemplates');

const router = express.Router();

const answering = (work) => async (req, res) => {
  try {
    const { id, message } = await work(req);
    return res.json({ success: true, id, message: `${message}.`, templates: await listTemplates() });
  } catch (error) {
    if (error instanceof TemplateError) return res.status(error.status).json({ success: false, message: error.message });
    return sendInternalServerFailure(res, error);
  }
};

router.post('/', answering((req) => addTemplate(req.adminUser.id, req.body)));
router.put('/:id', answering((req) => changeTemplate(req.adminUser.id, req.params.id, req.body)));
router.delete('/:id', answering((req) => removeTemplate(req.adminUser.id, req.params.id)));

module.exports = router;
