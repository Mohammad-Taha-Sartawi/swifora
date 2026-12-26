// The expenses, withdrawals and additions the owner writes on «حساب المصاري»
// (2026-12-24). Each counts on both partners by the share, whoever paid it:
// nobody's name is asked. A new kind is one more line in KINDS.
const MoneyEntry = require('../models/MoneyEntry');
const { dayStart, formatDate, isoDay } = require('./displayTime');
const { refuseClosedDays } = require('./moneyMonthLock');
const { OrderActionError } = require('./orderEvents');
const { PAY_VIA_LABELS, paymentExtras } = require('./paymentMethods');

const FIRST_DAY = '2024-01-01';
const MAX_AMOUNT = 1000000;
const TEXT_MAX = 60;
const LIST_LIMIT = 500;
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

const KINDS = Object.freeze({
  expense: {
    sign: -1,
    label: 'مصروف',
    purposes: Object.freeze({
      server: 'السيرفر والتطبيق',
      ads: 'إعلانات',
      salaries: 'رواتب',
      transport: 'مواصلات',
      tools: 'أدوات وأجهزة',
      fees: 'رسوم وضرايب',
      other: 'غيره',
    }),
  },
  withdrawal: { sign: -1, label: 'سحب', purposes: null },
  addition: { sign: 1, label: 'زيادة', purposes: null },
});
// «دفعتله» of a rep: an expense like the others, but never typed here.
const REPS_PURPOSE = 'reps';
const REPS_LABEL = 'المندوبين';

const refuse = (status, code, message) => new OrderActionError(status, code, message);
const amountText = (amount) => `${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₪`;

/** «السيرفر والتطبيق», or the text typed for it. */
function purposeOf({ kind, purpose, purposeText }) {
  if (purpose === REPS_PURPOSE) return REPS_LABEL;
  const ready = KINDS[kind]?.purposes?.[purpose];
  return ready && purpose !== 'other' ? ready : purposeText || ready || '';
}

function amountInput(value) {
  // «1,500» arrives from the number box as "1.500": never one and a half.
  const amount = typeof value === 'string' && /^\d*\.?\d{0,2}$/.test(value.trim()) ? Number(value.trim() || NaN) : value;
  if (typeof amount !== 'number' || !(amount >= 0.01 && amount <= MAX_AMOUNT) || Math.round(amount * 100) / 100 !== amount) {
    throw refuse(400, 'INVALID_AMOUNT', 'اكتب المبلغ من 0.01 إلى 1,000,000، بدون فاصلة للألوف، ورقمين بعد النقطة بالكثير.');
  }
  return amount;
}

function dayInput(value, now) {
  const day = value === undefined || value === '' ? isoDay(now) : value;
  if (typeof day !== 'string' || !dayStart(day)) throw refuse(400, 'INVALID_DAY', 'اكتب اليوم صح: يوم/شهر/سنة، مثل 13/12/2026.');
  if (day > isoDay(now)) throw refuse(400, 'INVALID_DAY', 'هاليوم لسا ما إجا. اختر اليوم أو يوم قبله.');
  if (day < FIRST_DAY) throw refuse(400, 'INVALID_DAY', 'أقدم يوم بتقدر تكتبه 01/01/2024.');
  return day;
}

/** The amount, what it is for, how it was paid and the note, checked: all but the day. */
function amountFields(kind, input = {}) {
  const { purposes } = KINDS[kind];
  const amount = amountInput(input.amount);
  const purpose = purposes ? String(input.purpose || '') : '';
  if (purposes && !Object.hasOwn(purposes, purpose)) throw refuse(400, 'PURPOSE_REQUIRED', 'اختار لشو المصروف.');
  const free = !purposes || purpose === 'other';
  const text = free && typeof input.purposeText === 'string' ? input.purposeText.replace(/\s+/g, ' ').trim() : '';
  if (free && (text.length < 2 || text.length > TEXT_MAX)) {
    throw refuse(400, 'PURPOSE_REQUIRED', `اكتب لشو المبلغ، من حرفين إلى ${TEXT_MAX} حرف.`);
  }
  const { payVia, note, error } = paymentExtras(input);
  if (error) throw refuse(400, 'INVALID_TEXT', error);
  return { amount, purpose, purposeText: text, payVia, note };
}

/** What was typed for an entry of [kind], checked. */
function entryInput(kind, input = {}, now = new Date()) {
  return { ...amountFields(kind, input), day: dayInput(input.day, now) };
}

