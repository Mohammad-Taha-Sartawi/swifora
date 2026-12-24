// The dashboard's money tools of 2026-12-24, run as they are: the window that
// records a payment, «أجّل التجميد», a customer's refusals, and the owner's
// money settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const contactLinks = require('../src/services/contactLinks');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const js = (name) => fs.readFileSync(path.join(__dirname, '../src/public/js', name), 'utf8');
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** main.js's own helpers for popups and open files. */
const popupHelpers = ['showPopup', 'accountFileShown'].map((name) => js('main.js').replace(/\r\n/g, '\n').match(new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}\\n`))[0]).join('');
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };

/** An element that keeps what is set on it and its listeners. */
function element(extra = {}) {
  const listeners = {};
  return {
    value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, dataset: {}, className: '',
    classList: { shown: false, add() { this.shown = true; }, contains: () => false },
    addEventListener(type, run) { listeners[type] = run; },
    fire: (type, event = {}) => listeners[type]({ preventDefault() {}, ...event }),
    ...extra,
  };
}

function page(files, { elements = {}, ...globals } = {}) {
  const document = element({ getElementById: (id) => elements[id] || null });
  class Element {}
  const context = vm.createContext({
    document, Element, escapeHtml, console,
    shekels: (value) => `${Number(value).toFixed(2)} ₪`,
    formatDisplayDate: (value) => `[${value}]`,
    formatDisplayDateTime: (value) => `[${value}]`,
    adminCan: () => true,
    askOwnerFirst: async () => false,
    adminConfirm: async () => true,
    adminAlert: async () => {},
    PAYMENT_PARTIAL_MAX_DAYS: 30,
    ...globals,
  });
  vm.runInContext(popupHelpers + files.map(js).join('\n'), context);
  /** A click on a button with [dataset], through the page's listener. */
  const click = async (selector, dataset) => {
    const button = Object.assign(new Element(), { dataset, disabled: false });
    button.closest = (asked) => (asked === selector ? button : null);
    await document.fire('click', { target: button });
    await settle();
  };
  return { context, document, click };
}
const reply = (body, ok = true) => ({ ok, json: async () => body });

function paymentWindow(row, { owner = true, approval = null } = {}) {
  const radio = { value: 'full' };
  const elements = {
    listModal: element(), listModalTitle: element(), listModalSub: element(), listModalContent: element(),
    driverPayAmount: element(), driverPayDays: element(), driverPayPart: element({ hidden: true }), driverPayError: element(),
    driverPayVia: element(), driverPayNote: element(),
    driverPaymentForm: element({ querySelector: () => radio }),
  };
  const recorded = [];
  const { context } = page(['record-payment.js'], {
    elements,
    adminAccount: { isOwner: owner },
    adminFetch: async () => reply({ driverRows: row ? [row] : [] }),
    myApprovalFor: async () => approval,
    recordDriverPayment: async (...args) => { recorded.push(args); },
  });
  return { context, elements, radio, recorded };
}

test('a payment: the whole due by default, sent with the amount the page showed', async () => {
  const { context, elements, recorded } = paymentWindow({ _id: 'd1', name: '<b>سائق</b>', driverId: '56001', commission: 20, billingStage: 'cycle' });
  await context.openDriverPayment('d1');
  const html = elements.listModalContent.innerHTML;
  assert.match(html, /20\.00 ₪/);
  assert.doesNotMatch(html, /<b>سائق/);
  assert.doesNotMatch(html, /driverPayDays/, 'he is not late: no days are asked');
  assert.match(html, /كاش[\s\S]*تحويل[\s\S]*محفظة/);
  elements.driverPayVia.value = 'cash';
  elements.driverPayNote.value = '  وصل   7 ';
  await elements.driverPaymentForm.fire('submit');
  assert.deepEqual(JSON.parse(JSON.stringify(recorded)), [['d1', '<b>سائق</b>', { kind: 'full', due: 20, payVia: 'cash', note: 'وصل 7' }]]);
});

test('a payment: a part of it, with days for the rest only when he is late', async () => {
  const { context, elements, radio, recorded } = paymentWindow({ _id: 'd1', name: 'سائق', commission: 20, billingStage: 'frozen' });
  await context.openDriverPayment('d1');
  assert.match(elements.listModalContent.innerHTML, /بينفتح حسابه/);
  radio.value = 'partial';
  elements.driverPaymentForm.fire('change');
  assert.equal(elements.driverPayPart.hidden, false);
  for (const amount of ['', '0', '20', '25']) {
    elements.driverPayAmount.value = amount;
    await elements.driverPaymentForm.fire('submit');
    assert.match(elements.driverPayError.textContent, /اكتب مبلغ أقل/);
  }
  elements.driverPayAmount.value = '12';
  elements.driverPayDays.value = '40';
  await elements.driverPaymentForm.fire('submit');
  assert.match(elements.driverPayError.textContent, /كم يوم/);
  assert.equal(recorded.length, 0);
  elements.driverPayDays.value = '4';
  await elements.driverPaymentForm.fire('submit');
  assert.deepEqual(JSON.parse(JSON.stringify(recorded[0][2])), { kind: 'partial', due: 20, payVia: '', note: '', amount: 12, graceDays: 4 });
});

test('a payment: nothing owed, and what the owner approved is filled in', async () => {
  const none = paymentWindow({ _id: 'd1', name: 'سائق', commission: 0 });
  await none.context.openDriverPayment('d1');
  assert.match(none.elements.listModalContent.innerHTML, /ما على هالسائق مستحقات/);
  const staff = paymentWindow({ _id: 'd1', name: 'سائق', commission: 20, billingStage: 'cycle' }, {
    owner: false,
    approval: { status: 'approved', details: { payKind: 'partial', amount: 12, payVia: 'wallet', note: '"7"' } },
  });
  await staff.context.openDriverPayment('d1');
  const html = staff.elements.listModalContent.innerHTML;
  assert.match(html, /value="partial" checked/);
  assert.match(html, /id="driverPayAmount"[^>]*value="12"/);
  assert.match(html, /value="wallet" selected/);
  assert.match(html, /value="&#34;7&#34;"/);
});

test('a payment: a part that leaves under a shekel is filled in as it was approved', async () => {
  const open = async (details) => {
    const staff = paymentWindow({ _id: 'd1', name: 'سائق', commission: 20.4, billingStage: 'cycle' }, { owner: false, approval: { status: 'approved', details } });
    await staff.context.openDriverPayment('d1');
    return staff.elements.listModalContent.innerHTML;
  };
  assert.match(await open({ payKind: 'full', amount: 20.2 }), /value="partial" checked[\s\S]*id="driverPayAmount"[^>]*value="20.2"/);
  assert.match(await open({ payKind: 'full', amount: 20 }), /value="full" checked/);
});

test('a store payment: what the owner approved is filled in for the staff member', async () => {
  const fill = async (approval, { opened = 's1' } = {}) => {
    const names = ['storeBillingPayKind', 'storeBillingPayAmount', 'storeBillingGraceDays', 'storePayVia', 'storePayNote'];
    const elements = Object.fromEntries(names.map((name) => [name, element()]));
    elements.storeBillingPayKind.value = 'full';
    const { context } = page(['record-payment.js'], { elements, storeBillingOpenId: opened, myApprovalFor: async () => approval });
    await context.fillApprovedStorePayment('s1', { owed: 30.5, payable: 30 });
    return names.map((name) => elements[name].value);
  };
  const part = { status: 'approved', details: { amount: 10, graceDays: 4, payVia: 'cash', note: 'وصل 7' } };
  assert.deepEqual(await fill(part), ['partial', 10, 4, 'cash', 'وصل 7']);
  assert.deepEqual(await fill({ status: 'approved', details: { amount: 30, graceDays: null, payVia: '', note: 'كاش' } }), ['full', '', '', '', 'كاش']);
  for (const [approval, options] of [[null], [{ ...part, status: 'pending' }], [part, { opened: 's2' }]]) {
    assert.deepEqual(await fill(approval, options), ['full', '', '', '', '']);
  }
});

test('«أجّل التجميد»: the buttons, who and until when', () => {
  const { context } = page(['freeze-postponement.js'], { adminCan: (permission) => permission === 'commissions.view' });
  const none = context.postponeButtons('drivers', 'd1', 'سائق "1"', null);
  assert.match(none, /أجّل التجميد/);
  assert.doesNotMatch(none, /إلغاء التأجيل/);
  assert.match(none, /data-name="سائق &#34;1&#34;"/);
  assert.match(context.postponeButtons('drivers', 'd1', 'سائق', { until: 'x' }), /غيّر التأجيل[\s\S]*إلغاء التأجيل/);
  assert.equal(context.postponeButtons('stores', 's1', 'متجر', null), '', 'without the permission');
  assert.equal(context.postponedText(null), '');
  assert.equal(context.postponedText({ until: 'يوم', by: '<i>' }), 'تأجّل التجميد لحد [يوم] · أجّله &#60;i&#62;');
});

test('«أجّل التجميد»: asks for the days, and a staff member asks the owner', async () => {
  let answer = '٧';
  let ownerFirst = false;
  const sent = [];
  const asked = [];
  const alerts = [];
  const { click } = page(['freeze-postponement.js'], {
    adminPrompt: async () => answer,
    adminAlert: async (text) => { alerts.push(text); },
    askOwnerFirst: async (...args) => { asked.push(args); return ownerFirst; },
    adminFetch: async (url, options) => { sent.push([url, options.method, JSON.parse(options.body)]); return reply({ message: 'تأجّل' }); },
  });
  const press = (mode) => click('[data-freeze-postpone]', { freezePostpone: mode, kind: 'stores', id: 's1', name: 'متجر' });
  await press('postpone');
  assert.deepEqual(sent, [['/admin/stores/s1/freeze-postponement', 'PUT', { mode: 'postpone', days: 7 }]]);
  assert.equal(asked[0][0], 'storePostpone');
  assert.deepEqual(alerts, ['تأجّل']);
  await press('cancel');
  assert.deepEqual(sent[1][2], { mode: 'cancel' });
  for (answer of ['0', '31', 'x', null]) await press('postpone');
  assert.equal(sent.length, 2);
  answer = '5';
  ownerFirst = true;
  await press('postpone');
  assert.equal(sent.length, 2, 'the request went to the owner instead');
});

test('refusals: only for who has some, the restart only when some count', () => {
  const globals = {
    accountSection: ({ title, fields, actions }) => `${title}${fields}${actions.join('')}`,
    accountFields: (rows) => rows.filter(Boolean).map((row) => row.join(': ')).join('|'),
  };
  const section = (user, can = () => true) => page(['store-refusals.js'], { ...globals, adminCan: can }).context.storeRefusalsSection(user);
  assert.equal(section({ refusalsTotal: 0 }), '');
  const some = { _id: 'c1', refusalsTotal: 3, refusalCount: 1, refusalFreezeAt: 2 };
  assert.match(section(some), /<strong>1<\/strong>[\s\S]*يوصل 2[\s\S]*كلها من الأول: 3[\s\S]*ابدأ العدّ من صفر/);
  assert.doesNotMatch(section({ ...some, refusalCount: 0 }), /ابدأ العدّ من صفر/);
  assert.doesNotMatch(section(some, () => false), /ابدأ العدّ من صفر/);
});

test('refusals: the list names the day, the order and the store; the restart asks first', async () => {
  const elements = { listModal: element(), listModalTitle: element(), listModalSub: element(), listModalContent: element() };
  let yes = false;
  const calls = [];
  const { click } = page(['store-refusals.js'], {
    elements,
    adminConfirm: async () => yes,
    searchUserById: (id) => calls.push(`open ${id}`),
    adminFetch: async (url, options = {}) => {
      calls.push(`${options.method || 'GET'} ${url}`);
      return reply({ success: true, message: 'تم', refusals: [{ at: 'اليوم', orderNumber: 'A1B2', storeName: '<متجر>', reason: 'رفض الاستلام', counted: false }] });
    },
  });
  await click('[data-refusals]', { refusals: 'list', id: 'c1' });
  assert.match(elements.listModalContent.innerHTML, /\[اليوم\][\s\S]*#A1B2[\s\S]*&#60;متجر&#62;[\s\S]*رفض الاستلام[\s\S]*قبل ما انبدأ/);
  await click('[data-refusals]', { refusals: 'restart', id: 'c1' });
  assert.equal(calls.length, 1, 'said no');
  yes = true;
  await click('[data-refusals]', { refusals: 'restart', id: 'c1' });
  assert.deepEqual(calls.slice(1), ['POST /admin/users/c1/store-refusals/restart', 'open c1']);
});

test('«تواصل معنا»: every box of the form is filled, asked about and sent', async () => {
  const submit = element();
  const form = element({ querySelector: () => submit, parentElement: { querySelector: () => element() } });
  const html = read('src/views/admin/index.ejs').match(/<form id="contactLinksForm"[\s\S]*?<\/form>/)[0];
  const boxes = [...html.matchAll(/<input id="(\w+)"/g)].map((match) => match[1]);
  const elements = { contactLinksForm: form, ...Object.fromEntries(boxes.map((id) => [id, element()])) };
  const keys = Object.keys(contactLinks.DEFAULT);
  const value = Object.fromEntries(keys.map((key) => [key, `old ${key}`]));
  const questions = [];
  const sent = [];
  const { document } = page(['money-settings.js'], {
    elements,
    adminConfirm: async (text) => { questions.push(text); return true; },
    adminFetch: async (url, options) => { if (options) sent.push(JSON.parse(options.body)); return reply({ success: true, value, version: 3 }); },
  });
  document.fire('admin:page-open', { detail: { page: 'contact-links' } });
  await settle();
  // The boxes stand in the order the app shows them in.
  assert.deepEqual(boxes.map((id) => elements[id].value), keys.map((key) => `old ${key}`));
  elements.contactThreads.value = '';
  form.fire('submit', { currentTarget: form });
  await settle();
  assert.match(questions[0], /ثريدز: من «old threads» إلى «فاضي»/);
  assert.deepEqual(sent, [{ ...value, threads: '', version: 3 }]);
});

test('settings: opened, asked «من … إلى …», saved over the version that was read', async () => {
  const submit = element();
  const message = element();
  const form = element({ querySelector: () => submit, parentElement: { querySelector: () => message } });
  const elements = { offerPricingForm: form, offerMinPrice: element(), ...Object.fromEntries([1, 2, 3, 4].map((n) => [`offerQuick${n}`, element()])) };
  const questions = [];
  const sent = [];
  let answer = reply({ success: true, value: { minPrice: 9, quickPrices: [9, 12] }, version: 0 });
  const { document } = page(['money-settings.js'], {
    elements,
    adminConfirm: async (text) => { questions.push(text); return true; },
    adminFetch: async (url, options) => { if (options) sent.push([url, JSON.parse(options.body)]); return answer; },
  });
  document.fire('admin:page-open', { detail: { page: 'offer-pricing' } });
  assert.equal(submit.disabled, true, 'nothing can be saved before it is read');
  await settle();
  assert.deepEqual([elements.offerMinPrice.value, elements.offerQuick2.value, elements.offerQuick3.value], [9, 12, '']);
  const save = async () => { form.fire('submit', { currentTarget: form }); await settle(); };
  await save();
  assert.equal(message.textContent, 'ما تغيّر إشي.');
  elements.offerMinPrice.value = '10';
  elements.offerQuick1.value = '10';
  answer = reply({ success: false, message: 'حدا غيّره' }, false);
  await save();
  assert.match(questions[0], /أقل سعر توصيل: من «9 ₪» إلى «10 ₪»\nأزرار الأسعار: من «9، 12» إلى «10، 12»/);
  assert.deepEqual(sent, [['/admin/money-settings/offer-pricing', { minPrice: '10', quickPrices: ['10', '12'], version: 0 }]]);
  assert.equal(message.textContent, 'حدا غيّره');
  answer = reply({ success: true, message: 'تمام', value: { minPrice: 10, quickPrices: [10, 12] }, version: 1 });
  await save();
  assert.equal(message.textContent, 'انحفظ. تمام');
  await save();
  assert.equal(sent.length, 2, 'nothing left to change');
});

test('«رجّع للعادي» of the payment code hours: asked about, then saved as any change', async () => {
  const buttons = { 'button[type="submit"]': element(), '[data-settings-usual]': element() };
  const form = element({ querySelector: (selector) => buttons[selector], parentElement: { querySelector: () => element() } });
  const usual = buttons['[data-settings-usual]'];
  const elements = { paymentCodeHoursForm: form, paymentCodeHours: element() };
  const questions = [];
  const sent = [];
  const { document } = page(['money-settings.js'], {
    elements,
    adminConfirm: async (text) => { questions.push(text); return true; },
    adminFetch: async (url, options) => {
      const body = options ? JSON.parse(options.body) : { hours: 48 };
      if (options) sent.push(body);
      return reply({ success: true, value: { hours: Number(body.hours) }, defaultValue: { hours: 24 }, version: 2 });
    },
  });
  document.fire('admin:page-open', { detail: { page: 'payment-code-hours' } });
  await settle();
  assert.equal(elements.paymentCodeHours.value, 48);
  usual.fire('click', { currentTarget: { form } });
  await settle();
  assert.match(questions[0], /من «48 ساعة» إلى «24 ساعة»/);
  assert.deepEqual(sent.map(({ hours, version }) => [Number(hours), version]), [[24, 2]]);
  assert.match(read('src/views/admin/index.ejs'), /id="paymentCodeHoursForm"[\s\S]{0,700}data-settings-usual/);
});
