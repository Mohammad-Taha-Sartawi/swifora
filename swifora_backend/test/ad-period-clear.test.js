// «يبدأ / ينتهي» said plainly in the ads list (the owner, 2026-12-21:
// «دائم» and a bare date were not clear): the day's name, the date and
// time in Palestine, and how long until it starts or ends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const main = fs.readFileSync(path.join(__dirname, '..', 'src/public/js/main.js'), 'utf8').replace(/\r\n/g, '\n');
const fnIn = (name) => {
  const match = main.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
};

const context = { escapeHtml: (s) => String(s) };
vm.createContext(context);
vm.runInContext([
  "const PALESTINE_TIME_ZONE = 'Asia/Hebron';",
  "let adminTimeFormat = '12h';",
  'let palestineFormatter = null;',
  main.match(/const AD_WEEKDAYS = \[[^\]]+\];/)[0],
  ...['palestineParts', 'isCalendarDate', 'toDisplayDateValue', 'formatDisplayDate', 'formatDisplayTime',
    'adDay', 'adDayAndTime', 'adCount', 'minutesCount', 'adTimeSpan', 'adPeriodItem', 'adPeriodHtml'].map(fnIn),
].join('\n'), context);
const run = (code) => vm.runInContext(code, context);
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const NOW = '2026-12-21T21:50:00.000Z'; // Monday 23:50 in Palestine

test('the day name, date and time are Palestine time', () => {
  // 21:59 UTC on 20/1/2027 is 23:59 on Wednesday in Palestine.
  assert.equal(run("adDayAndTime('2027-01-20T21:59:00.000Z')").replace('\u200E', ''), 'الأربعاء 20/01/2027 · 11:59 PM');
  // 22:30 UTC on Monday 21/12 is already Tuesday 22/12 there.
  assert.match(run("adDayAndTime('2026-12-21T22:30:00.000Z')"), /^الثلاثاء 22\/12\/2026/);
});

test('lengths of time read naturally in Arabic', () => {
  const span = (ms) => run(`adTimeSpan(${ms})`);
  const H = 3600 * 1000;
  assert.equal(span(29 * 24 * H), '29 يوم');
  assert.equal(span(5 * 24 * H), '5 أيام');
  assert.equal(span(2 * 24 * H + 5 * H), 'يومين و5 ساعات');
  assert.equal(span(24 * H + H), 'يوم وساعة');
  assert.equal(span(2 * H), 'ساعتين');
  assert.equal(span(11 * H), '11 ساعة');
  assert.equal(span(2 * 60000), 'دقيقتين');
  assert.equal(span(10), 'دقيقة');
});

test('an ad running now: started when added, ends on a day with time left', () => {
  const html = run(`adPeriodHtml({ createdAt: '2026-12-21T21:06:29.524Z', endsAt: '2027-01-20T21:59:00.000Z' }, new Date('${NOW}'))`);
  const t = text(html).replace(/\u200E/g, '');
  assert.match(t, /يبدأ من أول ما انضاف الإثنين 21\/12\/2026 · 11:06 PM/);
  assert.match(t, /ينتهي الأربعاء 20\/01\/2027 الساعة 11:59 PM باقي 30 يوم/);
  assert.doesNotMatch(html, /ending|ended|دائم/);
});

test('a coming ad says when it starts; an ad near its end is marked', () => {
  const coming = run(`adPeriodHtml({ startsAt: '2026-12-24T08:00:00.000Z', endsAt: '2027-01-05T08:00:00.000Z' }, new Date('${NOW}'))`);
  assert.match(text(coming), /يبدأ الخميس 24\/12\/2026 الساعة/);
  assert.match(text(coming), /بيبلّش بعد يومين و10 ساعات/);
  assert.doesNotMatch(coming, /ending/);

  const html = run(`adPeriodHtml({ startsAt: '2026-12-20T08:00:00.000Z', endsAt: '2026-12-23T21:00:00.000Z' }, new Date('${NOW}'))`);
  assert.match(text(html), /باقي يوم و23 ساعة/);
  assert.match(html, /ad-period-left ending/, 'less than 3 days left');
});

test('an ended ad says so, and that it no longer shows', () => {
  const html = run(`adPeriodHtml({ startsAt: '2026-12-01T08:00:00.000Z', endsAt: '2026-12-18T21:50:00.000Z' }, new Date('${NOW}'))`);
  const t = text(html);
  assert.match(t, /بدأ الثلاثاء 01\/12\/2026/);
  assert.match(t, /انتهى الجمعة 18\/12\/2026/);
  assert.match(t, /خلص من 3 أيام · ما عاد يطلع بالتطبيق/);
  assert.match(html, /ad-period-left ended/);
});

test('the ads list uses it instead of «دائم»', () => {
  assert.match(main, /<td>\$\{adPeriodHtml\(ad\)\}/);
});
