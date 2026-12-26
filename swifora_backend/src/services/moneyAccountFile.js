// «نزّل إكسل» and «اطبع» of «حساب المصاري»: the same period as the page, from
// the same answer (services/moneyAccount.js), so its figures are the page's.
// The words are the page's too (public/js/money-account.js).
// A real Excel file and not the dashboard's CSV (services/csvExport.js): a CSV
// opens from left to right, and its guard against formulas makes a text of
// every amount below zero.
const { dayStart, formatDate, formatDateTime } = require('./displayTime');
const { KINDS } = require('./moneyEntries');
const { PAY_VIA_LABELS } = require('./paymentMethods');
const { workbook } = require('./xlsxFile');

const dateText = (day) => formatDate(dayStart(day));
const percentText = (percent) => `${Number(percent)}%`;
const percentList = (percents) => percents.map(percentText).join(' و');
const rest = (percent) => Math.round((100 - percent) * 100) / 100;

const rowNames = (vat) => ({
  driverCommission: 'عمولات السائقين بدون الضريبة',
  storeCommission: 'عمولات المتاجر بدون الضريبة',
  driverSubscription: 'اشتراكات السائقين',
  storeSubscription: 'اشتراكات المتاجر',
  commissionVat: `ضريبة العمولات ${percentList(vat.commission)}`.trim(),
  subscriptionVat: `ضريبة الاشتراكات ${percentList(vat.subscription) || 'اليوم 0%'}`,
  manual: 'تعديلات يدوية',
  platform: 'تعويضات من سويفورا',
  credit: 'مدفوع زيادة',
  old: 'فروقات قديمة',
  without: 'المجموع بدون التأمينات',
  insurance: 'تأمينات الطلبات',
  total: 'المجموع الكامل',
});
const PART_NAMES = Object.freeze({
  vat: 'الضريبة',
  refunds: 'مبالغ رجّعناها لزبائن',
  platform: 'تعويضات دفعتها سويفورا',
  expense: 'المصاريف',
  withdrawal: 'السحوبات',
  addition: 'الزيادات',
});
const partName = (key, amount) => `${amount < 0 ? 'ناقص' : 'زائد'} ${PART_NAMES[key]}`;

function periodText({ range, month }) {
  if (range.key === 'all') return `من البداية لحد ${dateText(range.toDay)}`;
  const days = range.fromDay === range.toDay ? dateText(range.fromDay) : `من ${dateText(range.fromDay)} لـ ${dateText(range.toDay)}`;
  return month ? `${month.name} (${days})` : days;
}

const row = (...cells) => ({ cells });
const total = (...cells) => ({ cells, tone: 'total' });

function squares({ squares: sums, month }) {
  const then = month?.closed ? 'كان وقت التسكير' : 'هلأ';
  return {
    title: 'المجاميع',
    heads: ['', 'المبلغ (₪)'],
    rows: [
      total('كل اللي وصلنا', sums.received),
      total('على جنب: التأمينات', sums.insurance),
      row('تأمينات وصلتنا', sums.insuranceReceived),
      row('تأمينات رجّعناها لأصحابها', sums.insuranceGivenBack),
      row(`بمحافظ الزبائن (${then})`, sums.wallets),
      total('المجموع بدون التأمينات', sums.without),
      row('منه ضريبة', sums.vat),
    ],
  };
}

function netLines({ net }, share) {
  const one = net.percents.length === 1 ? net.percents[0].percent : null;
  const side = (name, fallback, percent) => `${name ? `حصة ${name}` : fallback}${one === null ? '' : ` (${percentText(percent)})`}`;
  return {
    title: 'الصافي',
    heads: ['', 'المبلغ (₪)'],
    rows: [
      row(net.parts.platform !== 0 ? 'المجموع بدون التأمينات، قبل التعويضات' : 'المجموع بدون التأمينات', net.parts.received),
      ...Object.keys(PART_NAMES).filter((key) => net.parts[key] !== 0).map((key) => row(partName(key, net.parts[key]), net.parts[key])),
      total(net.total < 0 ? 'خسارة عليكم' : 'الصافي إلكم', net.total),
      row(side(share.ownerName, 'حصتك', one), net.owner),
      row(side(share.partnerName, 'حصة شريكك', one === null ? 0 : rest(one)), net.partner),
    ],
    notes: one === null
      ? [`النسبة تغيّرت بهالفترة: ${net.percents.map(({ percent, fromDay }, index) => (index === 0 ? percentText(percent) : `${percentText(percent)} من ${dateText(fromDay)}`)).join('، وبعدين ')}`]
      : [],
  };
}

