// «محافظات شغله» on the screens: the owner's form (js/staff-places.js) and
// the group message of a staff member of some governorates (js/place-picks.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'js', file), 'utf8').replace(/\r\n/g, '\n');
const escapeHtml = (text) => String(text).replace(/</g, '&lt;').replace(/"/g, '&quot;');

function form() {
  const listeners = {};
  const radio = (value) => ({ value, checked: value === 'all', addEventListener(_type, run) { this.change = run; } });
  const radios = [radio('all'), radio('some')];
  const list = {
    hidden: true,
    ticks: [],
    set innerHTML(html) { this.ticks = [...html.matchAll(/value="([^"]*)"( checked)?/g)].map(([, value, on]) => ({ value, checked: Boolean(on) })); },
    querySelectorAll() { return this.ticks.filter((tick) => tick.checked); },
  };
  const context = {
    escapeHtml,
    document: {
      getElementById: () => list,
      querySelectorAll: () => radios,
      addEventListener: (type, run) => { listeners[type] = run; },
    },
  };
  vm.createContext(context);
  vm.runInContext(`${read('staff-places.js')}; this.places = staffPlaces;`, context);
  listeners['admin:staff-loaded']({ detail: { governorates: ['نابلس', 'جنين', 'الخليل'] } });
  const pick = (value) => { radios.forEach((one) => { one.checked = one.value === value; }); radios.find((one) => one.value === value).change(); };
  const plain = (value) => (value === null ? null : [...value]);
  return { places: context.places, read: () => plain(context.places.read()), radios, list, pick };
}

test('the form shows what an account has, and says nothing is ticked when nothing is', () => {
  const page = form();
  page.places.show([]);
  assert.deepEqual([page.radios[0].checked, page.list.hidden, page.read()], [true, true, []]);
  page.pick('some');
  assert.deepEqual([page.list.hidden, page.read()], [false, null], 'some, and none of them yet');
  page.places.show(['جنين']);
  assert.deepEqual([page.radios[1].checked, page.list.hidden, page.read()], [true, false, ['جنين']]);
  // Back to all: what is still ticked under it is not sent.
  page.pick('all');
  assert.deepEqual([page.list.hidden, page.read()], [true, []]);
  assert.equal(page.places.label([]), 'كل المحافظات');
  assert.equal(page.places.label(['نابلس', 'جنين']), 'نابلس، جنين');
});

test('a group message: «all» is not offered to him, and his only governorate is chosen for him', async () => {
  const source = read('place-picks.js');
  const open = source.slice(source.indexOf('async function openBroadcastWhere'), source.indexOf("document.querySelectorAll('[data-broadcast-where]')"));
  const ask = async (governorates) => {
    const told = [];
    const select = { value: '', innerHTML: '', dispatchEvent: (event) => told.push(event.type) };
    const context = vm.createContext({
      Event: class { constructor(type) { this.type = type; } },
      escapeHtml,
      adminAccount: { governorates },
      pickableGovernorates: (governorates.length ? governorates : ['نابلس', 'جنين']).map((name) => ({ name })),
      loadPickableGovernorates: async () => {},
      broadcastWhereBox: () => ({ querySelector: () => select }),
    });
    await vm.runInContext(`${open}; openBroadcastWhere('drivers');`, context);
    return { select, told };
  };
  const all = await ask([]);
  assert.match(all.select.innerHTML, /<option value="">كل المحافظات</);
  assert.deepEqual([all.select.value, all.told], ['', []]);
  const two = await ask(['نابلس', 'جنين']);
  assert.doesNotMatch(two.select.innerHTML, /كل المحافظات/);
  assert.equal(two.select.value, '');
  const one = await ask(['نابلس']);
  assert.deepEqual([one.select.value, one.told], ['نابلس', ['change']]);
});
