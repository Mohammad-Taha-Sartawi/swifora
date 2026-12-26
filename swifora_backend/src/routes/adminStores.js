// The stores in the dashboard (always on in the app, owner 2026-12-12): the sections of the
// تسوّق page, new store sign-ups (approve or refuse, as for drivers) and
// the approved stores. Mounted at /admin/stores behind the admin session,
// CSRF and permission checks (services/adminPermissions.js, group
// "stores").
const express = require('express');
const mongoose = require('mongoose');
const displayTime = require('../services/displayTime');
const { newAccountFreeDays } = require('../services/newAccountFreeDays');
const { PAY_VIA_LABELS, paymentExtras } = require('../services/paymentMethods');
const { adminCan } = require('../services/adminPermissions');
const { postponementView } = require('../services/postponement');
const { pinView } = require('../services/storePin');
const { SECTION_ORDER } = require('../services/storeSectionOrder');
const { directOrdersBlockView } = require('../services/storeDirectOrders');
const { canSeeMoney, reasonForStaff } = require('../services/moneyVisibility');
const User = require('../models/User');
const storeCart = require('../services/storeCart');
const { reportPeriod } = require('../services/commissionReport');
const PendingStore = require('../models/PendingStore');
const Store = require('../models/Store');
const StoreSection = require('../models/StoreSection');
const sectionKinds = require('../services/sectionKinds');
const StoreOrder = require('../models/StoreOrder');
const Order = require('../models/Order');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { storeImageUpload, saveStoreImage, deleteStoreImage, STORE_IMAGE_MESSAGE } = require('../services/storeImages');
const { storeText, storeLocationFromText, storePlaceProblem, SECTION_NAME_MAX, STORE_NAME_MAX, STORE_DESCRIPTION_MAX } = require('../services/storeFields');
const { canonicalArea, isValidAreaForGovernorate } = require('../services/registrationLocation');
const { personName, PERSON_NAME_MESSAGE } = require('../security/requestInput');
const { DEFAULT_PLAN, getPlanSettings, normalizePlan } = require('../services/commissionSettings');
const bcrypt = require('bcryptjs');
const { createUserNotification } = require('../services/mobileNotifications');
const { notificationExpiry } = require('../services/notificationWindow');
const { freezeFields, freezeView, notifyAccountStatus } = require('../services/accountFreeze');
const { recordAccountChanges, snapshotOf } = require('../services/accountChanges');
const { TimedFreezeError, backSentences, freezeInput, freezeOpenly } = require('../services/timedFreeze');
const { resumeWorkHours } = require('../services/workHours');
const { ListFilterError, storeListConditions } = require('../services/accountListFilters');
const { daysRefusal, freezeEndRoute } = require('../services/freezeEndRoute');
const { applyAccountBlocks, matchView } = require('../services/accountBans');
const { identityHold, identityProblem, newPhonesFor } = require('../services/accountIdentity');
const { rejectionReasonFrom, recordRejection, tellApproved } = require('../services/signupRejections');
const { signupContact } = require('../services/signupContact');
const { tellApprovedByPush, tellRejectedByPush } = require('../services/signupPush');
const { recordSignUp } = require('../services/legalConsent');
const { approvedAccountVerificationFields, messageLinkForAccount } = require('../services/emailVerification');
const { mobileSessionRotationFilter } = require('../services/mobileSession');
const { emailStateOf } = require('../services/oldAccountsEmail');
const {
  MIN_MOBILE_PASSWORD_LENGTH,
  MAX_MOBILE_PASSWORD_LENGTH,
  isValidMobilePassword,
  PASSWORD_HASH_ROUNDS,
  MIN_PROVIDER_BOOTSTRAP_PASSWORD_LENGTH,
  isValidProviderBootstrapPassword,
} = require('../security/passwordPolicy');
const { normalizeMobileEmail, isValidMobileEmail } = require('../security/mobileEmail');
const { newAccountEmailProblem } = require('../services/emailCheck');
const { searchConditions } = require('../services/accountSearch');
const { storeNamePattern, isSearchLongEnough } = require('../services/storeNameSearch');
const {
  normalizePhoneNumber,
  isValidPhoneNumber,
  INVALID_PHONE_MESSAGE,
  replacePrimaryPhone,
} = require('../services/phoneNumbers');
const { executeTransaction } = require('../services/transaction');
const { generatePublicId } = require('../utils/publicId');
const { setAccountVerified } = require('../services/accountVerification');
const { pageRequest, pageInfo } = require('../services/listPage');
const { sendInternalServerFailure } = require('../security/errorResponse');
const { deleteAccount, AccountDeletionBlockedError } = require('../services/accountDeletion');
const { deliveryStage } = require('../services/storeHandover');
const storeBilling = require('../services/storeBilling');
const { undoStorePayment, undoablePayment } = require('../services/storePaymentUndo');
const { codeLockView, unlockPaymentCode } = require('../services/paymentCodeHours');
const { OrderActionError, actorOf } = require('../services/orderEvents');
const { deletedBefore } = require('../services/deletedBefore');
const { approvedNote, linkApproved, repsOfRequests } = require('../services/repLinks');
const { leftRepDetails, plannedChange, saveChange } = require('../services/governorateChanges');
const { sendMoneyFailure } = require('../services/moneyFailure');
const { withInvoiceCompany } = require('../services/companyDetails');
const StoreInvoice = require('../models/StoreInvoice');
const catalog = require('../services/storeCatalog');
const { teamCatalog } = require('../services/storeItemsByTeam');
const deals = require('../services/storeDeals');
const changeRequests = require('../services/storeChangeRequests');
const { normalizeHours } = require('../services/storeHours');
const { applyStoreHours } = require('../services/workHours');
const { findActiveAccountByPublicId } = require('../services/accountRelease');
const { isValidAdminPublicId } = require('../utils/publicId');
const { CUSTOMER_CANCEL_REASONS } = require('../services/orderLifecycle');
const { adminCancelStoreOrder } = require('../services/storeOrders');
const { customerMinutesOf, storeMinutesOf } = require('../services/storeOrderTimes');
const { openStateFilter, openWithoutPhone, storeOrderSearch } = require('../services/storeListing');
const storePickup = require('../services/storePickup');
const { hisHere } = require('../services/placeScope');
const { cancelReadyPickupByAdmin } = require('../services/storePickupFlow');
const StoreOrderChatMessage = require('../models/StoreOrderChatMessage');
const { storeRatings } = require('../services/storeRatings');
const { publicHours } = require('../services/storeHours');
const storeOrderChat = require('../services/storeOrderChat');
const { sendImage } = require('../services/orderChat');
const freeMonth = require('../services/freeMonth');
const { afterEmailChange, emailChangeAllowed, emailChangeUpdate } = require('../services/accountEmailChange');
const { forgetOtherPhones } = require('../services/pushDevices');

const router = express.Router();
// «أجّل التجميد» (services/freezePostponement.js).
router.use(require('../services/freezePostponementRoutes')('stores'));
// «ثبّت المتجر أول القائمة» (services/storePin.js).
router.use(require('./adminStorePin'));
// The arrows that order the sections (services/storeSectionOrder.js).
router.use(require('./adminStoreSectionOrder'));
// «منع من طلب سائق مباشرة» (services/storeDirectOrders.js).
router.use(require('./adminStoreDirectOrders'));
// Team notes on this kind of file (services/accountNotes.js).
router.use(require('../services/accountNotes').accountNotesRoutes('store'));
// «غيّر المحافظة» and its record.
router.use(require('../services/governorateRoutes').governorateRoutes('store'));
// A store order's file, details and notes (routes/adminOrderTeam.js).
router.use('/orders', require('./adminOrderTeam').storeOrderRoutes);
router.use('/orders', require('./adminOrderFixes').storeOrderFixRoutes);
// The store's step on its order, done for it (services/storeOrderByTeam.js).
router.use('/orders', require('./adminStoreOrderSteps'));
// The file's phones and blocks (services/accountBans.js).
router.use(require('../services/accountDeviceRoutes').accountDeviceRoutes('store'));
// How its owner reaches the account, what is stopped for it, signing it out.
router.use(require('../services/accountAccessRoutes').accountAccessRoutes('store'));
// The file's other parts: the blue badge's conditions.
router.use(require('../services/accountFileParts').storeFileParts());
rejectInvalidObjectIdParams(router, ['id']);

const fail = (res, status, message) => res.status(status).json({ success: false, message });

// ---- Sections ------------------------------------------------------------

function sectionFields(body) {
  const name = storeText(body?.name, SECTION_NAME_MAX);
  if (!name || name.length < 2) return { error: `اسم القسم من حرفين إلى ${SECTION_NAME_MAX} حرفاً` };
  const active = String(body?.active ?? 'true') !== 'false';
  // Its stores' add-item form (services/sectionKinds.js); '' = by its
  // name. Not sent (an older page): left as it is.
  if (body?.formKind === undefined) return { name, active };
  const formKind = typeof body.formKind === 'string' ? body.formKind.trim() : '';
  if (formKind && !sectionKinds.isKind(formKind)) return { error: 'نوع النموذج غير موجود' };
  return { name, active, formKind };
}

async function sameNameExists(name, exceptId) {
  const sections = await StoreSection.find(exceptId ? { _id: { $ne: exceptId } } : {}).select('name').lean();
  return sections.some((section) => section.name.toLowerCase() === name.toLowerCase());
}

// The add-item forms a section can give its stores, for the section form.
router.get('/section-kinds', (req, res) => res.json({ kinds: sectionKinds.kindChoices() }));

