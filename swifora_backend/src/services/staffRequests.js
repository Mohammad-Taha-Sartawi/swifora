// Sensitive actions need the owner's approval (owner, 2026-12-12).
// (Any other permission a staff member lacks: services/permissionRequests.js;
// its requests are listed, decided and withdrawn here too.)
//
// The owner does them directly. A staff member asks first: the dashboard
// sends a request with the reason (POST /admin/staff-requests); the owner
// approves or rejects it under «طلبات الموظفين»; once approved, that staff
// member may do that exact action once (same kind, same driver or store,
// same amount) within APPROVAL_HOURS. Everything is in the staff activity
// log: the request, the owner's decision, and the action done with it.
const mongoose = require('mongoose');
const Admin = require('../models/Admin');
const StaffRequest = require('../models/StaffRequest');
const User = require('../models/User');
const Order = require('../models/Order');
const Store = require('../models/Store');
const CommissionAction = require('../models/CommissionAction');
const { splitCommission } = require('./commissionLedger');
const { payableOf } = require('./wholeShekels');
const { PAY_VIA_LABELS, payText, paymentExtras } = require('./paymentMethods');
const { adminCan, ruleFor } = require('./adminPermissions');
const { permissionLabel } = require('./permissionVersions');
const moneyApprovals = require('./moneyApprovals');
const { placesOfRequest, requestIsHis } = require('./routePlaces');
const {
  VIEW_HOURS,
  createViewRequest,
  forgetViewGrants,
  forgetRequestFiles,
} = require('./permissionRequests');

const APPROVAL_HOURS = 24;
const REASON_MIN = 10;
const REASON_MAX = 1000;
const NOTE_MAX = 500;

// Each kind: its name, and who may ask for it (the page it is done from).
const KINDS = Object.freeze({
  commissionReset: { label: 'تصفير عداد عمولة سائق', permission: 'commissions.view' },
  commissionPay: { label: 'تسجيل دفع مستحقات سائق بدون رمز تأكيد', permission: 'commissions.view' },
  commissionUndo: { label: 'التراجع عن دفع أو تصفير لسائق', permission: 'commissions.view' },
  driverDueAdjust: { label: 'تعديل المبلغ المستحق على سائق يدوياً', permission: 'commissions.view' },
  storeAdjust: { label: 'تعديل ما على متجر يدوياً', permission: 'storeBilling.view' },
  // The owner's choice, 2026-12-18: every money action of the team.
  insuranceCompensate: { label: 'تعويض سائق أو متجر من المنصة (التأمين)', permission: 'insurance.credit' },
  insuranceRefund: { label: 'إرجاع رصيد التأمين لزبون', permission: 'insurance.credit' },
  storePay: { label: 'تسجيل دفعة من متجر', permission: 'storeBilling.pay' },
  storeCode: { label: 'توليد رمز تأكيد دفع لمتجر', permission: 'storeBilling.code' },
  driverCode: { label: 'توليد رمز تأكيد دفع لسائق', permission: 'paymentCodes.generate' },
  driverPostpone: { label: 'تأجيل تجميد سائق', permission: 'commissions.view' },
  storePostpone: { label: 'تأجيل تجميد متجر', permission: 'storeBilling.view' },
  // The free month waives the platform's money (the owner, 2026-12-19).
  driverFreeMonth: { label: 'تعديل الشهر المجاني لسائق', permission: 'drivers.view' },
  storeFreeMonth: { label: 'تعديل الشهر المجاني لمتجر', permission: 'stores.view' },
  driversFreeMonthAll: { label: 'تعديل الشهر المجاني لكل السائقين', permission: 'drivers.view' },
  storesFreeMonthAll: { label: 'تعديل الشهر المجاني لكل المتاجر', permission: 'stores.view' },
  // The email opens the account (sign-in and password reset): the owner
  // approves each change (2026-12-23; services/accountEmailChange.js).
  customerEmail: { label: 'تغيير إيميل حساب زبون', permission: 'users.edit' },
  driverEmail: { label: 'تغيير إيميل حساب سائق', permission: 'drivers.edit' },
  storeEmail: { label: 'تغيير إيميل حساب متجر', permission: 'stores.edit' },
  // Money comes back with the order (services/orderUndo.js).
  orderUndo: { label: 'ترجيع طلب انلغى أو اكتمل بالغلط', permission: 'orders.undo' },
  storeOrderUndo: { label: 'ترجيع طلب متجر انلغى أو اكتمل بالغلط', permission: 'orders.undo' },
  // Undoing a store's payment, one order's commission, money given back.
  ...moneyApprovals.KINDS,
});

/** The end of the order [id] that an undo would take back, and what it does. Late require: it loads the order flow. */
async function endToUndo(kind, id) {
  if (!validId(String(id || ''))) throw new StaffRequestError(404, 'الطلب غير موجود');
  const { undoPlan } = require('./orderUndo');
  const plan = await undoPlan({ kind: kind === 'orderUndo' ? 'order' : 'storeOrder', id })
    .catch((error) => { throw error.status ? new StaffRequestError(error.status, error.message) : error; });
  // The approval is for this end, and for what the owner read would happen.
  return { plan, mode: plan.undone, actionId: plan.key };
}

