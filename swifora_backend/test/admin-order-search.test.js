// The orders page search (services/orderSearch.js): short order number,
// customer / driver ID and phone numbers written any way, besides the
// description. Patterns are built from the digits only, anchored and
// bounded.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backendRoot = path.resolve(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(backendRoot, file), 'utf8');

const {
  searchText,
  shortOrderNumber,
  wholePhonePattern,
  accountNumber,
} = require('../src/services/orderSearch');

test('the short order number is the 8 characters the dashboard shows', () => {
  assert.equal(searchText('#1A2B3C4D'), '1A2B3C4D');
  assert.equal(searchText('طلب #1a2b3c4d'), '1a2b3c4d');
  assert.equal(searchText('  # 1a2b3c4d '), '1a2b3c4d');
  assert.equal(shortOrderNumber('1A2B3C4D'), '1a2b3c4d');
  assert.equal(shortOrderNumber('1a2b3c4'), '');
  assert.equal(shortOrderNumber('1a2b3c4d5'), '');
  assert.equal(shortOrderNumber('zzzzzzzz'), '');
  // The dashboard's label is the end of the id, and it opens the order.
  assert.match(read('src/public/js/main.js'), /<td>\$\{quickOrderLink\(id, id\.slice\(-8\)\)\}<\/td>/);
});

test('the account ID: digits, "ID 1234" or "id:1234"', () => {
  assert.equal(accountNumber(searchText('ID 12345')), '12345');
  assert.equal(accountNumber(searchText('id:12345')), '12345');
  assert.equal(accountNumber(searchText('12345')), '12345');
  assert.equal(accountNumber(searchText('12a45')), '');
});

test('a phone number matches however it was written and saved', () => {
  const variants = [
    '0599123456', '0599 123 456', '059-912-3456', '+970599123456', '+972 599 123 456',
    '00970599123456', '(0599) 123456', '٠٥٩٩١٢٣٤٥٦',
  ];
  const stored = ['0599123456', '+970599123456', '+972599123456', '0599 123 456', '059-912-3456', '599123456'];
  for (const variant of variants) {
    const pattern = wholePhonePattern(variant);
    assert.ok(pattern, variant);
    assert.ok(pattern.startsWith('^') && pattern.endsWith('$'), 'anchored');
    const regex = new RegExp(pattern);
    for (const number of stored) assert.ok(regex.test(number), `${variant} ~ ${number}`);
    assert.ok(!regex.test('0599123457'), 'another number');
    assert.ok(!regex.test('10599123456'), 'not a part of a longer number');
  }
  // Not a whole phone number: no phone search.
  for (const text of ['599123', '12345', 'Bread', '+97', '05991234567890123', '0599123456x']) {
    assert.equal(wholePhonePattern(text), null, text);
  }
});

test('the phone pattern stays fast on hostile text', () => {
  const pattern = new RegExp(wholePhonePattern('0599123456'));
  const started = Date.now();
  for (const text of ['0'.repeat(5000), `${'5 '.repeat(3000)}x`, `+970${'-'.repeat(5000)}599123456!`]) {
    assert.equal(pattern.test(text), false);
  }
  assert.ok(Date.now() - started < 500);
});

test('the route uses the search, and the search box says what can be searched', () => {
  const route = read('src/routes/adminOrders.js');
  assert.match(route, /const search = await orderSearchFilter\(q\);/);
  const service = read('src/services/orderSearch.js');
  assert.match(service, /\.limit\(MAX_ACCOUNTS\)/);
  assert.match(service, /\$regex: escapeRegex\(query\)/);

  const index = read('src/views/admin/index.ejs');
  assert.match(index, /id="orderSearchInput"[^>]*placeholder="رقم الطلب، أو ID الزبون أو السائق، أو رقم الهاتف، أو وصف الطلب"/);
  assert.match(index, /id="orderSearchInput"[^>]*aria-describedby="orderSearchHelp"/);
  assert.match(index, /<p class="search-help" id="orderSearchHelp">[^<]*رقم الطلب زي ما هو بالقائمة[^<]*\(ID\)[^<]*رقم التلفون[^<]*وصف الطلب/);
  assert.match(read('src/public/css/style.css'), /\.search-help \{/);
});
