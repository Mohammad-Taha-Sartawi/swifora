// Cleanup 2026-12-04: code nothing used had piled up: src/data/cities.js
// (an old copy of the location data nobody required), the axios package
// (installed on the server with every release, never required) and
// citiesMap in the dashboard script (a third copy of the cities, never
// read). These checks keep new leftovers from piling up again.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const read = (file) => fs.readFileSync(file, 'utf8');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const serverFiles = walk(SRC).filter((file) => file.endsWith('.js')
  && !file.includes(`${path.sep}public${path.sep}`));
const serverCode = new Map(serverFiles.map((file) => [file, read(file)]));
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('every server file is required by another one', () => {
  const unused = serverFiles.filter((file) => {
    // The entry point, and scripts that are run by hand (npm run ...).
    if (file === path.join(SRC, 'index.js') || file.includes(`${path.sep}scripts${path.sep}`)) return false;
    const name = escape(path.basename(file, '.js'));
    const required = new RegExp(`require\\(['"][^'"]*/${name}(\\.js)?['"]\\)`);
    return ![...serverCode].some(([other, code]) => other !== file && required.test(code));
  });
  assert.deepEqual(unused.map((file) => path.relative(ROOT, file).split(path.sep).join('/')), []);
});

test('every dependency is required by the server', () => {
  const { dependencies } = JSON.parse(read(path.join(ROOT, 'package.json')));
  const all = [...serverCode.values()].join('\n');
  const unused = Object.keys(dependencies).filter((name) => {
    // Express loads the view engine by its name.
    if (name === 'ejs') return !/app\.set\('view engine', 'ejs'\)/.test(serverCode.get(path.join(SRC, 'index.js')));
    return !new RegExp(`require\\(['"]${escape(name)}(/[^'"]*)?['"]\\)`).test(all);
  });
  assert.deepEqual(unused, []);
});

test('every top-level name of the dashboard script is used', () => {
  const main = read(path.join(SRC, 'public', 'js', 'main.js'));
  const elsewhere = walk(path.join(SRC, 'public')).concat(walk(path.join(SRC, 'views')))
    .filter((file) => /\.(js|ejs)$/.test(file) && !file.endsWith(`${path.sep}main.js`))
    .map(read)
    .join('\n');
  const names = [...main.matchAll(/^(?:const|let|var|function|async function)\s+([A-Za-z_$][\w$]*)/gm)]
    .map((match) => match[1]);
  assert.ok(names.length > 100, 'the script was read');
  const unused = names.filter((name) => {
    const word = new RegExp(`(?<![\\w$.])${escape(name)}(?![\\w$])`, 'g');
    return (main.match(word) || []).length <= 1 && !word.test(elsewhere);
  });
  assert.deepEqual(unused, []);
});