/** { mode, days } of a free-month change, as the route reads it. */
function freeMonthChange(input, { all = false } = {}) {
  const change = require('./freeMonth').changeInput(input || {});
  if (change.error) throw new StaffRequestError(400, change.error);
  if (all && change.mode === 'shorten') throw new StaffRequestError(400, require('./freeMonth').ALL_MODES_ERROR);
  return change;
}

function freeMonthWhat({ mode, days }) {
  if (mode === 'end') return 'إنهاء الشهر المجاني اليوم';
  return `${mode === 'shorten' ? 'تقصير' : 'تمديد'} الشهر المجاني ${days} يوم`;
}

async function findStore(id) {
  if (!validId(String(id || ''))) throw new StaffRequestError(404, 'المتجر غير موجود');
  const store = await Store.findById(id).select('name').lean();
  if (!store) throw new StaffRequestError(404, 'المتجر غير موجود');
  return store;
}

/** What a payment of [due] takes: its whole shekels (services/wholeShekels.js). */
const fullPayment = (due) => payableOf(due) || round2(due);

/**
 * What else a store payment or code says: the days a late store gets for
 * the rest of a part payment (null when there are none), and its note.
 */
async function storePaymentTerms(storeId, { partial, graceDays, note }) {
  const days = partial && await isLateStore(storeId) ? Number(graceDays) || null : null;
  return { graceDays: days, note: cleanText(note, 300) };
}

/** How a payment recorded by hand came: { payVia, note }, as the route reads them. */
function payExtras(input) {
  const extras = paymentExtras(input);
  if (extras.error) throw new StaffRequestError(400, extras.error);
  return extras;
}

/**
 * A driver's payment recorded by hand, as the route would take it: all that
 * is due, or a part (services/commissionBilling.js paymentRequest).
 */
function driverPayment(driver, due, { kind, amount, graceDays }) {
  if (kind !== 'partial') return { payKind: 'full', amount: Number(amount) > 0 ? round2(amount) : fullPayment(due), graceDays: null };
  const { billingStage, paymentRequest } = require('./commissionBilling');
  const wanted = paymentRequest({ kind, amount, graceDays }, due, billingStage(driver));
  if (!wanted.ok) throw new StaffRequestError(wanted.status, wanted.error);
  return { payKind: wanted.kind, amount: wanted.amount, graceDays: wanted.graceDays };
}

/** { mode, days } of «أجّل التجميد», as the route reads it. */
function postponement(input) {
  const change = require('./freezePostponement').postponeInput(input || {});
  if (change.error) throw new StaffRequestError(400, change.error);
  return change;
}

/** A store payment or code: what is owed now ('full'), or [amount]. */
async function storeAmount(store, input) {
  if (input.payKind === 'partial') {
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new StaffRequestError(400, 'اكتب المبلغ.');
    return round2(amount);
  }
  const owed = await require('./storeBilling').balanceOf(store._id);
  if (!(owed > 0)) throw new StaffRequestError(400, 'لا توجد مستحقات على هذا المتجر الآن.');
  return fullPayment(owed);
}

// Any other permission the account lacks (services/permissionRequests.js).
const GENERIC_KINDS = Object.freeze({
  action: { label: 'إجراء ليس من صلاحياته' },
  view: { label: 'عرض ما ليس من صلاحياته' },
});

const STATUS_LABELS = Object.freeze({
  pending: 'بانتظار قرار المدير',
  approved: 'موافَق عليه — لم يُنفَّذ بعد',
  using: 'قيد التنفيذ',
  used: 'موافَق عليه ونُفِّذ',
  failed: 'موافَق عليه لكن تعذّر تنفيذه',
  rejected: 'مرفوض',
  cancelled: 'ألغاه الموظف',
  expired: 'موافَق عليه وانتهت مدته دون تنفيذ',
});

// A view approval is not "done": it lets the staff member see, for a while.
const VIEW_STATUS_LABELS = Object.freeze({
  approved: 'موافَق عليه — يستطيع العرض',
  expired: 'موافَق عليه وانتهت مدة العرض',
});

