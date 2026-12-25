// The owner's percent of the platform's net on «حساب المصاري»; the partner
// has the rest. A change counts from the day he chose, and the days before it
// keep the percent they had: a period with a change in it is split part by
// part. Amounts are in agorot here.
const MoneyShare = require('../models/MoneyShare');
const { dayStart, formatDate, isoDay } = require('./displayTime');
const { refuseClosedDays } = require('./moneyMonthLock');
const { OrderActionError } = require('./orderEvents');

const KEY = 'platform';
const DEFAULT_PERCENT = 50;
const FIRST_DAY = '2024-01-01';
const NAME_MAX = 40;

const refuse = (status, code, message) => new OrderActionError(status, code, message);

/** [{ fromDay, percent }], oldest first, each unlike the one before it; the first has fromDay ''. */
function shareSteps(changes = []) {
  return changes.reduce((steps, { fromDay, percent }) => [
    ...steps.filter((step) => step.fromDay < fromDay), { fromDay, percent },
  ], [{ fromDay: '', percent: DEFAULT_PERCENT }])
    .filter((step, index, steps) => index === 0 || step.percent !== steps[index - 1].percent);
}

/** The steps that touch the days [fromDay] ('' for the beginning) to [toDay]. */
function stepsWithin(steps, fromDay, toDay) {
  return steps
    .map((step, index) => ({ ...step, endsBefore: steps[index + 1]?.fromDay || null }))
    .filter((step) => step.fromDay <= toDay && (!step.endsBefore || step.endsBefore > fromDay));
}

/** [net] by [percent]: { owner, partner }, always adding up to it. */
function split(net, percent) {
  const part = Math.round((Math.abs(net) * Math.round(percent * 100)) / 10000);
  const owner = net < 0 && part !== 0 ? -part : part;
  return { owner, partner: net - owner };
}

function shareView(doc, today) {
  const steps = shareSteps(doc?.changes);
  return {
    version: doc?.version || 0,
    ownerName: doc?.ownerName || '',
    partnerName: doc?.partnerName || '',
    percent: steps.findLast((step) => step.fromDay <= today).percent,
    steps,
  };
}

async function readShare(now = new Date()) {
  return shareView(await MoneyShare.findById(KEY).lean(), isoDay(now));
}

function nameOf(value) {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (name.length > NAME_MAX) throw refuse(400, 'INVALID_NAME', `الاسم ${NAME_MAX} حرف كحد أقصى.`);
  return name;
}

function shareInput(input = {}, today) {
  const raw = typeof input.percent === 'string' && input.percent.trim() ? Number(input.percent.trim()) : input.percent;
  if (typeof raw !== 'number' || !(raw >= 0 && raw <= 100) || Math.round(raw * 100) / 100 !== raw) {
    throw refuse(400, 'INVALID_PERCENT', 'اكتب حصتك من 0 إلى 100، ورقمين بعد الفاصلة بالكثير.');
  }
  const fromDay = input.fromDay === undefined || input.fromDay === '' ? today : input.fromDay;
  if (typeof fromDay !== 'string' || !dayStart(fromDay)) throw refuse(400, 'INVALID_DAY', 'اكتب اليوم صح: يوم/شهر/سنة، مثل 13/12/2026.');
  if (fromDay < FIRST_DAY || fromDay > today) throw refuse(400, 'INVALID_DAY', 'النسبة بتنحسب من يوم مر أو من اليوم، ومن 2024 وطالع.');
  return { percent: raw, fromDay, ownerName: nameOf(input.ownerName), partnerName: nameOf(input.partnerName) };
}

const CHANGED = 'الحصص تغيّرت من شاشة ثانية. هاي آخر أرقام، شوفها وجرّب كمان مرة.';

/** Saves the percent from a day on, and the names: { share, message, changes }. */
async function saveShare({ input, admin = {}, now = new Date() }) {
  const today = isoDay(now);
  const next = shareInput(input, today);
  const before = await readShare(now);
  if (input.version !== before.version) throw refuse(409, 'SHARE_CHANGED', CHANGED);
  const from = stepsWithin(before.steps, next.fromDay, '9999-12-31');
  const samePercent = from.length === 1 && from[0].percent === next.percent;
  if (!samePercent) await refuseClosedDays([next.fromDay], 'اختار يوم من شهر مفتوح، أو افتح الشهر أول.');
  const changes = [
    !samePercent && ['percent', 'حصتك', `${before.percent}%`, `${next.percent}% من يوم ${formatDate(dayStart(next.fromDay))}`],
    before.ownerName !== next.ownerName && ['ownerName', 'اسمك', before.ownerName, next.ownerName],
    before.partnerName !== next.partnerName && ['partnerName', 'اسم شريكك', before.partnerName, next.partnerName],
  ].filter(Boolean).map(([field, label, was, is]) => ({ field, label, from: was || '—', to: is || '—' }));
  if (changes.length === 0) return { share: before, message: 'ما تغيّر إشي.', changes };
  let saved;
  try {
    saved = await MoneyShare.findOneAndUpdate(
      { _id: KEY, version: before.version === 0 ? { $in: [0, null] } : before.version },
      {
        $set: { ownerName: next.ownerName, partnerName: next.partnerName },
        $inc: { version: 1 },
        ...(samePercent ? {} : { $push: { changes: { fromDay: next.fromDay, percent: next.percent, at: now, adminId: admin.adminId || null } } }),
      },
      { upsert: before.version === 0, returnDocument: 'after' },
    ).lean();
  } catch (error) {
    // Two first saves at once: the other one was first.
    if (error?.code !== 11000) throw error;
  }
  if (!saved) throw refuse(409, 'SHARE_CHANGED', CHANGED);
  return {
    share: shareView(saved, today),
    changes,
    message: `الحصص: ${changes.map(({ label, from: was, to }) => `${label} من «${was}» إلى «${to}»`).join('، ')}`,
  };
}

module.exports = { DEFAULT_PERCENT, readShare, saveShare, shareSteps, split, stepsWithin };
