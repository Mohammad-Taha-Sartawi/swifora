// The rep's invoice on paper and as an Excel file, from the same figures the
// page shows (services/repInvoices.js): an issued one, or a period not issued.
const { lastDay } = require('./calendarMonth');
const { dayStart, formatDate, formatDateTime } = require('./displayTime');
const { workbook } = require('./xlsxFile');

const SIDES = Object.freeze({ driver: 'سائق', store: 'متجر' });
const dateText = (day) => formatDate(dayStart(day));

/** «عن شهر 11/2026» (with its last day when it is not over yet), or the days. */
function periodText({ fromDay, toDay, month }) {
  if (month) return `عن شهر ${month.slice(5)}/${month.slice(0, 4)}${toDay < lastDay(month) ? ` لحد ${dateText(toDay)}` : ''}`;
  return fromDay === toDay ? `عن يوم ${dateText(fromDay)}` : `من ${dateText(fromDay)} لـ ${dateText(toDay)}`;
}

/** Under «بطل تابع له»: where it went and when. Not where to, when that is not told. */
function stateNote({ state, leftWhy, leftTo, leftDay }) {
  if (state === 'deleted') return leftDay ? `من يوم ${dateText(leftDay)}` : '';
  if (state !== 'left') return '';
  const how = leftWhy === 'governorate' ? `غيّر محافظته${leftTo ? ` ل${leftTo.replace(/^ال/, 'ل')}` : ''}` : 'انشال عنه';
  return `${how} يوم ${dateText(leftDay)}، محسوب لحد هاليوم بس`;
}

const percentText = ({ percents }) => percents.map(({ percent }) => `${percent}%`).join(' و');

function repInvoiceDocument({ rep, period, rows, totals, number = null, issuedAt = null }, { now = new Date(), timeFormat = '12h' } = {}) {
  const month = Boolean(period.month);
  return {
    title: `فاتورة المندوب ${rep.name}`,
    number: number ? `فاتورة رقم ${number}` : 'كشف قبل إصدار الفاتورة',
    about: `محافظة ${rep.governorate} · ${periodText(period)} · نسبته ${rep.driverPercent}% من السائق و${rep.storePercent}% من المتجر`,
    issued: formatDateTime(issuedAt || now, timeFormat),
    heads: ['مين جاب', 'رقم الحساب', 'النوع', 'سجّل يوم', 'وصلنا منه', 'النسبة', 'إله', 'وضعه'],
    rows: rows.map((row) => ({
      name: row.name,
      publicId: row.publicId,
      side: SIDES[row.side],
      signedUp: row.signedUpDay ? dateText(row.signedUpDay) : '',
      signedUpDay: row.signedUpDay,
      received: row.received,
      percent: percentText(row),
      share: row.share,
      state: row.state,
      stateText: row.stateText,
      note: stateNote(row),
    })),
    totals: [
      ['received', 'وصلنا منهم', totals.received],
      ['earned', month ? 'إله عن هالشهر' : 'إله عن هالمدة', totals.earned],
      // Below zero he took more than what was his: said so, without a minus.
      ['before', totals.before < 0 ? 'أخد زيادة من قبل' : 'باقي من قبل', Math.abs(totals.before)],
      ['taken', month ? 'أخد خلال الشهر' : 'أخد خلال المدة', totals.taken],
      ['left', totals.left < 0 ? 'أخد زيادة' : 'باقي إله', Math.abs(totals.left)],
    ].map(([key, label, amount]) => ({ key, label, amount })),
    empty: 'ما في حسابات بهالمدة.',
    foot: 'النسبة من عمولة سويفورا اللي وصلت فعلاً، بدون الضريبة وبدون شيكل التأمين، بعد الشهر المجاني لكل حساب.',
  };
}

function repInvoiceWorkbook(doc) {
  const lines = doc.rows.map((row) => ({
    tone: row.state === 'left' ? 'muted' : 'plain',
    cells: [row.name, row.publicId, row.side, row.signedUpDay ? { day: row.signedUpDay } : '', row.received, row.percent, row.share, [row.stateText, row.note].filter(Boolean).join('، ')],
  }));
  return workbook([{
    name: 'فاتورة المندوب',
    widths: [30, 14, 10, 14, 14, 12, 14, 52],
    rows: [
      { cells: [`${doc.title} — سويفورا`], tone: 'title' },
      { cells: [doc.number], tone: 'heading' },
      { cells: [doc.about], tone: 'heading' },
      { cells: [`${doc.issued}. كل المبالغ بالشيكل، وبتوقيت فلسطين.`], tone: 'muted' },
      { cells: [] },
      { cells: doc.heads, tone: 'head' },
      ...(lines.length > 0 ? lines : [{ cells: [doc.empty], tone: 'muted' }]),
      { cells: [] },
      ...doc.totals.map(({ key, label, amount }) => ({ cells: [label, '', '', '', '', '', amount], tone: key === 'left' ? 'total' : 'plain' })),
      { cells: [] },
      { cells: [doc.foot], tone: 'muted' },
    ],
  }]);
}

const repInvoiceFileName = ({ period, number = null }) => `swifora-rep-${number ? `invoice-${number}` : `${period.fromDay}-${period.toDay}`}.xlsx`;

module.exports = { periodText, repInvoiceDocument, repInvoiceFileName, repInvoiceWorkbook, stateNote };