class StaffRequestError extends Error {
  constructor(status, message, code = 'STAFF_REQUEST_INVALID') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const round2 = (value) => Math.round(Number(value) * 100) / 100;
const money = (value) => `${round2(value).toFixed(2)} ₪`;
const validId = (value) => typeof value === 'string' && mongoose.isValidObjectId(value) && /^[a-f0-9]{24}$/i.test(value);
const cleanText = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function driverLabel(driver) {
  const name = driver.fullName || driver.name || 'سائق';
  return driver.publicId ? `${name} (ID ${driver.publicId})` : name;
}

async function findDriver(id) {
  if (!validId(String(id))) throw new StaffRequestError(404, 'السائق غير موجود');
  const driver = await User.findOne({ _id: id, role: 'provider' });
  if (!driver) throw new StaffRequestError(404, 'السائق غير موجود');
  return driver;
}

/** What the driver owes now, as the commissions page counts it. */
async function driverDue(driver) {
  const orders = await Order.find({
    providerId: driver._id,
    status: { $in: ['accepted', 'fulfilling', 'completed'] },
  }).select('platformCommission acceptedAt commissionBookedAt completedAt createdAt').lean();
  return round2(splitCommission(orders, driver).unpaid);
}

/** Whether the store was told to pay and has not (notified or frozen). */
async function isLateStore(storeId) {
  const store = await Store.findById(storeId).select('billing').lean();
  return ['grace', 'frozen'].includes(require('./storeBilling').billingStage(store));
}

/** A new email for a customer's, a driver's or a store's account. */
async function describeEmailChange(kind, input) {
  const { normalizeMobileEmail, isValidMobileEmail } = require('../security/mobileEmail');
  const store = kind === 'storeEmail' && validId(String(input.targetId || ''))
    ? await Store.findById(input.targetId).select('name userId').lean()
    : null;
  const id = kind === 'storeEmail' ? store?.userId : input.targetId;
  const role = { customerEmail: 'customer', driverEmail: 'provider', storeEmail: 'store' }[kind];
  const user = validId(String(id || ''))
    ? await User.findOne({ _id: id, role }).select('fullName name publicId email').lean()
    : null;
  if (!user) throw new StaffRequestError(404, 'الحساب غير موجود');
  const to = normalizeMobileEmail(input.to);
  if (!isValidMobileEmail(to)) throw new StaffRequestError(400, 'اكتب الإيميل الجديد كامل.');
  if (to === user.email) throw new StaffRequestError(400, 'هذا هو إيميل الحساب الآن.');
  const label = store?.name || (user.publicId ? `${user.fullName || user.name || ''} (ID ${user.publicId})` : user.fullName || '');
  const targetKind = { customerEmail: 'customer', driverEmail: 'driver', storeEmail: 'store' }[kind];
  return {
    target: { kind: targetKind, id: store?._id || user._id, label },
    details: { from: user.email || '', to },
    summary: `${KINDS[kind].label} ${label}: من ${user.email || 'بدون إيميل'} إلى ${to}. الإيميل الجديد هو اللي بيفوت على الحساب.`,
  };
}

// What services/moneyApprovals.js needs of this file.
const HELPERS = Object.freeze({
  cleanText,
  driverLabel,
  fail: (status, message) => new StaffRequestError(status, message),
  findStore,
  money,
  objectId(id, message) {
    if (!validId(String(id || ''))) throw new StaffRequestError(404, message);
    return new mongoose.Types.ObjectId(id);
  },
  validId,
});

/**
 * { target, details, summary } of a request, counted by the server (never
 * the amounts the page sent, except the new amount a person typed).
 */
async function describe(kind, input = {}) {
  if (moneyApprovals.KINDS[kind]) return moneyApprovals.KINDS[kind].describe(input, HELPERS);
  if (kind === 'commissionPay' && input.payKind === 'partial') {
    const driver = await findDriver(input.targetId);
    const pay = driverPayment(driver, await driverDue(driver), { ...input, kind: 'partial' });
    const extras = payExtras(input);
    const label = driverLabel(driver);
    const how = payText(extras);
    return {
      target: { kind: 'driver', id: driver._id, label },
      details: { ...pay, ...extras },
      summary: `تسجيل أن السائق ${label} دفع دفعة ${money(pay.amount)}${pay.graceDays ? ` ومعه ${pay.graceDays} يوم يدفع الباقي` : ''}${how ? ` (${how})` : ''} بدون رمز تأكيد، وإصدار فاتورة بالمبلغ.`,
    };
  }
  if (kind === 'driverPostpone' || kind === 'storePostpone') {
    const change = postponement(input);
    const store = kind === 'storePostpone';
    const account = store ? await findStore(input.targetId) : await findDriver(input.targetId);
    const label = store ? (account.name || 'متجر') : driverLabel(account);
    const who = `${store ? 'المتجر' : 'السائق'} ${label}`;
    return {
      target: { kind: store ? 'store' : 'driver', id: account._id, label },
      details: change,
      summary: change.mode === 'cancel' ? `إلغاء تأجيل تجميد ${who}.` : `تأجيل تجميد ${who} ${change.days} يوم من يوم التنفيذ.`,
    };
  }
  if (kind === 'commissionReset' || kind === 'commissionPay') {
    const driver = await findDriver(input.targetId);
    const due = await driverDue(driver);
    // Paying takes whole shekels; the agorot stay owed for next time.
    const amount = kind === 'commissionPay' ? fullPayment(due) : due;
    const extras = kind === 'commissionPay' ? { payKind: 'full', ...payExtras(input) } : {};
    const how = payText(extras);
    if (due <= 0) throw new StaffRequestError(400, 'لا توجد مستحقات على هذا السائق الآن.');
    const label = driverLabel(driver);
    return {
      target: { kind: 'driver', id: driver._id, label },
      details: { amount, ...extras },
      summary: kind === 'commissionReset'
        ? `تصفير عداد السائق ${label}: إعفاؤه من ${money(amount)} عمولة مستحقة للمنصة (تُرجع له ولا تُحسب دخلاً للمنصة).`
        : `تسجيل أن السائق ${label} دفع ${money(amount)} (${amount === due ? 'كل مستحقاته' : `من ${money(due)}، والباقي للمرة الجاية`})${how ? ` (${how})` : ''} بدون رمز تأكيد، وإصدار فاتورة بالمبلغ.`,
    };
  }
  if (kind === 'commissionUndo') {
    const actionId = String(input.actionId || '');
    if (!validId(actionId)) throw new StaffRequestError(404, 'العملية غير موجودة');
    const action = await CommissionAction.findById(actionId).lean();
    if (!action || action.undoneAt) throw new StaffRequestError(404, 'العملية غير موجودة أو تم التراجع عنها.');
    const driver = await findDriver(String(action.driverId));
    const label = driverLabel(driver);
    const what = action.type === 'payment' ? 'دفع' : 'تصفير';
    return {
      target: { kind: 'driver', id: driver._id, label },
      details: { actionId, actionType: action.type, amount: round2(action.amount || 0), actionAt: action.at },
      summary: `التراجع عن ${what} ${money(action.amount || 0)} للسائق ${label}، فيرجع المبلغ مستحقاً عليه كما كان.`,
    };
  }
  if (kind === 'orderUndo' || kind === 'storeOrderUndo') {
    const { plan, mode, actionId } = await endToUndo(kind, input.targetId);
    const label = `#${String(input.targetId).slice(-8).toUpperCase()}`;
    return {
      target: { kind: kind === 'orderUndo' ? 'order' : 'storeOrder', id: new mongoose.Types.ObjectId(String(input.targetId)), label },
      details: { mode, actionId },
      summary: `ترجيع الطلب ${label} بعد ما ${mode === 'completed' ? 'اكتمل' : 'انلغى'}. ${plan.notes.join(' ')}`,
    };
  }
  if (kind === 'driverDueAdjust') {
    const driver = await findDriver(input.targetId);
    const to = Number(input.to);
    if (!Number.isFinite(to) || to < 0) throw new StaffRequestError(400, 'اكتب المبلغ المستحق الجديد (رقم غير سالب).');
    const from = await driverDue(driver);
    if (round2(to) === from) throw new StaffRequestError(400, 'المبلغ الجديد هو نفس المبلغ المستحق الآن.');
    const label = driverLabel(driver);
    return {
      target: { kind: 'driver', id: driver._id, label },
      details: { from, to: round2(to) },
      summary: `تعديل المبلغ المستحق على السائق ${label} يدوياً من ${money(from)} إلى ${money(to)} (${to > from ? 'زيادة' : 'خصم'} ${money(Math.abs(to - from))}).`,
    };
  }
  if (kind === 'storeAdjust') {
    if (!validId(String(input.targetId || ''))) throw new StaffRequestError(404, 'المتجر غير موجود');
    const store = await Store.findById(input.targetId).select('name').lean();
    if (!store) throw new StaffRequestError(404, 'المتجر غير موجود');
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || round2(amount) === 0) {
      throw new StaffRequestError(400, 'اكتب المبلغ (موجب يزيد المستحق، سالب ينقصه).');
    }
    const note = cleanText(input.note, 300);
    const label = store.name || 'متجر';
    return {
      target: { kind: 'store', id: store._id, label },
      details: { amount: round2(amount), note },
      summary: `${amount > 0 ? 'زيادة' : 'خصم'} ${money(Math.abs(amount))} على ما على المتجر ${label}${note ? ` (ملاحظة التعديل: ${note})` : ''}.`,
    };
  }
  if (kind === 'insuranceCompensate') {
    if (!validId(String(input.targetId || ''))) throw new StaffRequestError(404, 'الحساب غير موجود');
    const user = await User.findOne({ _id: input.targetId, role: { $in: ['provider', 'store'] } }).select('fullName publicId role').lean();
    if (!user) throw new StaffRequestError(404, 'التعويض لسائق أو متجر بس.');
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new StaffRequestError(400, 'اكتب المبلغ.');
    const note = cleanText(input.note, 300);
    const label = driverLabel(user);
    return {
      target: { kind: user.role === 'store' ? 'store' : 'driver', id: user._id, label },
      details: { amount: round2(amount), note },
      summary: `تعويض ${label} بـ${money(amount)} من المنصة (ينزل عن اللي عليه للمنصة)${note ? ` — السبب: ${note}` : ''}.`,
    };
  }
  if (kind === 'insuranceRefund') {
    if (!validId(String(input.targetId || ''))) throw new StaffRequestError(404, 'الزبون غير موجود');
    const user = await User.findOne({ _id: input.targetId, role: 'customer' }).select('fullName publicId').lean();
    if (!user) throw new StaffRequestError(404, 'الزبون غير موجود');
    const amount = await require('./insurance').settledBalance(user._id);
    if (!(amount > 0)) throw new StaffRequestError(400, 'لا يوجد رصيد لإرجاعه.');
    const label = driverLabel(user);
    return {
      target: { kind: 'customer', id: user._id, label },
      details: { amount: round2(amount) },
      summary: `إرجاع رصيد التأمين للزبون ${label}: ${money(amount)}.`,
    };
  }
  if (kind === 'storePay' || kind === 'storeCode') {
    const store = await findStore(input.targetId);
    const amount = await storeAmount(store, input);
    const label = store.name || 'متجر';
    const what = input.payKind === 'partial' ? `دفعة ${money(amount)}` : `كل المستحق (${money(amount)})`;
    const terms = await storePaymentTerms(store._id, {
      partial: input.payKind === 'partial', graceDays: input.graceDays, note: input.note,
    });
    // A late store's part payment gives it days for the rest: the owner
    // sees how many before approving.
    if (input.payKind === 'partial' && terms.graceDays === null
      && await isLateStore(store._id)) {
      throw new StaffRequestError(400, 'المتجر متأخر بالدفع: اكتب كم يوم معه يدفع الباقي، وبعدها ابعث الطلب.');
    }
    // A payment also says how the money came (a code has nothing to say yet).
    const { payVia } = kind === 'storePay' ? payExtras(input) : { payVia: '' };
    const extra = `${payVia ? ` (${PAY_VIA_LABELS[payVia]})` : ''}${terms.graceDays ? ` ومعه ${terms.graceDays} يوم يدفع الباقي` : ''}${terms.note ? ` (ملاحظة: ${terms.note})` : ''}`;
    return {
      target: { kind: 'store', id: store._id, label },
      details: { amount, ...terms, ...(kind === 'storePay' ? { payVia } : {}) },
      summary: kind === 'storePay'
        ? `تسجيل أن المتجر ${label} دفع ${what}${extra}، وإصدار فاتورة.`
        : `توليد رمز تأكيد دفع للمتجر ${label} بـ${what}${extra}.`,
    };
  }
  if (kind === 'driverCode') {
    const driver = await findDriver(input.targetId);
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new StaffRequestError(400, 'اكتب المبلغ.');
    const label = driverLabel(driver);
    return {
      target: { kind: 'driver', id: driver._id, label },
      details: { amount: round2(amount) },
      summary: `توليد رمز تأكيد دفع للسائق ${label} بـ${money(amount)} (${input.payKind === 'partial' ? 'دفعة جزئية' : 'سداد كامل'}).`,
    };
  }
  if (kind === 'customerEmail' || kind === 'driverEmail' || kind === 'storeEmail') {
    return describeEmailChange(kind, input);
  }
  if (kind === 'driverFreeMonth' || kind === 'storeFreeMonth') {
    const change = freeMonthChange(input);
    const store = kind === 'storeFreeMonth';
    const account = store ? await findStore(input.targetId) : await findDriver(input.targetId);
    const label = store ? (account.name || 'متجر') : driverLabel(account);
    return {
      target: { kind: store ? 'store' : 'driver', id: account._id, label },
      details: change,
      summary: `${freeMonthWhat(change)} ${store ? 'للمتجر' : 'للسائق'} ${label}${change.tell ? '' : '، بدون إشعار'}.`,
    };
  }
  if (kind === 'driversFreeMonthAll' || kind === 'storesFreeMonthAll') {
    const change = freeMonthChange(input, { all: true });
    const stores = kind === 'storesFreeMonthAll';
    const label = stores ? 'كل المتاجر' : 'كل السائقين';
    return {
      target: { kind: stores ? 'stores' : 'drivers', id: null, label },
      details: change,
      summary: `${freeMonthWhat(change)} لـ${label} مرة وحدة (${change.mode === 'end' ? 'كل اللي بالشهر المجاني هلأ' : 'كل حساب من آخر يوم مجاني إله، أو من اليوم'})${change.tell ? '' : '، بدون إشعار'}.`,
    };
  }
  throw new StaffRequestError(400, 'نوع الطلب غير معروف.');
}

