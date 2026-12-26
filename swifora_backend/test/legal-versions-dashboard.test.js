// «النسخ والموافقات»: the versions, asking for a new acceptance and who
// accepted, as the dashboard draws them (js/legal-versions.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/public/js/legal-versions.js'), 'utf8');
const AT = '2026-12-24T09:00:00.000Z';
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

function open(answers) {
  const calls = [];
  const asked = [];
  const elements = {};
  const element = (id) => (elements[id] ??= {
    innerHTML: '', textContent: '', hidden: true, dataset: {}, on: {},
    addEventListener(name, run) { this.on[name] = run; },
    scrollIntoView() {},
  });
  const page = {};
  const context = vm.createContext({
    URLSearchParams,
    document: { getElementById: element, addEventListener: (name, run) => { page[name] = run; } },
    escapeHtml: (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'),
    formatDisplayDateTime: () => '24/12/2026',
    adminConfirm: async (text) => { asked.push(text); return true; },
    adminFetch: async (url, options = {}) => {
      calls.push([options.method || 'GET', url, options.body && JSON.parse(options.body)]);
      const body = answers[url.split('?')[0]];
      return { ok: true, json: async () => body };
    },
    showPopup: () => {},
    listPageToLoad: (list, wanted) => wanted || 1,
    listPagePastEnd: () => false,
    listPagerHtml: () => '',
  });
  vm.runInContext(source, context);
  const click = (id, dataset) => elements[id].on.click({ target: { closest: () => ({ dataset }) } });
  const submit = (key, roles) => elements.legalVersionsList.on.submit({
    preventDefault() {},
    target: { dataset: { legalAsk: key }, querySelectorAll: () => roles.map((value) => ({ value })) },
  });
  page['admin:page-open']({ detail: { page: 'legal-versions' } });
  return { calls, asked, elements, click, submit };
}

const texts = [
  {
    key: 'terms', title: 'شروط الاستخدام', current: 2, versions: [
      { number: 2, savedAt: AT, savedBy: 'سعاد <b>', asks: [{ role: 'customer', at: AT, told: true }] },
      { number: 1, savedAt: null, savedBy: '', asks: [{ role: 'store', at: AT, told: true }] },
    ],
  },
  { key: 'privacy', title: 'سياسة الخصوصية', current: 1, versions: [{ number: 1, savedAt: null, savedBy: '', asks: [] }] },
];

test('every version with its date and who, and only who was not asked for the newest is offered', async () => {
  const { elements } = open({ '/admin/legal-versions': { texts } });
  await settle();
  const html = elements.legalVersionsList.innerHTML;
  assert.match(html, /نسخة 2 \(اللي بالتطبيق هلأ\)[\s\S]*سعاد &lt;b>/);
  assert.match(html, /النص اللي إجا مع التطبيق/);
  const [terms, privacy] = html.split('سياسة الخصوصية');
  const offered = (part) => [...part.matchAll(/name="role" value="(\w+)"/g)].map((match) => match[1]);
  assert.deepEqual([offered(terms), offered(privacy)], [['provider', 'store'], ['customer', 'provider', 'store']]);
  assert.match(terms, /طلبت موافقة المتاجر على نسخة 1/);
  assert.equal(elements.legalPeople.hidden, true);
});

test('asking says what happens first and sends the version on the screen; nobody chosen sends nothing', async () => {
  const { calls, asked, submit, elements } = open({
    '/admin/legal-versions': { texts }, '/admin/legal-versions/terms/ask': { success: true, message: 'طلبنا' },
  });
  await settle();
  await submit('terms', []);
  assert.deepEqual([asked.length, elements.legalVersionsStatus.dataset.tone], [0, 'error']);
  await submit('terms', ['provider', 'store']);
  assert.match(asked[0], /السائقين والمتاجر|السائقين و/);
  assert.match(asked[0], /بيبيّن مسكّر عند الزبائن/);
  assert.deepEqual(calls.find(([method]) => method === 'POST'), ['POST', '/admin/legal-versions/terms/ask', { number: 2, roles: ['provider', 'store'] }]);
});

test('who accepted: three states with their counts, a name opens its file', async () => {
  const { click, elements, calls } = open({
    '/admin/legal-versions': { texts },
    '/admin/legal-versions/terms/people': {
      counts: { waiting: 1, accepted: 4, old: 7 }, page: 1, pages: 1, total: 1,
      rows: [{ fileId: 'u1', name: '<i>علي', publicId: '60001', accepted: null }],
    },
  });
  await settle();
  await click('legalVersionsList', { legalPeople: 'terms:customer' });
  await settle();
  assert.equal(elements.legalPeople.hidden, false);
  assert.match(elements.legalPeopleStates.innerHTML, /لسا ما وافقوا \(1\)[\s\S]*وافقوا \(4\)[\s\S]*نسخة قديمة أو ما فتح التطبيق \(7\)/);
  assert.match(elements.legalPeopleList.innerHTML, /data-open-account="user:u1"[^>]*>&lt;i>علي/);
  await click('legalPeople', { legalState: 'old' });
  await settle();
  assert.match(calls.at(-1)[1], /role=customer&state=old&page=1/);
});