const about = (entry) => `${KINDS[entry.kind].label} ${amountText(entry.amount)} (${purposeOf(entry)}) بيوم ${formatDate(dayStart(entry.day))}`;

function entryView(entry) {
  return {
    id: String(entry._id),
    kind: entry.kind,
    amount: entry.amount,
    purpose: entry.purpose || '',
    purposeText: entry.purposeText || '',
    title: purposeOf(entry),
    day: entry.day,
    payVia: entry.payVia || '',
    note: entry.note || '',
    version: entry.version,
    at: entry.at,
    byName: entry.adminName || '',
    cancelledAt: entry.cancelledAt || null,
    // Written by itself: one month of «مصاريف كل شهر».
    auto: Boolean(entry.ruleId),
    // A payment to a rep: it is undone on his page, not here.
    rep: Boolean(entry.repPaymentId),
    // What it was before each edit, newest first.
    history: (entry.history || []).toReversed().map(({ at, adminName, before }) => ({
      at,
      byName: adminName || '',
      amount: before.amount,
      title: purposeOf({ kind: entry.kind, ...before }),
      day: before.day,
      payVia: before.payVia || '',
      note: before.note || '',
    })),
  };
}

const WRITE_TODAY = 'اكتبه بتاريخ اليوم، أو افتح الشهر أول.';
const LEAVE_IT = 'ما بيتغيّر إشي فيه: اكتب مبلغ جديد بتاريخ اليوم، أو افتح الشهر أول.';