function present(request, now = new Date()) {
  const expired = request.status === 'approved' && request.approvedUntil && request.approvedUntil <= now;
  const status = expired ? 'expired' : request.status;
  const labels = request.kind === 'view' ? { ...STATUS_LABELS, ...VIEW_STATUS_LABELS } : STATUS_LABELS;
  return {
    id: String(request._id),
    kind: request.kind,
    kindLabel: (KINDS[request.kind] || GENERIC_KINDS[request.kind])?.label || request.kind,
    permission: request.permission || '',
    permissionLabel: permissionLabel(request.permission),
    byRule: request.byRule === true,
    result: request.result || null,
    admin: { id: String(request.adminId), name: request.adminName, email: request.adminEmail },
    target: { kind: request.target?.kind, id: String(request.target?.id || ''), label: request.target?.label || '' },
    details: request.details || {},
    summary: request.summary,
    reason: request.reason,
    status,
    statusLabel: labels[status] || status,
    createdAt: request.createdAt,
    decidedByName: request.decidedByName,
    decidedAt: request.decidedAt,
    decisionNote: request.decisionNote,
    approvedUntil: request.approvedUntil,
    usedAt: request.usedAt,
  };
}

/** A staff member asks the owner. The same open request is not sent twice. */
async function createRequest(admin, input = {}) {
  if (!admin || admin.isOwner) throw new StaffRequestError(400, 'المدير ينفّذ هذا الإجراء مباشرة بدون طلب.');
  const kind = String(input.kind || '');
  // Seeing a page or a list the account has no permission for.
  if (kind === 'view') {
    const { request, existing, error, status } = await createViewRequest(admin, input);
    if (error) throw new StaffRequestError(status || 400, error);
    return { request, existing };
  }
  if (!KINDS[kind]) throw new StaffRequestError(400, 'نوع الطلب غير معروف.');
  if (!adminCan(admin, KINDS[kind].permission)) {
    throw new StaffRequestError(403, 'أنت غير مخوّل للقيام بهذا الإجراء.', 'ADMIN_PERMISSION_DENIED');
  }
  const reason = cleanText(input.reason, REASON_MAX + 1);
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) {
    throw new StaffRequestError(400, `اكتب للمدير لماذا تحتاج هذا الإجراء بالتفصيل (من ${REASON_MIN} إلى ${REASON_MAX} حرف).`, 'REASON_REQUIRED');
  }
  const { target, details, summary } = await describe(kind, input);
  const open = await StaffRequest.findOne({
    adminId: admin.id, kind, 'target.id': target.id, status: 'pending',
  }).sort({ createdAt: -1 });
  if (open && JSON.stringify(open.details) === JSON.stringify(details)) {
    return { request: open, existing: true };
  }
  const request = await StaffRequest.create({
    adminId: admin.id,
    adminName: admin.fullName || '',
    adminEmail: admin.email || '',
    kind,
    target,
    places: await placesOfRequest({ kind, target }),
    details,
    summary,
    reason,
  });
  return { request, existing: false };
}

