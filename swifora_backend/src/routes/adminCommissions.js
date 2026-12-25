const { sendInternalServerError, sendInternalServerFailure } = require('../security/errorResponse');
const express = require('express');
const { rejectInvalidObjectIdParams } = require('../middleware/objectIdParams');
const router = express.Router();
rejectInvalidObjectIdParams(router, ['id', 'actionId']);
const User = require('../models/User');
const Order = require('../models/Order');
const CommissionPayment = require('../models/CommissionPayment');
const { splitCommission, isCommissionDue, insuranceCreditAfterPayment, adjustmentAfterPayment } = require('../services/commissionLedger');
const { payableOf } = require('../services/wholeShekels');
const crypto = require('crypto');
const CommissionAction = require('../models/CommissionAction');
const mongoose = require('mongoose');
const { executeTransaction } = require('../services/transaction');
const {
  snapshot,
  commissionStateFilter,
  recordAction,
  actionSummary,
  undoCommissionAction,
  undoResetBatch,
  latestUndoableBatch,
  CommissionUndoError,
} = require('../services/commissionActions');
const {
  billingStage, chargeSubscription, paymentRequest, recordPartialPayment, settleBilling,
} = require('../services/commissionBilling');
const { formatDeadline, lastMoment } = require('../services/billingMonth');
const { payText, paymentExtras } = require('../services/paymentMethods');
const { postponementView } = require('../services/postponement');
const { recordActivity } = require('../services/accountActivity');
const { issueDriverInvoice } = require('../services/driverInvoices');
const { primaryPhoneOf } = require('../services/phoneNumbers');
const paidCounter = require('../services/paidCounter');
const { setOwnCommission } = require('../services/ownCommission');
const { sendMoneyFailure } = require('../services/moneyFailure');
const { actorOf } = require('../services/orderEvents');
const { placesHere } = require('../services/placeScope');

// Returned from the payment transaction when the dues changed meanwhile.
const CHANGED = Symbol('commission changed');

function adminIdOf(req) {
  return req.session?.admin?.id || null;
}

// The drivers of the page's list and totals.
function listedDrivers() {
  return User.find({
    role: 'provider',
    deleted: { $ne: true },
    // Not a «حساب عرض» driver (services/demoKits.js).
    demoKitId: null,
  }).lean();
}

// Every driver's orders in one query, only what the sums need.
async function ordersByDriver(providers) {
  return new Map((await Order.aggregate([
    { $match: { providerId: { $in: providers.map((driver) => driver._id) }, status: { $in: ['accepted', 'fulfilling', 'completed'] } } },
    {
      $group: {
        _id: '$providerId',
        orders: {
          $push: {
            platformCommission: '$platformCommission',
            providerEarning: '$providerEarning',
            acceptedAt: '$acceptedAt',
            commissionBookedAt: '$commissionBookedAt',
            completedAt: '$completedAt',
            createdAt: '$createdAt',
          },
        },
      },
    },
  ]).allowDiskUse(true)).map((row) => [String(row._id), row.orders]));
}

