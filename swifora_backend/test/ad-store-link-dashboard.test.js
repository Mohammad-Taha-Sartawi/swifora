// «فتح صفحة متجر» in the dashboard ad form (the owner, 2026-12-21): the
// choice shows a store picker, saves 'store:<id>', reads back when editing
// (a deleted store still shows), and the list says which store opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/public/js/main.js');

function fnIn(source, name) {
  const match = source.match(new RegExp(`(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(match, name);
  return match[0];
}

// A stand-in for the form fields and the store <select>.
function form() {
  const options = [{ value: '', textContent: '— اختر المتجر —' }];
  const store = {
    value: '',
    querySelector(selector) {
      const id = selector.match(/value="(.*)"/)[1];
      return options.find((o) => o.value === id) || null;
    },
    appendChild(option) { options.push(option); },
  };
  const els = {
    adLinkType: { value: '' },
    adLinkScreen: { value: 'create_order' },
    adLinkUrl: { value: '' },
    adLinkStore: store,
    adLinkScreenGroup: { hidden: true },
    adLinkUrlGroup: { hidden: true },
    adLinkStoreGroup: { hidden: true },
  };
  const messages = [];
  const context = {
    document: {
      getElementById: (id) => els[id] || null,
      createElement: () => ({ value: '', textContent: '' }),
    },
    CSS: { escape: (s) => s },
    URL,
    setAdFormMessage: (text, kind) => messages.push({ text, kind }),
  };
  vm.createContext(context);
  vm.runInContext([
    fnIn(main, 'syncAdLinkFields'),
    fnIn(main, 'selectAdStore'),
    fnIn(main, 'setAdLinkForm'),
    fnIn(main, 'adLinkFromForm'),
    fnIn(main, 'adLinkLabel'),
    main.match(/const AD_SCREEN_LABELS = \{[\s\S]*?\n\};/)[0],
  ].join('\n'), context);
  return { els, options, messages, run: (code) => vm.runInContext(code, context) };
}

const ID = '0123456789abcdef01234567';

test('choosing a store saves store:<id>; none chosen asks for one', () => {
  const f = form();
  f.els.adLinkType.value = 'store';
  f.run('syncAdLinkFields()');
  assert.equal(f.els.adLinkStoreGroup.hidden, false);
  assert.equal(f.els.adLinkUrlGroup.hidden, true);
  assert.equal(f.run('adLinkFromForm()'), null);
  assert.equal(f.messages[0].text, 'اختر المتجر اللي بيفتحه الإعلان.');

  f.options.push({ value: ID, textContent: 'بيتزا ومعجنات الشام · Biddya' });
  f.els.adLinkStore.value = ID;
  assert.equal(f.run('adLinkFromForm()'), `store:${ID}`);
});

test('editing an ad shows its store, even one no longer listed', () => {
  const f = form();
  f.run(`setAdLinkForm('store:${ID}', 'بيتزا ومعجنات الشام')`);
  assert.equal(f.els.adLinkType.value, 'store');
  assert.equal(f.els.adLinkStore.value, ID);
  assert.equal(f.els.adLinkStoreGroup.hidden, false);
  assert.equal(f.options.at(-1).textContent, 'بيتزا ومعجنات الشام');

  // Back to an app screen: the store picker empties and hides.
  f.run("setAdLinkForm('app:support')");
  assert.equal(f.els.adLinkStore.value, '');
  assert.equal(f.els.adLinkStoreGroup.hidden, true);
});

test('each ad row shows its taps, the people, and the views', () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(fnIn(main, 'adStatsCell'), context);
  const html = vm.runInContext("adStatsCell({ taps: 1234, tappers: 56, viewers: 700, impressions: 2100 })", context);
  assert.match(html, /1,234 ضغطة/);
  assert.match(html, /56 شخص ضغط/);
  assert.match(html, /700 شخص شافه · 2,100 مشاهدة/);
  assert.match(vm.runInContext('adStatsCell(undefined)', context), /0 ضغطة/);
  assert.match(main, /<th>الضغطات<\/th>/);
});

test('the ad list says which store a tap opens', () => {
  const f = form();
  assert.equal(f.run(`adLinkLabel('store:${ID}', 'زرب ومندي الشام')`), 'صفحة متجر: زرب ومندي الشام');
  assert.equal(f.run(`adLinkLabel('store:${ID}', '')`), 'صفحة متجر محذوف (ما بيفتح اشي)');
  assert.equal(f.run("adLinkLabel('app:support')"), 'شاشة: التواصل مع الدعم');
});
