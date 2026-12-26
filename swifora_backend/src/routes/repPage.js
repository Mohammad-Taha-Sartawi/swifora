// GET /rep/<secret>: a rep's own page on his phone (the owner, 2026-12-25).
// Read only, for whoever has the address: his share of this month until now
// (the open page asks again by itself), his percentages, his code, how many
// signed up and the months before. No account's name, number or phone.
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
    'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  next();
});
/** The page without a rep: [why] is '' (no such address), 'failed' or 'busy'. */
const without = (res, status, why = '') => res.status(status).render('rep-page', { rep: null, time: displayTime, why });
router.use(createIpActionLimiter({
  // An open page asks twice a minute, and phones of one network share an address.
  prefix: 'rep-page', windowMs: 15 * 60 * 1000, limit: 400, refuse: (_req, res) => without(res, 429, 'busy'),
}));

router.get('/:token', async (req, res) => {
  try {
    const rep = isToken(req.params.token) ? await privatePage(req.params.token) : null;
    return rep ? res.render('rep-page', { rep, time: displayTime, why: '' }) : without(res, 404);
  } catch (err) {
    logServerError(err, { source: 'rep page', req });
    return without(res, 500, 'failed');
  }
});

module.exports = router;
