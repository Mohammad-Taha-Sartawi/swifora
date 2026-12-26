// The dashboard page "حسابات محذوفة": deleted customers, drivers and stores, kept
// three months (services/deletedAccounts.js). Staff can look at everything
// that belonged to the account, open its documents, restore it or delete it
// for good now.
//
// The stored account (password hash, sign-in data) never leaves the server:
// the answers carry a chosen set of fields. The commission owed when it was
// deleted is left out for an account without "رؤية أرباح المنصة".
const fs = require('fs/promises');
const express = require('express');
const mongoose = require('mongoose');
const { sendInternalServerFailure, sendInternalServerError } = require('../security/errorResponse');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const DeletedAccount = require('../models/DeletedAccount');
const Order = require('../models/Order');
const StoreOrder = require('../models/StoreOrder');
const StoreRating = require('../models/StoreRating');
const StoreSection = require('../models/StoreSection');
const Rating = require('../models/Rating');
const CustomerRating = require('../models/CustomerRating');
const Report = require('../models/Report');
const CommissionPayment = require('../models/CommissionPayment');
const { pageRequest, pageInfo } = require('../services/listPage');
const { VISIBLE } = require('../services/ratingVisibility');
const { isPickup, pickupStage } = require('../services/storePickup');
const { DELIVERY_STAGE_FIELDS, deliveryStages } = require('../services/storeHandover');
const { escapeRegex, looseNamePattern, phoneCore } = require('../services/accountSearch');
const { normalizePhoneNumber } = require('../services/phoneNumbers');
const { canSeeMoney } = require('../services/moneyVisibility');
const { pictureView } = require('../services/supportImages');
const {
  findProviderDocumentById,
  isProviderDocumentId,
  providerDocumentDownloadName,
  providerDocumentMetadata,
  providerDocumentPath,
} = require('../services/providerDocumentStorage');
const {
  DeletedAccountRestoreConflict,
  RESTORED_KEY,
  purgeDeletedAccount,
  restoreDeletedAccount,
} = require('../services/deletedAccounts');

const router = express.Router();
rejectInvalidObjectIdParams(router, ['id']);

const DAY_MS = 24 * 60 * 60 * 1000;
const ORDERS_PAGE_SIZE = 10;
const ROLES = new Set(['customer', 'provider', 'store']);

function notFound(res) {
  return res.status(404).json({
    success: false,
    code: 'DELETED_ACCOUNT_NOT_FOUND',
    message: 'الحساب المحذوف غير موجود (ربما استُرجع أو حُذف نهائياً).',
  });
}

