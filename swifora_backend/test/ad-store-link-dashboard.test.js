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

test('each ad shows how many photos it has, as a button to see them', () => {
  const context = { escapeHtml: (s) => String(s) };
  vm.createContext(context);
  vm.runInContext(fnIn(main, 'adThumbButton'), context);
  const three = vm.runInContext("adThumbButton({ _id: 'a1', images: ['/u/1.png', '/u/2.png', '/u/3.png'] }, '/u/1.png')", context);
  assert.match(three, /data-ad-photos="a1"/);
  assert.match(three, /<span class="ad-thumb-count">3 صور<\/span>/);
  assert.match(vm.runInContext("adThumbButton({ _id: 'b', images: ['/x'] }, '/x')", context), /صورة<\/span>/);
  assert.match(vm.runInContext("adThumbButton({ _id: 'c', images: ['/x', '/y'] }, '/x')", context), /صورتين/);
  assert.equal(vm.runInContext("adThumbButton({ _id: 'd', images: [] }, '')", context), '');
});

test('the photo viewer steps through the photos and wraps around', () => {
  const el = (extra = {}) => ({ hidden: false, textContent: '', src: '', alt: '', href: '', ...extra });
  const main_ = el();
  const counter = el();
  const open = el();
  const navs = [el(), el()];
  const thumbs = [0, 1, 2].map(() => ({ cls: new Set(), attrs: {}, classList: { toggle(c, on) { on ? this.s.add(c) : this.s.delete(c); }, s: new Set() }, setAttribute(k, v) { this.attrs[k] = v; } }));
  const overlay = {
    querySelector: (sel) => ({ '.ad-photo-main': main_, '.ad-photo-counter': counter, '.ad-photo-open': open })[sel],
    querySelectorAll: (sel) => (sel === '.ad-photo-nav' ? navs : thumbs),
  };
  const context = { document: { getElementById: () => overlay } };
  vm.createContext(context);
  vm.runInContext(`let adPhotosState = { images: ['/1', '/2', '/3'], index: 0 };\n${fnIn(main, 'showAdPhoto')}`, context);
  vm.runInContext('showAdPhoto(1)', context);
  assert.equal(main_.src, '/2');
  assert.equal(counter.textContent, '2 من 3');
  assert.equal(open.href, '/2');
  assert.equal(thumbs[1].attrs['aria-current'], 'true');
  vm.runInContext('showAdPhoto(3)', context);
  assert.equal(main_.src, '/1', 'after the last comes the first');
  vm.runInContext('showAdPhoto(-1)', context);
  assert.equal(main_.src, '/3', 'before the first comes the last');
  assert.equal(navs[0].hidden, false);
});

test('the ad list says which store a tap opens', () => {
  const f = form();
  assert.equal(f.run(`adLinkLabel('store:${ID}', 'زرب ومندي الشام')`), 'صفحة متجر: زرب ومندي الشام');
  assert.equal(f.run(`adLinkLabel('store:${ID}', '')`), 'صفحة متجر محذوف (ما بيفتح اشي)');
  assert.equal(f.run("adLinkLabel('app:support')"), 'شاشة: التواصل مع الدعم');
});
