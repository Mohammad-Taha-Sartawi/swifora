'use strict';

// The owner's names for the support lines and the sentence that ends a
// conversation (services/supportNames.js), and their form.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const names = require('../src/services/supportNames');
const { signatureOfVoice } = require('../src/services/supportVoice');
const { openPage } = require('./pageDom');

const parse = (change) => names.parse({ ...names.DEFAULT, ...change });

test('the usual names are taken as they are, and changing nothing says nothing', () => {
  assert.deepEqual(parse({}).value, { ...names.DEFAULT, names: [...names.DEFAULT.names] });
  assert.deepEqual(names.changes(names.DEFAULT, parse({}).value), []);
  assert.deepEqual(names.changes(names.DEFAULT, parse({ names: ['ريم', 'سما'], aiMore: 'من سويفورا' }).value), [
    { label: 'الأسماء', from: 'ريم، لانا، دانة، شهيناز، جنى', to: 'ريم، سما' },
    { label: 'إضافة على صفة المساعدة', from: 'فاضي', to: 'من سويفورا' },
  ]);
});

test('one name at least, letters only, none twice; the sentence is not empty', () => {
  assert.match(parse({ names: ['  ', ''] }).error, /واحد على الأقل/);
  assert.match(parse({ names: 'ريم' }).error, /واحد على الأقل/);
  assert.match(parse({ names: ['ريم', ' ريم '] }).error, /مرتين/);
  assert.match(parse({ names: ['<b>ريم'] }).error, /حروف بس/);
  assert.match(parse({ names: Array.from({ length: 21 }, (_, i) => `اسم ${'ا'.repeat(i + 1)}`) }).error, /20/);
  assert.match(parse({ managerName: '' }).error, /اسم المدير/);
  assert.match(parse({ staffTitle: 'ص'.repeat(31) }).error, /30/);
  assert.match(parse({ endText: 'خلص' }).error, /10/);
  assert.match(parse({ endText: 'خ'.repeat(301) }).error, /300/);
});

test('the assistant is always said to be artificial intelligence', () => {
  const { value } = parse({ aiName: 'سما', aiMore: 'من سويفورا' });
  assert.deepEqual(names.namesFrom(value).titles.ai, { title: 'مساعدة ذكاء اصطناعي من سويفورا', name: 'سما' });
  // A title sent to the server instead of the words after it changes nothing.
  assert.equal(names.namesFrom(parse({ aiTitle: 'موظفة' }).value).titles.ai.title, 'مساعدة ذكاء اصطناعي');
  for (const change of [{ aiMore: 'مش حقيقي' }, { aiMore: 'وإنسانة' }, { aiName: 'ميرنا الموظفة' }]) {
    assert.match(parse(change).error, /ذكاء اصطناعي/);
  }
});

test('her name is not given to a person of the team', () => {
  for (const change of [
    { names: ['ريم', 'ميرنا'] }, { names: ['ميرنا سويفورا'] }, { names: ['مِيرنـا'] }, { managerName: 'ميرنا' },
    { aiName: 'سما', names: ['سما'] }, { aiName: 'سما', managerName: 'سما' }, { aiName: 'سما', names: ['ميرنا'] },
  ]) assert.match(parse(change).error || '', /اسم مساعدة الذكاء الاصطناعي/, JSON.stringify(change));
  assert.equal(parse({ aiName: 'سما', names: ['سماح', 'سمارة'] }).error, undefined);
});

test('a conversation from before the names could change goes by the usual ones', () => {
  assert.deepEqual(signatureOfVoice({ mode: 'ai', staffName: 'ريم' }), { title: 'مساعدة ذكاء اصطناعي', name: 'ميرنا' });
  const titles = names.namesFrom(parse({ managerName: 'أبو علي', staffTitle: 'مسؤولة دعم' }).value).titles;
  assert.deepEqual(signatureOfVoice({ mode: 'manager', staffName: 'ريم', titles }), { title: 'فريق سويفورا', name: 'أبو علي' });
  assert.deepEqual(signatureOfVoice({ mode: 'staff', staffName: 'ريم', titles }), { title: 'مسؤولة دعم', name: 'ريم' });
});

test('the form: a name added and one removed, shown as the app writes them, asked about and sent', async () => {
  const boxes = ['supportStaffTitle', 'supportManagerName', 'supportManagerTitle', 'supportAiName', 'supportAiMore', 'supportEndText'];
  const page = openPage({
    files: ['money-settings.js'],
    ids: ['supportNamesList', 'supportNamesAdd', 'supportNamesPreview', ...boxes, 'supportNamesForm'],
    answers: async (url, init) => ({ body: { success: true, value: init.method === 'PUT' ? names.parse(JSON.parse(init.body)).value : names.DEFAULT, defaultValue: names.DEFAULT, version: 0, message: 'تم' } }),
    globals: {
      STORE_WEEKDAYS: [], minutesCount: String,
      supportSignatureText: ({ name, title }) => (name && title ? `${name} · ${title}` : ''),
    },
  });
  const { supportNamesForm: form, supportNamesList: list, supportNamesPreview: preview, supportNamesAdd: add } = page.elements;
  const submit = page.document.createElement('button');
  form.querySelector = () => submit;
  const message = page.document.createElement('p');
  form.parentElement = { querySelector: () => message };
  await page.open('support-names');
  assert.equal(list.querySelectorAll('input').length, 5);
  assert.equal(preview.textContent, 'ريم · موظفة، المدير · فريق سويفورا، ميرنا · مساعدة ذكاء اصطناعي');
  await page.press('احذفه', list);
  await add.fire('click');
  list.querySelectorAll('input').at(-1).value = ' سما ';
  page.elements.supportAiMore.value = 'من سويفورا';
  await form.fire('input');
  assert.equal(preview.textContent, 'لانا · موظفة، المدير · فريق سويفورا، ميرنا · مساعدة ذكاء اصطناعي من سويفورا');
  await form.fire('submit', { currentTarget: form });
  await page.settle();
  assert.match(page.said[0], /الأسماء: من «ريم، لانا، دانة، شهيناز، جنى» إلى «لانا، دانة، شهيناز، جنى، سما»/);
  assert.deepEqual(page.asked.at(-1).body, { ...names.DEFAULT, names: ['لانا', 'دانة', 'شهيناز', 'جنى', 'سما'], aiMore: 'من سويفورا', version: 0 });
});
