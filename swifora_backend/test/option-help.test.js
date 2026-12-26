// «؟» on every option (the owner, 2026-12-26: «بدي كل المصطلحات و الخيارات
// مفهومة ... ولا زاوية تترك»): each page of the dashboard has its words, the
// words point only at what exists, and nothing marked is left without them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', 'src');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const view = read('views/admin/index.ejs');
const scripts = fs.readdirSync(path.join(root, 'public/js')).filter((file) => file.endsWith('.js'));
const helpFiles = scripts.filter((file) => /^help-.*\.js$/.test(file));
const drawn = scripts.filter((file) => !helpFiles.includes(file) && file !== 'option-help.js').map((file) => read(`public/js/${file}`));
const partials = fs.readdirSync(path.join(root, 'views/admin/partials')).map((file) => read(`views/admin/partials/${file}`));
const everything = [view, ...partials, ...drawn].join('\n');

/** The entries as the browser gets them: every file must run, not only parse. */
function entries() {
  // help-start.js makes addOptionHelp, so it goes first, as in the page.
  const window = {};
  const context = vm.createContext({ window });
  vm.runInContext(read('public/js/help-start.js'), context);
  const add = window.addOptionHelp;
  window.addOptionHelp = (words) => {
    for (const key of Object.keys(words)) assert.ok(!window.optionHelpEntries[key], `${key} is explained twice`);
    add(words);
  };
  for (const file of helpFiles.filter((name) => name !== 'help-start.js')) vm.runInContext(read(`public/js/${file}`), context);
  return window.optionHelpEntries;
}
const help = entries();
const pages = [...new Set([...view.matchAll(/\bpage: '([a-z][a-z0-9-]*)'/g)].map((match) => match[1]))];

test('every help file is loaded, before the script that reads it, and the owner’s only for the owner', () => {
  const at = (file) => view.indexOf(`<script src="/js/${file}?v=`);
  for (const file of helpFiles) assert.ok(at(file) > 0 && at(file) < at('option-help.js'), file);
  assert.match(view, /<% if \(isOwner\) \{ %><script src="\/js\/help-owner\.js/);
  assert.match(view, /option-help\.css/);
});

test('every page has its words, and a page they go with exists', () => {
  assert.ok(pages.length > 70, String(pages.length));
  assert.deepEqual(pages.filter((page) => !help[page]), []);
  for (const [key, entry] of Object.entries(help)) {
    for (const page of entry.linked || []) assert.ok(pages.includes(page), `${key} → ${page}`);
    assert.ok(!(entry.linked || []).includes(key), `${key} goes with itself`);
  }
});

test('each says what it is, with an example of it; the lists have a meaning for each name', () => {
  const people = ['الزبائن', 'السائقين', 'المتاجر', 'فريقك'];
  for (const [key, entry] of Object.entries(help)) {
    assert.ok(String(entry.what || '').length > 10, `${key}: what`);
    for (const who of entry.who || []) assert.ok(people.includes(who), `${key}: ${who}`);
    for (const pair of entry.list || []) assert.ok(pair.length === 2 && pair[0] && pair[1], `${key}: ${pair}`);
    // A switch is told both ways, and a number too.
    assert.equal(Boolean(entry.on), Boolean(entry.off), `${key}: on and off`);
    assert.equal(Boolean(entry.more), Boolean(entry.less), `${key}: more and less`);
  }
  for (const page of pages) {
    const { on, more, example, list } = help[page];
    assert.ok(on || more || example || list, `${page} has no example`);
  }
});

test('a marked place has words, and words by an id or a mark have their place', () => {
  const marked = new Set([...everything.matchAll(/data-help-part="([a-z][a-z0-9-]*)"/g)].map((match) => match[1]));
  assert.ok(marked.size > 30, String(marked.size));
  assert.deepEqual([...marked].filter((name) => !help[name]), []);
  // A part drawn by a script: acct-<section> (accountSection), an order's
  // sections, and the one broadcast-form.js names itself.
  assert.match(everything, /data-help-part="acct-\$\{/);
  const unplaced = Object.keys(help).filter((key) => /^[a-z]/.test(key) && !key.startsWith('acct-')
    && !pages.includes(key) && !marked.has(key) && !drawn.some((code) => code.includes(`'${key}'`)));
  assert.deepEqual(unplaced, []);
  // Titles made in a loop of the page: pauseTitle-<part>, legal-<document>-title.
  assert.match(everything, /id="pauseTitle-<%/);
  assert.match(everything, /id="legal-<%[^%]*%>-title"/);
  const looped = /^#(pauseTitle-.+|legal-(privacy|terms)-title)$/;
  const missing = Object.keys(help).filter((key) => /^#[A-Za-z][\w-]*$/.test(key) && !looped.test(key) && !everything.includes(key.slice(1)));
  assert.deepEqual(missing, []);
});

test('the words are the team’s: no «المنصة», nothing in the formal language', () => {
  for (const file of helpFiles) {
    const words = read(`public/js/${file}`).replace(/^\s*\/\/.*$/gm, '').replace(/«حسابي مع المنصة»/g, '');
    assert.doesNotMatch(words, /المنصة|(?<![\u0620-\u065f])(سوف|سيتم|الذي|التي|لا يمكن|يرجى|حالياً)(?![\u0620-\u065f])/, file);
  }
});
