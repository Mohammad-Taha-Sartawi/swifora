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
const PendingStore = require('../models/PendingStore');
const Store = require('../models/Store');
const StoreSection = require('../models/StoreSection');
const { SECTION_ORDER } = require('../services/storeSectionOrder');
const { ownStoreBlock } = require('../services/storeDirectOrders');
const sectionKinds = require('../services/sectionKinds');
const { ratingSummary, storeRatings } = require('../services/storeRatings');
const { imageOf, customerItemOut, customerCatalog } = require('../services/storeCatalog');
const StoreItem = require('../models/StoreItem');
const { priceNow } = require('../services/storeDealPrice');
const { runningDeals } = require('../services/storeDeals');
const { byPin, pinnedDealsFirst, storeListOrder } = require('../services/storePin');
const changeRequests = require('../services/storeChangeRequests');
const { storeImageUpload } = require('../services/storeImages');
const { storeText, storeLocation, STORE_NAME_MAX, STORE_DESCRIPTION_MAX } = require('../services/storeFields');

// What a store sells, in its own words, when no section fits.
const STORE_SECTION_NOTE_MAX = 80;
const { personName, PERSON_NAME_MESSAGE } = require('../security/requestInput');
const { normalizeMobileEmail, isValidMobileEmail } = require('../security/mobileEmail');
const { isReservedGuestEmail } = require('../services/contactRequest');
const { newAccountEmailProblem } = require('../services/emailCheck');
const { normalizePhoneNumber, isValidPhoneNumber, INVALID_PHONE_MESSAGE } = require('../services/phoneNumbers');
const { requestDevice } = require('../services/deviceIdentity');
const { clearRejection } = require('../services/signupRejections');
const { signupPushFrom } = require('../services/signupPush');
const { isEmailVerificationOn, sendVerificationEmail } = require('../services/emailVerification');
const { findBlocks, holdRecord } = require('../services/accountBans');
const { PHONE_IN_USE, emailHolder, identityHold, phoneInUse } = require('../services/accountIdentity');
const {
  isValidAreaForGovernorate,
  canonicalArea,
  canonicalGovernorate,
  governorateAliases,
} = require('../services/registrationLocation');
const { alertAdmins } = require('../services/adminAlerts');
const {
  MIN_MOBILE_PASSWORD_LENGTH,
  MAX_MOBILE_PASSWORD_LENGTH,
  isValidMobilePassword,
  PASSWORD_HASH_ROUNDS,
} = require('../security/passwordPolicy');
const { createMobileRegistrationLimiter } = require('../security/mobileAuthRateLimit');
const { sendInternalServerError } = require('../security/errorResponse');
const { escapeRegex } = require('../services/accountSearch');
const { storeNamePattern, isSearchLongEnough } = require('../services/storeNameSearch');
const { pageRequest, pageInfo } = require('../services/listPage');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const storeBilling = require('../services/storeBilling');
const { withInvoiceCompany } = require('../services/companyDetails');
const { DEFAULT_PLAN, normalizePlan } = require('../services/commissionSettings');
const { openStoreOrderOf, typicalPrep } = require('../services/storeOrders');
const { pickupAvailableFor } = require('../services/storePickup');
const { feeFor } = require('../services/insurance');
const { storesOpen, storesRefusal } = require('../services/orderGate');
const { acceptedAtSignUp, storesWaiting } = require('../services/legalConsent');
const { featureRefusal, refuseWhenOff, withDealsAsAllowed } = require('../services/featureSwitches');
const { paymentCodeIpLimiter } = require('../security/actionRateLimit');
const { normalizeHours, publicHours, nextOpening } = require('../services/storeHours');
const { hasCode, repOfCode } = require('../services/repCodes');
const { applyStoreHours } = require('../services/workHours');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);
const storeRegistrationLimiter = createMobileRegistrationLimiter();
const STORE_PAGE_SIZE = 20;
const SEARCH_MAX = 60;


function publicSection(section, storesCount = 0) {
  return {
    id: String(section._id),
    name: section.name,
    imageUrl: section.imageUrl || '',
    storesCount,
  };
}