/** Search by name, any phone number (written any way), email or ID. */
function searchCondition(raw) {
  const text = String(raw ?? '').trim().slice(0, 100)
    .replace(/^(?:id\b[\s:#-]*|#)/i, '').trim();
  if (!text) return null;
  const any = [
    { publicId: text },
    { fullName: { $regex: looseNamePattern(text), $options: 'i' } },
    { email: { $regex: escapeRegex(text.toLowerCase()), $options: 'i' } },
  ];
  const normalized = normalizePhoneNumber(text);
  if (/^\+?\d+$/.test(normalized)) {
    const core = phoneCore(normalized);
    if (core.length >= 4) {
      any.push({ phones: { $regex: core.split('').join('[\\s\\-().]*') } });
    }
  }
  return { $or: any };
}

function daysLeft(purgeAt, now = Date.now()) {
  return Math.max(0, Math.ceil((new Date(purgeAt).getTime() - now) / DAY_MS));
}

function summary(archive) {
  return {
    id: String(archive._id),
    role: archive.role,
    fullName: archive.fullName || '',
    storeName: archive.storeName || '',
    publicId: archive.publicId || '',
    phone: archive.phones?.[0] || '',
    email: archive.email || '',
    deletedAt: archive.deletedAt,
    purgeAt: archive.purgeAt,
    daysLeft: daysLeft(archive.purgeAt),
    source: archive.source || 'other',
    deletionReason: {
      label: archive.deletionReason?.label || '',
      text: archive.deletionReason?.text || '',
    },
    deletedBy: {
      name: archive.deletedBy?.name || '',
      isOwner: archive.deletedBy?.isOwner === true,
    },
  };
}

function ordersFilter(archive) {
  if (archive.role === 'store') return { storeUserId: archive.userId };
  return archive.role === 'provider'
    ? { providerId: archive.userId }
    : { customerId: archive.userId };
}

/** A store's orders are its customers' orders at it (StoreOrder). */
function ordersModel(archive) {
  return archive.role === 'store' ? StoreOrder : Order;
}

async function ordersPage(archive, page) {
  const filter = ordersFilter(archive);
  const paging = { page, pageSize: ORDERS_PAGE_SIZE, skip: (page - 1) * ORDERS_PAGE_SIZE };
  if (archive.role === 'store') {
    const [rows, total] = await Promise.all([
      StoreOrder.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .select(`createdAt status refusedBy goodsPrice fulfillment handedOverAt noShowAt ${DELIVERY_STAGE_FIELDS}`)
        .lean(),
      StoreOrder.countDocuments(filter),
    ]);
    const stageOf = await deliveryStages(rows);
    return {
      orders: rows.map((order) => ({
        id: String(order._id),
        createdAt: order.createdAt,
        status: order.status,
        refusedBy: order.refusedBy || null,
        // «استلام من المحل» (services/storePickup.js), and where it stands.
        fulfillment: isPickup(order) ? 'pickup' : (order.fulfillment === 'store' ? 'store' : 'delivery'),
        pickupStage: pickupStage(order),
        // Where a driver's delivery of it stood.
        deliveryStage: stageOf(order),
        type: 'store',
        price: Number(order.goodsPrice) || 0,
      })),
      ...pageInfo(total, paging),
    };
  }
  const [rows, total] = await Promise.all([
    Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(paging.skip)
      .limit(paging.pageSize)
      .select('createdAt status price type')
      .lean(),
    Order.countDocuments(filter),
  ]);
  return {
    orders: rows.map((order) => ({
      id: String(order._id),
      createdAt: order.createdAt,
      status: order.status,
      type: order.type,
      price: Number(order.price) || 0,
    })),
    ...pageInfo(total, paging),
  };
}

router.get('/', async (req, res) => {
  try {
    const role = ROLES.has(String(req.query.role)) ? String(req.query.role) : 'customer';
    const search = searchCondition(req.query.q);
    const filter = search ? { $and: [{ role }, search] } : { role };
    const paging = pageRequest(req.query, { defaultSize: 20 });
    const [rows, total, customers, providers, stores] = await Promise.all([
      DeletedAccount.find(filter)
        .sort({ deletedAt: -1, _id: -1 })
        .skip(paging.skip)
        .limit(paging.pageSize)
        .select('-documents -supportMessages')
        .lean(),
      DeletedAccount.countDocuments(filter),
      DeletedAccount.countDocuments({ role: 'customer' }),
      DeletedAccount.countDocuments({ role: 'provider' }),
      DeletedAccount.countDocuments({ role: 'store' }),
    ]);
    res.json({
      success: true,
      role,
      accounts: rows.map(summary),
      counts: { customer: customers, provider: providers, store: stores },
      ...pageInfo(total, paging),
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

/** What the dashboard shows of a deleted store's own document. */
async function storeDetails(store) {
  if (!store) return null;
  const section = store.sectionId
    ? await StoreSection.findById(store.sectionId).select('name').lean()
    : null;
  return {
    name: store.name || '',
    section: section?.name || '',
    phone: store.phone || '',
    governorate: store.governorate || '',
    area: store.area || '',
    description: store.description || '',
    plan: store.billing?.plan || 'none',
    approvedAt: store.approvedAt || null,
  };
}

router.get('/:id', async (req, res) => {
  try {
    const archive = await DeletedAccount.findById(req.params.id).select('+account +store').lean();
    if (!archive) return notFound(res);
    const account = archive.account || {};
    const isDriver = archive.role === 'provider';
    const isStore = archive.role === 'store';
    const own = ordersFilter(archive);
    const ratingsOf = isStore
      ? StoreRating.aggregate([
        { $match: { storeUserId: archive.userId, ...VISIBLE } },
        { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
      ])
      : (isDriver ? Rating : CustomerRating).aggregate([
        { $match: { [isDriver ? 'providerId' : 'customerId']: archive.userId, ...VISIBLE } },
        { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
      ]);

    const [orders, statusCounts, ratings, reports, lastPayment] = await Promise.all([
      ordersPage(archive, 1),
      ordersModel(archive).aggregate([{ $match: own }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      ratingsOf,
      Report.aggregate([
        { $match: { reportedUserId: archive.userId } },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            open: { $sum: { $cond: [{ $in: ['$status', ['in-review', 'in-progress']] }, 1, 0] } },
          },
        },
      ]),
      isDriver && canSeeMoney(req.adminUser)
        ? CommissionPayment.findOne({ driverId: archive.userId }).sort({ paidAt: -1 }).lean()
        : null,
    ]);

    const phones = (Array.isArray(account.phoneNumbers) ? account.phoneNumbers : [])
      .filter((phone) => phone?.number)
      .map((phone) => ({ number: String(phone.number), primary: phone.primary === true }));

    const details = {
      ...summary(archive),
      personal: {
        fullName: account.fullName || archive.fullName || '',
        publicId: account.publicId || '',
        phones,
        email: account.email || '',
        governorate: account.governorate || '',
        area: account.area || '',
        createdAt: account.createdAt || null,
        lastSeenAt: account.lastSeenAt || null,
        status: account.status || '',
        ...(isDriver ? { licenseNotAvailable: account.licenseNotAvailable === true } : {}),
      },
      documents: (archive.documents || [])
        .map(providerDocumentMetadata)
        .filter((document) => document.id),
      orders: {
        ...orders,
        statusCounts: Object.fromEntries(statusCounts.map((row) => [row._id, row.count])),
      },
      supportMessages: (archive.supportMessages || []).map((message) => ({
        sender: message.sender === 'admin' ? 'admin' : 'user',
        text: String(message.text || ''),
        ...(message.kind ? { kind: message.kind } : {}),
        ...pictureView(message),
        createdAt: message.createdAt || null,
      })),
      ratings: {
        average: ratings[0] ? Math.round(ratings[0].average * 10) / 10 : null,
        count: ratings[0]?.count || 0,
      },
      reports: { count: reports[0]?.count || 0, open: reports[0]?.open || 0 },
    };
    if (isStore) details.store = await storeDetails(archive.store);
    if (isDriver && canSeeMoney(req.adminUser)) {
      details.commission = {
        due: Number(archive.commissionDue) || 0,
        lastPayment: lastPayment
          ? { amount: Number(lastPayment.amount) || 0, paidAt: lastPayment.paidAt }
          : null,
      };
    }
    res.json({ success: true, account: details });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// "عرض المزيد" under the orders in the details window.
router.get('/:id/orders', async (req, res) => {
  try {
    const archive = await DeletedAccount.findById(req.params.id).select('userId role').lean();
    if (!archive) return notFound(res);
    const { page } = pageRequest(req.query);
    res.json({ success: true, ...(await ordersPage(archive, page)) });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// A document: shown in the browser, or downloaded with ?download=1 (same
// headers as the drivers page, routes/adminDrivers.js).
router.get('/:id/documents/:documentId', async (req, res) => {
  try {
    if (!isProviderDocumentId(String(req.params.documentId))) {
      return res.status(404).json({ success: false, code: 'DOCUMENT_NOT_FOUND', message: 'الوثيقة غير موجودة' });
    }
    const archive = await DeletedAccount.findById(req.params.id).select('documents').lean();
    if (!archive) return notFound(res);
    const document = findProviderDocumentById(archive.documents, req.params.documentId);
    if (!document) {
      return res.status(404).json({ success: false, code: 'DOCUMENT_NOT_FOUND', message: 'الوثيقة غير موجودة' });
    }

    let filePath;
    try {
      filePath = providerDocumentPath(document.storageKey);
      await fs.access(filePath);
    } catch (_) {
      return res.status(404).json({ success: false, code: 'DOCUMENT_NOT_FOUND', message: 'الوثيقة غير موجودة' });
    }

    const isPdf = document.contentType === 'application/pdf';
    const download = req.query.download === '1';
    const name = providerDocumentDownloadName(document.kind, document.contentType);
    res.set({
      'Cache-Control': 'private, no-store, max-age=0',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Type': document.contentType,
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name}"`,
      'Content-Security-Policy': isPdf && !download
        ? "frame-ancestors 'none'"
        : "default-src 'none'; sandbox",
    });
    return res.sendFile(filePath);
  } catch (err) {
    return sendInternalServerError(res, err);
  }
});

router.post('/:id/restore', async (req, res) => {
  try {
    const restored = await restoreDeletedAccount(new mongoose.Types.ObjectId(req.params.id));
    // Not shown: the line is of an archive that is gone, and names him. When
    // he is deleted for good one day it is found by this (services/deletedAccounts.js).
    req.activityMore = [{ key: RESTORED_KEY, label: RESTORED_KEY, value: String(restored.userId) }];
    const who = { provider: 'السائق', store: 'المتجر' }[restored.role] || 'الزبون';
    res.json({
      success: true,
      message: `تم استرجاع حساب ${who} (${restored.fullName}). يحتاج تسجيل الدخول من جديد.`,
    });
  } catch (err) {
    if (err instanceof DeletedAccountRestoreConflict) {
      if (err.code === 'NOT_FOUND') return notFound(res);
      return res.status(409).json({ success: false, code: err.code, message: err.message });
    }
    sendInternalServerFailure(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const archive = await DeletedAccount.findById(req.params.id)
      .select('userId role publicId documents email phones')
      .lean();
    if (!archive) return notFound(res);
    await purgeDeletedAccount(archive);
    // Asked by a staff member: the log says who approved it, not the name.
    if (req.staffRun) Object.assign(req.staffRun, { summary: 'حذف حساب نهائياً.', reason: '' });
    // No name: this answer is kept in the staff log, after the purge.
    res.json({ success: true, message: 'تم حذف الحساب نهائياً من السيرفر.' });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

module.exports = router;
