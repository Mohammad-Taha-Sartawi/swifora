// A small Excel workbook (.xlsx) made by hand, for the files a CSV cannot
// be: sheets from right to left, numbers that are numbers and days that are
// days. An .xlsx is a zip of XML files; nothing here needs a package.
// A text is always text: written as an inline string, never as a formula, and
// one that begins like a formula carries Excel's own mark for text
// (quotePrefix), so it stays one also after the cell is edited.
const zlib = require('node:zlib');

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xEDB88320 : value >>> 1;
  return value;
});
const crc32 = (data) => (data.reduce((crc, byte) => CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8), 0xFFFFFFFF) ^ 0xFFFFFFFF) >>> 0;

/** A zip of [files]: [[name, text]]. */
function zip(files) {
  const parts = [];
  const directory = [];
  let offset = 0;
  files.forEach(([name, text]) => {
    const data = Buffer.from(text, 'utf8');
    const packed = zlib.deflateRawSync(data);
    const path = Buffer.from(name, 'utf8');
    // What both of a file's headers say: version, UTF-8 names, deflate,
    // 01/01/1980, sum, sizes, the length of its name.
    const facts = Buffer.alloc(26);
    [[20, 0], [0x0800, 2], [8, 4], [0, 6], [0x0021, 8]].forEach(([value, at]) => facts.writeUInt16LE(value, at));
    [[crc32(data), 10], [packed.length, 14], [data.length, 18]].forEach(([value, at]) => facts.writeUInt32LE(value, at));
    facts.writeUInt16LE(path.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), facts, path, packed);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), facts, rest, path);
    offset += 4 + facts.length + path.length + packed.length;
  });
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(list.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, list, Buffer.from('PK\x05\x06', 'latin1'), end]);
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org';
const MAIN = `${NS}/spreadsheetml/2006/main`;
const REL = `${NS}/officeDocument/2006/relationships`;

/** [text] inside an XML element: what XML has no place for is left out. */
function xml(text) {
  return String(text).toWellFormed()
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
}

// How a row looks: [font, fill], and what a cell holds.
const TONES = Object.freeze({
  plain: [0, 0], title: [2, 0], heading: [1, 0], head: [1, 2], total: [1, 3], muted: [3, 0],
});
const HOLDS = Object.freeze(['text', 'typed', 'money', 'day']);
const styleOf = (tone, holds) => Object.keys(TONES).indexOf(tone) * HOLDS.length + HOLDS.indexOf(holds);

function stylesXml() {
  const font = (size, extra = '') => `<font>${extra.includes('b') ? '<b/>' : ''}<sz val="${size}"/><color rgb="${extra.includes('m') ? 'FF526B7B' : 'FF10273B'}"/><name val="Arial"/><family val="2"/></font>`;
  const fill = (color) => `<fill><patternFill patternType="solid"><fgColor rgb="${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const formats = { text: 0, typed: 0, money: 164, day: 165 };
  const xfs = Object.values(TONES).flatMap(([fontId, fillId]) => HOLDS.map((holds) => (
    `<xf numFmtId="${formats[holds]}" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"${holds === 'typed' ? ' quotePrefix="1"' : ''}><alignment horizontal="${holds === 'money' ? 'left' : 'right'}" vertical="top" readingOrder="2"/></xf>`)));
  return `${XML}<styleSheet xmlns="${MAIN}">`
    + '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]\\-#,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>'
    + `<fonts count="4">${font(11)}${font(11, 'b')}${font(16, 'b')}${font(10, 'm')}</fonts>`
    + `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill('FFD7E9EC')}${fill('FFEEF4F6')}</fills>`
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
}

/** Excel's number of a calendar day: the days since 30/12/1899. */
const daySerial = (day) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000);

function cellXml(value, ref, tone) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') return `<c r="${ref}" s="${styleOf(tone, 'money')}"><v>${value}</v></c>`;
  if (value.day) return `<c r="${ref}" s="${styleOf(tone, 'day')}"><v>${daySerial(value.day)}</v></c>`;
  const holds = /^[=+\-@'\t\r\n]/.test(value) ? 'typed' : 'text';
  return `<c r="${ref}" s="${styleOf(tone, holds)}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
}

function sheetXml({ widths, rows }) {
  const letter = (index) => String.fromCharCode(65 + index);
  const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
  const lines = rows.map(({ cells, tone = 'plain' }, row) => (
    `<row r="${row + 1}">${cells.map((value, index) => cellXml(value, `${letter(index)}${row + 1}`, tone)).join('')}</row>`)).join('');
  return `${XML}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`
    + '<sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="16"/>'
    + `<cols>${cols}</cols><sheetData>${lines}</sheetData>`
    + '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/></worksheet>';
}

/**
 * The bytes of a workbook. [sheets]: { name, widths, rows: [{ cells, tone }] },
 * up to 26 columns; a cell is a text, a number (money), { day: "2026-12-24" }
 * or nothing. tone: one of TONES.
 */
function workbook(sheets) {
  const names = sheets.map(({ name }, index) => `<sheet name="${xml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('');
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="${type}.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>${names}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', stylesXml()],
    ...sheets.map((sheet, index) => [`xl/worksheets/sheet${index + 1}.xml`, sheetXml(sheet)]),
  ]);
}

module.exports = { workbook };
