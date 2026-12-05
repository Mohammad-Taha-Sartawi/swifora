// The stores in the dashboard: the on/off switch, the sections of the
// تسوّق page, new store sign-ups (approve or refuse, as for drivers) and
// the approved stores. Mounted at /admin/stores behind the admin session,
// CSRF and permission checks (services/adminPermissions.js, group
// "stores").
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const PendingStore = require('../models/PendingStore');
const Store = require('../models/Store');
const StoreSection = require('../models/StoreSection');
const StoreOrder = require('../models/StoreOrder');
const Order = require('../models/Order');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const { storesEnabled, setStoresEnabled } = require('../services/storeFeature');
const { storeImageUpload, saveStoreImage, deleteStoreImage, STORE_IMAGE_MESSAGE } = require('../services/storeImages');
const { storeText, SECTION_NAME_MAX } = require('../services/storeFields');
const { findActiveAccountByEmail } = require('../services/accountRelease');
const { executeTransaction } = require('../services/transaction');
const { generatePublicId } = require('../utils/publicId');
const { pageRequest, pageInfo } = require('../services/listPage');
const { sendInternalServerFailure } = require('../security/errorResponse');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

const fail = (res, status, message) => res.status(status).json({ success: false, message });

// ---- The on/off switch -------------------------------------------------

