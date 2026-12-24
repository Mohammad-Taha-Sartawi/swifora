// «حدّد على الخريطة» (the owner, 2026-12-24): a store's place by pressing the
// dashboard's own map, and what a short map link is answered with.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { BOUNDS, storeLocationFromText, storePlaceProblem } = require('../src/services/storeFields');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');
const mainJs = read('public/js/main.js');
const pick = (name) => {
  const start = mainJs.indexOf(`function ${name}(`);
  return mainJs.slice(start, mainJs.indexOf('\n}', start) + 2);
};

/** Enough of a page element for the map and its window. */
function node(extra = {}) {
  const heard = {};
  const children = [];
  const found = {};
  const classes = new Set();
  return {
    children, dataset: {}, style: {}, value: '', hidden: false, textContent: '', tabIndex: -1,
    clientWidth: 400, clientHeight: 300,
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name), contains: (name) => classes.has(name), toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    append: (...nodes) => children.push(...nodes),
    replaceChildren: (...nodes) => children.splice(0, children.length, ...nodes),
    setAttribute() {}, remove() {}, setPointerCapture() {}, focus() {},
    closest: () => null,
    querySelector: (selector) => { found[selector] ||= node(); return found[selector]; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
    addEventListener: (name, work) => { (heard[name] ||= []).push(work); },
    dispatchEvent(event) { return Promise.all((heard[event.type] || []).map((work) => work(event))); },
    fire(name, event = {}) { return this.dispatchEvent({ type: name, target: this, preventDefault() {}, ...event }); },
    ...extra,
  };
}

/** The two forms, with the map's window over them. */
function page(fields = {}) {
  const byId = {};
  const ids = ['storeEditPlaceMap', 'storeEditLocation', 'storeEditGovernorate', 'storeEditArea', 'storeEditLocationNote',
    'addStorePlaceMap', 'addStoreLocation', 'storeGovernorateSelect', 'storeAreaSelect', 'addStoreLocationNote'];
  for (const id of ids) byId[id] = node({ value: fields[id] || '' });
  byId.storeEditLocation.dataset.now = fields.now || '';
  const popup = { content: node(), closed: 0, close() { this.closed += 1; } };
  const context = vm.createContext({
    window: {}, Math, Map, Event: class { constructor(type) { this.type = type; } },
    document: { getElementById: (id) => byId[id] || null, createElement: () => node() },
    openActionPopup: () => popup,
    ensureAdminAreasLoaded: async () => {},
    adminPlacePoints: { 'نابلس|نابلس': { lat: 32.22, lng: 35.25 }, 'نابلس|Awarta': { lat: 32.16, lng: 35.28 } },
    adminPlaceBounds: BOUNDS,
  });
  vm.runInContext([pick('storeLocationPoint'), read('public/js/order-map.js'), read('public/js/store-place-map.js')].join('\n'), context);
  const map = popup.content.querySelector('.store-place-map');
  const press = async (from, to = from) => {
    await map.fire('pointerdown', { clientX: from[0], clientY: from[1] });
    await map.fire('pointermove', { clientX: to[0], clientY: to[1] });
    await map.fire('pointerup', { clientX: to[0], clientY: to[1] });
  };
  return {
    byId, popup, map, press,
    text: popup.content.querySelector('[data-place-text]'),
    use: popup.content.querySelector('[data-place-use]'),
  };
}
const point = (text) => storeLocationFromText(text);
const near = (a, b, slack = 0.0002) => Math.abs(a.lat - b.lat) < slack && Math.abs(a.lng - b.lng) < slack;

test('a new store: the map starts at its town; pressing puts the pin, dragging the map does not', async () => {
  const { byId, popup, press, text, use } = page({ storeGovernorateSelect: 'نابلس', storeAreaSelect: 'Awarta' });
  await byId.addStorePlaceMap.fire('click');
  assert.equal(use.disabled, true);
  assert.match(text.textContent, /لسا ما حطيت الدبوس/);
  await press([200, 150], [260, 150]);
  assert.equal(use.disabled, true, 'the map only moved');
  await press([200, 150], [140, 150]);
  await press([200, 150]);
  assert.equal(use.disabled, false);
  await use.fire('click');
  assert.ok(near(point(byId.addStoreLocation.value), { lat: 32.16, lng: 35.28 }), byId.addStoreLocation.value);
  assert.equal(popup.closed, 1);
  assert.match(byId.addStoreLocationNote.textContent, /احفظ ليثبت/);
  assert.equal(byId.addStoreLocationNote.hidden, false);
});

