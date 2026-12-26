// The money actions of 2026-12-24 a staff member asks the owner for each
// time (services/staffRequests.js, which hands its own helpers in): undoing
// a store's payment, letting one order off its commission, and writing down
// money given back to a customer. Each kind says who may ask for it, what
// the owner reads ([describe]) and what must be the same when it is done
// ([match], from the route's own request).
const StoreBillingEntry = require('../models/StoreBillingEntry');
const CommissionExemption = require('../models/CommissionExemption');
const CustomerRefund = require('../models/CustomerRefund');
const { exemptionState } = require('./commissionExemptions');
const { orderKeyOf, refundInput, refundWarning } = require('./customerRefunds');
const { OrderActionError } = require('./orderEvents');
const { PAY_VIA_LABELS } = require('./paymentMethods');

const NO_ORDER = 'none';
const sideText = (side) => (side === 'driver' ? 'السائق' : 'المتجر');
const orderNumber = (id) => String(id).slice(-8).toUpperCase();

const KINDS = Object.freeze({
  storePayUndo: {
    label: 'التراجع عن دفعة متجر',
    permission: 'storeBilling.pay',
    async describe(input, { fail, findStore, money, validId }) {
      const store = await findStore(input.targetId);
      const actionId = String(input.actionId || '');
      const payment = validId(actionId)
        ? await StoreBillingEntry.findOne({ _id: actionId, storeId: store._id, kind: 'payment', voidedAt: null }).lean()
        : null;
      if (!payment) throw fail(404, 'الدفعة مش موجودة، أو تراجعتوا عنها من قبل.');
      const amount = Math.abs(payment.amount);
      return {
        target: { kind: 'store', id: store._id, label: store.name || 'متجر' },
        details: { actionId, amount, actionAt: payment.at },
        summary: `التراجع عن دفعة ${money(amount)} للمتجر ${store.name || ''}، وبيرجع المبلغ عليه زي ما كان، وبتنلغي فاتورتها.`,
      };
    },
    match: (req, params, { objectId }) => ({ targetId: objectId(params.id, 'المتجر مش موجود'), actionId: params.paymentId }),
  },
  commissionExempt: {
    label: 'إعفاء طلب من العمولة',
    permission: 'commissions.view',
    async describe(input, { cleanText, fail, money, validId }) {
      const id = String(input.targetId || '');
      const kind = input.orderKind === 'storeOrder' ? 'storeOrder' : 'order';
      const state = validId(id) ? await exemptionState(kind, id) : null;
      if (!state?.can) throw fail(409, 'هالطلب ما بينفع تعفيه من العمولة هلأ.');
      const note = cleanText(input.note, 300);
      if (note.length < 3) throw fail(400, 'اكتب سبب الإعفاء.');
      return {
        target: { kind, id, label: `الطلب ${orderNumber(id)}` },
        details: { amount: state.amount, note, actionId: state.side },
        summary: `إعفاء الطلب ${orderNumber(id)} من عمولة ${sideText(state.side)} (${money(state.amount)})${state.paid ? '. العمولة مدفوعة، فبتصير رصيد إله' : ''} — السبب: ${note}.`,
      };
    },
    async match(req, params, { cleanText, objectId }) {
      const targetId = objectId(params.id, 'الطلب مش موجود');
      const kind = req.path.includes('/storeOrder/') ? 'storeOrder' : 'order';
      const state = await exemptionState(kind, params.id);
      return {
        targetId, actionId: kind === 'order' ? 'driver' : 'store', amount: state?.amount || 0, note: cleanText(req.body?.reason, 300),
      };
    },
  },
  commissionExemptUndo: {
    label: 'التراجع عن إعفاء طلب من العمولة',
    permission: 'commissions.view',
    async describe(input, { fail, money, validId }) {
      const actionId = String(input.actionId || '');
      const exemption = validId(actionId) ? await CommissionExemption.findOne({ _id: actionId, active: true }).lean() : null;
      if (!exemption || String(exemption.subject) !== String(input.targetId)) throw fail(404, 'الإعفاء مش موجود، أو تراجعتوا عنه من قبل.');
      return {
        target: { kind: exemption.side === 'driver' ? 'order' : 'storeOrder', id: exemption.subject, label: `الطلب ${exemption.orderNumber}` },
        details: { actionId, amount: exemption.amount },
        summary: `التراجع عن إعفاء الطلب ${exemption.orderNumber}: بترجع عمولة ${money(exemption.amount)} على ${sideText(exemption.side)}.`,
      };
    },
    match: (req, params, { objectId }) => ({ targetId: objectId(params.id, 'الطلب مش موجود'), actionId: String(req.body?.exemptionId || '') }),
  },
  customerRefund: {
    label: 'تسجيل مبلغ رجع لزبون',
    permission: 'customerRefunds.manage',
    async describe(input, { fail, money, driverLabel }) {
      let checked;
      try {
        checked = await refundInput({ ...input, customerId: input.targetId, reason: input.note });
      } catch (error) {
        if (error instanceof OrderActionError) throw fail(error.status, error.message);
        throw error;
      }
      const { amount, reason, payVia, tell, customer, order } = checked;
      const label = driverLabel(customer);
      const warning = order ? await refundWarning(order, amount) : null;
      return {
        target: { kind: 'customer', id: customer._id, label },
        details: {
          amount, note: reason, payVia, mode: tell ? 'tell' : 'quiet', actionId: orderKeyOf(input) || NO_ORDER,
        },
        summary: `تسجيل إنه رجع ${money(amount)} (${PAY_VIA_LABELS[payVia]}) للزبون ${label} على حساب سويفورا${order ? ` عن الطلب ${order.number}` : ''}${tell ? '، ويوصله إشعار' : ''} — السبب: ${reason}.${warning ? ` انتبه: ${warning.text}.` : ''}`,
      };
    },
    match: (req, params, { cleanText, objectId }) => ({
      targetId: objectId(params.customerId, 'الزبون مش موجود'),
      amount: Number(req.body?.amount),
      note: cleanText(req.body?.reason, 300),
      payVia: String(req.body?.payVia || ''),
      mode: req.body?.tellCustomer === true ? 'tell' : 'quiet',
      actionId: orderKeyOf(req.body) || NO_ORDER,
    }),
  },
  customerRefundCancel: {
    label: 'إلغاء تسجيل مبلغ رجع لزبون',
    permission: 'customerRefunds.manage',
    async describe(input, { fail, money, validId }) {
      const actionId = String(input.actionId || '');
      const refund = validId(actionId)
        ? await CustomerRefund.findOne({ _id: actionId, customerId: input.targetId, cancelledAt: null }).populate('customerId', 'fullName').lean()
        : null;
      if (!refund) throw fail(404, 'التسجيل مش موجود، أو ملغي.');
      const name = refund.customerId?.fullName || 'زبون';
      return {
        target: { kind: 'customer', id: input.targetId, label: name },
        details: { actionId, amount: refund.amount },
        summary: `إلغاء تسجيل ${money(refund.amount)} رجعت للزبون ${name}: ما بينحسب بالتقارير.`,
      };
    },
    match: (req, params, { objectId }) => ({ targetId: objectId(params.customerId, 'الزبون مش موجود'), actionId: params.id }),
  },
});

module.exports = { KINDS };
