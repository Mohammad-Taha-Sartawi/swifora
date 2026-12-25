// The Excel file and the printed page of «حساب المصاري»
// (src/services/moneyAccountFile.js, xlsxFile.js): the page's words and
// figures, in Arabic from right to left, and nothing typed runs as a formula.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');

const time = require('../src/services/displayTime');
const { fileName, moneyDocument, moneyWorkbook } = require('../src/services/moneyAccountFile');
const { sheetRows, unzip } = require('../integration/xlsxReader');

const NOW = new Date('2027-02-03T10:00:00Z');
const answer = (change = {}) => ({
  report: {
    range: { key: 'lastMonth', fromDay: '2027-01-01', toDay: '2027-01-31', days: 31 },
    month: { key: '2027-01', name: 'كانون الثاني 2027', closed: { at: new Date('2027-02-02T08:00:00Z'), byName: 'صاحب' } },
    squares: { received: 1700, insurance: 400, insuranceReceived: 405.2, insuranceGivenBack: 5.2, wallets: 12, without: 1294.8, vat: 68.8 },
    net: { total: -300.01, parts: { received: 1294.8, vat: -68.8, refunds: 0, platform: 0, expense: -1526.01, withdrawal: 0, addition: 0 }, owner: -180.01, partner: -120, percents: [{ percent: 60, fromDay: '' }] },
    rows: [{ key: 'driverCommission', charged: 10.1, received: 5, owed: 5.1 }, { key: 'commissionVat', charged: 1.6, received: 0.8, owed: 0.8 }],
    totals: [{ key: 'without', charged: 11.7, received: 5.8, owed: 5.9 }, { key: 'insurance', charged: 2, received: 2, owed: 0 }, { key: 'total', charged: 13.7, received: 7.8, owed: 5.9 }],
    vatPercents: { commission: [16], subscription: [] },
    owedByGone: 3.5,
    waiting: 0,
    changed: {
      rows: [{ key: 'driverCommission', charged: -5, received: 0 }], parts: { refunds: 45 }, givenBack: 0, net: 45, countedIn: [{ month: '2027-02', name: 'شباط 2027', net: 45 }],
    },
    carried: [],
  },
  share: { ownerName: '', partnerName: '=cmd|calc', percent: 60 },
  entries: [],
  ...change,
});
const typed = ['=1+1', '+970599', '-5', '@SUM(A1)', '\t=1', "'=2", '<b>&"جديد"</b>', 'سطر\u0000\u0008 \uD800نظيف'];
const entries = typed.map((note, index) => ({
  kind: index % 2 ? 'addition' : 'expense', day: '2027-01-15', title: note, note, amount: 10.25, payVia: 'cash', cancelledAt: index === 0 ? NOW : null, auto: index === 2,
}));

