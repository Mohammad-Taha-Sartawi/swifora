// Numbers are Western 0-9 everywhere in the dashboard and in what the server
// writes (owner, 2026-12-12): no ٠-٩ shown, and none kept when typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function filesUnder(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(rel);
    return /\.(js|ejs)$/.test(entry.name) ? [rel] : [];
  });
}

test('no number or time is formatted with Arabic-Indic digits', () => {
  for (const file of filesUnder('src')) {
    const text = read(file);
    // 'ar' alone is fine for sorting names (localeCompare); a formatter must say latn.
    assert.doesNotMatch(text, /toLocale(?:String|TimeString|DateString)\(\s*'ar(?:-[A-Z]{2})?'/, file);
    assert.doesNotMatch(text, /Intl\.(?:NumberFormat|DateTimeFormat)\(\s*'ar(?:-[A-Z]{2})?'/, file);
  }
});

test('every number box in the dashboard shows 0-9', () => {
  for (const file of ['src/views/admin/index.ejs', 'src/public/js/main.js']) {
    const boxes = read(file).match(/<input[^>]*type="number"[^>]*>/g) || [];
    assert.ok(boxes.length > 0, file);
    for (const box of boxes) assert.match(box, /lang="en"/, `${file}: ${box}`);
  }
});

test('digits typed on an Arabic or Persian keyboard become 0-9', () => {
  const main = read('src/public/js/main.js');
  const source = main.match(/const EASTERN_DIGITS = [^\n]+\r?\nfunction westernDigits\(text\) \{[\s\S]*?\r?\n\}/);
  assert.ok(source, 'westernDigits is in main.js');
  // eslint-disable-next-line no-new-func
  const westernDigits = new Function(`${source[0]}; return westernDigits;`)();
  assert.equal(westernDigits('٠١٢٣٤٥٦٧٨٩'), '0123456789');
  assert.equal(westernDigits('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
  assert.equal(westernDigits('ID ١٢٠٠٣٤ و 0599'), 'ID 120034 و 0599');
  // Every text box and textarea, as it is typed.
  assert.match(main, /document\.addEventListener\('input', \(event\) => \{[\s\S]{0,200}HTMLInputElement \|\| box instanceof HTMLTextAreaElement/);
});
