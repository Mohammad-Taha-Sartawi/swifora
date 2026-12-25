// «مصاريف كل شهر» on «حساب المصاري» (the owner, 2026-12-25): an expense
// ticked «بيتكرر كل شهر» is written by itself once a month, on its day (the
// 31st of a shorter month is its last day). The server's sweep writes what is
// due (src/index.js); after a stop it writes what was missed, on its own days.
// One entry per rule and month, whoever writes it: the unique index of
// models/MoneyEntry.js. Nothing for the months before the rule was made, and
// nothing into a closed month.
const MoneyEntry = require('../models/MoneyEntry');
const MoneyRule = require('../models/MoneyRule');
const { dayIn, monthOf, monthsBetween, nextMonth } = require('./calendarMonth');
const { dayStart, formatDate, isoDay } = require('./displayTime');
const {
  addEntry, amountFields, amountText, changesBetween, purposeOf,
} = require('./moneyEntries');
const { readMonths } = require('./moneyMonthLock');
const { OrderActionError } = require('./orderEvents');

const refuse = (status, code, message) => new OrderActionError(status, code, message);
const dateText = (day) => formatDate(dayStart(day));
const titleOf = (rule) => purposeOf({ ...rule, kind: 'expense' });
const about = (rule) => `مصروف كل شهر ${amountText(rule.amount)} (${titleOf(rule)}) بيوم ${rule.dayOfMonth}`;
const keyOf = (ruleId, month) => `${ruleId}|${month}`;

async function writtenKeys(rules) {
  const rows = await MoneyEntry.find({ ruleId: { $in: rules.map((rule) => rule._id) } }).select('ruleId ruleMonth').lean();
  return new Set(rows.map((row) => keyOf(row.ruleId, row.ruleMonth)));
}

/** Writes every entry that is due by [now], of all the rules or of [ruleId]. Returns their days. */
async function writeDueEntries({ now = new Date(), ruleId = null } = {}) {
  const rules = await MoneyRule.find({ stoppedAt: null, ...(ruleId ? { _id: ruleId } : {}) }).lean();
  if (rules.length === 0) return [];
  const { through } = await readMonths();
  const written = await writtenKeys(rules);
  const today = isoDay(now);
  const days = [];
  for (const rule of rules) {
    for (const month of monthsBetween(rule.fromMonth, monthOf(today))) {
      const day = dayIn(month, rule.dayOfMonth);
      if (month <= through || day > today || written.has(keyOf(rule._id, month))) continue;
      const { amount, purpose, purposeText, payVia, note } = rule;
      try {
        await MoneyEntry.create({
          kind: 'expense', amount, purpose, purposeText, payVia, note, day, at: now, ruleId: rule._id, ruleMonth: month,
        });
        days.push(day);
      } catch (error) {
        // Another server process wrote it first.
        if (error?.code !== 11000) throw error;
      }
    }
  }
  return days;
}

/** The day of the next entry [rule] writes by itself. */
function nextDay(rule, written, through, today) {
  let month = monthOf(today) > rule.fromMonth ? monthOf(today) : rule.fromMonth;
  while (month <= through || written.has(keyOf(rule._id, month))) month = nextMonth(month);
  return dayIn(month, rule.dayOfMonth);
}

/** The rules still running, the oldest first. */
async function listRules(now = new Date()) {
  const rules = await MoneyRule.find({ stoppedAt: null }).sort({ at: 1, _id: 1 }).lean();
  if (rules.length === 0) return [];
  const [{ through }, written] = await Promise.all([readMonths(), writtenKeys(rules)]);
  return rules.map((rule) => ({
    id: String(rule._id),
    amount: rule.amount,
    purpose: rule.purpose || '',
    purposeText: rule.purposeText || '',
    title: titleOf(rule),
    payVia: rule.payVia || '',
    note: rule.note || '',
    dayOfMonth: rule.dayOfMonth,
    nextDay: nextDay(rule, written, through, isoDay(now)),
    version: rule.version,
  }));
}