async function addEntry({ input = {}, admin = {}, now = new Date() }) {
  const kind = String(input.kind || '');
  if (!Object.hasOwn(KINDS, kind)) throw refuse(400, 'INVALID_KIND', 'اختار مصروف أو سحب أو زيادة.');
  const fields = entryInput(kind, input, now);
  await refuseClosedDays([fields.day], WRITE_TODAY);
  const requestId = REQUEST_ID.test(String(input.requestId || '')) ? String(input.requestId) : null;
  let entry;
  try {
    entry = await MoneyEntry.create({
      kind, ...fields, at: now, adminId: admin.adminId || null, adminName: admin.adminName || '', requestId,
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    // Sent before and its answer lost: what is written is the first one.
    const stored = await MoneyEntry.findOne({ requestId }).lean();
    if (stored && (stored.kind !== kind || Object.keys(fields).some((field) => stored[field] !== fields[field]))) {
      throw refuse(409, 'RECORDED_DIFFERENT', `انسجّل من قبل: ${about(stored)}. اللي كتبته هلأ ما انحفظ. إذا بدك تغيّره، عدّله من القائمة.`);
    }
    throw refuse(409, 'ALREADY_RECORDED', 'هالمبلغ انسجّل من قبل.');
  }
  return { entry: entryView(entry), message: `انسجّل ${about(entry)}.` };
}

/** Why [id] was not changed: it is gone, or another screen changed it first. */
async function notChanged(id) {
  return await MoneyEntry.exists({ _id: id })
    ? refuse(409, 'ENTRY_CHANGED', 'هالمبلغ تغيّر من شاشة ثانية. هاي آخر نسخة، شوفها وجرّب كمان مرة.')
    : refuse(404, 'ENTRY_NOT_FOUND', 'هالمبلغ مش موجود.');
}

/** Refuses a change of what was paid to a rep: his balance goes with it. */
function refuseRepEntry(entry) {
  if (entry?.repPaymentId) throw refuse(409, 'REP_PAYMENT', 'هاد المبلغ اندفع لمندوب. إذا في غلط، تراجع عن الدفعة من صفحة المندوبين.');
}

/** The expense of a payment to a rep, in the payment's own transaction. */
async function writeRepExpense(payment, repName, { session }) {
  await MoneyEntry.create([{
    kind: 'expense',
    amount: payment.amount,
    purpose: REPS_PURPOSE,
    day: payment.day,
    payVia: payment.payVia,
    note: [repName, payment.note].filter(Boolean).join(' · '),
    at: payment.at,
    adminId: payment.adminId,
    adminName: payment.adminName,
    repPaymentId: payment._id,
  }], { session });
}

/** Cancels it as the payment is undone. */
async function cancelRepExpense(paymentId, { admin = {}, now, session }) {
  await MoneyEntry.updateOne(
    { repPaymentId: paymentId, cancelledAt: null },
    { $set: { cancelledAt: now, cancelledByName: admin.adminName || '' }, $inc: { version: 1 } },
    { session },
  );
}

const FIELD_NAMES = Object.freeze({
  amount: 'المبلغ', title: 'لشو', day: 'اليوم', payVia: 'كيف اندفع', note: 'الملاحظة',
});

/** What an edit changed, for the staff log: [{ field, label, from, to }]. */
function changesBetween(before, after) {
  const shown = {
    amount: (entry) => amountText(entry.amount),
    title: purposeOf,
    day: (entry) => formatDate(dayStart(entry.day)),
    payVia: (entry) => PAY_VIA_LABELS[entry.payVia] || '—',
    note: (entry) => entry.note || '—',
  };
  return Object.entries(shown)
    .map(([field, show]) => ({ field, label: FIELD_NAMES[field], from: show(before), to: show(after) }))
    .filter(({ from, to }) => from !== to);
}

async function editEntry({ id, input = {}, admin = {}, now = new Date() }) {
  const before = await MoneyEntry.findById(id).lean();
  refuseRepEntry(before);
  if (!before || before.version !== input.version || before.cancelledAt) throw await notChanged(id);
  await refuseClosedDays([before.day], LEAVE_IT);
  const fields = entryInput(before.kind, input, now);
  await refuseClosedDays([fields.day], WRITE_TODAY);
  const changes = changesBetween(before, { kind: before.kind, ...fields });
  if (changes.length === 0) return { entry: entryView(before), changes, message: 'ما تغيّر إشي.' };
  const was = Object.fromEntries(Object.keys(fields).map((field) => [field, before[field]]));
  const entry = await MoneyEntry.findOneAndUpdate(
    { _id: id, version: before.version, cancelledAt: null },
    {
      $set: fields,
      $inc: { version: 1 },
      $push: { history: { at: now, adminId: admin.adminId || null, adminName: admin.adminName || '', before: was } },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!entry) throw await notChanged(id);
  return {
    entry: entryView(entry),
    changes,
    message: `تعدّل ${about(before)}: ${changes.map(({ label, from, to }) => `${label} من «${from}» إلى «${to}»`).join('، ')}.`,
  };
}

/** Cancels an entry, or puts it back ([cancelled]: what it becomes). */
async function setCancelled({ id, version, cancelled, admin = {}, now = new Date() }) {
  if (!Number.isInteger(version)) throw refuse(400, 'VERSION_REQUIRED', 'حدّث الصفحة وجرّب كمان مرة.');
  const before = await MoneyEntry.findById(id).select('day repPaymentId').lean();
  refuseRepEntry(before);
  if (before) await refuseClosedDays([before.day], LEAVE_IT);
  const entry = await MoneyEntry.findOneAndUpdate(
    { _id: id, version, cancelledAt: cancelled ? null : { $ne: null } },
    {
      $set: { cancelledAt: cancelled ? now : null, cancelledByName: cancelled ? admin.adminName || '' : '' },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' },
  ).lean();
  if (!entry) throw await notChanged(id);
  return { entry: entryView(entry), message: cancelled ? `انلغى ${about(entry)}، وما عاد ينحسب.` : `رجع ${about(entry)}، وصار ينحسب.` };
}

const within = ({ fromDay, toDay }) => ({ day: { ...(fromDay ? { $gte: fromDay } : {}), $lte: toDay } });

/** Everything that counts: [{ kind, day, amount }]. */
function countedEntries() {
  return MoneyEntry.find({ cancelledAt: null }).select('kind day amount').lean();
}

/** The entries of the days of [range], the newest first, cancelled ones too; [all]: without the page's limit. */
async function listEntries(range, { all = false } = {}) {
  const [rows, total] = await Promise.all([
    MoneyEntry.find(within(range)).sort({ day: -1, at: -1, _id: -1 }).limit(all ? 0 : LIST_LIMIT).lean(),
    MoneyEntry.countDocuments(within(range)),
  ]);
  return { entries: rows.map(entryView), total };
}

module.exports = {
  KINDS,
  LIST_LIMIT,
  about,
  addEntry,
  amountFields,
  amountInput,
  amountText,
  cancelRepExpense,
  changesBetween,
  countedEntries,
  dayInput,
  editEntry,
  entryInput,
  listEntries,
  purposeOf,
  setCancelled,
  writeRepExpense,
};
