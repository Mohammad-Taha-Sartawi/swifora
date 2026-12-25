// The insurance forms ask «بتأكد؟» only about something that can be saved:
// an empty amount or reason is said on the form first (the owner's review,
// 2026-12-25). The real code of insurance.js on a page of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/public/js/insurance.js'), 'utf8');

function sheet() {
  const asked = [];
  const sent = [];
  const page = vm.createContext({
    document: { addEventListener() {}, getElementById: () => null },
    FormData: class { constructor(form) { this.values = form.values; } entries() { return Object.entries(this.values); } },
    adminConfirm: async (question) => { asked.push(question); return true; },
    askOwnerFirst: async (kind) => { asked.push(kind); return false; },
    adminFetch: async (url, options) => { sent.push([url, JSON.parse(options.body)]); return { ok: true, json: async () => ({ success: true, message: 'تم' }) }; },
    loadAccountInsurance() {},
    shekels: (value) => `${value} ₪`,
    escapeHtml: String,
  });
  vm.runInContext(source, page);
  const submit = async (name, values, dataset = {}) => {
    asked.length = 0;
    sent.length = 0;
    const note = { textContent: '', className: '' };
    page.form = { dataset: { case: 'c1', account: 'a1', user: 'u1', ...dataset }, values, querySelector: () => note, closest: () => null };
    await vm.runInContext(`${name}(form)`, page);
    return { asked: asked.length, sent: sent.length, note: note.textContent };
  };
  return submit;
}

test('a debt with no amount or no reason is not asked about', async () => {
  const submit = sheet();
  const decide = (values, decision = 'debt') => submit('submitInsuranceDecision', values, { decision });
  for (const values of [{ reason: 'رفض' }, { providerAmount: '', storeAmount: '', reason: 'رفض' }, { storeAmount: '0', reason: 'رفض' }]) {
    assert.deepEqual(await decide(values), { asked: 0, sent: 0, note: 'اكتب مبلغ التعويض.' });
  }
  assert.deepEqual(await decide({ storeAmount: '10', reason: ' ' }), { asked: 0, sent: 0, note: 'اكتب السبب: يظهر للزبون.' });
  assert.deepEqual(await decide({ storeAmount: '10', reason: 'رفض' }), { asked: 1, sent: 1, note: 'تم' });
  assert.deepEqual(await decide({}, 'waive'), { asked: 1, sent: 1, note: 'تم' }, 'striking off needs neither');
});

test('nor the other forms of the insurance', async () => {
  const submit = sheet();
  for (const name of ['submitInsuranceCompensate', 'submitInsuranceCredit']) {
    assert.deepEqual(await submit(name, { amount: '', reason: 'سبب' }), { asked: 0, sent: 0, note: 'اكتب المبلغ.' }, name);
    assert.deepEqual(await submit(name, { amount: '5', reason: '' }), { asked: 0, sent: 0, note: 'اكتب السبب.' }, name);
    assert.equal((await submit(name, { amount: '5', reason: 'سبب' })).sent, 1, name);
  }
  assert.deepEqual(await submit('submitInsuranceForgive', { reason: '' }), { asked: 0, sent: 0, note: 'اكتب السبب: يظهر للزبون.' });
  assert.equal((await submit('submitInsuranceForgive', { reason: 'سبب' })).sent, 1);
});
