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

// Cleanup 2026-12-04 (2): the dashboard style sheet kept the styles of
// screens and buttons long gone (23 classes, 5 presentation rules and the
// animation of a spinner nobody showed).
test('every style of the dashboard is used by a page', () => {
  const css = read(path.join(SRC, 'public', 'css', 'style.css')).replace(/\/\*[\s\S]*?\*\//g, '');
  const pages = ['views', 'public/js', 'routes', 'services']
    .flatMap((dir) => walk(path.join(SRC, ...dir.split('/'))))
    .filter((file) => /\.(ejs|js|html)$/.test(file))
    .map(read)
    .join('\n');
  const classes = [...new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((match) => match[1]))];
  assert.ok(classes.length > 300, 'the style sheet was read');
  const unusedClasses = classes.filter((name) => !new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`).test(pages));
  assert.deepEqual(unusedClasses, []);

  const presentations = [...new Set([...css.matchAll(/data-presentation="(p\d+)"/g)].map((match) => match[1]))];
  assert.deepEqual(presentations.filter((name) => !pages.includes(`data-presentation="${name}"`)), []);

  const animations = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((match) => match[1]);
  assert.deepEqual(animations.filter((name) => !new RegExp(`animation[\\w-]*:[^;}]*\\b${escape(name)}\\b`).test(css)), []);
});

// Cleanup 2026-12-04 (17): helpers, a list and a field that nothing read
// were still in the server (canReturn, hasProviderDocumentUploads,
// STAFF_DOCUMENT_CONTENT_TYPES, DRIVER_CATEGORIES, and canCancelOrResend,
// isProviderAvailable and resetOrder that only their own tests called;
// User.complaints, never written).
test('every name a server file exports is used by the server', () => {
  // Hooks the tests use to swap a dependency, and names kept until the
  // owner decides on them.
  const kept = new Set([
    'MAX_PROVIDER_BOOTSTRAP_PASSWORD_LENGTH',
    'generateTotpCode',
    'verifyTotpCode',
    'STATES',
    'inspectProviderDocumentFiles',
    'setRefreshWaitMs',
  ]);
  const unused = [];
  for (const [file, code] of serverCode) {
    const exported = code.match(/module\.exports\s*=\s*\{([\s\S]*?)\n\};?/);
    if (!exported) continue;
    const names = [...exported[1].matchAll(/^\s*([A-Za-z_$][\w$]*)\s*[,:\r\n]/gm)].map((match) => match[1]);
    for (const name of names) {
      if (kept.has(name) || /ForTest(s|ing)$/.test(name)) continue;
      const word = new RegExp(`\\b${escape(name)}\\b`, 'g');
      const inner = (code.match(word) || []).length > 2;
      const outside = [...serverCode].some(([other, text]) => other !== file && new RegExp(`\\b${escape(name)}\\b`).test(text));
      if (!inner && !outside) unused.push(`${path.relative(ROOT, file).split(path.sep).join('/')} ${name}`);
    }
  }
  assert.deepEqual(unused, []);
});

test('an account has no complaints list (nothing ever wrote it)', () => {
  const User = require('../src/models/User');
  assert.ok(!User.schema.paths.complaints, 'User.complaints is back in the schema');
});