test('a real workbook: Arabic, from right to left, amounts as numbers and days as days', () => {
  const doc = moneyDocument(answer({ entries }), { now: NOW });
  const files = unzip(moneyWorkbook(doc));
  assert.deepEqual(Object.keys(files), ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
  for (const name of ['xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) assert.match(files[name], /<sheetView rightToLeft="1"/);
  assert.match(files['xl/workbook.xml'], /name="الحساب"/);
  const [sums, list] = sheetRows(files);
  const has = (...cells) => assert.ok(sums.some((row) => cells.every((cell, index) => row[index] === cell)), JSON.stringify([cells, sums]));
  has('كانون الثاني 2027 (من 01/01/2027 لـ 31/01/2027)');
  has('الشهر مسكّر من 02/02/2027 10:00 AM');
  has('كل اللي وصلنا', 1700);
  has('على جنب: التأمينات', 400);
  has('ناقص المصاريف', -1526.01);
  has('خسارة عليكم', -300.01);
  has('حصتك (60%)', -180.01);
  has('حصة =cmd|calc (40%)', -120);
  has('عمولات السائقين بدون الضريبة', 10.1, 5, 5.1);
  has('ضريبة العمولات 16%', 1.6, 0.8, 0.8);
  has('المجموع الكامل', 13.7, 7.8, 5.9);
  has('انحسب بشهر شباط 2027', 45);
  assert.ok(!sums.some((row) => row[0] === 'زائد السحوبات' || row[0] === 'ناقص السحوبات'));

  // 15/01/2027 as Excel counts days, and what is cancelled counts nothing.
  assert.deepEqual(list[2].slice(0, 6), [46402, 'مصروف', '=1+1', 10.25, 0, 'كاش']);
  assert.deepEqual(list[3].slice(0, 6), [46402, 'زيادة', '+970599', 10.25, 10.25, 'كاش']);
  assert.equal(list[4][4], -10.25);
  assert.equal(list[2][7], 'ملغي، مش محسوب');
  assert.equal(list[4][7], 'انكتب لحاله');
});

test('nothing typed is a formula, now or after its cell is edited', () => {
  const files = unzip(moneyWorkbook(moneyDocument(answer({ entries }), { now: NOW })));
  const sheet = files['xl/worksheets/sheet2.xml'];
  assert.ok(!Object.values(files).some((text) => /<f[ >]/.test(text)));
  const marked = new Set([...files['xl/styles.xml'].match(/<cellXfs.*<\/cellXfs>/s)[0].matchAll(/<xf [^>]*>/g)].flatMap(([xf], index) => (xf.includes('quotePrefix="1"') ? [index] : [])));
  const cells = [...sheet.matchAll(/<c r="G\d+" s="(\d+)" t="inlineStr"><is><t xml:space="preserve">(.*?)<\/t>/gs)].slice(1);
  assert.equal(cells.length, typed.length);
  cells.forEach(([, style, text], index) => assert.equal(marked.has(Number(style)), index < 6, text));
  // What XML cannot hold is dropped, and the rest is as it was typed.
  const [, list] = sheetRows(files);
  assert.deepEqual(list.slice(2, 10).map((row) => row[6]), [...typed.slice(0, 7), 'سطر \uFFFDنظيف']);
});

test('the printed page has the same lines, escaped', async () => {
  const doc = moneyDocument(answer({ entries }), { now: NOW, timeFormat: '24h' });
  const html = await ejs.renderFile(path.join(__dirname, '../src/views/admin/money-account-print.ejs'), { doc, time });
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const part of ['كانون الثاني 2027 (من 01/01/2027 لـ 31/01/2027)', 'الشهر مسكّر من 02/02/2027 10:00', 'كل اللي وصلنا 1700.00', 'خسارة عليكم -300.01', 'تغيّر بعد التسكير', 'انحسب بشهر شباط 2027: 45.00 ₪', '15/01/2027 مصروف']) assert.ok(text.includes(part), part);
  assert.ok(!html.includes('<b>&"') && html.includes('&lt;b&gt;'));
  assert.match(html, /data-print/);
  const empty = await ejs.renderFile(path.join(__dirname, '../src/views/admin/money-account-print.ejs'), { doc: moneyDocument(answer(), { now: NOW }), time });
  assert.ok(empty.includes('ما في إشي مسجّل بهالفترة.'));
});

test('a long link in a note breaks inside its cell on paper, and dates and amounts do not', async () => {
  const link = 'https://www.facebook.com/reel/1234567890123456/?mibextid=rS40aB7S9Ucbxw6v';
  const doc = moneyDocument(answer({ entries: [{ ...entries[2], title: 'x'.repeat(60), note: link }] }), { now: NOW });
  const html = await ejs.renderFile(path.join(__dirname, '../src/views/admin/money-account-print.ejs'), { doc, time });
  // The classes that let a word of any length break: a table is never wider than its page for them.
  const css = fs.readFileSync(path.join(__dirname, '../src/public/css/account-report.css'), 'utf8');
  const breaks = new Set([...css.matchAll(/(?:^|[\s,}])(?:td)?\.([\w-]+)\s*{[^}]*overflow-wrap:\s*anywhere/g)].map(([, name]) => name));
  const line = html.split('<tr').find((part) => part.includes('mibextid'));
  const cells = [...line.matchAll(/<td([^>]*)>([^<]*)<\/td>/g)].map(([, tag, text]) => [text, (tag.match(/class="([^"]*)"/)?.[1] || '').split(' ').some((name) => breaks.has(name))]);
  assert.deepEqual(cells.map(([, breaking]) => breaking), [false, false, true, false, false, false, true, false], JSON.stringify(cells));
  assert.equal(cells[7][0], 'انكتب لحاله');
});

test('two percents, a day alone, the whole time and the name of the file', () => {
  const two = answer();
  two.report.net.percents = [{ percent: 50, fromDay: '' }, { percent: 60, fromDay: '2027-01-10' }];
  two.report.month = null;
  two.report.range = { key: 'today', fromDay: '2027-02-03', toDay: '2027-02-03', days: 1 };
  const doc = moneyDocument(two, { now: NOW });
  assert.deepEqual([doc.period, doc.status], ['03/02/2027', '']);
  assert.deepEqual(doc.parts[1].notes, ['النسبة تغيّرت بهالفترة: 50%، وبعدين 60% من 10/01/2027']);
  assert.ok(doc.parts[1].rows.some(({ cells }) => cells[0] === 'حصتك'));
  assert.equal(fileName(two), 'swifora-money-2027-02-03-2027-02-03.xlsx');
  two.report.range = { key: 'all', fromDay: '', toDay: '2027-02-03' };
  assert.deepEqual([moneyDocument(two).period, fileName(two)], ['من البداية لحد 03/02/2027', 'swifora-money-all-2027-02-03.xlsx']);
});
