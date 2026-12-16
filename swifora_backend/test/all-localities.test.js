const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const data = require('../src/data/palestine-locations.json');
const areas = require('../src/public/data/areas.json');
const { CITIES_BY_GOVERNORATE } = require('../src/services/palestineCities');

const PREVIOUS = {
  'Al-Bireh': 'Ramallah', 'Gaza City': 'Gaza', Battir: 'Bethlehem', "Bani Na'im": 'Hebron',
  'Abu Dis': 'Jerusalem (Quds)', 'Al-Dawha': 'Bethlehem', 'East Jerusalem': 'Jerusalem (Quds)',
  'Abasan al-Saghira': 'Khan Yunis', Sarta: 'Salfit',
};

test('every place the app already had keeps its stored name and governorate', () => {
  for (const [city, gov] of Object.entries(PREVIOUS)) {
    const g = data.governorates.find((x) => x.name === gov);
    assert.ok(g.cities.some((c) => c.name === city), `${gov}: ${city}`);
  }
});

test('no place appears twice inside one governorate (by value or by Arabic name)', () => {
  for (const g of data.governorates) {
    const names = g.cities.map((c) => c.name);
    assert.equal(new Set(names).size, names.length, g.name);
    const natives = g.cities.map((c) => c.native);
    assert.equal(new Set(natives).size, natives.length, g.name);
  }
});

test('the big villages are there now', () => {
  const has = (gov, ar) => data.governorates.find((g) => g.native === gov).cities.some((c) => c.native === ar);
  for (const [gov, ar] of [['الخليل', 'بني نعيم'], ['الخليل', 'الرماضين'], ['جنين', 'برقين'], ['نابلس', 'زعترة'], ['رام الله', 'بيرزيت'],
    ['القدس', 'العيسوية'], ['طوباس', 'طمون'], ['شمال غزة', 'السيافا'], ['أريحا', 'النويعمة']]) {
    assert.ok(has(gov, ar), `${gov}: ${ar}`);
  }
});

test('the dashboard forms get the same villages with their Arabic names', () => {
  for (const state of areas.states) {
    const list = CITIES_BY_GOVERNORATE[state.name];
    if (!list) { assert.equal(state.cities.length, 0, state.name); continue; }
    assert.deepEqual(state.cities, list, state.name);
    assert.equal(state.natives.length, state.cities.length, state.name);
    for (const ar of state.natives) assert.match(ar, /^[؀-ۿ\s]+$/, ar);
  }
});

test('the dashboard shows the Arabic name and keeps the stored value', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8');
  assert.match(src, /option\.value = city;\s*option\.textContent = label\(city\);/);
  assert.match(src, /localeCompare\(label\(b\), 'ar'\)/);
});

test('the dashboard village search narrows the list and picks the first match', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8');
  const start = src.indexOf('function normalizeAreaSearch(');
  const end = src.indexOf('// Empties and shuts the search box');
  assert.ok(start > 0 && end > start);
  const { normalizeAreaSearch, filterAreaOptions } = new Function(
    `${src.slice(start, end)}; return { normalizeAreaSearch, filterAreaOptions };`,
  )();
  const options = [['', 'اختر القرية أو المدينة...'], ['رام الله والبيرة', 'من رام الله والبيرة نفسها'],
    ['Al-Bireh', 'البيرة'], ['Bir Zeit', 'بيرزيت'], ['Beitunia', 'بيتونيا']]
    .map(([value, textContent]) => ({ value, textContent, hidden: false }));
  const select = { options, value: '' };

  filterAreaOptions(select, 'بيرز');
  assert.equal(select.value, 'Bir Zeit');
  assert.deepEqual(options.filter((o) => o.value && !o.hidden).map((o) => o.value), ['Bir Zeit']);

  filterAreaOptions(select, 'beitunia');
  assert.equal(select.value, 'Beitunia');

  filterAreaOptions(select, 'لا يوجد');
  assert.equal(select.value, '');

  filterAreaOptions(select, '');
  assert.ok(options.every((o) => !o.hidden));
  assert.equal(normalizeAreaSearch('أَرِيحا'), normalizeAreaSearch('اريحا'));
});

test('each village list in the dashboard has its search box', () => {
  const ejs = fs.readFileSync(path.join(__dirname, '../src/views/admin/index.ejs'), 'utf8');
  assert.match(ejs, /id="driverAreaSelectSearch"[^>]*>\s*<select name="driverArea" id="driverAreaSelect"/);
  assert.match(ejs, /id="storeAreaSelectSearch"[^>]*>\s*<select name="area" id="storeAreaSelect"/);
});