/** The owner approves or rejects a pending request. */
async function decideRequest(owner, id, { approve, note } = {}, now = new Date()) {
  if (!owner?.isOwner) throw new StaffRequestError(403, 'قبول طلبات الموظفين أو رفضها للمدير فقط.', 'ADMIN_PERMISSION_DENIED');
  if (!validId(String(id))) throw new StaffRequestError(404, 'الطلب غير موجود');
  const pending = await StaffRequest.findOne({ _id: id, status: 'pending' }).select('kind').lean();
  const hours = (count) => new Date(now.getTime() + count * 60 * 60 * 1000);
  let decision = { status: 'rejected', 'call.body': '' };
  if (approve === true) {
    if (pending?.kind === 'view') decision = { status: 'approved', approvedUntil: hours(VIEW_HOURS) };
    else if (pending?.kind === 'action') {
      // Run now, by the route (services/staffRequestRunner.js), with the
      // files kept with it.
      decision = { status: 'using', approvedUntil: null };
    } else decision = { status: 'approved', approvedUntil: hours(APPROVAL_HOURS) };
  }
  const updated = await StaffRequest.findOneAndUpdate(
    { _id: id, status: 'pending', kind: pending?.kind },
    {
      $set: {
        ...decision,
        decidedBy: owner.id,
        decidedByName: owner.fullName || 'المدير',
        decidedAt: now,
        decisionNote: cleanText(note, NOTE_MAX),
      },
    },
    { returnDocument: 'after' },
  );
  if (!updated) {
    const exists = await StaffRequest.exists({ _id: id });
    throw new StaffRequestError(exists ? 409 : 404, exists ? 'تم البتّ في هذا الطلب من قبل.' : 'الطلب غير موجود');
  }
  if (updated.kind === 'view') forgetViewGrants(updated.adminId);
  if (updated.status === 'rejected') await forgetRequestFiles(updated._id);
  return updated;
}