router.get('/', async (req, res) => {
  try {
    const providers = await listedDrivers();
    let totalUnpaid = 0, totalPaid = 0, unpaidDrivers = 0, paidDrivers = 0;
    const driverRows = [];
    const lastActions = new Map((await CommissionAction.aggregate([
      { $match: { undoneAt: null } },
      { $sort: { at: -1, _id: -1 } },
      { $group: { _id: '$driverId', action: { $first: '$$ROOT' } } },
    ])).map((row) => [row._id.toString(), actionSummary(row.action)]));

    const ordersOf = await ordersByDriver(providers);
    const counter = await paidCounter.currentStart();

    for (const driver of providers) {
      const orders = ordersOf.get(String(driver._id)) || [];
      const { unpaid, paid } = splitCommission(orders, driver);
      const totalEarnings = orders.reduce((s, o) => s + (o.providerEarning || 0), 0);
      const paidAt = driver.commissionPaidAt ? new Date(driver.commissionPaidAt) : null;
      const resetAt = driver.commissionResetAt ? new Date(driver.commissionResetAt) : null;
      let paymentStatus = 'unpaid';
      if (unpaid > 0) {
        paymentStatus = 'unpaid';
      } else if (resetAt && (!paidAt || resetAt >= paidAt)) {
        paymentStatus = 'reset';
      } else if (paid > 0 || paidAt) {
        paymentStatus = 'paid';
      }

      // Where the collection stands, as on the stores' rows: '' (nothing to
      // say), 'grace' (must pay before graceEndsAt) or 'frozen'.
      const stage = billingStage(driver);

      if (unpaid > 0) {
        totalUnpaid += unpaid;
        unpaidDrivers++;
      }
      // The two «مدفوعة» numbers count from «ابدأ العدّ من صفر»; the driver's
      // own line keeps everything he paid.
      const counted = paidCounter.paidSinceStart(orders, driver, counter);
      if (counted > 0) {
        totalPaid += counted;
        paidDrivers++;
      }

      driverRows.push({
        lastAction: lastActions.get(driver._id.toString()) || null,
        _id: driver._id.toString(),
        driverId: driver.publicId || driver._id.toString().slice(-8),
        name: driver.fullName || driver.name,
        phone: primaryPhoneOf(driver),
        // Every number and the email, for the search box above the table.
        phones: (driver.phoneNumbers || []).map((entry) => entry && entry.number).filter(Boolean),
        email: driver.email || '',
        commission: unpaid,
        // What a payment takes now: whole shekels (services/wholeShekels.js).
        payable: payableOf(unpaid),
        paidCommission: paid,
        earnings: totalEarnings,
        paymentStatus,
        billingStage: stage === 'grace' || stage === 'frozen' ? stage : '',
        graceEndsAt: lastMoment(driver.commissionBilling?.graceEndsAt),
        // Without collection there is no freeze to put off.
        collecting: stage !== 'off',
        // «أجّل التجميد»: { until, at, by }, or null.
        postponed: postponementView(driver.commissionBilling),
      });
    }

    driverRows.sort((a, b) => b.commission - a.commission);
    res.json({
      totalUnpaid,
      totalPaid: Math.round(totalPaid * 100) / 100,
      unpaidDrivers,
      paidDrivers,
      driverRows,
      // Both are over all the drivers, with the platform's total in them.
      lastResetAll: placesHere() ? null : await latestUndoableBatch(),
      paidCounterStart: placesHere() ? null : paidCounter.startSummary(counter),
    });
  } catch (err) {
    sendInternalServerError(res, err);
  }
});

// «ابدأ العدّ من صفر»: «إجمالي العمولات المدفوعة» counts only what is paid
// from now on. Nobody's dues, orders, payments or invoices change.
router.post('/paid-counter/start', async (req, res) => {
  try {
    const counter = await paidCounter.currentStart();
    // One read for the sum and for what each driver had paid. The drivers
    // the page leaves out are kept too: an account may come back.
    const providers = await User.find({ role: 'provider' }).lean();
    const listed = providers.filter((driver) => driver.deleted !== true && !driver.demoKitId);
    const ordersOf = await ordersByDriver(listed);
    const paid = listed
      .map((driver) => paidCounter.paidSinceStart(ordersOf.get(String(driver._id)) || [], driver, counter))
      .filter((amount) => amount > 0);
    const started = await paidCounter.startFromZero({
      version: counter.version,
      providers,
      amount: Math.round(paid.reduce((sum, amount) => sum + amount, 0) * 100) / 100,
      drivers: paid.length,
      adminId: adminIdOf(req),
    });
    return res.json({
      success: true,
      ...started,
      // For the staff log.
      message: `بدأ عدّ العمولات المدفوعة من صفر (كان ${started.amount.toFixed(2)} ₪)`,
    });
  } catch (err) {
    if (err instanceof paidCounter.PaidCounterError) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    return sendInternalServerFailure(res, err);
  }
});