function table(report) {
  const names = rowNames(report.vatPercents);
  const line = ({ key, charged, received, owed }) => [names[key], charged, received, owed];
  const TOTALS = new Set(['without', 'total']);
  return {
    title: 'من وين إجت كل المصاري',
    heads: ['النوع', 'انحسب', 'وصلنا', report.month?.closed ? 'كان عندهم وقت التسكير' : 'لسا عندهم هلأ'],
    rows: [
      ...report.rows.map((cells) => row(...line(cells))),
      ...report.totals.map((cells) => (TOTALS.has(cells.key) ? total : row)(...line(cells))),
    ],
    notes: [
      report.owedByGone !== 0 && ['على حسابات انحذفت، مش محسوبة فوق', report.owedByGone],
      report.waiting !== 0 && ['إلهم عنا، وبتنزل من اللي بينحسب عليهم بعدين', report.waiting],
    ].filter(Boolean),
  };
}

/** What changed in a closed month: [title], and its lines. */
function changeLines(title, change, notes, names) {
  return {
    title,
    heads: ['', 'انحسب', 'وصلنا', 'بالصافي'],
    rows: [
      ...change.rows.map(({ key, charged, received }) => row(names[key], charged, received)),
      ...Object.entries(change.parts).map(([key, amount]) => row(PART_NAMES[key], null, null, amount)),
      ...(change.givenBack !== 0 ? [row('تأمينات رجّعناها لأصحابها', null, change.givenBack)] : []),
      total('الفرق بالصافي', null, null, change.net),
    ],
    notes,
  };
}

function changes(report) {
  const names = rowNames(report.vatPercents);
  return [
    ...(report.changed ? [changeLines(
      'تغيّر بعد التسكير (مش محسوب بأرقام هالشهر)',
      report.changed,
      report.changed.countedIn.map(({ name, net }) => [`انحسب بشهر ${name}`, net]),
      names,
    )] : []),
    ...report.carried.map((change) => changeLines(`فرق من شهر ${change.name} المسكّر (محسوب بأرقام هالفترة)`, change, [], names)),
  ];
}

function entryLines(entries) {
  return {
    title: 'المصاريف والسحوبات والزيادات',
    // Typed by a person: the purpose and the note, which may hold a long link.
    typed: [2, 6],
    heads: ['اليوم', 'النوع', 'لشو', 'المبلغ (₪)', 'المحسوب بالصافي (₪)', 'كيف', 'ملاحظة', 'الحالة'],
    rows: entries.map((entry) => ({
      tone: entry.cancelledAt ? 'muted' : 'plain',
      cells: [
        { day: entry.day },
        KINDS[entry.kind]?.label || '',
        entry.title,
        entry.amount,
        entry.cancelledAt ? 0 : KINDS[entry.kind].sign * entry.amount,
        PAY_VIA_LABELS[entry.payVia] || '',
        entry.note,
        [entry.cancelledAt && 'ملغي، مش محسوب', entry.auto && 'انكتب لحاله'].filter(Boolean).join('، '),
      ],
    })),
    empty: 'ما في إشي مسجّل بهالفترة.',
  };
}

/**
 * What the file and the printed page show of [answer]: { title, period,
 * status, issued, parts, entries }. A part: { title, heads, rows, notes }, and
 * [typed], its columns that a person wrote; a note is a text, or [text, amount].
 */
function moneyDocument(answer, { now = new Date(), timeFormat = '12h' } = {}) {
  const { report, share, entries } = answer;
  const closed = report.month?.closed;
  return {
    title: 'حساب المصاري',
    period: periodText(report),
    status: closed ? `الشهر مسكّر من ${formatDateTime(closed.at, timeFormat)}` : '',
    issued: formatDateTime(now, timeFormat),
    parts: [squares(report), netLines(report, share), ...changes(report), table(report)],
    entries: entryLines(entries),
  };
}

const asSheet = ({ title, heads, rows, notes = [], empty = '' }) => [
  { cells: [title], tone: 'heading' },
  { cells: heads, tone: 'head' },
  ...rows,
  ...(rows.length === 0 && empty ? [{ cells: [empty], tone: 'muted' }] : []),
  ...notes.map((note) => ({ cells: [note].flat(), tone: 'muted' })),
  { cells: [] },
];

function moneyWorkbook(doc) {
  const top = [
    { cells: [`${doc.title} — سويفورا`], tone: 'title' },
    { cells: [doc.period], tone: 'heading' },
    ...(doc.status ? [{ cells: [doc.status], tone: 'muted' }] : []),
    { cells: [`انكتب الملف ${doc.issued}. كل المبالغ بالشيكل، وبتوقيت فلسطين.`], tone: 'muted' },
    { cells: [] },
  ];
  return workbook([
    { name: 'الحساب', widths: [46, 18, 18, 24], rows: [...top, ...doc.parts.flatMap(asSheet)] },
    { name: 'المصاريف والسحوبات والزيادات', widths: [13, 10, 32, 14, 20, 10, 40, 22], rows: asSheet(doc.entries) },
  ]);
}

function fileName({ report: { range } }) {
  return `swifora-money-${range.key === 'all' ? 'all' : range.fromDay}-${range.toDay}.xlsx`;
}

module.exports = { fileName, moneyDocument, moneyWorkbook };
