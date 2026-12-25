// Customers and drivers send suggestions, improvement ideas and feedback
// about the app. The admins read them in the dashboard ("الاقتراحات") and
// get an alert for each new one.
const express = require('express');
const { sendInternalServerError } = require('../security/errorResponse');
const { alertAdmins } = require('../services/adminAlerts');
const Feedback = require('../models/Feedback');
const User = require('../models/User');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const {
  createActionLimiter,
  createIpActionLimiter,
} = require('../security/actionRateLimit');

const {
  FEEDBACK_CATEGORIES,
  FEEDBACK_MAX_LENGTH,
  FEEDBACK_MIN_LENGTH,
} = Feedback;

// Plenty for real feedback, too few to flood the dashboard.
const feedbackLimiter = createActionLimiter({
  prefix: 'feedback',
  windowMs: 60 * 60 * 1000,
  limit: 10,
});
const feedbackIpLimiter = createIpActionLimiter({
  prefix: 'feedback',
  windowMs: 60 * 60 * 1000,
  limit: 30,
});

const router = express.Router();
router.use(auth, requireRole('customer', 'provider', 'store'));

router.post('/', feedbackLimiter, feedbackIpLimiter, async (req, res) => {
  try {
    const category = typeof req.body?.category === 'string' ? req.body.category : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';

    if (!FEEDBACK_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'اختر نوع الملاحظة.', code: 'INVALID_CATEGORY' });
    }
    if (message.length < FEEDBACK_MIN_LENGTH) {
      return res.status(400).json({ error: 'اكتب اقتراحك أو ملاحظتك.', code: 'MESSAGE_REQUIRED' });
    }
    if (message.length > FEEDBACK_MAX_LENGTH) {
      return res.status(400).json({
        error: `النص أطول من ${FEEDBACK_MAX_LENGTH} حرف.`,
        code: 'MESSAGE_TOO_LONG',
      });
    }

    const user = req.authUser || await User.findById(req.userId).lean();
    if (!user) return res.status(404).json({ error: 'User not found' });

    const feedback = await Feedback.create({
      userId: user._id,
      role: user.role,
      fullName: user.fullName || '',
      publicId: user.publicId || '',
      category,
      message,
    });
    alertAdmins('feedback', [['account', user._id]]);

    res.status(201).json({ success: true, id: String(feedback._id) });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

module.exports = router;