// Undo it: the number counts again what it counted before.
router.post('/paid-counter/undo', async (req, res) => {
  try {
    const undone = await paidCounter.undoStart(Number(req.body?.version));
    return res.json({
      success: true,
      ...undone,
      message: `رجع عدّ العمولات المدفوعة كما كان (${undone.amount.toFixed(2)} ₪ وما دُفع بعدها)`,
    });
  } catch (err) {
    if (err instanceof paidCounter.PaidCounterError) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    return sendInternalServerFailure(res, err);
  }
});

async function resetDriverCommissionById(driverId, { batchId = null, adminId = null } = {}) {
  const driver = await User.findById(driverId);

  if (!driver || driver.role !== 'provider') {
    return { success: false, message: 'السائق غير موجود' };
  }

  const orders = await Order.find({
    providerId: driver._id,
    status: { $in: ['accepted', 'fulfilling', 'completed'] },
    platformCommission: { $gt: 0 },
  }).lean();

  const dueOrders = orders.filter((order) =>
    isCommissionDue(order, driver),
  );
  const adjustmentAmount = Number(driver.commissionAdjustment) || 0;
  const now = new Date();
  const previous = snapshot(driver);

  // Nothing to reset: the driver, and their collection cycle, stay as they
  // are (a "reset all" must not restart everyone's cycle).
  if (dueOrders.length === 0 && adjustmentAmount === 0) {
    return { success: true, changed: false, driverName: driver.fullName, orders: 0, amount: 0, action: null };
  }

  // Only while the driver's dues are still what was just read: a payment
  // confirmed with a code (or recorded by another staff member) at the same
  // moment is never also waived. The orders and the driver change together.
  const written = await executeTransaction({
    startSession: () => mongoose.startSession(),
    work: async (session) => {
      const claimed = await User.updateOne(
        { _id: driver._id, ...commissionStateFilter(previous) },
        { $set: { commissionResetAt: now, commissionAdjustment: 0 } },
        { session },
      );
      if (claimed.matchedCount === 0) return CHANGED;
      if (dueOrders.length > 0) {
        // Return the platform commission to the driver: move it from
        // platformCommission into providerEarning, so it is no longer
        // counted as platform revenue or as an outstanding due.
        await Order.bulkWrite(
          dueOrders.map((order) => ({
            updateOne: {
              filter: {
                _id: order._id,
                platformCommission: order.platformCommission,
              },
              update: [
                {
                  $set: {
                    providerEarning: {
                      $add: ['$providerEarning', '$platformCommission'],
                    },
                    platformCommission: 0,
                    commissionWaivedAt: now,
                  },
                },
              ],
            },
          })),
          { session },
        );
      }
      return true;
    },
  });
  if (written === CHANGED) {
    return {
      success: false,
      status: 409,
      code: 'COMMISSION_CHANGED',
      message: 'تغيّرت مستحقات هذا السائق للتو، وغالباً سُجّلت دفعة من موظف آخر أو من رمز التأكيد. حدّث الصفحة وتأكد قبل المحاولة مرة ثانية.',
    };
  }
  // Nothing is due any more: new collection cycle, freeze lifted.
  await settleBilling(driver._id, now, { adminId });

  const amount = Math.max(
    0,
    dueOrders.reduce(
      (sum, order) => sum + (order.platformCommission || 0),
      0,
    ) + adjustmentAmount,
  );

  // Kept so the reset can be undone.
  let action = null;
  if (dueOrders.length > 0 || adjustmentAmount !== 0) {
    action = await recordAction({
      driverId: driver._id,
      type: 'reset',
      batchId,
      at: now,
      amount,
      previous,
      after: {
        commissionPaid: previous.commissionPaid,
        commissionPaidAt: previous.commissionPaidAt,
        commissionResetAt: now,
        commissionAdjustment: 0,
        // The insurance is not commission: a reset leaves it as it was.
        insuranceDue: previous.insuranceDue,
      },
      orders: dueOrders.map((order) => ({
        orderId: order._id,
        amount: order.platformCommission || 0,
      })),
      createdBy: adminId,
    });
    await recordActivity({
      type: 'commission_reset',
      at: now,
      by: 'admin',
      adminId,
      providerId: driver._id,
      amount,
      refId: action._id,
      meta: { orders: dueOrders.length },
    });
  }
  // A subscription month that starts now is charged.
  await chargeSubscription(driver._id, now);

  return {
    success: true,
    changed: true,
    driverName: driver.fullName,
    orders: dueOrders.length,
    amount,
    action: actionSummary(action),
  };
}