/** The rule of the expense [entry], made once: its _id is the entry's. */
async function makeRule(entry, admin, now) {
  const [made, own] = [monthOf(isoDay(now)), monthOf(entry.day)];
  const { amount, purpose, purposeText, payVia, note } = entry;
  try {
    await MoneyRule.create({
      _id: entry._id || entry.id,
      amount, purpose, purposeText, payVia, note,
      dayOfMonth: Number(entry.day.slice(8)),
      fromMonth: own === made ? nextMonth(made) : made,
      at: now,
      adminId: admin.adminId || null,
      adminName: admin.adminName || '',
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
}

const alsoWritten = (days) => (days.length === 0 ? '' : ` وانكتب لحاله يوم ${days.map(dateText).join(' ويوم ')}.`);
const nextText = async (id, now) => {
  const rule = (await listRules(now)).find((row) => row.id === String(id));
  return rule ? ` المرة الجاية ${dateText(rule.nextDay)}.` : '';
};

/**
 * What is said to a press sent again after its answer was lost: the entry is
 * there, and it may repeat though the tick was taken off since.
 */
async function sentBefore(error, { input, monthly, admin, now }) {
  const stored = await MoneyEntry.findOne({ requestId: String(input.requestId) }).lean();
  if (!stored) return error;
  // The rule may have been cut off.
  if (monthly && error.code === 'ALREADY_RECORDED') await makeRule(stored, admin, stored.at);
  const running = (await listRules(now)).some((rule) => rule.id === String(stored._id));
  return running
    ? refuse(409, error.code, `${error.message} وبيتكرر كل شهر. إذا ما بدك ياه يتكرر، وقّفه من «مصاريف كل شهر».`)
    : error;
}

/**
 * «سجّل مصروف»، «سجّل سحب»، «زيد مصاري». An expense ticked «بيتكرر كل شهر»:
 * this one now, and the next ones by themselves.
 */
async function recordEntry({ input = {}, admin = {}, now = new Date() }) {
  const monthly = input.monthly === true && input.kind === 'expense';
  let done;
  try {
    done = await addEntry({ input, admin, now });
  } catch (error) {
    if (!['ALREADY_RECORDED', 'RECORDED_DIFFERENT'].includes(error?.code)) throw error;
    throw await sentBefore(error, { input, monthly, admin, now });
  }
  if (!monthly) return done;
  await makeRule(done.entry, admin, now);
  const days = await writeDueEntries({ now, ruleId: done.entry.id });
  return { ...done, message: `${done.message} وبيتكرر لحاله كل شهر.${alsoWritten(days)}${await nextText(done.entry.id, now)}` };
}

function dayOfMonthInput(value) {
  const day = typeof value === 'string' && /^\d{1,2}$/.test(value.trim()) ? Number(value) : value;
  if (!Number.isInteger(day) || day < 1 || day > 31) throw refuse(400, 'INVALID_DAY', 'اكتب يوم الشهر من 1 إلى 31.');
  return day;
}

/** The running rule [id] at [version], with everything due by now written as it was. */
async function ruleToChange(id, version, now) {
  const rule = await MoneyRule.findById(id).lean();
  if (!rule) throw refuse(404, 'RULE_NOT_FOUND', 'هالمصروف مش موجود.');
  if (rule.stoppedAt) throw refuse(409, 'RULE_STOPPED', 'هالمصروف وقف من قبل، وما عاد يتكرر.');
  if (rule.version !== version) throw changedElsewhere();
  await writeDueEntries({ now, ruleId: id });
  return rule;
}

const changedElsewhere = () => refuse(409, 'RULE_CHANGED', 'هالمصروف تغيّر من شاشة ثانية. هاي آخر نسخة، شوفها وجرّب كمان مرة.');

/** A change counts from the next entry; what is written stays as it is. */
async function editRule({ id, input = {}, admin = {}, now = new Date() }) {
  const fields = { ...amountFields('expense', input), dayOfMonth: dayOfMonthInput(input.dayOfMonth) };
  const before = await ruleToChange(id, input.version, now);
  const changes = changesBetween({ ...before, kind: 'expense' }, { ...fields, kind: 'expense' });
  if (before.dayOfMonth !== fields.dayOfMonth) {
    changes.push({ field: 'dayOfMonth', label: 'يوم الشهر', from: String(before.dayOfMonth), to: String(fields.dayOfMonth) });
  }
  if (changes.length === 0) return { changes, message: 'ما تغيّر إشي.' };
  const was = Object.fromEntries(Object.keys(fields).map((field) => [field, before[field]]));
  const saved = await MoneyRule.findOneAndUpdate(
    { _id: id, version: before.version, stoppedAt: null },
    { $set: fields, $inc: { version: 1 }, $push: { history: { at: now, adminName: admin.adminName || '', before: was } } },
    { returnDocument: 'after' },
  ).lean();
  if (!saved) throw changedElsewhere();
  // Its day in this month may have passed already, with nothing written yet.
  const days = await writeDueEntries({ now, ruleId: id });
  return {
    changes,
    message: `تعدّل ${about(before)}: ${changes.map(({ label, from, to }) => `${label} من «${from}» إلى «${to}»`).join('، ')}. اللي انكتب من قبل بيضل زي ما هو.${alsoWritten(days)}${await nextText(id, now)}`,
  };
}

async function stopRule({ id, version, admin = {}, now = new Date() }) {
  const before = await ruleToChange(id, version, now);
  const { modifiedCount } = await MoneyRule.updateOne(
    { _id: id, version: before.version, stoppedAt: null },
    { $set: { stoppedAt: now, stoppedByName: admin.adminName || '' }, $inc: { version: 1 } },
  );
  if (modifiedCount === 0) throw changedElsewhere();
  return { message: `وقف ${about(before)}. اللي انكتب من قبل بيضل زي ما هو.` };
}

module.exports = {
  editRule, listRules, recordEntry, stopRule, writeDueEntries,
};