test('nothing chosen in the form yet: the map still moves and zooms before the pin', async () => {
  const { byId, map, press, text, use } = page();
  const middle = async () => { await press([200, 150]); return point(text.textContent); };
  await byId.addStorePlaceMap.fire('click');
  await press([200, 150], [300, 150]);
  const moved = await middle();
  assert.ok(moved.lng < 35.1, `dragged to the right shows the west: ${moved.lng}`);
  // Closer: the same finger movement covers less.
  await map.fire('keydown', { key: '+' });
  await press([260, 150]);
  assert.ok(point(text.textContent).lng - moved.lng < 0.1);
  assert.equal(use.disabled, false);
  // Opened again, it starts where it always does.
  const again = page();
  await again.byId.addStorePlaceMap.fire('click');
  await again.press([200, 150]);
  assert.ok(near(point(again.text.textContent), { lat: 31.95, lng: 35.2 }));
});

test('the phone takes the finger off a pin being dragged: what is saved is where it is seen', async () => {
  const { byId, map, text } = page({ now: '32.22000, 35.25000' });
  await byId.storeEditPlaceMap.fire('click');
  await map.fire('pointerdown', { clientX: 200, clientY: 150 });
  await map.fire('pointermove', { clientX: 260, clientY: 150 });
  await map.fire('pointercancel');
  assert.ok(point(text.textContent).lng > 35.2508);
  // One that only moved the map, or did nothing, puts no pin.
  const kept = text.textContent;
  await map.fire('pointerdown', { clientX: 20, clientY: 20 });
  await map.fire('pointercancel');
  assert.equal(text.textContent, kept);
});

test('an existing store: the pin starts on its place, and is moved by dragging it, pressing again or the arrows', async () => {
  const { byId, map, press, text, use } = page({ now: '32.22000, 35.25000' });
  await byId.storeEditPlaceMap.fire('click');
  const place = () => point(text.textContent);
  assert.ok(near(place(), { lat: 32.22, lng: 35.25 }));
  await press([205, 150], [265, 150]);
  assert.ok(place().lng > 35.251, 'dragged to the right: east');
  const dragged = place();
  await press([260, 60]);
  assert.ok(place().lat > dragged.lat + 0.0005, 'pressed above: north');
  const before = place();
  await map.fire('keydown', { key: 'ArrowDown' });
  assert.ok(place().lat < before.lat && near(place(), before, 0.001));
  await use.fire('click');
  assert.deepEqual(point(byId.storeEditLocation.value), place());
});

test('outside Palestine: said, and not taken', async () => {
  const { byId, text, use } = page({ storeEditLocation: '33.89000, 35.50000' });
  await byId.storeEditPlaceMap.fire('click');
  assert.equal(use.disabled, true);
  assert.match(text.textContent, /برّا فلسطين/);
});

test('a short map link: the page and the server say the same, what to do; the rest as before', () => {
  const context = vm.createContext({});
  vm.runInContext(`${pick('storeLocationProblem')}\nthis.problem = storeLocationProblem;`, context);
  for (const link of ['https://maps.app.goo.gl/AbC123', 'مطعم التجربة\nhttps://maps.app.goo.gl/AbC123?g_st=aw', 'goo.gl/maps/xyz', 'https://maps.apple/p/xyz']) {
    assert.equal(storeLocationFromText(link), null);
    assert.match(storePlaceProblem(link), /رابط قصير.*«حدّد على الخريطة».*انسخ الرابط الطويل/s);
    assert.equal(context.problem(link), storePlaceProblem(link));
  }
  for (const text of ['نابلس', 'https://example.com/x', '48.85, 2.35', undefined]) assert.match(storePlaceProblem(text), /^موقع المتجر غير مفهوم/);
});

test('the page knows the same edges of Palestine as the server until it reads them', () => {
  const [, edges] = mainJs.match(/let adminPlaceBounds = (\{[^}]+\});/);
  assert.deepEqual({ ...vm.runInNewContext(`(${edges})`) }, { ...BOUNDS });
});