/** An approved action after it ran: done, or what went wrong. */
async function finishAction(request, result, now = new Date()) {
  const ok = result?.ok === true;
  const saved = await StaffRequest.findOneAndUpdate(
    { _id: request._id, status: 'using' },
    {
      $set: {
        status: ok ? 'used' : 'failed',
        usedAt: ok ? now : null,
        'call.body': '',
        // An account it added: what was asked goes with it (services/staffRequestPurge.js).
        ...(result?.made ? { 'target.kind': result.made.kind, 'target.id': result.made.id } : {}),
        result: {
          ok,
          statusCode: Number(result?.statusCode) || 0,
          message: cleanText(String(result?.message || ''), 500),
        },
      },
    },
    { returnDocument: 'after' },
  );
  await forgetRequestFiles(request._id);
  return saved || request;
}

/** The staff member withdraws their own request before a decision. */
async function cancelRequest(admin, id) {
  if (!validId(String(id))) throw new StaffRequestError(404, 'الطلب غير موجود');
  const updated = await StaffRequest.findOneAndUpdate(
    { _id: id, adminId: admin.id, status: 'pending' },
    { $set: { status: 'cancelled', 'call.body': '' } },
    { returnDocument: 'after' },
  );
  if (!updated) throw new StaffRequestError(409, 'لا يمكن إلغاء هذا الطلب (تم البتّ فيه أو ليس لك).');
  await forgetRequestFiles(updated._id);
  return updated;
}

