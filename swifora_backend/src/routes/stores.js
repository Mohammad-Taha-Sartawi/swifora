// The stores (تسوّق) for the app: whether the feature is on, its sections,
// a store's sign-up (approved by staff, as a driver's is) and the signed-in
// store's own details. docs/stores/requirements.md has the owner's
// decisions.
const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const requireRole = require('../middleware/requireRole');
const User = require('../models/User');
const PendingProvider = require('../models/PendingProvider');
const PendingStore = require('../models/PendingStore');
const Store = require('../models/Store');
const StoreSection = require('../models/StoreSection');
const { storesEnabled } = require('../services/storeFeature');
const { storeImageUpload, saveStoreImage, deleteStoreImage, STORE_IMAGE_MESSAGE } = require('../services/storeImages');
const { storeText, storeLocation, STORE_NAME_MAX, STORE_DESCRIPTION_MAX } = require('../services/storeFields');
const { personName, PERSON_NAME_MESSAGE } = require('../security/requestInput');
const { normalizeMobileEmail, isValidMobileEmail } = require('../security/mobileEmail');
const { isReservedGuestEmail } = require('../services/contactRequest');
const { newAccountEmailProblem } = require('../services/emailCheck');
const { normalizePhoneNumber, isValidPhoneNumber, INVALID_PHONE_MESSAGE } = require('../services/phoneNumbers');
const { isValidAreaForGovernorate } = require('../services/registrationLocation');
const { findActiveAccountByEmail } = require('../services/accountRelease');
const { alertAdmins } = require('../services/adminAlerts');
const {
  MIN_MOBILE_PASSWORD_LENGTH,
  MAX_MOBILE_PASSWORD_LENGTH,
  isValidMobilePassword,
  PASSWORD_HASH_ROUNDS,
} = require('../security/passwordPolicy');
const { createMobileRegistrationLimiter } = require('../security/mobileAuthRateLimit');
const { sendInternalServerError } = require('../security/errorResponse');

const router = express.Router();
const storeRegistrationLimiter = createMobileRegistrationLimiter();

const DISABLED = { error: 'خدمة المتاجر غير متاحة حالياً.', code: 'STORES_DISABLED' };

function publicSection(section) {
  return { id: String(section._id), name: section.name, imageUrl: section.imageUrl || '' };
}

