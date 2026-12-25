// Reads back the files of src/services/xlsxFile.js for the tests: the zip by
// its own directory, and each sheet's cells as values.
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

/** name -> text of every file in the zip, its sums checked. */
function unzip(bytes) {
  const end = bytes.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const files = {};
  for (let i = 0; i < count; i += 1) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50);
    const [sum, packed, size] = [16, 20, 24].map((part) => bytes.readUInt32LE(at + part));
    const [nameLength, extra, comment] = [28, 30, 32].map((part) => bytes.readUInt16LE(at + part));
    const start = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('utf8', at + 46, at + 46 + nameLength);
    assert.equal(bytes.readUInt32LE(start), 0x04034b50);
    const from = start + 30 + bytes.readUInt16LE(start + 26) + bytes.readUInt16LE(start + 28);
    const data = zlib.inflateRawSync(bytes.subarray(from, from + packed));
    assert.deepEqual([data.length, zlib.crc32(data)], [size, sum], name);
    files[name] = data.toString('utf8');
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

const plain = (text) => text.replace(/&(lt|gt|quot|amp);/g, (_, name) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[name]);

/** Every sheet as rows of values: texts, and numbers as numbers. */
function sheetRows(files) {
  return Object.keys(files).filter((name) => name.startsWith('xl/worksheets/')).sort().map((name) => (
    [...files[name].matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map(([, row]) => {
      const cells = [];
      for (const [, letter, attributes, content] of row.matchAll(/<c r="([A-Z])\d+"([^>]*)>(.*?)<\/c>/gs)) {
        cells[letter.charCodeAt(0) - 65] = attributes.includes('t="inlineStr"') ? plain(content.replace(/<[^>]+>/g, '')) : Number(content.replace(/<[^>]+>/g, ''));
      }
      return Array.from(cells, (cell) => cell ?? '');
    })));
}

module.exports = { sheetRows, unzip };