/**
 * Takes this staff member's approval for exactly this action:
 * { grant } or { message } (no approval, or one for something else).
 * [match]: { targetId, actionId, amount, to, mode, days, tell, graceDays, note,
 * payKind, payVia, payNote } as the action is now.
 */
async function claimApproval(admin, kind, match, now = new Date()) {
  const filter = {
    adminId: admin.id,
    kind,
    status: 'approved',
    approvedUntil: { $gt: now },
  };
  if (match.targetId) filter['target.id'] = match.targetId;
  if (match.actionId) filter['details.actionId'] = String(match.actionId);
  if (match.amount !== undefined) filter['details.amount'] = round2(match.amount);
  if (match.to !== undefined) filter['details.to'] = typeof match.to === 'string' ? match.to : round2(match.to);
  // (null and '' also match a request from before they were kept.)
  if (match.graceDays !== undefined) filter['details.graceDays'] = match.graceDays;
  if (match.note !== undefined) filter['details.note'] = match.note === '' ? { $in: ['', null] } : match.note;
  if (match.mode !== undefined) filter['details.mode'] = match.mode;
  if (match.days !== undefined) filter['details.days'] = match.days;
  // (An approval from before the choice was for the notice too.)
  if (match.tell !== undefined) filter['details.tell'] = match.tell ? { $ne: false } : false;
  // An approval from before these were kept said nothing about them: it
  // still stands for the full payment it was given for.
  if (match.payKind !== undefined) filter['details.payKind'] = match.payKind === 'full' ? { $in: ['full', null] } : match.payKind;
  if (match.payVia !== undefined) filter['details.payVia'] = { $in: [match.payVia, null] };
  if (match.payNote !== undefined) filter['details.note'] = { $in: [match.payNote, null] };
  const grant = await StaffRequest.findOneAndUpdate(
    filter,
    { $set: { status: 'using' } },
    { sort: { decidedAt: 1 }, returnDocument: 'after' },
  );
  if (grant) return { grant };
  // An approval for the same driver or store, but not this exact action.
  const other = await StaffRequest.findOne({
    adminId: admin.id,
    kind,
    status: 'approved',
    approvedUntil: { $gt: now },
    ...(match.targetId ? { 'target.id': match.targetId } : {}),
  }).lean();
  if (other) {
    return {
      message: `موافقة المدير كانت على: ${other.summary} وما تحاول تنفيذه الآن مختلف (تغيّر المبلغ أو الأيام أو الإشعار أو الملاحظة أو العملية). اطلب موافقة جديدة.`,
    };
  }
  return { message: '' };
}

/** After the action: used once it worked, otherwise it may be tried again. */
async function finishApproval(grant, ok, now = new Date()) {
  await StaffRequest.updateOne(
    { _id: grant._id, status: 'using' },
    ok ? { $set: { status: 'used', usedAt: now } } : { $set: { status: 'approved' } },
  );
}

const APPROVAL_REQUIRED_MESSAGE = 'هذا الإجراء حساس ويحتاج موافقة المدير. أرسل له طلباً بالسبب، وبعد موافقته تستطيع تنفيذه مرة واحدة.';

/**
 * In a route: lets the owner through; a staff member goes on only with an
 * approval for this exact action (answered 403 OWNER_APPROVAL_REQUIRED
 * otherwise). The approval is used once the response says it worked.
 * Returns false when it answered.
 */
async function requireApproval(req, res, kind, match) {
  const admin = req.adminUser;
  if (admin?.isOwner) return true;
  const { grant, message } = await claimApproval(admin, kind, match);
  if (!grant) {
    res.status(403).json({
      success: false,
      code: 'OWNER_APPROVAL_REQUIRED',
      kind,
      message: message || APPROVAL_REQUIRED_MESSAGE,
    });
    return false;
  }
  req.staffGrant = grant;
  let body = null;
  const originalJson = res.json.bind(res);
  res.json = (value) => {
    body = value;
    return originalJson(value);
  };
  res.on('finish', () => {
    const ok = res.statusCode < 400 && body?.success !== false;
    finishApproval(grant, ok).catch((error) => {
      console.error('Staff approval update failed:', String(error?.message || error).split('\n')[0]);
    });
  });
  return true;
}