router.get('/status', async (req, res) => {
  try {
    return res.json({ enabled: await storesEnabled() });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The sections a store chooses from when it signs up (and, later, the
// customer's تسوّق page).
router.get('/sections', async (req, res) => {
  try {
    if (!await storesEnabled()) return res.json({ enabled: false, sections: [] });
    const sections = await StoreSection.find({ active: true }).sort({ sortOrder: 1, createdAt: 1 }).lean();
    return res.json({ enabled: true, sections: sections.map(publicSection) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// A store's sign-up: the owner's account (name, email, password) and the
// store (name, section, logo, description, phone, governorate and area,
// place on the map). Multipart, the logo in "logo". It waits for staff
// approval; signing in before that answers "under review".
router.post('/register', storeRegistrationLimiter, storeImageUpload('logo'), async (req, res) => {
  const refuse = (error, code) => res.status(400).json({ error, code });
  try {
    if (!await storesEnabled()) return res.status(403).json(DISABLED);
    const body = req.body || {};

    const ownerName = personName(body.ownerName);
    if (!ownerName) return refuse(PERSON_NAME_MESSAGE, 'INVALID_NAME');

    const email = normalizeMobileEmail(body.email);
    if (!isValidMobileEmail(email) || isReservedGuestEmail(email)) {
      return refuse('البريد الإلكتروني غير صحيح.', 'INVALID_EMAIL');
    }

    if (!isValidMobilePassword(body.password)) {
      return refuse(
        `كلمة المرور يجب أن تكون بين ${MIN_MOBILE_PASSWORD_LENGTH} و${MAX_MOBILE_PASSWORD_LENGTH} حرفاً.`,
        'PASSWORD_POLICY',
      );
    }

    const storeName = storeText(body.storeName, STORE_NAME_MAX);
    if (!storeName || storeName.length < 2) {
      return refuse(`اكتب اسم المتجر (من حرفين إلى ${STORE_NAME_MAX} حرفاً).`, 'INVALID_STORE_NAME');
    }

    const description = storeText(body.description, STORE_DESCRIPTION_MAX + 1) || '';
    if (description.length > STORE_DESCRIPTION_MAX) {
      return refuse(`الوصف ${STORE_DESCRIPTION_MAX} حرفاً على الأكثر.`, 'INVALID_DESCRIPTION');
    }

    const phone = normalizePhoneNumber(body.phone);
    if (!isValidPhoneNumber(phone)) return refuse(INVALID_PHONE_MESSAGE, 'INVALID_PHONE');

    const governorate = typeof body.governorate === 'string' ? body.governorate.trim() : '';
    const area = typeof body.area === 'string' ? body.area.trim() : '';
    if (!isValidAreaForGovernorate(governorate, area)) {
      return refuse('اختر المحافظة والمنطقة.', 'INVALID_AREA');
    }

    const location = storeLocation(body.lat, body.lng);
    if (!location) return refuse('حدد موقع المتجر على الخريطة.', 'INVALID_LOCATION');

    if (String(body.privacyPolicy) !== 'true') {
      return refuse('يجب الموافقة على شروط الاستخدام وسياسة الخصوصية.', 'PRIVACY_POLICY_REQUIRED');
    }

    const section = mongoose.isValidObjectId(body.sectionId)
      ? await StoreSection.findOne({ _id: body.sectionId, active: true }).select('_id').lean()
      : null;
    if (!section) return refuse('اختر قسم المتجر.', 'INVALID_SECTION');

    if (!req.file) return refuse('أضف صورة أو شعار المتجر.', 'LOGO_REQUIRED');

    // A complete address on a domain that really receives mail.
    const emailProblem = await newAccountEmailProblem(email);
    if (emailProblem) return res.status(400).json(emailProblem);

    // A deleted account's email is released here, so it can be reused.
    if (await findActiveAccountByEmail(email)) return refuse('هذا البريد مسجّل بحساب آخر.', 'EMAIL_IN_USE');
    if (await PendingProvider.exists({ email }) || await PendingStore.exists({ email })) {
      return refuse('هذا البريد له طلب تسجيل قيد المراجعة.', 'EMAIL_PENDING');
    }

    const logoUrl = await saveStoreImage(req.file);
    if (!logoUrl) return refuse(STORE_IMAGE_MESSAGE, 'INVALID_STORE_IMAGE');

    try {
      await PendingStore.create({
        ownerName,
        email,
        password: await bcrypt.hash(body.password, PASSWORD_HASH_ROUNDS),
        storeName,
        sectionId: section._id,
        logoUrl,
        description,
        phone,
        governorate,
        area,
        location,
      });
    } catch (error) {
      await deleteStoreImage(logoUrl);
      if (error?.code === 11000) return refuse('هذا البريد له طلب تسجيل قيد المراجعة.', 'EMAIL_PENDING');
      throw error;
    }
    alertAdmins('pending-store');

    return res.status(201).json({
      pending: true,
      message: 'تم تقديم طلب تسجيل المتجر بنجاح. حسابك قيد المراجعة من قبل الإدارة.',
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The signed-in store's own details.
router.get('/me', auth, requireRole('store'), async (req, res) => {
  try {
    const store = await Store.findOne({ userId: req.userId }).lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    const section = await StoreSection.findById(store.sectionId).select('name').lean();
    const owner = await User.findById(req.userId).select('fullName').lean();
    return res.json({
      store: {
        id: String(store._id),
        name: store.name,
        sectionName: section?.name || '',
        logoUrl: store.logoUrl || '',
        description: store.description || '',
        phone: store.phone,
        governorate: store.governorate,
        area: store.area,
        location: { lat: store.location.lat, lng: store.location.lng },
        ownerName: owner?.fullName || '',
      },
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