router.get('/sections', async (req, res) => {
  try {
    const sections = await StoreSection.find().sort(SECTION_ORDER).lean();
    const [stores, pending] = await Promise.all([
      Store.aggregate([{ $group: { _id: '$sectionId', count: { $sum: 1 } } }]),
      PendingStore.aggregate([{ $group: { _id: '$sectionId', count: { $sum: 1 } } }]),
    ]);
    const counts = (rows) => new Map(rows.map((row) => [String(row._id), row.count]));
    const storeCounts = counts(stores);
    const pendingCounts = counts(pending);
    return res.json(sections.map((section) => ({
      id: String(section._id),
      name: section.name,
      imageUrl: section.imageUrl || '',
      sortOrder: section.sortOrder,
      active: section.active === true,
      // '' when staff left it to the name; [kind]: the form its stores get.
      formKind: section.formKind || '',
      kind: sectionKinds.kindOf(section),
      stores: storeCounts.get(String(section._id)) || 0,
      pending: pendingCounts.get(String(section._id)) || 0,
    })));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/sections', storeImageUpload('image'), async (req, res) => {
  try {
    const fields = sectionFields(req.body);
    if (fields.error) return fail(res, 400, fields.error);
    if (await sameNameExists(fields.name)) return fail(res, 409, 'يوجد قسم بهذا الاسم');
    let imageUrl = '';
    if (req.file) {
      imageUrl = await saveStoreImage(req.file);
      if (!imageUrl) return fail(res, 400, STORE_IMAGE_MESSAGE);
    }
    // A new section comes last; the arrows move it (services/storeSectionOrder.js).
    const last = await StoreSection.findOne().sort({ sortOrder: -1 }).select('sortOrder').lean();
    await StoreSection.create({ ...fields, imageUrl, sortOrder: (last?.sortOrder ?? -1) + 1 });
    return res.status(201).json({ success: true, message: `تمت إضافة القسم (${fields.name})` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/sections/:id', storeImageUpload('image'), async (req, res) => {
  try {
    const section = await StoreSection.findById(req.params.id);
    if (!section) return fail(res, 404, 'القسم غير موجود');
    const fields = sectionFields(req.body);
    if (fields.error) return fail(res, 400, fields.error);
    if (await sameNameExists(fields.name, section._id)) return fail(res, 409, 'يوجد قسم بهذا الاسم');
    const oldImage = section.imageUrl;
    if (req.file) {
      const imageUrl = await saveStoreImage(req.file);
      if (!imageUrl) return fail(res, 400, STORE_IMAGE_MESSAGE);
      section.imageUrl = imageUrl;
    }
    Object.assign(section, fields, { updatedAt: new Date() });
    await section.save();
    if (req.file && oldImage !== section.imageUrl) await deleteStoreImage(oldImage);
    return res.json({ success: true, message: `تم حفظ القسم (${section.name})` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// A section with stores (or sign-ups) in it is not deleted: it can be
// hidden instead, so no store is left without a section.
router.delete('/sections/:id', async (req, res) => {
  try {
    const section = await StoreSection.findById(req.params.id).lean();
    if (!section) return fail(res, 404, 'القسم غير موجود');
    if (await Store.exists({ sectionId: section._id }) || await PendingStore.exists({ sectionId: section._id })) {
      return fail(res, 409, 'في هذا القسم متاجر أو طلبات تسجيل، فلا يُحذف. يمكنك إخفاؤه بدلاً من ذلك.');
    }
    await StoreSection.deleteOne({ _id: section._id });
    await deleteStoreImage(section.imageUrl);
    return res.json({ success: true, message: `تم حذف القسم (${section.name})` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// ---- New store sign-ups ----------------------------------------------------

async function sectionNames(ids) {
  const sections = await StoreSection.find({ _id: { $in: ids } }).select('name').lean();
  return new Map(sections.map((section) => [String(section._id), section.name]));
}

router.get('/requests', async (req, res) => {
  try {
    const requests = await PendingStore.find().sort({ createdAt: -1 }).lean();
    const names = await sectionNames(requests.map((request) => request.sectionId));
    const [reps, before] = await Promise.all([repsOfRequests(requests), deletedBefore(requests)]);
    return res.json(requests.map((request) => ({
      id: String(request._id),
      storeName: request.storeName,
      ownerName: request.ownerName,
      email: request.email,
      phone: request.phone,
      sectionId: request.sectionId ? String(request.sectionId) : '',
      sectionName: request.sectionId ? names.get(String(request.sectionId)) || '' : '',
      // What it sells when it picked no section: the team picks one on approval.
      sectionNote: request.sectionNote || '',
      description: request.description || '',
      governorate: request.governorate,
      area: request.area,
      location: request.location,
      // The rep whose code it came with, and why it would not be his, if so.
      rep: reps.get(String(request._id)) || null,
      // His account of before, deleted a short while ago.
      deletedBefore: before.get(String(request._id)) || null,
      banMatch: matchView(request.banMatch),
      // Refused before, and put back (services/refusedSignups.js).
      returned: request.returned || null,
      emailVerificationRequired: request.emailVerificationRequired === true,
      emailVerified: request.emailVerified === true,
      createdAt: request.createdAt,
    })));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/requests/:id/approve', async (req, res) => {
  const hold = identityHold();
  try {
    const request = await PendingStore.findById(req.params.id).select('email phone sectionId').lean();
    if (!request) return fail(res, 404, 'طلب التسجيل غير موجود');
    // The section the team picks here, or the one the store picked; a
    // store without one cannot be found in تسوّق, so it needs one now.
    const chosen = req.body?.sectionId;
    let sectionId = request.sectionId || null;
    if (chosen !== undefined && chosen !== null && String(chosen) !== '') {
      const section = mongoose.isValidObjectId(chosen)
        ? await StoreSection.findById(chosen).select('_id').lean()
        : null;
      if (!section) return fail(res, 400, 'القسم المختار غير موجود.');
      sectionId = section._id;
    }
    if (!sectionId || !await StoreSection.exists({ _id: sectionId })) {
      return res.status(400).json({ success: false, message: 'اختر قسم المتجر قبل القبول.', code: 'SECTION_REQUIRED' });
    }
    // The email or the number may have been taken since (by a customer,
    // say): the request cannot become an account with it.
    const identity = { email: request.email, phones: [request.phone] };
    await hold.take(identity);
    const taken = await identityProblem(identity, { exceptPendingId: request._id });
    if (taken) return fail(res, 409, `لا يمكن قبول الطلب: ${taken} ارفض الطلب واكتب السبب.`);
    const publicId = await generatePublicId();
    const planOfRequest = (await PendingStore.findById(req.params.id).select('commissionPlan').lean())?.commissionPlan;
    // The plan picked at sign-up, collection on.
    const freeDays = await newAccountFreeDays('stores');
    const billing = await storeBilling.approvedStoreBilling(planOfRequest, new Date(), freeDays);
    const result = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const pending = await PendingStore.findById(req.params.id).select('+password +signupPush +legalAccepted').session(session);
        if (!pending) return { outcome: 'not_found' };
        const [user] = await User.create([{
          fullName: pending.ownerName,
          email: pending.email,
          phoneNumbers: [{ number: pending.phone, primary: true }],
          password: pending.password,
          role: 'store',
          area: pending.area,
          governorate: pending.governorate,
          governorateLevel: false,
          publicId,
          status: 'active',
          // Whether the email was confirmed (services/emailVerification.js).
          ...approvedAccountVerificationFields(pending),
        }], { session });
        const [created] = await Store.create([{
          userId: user._id,
          name: pending.storeName,
          sectionId,
          description: pending.description || '',
          phone: pending.phone,
          governorate: pending.governorate,
          area: pending.area,
          location: { lat: pending.location.lat, lng: pending.location.lng },
          billing: pending.commissionPlan === planOfRequest
            ? billing
            : await storeBilling.approvedStoreBilling(pending.commissionPlan, new Date(), freeDays),
          // The free days from today (services/freeMonth.js).
          ...freeMonth.newAccountFreeFields(new Date(), freeDays),
        }], { session });
        await recordSignUp(user._id, pending.legalAccepted, session);
        const linked = await linkApproved({ pending, side: 'store', account: created, user, session });
        const deletion = await PendingStore.deleteOne({ _id: pending._id }, { session });
        if (deletion.deletedCount !== 1) throw new Error('Pending store approval conflict');
        return {
          outcome: 'approved',
          storeName: pending.storeName,
          ownerName: pending.ownerName,
          email: pending.email,
          phone: pending.phone,
          signupPush: pending.signupPush,
          userId: user._id,
          logoUrl: pending.logoUrl,
          storeId: created._id,
          linked,
        };
      },
    });
    if (result.outcome === 'not_found') return fail(res, 404, 'طلب التسجيل غير موجود');
    await hold.release();
    // A store has no picture: one a request sent before 2026-12-08 goes.
    await deleteStoreImage(result.logoUrl);
    // A store that picked the subscription: its first month is charged now.
    await storeBilling.chargeStoreSubscription(result.storeId);
    // The owner learns they can sign in (not awaited: mail must not slow this).
    tellApproved({ email: result.email, name: result.ownerName, role: 'store' });
    // And in the app, when it sent its device with the sign-up (services/signupPush.js).
    tellApprovedByPush({ userId: result.userId, signupPush: result.signupPush, role: 'store' });
    // Its email not confirmed yet: a link to send in the message too.
    const confirmLink = await messageLinkForAccount(result.userId, { req }).catch(() => '');
    return res.json({
      success: true,
      message: `تم قبول المتجر (${result.storeName}) بنجاح${approvedNote(result.linked)}`,
      // For the message the owner sends from their phone (services/signupContact.js).
      contact: {
        ...signupContact({ name: result.ownerName, phone: result.phone, role: 'store', outcome: 'approved' }),
        ...(confirmLink ? { confirmLink } : {}),
      },
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  } finally {
    await hold.release();
  }
});

router.delete('/requests/:id/reject', async (req, res) => {
  try {
    // The reason reaches the owner (signing in and email).
    const { reason, error } = rejectionReasonFrom(req.body);
    if (error) return fail(res, 400, error);
    const pending = await PendingStore.findOneAndDelete({ _id: req.params.id }).select('+password +signupPush +legalAccepted').lean();
    if (!pending) return fail(res, 404, 'طلب التسجيل غير موجود');
    await deleteStoreImage(pending.logoUrl);
    const { emailed } = await recordRejection({ pending, role: 'store', reason, admin: req.adminUser });
    tellRejectedByPush({ signupPush: pending.signupPush, role: 'store' });
    return res.json({
      success: true,
      emailed,
      message: `تم رفض طلب المتجر (${pending.storeName})${emailed ? '، وأُرسل السبب إلى بريد صاحبه' : ''}. يرى السبب عند تسجيل الدخول.`,
      contact: signupContact({ name: pending.ownerName, phone: pending.phone, role: 'store', outcome: 'rejected', reason }),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// ---- Adding a store (owner, 2026-12-12) -------------------------------------

// As «إضافة سائق»: the account and the store made at once, active, from the
// dashboard (no sign-up in the app, no review). The owner of the store signs
// in with the first password and is asked to change it.
router.post('/', async (req, res) => {
  const hold = identityHold();
  try {
    const body = req.body || {};
    const ownerName = personName(body.ownerName);
    if (!ownerName) return fail(res, 400, PERSON_NAME_MESSAGE);
    const email = normalizeMobileEmail(body.email);
    if (!isValidMobileEmail(email)) return fail(res, 400, 'البريد الإلكتروني غير صحيح.');
    const phone = normalizePhoneNumber(body.phone);
    if (!isValidPhoneNumber(phone)) return fail(res, 400, INVALID_PHONE_MESSAGE);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!isValidProviderBootstrapPassword(password)) {
      return fail(res, 400, `كلمة المرور الأولية يجب أن تكون بين ${MIN_PROVIDER_BOOTSTRAP_PASSWORD_LENGTH} و128 حرفاً وألا تكون كلمة افتراضية واضحة`);
    }
    if (password !== body.passwordConfirm) return fail(res, 400, 'كلمتا المرور غير متطابقتين');

    const storeName = storeText(body.storeName, STORE_NAME_MAX);
    if (!storeName || storeName.length < 2) return fail(res, 400, `اكتب اسم المتجر (من حرفين إلى ${STORE_NAME_MAX} حرفاً).`);
    const description = storeText(body.description || '', STORE_DESCRIPTION_MAX + 1) ?? '';
    if (description.length > STORE_DESCRIPTION_MAX) return fail(res, 400, `الوصف ${STORE_DESCRIPTION_MAX} حرفاً على الأكثر.`);
    const section = mongoose.isValidObjectId(body.sectionId)
      ? await StoreSection.findById(body.sectionId).select('_id').lean()
      : null;
    if (!section) return fail(res, 400, 'اختر قسم المتجر.');
    const governorate = typeof body.governorate === 'string' ? body.governorate.trim() : '';
    const area = canonicalArea(governorate, body.area);
    if (!isValidAreaForGovernorate(governorate, area)) return fail(res, 400, 'اختر المحافظة والقرية أو المدينة.');
    const location = storeLocationFromText(body.location);
    if (!location) {
      return fail(res, 400, storePlaceProblem(body.location));
    }
    const plan = normalizePlan(body.commissionPlan) || DEFAULT_PLAN;

    const emailProblem = await newAccountEmailProblem(email);
    if (emailProblem) return fail(res, 400, emailProblem.error);
    // One email and one number, one account (services/accountIdentity.js).
    await hold.take({ email, phones: [phone] });
    const taken = await identityProblem({ email, phones: [phone] });
    if (taken) return fail(res, 409, taken);

    const publicId = await generatePublicId();
    const freeDays = await newAccountFreeDays('stores');
    const billing = await storeBilling.approvedStoreBilling(plan, new Date(), freeDays);
    const hashed = await bcrypt.hash(password, PASSWORD_HASH_ROUNDS);
    const created = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const [user] = await User.create([{
          fullName: ownerName,
          email,
          phoneNumbers: [{ number: phone, primary: true }],
          password: hashed,
          mustChangePassword: true,
          role: 'store',
          area,
          governorate,
          governorateLevel: false,
          publicId,
          status: 'active',
        }], { session });
        const [store] = await Store.create([{
          userId: user._id,
          name: storeName,
          sectionId: section._id,
          description,
          phone,
          governorate,
          area,
          location,
          billing,
          // The free days from today (services/freeMonth.js).
          ...freeMonth.newAccountFreeFields(new Date(), freeDays),
        }], { session });
        return store;
      },
    });
    // A store on the subscription: its first month is charged now.
    await storeBilling.chargeStoreSubscription(created._id);
    return res.json({
      success: true,
      // The staff log names the new store from it.
      id: String(created._id),
      message: `تم إضافة المتجر (${storeName}) بنجاح! يدخل صاحبه بالبريد وكلمة المرور الأولية، وسيُطلب منه تغييرها عند أول دخول.`,
    });
  } catch (err) {
    if (err?.code === 11000) return fail(res, 409, 'البريد الإلكتروني أو رقم الحساب مستخدم بالفعل.');
    return sendInternalServerFailure(res, err);
  } finally {
    await hold.release();
  }
});

// ---- Approved stores ---------------------------------------------------------

/**
 * The stores matching the dashboard's search (?q=): the store's name (أ/ا,
 * ة/ه, ى/ي alike), its phone or ID, or its owner's name, ID, email or
 * phone. Null when there is no search.
 */
async function storeSearchFilter(raw) {
  const query = String(raw ?? '').trim().slice(0, 100);
  if (!query) return null;
  // An account's ID: that store only (services/accountSearch.js).
  const conditions = await searchConditions(query);
  const owners = conditions
    ? await User.find({ $and: [{ role: 'store' }, conditions.any] }).select('_id').limit(200).lean()
    : [];
  const any = [{ userId: { $in: owners.map((owner) => owner._id) } }];
  // The store's own name, phone and id (the account fields are the owner's).
  if (conditions) any.push(...conditions.any.$or.filter((condition) => ['name', 'phone', '_id'].includes(Object.keys(condition)[0])));
  if (!conditions?.byId && isSearchLongEnough(query)) any.push({ name: { $regex: storeNamePattern(query), $options: 'i' } });
  return { $or: any };
}

router.get('/', async (req, res) => {
  try {
    const paging = pageRequest(req.query);
    const filter = (await storeSearchFilter(req.query.q)) || {};
    // «بالشهر المجاني»: stores whose free month is still on.
    if (String(req.query.free || '') === 'on') filter.freeUntil = { $gt: new Date() };
    // «مفتوحة» or «مغلقة»: the home page's two cards.
    const openState = await openStateFilter(req.query.open);
    const conditions = await storeListConditions(req.query);
    if (openState) conditions.push(openState);
    if (conditions.length > 0) filter.$and = conditions;
    const [stores, total] = await Promise.all([
      Store.find(filter).sort({ approvedAt: -1 }).skip(paging.skip).limit(paging.pageSize).lean(),
      Store.countDocuments(filter),
    ]);
    const [names, owners] = await Promise.all([
      sectionNames(stores.map((store) => store.sectionId)),
      User.find({ _id: { $in: stores.map((store) => store.userId) } }).select('fullName email status publicId accountVerified demoKitId').lean(),
    ]);
    const ownerById = new Map(owners.map((owner) => [String(owner._id), owner]));
    const orderCounts = await storeOrderCounts(stores.map((store) => store._id));
    const unreached = await openWithoutPhone(stores, owners);
    return res.json({
      stores: stores.map((store) => {
        const owner = ownerById.get(String(store.userId)) || {};
        const counts = orderCounts.get(String(store._id)) || {};
        return {
          id: String(store._id),
          name: store.name,
          sectionName: names.get(String(store.sectionId)) || '',
          description: store.description || '',
          phone: store.phone,
          governorate: store.governorate,
          area: store.area,
          location: store.location,
          ownerName: owner.fullName || '',
          email: owner.email || '',
          publicId: owner.publicId || '',
          accountVerified: owner.accountVerified === true,
          status: owner.status || '',
          open: store.open === true,
          // Open, and no phone of it gets the orders' notifications.
          openWithoutPhone: unreached.has(String(store.userId)),
          // On top of the customers' lists: { until, at, by }, or null.
          pin: pinView(store),
          approvedAt: store.approvedAt,
          // «بلّش · صرله» and the free month (services/freeMonth.js).
          freeMonth: freeMonth.freeMonthView(store.approvedAt || store.createdAt, store.freeUntil),
          // Its orders: all of them, those still with the store, and those
          // it handed to the drivers ([pickup] of the ready ones, when there
          // are any: «استلام من المحل», never sent to a driver; of those,
          // [pickupWaiting] are still at the store, waiting for the customer).
          orders: {
            total: counts.total || 0,
            active: counts.active || 0,
            ready: counts.ready || 0,
            ...(counts.pickup > 0 ? { pickup: counts.pickup } : {}),
            ...(counts.pickupWaiting > 0 ? { pickupWaiting: counts.pickupWaiting } : {}),
            ...ownDeliveryCounts(counts),
          },
        };
      }),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    if (err instanceof ListFilterError) return res.status(400).json({ success: false, message: err.message });
    return sendInternalServerFailure(res, err);
  }
});

// ---- Orders from stores ------------------------------------------------------

const ACTIVE_STORE_ORDER = ['pending', 'priced', 'preparing'];

/**
 * Per store id: { total, active, ready, pickup, pickupWaiting } of its
 * orders. [pickup]: the ready ones that are «استلام من المحل» (never sent to
 * the drivers). [pickupWaiting]: those of them the customer has not taken yet
 * (services/storePickup.js openPickupFilter): still at the store, and with
 * [active] what keeps the store from being deleted
 * (services/storeDeletion.js activeStoreOrders).
 */
async function storeOrderCounts(storeIds) {
  if (storeIds.length === 0) return new Map();
  const rows = await StoreOrder.aggregate([
    { $match: { storeId: { $in: storeIds } } },
    {
      $group: {
        _id: '$storeId',
        total: { $sum: 1 },
        active: { $sum: { $cond: [{ $in: ['$status', ACTIVE_STORE_ORDER] }, 1, 0] } },
        ready: { $sum: { $cond: [{ $eq: ['$status', 'ready'] }, 1, 0] } },
        pickup: {
          $sum: { $cond: [{ $and: [{ $eq: ['$status', 'ready'] }, { $eq: ['$fulfillment', 'pickup'] }] }, 1, 0] },
        },
        // «بوصّلها أنا»: the ready ones the store takes itself, and those
        // of them on their way now.
        ownDelivery: {
          $sum: { $cond: [{ $and: [{ $eq: ['$status', 'ready'] }, { $eq: ['$fulfillment', 'store'] }] }, 1, 0] },
        },
        ownWaiting: {
          $sum: {
            $cond: [{
              $and: [
                { $eq: ['$status', 'ready'] },
                { $eq: ['$fulfillment', 'store'] },
                { $eq: [{ $ifNull: ['$deliveryClosedAt', null] }, null] },
              ],
            }, 1, 0],
          },
        },
        // With [pickup]'s waiting ones, the store's own deliveries on their
        // way («بوصّلها أنا»): the store still has them.
        pickupWaiting: {
          $sum: {
            $cond: [{
              $and: [
                { $eq: ['$status', 'ready'] },
                { $in: ['$fulfillment', ['pickup', 'store']] },
                // A field that is missing is not `null` to $eq.
                { $eq: [{ $ifNull: ['$deliveryClosedAt', null] }, null] },
              ],
            }, 1, 0],
          },
        },
      },
    },
  ]);
  return new Map(rows.map((row) => [String(row._id), row]));
}

/** «بوصّلها أنا» among a store's counts, when it has any: no driver took them. */
function ownDeliveryCounts(counts) {
  return {
    ...(counts.ownDelivery > 0 ? { ownDelivery: counts.ownDelivery } : {}),
    ...(counts.ownWaiting > 0 ? { ownWaiting: counts.ownWaiting } : {}),
  };
}

// ---- What the stores owe the platform (services/storeBilling.js) -------

function adminIdOfRequest(req) {
  const id = req.session?.admin?.id || req.adminUser?._id;
  return id && mongoose.isValidObjectId(id) ? id : null;
}

function billingFailure(res, err) {
  if (err instanceof storeBilling.StoreBillingError) {
    return res.status(err.status).json({ success: false, code: err.code, message: err.message, ...err.extra });
  }
  return sendInternalServerFailure(res, err);
}

// Every store with its plan, collection stage and what it owes, those that
// owe the most first.
router.get('/billing', async (req, res) => {
  try {
    // Not a «حساب عرض» store (services/demoKits.js): it pays nothing.
    const demoOwners = await User.distinct('_id', { role: 'store', demoKitId: { $ne: null } });
    const stores = await Store.find({ userId: { $nin: demoOwners } }).select('name userId billing open').lean();
    const owners = await User.find({ _id: { $in: stores.map((store) => store.userId) } }).select('publicId').lean();
    const publicIdOf = new Map(owners.map((owner) => [String(owner._id), owner.publicId || '']));
    const rows = await Promise.all(stores.map(async (store) => ({
      id: String(store._id),
      name: store.name,
      publicId: publicIdOf.get(String(store.userId)) || '',
      // The owner's account: «تذكير» on «مين عليه» messages it.
      userId: String(store.userId),
      open: store.open === true,
      ...storeBilling.billingState(store),
      // «أجّل التجميد»: { until, at, by }, or null.
      postponed: postponementView(store.billing),
      owed: await storeBilling.balanceOf(store._id),
    })));
    rows.sort((a, b) => b.owed - a.owed || a.name.localeCompare(b.name, 'ar'));
    const totalOwed = Math.round(rows.reduce((sum, row) => sum + row.owed, 0) * 100) / 100;
    return res.json({ success: true, stores: rows, totalOwed });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// «استلام من المحل» for store orders (services/storePickup.js): the owner's
// switch. Off until switched on; switching it off only stops new pickup
// orders, those already placed go on to their end.
router.get('/pickup', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await storePickup.storePickupSettings({ fresh: true }));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/pickup', async (req, res) => {
  try {
    const input = storePickup.storePickupInput(req.body);
    if (input.error) return fail(res, 400, input.error);
    const state = await storePickup.setStorePickup(input.value);
    return res.json({
      success: true,
      ...state,
      message: state.enabled
        ? 'تم تشغيل «استلام من المحل»: يظهر للزبائن عند المتاجر التي حدّثت تطبيقها.'
        : 'تم إيقاف «استلام من المحل»: الطلبات الجديدة توصيل فقط، والطلبات الجارية تكمل.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// «بوصّلها أنا» (the owner, 2026-12-25; services/storePickup.js): the
// owner's switch. Off until switched on; switching it off only stops new
// orders priced that way, those already priced go on to their end.
/** The switch, with what a store owes for each order it delivers itself. */
async function ownDeliveryView(state) {
  const { perOrder, vatPercent } = await getPlanSettings();
  return { ...state, commission: { ...perOrder, vatPercent } };
}

router.get('/own-delivery', async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    return res.json(await ownDeliveryView(await storePickup.storeOwnDeliverySettings({ fresh: true })));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/own-delivery', async (req, res) => {
  try {
    const input = storePickup.storeOwnDeliveryInput(req.body);
    if (input.error) return fail(res, 400, input.error);
    const state = await storePickup.setStoreOwnDelivery(input.value);
    return res.json({
      success: true,
      ...await ownDeliveryView(state),
      message: state.enabled
        ? 'تم تشغيل «بوصّلها أنا»: المتاجر اللي حدّثت تطبيقها بتقدر توصّل طلباتها بنفسها.'
        : 'تم إيقاف «بوصّلها أنا»: الطلبات الجديدة بتروح للسواقين، واللي بالطريق مع المتجر بتكمل.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// The orders customers made from stores, newest first: ?status= one of
// StoreOrder.STATUSES or "active" (still with the store, a ready pickup
// waiting for its customer too), ?fulfillment= delivery or pickup
// («استلام من المحل»), ?storeId= one store. Once ready, the delivery
// order's own status is shown beside it; a pickup has its own stage.
router.get('/orders', async (req, res) => {
  try {
    const paging = pageRequest(req.query);
    const match = {};
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    if (status === 'active') match.$or = [{ status: { $in: ACTIVE_STORE_ORDER } }, storePickup.openPickupFilter()];
    else if (StoreOrder.STATUSES.includes(status)) match.status = status;
    else if (status !== 'all') return fail(res, 400, 'حالة غير صحيحة');
    // Orders from before the field are deliveries.
    const fulfillment = typeof req.query.fulfillment === 'string' ? req.query.fulfillment : 'all';
    if (fulfillment === 'pickup') match.fulfillment = 'pickup';
    // «بوصّلها أنا»: the store delivered it itself.
    else if (fulfillment === 'store') match.fulfillment = 'store';
    else if (fulfillment === 'delivery') match.fulfillment = { $nin: ['pickup', 'store'] };
    else if (fulfillment !== 'all') return fail(res, 400, 'طريقة استلام غير صحيحة');
    const storeId = typeof req.query.storeId === 'string' ? req.query.storeId : '';
    if (storeId) {
      if (!mongoose.isValidObjectId(storeId)) return fail(res, 400, 'المتجر غير موجود');
      match.storeId = new mongoose.Types.ObjectId(storeId);
    }
    // One order (its popup, opened from anywhere in the dashboard).
    const orderId = typeof req.query.id === 'string' ? req.query.id : '';
    if (orderId) {
      if (!mongoose.isValidObjectId(orderId)) return fail(res, 400, 'الطلب غير موجود');
      match._id = new mongoose.Types.ObjectId(orderId);
    }
    const storesFound = await storeSearchFilter(req.query.q);
    const search = storesFound
      && await storeOrderSearch(req.query.q, await Store.find(storesFound).distinct('_id'));
    if (search) match.$and = [search];

    // The figures follow the store only, never the other filters.
    const ofStore = match.storeId ? { storeId: match.storeId } : {};
    const [rows, total, counts, pickupWaiting, pickupHandedOver, ownWaiting, ownDone] = await Promise.all([
      StoreOrder.find(match).sort({ createdAt: -1 }).skip(paging.skip).limit(paging.pageSize).lean(),
      StoreOrder.countDocuments(match),
      StoreOrder.aggregate([
        ...(match.storeId ? [{ $match: { storeId: match.storeId } }] : []),
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
      StoreOrder.countDocuments({ ...ofStore, ...storePickup.openPickupFilter('pickup') }),
      StoreOrder.countDocuments({ ...ofStore, status: 'ready', fulfillment: 'pickup', handedOverAt: { $ne: null } }),
      StoreOrder.countDocuments({ ...ofStore, ...storePickup.openPickupFilter('store') }),
      StoreOrder.countDocuments({ ...ofStore, status: 'ready', fulfillment: 'store', handedOverAt: { $ne: null } }),
    ]);
    const [stores, customers, orders, chats] = await Promise.all([
      Store.find({ _id: { $in: rows.map((row) => row.storeId) } }).select('name').lean(),
      User.find({ _id: { $in: rows.map((row) => row.customerId) } }).select('fullName publicId').lean(),
      Order.find({ _id: { $in: rows.map((row) => row.orderId).filter(Boolean) } }).select('status').lean(),
      StoreOrderChatMessage.aggregate([
        { $match: { storeOrderId: { $in: rows.map((row) => row._id) } } },
        { $group: { _id: '$storeOrderId', n: { $sum: 1 } } },
      ]),
    ]);
    const chatCount = new Map(chats.map((row) => [String(row._id), row.n]));
    const byId = (list) => new Map(list.map((item) => [String(item._id), item]));
    const storeById = byId(stores);
    const customerById = byId(customers);
    const orderById = byId(orders);
    // Named here, but not his to open (a staff member of some governorates).
    const [hisOrder, hisAccount] = await Promise.all([
      hisHere('order', orders.map((row) => row._id)), hisHere('account', customers.map((row) => row._id)),
    ]);
    return res.json({
      orders: rows.map((row) => {
        const customer = customerById.get(String(row.customerId)) || {};
        const deliveryOrder = row.orderId ? orderById.get(String(row.orderId)) : null;
        // «استلام من المحل», or the store's own delivery: where it stands,
        // and what the store collects.
        const pickup = storePickup.closedByStore(row) ? storePickup.pickupView(row) : null;
        const pickupStage = pickup?.stage || null;
        return {
          id: String(row._id),
          status: row.status,
          fulfillment: storePickup.isStoreDelivery(row) ? 'store' : (pickup ? 'pickup' : 'delivery'),
          storeDeliveryFee: storePickup.isStoreDelivery(row) ? Number(row.storeDeliveryFee) || 0 : null,
          pickupStage,
          handedOverAt: row.handedOverAt || null,
          noShowAt: row.noShowAt || null,
          // From when the store may press «الزبون ما إجا», while it waits.
          noShowAllowedAt: pickup?.noShowAllowedAt || null,
          insuranceFee: Number(row.insuranceFee) || 0,
          debtCharge: Number(row.debtCharge) || 0,
          collectTotal: pickup ? pickup.collectTotal : null,
          // The team may still cancel it: with the store, or a pickup
          // waiting for its customer.
          adminCancellable: ACTIVE_STORE_ORDER.includes(row.status) || pickupStage === 'waiting_customer',
          // The store pressed «جاهز» on this pickup from an old app and was
          // refused: it stays here until the store updates, or it is cancelled.
          oldAppBlockedAt: row.status === 'preparing' && storePickup.isPickup(row) ? row.pickupOldAppAlertAt || null : null,
          storeId: String(row.storeId),
          // A deleted store's past orders stay, under this name.
          storeName: storeById.get(String(row.storeId))?.name || 'متجر محذوف',
          customerName: customer.fullName || '',
          customerPublicId: customer.publicId || '',
          ...(customer._id && !hisAccount(customer._id) ? { customerElsewhere: true } : {}),
          description: row.description,
          phone: row.phone,
          location: row.location,
          goodsPrice: row.goodsPrice ?? null,
          refuseReason: row.refuseReason || '',
          refusedBy: row.refusedBy || null,
          cancelledBy: row.cancelledBy || null,
          cancelReason: row.cancelReason || '',
          expiredWaitingFor: row.expiredWaitingFor || null,
          // How long the side it waited for had (services/storeOrderTimes.js).
          answerMinutes: row.expiredWaitingFor === 'customer' ? customerMinutesOf(row) : storeMinutesOf(row),
          orderId: row.orderId ? String(row.orderId) : null,
          orderStatus: deliveryOrder?.status || null,
          ...(deliveryOrder && !hisOrder(deliveryOrder._id) ? { deliveryElsewhere: true } : {}),
          // The hand-over (services/storeHandover.js).
          deliveryStage: deliveryStage(row, deliveryOrder),
          deliveryCancelReason: row.deliveryCancelReason
            ? CUSTOMER_CANCEL_REASONS[row.deliveryCancelReason] || row.deliveryCancelReason
            : '',
          noDriverAlertAt: row.noDriverAlertAt || null,
          // «وقت التحضير» the store gave (minutes), when it did.
          prepMinutes: row.prepMinutes ?? null,
          pickedUpAt: row.pickedUpAt || null,
          returnStartedAt: row.returnStartedAt || null,
          returnedAt: row.returnedAt || null,
          createdAt: row.createdAt,
          pricedAt: row.pricedAt,
          agreedAt: row.agreedAt,
          readyAt: row.readyAt,
          refusedAt: row.refusedAt,
          cancelledAt: row.cancelledAt,
          chatMessages: chatCount.get(String(row._id)) || 0,
        };
      }),
      counts: Object.fromEntries(counts.map((row) => [row._id, row.n])),
      pickupCounts: { waiting: pickupWaiting, handedOver: pickupHandedOver },
      // «بوصّلها أنا»: with the store on their way, and brought by it.
      ownDeliveryCounts: { waiting: ownWaiting, handedOver: ownDone },
      ...pageInfo(total, paging),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// The team cancels an order still with the store (full-app review,
// 2026-12-09: one being prepared could not be ended by anyone), or a ready
// «استلام من المحل» the customer has not taken yet (not one handed over).
// The reason is sent to the customer and the store.
router.post('/orders/:id/cancel', async (req, res) => {
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.replace(/\s+/g, ' ').trim() : '';
    if (reason.length < 3 || reason.length > 200) return fail(res, 400, 'اكتب سبب الإلغاء (من 3 إلى 200 حرف).');
    const args = { io: req.app.get('io'), storeOrderId: req.params.id, reason };
    const updated = await adminCancelStoreOrder(args) || await cancelReadyPickupByAdmin(args);
    if (!updated) {
      const exists = await StoreOrder.exists({ _id: req.params.id });
      return fail(res, exists ? 409 : 404, exists ? 'الطلب لم يعد لدى المتجر، فلا يمكن إلغاؤه من هنا.' : 'الطلب غير موجود');
    }
    return res.json({ success: true, message: 'أُلغي الطلب وأُبلغ الزبون والمتجر.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

/** A store's account as the team reads it, with the payment that can be undone. */
async function teamBilling(store) {
  const [billing, undoable] = await Promise.all([
    storeBilling.billingSummary(store, { team: true }),
    undoablePayment(store._id),
  ]);
  return { ...billing, undoable, codeLock: codeLockView(store.billing) };
}

// One store's account with the platform.
router.get('/:id/billing', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).lean();
    if (!store) return fail(res, 404, 'المتجر غير موجود');
    return res.json({ success: true, name: store.name, billing: await teamBilling(store) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// Extends the store's free month by { days } (the owner only,
// services/freeMonth.js): from its end, or from today if it is over.
// Every store at once (the owner): each from its own end, or from today.
router.put('/free-month', async (req, res) => {
  try {
    const days = freeMonth.extendDaysOf(req.body?.days);
    if (!days) return fail(res, 400, freeMonth.EXTEND_DAYS_ERROR);
    const count = await freeMonth.extendAllFreeMonths('stores', days, { io: req.app.get('io'), tell: req.body.tell !== false });
    return res.json({ success: true, count, days, notified: req.body.tell !== false });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/:id/free-month', async (req, res) => {
  try {
    // { mode: 'extend' | 'shorten' | 'end', days, tell } (no mode: extend;
    // tell false: the store gets no notice of it).
    const input = freeMonth.changeInput(req.body || {});
    if (input.error) return fail(res, 400, input.error);
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'المتجر غير موجود');
    const store = await Store.findById(req.params.id).select('userId freeUntil approvedAt createdAt billing').lean();
    if (!store) return fail(res, 404, 'المتجر غير موجود');
    const now = new Date();
    const charged = await freeMonth.chargedUntilOf('stores', [store], now);
    const change = freeMonth.changeFreeMonth(store, input.mode, input.days, now, charged.get(String(store._id)));
    if (change.error) return fail(res, 400, change.error);
    await freeMonth.saveFreeMonth('stores', store._id, change, now);
    const io = req.app.get('io');
    if (input.tell) await freeMonth.notifyChanged(io, store.userId, change.told, change.freeUntil, 'store', change.freeFrom);
    if (io && store.userId) io.to(`user:${store.userId}`).emit('store_billing_changed', {});
    return res.json({ success: true, told: change.told, notified: input.tell, freeFrom: change.freeFrom || null, freeMonth: freeMonth.freeMonthView(store.approvedAt || store.createdAt, change.freeUntil) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/:id/billing', async (req, res) => {
  try {
    const store = await storeBilling.configureStoreBilling(req.params.id, req.body || {});
    await tellStore(req.app.get('io'), store.userId, {
      type: 'store_billing_changed',
      notice: 'store_billing_changed',
    });
    return res.json({ success: true, billing: await teamBilling(store) });
  } catch (err) {
    return billingFailure(res, err);
  }
});

// A payment the store made: all it owes, or a part, with { payVia, note }
// and { due }, what the page showed is owed.
router.post('/:id/billing/payments', async (req, res) => {
  try {
    const full = req.body?.kind !== 'partial';
    const extras = paymentExtras(req.body);
    if (extras.error) return fail(res, 400, extras.error);
    const result = await storeBilling.recordStorePayment({
      io: req.app.get('io'),
      storeId: req.params.id,
      amount: full ? null : req.body?.amount,
      graceDays: req.body?.graceDays,
      due: req.body?.due === undefined || req.body?.due === null ? null : Number(req.body.due),
      method: 'manual_admin',
      ...extras,
      adminId: adminIdOfRequest(req),
    });
    const store = await Store.findById(req.params.id).lean();
    return res.json({
      success: true,
      amount: result.amount,
      remaining: result.remaining,
      invoice: { id: String(result.invoice._id), code: result.invoice.code },
      billing: await teamBilling(store),
    });
  } catch (err) {
    return billingFailure(res, err);
  }
});

// A payment recorded by mistake is taken back (services/storePaymentUndo.js):
// the latest one only, and its invoice is marked void.
router.post('/:id/billing/payments/:paymentId/undo', async (req, res) => {
  try {
    const { amount, owed } = await undoStorePayment({
      io: req.app.get('io'), storeId: req.params.id, paymentId: req.params.paymentId, adminId: adminIdOfRequest(req),
    });
    const store = await Store.findById(req.params.id).lean();
    return res.json({
      success: true,
      amount,
      owed,
      billing: await teamBilling(store),
      message: `رجعنا عن دفعة ${amount.toFixed(2)} ₪. صار على المتجر ${owed.toFixed(2)} ₪.`,
    });
  } catch (err) {
    return billingFailure(res, err);
  }
});

// The hour's lock after wrong payment codes, opened at once.
router.post('/:id/billing/unlock-code', async (req, res) => {
  try {
    if (!await unlockPaymentCode('store', req.params.id, { byName: actorOf(req).adminName })) {
      return fail(res, 409, 'رمز الدفع مش مقفول عند هالمتجر.');
    }
    return res.json({ success: true, message: 'انفك القفل. المتجر بيقدر يكتب الرمز هلأ.' });
  } catch (err) {
    return billingFailure(res, err);
  }
});

router.post('/:id/billing/adjustments', async (req, res) => {
  try {
    await storeBilling.adjustStoreBalance(req.params.id, {
      amount: req.body?.amount,
      note: req.body?.note,
      adminId: adminIdOfRequest(req),
    });
    const store = await Store.findById(req.params.id).lean();
    return res.json({ success: true, billing: await teamBilling(store) });
  } catch (err) {
    return billingFailure(res, err);
  }
});

// A payment code for the store's app: shown once.
router.post('/:id/billing/code', async (req, res) => {
  try {
    const result = await storeBilling.generateStorePaymentCode(req.params.id, {
      adminId: adminIdOfRequest(req),
      kind: req.body?.kind === 'partial' ? 'partial' : 'full',
      amount: req.body?.amount,
      graceDays: req.body?.graceDays,
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    return billingFailure(res, err);
  }
});

router.get('/:id/billing/invoices/:invoiceId', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.invoiceId)) return fail(res, 404, 'الفاتورة غير موجودة');
    const invoice = await StoreInvoice.findOne({ _id: req.params.invoiceId, storeId: req.params.id }).lean();
    if (!invoice) return fail(res, 404, 'الفاتورة غير موجودة');
    return res.json({ success: true, invoice: storeBilling.invoiceView(await withInvoiceCompany(invoice), { names: true }) });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// The invoice as a page to print or save as PDF, like the driver's.
router.get('/:id/billing/invoices/:invoiceId/print', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.invoiceId)) return fail(res, 404, 'الفاتورة غير موجودة');
    const invoice = await StoreInvoice.findOne({ _id: req.params.invoiceId, storeId: req.params.id }).lean();
    if (!invoice) return fail(res, 404, 'الفاتورة غير موجودة');
    res.set('Cache-Control', 'no-store');
    return res.render('store-invoice', {
      invoice: storeBilling.invoiceView(await withInvoiceCompany(invoice), { names: true }),
      time: displayTime,
      timeFormat: req.adminUser?.timeFormat === '24h' ? '24h' : '12h',
      methodLabel: {
        store_code: 'رمز تأكيد الدفع في التطبيق',
        store_code_partial: 'دفعة جزئية برمز تأكيد الدفع في التطبيق',
      }[invoice.method] || PAY_VIA_LABELS[invoice.payVia] || 'تأكيد من لوحة التحكم',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// The chat between the customer and the store about one order (read only).
router.get('/orders/:id/chat', async (req, res) => {
  try {
    const order = await StoreOrder.findById(req.params.id).select('storeId customerId').lean();
    if (!order) return fail(res, 404, 'الطلب غير موجود');
    const [messages, store, customer] = await Promise.all([
      storeOrderChat.chatOfStoreOrder(order._id),
      Store.findById(order.storeId).select('name').lean(),
      User.findById(order.customerId).select('fullName').lean(),
    ]);
    return res.json({
      success: true,
      storeName: store?.name || 'متجر محذوف',
      customerName: customer?.fullName || '',
      messages: messages.map((message) => ({
        id: String(message._id),
        sender: message.sender,
        text: message.text || '',
        imageId: message.imageId ? String(message.imageId) : null,
        readAt: message.readAt || null,
        createdAt: message.createdAt,
        // Taken out by the team: gone for both sides, still read here.
        removedAt: message.removedAt || null,
        removedByName: message.removedByName || '',
        removedReason: message.removedReason || '',
      })),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.get('/orders/:id/chat/images/:imageId', async (req, res) => {
  try {
    const image = await storeOrderChat.adminImage(req.params.id, req.params.imageId);
    if (!image) return fail(res, 404, 'الصورة غير موجودة');
    return sendImage(res, image);
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// ---- One store's file (as a driver's or a customer's) ---------------------------
// Its details, owner and orders; edit, freeze or activate, a new password,
// close it now, delete it. The id is the Store's; its account is the User
// with role 'store' in userId.

const STORE_NOT_FOUND = 'المتجر غير موجود';
const STORE_CHANGED = 'تغيّر حساب المتجر للتو. حدّث الصفحة وأعد المحاولة.';

/** The store and its account, or null. */
/**
 * Tells the store about a change the team made (audit 2026-12-10: plan and
 * close changes were silent): a notification, and its home and account
 * screens reload (they listen to store_billing_changed, open switch too).
 */
async function tellStore(io, userId, notice) {
  await createUserNotification({ io, userId, expireAt: notificationExpiry(), ...notice })
    .catch((error) => console.error('Store notification failed:', error.message));
  if (io) io.to(`user:${userId}`).emit('store_billing_changed', {});
  if (io && notice.type === 'store_change_request') io.to(`user:${userId}`).emit('store_change_request', {});
}

async function storeWithOwner(id) {
  const store = await Store.findById(id);
  if (!store) return null;
  const owner = await User.findOne({ _id: store.userId, role: 'store', deleted: { $ne: true } });
  return owner ? { store, owner } : null;
}

/** Signs the store out of the app at once (every device). */
function signOut(io, userId) {
  if (io) io.in(`user:${userId}`).disconnectSockets(true);
}

/** Saves [set] and raises the session version, so the app's sign-in ends. */
async function rotateOwner(owner, set) {
  const rotationFilter = mobileSessionRotationFilter(owner);
  if (!rotationFilter) throw new Error('Invalid mobile session version');
  const rotation = await User.updateOne(
    { _id: owner._id, role: 'store', ...rotationFilter },
    { $set: set, $inc: { sessionVersion: 1 } },
    { runValidators: true },
  );
  if (rotation.matchedCount !== 1) throw new Error('Concurrent account-state rotation');
}

// «خصومات وعروض المتاجر» (the owner, 2026-12-17): every running offer,
// biggest discount first, with its store, for the team to check.
router.get('/deals', async (req, res) => {
  try {
    const found = await deals.runningDeals({ limit: 500 });
    const storeIds = [...new Set(found.map(({ item }) => String(item.storeId)))];
    const stores = await Store.find({ _id: { $in: storeIds } }).select('name governorate area').lean();
    const byId = new Map(stores.map((store) => [String(store._id), store]));
    return res.json({
      success: true,
      // A deleted store's offer never shows here (the owner, 2026-12-20):
      // customers cannot see it and nothing could remove it.
      deals: found.filter(({ item }) => byId.has(String(item.storeId))).map(({ item }) => {
        const store = byId.get(String(item.storeId));
        return {
          storeId: String(item.storeId),
          storeName: store?.name || '',
          governorate: store?.governorate || '',
          itemId: String(item._id),
          itemName: item.name,
          imageUrl: item.image?.url || '',
          ...deals.dealOut(item),
        };
      }),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// «اطلب تغيير بيانات المتجر» (the owner, 2026-12-17): the stores' waiting
// requests, oldest first. The team makes the change from the store's edit
// window (PUT /:id/profile with changeRequestId) or refuses it.
router.get('/change-requests', async (req, res) => {
  try {
    return res.json({ success: true, requests: await changeRequests.pendingRequests() });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/:id/change-requests/:requestId/reject', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('userId').lean();
    if (!store) return fail(res, 404, STORE_NOT_FOUND);
    const request = await changeRequests.rejectRequest(store._id, req.params.requestId, req.body?.reason, req.adminUser?._id);
    await tellStore(req.app.get('io'), store.userId, {
      type: 'store_change_request',
      notice: 'store_details_refused',
      parts: { السبب: request.rejectReason },
    });
    return res.json({ success: true, request: changeRequests.requestOut(request) });
  } catch (err) {
    if (changeRequests.sendChangeRequestError(res, err, { admin: true })) return undefined;
    return sendInternalServerFailure(res, err);
  }
});

// The official store (owner 2026-12-15): pictures stores sent wait here
// for the team (item pictures, logos, covers). Grouped by store, the one
// waiting longest first (the owner, 2026-12-20): the team opens a store and
// checks its pictures together.
router.get('/image-reviews', async (req, res) => {
  try {
    const stores = await catalog.pendingImageStores();
    const total = stores.reduce((sum, store) => sum + store.count, 0);
    return res.json({ success: true, stores, total });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// One store's waiting pictures, oldest first.
router.get('/:id/image-reviews', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, STORE_NOT_FOUND);
    const store = await Store.findById(req.params.id).select('name').lean();
    if (!store) return fail(res, 404, STORE_NOT_FOUND);
    const images = await catalog.pendingImages({ storeId: store._id });
    return res.json({ success: true, store: { _id: String(store._id), name: store.name || '' }, images });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// «قبول الكل»: { images: [{ kind, itemId, pendingUrl }] }, the store's
// pictures as the team saw them. A picture the store changed meanwhile
// keeps waiting.
router.post('/:id/images/approve-all', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, STORE_NOT_FOUND);
    const result = await catalog.approveSeenImages(req.params.id, req.body?.images);
    return res.json({ success: true, ...result });
  } catch (err) {
    if (catalog.sendCatalogError(res, err)) return undefined;
    return sendInternalServerFailure(res, err);
  }
});

// A store's whole list of items, as its store sees it («أصناف المتجر»;
// changing them: routes/adminStoreItems.js).
router.get('/:id/catalog', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('name sectionId logo cover catalogCount').lean();
    if (!store) return fail(res, 404, STORE_NOT_FOUND);
    return res.json({
      success: true,
      ...await teamCatalog(store),
      logo: catalog.imageOf(store.logo),
      cover: catalog.imageOf(store.cover),
      catalogCount: store.catalogCount || 0,
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

const IMAGE_KIND_NAMES = Object.freeze({ item: 'صورة صنف', logo: 'شعار المتجر', cover: 'صورة الغلاف' });

// Approve or refuse a waiting picture: { kind: item|logo|cover, itemId,
// approve, reason }. A refusal tells the store why.
router.post('/:id/images/review', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('userId').lean();
    if (!store) return fail(res, 404, STORE_NOT_FOUND);
    const { kind, itemId, approve, reason, pendingUrl } = req.body || {};
    await catalog.reviewImage(store._id, { kind, itemId, approve, reason, pendingUrl });
    if (approve === false) {
      await tellStore(req.app.get('io'), store.userId, {
        type: 'store_catalog',
        notice: 'store_picture_refused',
        parts: { الصورة: IMAGE_KIND_NAMES[kind] || 'صورة', السبب: String(reason).trim().slice(0, 200) },
      });
    }
    return res.json({ success: true });
  } catch (err) {
    if (catalog.sendCatalogError(res, err)) return undefined;
    return sendInternalServerFailure(res, err);
  }
});

// Hide an item from customers (a forbidden or wrong item) or show it again:
// { hidden, reason }. The store is told why.
router.put('/:id/catalog/items/:itemId/hidden', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('userId').lean();
    if (!store) return fail(res, 404, STORE_NOT_FOUND);
    const item = await catalog.setAdminHidden(store._id, req.params.itemId, req.body || {});
    await tellStore(req.app.get('io'), store.userId, item.adminHidden
      ? { type: 'store_catalog', notice: 'store_item_hidden', parts: { الصنف: item.name, السبب: item.adminHiddenReason } }
      : { type: 'store_catalog', notice: 'store_item_shown', parts: { الصنف: item.name } });
    return res.json({ success: true, item: catalog.storeItemOut(item) });
  } catch (err) {
    if (catalog.sendCatalogError(res, err)) return undefined;
    return sendInternalServerFailure(res, err);
  }
});

// The team removes an offer (wrong, misleading): { reason }; the store
// is told why. The item stays at its own price.
router.delete('/:id/catalog/items/:itemId/deal', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, STORE_NOT_FOUND);
    const store = await Store.findById(req.params.id).select('userId').lean();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (reason.length < 3) return fail(res, 400, 'اكتب سبب إزالة العرض (3 أحرف على الأقل).');
    // A deleted store's offer can still be removed; there is no one to tell.
    const item = await deals.stopDeal(store?._id || req.params.id, req.params.itemId);
    if (!store) return res.json({ success: true, item: catalog.storeItemOut(item) });
    await tellStore(req.app.get('io'), store.userId, {
      type: 'store_catalog',
      notice: 'store_deal_removed',
      parts: { الصنف: item.name, السبب: reason },
    });
    return res.json({ success: true, item: catalog.storeItemOut(item) });
  } catch (err) {
    if (catalog.sendCatalogError(res, err)) return undefined;
    return sendInternalServerFailure(res, err);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const found = await storeWithOwner(req.params.id);
    if (!found) return fail(res, 404, STORE_NOT_FOUND);
    const { store, owner } = found;
    const [names, counts, sections, lastOrder, ratings, changeRequest, favoriteCount, salesMonth, pickupSwitch, ownSwitch] = await Promise.all([
      sectionNames([store.sectionId]),
      storeOrderCounts([store._id]),
      StoreSection.find().sort(SECTION_ORDER).select('name').lean(),
      StoreOrder.findOne({ storeId: store._id }).sort({ createdAt: -1 }).select('createdAt').lean(),
      storeRatings(store._id, { limit: 20, forTeam: true }),
      changeRequests.pendingRequest(store._id),
      // Customers who keep it in «متاجري المفضلة».
      User.countDocuments({ favoriteStores: store._id }),
      // What the store's «مبيعاتي» says for this month.
      storeCart.salesFigures(owner._id, reportPeriod('month')),
      // The owner's switch of «استلام من المحل», as it is now.
      storePickup.storePickupSettings({ fresh: true }),
      storePickup.storeOwnDeliverySettings({ fresh: true }),
    ]);
    const unreached = await openWithoutPhone([store], [owner]);
    const orders = counts.get(String(store._id)) || {};
    return res.json({
      success: true,
      store: {
        id: String(store._id),
        userId: String(owner._id),
        name: store.name,
        sectionId: String(store.sectionId),
        sectionName: names.get(String(store.sectionId)) || '',
        description: store.description || '',
        phone: store.phone,
        governorate: store.governorate,
        area: store.area,
        location: store.location,
        open: store.open === true,
        openWithoutPhone: unreached.size > 0,
        // «استلام من المحل»: which app the store runs (services/storePickup.js).
        pickupApp: storePickup.storeAppView(store),
        // Whether the feature itself is switched on (for every store): with
        // it off no customer is offered a pickup, whatever the store's app.
        pickupEnabled: pickupSwitch.enabled === true,
        // «بوصّلها أنا»'s switch, as it is now.
        ownDeliveryEnabled: ownSwitch.enabled === true,
        // The working hours the store set in its app (null until then):
        // shown read-only in its file.
        hours: publicHours(store.hours),
        // Whether the store opens and closes by these hours by itself.
        autoOpen: store.autoOpen?.enabled === true,
        approvedAt: store.approvedAt,
        // Its payment plan, a label at the top of its file (the owner,
        // 2026-12-21): 'none', 'subscription' or 'commission', and a move to
        // per order waiting for the end of the cycle.
        paymentPlan: (() => {
          const state = storeBilling.billingState(store);
          return { plan: state.plan, pendingPlan: state.pendingPlan };
        })(),
        // «أجّل التجميد»: { until, at, by }, or null. It tells that the store
        // owes: only for who may see its account with the platform.
        freezePostponed: adminCan(req.adminUser, 'storeBilling.view') ? postponementView(store.billing) : null,
        // On top of the customers' lists: { until, at, by }, or null.
        pin: pinView(store),
        // May not order a driver itself: { at, reason, by }, or null.
        directOrdersBlock: directOrdersBlockView(store, { seesMoney: canSeeMoney(req.adminUser) }),
        ownerName: owner.fullName || '',
        email: owner.email || '',
        publicId: owner.publicId || '',
        accountVerified: owner.accountVerified === true,
        // 'confirmed', 'waiting' or 'old' (services/oldAccountsEmail.js).
        emailState: emailStateOf(owner),
        status: owner.status,
        freezeReason: reasonForStaff(owner.freezeReason || '', canSeeMoney(req.adminUser)),
        // Since when, until when and by whom, or null.
        freeze: freezeView(owner),
        orders: {
          total: orders.total || 0,
          active: orders.active || 0,
          ready: orders.ready || 0,
          // Of the ready ones, «استلام من المحل» (when there are any), and
          // those of them still waiting for their customer.
          ...(orders.pickup > 0 ? { pickup: orders.pickup } : {}),
          ...(orders.pickupWaiting > 0 ? { pickupWaiting: orders.pickupWaiting } : {}),
          ...ownDeliveryCounts(orders),
          last: lastOrder?.createdAt || null,
        },
        // The customers' ratings: average, stars, the latest 20 with comments.
        ratings,
        // Its profile photo and cover (shown, and any waiting for review).
        logo: catalog.imageOf(store.logo),
        cover: catalog.imageOf(store.cover),
        // Its waiting «اطلب تغيير بيانات المتجر», or null.
        changeRequest: changeRequests.requestOut(changeRequest),
        favoriteCount,
        salesMonth: {
          orders: salesMonth.orders || 0,
          sales: salesMonth.sales || 0,
          notCompleted: salesMonth.notCompleted || 0,
          topItems: (salesMonth.topItems || []).slice(0, 3),
        },
      },
      sections: sections.map((section) => ({ id: String(section._id), name: section.name })),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// Everything about a store (the owner, 2026-12-17: full access, as for
// drivers and customers): its name, section, phone and description, its
// owner's name, email and ID, and when sent its governorate and area, its
// map point (a Google Maps link or "lat, lng"), and its hours (null clears
// them). With [changeRequestId] the store's waiting request is done and
// the store is told.
router.put('/:id/profile', async (req, res) => {
  const hold = identityHold();
  try {
    const found = await storeWithOwner(req.params.id);
    if (!found) return fail(res, 404, STORE_NOT_FOUND);
    const { store, owner } = found;
    const body = req.body || {};
    const name = storeText(body.name, STORE_NAME_MAX);
    const description = storeText(body.description ?? '', STORE_DESCRIPTION_MAX);
    const ownerName = storeText(body.ownerName, 120);
    const phone = normalizePhoneNumber(body.phone);
    const email = normalizeMobileEmail(body.email);
    const sectionId = String(body.sectionId || '');

    if (!name || name.length < 2) return fail(res, 400, `اسم المتجر بين حرفين و${STORE_NAME_MAX} حرفاً.`);
    if (description === null) return fail(res, 400, `الوصف ${STORE_DESCRIPTION_MAX} حرف كحد أقصى.`);
    if (!ownerName || ownerName.length < 2) return fail(res, 400, 'اسم صاحب المتجر بين حرفين و120 حرفاً.');
    if (!isValidPhoneNumber(phone) && phone !== store.phone) return fail(res, 400, INVALID_PHONE_MESSAGE);
    if (!isValidMobileEmail(email)) return fail(res, 400, 'البريد الإلكتروني غير صالح.');
    if (!mongoose.isValidObjectId(sectionId) || !await StoreSection.exists({ _id: sectionId })) {
      return fail(res, 400, 'القسم غير موجود.');
    }
    const place = {};
    if (body.governorate !== undefined || body.area !== undefined) {
      const governorate = typeof body.governorate === 'string' ? body.governorate.trim() : '';
      const area = canonicalArea(governorate, body.area);
      if (!isValidAreaForGovernorate(governorate, area)) return fail(res, 400, 'اختر المحافظة والقرية أو المدينة.');
      place.governorate = governorate;
      place.area = area;
    }
    if (body.location !== undefined && String(body.location).trim() !== '') {
      const location = storeLocationFromText(String(body.location));
      if (!location) {
        return fail(res, 400, storePlaceProblem(body.location));
      }
      place.location = location;
    }
    let hours;
    if (body.hours !== undefined) {
      const checked = normalizeHours(body.hours);
      if (checked.error) return fail(res, 400, checked.error);
      hours = checked.hours;
    }
    const publicId = body.publicId === undefined ? owner.publicId : String(body.publicId || '').trim();
    if (!publicId || !isValidAdminPublicId(publicId)) return fail(res, 400, 'ID المتجر يجب أن يتكون من أرقام فقط.');
    if (publicId !== owner.publicId) {
      const other = await findActiveAccountByPublicId(publicId);
      if (other && !other._id.equals(owner._id)) return fail(res, 409, 'هذا الـ ID مستخدم في حساب آخر.');
    }
    const changeRequestId = body.changeRequestId ? String(body.changeRequestId) : '';
    if (changeRequestId && !await changeRequests.pendingRequest(store._id)
      .then((request) => request && String(request._id) === changeRequestId)) {
      return fail(res, 409, 'تم الرد على طلب التغيير من قبل. حدّث الصفحة.');
    }
    if (email !== owner.email) {
      const emailProblem = await newAccountEmailProblem(email);
      if (emailProblem) return fail(res, 400, emailProblem.error);
    }
    // One email and one number, one account (services/accountIdentity.js);
    // what it has already stays.
    const newIdentity = {
      ...(email !== owner.email ? { email } : {}),
      phones: phone === store.phone ? [] : newPhonesFor(owner, [phone]),
    };
    await hold.take(newIdentity);
    const taken = await identityProblem(newIdentity, { exceptUserId: owner._id });
    if (taken) return fail(res, 409, taken);

    // Another governorate, from a change request or not: with a reason, and
    // the rep it leaves (services/governorateChanges.js).
    const moved = place.governorate === undefined ? null : await plannedChange({
      side: 'store', account: store, userId: owner._id, next: place, body,
    });
    // The email opens the account: a staff member needs the owner's approval.
    const emailChanged = email !== owner.email;
    if (emailChanged && !await emailChangeAllowed(req, res, { role: 'store', targetId: store._id, email })) {
      return undefined;
    }
    const emailUpdate = emailChanged ? emailChangeUpdate(owner) : null;

    const saved = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const set = { name, description, phone, sectionId, ...place };
        if (hours !== undefined) {
          set.hours = hours;
          set['autoOpen.lastAuto'] = null;
          if (hours === null) set['autoOpen.enabled'] = false;
        }
        const written = await User.updateOne(
          { _id: owner._id, role: 'store', ...emailUpdate?.filter },
          {
            ...(emailUpdate ? { $inc: emailUpdate.inc } : {}),
            $set: {
              ...emailUpdate?.set,
              fullName: ownerName,
              name: ownerName,
              email,
              phoneNumbers: replacePrimaryPhone(owner.phoneNumbers, phone),
              publicId,
            },
          },
          { runValidators: true, session },
        );
        if (written.matchedCount !== 1) return false;
        if (moved) {
          req.activityMore = leftRepDetails(await saveChange(moved, { admin: actorOf(req), session }));
          // Its owner is where his store is: he cannot change it himself.
          await User.updateOne({ _id: owner._id }, { $set: { governorate: place.governorate, area: place.area } }, { session });
        }
        // Where it was as this was opened: a form about something else would
        // put it back where another one has just moved it from.
        const { matchedCount } = await Store.updateOne(
          { _id: store._id, governorate: store.governorate || { $in: ['', null] } },
          { $set: set },
          { runValidators: true, session },
        );
        if (matchedCount !== 1) throw new OrderActionError(409, 'ACCOUNT_CHANGED', STORE_CHANGED);
        return true;
      },
    });
    if (!saved) return fail(res, 409, STORE_CHANGED);
    await hold.release();
    if (emailChanged) await afterEmailChange(req, owner, email);
    await recordAccountChanges({
      user: { ...owner.toObject(), fullName: ownerName, phoneNumbers: replacePrimaryPhone(owner.phoneNumbers, phone) },
      before: snapshotOf(owner),
      admin: req.adminUser,
    });
    // New hours with auto open on: open or close it by them now.
    if (hours) {
      const fresh = await Store.findById(store._id).select('userId hours open autoOpen billing.frozenAt').lean();
      if (fresh?.autoOpen?.enabled === true) await applyStoreHours(fresh);
    }
    if (changeRequestId) {
      await changeRequests.completeRequest(store._id, changeRequestId, req.adminUser?._id).catch(() => {});
      await tellStore(req.app.get('io'), owner._id, {
        type: 'store_change_request',
        notice: 'store_details_changed',
      });
    }
    return res.json({ success: true, message: 'تم تحديث بيانات المتجر.' });
  } catch (err) {
    if (err?.code === 11000) return fail(res, 409, 'البريد الإلكتروني أو الـ ID مستخدم في حساب آخر.');
    return sendMoneyFailure(res, err);
  } finally {
    await hold.release();
  }
});

// The store's profile photo (logo) or cover, put by the team (multipart
// field "image"): shown at once, no review. DELETE removes it.
router.put('/:id/images/:kind', storeImageUpload('image'), async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('_id').lean();
    if (!store) return fail(res, 404, STORE_NOT_FOUND);
    if (!['logo', 'cover'].includes(req.params.kind)) return fail(res, 400, 'نوع الصورة غير صحيح.');
    const url = await saveStoreImage(req.file);
    if (!url) return fail(res, 400, STORE_IMAGE_MESSAGE);
    await catalog.setApprovedStoreImage(store._id, req.params.kind, url);
    return res.json({ success: true, image: catalog.imageOf((await Store.findById(store._id).select(req.params.kind).lean())[req.params.kind]) });
  } catch (err) {
    if (catalog.sendCatalogError(res, err)) return undefined;
    return sendInternalServerFailure(res, err);
  }
});

router.delete('/:id/images/:kind', async (req, res) => {
  try {
    const store = await Store.findById(req.params.id).select('_id').lean();
    if (!store) return fail(res, 404, STORE_NOT_FOUND);
    if (!['logo', 'cover'].includes(req.params.kind)) return fail(res, 400, 'نوع الصورة غير صحيح.');
    await catalog.removeStoreImage(store._id, req.params.kind);
    return res.json({ success: true });
  } catch (err) {
    if (catalog.sendCatalogError(res, err)) return undefined;
    return sendInternalServerFailure(res, err);
  }
});

// The names and phones its owner had before.
router.get('/:id/changes', require('../services/accountChangeRoutes')
  .accountChangesRoute(async (id) => (await storeWithOwner(id))?.owner?._id));

// Another end for a freeze (services/timedFreeze.js).
router.put('/:id/freeze-end', freezeEndRoute('store', async (id) => (await storeWithOwner(id))?.owner?._id));

// Freeze ({ status: 'blocked', reason?, days? }) or activate ({ status: 'active' }).
// A frozen store is signed out, closed, hidden from customers and gets no
// orders (its owner is not active: routes/stores.js, routes/storeOrders.js).
router.put('/:id/status', async (req, res) => {
  try {
    const found = await storeWithOwner(req.params.id);
    if (!found) return fail(res, 404, STORE_NOT_FOUND);
    const { store, owner } = found;
    const status = req.body?.status === 'active' ? 'active' : 'blocked';
    const freeze = status === 'blocked' ? freezeInput(req.body) : { reason: '', until: null };
    if (freeze.error) return fail(res, 400, freeze.error);
    const refusedDays = daysRefusal(owner.status, freeze);
    if (refusedDays) return fail(res, 409, refusedDays);

    const io = req.app.get('io');
    // Before any block is added: those of a freeze for some days are lifted with it.
    if (status === 'blocked') await freezeOpenly({ io, user: owner, reason: freeze.reason, admin: req.adminUser });
    let byHours = false;
    if (owner.status !== status) {
      await rotateOwner(owner, { status, ...freezeFields(status, freeze.reason, { until: freeze.until, admin: req.adminUser }) });
      if (status === 'blocked') await Store.updateOne({ _id: store._id }, { $set: { open: false } });
      else byHours = await resumeWorkHours(owner, { frozenAt: owner.frozenByStaffAt });
      try {
        await notifyAccountStatus({
          io,
          userId: owner._id,
          status,
          reason: freeze.reason,
          until: freeze.until,
          ...(status === 'active' ? { back: await backSentences({ ...owner.toObject(), status }) } : {}),
        });
      } finally {
        if (status === 'blocked') signOut(io, owner._id);
      }
    }
    // The owner's phones and number (services/accountBans.js).
    const blocks = await applyAccountBlocks(owner, status, req.body, freeze.reason, req.adminUser);
    return res.json({
      success: true,
      status,
      blocks,
      message: status === 'blocked'
        ? `تم تجميد المتجر وإغلاقه. لا يظهر للزبائن ولا يستقبل طلبات ${freeze.until
          ? `لحد ${displayTime.formatDateTime(freeze.until)}، وبعدها بيرجع حسابه لحاله.`
          : 'حتى يُفعَّل.'}`
        : `تم تفعيل المتجر. ${byHours ? 'بيفتح لحاله حسب ساعات دوامه.' : 'يفتح نفسه من التطبيق عندما يريد.'}`,
    });
  } catch (err) {
    if (err instanceof TimedFreezeError) return fail(res, err.status, err.message);
    return sendInternalServerFailure(res, err);
  }
});

// A new password set by the dashboard; the store changes it at its next
// sign-in, and its current sign-in ends.
router.put('/:id/password', async (req, res) => {
  try {
    const found = await storeWithOwner(req.params.id);
    if (!found) return fail(res, 404, STORE_NOT_FOUND);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';
    if (!password || !confirmPassword) return fail(res, 400, 'كلمة المرور الجديدة وتأكيدها مطلوبان');
    if (!isValidMobilePassword(password)) {
      return fail(res, 400, `كلمة المرور الجديدة يجب أن تكون بين ${MIN_MOBILE_PASSWORD_LENGTH} و${MAX_MOBILE_PASSWORD_LENGTH} حرفاً وألا تكون كلمة افتراضية واضحة`);
    }
    if (password !== confirmPassword) return fail(res, 400, 'كلمة المرور وتأكيدها غير متطابقين');
    await rotateOwner(found.owner, {
      password: await bcrypt.hash(password, PASSWORD_HASH_ROUNDS),
      mustChangePassword: true,
    });
    await forgetOtherPhones(found.owner._id);
    signOut(req.app.get('io'), found.owner._id);
    return res.json({
      success: true,
      message: 'تم تغيير كلمة المرور. سيُطلب من المتجر تغييرها عند أول تسجيل دخول.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// The blue "verified account" badge on a store, as customers and drivers
// have it: { verified: true|false }. It shows next to the store's name for
// the store, its customers and its drivers.
router.put('/:id/account-verified', async (req, res) => {
  try {
    if (typeof req.body?.verified !== 'boolean') return fail(res, 400, 'قيمة التوثيق غير صالحة');
    const found = await storeWithOwner(req.params.id);
    if (!found) return fail(res, 404, STORE_NOT_FOUND);
    const result = await setAccountVerified({ userId: found.owner._id, role: 'store', verified: req.body.verified });
    if (!result) return fail(res, 404, STORE_NOT_FOUND);
    return res.json({ success: true, ...result });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// Closes a store that forgot to close itself; it can open again from the app.
router.put('/:id/close', async (req, res) => {
  try {
    const found = await storeWithOwner(req.params.id);
    if (!found) return fail(res, 404, STORE_NOT_FOUND);
    await Store.updateOne({ _id: found.store._id }, { $set: { open: false } });
    await tellStore(req.app.get('io'), found.owner._id, {
      type: 'store_closed',
      notice: 'store_closed',
    });
    return res.json({ success: true, message: 'تم إغلاق المتجر، ووصل إشعار لصاحبه. يستطيع فتحه من جديد من التطبيق.' });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// «مسح الجوالات القديمة» (services/storePickup.js): the store told the team
// that its phone on an old app is gone (sold, lost, updated), so «استلام
// من المحل» is not held back by it any more. One still in use comes back
// with its next request.
router.delete('/:id/pickup-app/old-phones', async (req, res) => {
  try {
    const found = await storeWithOwner(req.params.id);
    if (!found) return fail(res, 404, STORE_NOT_FOUND);
    const clearedPhones = await storePickup.clearLegacyStoreApps(found.store._id);
    return res.json({
      success: true,
      // How many were on record: the staff log says it (never which phones).
      clearedPhones,
      message: 'تم مسح الجوالات القديمة لهذا المتجر. إن كان أحدها ما زال يُستعمل بنسخة قديمة فسيعود للقائمة عند أول استعمال.',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// Deletes the store and its account: they move to "الحسابات المحذوفة" for
// three months, as customers and drivers do (the terms of use promise it),
// then are purged. Not while an order is still with it, goods are out with a
// driver, or it owes the platform (services/storeDeletion.js). Its past
// orders stay, as a deleted store.
router.delete('/:id', async (req, res) => {
  try {
    const found = await storeWithOwner(req.params.id);
    if (!found) return fail(res, 404, STORE_NOT_FOUND);
    const { store, owner } = found;
    await deleteAccount(owner, {
      io: req.app.get('io'),
      deletedBy: req.adminUser,
      source: 'stores_page',
    });
    return res.json({
      success: true,
      message: `تم حذف المتجر (${store.name}) ونُقل إلى «الحسابات المحذوفة» لمدة 3 أشهر، ثم يُمسح نهائياً.`,
    });
  } catch (err) {
    if (err instanceof AccountDeletionBlockedError) {
      return res.status(409).json({ success: false, code: err.code, message: err.message });
    }
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;