router.get('/status', async (req, res) => {
  try {
    // Always on (owner, 2026-12-12): the app still asks.
    return res.json({ enabled: true });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The sections a store chooses from when it signs up (and, later, the
// customer's تسوّق page), each with how many stores customers can find in
// it, in every governorate (the app shows "أكثر من 80 متجراً").
router.get('/sections', async (req, res) => {
  try {
    const sections = await StoreSection.find({ active: true }).sort(SECTION_ORDER).lean();
    const counts = await storeCountsBySection(sections.map((section) => section._id));
    const countOf = (section) => counts.get(String(section._id)) || 0;
    // Sections with stores first, the empty ones («قريباً») after them
    // (the owner, 2026-12-19); each part keeps the team's order.
    const ordered = [...sections.filter((section) => countOf(section) > 0),
      ...sections.filter((section) => countOf(section) === 0)];
    return res.json({
      enabled: true,
      sections: ordered.map((section) => publicSection(section, countOf(section))),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// A store's sign-up: the owner's account (name, email, password) and the
// store (name, section, description, phone, governorate and area, place on
// the map). It waits for staff approval; signing in before that answers
// "under review". A store has no picture (the owner, 2026-12-08): the form
// is still multipart, and a "logo" an older app sends is read in memory and
// dropped, never stored.
router.post('/register', storeRegistrationLimiter, storeImageUpload('logo'), async (req, res) => {
  const refuse = (error, code) => res.status(400).json({ error, code });
  const hold = identityHold();
  try {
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
    const area = canonicalArea(governorate, body.area);
    if (!isValidAreaForGovernorate(governorate, area)) {
      return refuse('اختر المحافظة والمنطقة.', 'INVALID_AREA');
    }

    const location = storeLocation(body.lat, body.lng);
    if (!location) return refuse('حدد موقع المتجر على الخريطة.', 'INVALID_LOCATION');

    if (String(body.privacyPolicy) !== 'true') {
      return refuse('يجب الموافقة على شروط الاستخدام وسياسة الخصوصية.', 'PRIVACY_POLICY_REQUIRED');
    }

    // Its section, or what it sells when it found none that fits (the
    // owner, 2026-12-17): the sign-up never waits for a section to exist.
    const sectionGiven = body.sectionId !== undefined && body.sectionId !== null && String(body.sectionId).trim() !== '';
    const section = sectionGiven && mongoose.isValidObjectId(body.sectionId)
      ? await StoreSection.findOne({ _id: body.sectionId, active: true }).select('_id').lean()
      : null;
    if (sectionGiven && !section) return refuse('اختر قسم المتجر.', 'INVALID_SECTION');
    const sectionNote = section ? '' : storeText(body.sectionNote ?? '', STORE_SECTION_NOTE_MAX);
    if (!section && (!sectionNote || sectionNote.length < 2)) {
      return refuse('اكتب ماذا يبيع متجرك.', 'SECTION_NOTE_REQUIRED');
    }

    // A rep's code, optional: the wrong one is said now, and the sign-up may
    // go on without it (services/repCodes.js).
    const { rep, problem: repProblem } = hasCode(body.repCode) ? await repOfCode(body.repCode, { governorate, area }) : {};
    if (repProblem) return res.status(400).json(repProblem);

    // A complete address on a domain that really receives mail.
    const emailProblem = await newAccountEmailProblem(email);
    if (emailProblem) return res.status(400).json(emailProblem);

    // One email and one number, one account, whatever its kind
    // (services/accountIdentity.js). A deleted account's are free again.
    await hold.take({ email, phones: [phone] });
    const emailOwner = await emailHolder(email);
    if (emailOwner) {
      return emailOwner.pending
        ? refuse('هذا البريد له طلب تسجيل قيد المراجعة.', 'EMAIL_PENDING')
        : refuse('هذا البريد مسجّل بحساب آخر.', 'EMAIL_IN_USE');
    }
    if (await phoneInUse(phone)) return res.status(409).json(PHONE_IN_USE);
    // A sign-up from a blocked phone or number is marked for the reviewer
    // (services/accountBans.js).
    const blocks = await findBlocks({ device: requestDevice(req), phone });

    let request;
    try {
      request = await PendingStore.create({
        ownerName,
        email,
        password: await bcrypt.hash(body.password, PASSWORD_HASH_ROUNDS),
        storeName,
        sectionId: section ? section._id : null,
        sectionNote,
        description,
        phone,
        governorate,
        area,
        location,
        commissionPlan: normalizePlan(body.commissionPlan) || DEFAULT_PLAN,
        repId: rep?._id || null,
        banMatch: holdRecord(blocks),
        signupPush: signupPushFrom(body),
        legalAccepted: await acceptedAtSignUp(),
        ...(isEmailVerificationOn() ? { emailVerificationRequired: true } : {}),
      });
    } catch (error) {
      if (error?.code === 11000) return refuse('هذا البريد له طلب تسجيل قيد المراجعة.', 'EMAIL_PENDING');
      throw error;
    }
    await hold.release();
    alertAdmins('pending-store', [['pendingStore', request._id]]);
    // A new request replaces an earlier refusal.
    await clearRejection(email);
    // The link that confirms the email (services/emailVerification.js).
    const emailVerification = isEmailVerificationOn()
      ? await sendVerificationEmail({ email, name: ownerName, req })
      : null;

    return res.status(201).json({
      pending: true,
      message: 'تم تقديم طلب تسجيل المتجر بنجاح. حسابك قيد المراجعة من قبل الإدارة.',
      emailVerification,
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  } finally {
    await hold.release();
  }
});

/** What a customer sees of a store (not its phone or its owner). */
function customerStore(store, sectionName = '') {
  return {
    id: String(store._id),
    name: store.name,
    sectionId: String(store.sectionId),
    sectionName,
    description: store.description || '',
    governorate: store.governorate,
    area: store.area,
    location: { lat: store.location.lat, lng: store.location.lng },
    open: store.open === true,
    // While it is closed, when its hours say it opens next («يفتح غداً
    // 9:00 ص»); null without hours. Display only (services/storeHours.js).
    nextOpening: store.open === true || store.billing?.frozenAt || store.waitsForTerms ? null : nextOpening(store.hours),
    // Shown under its name: stars and how many rated.
    rating: ratingSummary(store),
    // Its ID and the blue badge, as customers and drivers have them.
    publicId: store.owner?.[0]?.publicId || '',
    verified: store.owner?.[0]?.accountVerified === true,
    // The official store (owner 2026-12-15): its logo and cover once the
    // team approved them, and whether customers order from its list.
    logoUrl: store.logo?.url || '',
    coverUrl: store.cover?.url || '',
    hasCatalog: (store.catalogCount || 0) > 0,
  };
}

// Only stores whose account is active and not deleted reach customers;
// a «حساب عرض» store only its own kit's customer, and a real customer only
// real stores (services/demoKits.js). [viewer] is the customer, or null.
const activeOwner = (viewer) => [
  {
    $lookup: {
      from: User.collection.name,
      let: { owner: '$userId' },
      pipeline: [
        { $match: { $expr: { $eq: ['$_id', '$$owner'] }, status: 'active', deleted: { $ne: true }, demoKitId: viewer?.demoKitId || null } },
        { $project: { _id: 1, publicId: 1, accountVerified: 1 } },
      ],
      as: 'owner',
    },
  },
  { $match: { 'owner.0': { $exists: true } } },
];

/**
 * The same, with a store whose owner did not accept the new terms as a closed
 * one: it receives no orders until then (services/legalConsent.js).
 */
async function shownTo(viewer) {
  const waiting = [...await storesWaiting()].map((id) => new mongoose.Types.ObjectId(id));
  if (waiting.length === 0) return activeOwner(viewer);
  const waits = { $in: ['$userId', waiting] };
  return [
    ...activeOwner(viewer),
    { $set: { open: { $cond: [waits, false, '$open'] }, waitsForTerms: waits } },
  ];
}

/**
 * How many stores customers can find in each of [sectionIds] (the same
 * stores as the section's list: active, not deleted owners; open or
 * closed; every governorate). A Map of section id to count.
 */
async function storeCountsBySection(sectionIds) {
  if (sectionIds.length === 0) return new Map();
  const rows = await Store.aggregate([
    { $match: { sectionId: { $in: sectionIds } } },
    ...activeOwner(null),
    { $group: { _id: '$sectionId', count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
}

// The customer's تسوّق: the stores of one section. Without a search they
// are the stores of [governorate] (the app starts with the customer's
// own); a search by name looks in every governorate. Open stores first,
// and in each part those the team pinned (services/storePin.js).
router.get('/list', auth, requireRole('customer'), storesOpen, async (req, res) => {
  try {
    const paging = pageRequest({ page: req.query.page }, { defaultSize: STORE_PAGE_SIZE });

    const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId : '';
    const section = mongoose.isValidObjectId(sectionId)
      ? await StoreSection.findOne({ _id: sectionId, active: true }).select('name').lean()
      : null;
    if (!section) return res.status(400).json({ error: 'القسم غير موجود.', code: 'INVALID_SECTION' });

    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, SEARCH_MAX) : '';
    const governorate = typeof req.query.governorate === 'string' ? req.query.governorate.trim() : '';
    const match = { sectionId: section._id };
    if (search) match.name = { $regex: escapeRegex(search), $options: 'i' };
    // The app's list names a governorate in English (Nablus), a store
    // holds it as it was typed (نابلس): every spelling of it matches.
    else if (governorate) {
      match.governorate = { $in: governorateAliases(canonicalGovernorate(governorate) || governorate) };
    }

    const [result] = await Store.aggregate([
      { $match: match },
      ...await shownTo(req.authUser),
      ...storeListOrder(),
      {
        $facet: {
          rows: [{ $skip: paging.skip }, { $limit: paging.pageSize }],
          count: [{ $count: 'total' }],
        },
      },
    ]);
    return res.json({
      enabled: true,
      stores: result.rows.map((store) => customerStore(store, section.name)),
      ...pageInfo(result.count[0]?.total || 0, paging),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «خصومات وعروض المتاجر» (the owner, 2026-12-17): the items on offer in
// [governorate]'s stores (the stores customers can open there), biggest
// discount first, each with its store; [sections] counts them by section
// for the chips at the top, [count] and [maxPercent] fill the home row.
router.get('/deals', auth, requireRole('customer'), storesOpen, async (req, res) => {
  try {
    const governorate = typeof req.query.governorate === 'string' ? req.query.governorate.trim() : '';
    const match = { catalogCount: { $gt: 0 } };
    if (governorate) {
      match.governorate = { $in: governorateAliases(canonicalGovernorate(governorate) || governorate) };
    }
    const stores = await Store.aggregate([{ $match: match }, ...await shownTo(req.authUser)]);
    const sectionIds = [...new Set(stores.map((store) => String(store.sectionId)))];
    const sections = await StoreSection.find({ _id: { $in: sectionIds }, active: true })
      .select('name sortOrder').sort({ sortOrder: 1, name: 1 }).lean();
    const sectionNames = new Map(sections.map((section) => [String(section._id), section.name]));
    const shown = stores.filter((store) => sectionNames.has(String(store.sectionId)));
    const byId = new Map(shown.map((store) => [String(store._id), store]));
    const off = await featureRefusal('deals');
    if (off) return res.json({ deals: [], sections: [], count: 0, maxPercent: 0, message: off.body.message });
    const found = await runningDeals({
      storeIds: shown.map((store) => store._id),
      arrange: (all) => pinnedDealsFirst(all, ({ item }) => byId.get(String(item.storeId))),
    });
    const rows = found.map(({ item }) => {
      const store = byId.get(String(item.storeId));
      return { item: customerItemOut(item), store: customerStore(store, sectionNames.get(String(store.sectionId))) };
    });
    const counts = new Map();
    for (const row of rows) counts.set(row.store.sectionId, (counts.get(row.store.sectionId) || 0) + 1);
    return res.json({
      deals: rows,
      sections: sections
        .filter((section) => counts.has(String(section._id)))
        .map((section) => ({ id: String(section._id), name: section.name, count: counts.get(String(section._id)) })),
      count: rows.length,
      maxPercent: found.reduce((max, row) => Math.max(max, row.percent), 0),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The items a search finds (the owner, 2026-12-18: «شاورما» shows every
// store that sells it): items customers can see, by name, in the stores
// customers can open (shown sections, active owners), every governorate.
// In stock first, then an open store, then the customer's [governorate],
// then a pinned store (services/storePin.js), then the price. At most [ITEM_SEARCH_LIMIT].
const ITEM_SEARCH_LIMIT = 30;

async function findItems(search, sectionIds, sectionNames, governorate, viewer) {
  const items = await withDealsAsAllowed(await StoreItem.find({
    status: { $in: ['available', 'sold_out'] },
    adminHidden: { $ne: true },
    name: { $regex: storeNamePattern(search), $options: 'i' },
  }).limit(ITEM_SEARCH_LIMIT * 10).lean());
  if (items.length === 0) return { rows: [], total: 0 };
  const stores = await Store.aggregate([
    { $match: { _id: { $in: [...new Set(items.map((item) => String(item.storeId)))].map((id) => new mongoose.Types.ObjectId(id)) }, sectionId: { $in: sectionIds } } },
    ...await shownTo(viewer),
  ]);
  const byId = new Map(stores.map((store) => [String(store._id), store]));
  const home = governorate ? governorateAliases(canonicalGovernorate(governorate) || governorate) : [];
  const rows = items
    .filter((item) => byId.has(String(item.storeId)))
    .map((item) => ({ item, store: byId.get(String(item.storeId)) }));
  const now = new Date();
  const rank = ({ item, store }) => [
    item.status === 'available' ? 0 : 1,
    store.open === true ? 0 : 1,
    home.includes(store.governorate) ? 0 : 1,
  ];
  rows.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i += 1) if (ra[i] !== rb[i]) return ra[i] - rb[i];
    return byPin(a.store, b.store, now) || priceNow(a.item) - priceNow(b.item) || a.item.name.localeCompare(b.item.name, 'ar');
  });
  return {
    rows: rows.slice(0, ITEM_SEARCH_LIMIT).map(({ item, store }) => ({
      item: customerItemOut(item),
      store: customerStore(store, sectionNames.get(String(store.sectionId)) || ''),
    })),
    total: rows.length,
  };
}

// The search at the top of تسوّق: stores by name in every shown section
// and every governorate (two letters at least; أ/إ/آ/ا, ة/ه and ى/ي match
// each other). Open stores first; each says its section. The first page
// also has the items named like it ([items], findItems above).
router.get('/search', auth, requireRole('customer'), storesOpen, async (req, res) => {
  try {
    const paging = pageRequest({ page: req.query.page }, { defaultSize: STORE_PAGE_SIZE });

    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, SEARCH_MAX) : '';
    if (!isSearchLongEnough(search)) {
      return res.status(400).json({ error: 'اكتب حرفين على الأقل للبحث.', code: 'SEARCH_TOO_SHORT' });
    }

    const sections = await StoreSection.find({ active: true }).select('name').lean();
    const sectionNames = new Map(sections.map((section) => [String(section._id), section.name]));
    const [result] = await Store.aggregate([
      {
        $match: {
          sectionId: { $in: sections.map((section) => section._id) },
          name: { $regex: storeNamePattern(search), $options: 'i' },
        },
      },
      ...await shownTo(req.authUser),
      ...storeListOrder(),
      {
        $facet: {
          rows: [{ $skip: paging.skip }, { $limit: paging.pageSize }],
          count: [{ $count: 'total' }],
        },
      },
    ]);
    const governorate = typeof req.query.governorate === 'string' ? req.query.governorate.trim() : '';
    const items = paging.page === 1
      ? await findItems(search, sections.map((section) => section._id), sectionNames, governorate, req.authUser)
      : null;
    return res.json({
      enabled: true,
      stores: result.rows.map((store) => customerStore(store, sectionNames.get(String(store.sectionId)) || '')),
      ...(items ? { items: items.rows, itemsTotal: items.total } : {}),
      ...pageInfo(result.count[0]?.total || 0, paging),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The signed-in store opens or closes itself.
router.put('/me/open', auth, requireRole('store'), async (req, res) => {
  try {
    if (typeof req.body?.open !== 'boolean') return res.status(400).json({ error: 'قيمة غير صحيحة', code: 'INVALID_VALUE' });
    if (req.body.open === true && await Store.exists({ userId: req.userId, 'billing.frozenAt': { $ne: null } })) {
      return res.status(403).json({
        error: 'متجرك مغلق مؤقتاً لعدم دفع مستحقات المنصة. ادفعها وأدخل رمز تأكيد الدفع، فيُفتح من جديد.',
        code: 'STORE_BILLING_FROZEN',
      });
    }
    const store = await Store.findOneAndUpdate(
      { userId: req.userId },
      { $set: { open: req.body.open } },
      { returnDocument: 'after' },
    ).select('open').lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    return res.json({ open: store.open === true });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The signed-in store sets its working hours (or clears them with null),
// shown to customers (services/storeHours.js has the shape: 7 days,
// Saturday first), and { auto } whether they open and close it by
// themselves (services/workHours.js; left as it is when not sent, off once
// the hours are cleared). Saved with auto on, they apply at once.
router.put('/me/hours', auth, requireRole('store'), async (req, res) => {
  try {
    const checked = normalizeHours(req.body?.hours);
    if (checked.error) return res.status(400).json({ error: checked.error, code: checked.code });
    const auto = req.body?.auto;
    if (auto !== undefined && typeof auto !== 'boolean') {
      return res.status(400).json({ error: 'قيمة غير صحيحة', code: 'INVALID_VALUE' });
    }
    if (auto === true && checked.hours === null) {
      return res.status(400).json({ error: 'حدّد ساعات الدوام أولاً.', code: 'HOURS_REQUIRED' });
    }
    const set = { hours: checked.hours, 'autoOpen.lastAuto': null };
    if (auto !== undefined) set['autoOpen.enabled'] = auto;
    if (checked.hours === null) set['autoOpen.enabled'] = false;
    let store = await Store.findOneAndUpdate(
      { userId: req.userId },
      { $set: set },
      { returnDocument: 'after' },
    ).select('userId hours open autoOpen billing.frozenAt').lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    if (store.autoOpen?.enabled === true) {
      await applyStoreHours(store);
      store = await Store.findById(store._id).select('hours open autoOpen').lean();
    }
    return res.json({
      hours: publicHours(store.hours),
      auto: store.autoOpen?.enabled === true,
      open: store.open === true,
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «اطلب تغيير بيانات المتجر» (the owner, 2026-12-17): a store cannot change
// its name, address or number itself; it writes what it wants changed and
// the team does it. GET: its latest request (waiting, or the last answer).
router.get('/me/change-request', auth, requireRole('store'), async (req, res) => {
  try {
    const store = await Store.findOne({ userId: req.userId }).select('_id').lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    return res.json({ request: changeRequests.requestOut(await changeRequests.latestRequest(store._id)) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/me/change-request', auth, requireRole('store'), async (req, res) => {
  try {
    const store = await Store.findOne({ userId: req.userId }).select('_id').lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    const request = await changeRequests.submitRequest(store._id, req.userId, req.body);
    alertAdmins('store-change', [['store', store._id]]);
    return res.status(201).json({ request: changeRequests.requestOut(request) });
  } catch (err) {
    if (changeRequests.sendChangeRequestError(res, err)) return undefined;
    return sendInternalServerError(res, err);
  }
});

// The signed-in store's own details.
router.get('/me', auth, requireRole('store'), async (req, res) => {
  try {
    const store = await Store.findOne({ userId: req.userId }).lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    const section = await StoreSection.findById(store.sectionId).select('name formKind').lean();
    const owner = await User.findById(req.userId).select('fullName publicId accountVerified').lean();
    return res.json({
      store: {
        id: String(store._id),
        name: store.name,
        sectionName: section?.name || '',
        // Its add-item form (the owner, 2026-12-18: each section its own):
        // services/sectionKinds.js.
        sectionKind: sectionKinds.kindOf(section),
        description: store.description || '',
        phone: store.phone,
        governorate: store.governorate,
        area: store.area,
        location: { lat: store.location.lat, lng: store.location.lng },
        ownerName: owner?.fullName || '',
        publicId: owner?.publicId || '',
        verified: owner?.accountVerified === true,
        open: store.open === true,
        // «اطلب سائق» stopped for this store: { reason, message }, or null.
        directOrdersBlocked: ownStoreBlock(store),
        // Its working hours (null until set), for its editor in «حسابي»,
        // and whether they open and close it by themselves.
        hours: publicHours(store.hours),
        autoOpen: store.autoOpen?.enabled === true,
        rating: ratingSummary(store),
        // Its profile photo and cover, on its own home like a Facebook page
        // (the owner, 2026-12-16): the approved one, and the new one while
        // the team reviews it.
        logo: imageOf(store.logo),
        cover: imageOf(store.cover),
        // What it owes the platform (the home's row; the details are in
        // /me/billing).
        billing: {
          ...storeBilling.billingState(store),
          owed: await storeBilling.balanceOf(store._id),
        },
      },
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// «شوف متجرك زي الزبون» (the owner, 2026-12-22): the signed-in store's
// own page as customers read it, its details as GET /:id gives them and its
// list as GET /:id/catalog does (no hidden items, «نفد» faded, approved
// pictures only). Its own store only, and nothing in it to order: no open
// order, no ♡ of its own. [shownToCustomers]: false while its section is
// off, when customers cannot find it at all.
router.get('/me/mirror', auth, requireRole('store'), async (req, res) => {
  try {
    const own = await Store.findOne({ userId: req.userId }).select('_id').lean();
    if (!own) return res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
    const [store] = await Store.aggregate([
      { $match: { _id: own._id } },
      ...await shownTo(req.authUser),
    ]);
    if (!store) return res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
    const section = await StoreSection.findById(store.sectionId).select('name active').lean();
    const [favoriteCount, prepTypical, categories] = await Promise.all([
      favoriteCountOf(store._id),
      typicalPrep(store._id),
      customerCatalog(store._id),
    ]);
    return res.json({
      store: {
        ...customerStore(store, section?.name || ''),
        hours: publicHours(store.hours),
        openOrderId: null,
        favorite: false,
        favoriteCount,
        prepTypical,
      },
      categories,
      shownToCustomers: section?.active === true,
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The signed-in store's account with the platform: its plan, what it
// owes, the cycle and the deadlines, its latest lines and invoices.
router.get('/me/billing', auth, requireRole('store'), async (req, res) => {
  try {
    const store = await Store.findOne({ userId: req.userId }).lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    return res.json({ billing: await storeBilling.billingSummary(store) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The store's commission plan (per order with VAT, or the monthly
// subscription), what it owes and both plans' values.
router.get('/me/billing/plan', auth, requireRole('store'), async (req, res) => {
  try {
    const store = await Store.findOne({ userId: req.userId }).lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    return res.json(await storeBilling.storePlanState(store));
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The store changes its plan: refused with COMMISSION_DUE (and the amount)
// while it owes anything.
router.put('/me/billing/plan', auth, requireRole('store'), async (req, res) => {
  try {
    const store = await Store.findOne({ userId: req.userId }).select('_id').lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    const state = await storeBilling.changeStorePlan(store._id, req.body?.plan);
    return res.json({ success: true, ...state });
  } catch (err) {
    if (err instanceof storeBilling.StoreBillingError) {
      return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    }
    return sendInternalServerError(res, err);
  }
});

// The store types the payment code the team gave it.
router.post('/me/billing/confirm-code', auth, requireRole('store'), paymentCodeIpLimiter, async (req, res) => {
  try {
    const result = await storeBilling.confirmStorePaymentCode({
      io: req.app.get('io'),
      storeUserId: req.userId,
      code: req.body?.code,
    });
    const store = await Store.findOne({ userId: req.userId }).lean();
    return res.json({
      success: true,
      amount: result.amount,
      remaining: result.remaining,
      partial: result.partial,
      unfrozen: result.unfrozen,
      invoice: result.invoice ? { id: String(result.invoice._id), code: result.invoice.code } : null,
      billing: await storeBilling.billingSummary(store),
    });
  } catch (err) {
    if (err instanceof storeBilling.StoreBillingError) {
      return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    }
    return sendInternalServerError(res, err);
  }
});

// One of the store's invoices.
router.get('/me/billing/invoices/:invoiceId', auth, requireRole('store'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.invoiceId)) return res.status(404).json({ error: 'الفاتورة غير موجودة', code: 'INVOICE_NOT_FOUND' });
    const store = await Store.findOne({ userId: req.userId }).select('_id').lean();
    const invoice = store
      ? await require('../models/StoreInvoice').findOne({ _id: req.params.invoiceId, storeId: store._id }).lean()
      : null;
    if (!invoice) return res.status(404).json({ error: 'الفاتورة غير موجودة', code: 'INVOICE_NOT_FOUND' });
    return res.json({ invoice: storeBilling.invoiceView(await withInvoiceCompany(invoice)) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// The signed-in store's ratings: average, how many of each star, and the
// customers' stars and comments (first names), newest first.
router.get('/me/ratings', auth, requireRole('store'), async (req, res) => {
  try {
    const store = await Store.findOne({ userId: req.userId }).select('_id ratingCount').lean();
    if (!store) return res.status(404).json({ error: 'Store not found', code: 'STORE_NOT_FOUND' });
    const paging = pageRequest({ page: req.query.page }, { defaultSize: 30 });
    const result = await storeRatings(store._id, { skip: paging.skip, limit: paging.pageSize });
    return res.json({ ...result, ...pageInfo(result.count, paging) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// One store, as a customer sees it.
// The customer's favourite stores (the owner, 2026-12-18): «متاجري المفضلة»
// on the home screen, newest first. Only stores customers can still open
// are listed; a gone one stays saved but hidden.
const MAX_FAVORITE_STORES = 50;

// How many customers keep this store in their favourites, shown by the ♡
// on its page like followers (the owner, 2026-12-20). Deleted accounts
// are not counted.
function favoriteCountOf(storeId) {
  return User.countDocuments({ favoriteStores: storeId, deleted: { $ne: true } });
}

router.get('/favorites', auth, requireRole('customer'), async (req, res) => {
  try {
    // Off for now (services/featureSwitches.js): the row goes from the home, the list is kept.
    if (await featureRefusal('favorites')) return res.json({ stores: [] });
    const user = await User.findById(req.userId).select('favoriteStores').lean();
    const ids = (user?.favoriteStores || []).map(String);
    if (ids.length === 0) return res.json({ stores: [] });
    const rows = await Store.aggregate([
      { $match: { _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } } },
      ...await shownTo(req.authUser),
    ]);
    const sections = await StoreSection.find({ _id: { $in: rows.map((store) => store.sectionId) }, active: true })
      .select('name')
      .lean();
    const sectionNames = new Map(sections.map((section) => [String(section._id), section.name]));
    const byId = new Map(rows.map((store) => [String(store._id), store]));
    const stores = ids
      .map((id) => byId.get(id))
      .filter((store) => store && sectionNames.has(String(store.sectionId)))
      .map((store) => customerStore(store, sectionNames.get(String(store.sectionId))));
    return res.json({ stores });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// ♡ on a store's page: adds it to the front of the favourites, or takes it
// out. Answers with whether it is a favourite now.
router.put('/:id/favorite', auth, requireRole('customer'), refuseWhenOff('favorites'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
    }
    const storeId = new mongoose.Types.ObjectId(req.params.id);
    const exists = await Store.exists({ _id: storeId });
    if (!exists) return res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
    await User.updateOne({ _id: req.userId }, { $pull: { favoriteStores: storeId } });
    await User.updateOne(
      { _id: req.userId },
      { $push: { favoriteStores: { $each: [storeId], $position: 0, $slice: MAX_FAVORITE_STORES } } },
    );
    return res.json({ favorite: true, favoriteCount: await favoriteCountOf(storeId) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.delete('/:id/favorite', auth, requireRole('customer'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.json({ favorite: false, favoriteCount: 0 });
    const storeId = new mongoose.Types.ObjectId(req.params.id);
    await User.updateOne({ _id: req.userId }, { $pull: { favoriteStores: storeId } });
    return res.json({ favorite: false, favoriteCount: await favoriteCountOf(storeId) });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.get('/:id', auth, requireRole('customer'), async (req, res) => {
  try {
    const [store] = await Store.aggregate([
      { $match: { _id: new mongoose.Types.ObjectId(req.params.id) } },
      ...await shownTo(req.authUser),
    ]);
    if (!store) return res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
    const section = await StoreSection.findById(store.sectionId).select('name active').lean();
    if (!section?.active) return res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
    // The customer's open order there: one at a time per store, so the app
    // shows it instead of a new order form.
    const open = await openStoreOrderOf(req.userId, store._id, { io: req.app.get('io') });
    // The stores stopped by the owner: only a store they have an order with.
    const refused = open ? null : await storesRefusal();
    if (refused) return res.status(refused.status).json(refused.body);
    const [favorite, favoriteCount] = await Promise.all([
      User.exists({ _id: req.userId, favoriteStores: store._id }),
      favoriteCountOf(store._id),
    ]);
    const prepTypical = await typicalPrep(store._id);
    return res.json({
      store: {
        ...customerStore(store, section.name),
        // Its working hours, on its page (the lists carry nextOpening only).
        hours: publicHours(store.hours),
        openOrderId: open ? String(open._id) : null,
        // «استلام من المحل»: the switch is on and this store's app can handle it.
        pickup: await pickupAvailableFor(store),
        // The insurance on top of this customer's goods here (0: none), which
        // the wallet's own cannot say: a store may be left out of it.
        insuranceFee: (await feeFor({ customerId: req.userId, storeUserId: store.userId })).fee,
        favorite: Boolean(favorite),
        favoriteCount,
        // «التحضير عادة 15–25 د» (the owner, 2026-12-18), or null.
        prepTypical,
      },
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

module.exports = router;
