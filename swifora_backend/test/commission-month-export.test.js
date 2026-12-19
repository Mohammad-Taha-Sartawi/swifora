// The month's commission report for the accountant (CSV for Excel):
// the month asked for, the rows and the totals, and the CSV's safety.
// The data side is in integration/commission-export.integration.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  HEADER,
  commissionCsvRows,
  exportFileName,
  monthPeriod,
  parseReportMonth,
  planLabel,
  sumRows,
} = require('../src/services/commissionMonthExport');
const { csvCell, csvBody } = require('../src/services/csvExport');

const NOW = new Date('2026-12-12T10:00:00Z');

test('the month: YYYY-MM, this month or before, never the future', () => {
  assert.deepEqual(parseReportMonth('2026-12', NOW), { year: 2026, month: 12 });
  assert.deepEqual(parseReportMonth('2025-01', NOW), { year: 2025, month: 1 });
  for (const bad of ['', '2026-13', '2026-00', '2026-1', '26-12', '2026/12', 'abc', '2027-01', '2999-01', '2023-12', null, undefined, ['2026-12']]) {
    assert.equal(parseReportMonth(bad, NOW), null, String(bad));
  }
  // Palestine time: 23:30 UTC on 30 November is already December there.
  assert.deepEqual(parseReportMonth('2026-12', new Date('2026-11-30T23:30:00Z')), { year: 2026, month: 12 });
});

test('the month runs from local midnight to local midnight (Asia/Hebron)', () => {
  const june = monthPeriod({ year: 2025, month: 6 }, 'Asia/Hebron');
  assert.equal(june.from.toISOString(), '2025-05-31T21:00:00.000Z');
  assert.equal(june.to.toISOString(), '2025-06-30T21:00:00.000Z');
  const december = monthPeriod({ year: 2025, month: 12 }, 'Asia/Hebron');
  assert.equal(december.from.toISOString(), '2025-11-30T22:00:00.000Z');
  assert.equal(december.to.toISOString(), '2025-12-31T22:00:00.000Z');
});

test('the plan is what the month was booked under', () => {
  assert.equal(planLabel(true, false, 'subscription'), 'لكل طلب');
  assert.equal(planLabel(false, true, 'per_order'), 'اشتراك');
  assert.equal(planLabel(true, true, 'per_order'), 'لكل طلب + اشتراك');
  assert.equal(planLabel(false, false, 'subscription'), 'اشتراك');
  assert.equal(planLabel(false, false, 'none'), 'بدون');
  assert.equal(planLabel(false, false, undefined), 'بدون');
});

function row(overrides) {
  return {
    kind: 'driver',
    id: 'x',
    name: 'سائق',
    publicId: '1001',
    plan: 'لكل طلب',
    orders: 1,
    commissionBeforeVat: 0,
    vat: 0,
    total: 0,
    paid: 0,
    remaining: 0,
    orderCommission: 0,
    subscription: 0,
    ...overrides,
  };
}

test('totals add the rounded rows, as the on-screen report does', () => {
  const rows = [
    row({ orders: 2, commissionBeforeVat: 0.1, vat: 0.02, total: 0.12, paid: 0.1, remaining: 0.02 }),
    row({ orders: 1, commissionBeforeVat: 0.2, vat: 0.03, total: 0.23, paid: 0, remaining: 0.23 }),
  ];
  assert.deepEqual(sumRows(rows), {
    orders: 3, commissionBeforeVat: 0.3, vat: 0.05, total: 0.35, paid: 0.1, remaining: 0.25,
  });
  assert.deepEqual(sumRows([]), {
    orders: 0, commissionBeforeVat: 0, vat: 0, total: 0, paid: 0, remaining: 0,
  });
});

test('the CSV: header, drivers, stores, subtotals and total, amounts with two decimals', () => {
  const driver = row({ name: 'أحمد', publicId: '2001', orders: 2, commissionBeforeVat: 15, vat: 2.4, total: 17.4, paid: 5.8, remaining: 11.6 });
  const store = row({ kind: 'store', name: 'متجر النور', publicId: '3001', plan: 'اشتراك', orders: 1, commissionBeforeVat: 200, total: 200, remaining: 200 });
  const report = {
    month: '2025-06',
    drivers: [driver],
    stores: [store],
    totals: { drivers: sumRows([driver]), stores: sumRows([store]), all: sumRows([driver, store]) },
  };
  const rows = commissionCsvRows(report);
  assert.deepEqual(rows[0], [...HEADER]);
  assert.equal(HEADER.length, 10);
  assert.deepEqual(rows[1], ['سائق', 'أحمد', '2001', 'لكل طلب', '2', '15.00', '2.40', '17.40', '5.80', '11.60']);
  assert.deepEqual(rows[2], ['متجر', 'متجر النور', '3001', 'اشتراك', '1', '200.00', '0.00', '200.00', '0.00', '200.00']);
  assert.deepEqual(rows[3], ['إجمالي السائقين', '', '', '', '2', '15.00', '2.40', '17.40', '5.80', '11.60']);
  assert.deepEqual(rows[4], ['إجمالي المتاجر', '', '', '', '1', '200.00', '0.00', '200.00', '0.00', '200.00']);
  assert.deepEqual(rows[5], ['الإجمالي', '', '', '', '3', '215.00', '2.40', '217.40', '5.80', '211.60']);
  assert.equal(rows.length, 6);
  assert.equal(exportFileName(report), 'swifora-commission-2025-06.csv');
});

test('a cell that starts like a formula is never read as one', () => {
  assert.equal(csvCell('=HYPERLINK("http://x","y")'), '"\'=HYPERLINK(""http://x"",""y"")"');
  assert.equal(csvCell('+972'), '"\'+972"');
  assert.equal(csvCell('-5'), '"\'-5"');
  assert.equal(csvCell('@SUM(A1)'), '"\'@SUM(A1)"');
  assert.equal(csvCell('\tx'), '"\'\tx"');
  assert.equal(csvCell('\rx'), '"\'\rx"');
  assert.equal(csvCell('a "quoted", name'), '"a ""quoted"", name"');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(undefined), '""');
  assert.equal(csvCell(12.5), '"12.5"');
});

test('the file: a BOM for Excel, CRLF after every row', () => {
  const body = csvBody([['a', 'ب'], ['=1', '2']]);
  assert.equal(body.charCodeAt(0), 0xFEFF);
  assert.equal(body, '﻿"a","ب"\r\n"\'=1","2"\r\n');
});

test('the statements\' download uses the same CSV writer', () => {
  const route = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'adminAccountReports.js'), 'utf8');
  assert.match(route, /require\('\.\.\/services\/csvExport'\)/);
  assert.doesNotMatch(route, /function csvCell/);
});

test('the dashboard: a month picker and «تنزيل Excel» beside the commission report', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'js', 'main.js'), 'utf8');
  assert.match(main, /data-admin-action="downloadCommissionCsv"/);
  assert.match(main, /\/admin\/api\/commission-report\/export\.csv\?month=/);
  assert.match(main, /downloadCommissionCsv: 'dashboard\.money'/);
  assert.match(main, /Array\.from\(\{ length: 24 \}/);
});
