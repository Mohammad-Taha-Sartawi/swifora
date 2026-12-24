const { sendInternalServerError, sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const mongoose = require('mongoose');
const router = express.Router();
// Team notes on this kind of file (services/accountNotes.js).
router.use(require('../services/accountNotes').accountNotesRoutes('user'));
// The file's phones and blocks (services/accountBans.js).
router.use(require('../services/accountDeviceRoutes').accountDeviceRoutes('user'));
// How he reaches his account, what is stopped for him, signing him out.
router.use(require('../services/accountAccessRoutes').accountAccessRoutes('user'));
const { recordAccountChanges, snapshotOf } = require('../services/accountChanges');
const { TimedFreezeError, backMessage, freezeInput, freezeOpenly } = require('../services/timedFreeze');
const { ListFilterError, customerListConditions } = require('../services/accountListFilters');
const { daysRefusal, freezeEndRoute, statusReason } = require('../services/freezeEndRoute');
const { recordActivity, accountStatusLabel } = require('../services/accountActivity');
const { afterEmailChange, emailChangeAllowed, emailChangeUpdate } = require('../services/accountEmailChange');
const { forgetOtherPhones } = require('../services/pushDevices');
const { applyAccountBlocks } = require('../services/accountBans');
const { identityHold, identityProblem, newPhonesFor } = require('../services/accountIdentity');
const { countedRefusals, freezeLimit, refusalFile, restartRefusalCount } = require('../services/customerRefusals');
rejectInvalidObjectIdParams(router, ['id']);
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const {
  deleteAccount,
  AccountDeletionBlockedError,
} = require('../services/accountDeletion');
const Order = require('../models/Order');
const { customerRatingSummaries } = require('../services/customerRatings');
const { ratingsForTeam } = require('../services/ratingVisibility');
const {
  freezeFields,
  freezeView,
  notifyAccountStatus,
  settleFreezeNotices,
} = require('../services/accountFreeze');
const {
  MIN_MOBILE_PASSWORD_LENGTH,
  MAX_MOBILE_PASSWORD_LENGTH,
  isValidMobilePassword,
  PASSWORD_HASH_ROUNDS,
} = require('../security/passwordPolicy');
const {
  mobileSessionRotationFilter,
} = require('../services/mobileSession');
const {
  resolveRegistrationLocation,
  canonicalArea,
  canonicalGovernorate,
  isValidAreaForGovernorate,
} = require('../services/registrationLocation');
const {
  normalizeMobileEmail,
  isValidMobileEmail,
} = require('../security/mobileEmail');
const { findAccounts, accountSummary } = require('../services/accountSearch');
const { pageRequest, pageInfo } = require('../services/listPage');
const { newAccountEmailProblem } = require('../services/emailCheck');
const { accountVerifiedRoute } = require('../services/accountVerification');
const { emailStateOf } = require('../services/oldAccountsEmail');
const {
  findActiveAccountByPublicId,
} = require('../services/accountRelease');
const { isValidAdminPublicId } = require('../utils/publicId');
const { profileReportStatus, clearProfileReports } = require('../services/profileReports');
const { adminCan } = require('../services/adminPermissions');
const { canSeeMoney, reasonForStaff } = require('../services/moneyVisibility');
const {
  normalizePhoneNumber,
  isValidPhoneNumber,
  primaryPhoneOf,
  INVALID_PHONE_MESSAGE,
  replacePrimaryPhone,
  otherPhonesFrom,
  otherPhonesOf,
  phoneListOf,
} = require('../services/phoneNumbers');

// «إضافة زبون» (services/addCustomer.js).
router.post('/', require('../services/addCustomer').addCustomer);

router.get('/', async (req, res) => {
  try {
    const filter = {
      role: 'customer',
      deleted: { $ne: true },
    };
    // The customers behind a card of the home page, counted as it counts
    // them (services/dashboardStats.js).
    if (['all', 'active', 'inactive'].includes(req.query.state)) {
      filter.demoKitId = null;
      if (req.query.state !== 'all') filter.status = req.query.state === 'active' ? 'active' : { $ne: 'active' };
    }
    const conditions = await customerListConditions(req.query);
    if (conditions.length > 0) filter.$and = conditions;
    const paging = pageRequest(req.query);
    const [users, total] = await Promise.all([
      User.find(filter)
        .select('fullName publicId email phoneNumbers phone area governorate status createdAt deleted accountVerified')
        .sort({ createdAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .lean(),
      User.countDocuments(filter),
    ]);

    res.json({ ...pageInfo(total, paging), users: users.map((user) => {
      const location = resolveRegistrationLocation(user);
      return {
        _id: user._id.toString(),
        fullName: user.fullName,
        publicId: user.publicId || '',
        email: user.email || '',
        phone: primaryPhoneOf(user),
        area: user.area || '',
        governorate: location.governorate,
        city: location.city,
        status: user.status || '',
        createdAt: user.createdAt,
        accountVerified: user.accountVerified === true,
      };
    }) });
  } catch (err) {
    if (err instanceof ListFilterError) return res.status(400).json({ error: err.message });
    sendInternalServerError(res, err);
  }
});

router.get('/search', async (req, res) => {
  try {
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    if (!id.trim()) {
      return res.json({ error: 'الرجاء إدخال ID المستخدم أو رقم الهاتف أو البريد الإلكتروني أو الاسم' });
    }

    // ID, email, any phone number of the account, or part of the name.
    const found = await findAccounts(
      User,
      { role: 'customer', deleted: { $ne: true } },
      id,
    );
    if (found.accounts.length === 0) return res.json({ error: 'لم يتم العثور على مستخدم' });
    if (found.accounts.length > 1) {
      return res.json({ matches: found.accounts.map(accountSummary), more: found.more });
    }
    const user = found.accounts[0];

    // The orders themselves only for an account that may see orders; the
    // count is part of the account card.
    const mayViewOrders = adminCan(req.adminUser, 'orders.view');
    const orders = mayViewOrders ? await Order.find({ customerId: user._id }).lean() : [];
    const orderCount = mayViewOrders ? orders.length : await Order.countDocuments({ customerId: user._id });
    const ratingSummary =
      (await customerRatingSummaries([user._id])).get(user._id.toString()) || null;
    const location = resolveRegistrationLocation(user);
    const mappedUser = {
      _id: user._id.toString(),
      userId: user.publicId || user._id.toString().slice(-8),
      name: user.fullName || user.name,
      email: user.email,
      phone: primaryPhoneOf(user),
      // Its other numbers (the team may change them: «أرقام إضافية»).
      otherPhones: otherPhonesOf(user),
      joinDate: user.createdAt ? user.createdAt.toISOString().split('T')[0] : 'غير محدد',
      area: user.area || 'غير محدد',
      governorate: location.governorate,
      city: location.city,
      status: user.status === 'blocked' ? 'inactive' : user.status,
      freezeReason: user.status === 'active' ? '' : reasonForStaff(user.freezeReason || '', canSeeMoney(req.adminUser)),
      // Since when, until when and by whom, or null.
      freeze: freezeView(user),
      publicId: user.publicId || '',
      accountVerified: user.accountVerified === true,
      // 'confirmed', 'waiting', 'old' or 'none' (services/oldAccountsEmail.js).
      emailState: emailStateOf(user),
      rating: ratingSummary,
      // The drivers' latest ratings of the customer, hidden ones too.
      ratings: await ratingsForTeam('customer', user._id),
      // Store orders he left at the door, as they count now.
      refusalCount: countedRefusals(user).length,
      refusalsTotal: (user.storeRefusals || []).length,
      refusalFreezeAt: await freezeLimit(),
      // Reports filed against the customer (profile status).
      profileStatus: await profileReportStatus(user),
      orderCount,
      orders: orders.map(o => ({
        fullId: o._id.toString(),
        orderId: o._id.toString().slice(-8),
        type: o.type || 'غير محدد',
        date: o.createdAt ? o.createdAt.toISOString().split('T')[0] : 'غير محدد',
        at: o.createdAt || null,
        status: o.status,
        amount: o.price || 0,
        driver: o.providerId?.toString() || 'غير محدد',
        content: o.description || ''
      })),
      messages: user.messages || []
    };

    res.json({ user: mappedUser });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// Profile status: clear the reports filed against this customer from the
// profile (the reports themselves stay in the reports pages).
router.post('/:id/profile-reports/clear', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    }
    const person = await User.findOne({
      _id: req.params.id,
      role: 'customer',
      deleted: { $ne: true },
    }).select('_id role publicId').lean();
    if (!person) {
      return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    }
    const adminId = req.session?.admin?.id;
    const cleared = await clearProfileReports(
      person,
      mongoose.isValidObjectId(adminId) ? adminId : null,
    );
    return res.json({
      success: true,
      cleared,
      profileStatus: await profileReportStatus(person),
    });
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

// Edits a customer's details from the dashboard (the same fields drivers
// have): name, email, primary phone, governorate/city and public ID.
router.put('/:id/profile', async (req, res) => {
  const hold = identityHold();
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    }
    const customer = await User.findById(req.params.id);
    if (!customer || customer.role !== 'customer' || customer.deleted === true) {
      return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    }

    const body = req.body || {};
    const fullName = String(body.fullName || '').trim();
    const email = normalizeMobileEmail(body.email);
    const phone = normalizePhoneNumber(body.phone);
    const requestedGovernorate = String(body.governorate || '').trim();
    const requestedArea = canonicalArea(requestedGovernorate, body.area);
    const governorate =
      canonicalGovernorate(requestedGovernorate)
      || canonicalGovernorate(requestedArea);
    const publicId = body.publicId === undefined
      ? customer.publicId
      : String(body.publicId || '').trim();

    if (fullName.length < 2 || fullName.length > 120) {
      return res.json({ success: false, message: 'الاسم يجب أن يكون بين حرفين و120 حرفاً.' });
    }
    if (!isValidMobileEmail(email)) {
      return res.json({ success: false, message: 'البريد الإلكتروني غير صالح.' });
    }
    // A changed email must be complete and real; the current one is kept
    // as it is.
    if (email !== customer.email) {
      const emailProblem = await newAccountEmailProblem(email);
      if (emailProblem) return res.json({ success: false, message: emailProblem.error });
    }
    if (!isValidPhoneNumber(phone) && phone !== primaryPhoneOf(customer)) {
      return res.json({ success: false, message: INVALID_PHONE_MESSAGE });
    }
    if (!governorate || !requestedArea || !isValidAreaForGovernorate(governorate, requestedArea)) {
      return res.json({ success: false, message: 'المحافظة أو القرية/المدينة غير صالحة.' });
    }
    if (!publicId || !isValidAdminPublicId(publicId)) {
      return res.json({ success: false, message: 'ID المستخدم يجب أن يتكون من أرقام فقط.' });
    }

    if (publicId !== customer.publicId) {
      const owner = await findActiveAccountByPublicId(publicId);
      if (owner && !owner._id.equals(customer._id)) {
        return res.json({ success: false, message: 'هذا الـ ID مستخدم في حساب آخر.' });
      }
    }
    const { others, error: othersError } = otherPhonesFrom(body.otherPhones, phone);
    if (othersError) return res.json({ success: false, message: othersError });
    // One email and one number, one account (services/accountIdentity.js);
    // what it has already stays.
    const newIdentity = {
      ...(email !== customer.email ? { email } : {}),
      phones: newPhonesFor(customer, [phone, ...(others || [])]),
    };
    await hold.take(newIdentity);
    const taken = await identityProblem(newIdentity, { exceptUserId: customer._id });
    if (taken) return res.json({ success: false, message: taken });

    // The email opens the account: a staff member needs the owner's approval.
    const emailChanged = email !== customer.email;
    if (emailChanged && !await emailChangeAllowed(req, res, { role: 'customer', targetId: customer._id, email })) {
      return undefined;
    }
    const emailUpdate = emailChanged ? emailChangeUpdate(customer) : null;

    const updated = await User.findOneAndUpdate(
      { _id: customer._id, ...emailUpdate?.filter },
      {
        ...(emailUpdate ? { $inc: emailUpdate.inc } : {}),
        $set: {
          ...emailUpdate?.set,
          fullName,
          name: fullName,
          email,
          phoneNumbers: others
            ? phoneListOf(phone, others)
            : replacePrimaryPhone(customer.phoneNumbers, phone),
          area: requestedArea,
          governorate,
          publicId,
        },
      },
      { returnDocument: 'after', runValidators: true },
    ).lean();
    if (!updated) {
      return res.status(409).json({ success: false, message: 'تغيّر الحساب للتو. حدّث الصفحة وأعد المحاولة.' });
    }
    await hold.release();
    if (emailChanged) await afterEmailChange(req, customer, email);
    await recordAccountChanges({ user: updated, before: snapshotOf(customer), admin: req.adminUser });

    res.json({
      success: true,
      message: 'تم تحديث بيانات المستخدم بنجاح.',
      user: {
        _id: updated._id.toString(),
        fullName: updated.fullName,
        email: updated.email,
        phone,
        area: updated.area,
        governorate: updated.governorate,
        publicId: updated.publicId || '',
      },
    });
  } catch (err) {
    if (err?.code === 11000) {
      return res.json({ success: false, message: 'البريد الإلكتروني أو الـ ID مستخدم بالفعل.' });
    }
    sendInternalServerFailure(res, err);
  } finally {
    await hold.release();
  }
});

// The blue "verified account" badge: { verified: true|false }.
router.put('/:id/account-verified', accountVerifiedRoute({
  role: 'customer',
  notFoundMessage: 'المستخدم غير موجود',
  sendFailure: sendInternalServerFailure,
}));

// The names and phones he had before.
router.get('/:id/changes', require('../services/accountChangeRoutes').accountChangesRoute());

// The store orders this customer left at the door (services/
// customerRefusals.js): which, when, and how many count.
router.get('/:id/store-refusals', async (req, res) => {
  try {
    const file = await refusalFile(req.params.id);
    if (!file) return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...file });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// «ابدأ العدّ من صفر»: from now on; nothing is deleted.
router.post('/:id/store-refusals/restart', async (req, res) => {
  try {
    const customer = await User.findOne({ _id: req.params.id, role: 'customer' }).select('fullName').lean();
    if (!customer) return res.status(404).json({ success: false, message: 'المستخدم غير موجود' });
    const count = await restartRefusalCount(req.params.id);
    if (count === null) return res.status(409).json({ success: false, message: 'العدّ أصلاً صفر.' });
    return res.json({
      success: true,
      message: `انبدأ عدّ رفض الطلبيات من صفر للزبون ${customer.fullName || ''} (كان ${count}).`,
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// Another end for a freeze (services/timedFreeze.js).
router.put('/:id/freeze-end', freezeEndRoute('customer'));

router.put('/:id/status', async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.role !== 'customer') return res.json({ success: false, message: 'المستخدم غير موجود' });

    const newStatus = req.body.status === 'active' ? 'active' : 'blocked';
    // Optional, typed or picked from the suggestions in the dashboard.
    const freeze = newStatus === 'blocked'
      ? freezeInput(req.body)
      : { reason: '', until: null };
    if (freeze.error) {
      return res.status(400).json({ success: false, message: freeze.error });
    }
    const statusChanged =
      user.status !== newStatus;
    const refusedDays = daysRefusal(user.status, freeze);
    if (refusedDays) {
      return res.status(409).json({ success: false, message: refusedDays });
    }
    // Before any block is added: those of a freeze for some days are lifted with it.
    const openedUp = newStatus === 'blocked'
      && await freezeOpenly({ io: req.app.get('io'), user: user, reason: freeze.reason, admin: req.adminUser });

    if (statusChanged) {
      const rotationFilter =
        mobileSessionRotationFilter(user);

      if (!rotationFilter) {
        throw new Error(
          'Invalid mobile session version',
        );
      }

      const rotation =
        await User.updateOne(
          {
            _id: user._id,
            role: 'customer',
            ...rotationFilter,
          },
          {
            $set: {
              status: newStatus,
              ...freezeFields(newStatus, freeze.reason, { until: freeze.until, admin: req.adminUser }),
            },
            $inc: {
              sessionVersion: 1,
            },
          },
          {
            runValidators: true,
          },
        );

      if (rotation.matchedCount !== 1) {
        throw new Error(
          'Concurrent account-state rotation',
        );
      }
      await recordActivity({
        type: 'account_status_changed',
        by: 'admin',
        adminId: req.session?.admin?.id,
        customerId: user._id,
        meta: {
          from: accountStatusLabel(user.status),
          to: accountStatusLabel(newStatus),
          ...statusReason(freeze),
        },
      });
    }

    // Activated, and the team chose to forgive the refusals before.
    if (newStatus === 'active' && req.body.restartRefusals === true) await restartRefusalCount(user._id);

    const blocks = await applyAccountBlocks(user, newStatus, req.body, freeze.reason, req.adminUser);

    const io = req.app.get('io');
    const shouldDisconnect =
      Boolean(io)
      && (statusChanged || newStatus === 'blocked');

    try {
      // The notice waits in the notifications list and reaches the phone
      // as a push; it never pops up.
      if (statusChanged) {
        await notifyAccountStatus({
          io,
          userId: user._id,
          status: newStatus,
          reason: freeze.reason,
          until: freeze.until,
          ...(newStatus === 'active' ? { activated: await backMessage({ ...user.toObject(), status: newStatus }) } : {}),
        });
      }
    } finally {
      if (shouldDisconnect) {
        io.in(`user:${user._id}`)
          .disconnectSockets(true);
      }
    }

    res.json({
      success: true,
      status: newStatus,
      freezeReason: statusChanged || openedUp ? freeze.reason : (user.freezeReason || ''),
      blocks,
    });
  } catch (err) {
    if (err instanceof TimedFreezeError) return res.status(err.status).json({ success: false, message: err.message });
    sendInternalServerFailure(res, err);
  }
});

router.put('/:id/password', async (req, res) => {
  try {
    // A customer's only: "تغيير كلمة مرور مستخدم" must not open a driver's
    // account (that is "drivers.password"), nor a deleted one.
    const user = await User.findById(req.params.id);
    if (!user || user.role !== 'customer' || user.deleted === true) {
      return res.json({ success: false, message: 'المستخدم غير موجود' });
    }

    const password =
      typeof req.body?.password === 'string'
        ? req.body.password
        : '';

    const confirmPassword =
      typeof req.body?.confirmPassword === 'string'
        ? req.body.confirmPassword
        : '';

    if (!password || !confirmPassword) {
      return res.json({
        success: false,
        message: 'كلمة المرور الجديدة وتأكيدها مطلوبان',
        code: 'PASSWORD_FIELDS_REQUIRED',
      });
    }

    if (!isValidMobilePassword(password)) {
      return res.json({
        success: false,
        message:
          `كلمة المرور الجديدة يجب أن تكون بين ${MIN_MOBILE_PASSWORD_LENGTH} و${MAX_MOBILE_PASSWORD_LENGTH} حرفاً وألا تكون كلمة افتراضية واضحة`,
        code: 'PASSWORD_POLICY',
      });
    }

    if (password !== confirmPassword) {
      return res.json({
        success: false,
        message: 'كلمة المرور وتأكيدها غير متطابقين',
        code: 'PASSWORD_CONFIRMATION_MISMATCH',
      });
    }

    const hashedPassword =
      await bcrypt.hash(
        password,
        PASSWORD_HASH_ROUNDS,
      );

    const rotationFilter =
      mobileSessionRotationFilter(user);

    if (!rotationFilter) {
      throw new Error(
        'Invalid mobile session version',
      );
    }

    const rotation =
      await User.updateOne(
        {
          _id: user._id,
          role: user.role,
          ...rotationFilter,
        },
        {
          $set: {
            password: hashedPassword,
            mustChangePassword: true,
          },
          $inc: {
            sessionVersion: 1,
          },
        },
        {
          runValidators: true,
        },
      );

    if (rotation.matchedCount !== 1) {
      throw new Error(
        'Concurrent credential rotation',
      );
    }
    await forgetOtherPhones(user._id);

    const io = req.app.get('io');

    if (io) {
      io.in(`user:${user._id}`)
        .disconnectSockets(true);
    }

    res.json({
      success: true,
      message:
        'تم تغيير كلمة المرور بنجاح. سيُطلب من المستخدم تغييرها عند أول تسجيل دخول.',
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.json({ success: false, message: 'المستخدم غير موجود' });
    }
    const account = await User.findById(req.params.id);
    if (!account || account.role !== 'customer') {
      return res.json({ success: false, message: 'المستخدم غير موجود' });
    }

    // Moves the account to "حسابات محذوفة" for three months; the same
    // email, phone and ID can be used again (see accountDeletion.js).
    await deleteAccount(account, {
      io: req.app.get('io'),
      deletedBy: req.adminUser,
      source: 'users_page',
    });

    res.json({
      success: true,
      message: `تم حذف المستخدم (${account.fullName}) ونُقل إلى «حسابات محذوفة» لمدة 3 أشهر`,
    });
  } catch (err) {
    if (err instanceof AccountDeletionBlockedError) {
      return res.json({ success: false, code: err.code, message: err.message });
    }
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
