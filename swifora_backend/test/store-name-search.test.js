// The search at the top of تسوّق (integration/store-search.integration.js
// runs it on a real database): typed text is never a pattern, and the
// Arabic letters people write either way match each other.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { storeNamePattern, isSearchLongEnough, SEARCH_MIN } = require('../src/services/storeNameSearch');

const finds = (search, name) => new RegExp(storeNamePattern(search), 'i').test(name);

test('alef forms, taa marbuta / haa and alef maqsura / yaa match each other', () => {
  assert.ok(finds('احمد', 'مطعم أحمد'));
  assert.ok(finds('أحمد', 'مطعم احمد'));
  assert.ok(finds('اسراء', 'صيدلية إسراء'));
  assert.ok(finds('الآمال', 'مخبز الامال'));
  assert.ok(finds('الزهره', 'حلويات الزهرة'));
  assert.ok(finds('الزهرة', 'حلويات الزهره'));
  assert.ok(finds('مستشفي', 'صيدلية مستشفى'));
  assert.ok(finds('مستشفى', 'صيدلية مستشفي'));
  assert.ok(finds('pizza', 'PIZZA House'));
  assert.ok(!finds('احمد', 'مطعم محمود'));
  assert.ok(!finds('الزهرة', 'حلويات الزهر'));
});

test('what is typed is matched as written, never as a pattern', () => {
  assert.ok(!finds('.*', 'مطعم الزيتون'));
  assert.ok(finds('a.b', 'a.b store'));
  assert.ok(!finds('a.b', 'axb store'));
  assert.ok(finds('(1)', 'فرع (1)'));
  assert.equal(storeNamePattern('[ا]'), '\\[[اأإآ]\\]');
});

test('two letters at least', () => {
  assert.equal(SEARCH_MIN, 2);
  assert.equal(isSearchLongEnough(''), false);
  assert.equal(isSearchLongEnough(' ا '), false);
  assert.equal(isSearchLongEnough('اب'), true);
  assert.equal(isSearchLongEnough('ab'), true);
});
