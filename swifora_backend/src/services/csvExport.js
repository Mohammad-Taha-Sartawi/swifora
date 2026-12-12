// The dashboard's CSV downloads (they open in Excel): every cell quoted,
// rows ended with CRLF, a byte-order mark first so Excel reads the Arabic
// as UTF-8, and no cell ever read as a formula (CSV injection): one that
// starts with = + - @ or a tab / carriage return gets a leading quote.

/** A spreadsheet cell: quoted, and never read as a formula by Excel. */
function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** The whole file: BOM, the rows (arrays of cells), CRLF after each. */
function csvBody(rows) {
  return `﻿${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Sends [rows] as a download named [fileName] (ASCII letters, digits, . _ -). */
function sendCsv(res, fileName, rows) {
  const name = String(fileName).replace(/[^A-Za-z0-9._-]/g, '_');
  res.set('Cache-Control', 'no-store');
  res.set('Content-Disposition', `attachment; filename="${name}"`);
  return res.type('text/csv; charset=utf-8').send(csvBody(rows));
}

module.exports = { csvCell, csvBody, sendCsv };