// «عمولة خاصة»: { value } in shekels, or null for the common one (the owner,
// services/ownCommission.js).
router.put('/own-rate/:id', async (req, res) => {
  try {
    const { message } = await setOwnCommission({
      io: req.app.get('io'), driverId: req.params.id, value: req.body?.value, ...actorOf(req),
    });
    return res.json({ success: true, message });
  } catch (err) {
    return sendMoneyFailure(res, err);
  }
});

router.put('/reset-all', async (req, res) => {
  try {
    const providers = await User.find({ role: 'provider' }).select('_id');
    let drivers = 0;
    let skipped = 0;
    let orders = 0;
    let amount = 0;
    // One id for the whole "reset all", so it can be undone in one step.
    const batchId = `reset-all-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

    for (const provider of providers) {
      const result = await resetDriverCommissionById(provider._id, {
        batchId,
        adminId: adminIdOf(req),
      });
      if (result.success && result.changed) {
        drivers++;
        orders += result.orders;
        amount += result.amount;
      } else if (result.code === 'COMMISSION_CHANGED') {
        skipped++;
      }
    }

    res.json({
      success: true, drivers, skipped, orders, amount, batchId,
      // For the staff log.
      message: `صُفّرت عمولات ${drivers} سائق (${amount.toFixed(2)} ₪)${skipped ? `، وتُرك ${skipped} تغيّرت مستحقاتهم` : ''}`,
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

router.put('/reset/:id', async (req, res) => {
  try {
    const result = await resetDriverCommissionById(req.params.id, {
      adminId: adminIdOf(req),
    });
    if (!result.success) {
      const { status = 404, ...body } = result;
      return res.status(status).json(body);
    }
    res.json(result);
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

/** Records a part payment and answers with what is left. */
async function payPartly(req, res, driver, { amount, due, graceDays, payVia, note, now }) {
  const result = await recordPartialPayment(driver._id, {
    amount, due, graceDays, payVia, note, now, adminId: adminIdOf(req), io: req.app.get('io'),
  });
  if (!result.ok) {
    return res.status(result.status).json({ success: false, code: result.code, message: result.error });
  }
  const how = payText({ payVia, note });
  return res.json({
    success: true,
    partial: true,
    amount: result.amount,
    remaining: result.remaining,
    payBy: result.payBy,
    action: result.action,
    invoice: result.invoice,
    // For the staff log too.
    message: `انسجّلت دفعة ${result.amount.toFixed(2)} ₪ من السائق (${driver.fullName})${how ? ` — ${how}` : ''}، وبقي عليه ${result.remaining.toFixed(2)} ₪`
      + `${result.payBy ? ` يدفعها قبل ${formatDeadline(result.payBy)}` : ''}`,
  });
}

// The driver paid what is due, without a code: its whole shekels (the
// agorot stay owed: services/wholeShekels.js), or all of it to the agora
// when { amount } says so (or when it is under one shekel). With
// { kind: 'partial', amount, due, graceDays }: a part of it, by the rules of
// a part-payment code (services/commissionBilling.js). Both take
// { payVia, note } and { due }, what the page showed is owed: when it is not
// that any more nothing is recorded (a second press, another staff member).
router.put('/pay/:id', async (req, res) => {
  try {
    const driver = await User.findById(req.params.id);
    if (!driver || driver.role !== 'provider') return res.json({ success: false, message: 'السائق غير موجود' });
    const extras = paymentExtras(req.body);
    if (extras.error) return res.status(400).json({ success: false, message: extras.error });

    // Taken before reading the orders: anything accepted later stays due.
    const now = new Date();
    const orders = await Order.find({
      providerId: driver._id,
      status: { $in: ['accepted', 'fulfilling', 'completed'] },
    }).lean();
    const { unpaid } = splitCommission(orders, driver);
    const partial = req.body?.kind === 'partial';
    const seen = req.body?.due;
    if (partial && !(Number(seen) > 0)) {
      return res.status(400).json({ success: false, message: 'حدّث الصفحة وافتح نافذة الدفع من جديد.' });
    }
    if (seen !== undefined && seen !== null && Math.round(Number(seen) * 100) !== Math.round(unpaid * 100)) {
      return res.status(409).json({
        success: false,
        code: 'COMMISSION_CHANGED',
        message: `المستحق على السائق صار ${unpaid.toFixed(2)} ₪، وغالباً انسجّلت الدفعة. حدّث الصفحة وتأكد قبل ما تعيد.`,
      });
    }
    let asked = req.body?.amount;
    if (partial) {
      const wanted = paymentRequest(req.body, unpaid, billingStage(driver));
      if (!wanted.ok) return res.status(wanted.status).json({ success: false, message: wanted.error });
      if (wanted.kind === 'partial') return await payPartly(req, res, driver, { ...wanted, ...extras, due: unpaid, now });
      // Under a shekel would be left: as good as all of it.
      asked = wanted.amount;
    }
    const paidAmount = asked === undefined || asked === null || asked === ''
      ? (payableOf(unpaid) || unpaid)
      : Math.round(Number(asked) * 100) / 100;
    if (!partial && paidAmount !== unpaid && paidAmount !== payableOf(unpaid)) {
      return res.status(409).json({
        success: false,
        code: 'COMMISSION_CHANGED',
        message: `المستحق على السائق ${unpaid.toFixed(2)} ₪. حدّث الصفحة وتأكد من المبلغ.`,
      });
    }
    // Paid in full; what customers' debts still owe him stays his.
    const insuranceDue = insuranceCreditAfterPayment(orders, driver);
    const commissionAdjustment = adjustmentAfterPayment(orders, driver, { amount: paidAmount, cutoff: now, insuranceDue });
    const remaining = Math.round((unpaid - paidAmount) * 100) / 100;
    const previous = snapshot(driver);

    // Mark paid and record the payment together, and only if the driver's
    // dues are still what was just read. Two clicks, or two staff paying the
    // same driver, record one payment: the other gets a conflict.
    const payment = await executeTransaction({
      startSession: () => mongoose.startSession(),
      work: async (session) => {
        const claimed = await User.updateOne(
          { _id: driver._id, ...commissionStateFilter(previous) },
          {
            $set: {
              commissionPaid: true,
              commissionPaidAt: now,
              commissionResetAt: null,
              commissionAdjustment,
              insuranceDue,
            },
          },
          { session },
        );
        if (claimed.matchedCount === 0) return CHANGED;
        if (unpaid <= 0) return null;
        const [created] = await CommissionPayment.create([{
          driverId: driver._id,
          amount: paidAmount,
          method: 'manual_admin',
          payVia: extras.payVia,
          note: extras.note || 'تم تأكيد الدفع من لوحة التحكم',
          paidAt: now,
        }], { session });
        return created;
      },
    });
    if (payment === CHANGED) {
      return res.status(409).json({
        success: false,
        code: 'COMMISSION_CHANGED',
        message: 'تغيّرت مستحقات هذا السائق للتو، وغالباً سُجّلت الدفعة من موظف آخر أو من رمز التأكيد. حدّث الصفحة وتأكد قبل المحاولة مرة ثانية.',
      });
    }
    driver.commissionPaid = true;
    driver.commissionPaidAt = now;
    driver.commissionResetAt = null;
    driver.commissionAdjustment = commissionAdjustment;
    driver.insuranceDue = insuranceDue;
    // Paid up to now: new collection cycle, freeze lifted, codes cancelled.
    await settleBilling(driver._id, now, { adminId: adminIdOf(req) });

    // Kept so the payment can be undone.
    const action = payment
      ? await recordAction({
        driverId: driver._id,
        type: 'payment',
        at: now,
        amount: paidAmount,
        previous,
        after: {
          commissionPaid: true,
          commissionPaidAt: now,
          commissionResetAt: null,
          commissionAdjustment,
          insuranceDue,
        },
        paymentId: payment._id,
        ...extras,
        createdBy: adminIdOf(req),
      })
      : null;

    // The driver's sales invoice for the paid period, and the statement line.
    const invoice = payment
      ? await issueDriverInvoice({
        driverId: driver._id,
        previous,
        periodTo: now,
        paidAmount,
        remaining,
        method: 'manual_admin',
        payVia: extras.payVia,
        paymentId: payment._id,
        actionId: action?._id,
        adminId: adminIdOf(req),
        now,
      })
      : null;
    if (payment) {
      await recordActivity({
        type: 'commission_paid',
        at: now,
        by: 'admin',
        adminId: adminIdOf(req),
        providerId: driver._id,
        amount: paidAmount,
        reason: 'manual_admin',
        note: payText(extras),
        refId: payment._id,
        meta: { invoiceId: invoice?._id || null, invoiceCode: invoice?.code || null },
      });
    }
    // Paid after the month ended: the next month starts, and is charged.
    await chargeSubscription(driver._id, now);

    res.json({
      success: true,
      amount: paidAmount,
      remaining,
      action: actionSummary(action),
      invoice: invoice ? { id: String(invoice._id), code: invoice.code } : null,
      message: `تم تحديث حالة السائق (${driver.fullName}) إلى مدفوع${remaining > 0
        ? `: انسجّل ${paidAmount.toFixed(2)} ₪، وبقي عليه ${remaining.toFixed(2)} ₪ للمرة الجاية`
        : ''}`,
    });
  } catch (err) {
    sendInternalServerFailure(res, err);
  }
});

// Undo the driver's latest "paid" or "reset" (newest first).
router.post('/undo/:actionId', async (req, res) => {
  try {
    const result = await undoCommissionAction(req.params.actionId, adminIdOf(req), { io: req.app.get('io') });
    const driver = await User.findById(result.driverId).select('fullName publicId').lean();
    const what = result.type === 'payment' ? 'دفع' : 'تصفير';
    return res.json({
      success: true,
      ...result,
      // For the staff log: which driver, and how much.
      message: `تم التراجع عن ${what} ${Number(result.amount).toFixed(2)} ₪ للسائق ${driver?.fullName || ''}${driver?.publicId ? ` (${driver.publicId})` : ''}`.trim(),
    });
  } catch (err) {
    if (err instanceof CommissionUndoError) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    return sendInternalServerFailure(res, err);
  }
});

// Undo a "reset all" for every driver it still applies to.
router.post('/undo-batch/:batchId', async (req, res) => {
  try {
    const result = await undoResetBatch(req.params.batchId, adminIdOf(req), { io: req.app.get('io') });
    return res.json({
      success: true,
      ...result,
      // For the staff log.
      message: `تم التراجع عن تصفير الكل لـ ${result.undone} سائق (${Number(result.amount).toFixed(2)} ₪)${result.skipped ? `، وتُرك ${result.skipped}` : ''}`,
    });
  } catch (err) {
    if (err instanceof CommissionUndoError) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    return sendInternalServerFailure(res, err);
  }
});

module.exports = router;
