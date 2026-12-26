// «دفعتله»: money the owner handed to a rep. «حساب المصاري» counts money when
// it moves, so the rep's share is an expense on the day it is paid, once: its
// entry there is written, and cancelled, in the same transaction.
const mongoose = require('mongoose');
const RepPayment = require('../models/RepPayment');
const { dayStart, formatDate, isoDay } = require('./displayTime');
const { amountInput, amountText, cancelRepExpense, dayInput, writeRepExpense } = require('./moneyEntries');
const { refuseClosedDays } = require('./moneyMonthLock');
const { paymentExtras } = require('./paymentMethods');
const { holdRep } = require('./repLinks');
const { readBooks, refuse, repById, shekels } = require('./reps');
const { executeTransaction } = require('./transaction');

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
const cents = (amount) => Math.round(amount * 100);
const requestIdOf = (input) => (REQUEST_ID.test(String(input.requestId || '')) ? String(input.requestId) : null);

/** Puts the money actions of a rep one after the other: a second one at the same moment waits and reads again. */
async function lockRep(id, session) {
  const rep = await holdRep(id, session);
  if (!rep) throw refuse(404, 'REP_NOT_FOUND', 'هالمندوب مش موجود.');
  return rep;
}

/** What stands between us now, in words: below zero he took more than what is his. */
const standing = (left) => (left < 0 ? `أخد زيادة ${amountText(shekels(-left))}` : `الباقي إله من الشهور اللي خلصت ${amountText(shekels(left))}`);

/** The first day of the month after [day]'s, as it is read. */
function nextMonth(day) {
  const [year, month] = day.split('-').map(Number);
  return `01/${String((month % 12) + 1).padStart(2, '0')}/${month === 12 ? year + 1 : year}`;
}

const inTransaction = (work) => executeTransaction({ startSession: () => mongoose.startSession(), work });

/** What to answer to a press sent again after its answer was lost. */
function sentBefore(stored, repId, fields) {
  const same = String(stored.repId) === String(repId) && ['amount', 'day', 'payVia', 'note'].every((field) => stored[field] === fields[field]);
  return same
    ? refuse(409, 'ALREADY_RECORDED', 'هالدفعة انسجّلت من قبل.')
    : refuse(409, 'RECORDED_DIFFERENT', `انسجّلت من قبل دفعة ${amountText(stored.amount)} بيوم ${formatDate(dayStart(stored.day))}. اللي كتبته هلأ ما انحفظ.`);
}

/**
 * Records a payment. A month is paid when it is over (the owner,
 * 2026-12-26): never more than what is left of the months before this one
 * (RepBook.due). [input].left is what the page showed of it: when it is less
 * now (another screen paid him), nothing is saved.
 */
async function payRep({ id, input = {}, admin = {}, now = new Date() }) {
  const amount = amountInput(input.amount);
  const day = dayInput(input.day, now);
  const { payVia, note, error } = paymentExtras(input);
  if (error) throw refuse(400, 'INVALID_TEXT', error);
  if (typeof input.left !== 'number' || !Number.isFinite(input.left)) throw refuse(400, 'LEFT_REQUIRED', 'حدّث الصفحة وجرّب كمان مرة.');
  await refuseClosedDays([day], 'اكتب الدفعة بتاريخ اليوم، أو افتح الشهر أول من «حساب المصاري».');
  const fields = { amount, day, payVia, note };
  const requestId = requestIdOf(input);
  const rep = await repById(id);
  const book = (await readBooks([rep])).books.get(String(rep._id));
  const today = isoDay(now);
  // Before what he took: that is read again inside.
  const earned = book.due(today) + book.paid();

  const { payment, left } = await inTransaction(async (session) => {
    await lockRep(id, session);
    const stored = requestId && await RepPayment.findOne({ requestId }).session(session).lean();
    if (stored) throw sentBefore(stored, id, fields);
    const before = await RepPayment.find({ repId: id, undoneAt: null }).select('amount').session(session).lean();
    const leftNow = earned - before.reduce((sum, row) => sum + cents(row.amount), 0);
    if (leftNow < cents(input.left)) {
      throw refuse(409, 'LEFT_CHANGED', `تغيّر حسابه، وهلأ ${standing(leftNow)}. شوفه وجرّب كمان مرة.`, { left: shekels(leftNow) });
    }
    if (cents(amount) > Math.max(leftNow, 0)) {
      throw refuse(409, 'MORE_THAN_DUE', `${standing(leftNow)}${leftNow < 0 ? ' من قبل' : ' بس'}، وإنت كاتب ${amountText(amount)}. ربح هالشهر بيندفع بعد ما يخلص، من ${nextMonth(today)}.`, { left: shekels(leftNow) });
    }
    const [created] = await RepPayment.create([{
      repId: id, ...fields, at: now, adminId: admin.adminId || null, adminName: admin.adminName || '', requestId,
    }], { session });
    await writeRepExpense(created, rep.name, { session });
    return { payment: created, left: leftNow - cents(amount) };
  });
  return {
    paymentId: String(payment._id),
    left: shekels(left),
    name: rep.name,
    message: `انسجّل إنك دفعت ${amountText(amount)} للمندوب ${rep.name} بيوم ${formatDate(dayStart(day))}. ${standing(left)}.`,
  };
}

/** Undoes a payment written by mistake: it stays, marked, and is not counted. */
async function undoPayment({ repId, paymentId, admin = {}, now = new Date() }) {
  const rep = await repById(repId);
  const before = await RepPayment.findOne({ _id: paymentId, repId }).lean();
  if (!before) throw refuse(404, 'PAYMENT_NOT_FOUND', 'هالدفعة مش موجودة.');
  await refuseClosedDays([before.day], 'عشان تتراجع عن الدفعة، افتح الشهر أول من «حساب المصاري».');
  await inTransaction(async (session) => {
    await lockRep(repId, session);
    const { modifiedCount } = await RepPayment.updateOne(
      { _id: paymentId, repId, undoneAt: null },
      { $set: { undoneAt: now, undoneByName: admin.adminName || '' } },
      { session },
    );
    if (modifiedCount !== 1) throw refuse(409, 'ALREADY_UNDONE', 'تراجعت عن هالدفعة من قبل.');
    await cancelRepExpense(paymentId, { admin, now, session });
  });
  return {
    name: rep.name,
    message: `تراجعت عن دفعة ${amountText(before.amount)} للمندوب ${rep.name} بيوم ${formatDate(dayStart(before.day))}. رجعت للباقي إله، وانلغت من المصاريف.`,
  };
}

module.exports = { inTransaction, lockRep, payRep, requestIdOf, undoPayment };