// With the stores on but no visible section the app's store sign-up has
// nothing to choose from: the dashboard warns about it.
router.get('/feature', async (req, res) => {
  try {
    const [enabled, visibleSections] = await Promise.all([
      storesEnabled(),
      StoreSection.countDocuments({ active: true }),
    ]);
    return res.json({ enabled, visibleSections });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.put('/feature', async (req, res) => {
  try {
    if (typeof req.body?.enabled !== 'boolean') return fail(res, 400, 'قيمة غير صحيحة');
    const enabled = await setStoresEnabled(req.body.enabled);
    return res.json({
      success: true,
      enabled,
      message: enabled ? 'تم تشغيل المتاجر في التطبيق' : 'تم إيقاف المتاجر في التطبيق',
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// ---- Sections ------------------------------------------------------------

function sectionFields(body) {
  const name = storeText(body?.name, SECTION_NAME_MAX);
  if (!name || name.length < 2) return { error: `اسم القسم من حرفين إلى ${SECTION_NAME_MAX} حرفاً` };
  const sortOrder = Number.parseInt(String(body?.sortOrder ?? '0'), 10);
  if (!Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 9999) return { error: 'الترتيب رقم من 0 إلى 9999' };
  const active = String(body?.active ?? 'true') !== 'false';
  return { name, sortOrder, active };
}

async function sameNameExists(name, exceptId) {
  const sections = await StoreSection.find(exceptId ? { _id: { $ne: exceptId } } : {}).select('name').lean();
  return sections.some((section) => section.name.toLowerCase() === name.toLowerCase());
}

router.get('/sections', async (req, res) => {
  try {
    const sections = await StoreSection.find().sort({ sortOrder: 1, createdAt: 1 }).lean();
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
    await StoreSection.create({ ...fields, imageUrl });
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
    return res.json(requests.map((request) => ({
      id: String(request._id),
      storeName: request.storeName,
      ownerName: request.ownerName,
      email: request.email,
      phone: request.phone,
      sectionName: names.get(String(request.sectionId)) || '',
      logoUrl: request.logoUrl,
      description: request.description || '',
      governorate: request.governorate,
      area: request.area,
      location: request.location,
      createdAt: request.createdAt,
    })));
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.post('/requests/:id/approve', async (req, res) => {
  try {
    const request = await PendingStore.findById(req.params.id).select('email').lean();
    if (!request) return fail(res, 404, 'طلب التسجيل غير موجود');
    // The email may have been taken since (by a customer, say): the request
    // cannot become an account with it.
    if (await findActiveAccountByEmail(request.email)) {
      return fail(res, 409, 'البريد الإلكتروني لهذا الطلب أصبح مستخدماً بحساب آخر. ارفض الطلب واطلب من المتجر التسجيل ببريد آخر.');
    }
    const publicId = await generatePublicId();
    const result = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const pending = await PendingStore.findById(req.params.id).select('+password').session(session);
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
        }], { session });
        await Store.create([{
          userId: user._id,
          name: pending.storeName,
          sectionId: pending.sectionId,
          logoUrl: pending.logoUrl,
          description: pending.description || '',
          phone: pending.phone,
          governorate: pending.governorate,
          area: pending.area,
          location: { lat: pending.location.lat, lng: pending.location.lng },
        }], { session });
        const deletion = await PendingStore.deleteOne({ _id: pending._id }, { session });
        if (deletion.deletedCount !== 1) throw new Error('Pending store approval conflict');
        return { outcome: 'approved', storeName: pending.storeName };
      },
    });
    if (result.outcome === 'not_found') return fail(res, 404, 'طلب التسجيل غير موجود');
    return res.json({ success: true, message: `تم قبول المتجر (${result.storeName}) بنجاح` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

router.delete('/requests/:id/reject', async (req, res) => {
  try {
    const pending = await PendingStore.findOneAndDelete({ _id: req.params.id }).lean();
    if (!pending) return fail(res, 404, 'طلب التسجيل غير موجود');
    await deleteStoreImage(pending.logoUrl);
    return res.json({ success: true, message: `تم رفض طلب المتجر (${pending.storeName})` });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// ---- Approved stores ---------------------------------------------------------

router.get('/', async (req, res) => {
  try {
    const paging = pageRequest(req.query);
    const [stores, total] = await Promise.all([
      Store.find().sort({ approvedAt: -1 }).skip(paging.skip).limit(paging.pageSize).lean(),
      Store.countDocuments(),
    ]);
    const [names, owners] = await Promise.all([
      sectionNames(stores.map((store) => store.sectionId)),
      User.find({ _id: { $in: stores.map((store) => store.userId) } }).select('fullName email status publicId').lean(),
    ]);
    const ownerById = new Map(owners.map((owner) => [String(owner._id), owner]));
    const orderCounts = await storeOrderCounts(stores.map((store) => store._id));
    return res.json({
      stores: stores.map((store) => {
        const owner = ownerById.get(String(store.userId)) || {};
        const counts = orderCounts.get(String(store._id)) || {};
        return {
          id: String(store._id),
          name: store.name,
          sectionName: names.get(String(store.sectionId)) || '',
          logoUrl: store.logoUrl || '',
          description: store.description || '',
          phone: store.phone,
          governorate: store.governorate,
          area: store.area,
          location: store.location,
          ownerName: owner.fullName || '',
          email: owner.email || '',
          publicId: owner.publicId || '',
          status: owner.status || '',
          open: store.open === true,
          approvedAt: store.approvedAt,
          // Its orders: all of them, those still with the store, and those
          // it handed to the drivers.
          orders: {
            total: counts.total || 0,
            active: counts.active || 0,
            ready: counts.ready || 0,
          },
        };
      }),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

// ---- Orders from stores ------------------------------------------------------

const ACTIVE_STORE_ORDER = ['pending', 'priced', 'preparing'];

/** Per store id: { total, active, ready } of its orders. */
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
      },
    },
  ]);
  return new Map(rows.map((row) => [String(row._id), row]));
}

// The orders customers made from stores, newest first: ?status= one of
// StoreOrder.STATUSES or "active" (still with the store), ?storeId= one
// store. Once ready, the delivery order's own status is shown beside it.
router.get('/orders', async (req, res) => {
  try {
    const paging = pageRequest(req.query);
    const match = {};
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    if (status === 'active') match.status = { $in: ACTIVE_STORE_ORDER };
    else if (StoreOrder.STATUSES.includes(status)) match.status = status;
    else if (status !== 'all') return fail(res, 400, 'حالة غير صحيحة');
    const storeId = typeof req.query.storeId === 'string' ? req.query.storeId : '';
    if (storeId) {
      if (!mongoose.isValidObjectId(storeId)) return fail(res, 400, 'المتجر غير موجود');
      match.storeId = new mongoose.Types.ObjectId(storeId);
    }

    const [rows, total, counts] = await Promise.all([
      StoreOrder.find(match).sort({ createdAt: -1 }).skip(paging.skip).limit(paging.pageSize).lean(),
      StoreOrder.countDocuments(match),
      StoreOrder.aggregate([
        ...(match.storeId ? [{ $match: { storeId: match.storeId } }] : []),
        { $group: { _id: '$status', n: { $sum: 1 } } },
      ]),
    ]);
    const [stores, customers, orders] = await Promise.all([
      Store.find({ _id: { $in: rows.map((row) => row.storeId) } }).select('name').lean(),
      User.find({ _id: { $in: rows.map((row) => row.customerId) } }).select('fullName publicId').lean(),
      Order.find({ _id: { $in: rows.map((row) => row.orderId).filter(Boolean) } }).select('status').lean(),
    ]);
    const byId = (list) => new Map(list.map((item) => [String(item._id), item]));
    const storeById = byId(stores);
    const customerById = byId(customers);
    const orderById = byId(orders);
    return res.json({
      orders: rows.map((row) => {
        const customer = customerById.get(String(row.customerId)) || {};
        return {
          id: String(row._id),
          status: row.status,
          storeId: String(row.storeId),
          storeName: storeById.get(String(row.storeId))?.name || '',
          customerName: customer.fullName || '',
          customerPublicId: customer.publicId || '',
          description: row.description,
          phone: row.phone,
          location: row.location,
          goodsPrice: row.goodsPrice ?? null,
          refuseReason: row.refuseReason || '',
          orderId: row.orderId ? String(row.orderId) : null,
          orderStatus: row.orderId ? orderById.get(String(row.orderId))?.status || null : null,
          createdAt: row.createdAt,
          pricedAt: row.pricedAt,
          agreedAt: row.agreedAt,
          readyAt: row.readyAt,
          refusedAt: row.refusedAt,
          cancelledAt: row.cancelledAt,
        };
      }),
      counts: Object.fromEntries(counts.map((row) => [row._id, row.n])),
      ...pageInfo(total, paging),
    });
  } catch (err) {
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