/** The facts of an approval-gated route, as they are now ([params]: the rule's). */
async function matchFor(kind, req, params = req.params) {
  if (moneyApprovals.KINDS[kind]) return moneyApprovals.KINDS[kind].match(req, params, HELPERS);
  if (kind === 'commissionReset' || kind === 'commissionPay') {
    const driver = await findDriver(params.id);
    const due = await driverDue(driver);
    if (kind === 'commissionReset') return { targetId: driver._id, amount: due };
    // { amount } when the page says it (routes/adminCommissions.js).
    const { payVia, note } = payExtras(req.body);
    const { payKind, amount, graceDays } = driverPayment(driver, due, req.body || {});
    return {
      targetId: driver._id, amount, payKind, graceDays, payVia, payNote: note,
    };
  }
  if (kind === 'driverPostpone' || kind === 'storePostpone') {
    if (!validId(String(params.id || ''))) throw new StaffRequestError(404, kind === 'storePostpone' ? 'المتجر غير موجود' : 'السائق غير موجود');
    return { targetId: new mongoose.Types.ObjectId(params.id), ...postponement(req.body) };
  }
  if (kind === 'commissionUndo') {
    const action = validId(String(params.actionId || ''))
      ? await CommissionAction.findById(params.actionId).select('driverId').lean()
      : null;
    return { targetId: action?.driverId, actionId: String(params.actionId || '') };
  }
  if (kind === 'orderUndo' || kind === 'storeOrderUndo') {
    const { mode, actionId } = await endToUndo(kind, params.id);
    return { targetId: new mongoose.Types.ObjectId(String(params.id)), mode, actionId };
  }
  if (kind === 'storeAdjust') {
    if (!validId(String(params.id || ''))) throw new StaffRequestError(404, 'المتجر غير موجود');
    return {
      targetId: new mongoose.Types.ObjectId(params.id),
      amount: Number(req.body?.amount),
      note: cleanText(req.body?.note, 300),
    };
  }
  if (kind === 'insuranceCompensate' || kind === 'driverCode') {
    if (!validId(String(params.id || ''))) throw new StaffRequestError(404, 'الحساب غير موجود');
    return { targetId: new mongoose.Types.ObjectId(params.id), amount: Number(req.body?.amount) };
  }
  if (kind === 'insuranceRefund') {
    if (!validId(String(params.id || ''))) throw new StaffRequestError(404, 'الزبون غير موجود');
    const targetId = new mongoose.Types.ObjectId(params.id);
    return { targetId, amount: await require('./insurance').settledBalance(targetId) };
  }
  if (kind === 'storePay' || kind === 'storeCode') {
    const store = await findStore(params.id);
    const body = req.body || {};
    const amount = body.kind === 'partial'
      ? round2(Number(body.amount))
      : fullPayment(await require('./storeBilling').balanceOf(store._id));
    const terms = await storePaymentTerms(store._id, {
      partial: body.kind === 'partial', graceDays: body.graceDays, note: body.note,
    });
    return {
      targetId: store._id, amount, ...terms, ...(kind === 'storePay' ? { payVia: payExtras(body).payVia } : {}),
    };
  }
  if (kind === 'driverFreeMonth' || kind === 'storeFreeMonth') {
    if (!validId(String(params.id || ''))) throw new StaffRequestError(404, kind === 'storeFreeMonth' ? 'المتجر غير موجود' : 'السائق غير موجود');
    return { targetId: new mongoose.Types.ObjectId(params.id), ...freeMonthChange(req.body) };
  }
  if (kind === 'driversFreeMonthAll' || kind === 'storesFreeMonthAll') {
    return freeMonthChange(req.body, { all: true });
  }
  throw new StaffRequestError(400, 'نوع الطلب غير معروف.');
}

async function listRequests({ status = '' } = {}, now = new Date()) {
  const filter = status === 'pending' ? { status: 'pending' } : {};
  const rows = await StaffRequest.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  return rows.map((row) => present(row, now));
}

/** Whether [request] is about the work of [admin]: of who sent it, when not given. */
async function stillHis(request, admin = null) {
  const sender = admin || await Admin.findById(request.adminId).select('isOwner governorates').lean();
  const { method, path } = request.call || {};
  return requestIsHis(sender, request, path ? ruleFor(method, path) : null);
}

async function myRequests(admin, now = new Date()) {
  const rows = await StaffRequest.find({ adminId: admin.id }).sort({ createdAt: -1 }).limit(50).lean();
  const his = await Promise.all(rows.map((row) => stillHis(row, admin)));
  return rows.filter((_row, index) => his[index]).map((row) => present(row, now));
}

function pendingCount() {
  return StaffRequest.countDocuments({ status: 'pending' });
}

module.exports = {
  APPROVAL_HOURS,
  APPROVAL_REQUIRED_MESSAGE,
  GENERIC_KINDS,
  KINDS,
  REASON_MIN,
  STATUS_LABELS,
  StaffRequestError,
  cancelRequest,
  claimApproval,
  createRequest,
  decideRequest,
  describe,
  finishAction,
  finishApproval,
  listRequests,
  matchFor,
  myRequests,
  pendingCount,
  present,
  requireApproval,
  stillHis,
};
