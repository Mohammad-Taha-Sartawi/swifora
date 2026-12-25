// GET /rep/<secret>: a rep's own page on his phone (the owner, 2026-12-25).
// Read only, for whoever has the address: his code, how many signed up, what
// is left for him and his last payments. No account's name, number or phone.
// Never kept by a browser or a search engine; an address that was renewed or
// is wrong shows the same "not here".
const express = require('express');
const { createIpActionLimiter } = require('../security/actionRateLimit');
const { logServerError } = require('../security/errorResponse');
const displayTime = require('../services/displayTime');
const { isToken } = require('../services/repCodes');
const { privatePage } = require('../services/reps');

const router = express.Router();

router.use((req, res, next) => {
  res.set({
    'Cache-Control': 'no-store, private',
    'X-Robots-Tag': 'noindex, nofollow, noarchive, nosnippet',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  next();
});
router.use(createIpActionLimiter({ prefix: 'rep-page', windowMs: 15 * 60 * 1000, limit: 120 }));

router.get('/:token', async (req, res) => {
  try {
    const rep = isToken(req.params.token) ? await privatePage(req.params.token) : null;
    return res.status(rep ? 200 : 404).render('rep-page', { rep, time: displayTime, failed: false });
  } catch (err) {
    logServerError(err, { source: 'rep page', req });
    return res.status(500).render('rep-page', { rep: null, time: displayTime, failed: true });
  }
});

module.exports = router;
