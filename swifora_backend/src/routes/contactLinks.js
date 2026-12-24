// «تواصل معنا»: the public addresses the app shows, also before signing in
// (services/contactLinks.js). Nothing private is in them, so any cache may
// keep them for a few minutes. Older apps never ask.
const express = require('express');
const { contactLinks } = require('../services/contactLinks');
const { sendInternalServerError } = require('../security/errorResponse');

const router = express.Router();

router.get('/', async (_req, res) => {
  try {
    const links = await contactLinks();
    res.set('Cache-Control', 'public, max-age=300');
    return res.json(links);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
