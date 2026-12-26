// A staff member of some governorates, on every admin route: two
// governorates with something of every kind in each (placesWorld.js), and
// nothing of the other one is ever read, named, counted or changed.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');

process.env.UPLOAD_ROOT ||= fs.mkdtempSync(path.join(os.tmpdir(), 'swifora-places-'));

const h = require('./staffHarness');
const { FAR, cross, populate, put } = require('./placesWorld');
const { unzip } = require('./xlsxReader');
const { ALL_PERMISSIONS, ROUTE_RULES } = require('../src/services/adminPermissions');
const { isoDay } = require('../src/services/displayTime');
const { PERMISSIONS_VERSION } = require('../src/services/permissionVersions');
const { NOT_FOUND, ROUTE_PLACES } = require('../src/services/routePlaces');

before(() => h.start('swifora_staff_places'));
after(h.stop);
beforeEach(h.clean);

const NABLUS = { mark: 'نابلسيمميز', digit: '71', governorate: 'نابلس', area: 'Nablus' };
const HEBRON = { mark: 'خليليمميز', digit: '92', governorate: 'الخليل', area: 'Hebron' };
const everything = { permissions: [...ALL_PERMISSIONS], permissionsVersion: PERMISSIONS_VERSION };
const member = (governorates = []) => h.staffAccount([], { ...everything, governorates }).then(h.browserOf);

async function twoWorlds() {
  const section = await put('StoreSection', { name: 'قسم مشترك' });
  const [here, there] = [await populate({ ...NABLUS, sectionId: section._id }), await populate({ ...HEBRON, sectionId: section._id })];
  return { here, there, section };
}

const keyOf = (rule) => `${rule.method} ${rule.path}`;
const routes = (method, ...kinds) => ROUTE_RULES.filter((rule) => (method === 'GET') === (rule.method === 'GET')
  && kinds.includes(ROUTE_PLACES[keyOf(rule)].as));

/** What the other parts of an address are, with the ids of [world]. */
function partOf(name, rule, world) {
  const { ids } = world;
  const place = ROUTE_PLACES[keyOf(rule)];
  const values = {
    noteId: world.note[{ drivers: 'driver', users: 'user', orders: 'order', reports: 'report' }[rule.path.split('/')[2]]
      || (rule.path.includes('/stores/orders/') ? 'storeOrder' : 'store')],
    blockId: ids.ban, invoiceId: ids.storeInvoice, itemId: ids.item, paymentId: ids.storePayment, documentId: ids.driver,
    requestId: rule.path.includes('name-requests') ? ids.nameRequest : ids.changeRequest,
    messageId: rule.path.includes('/stores/') ? ids.storeMessage : ids.orderMessage,
    imageId: rule.path.includes('/stores/') ? ids.storeImage : ids.orderImage,
    offerId: ids.offer, code: 'delivery', target: 'drivers', type: 'user', key: 'rated', batchId: ids.order,
    kind: rule.path.includes('account-reports') ? 'customer' : rule.path.includes('images/:kind') ? 'logo' : 'driver_license',
  };
  if (place.kind === 'refund') return ids.refund;
  if (place.kind === 'rep' && name === 'invoiceId') return ids.repInvoice;
  if (rule.path.startsWith('/admin/ratings/')) return { store: ids.storeRating, driver: ids.rating, customer: ids.customerRating }[rule.path.split('/')[3]];
  if (rule.path.startsWith('/admin/customer-refunds')) return ids.refund;
  return values[name] ?? '1';
}
/** The address of [rule] for the record of [world], its other parts those of [parts]. */
const addressOf = (rule, world, parts = world) => rule.path.replace(/:([a-zA-Z]+)/g, (_match, name) => {
  const place = ROUTE_PLACES[keyOf(rule)];
  return encodeURIComponent(place.param === name ? world.ids[place.kind] : partOf(name, rule, parts));
});

/** What a file says: an Excel one by the sheets inside it. */
const fileText = (bytes) => (bytes.subarray(0, 2).toString('latin1') === 'PK' ? Object.values(unzip(bytes)).join('\n') : bytes.toString('utf8'));
const bytesOf = (res, done) => {
  const parts = [];
  res.on('data', (part) => parts.push(part));
  res.on('end', () => {
    const bytes = Buffer.concat(parts);
    if (!/json/.test(res.headers['content-type'])) return done(null, bytes);
    // Refused: words, as from any other address.
    res.text = bytes.toString('utf8');
    return done(null, JSON.parse(res.text));
  });
};
/** [address] as [who] gets it, an Excel file as its bytes. */
const read = (who, address) => (address.includes('.xlsx') ? who.get(address).buffer(true).parse(bytesOf) : who.get(address));
const textOf = (res) => (Buffer.isBuffer(res.body) ? fileText(res.body) : `${res.text || ''}`) + JSON.stringify(res.headers);
function clean(res, world, what) {
  const said = decodeURIComponent(textOf(res).replace(/%(?![0-9a-fA-F]{2})/g, '%25'));
  for (const sign of [...world.signs, ...Object.values(world.ids)]) assert.ok(!said.includes(sign), `${what} says ${sign}`);
}

const TYPES = { type: ['driver', 'user', 'store'], target: ['drivers', 'users', 'stores'] };
/** A list as the page asks for it, then asked on purpose for what is of [other]. */
function listAddresses(rule, other) {
  const paths = Object.entries(TYPES).reduce((all, [name, values]) => all
    .flatMap((address) => (address.includes(`:${name}`) ? values.map((value) => address.replace(`:${name}`, value)) : [address])), [rule.path]);
  const { ids, publicId } = other;
  const mark = encodeURIComponent(other.signs[0]);
  const today = isoDay(new Date());
  const queries = ['', '?period=all&days=30', '?period=month', `?month=${today.slice(0, 7)}`, `?range=days&from=${isoDay(new Date(Date.now() - 20 * 24 * 60 * 60 * 1000))}&to=${today}`, `?q=${mark}&search=${mark}`, `?q=${publicId.driver}&search=${publicId.driver}`, `?q=${publicId.user}&search=${publicId.user}`,
    `?id=${publicId.driver}`, `?id=${publicId.user}`, `?id=${other.phone.driver}`, `?id=${other.phone.user}`, `?id=${mark}`, `?q=${ids.order.slice(-8)}`, `?q=${ids.storeOrder.slice(-8)}`,
    `?governorate=${encodeURIComponent(other.governorate)}&area=${other.area}&role=provider`, '?role=customer', '?role=provider', '?role=store', '?role=stores', '?role=drivers', '?role=users',
    `?id=${ids.order}`, `?id=${ids.storeOrder}`, `?id=${ids.driver}`, `?id=${ids.store}`, `?storeId=${ids.store}&store=${ids.store}&driverId=${ids.driver}&driver=${ids.driver}`,
    '?status=all', '?status=cancelled', '?status=resolved', '?status=read', '?status=pending', '?type=order', '?list=missing', '?list=new', '?list=all', '?kind=frozen', '?free=1', '?open=1'];
  return paths.flatMap((address) => queries.map((query) => address + query));
}

test('nothing of another governorate is in any answer: lists, counts, searches, files, pictures and reports', async () => {
  const { here, there } = await twoWorlds();
  const his = await member(['نابلس']);
  const all = await member();
  const problems = [];
  let asked = 0;
  for (const rule of routes('GET', 'rows', 'same')) {
    for (const address of listAddresses(rule, there)) {
      // eslint-disable-next-line no-await-in-loop
      const res = await read(his, address);
      asked += 1;
      if (res.status >= 500) problems.push(`${address}: ${res.status} ${res.text.slice(0, 200)}`);
      try { clean(res, there, address); } catch (error) { problems.push(error.message); }
    }
  }
  for (const rule of routes('GET', 'record')) {
    const foreign = addressOf(rule, there);
    // eslint-disable-next-line no-await-in-loop
    const res = await read(his, foreign);
    asked += 1;
    if (res.status !== 404) problems.push(`${foreign}: ${res.status}`);
    else if (res.body.message !== NOT_FOUND && res.body.error !== NOT_FOUND) problems.push(`${foreign}: ${res.text.slice(0, 200)}`);
    // His own record, with a part (a picture, an invoice, a note) of the other one.
    // eslint-disable-next-line no-await-in-loop
    const mixed = await read(his, addressOf(rule, here, there));
    if (mixed.status >= 500) problems.push(`${keyOf(rule)} mixed: ${mixed.status}`);
    try { clean(mixed, there, `${keyOf(rule)} mixed`); } catch (error) { problems.push(error.message); }
    // His own: as anybody with all the governorates gets it.
    const own = addressOf(rule, here);
    // eslint-disable-next-line no-await-in-loop
    const [mine, theirs] = [await read(his, own), await read(all, own)];
    if (mine.status !== theirs.status || mine.status >= 500) problems.push(`${own}: ${mine.status} for him, ${theirs.status} for all`);
  }
  assert.deepEqual(problems, []);
  assert.ok(asked > 1000);
});

// What an answer of his names of the other governorate: the people of his own
// orders and reports, and the order such a report is about.
const NAMED = {
  'GET /admin/api/attention': 'person',
  'GET /admin/api/order-lookup': 'person',
  'GET /admin/reports/:type': 'person order',
  'GET /admin/reports/detail/:id': 'person order',
  'GET /admin/stores/:id': 'person',
  'GET /admin/stores/orders': 'person phone delivery',
  'GET /admin/stores/orders/:id/file': 'person phone delivery driver',
  'GET /admin/stores/orders/:id/chat': 'person',
  // Its money adds up: each line with its order's number.
  'GET /admin/account-reports/:kind/:id': 'number',
  'GET /admin/account-reports/:kind/:id/export.csv': 'number',
  'GET /admin/account-reports/invoices/:id': 'number',
};

test('a record of his that touches another governorate names nothing of it but the people of his own orders and reports', async () => {
  const { here, there } = await twoWorlds();
  const x = await cross(here, there);
  const his = await member(['نابلس']);
  const orders = [x.byHisDriver, x.underway, x.ofHisCustomer, x.fromHisStore, x.theirStoreOrder];
  const signs = [FAR, ...there.signs, ...Object.values(there.ids), ...orders, '0597920999'];
  const mayName = (key) => {
    const said = (NAMED[key] || '').split(' ');
    return [
      ...(said.includes('person') ? [there.signs[0], there.publicId.user, there.ids.user] : []),
      ...(said.includes('phone') ? ['0597920999', '059792'] : []),
      ...(said.includes('driver') ? [there.publicId.driver, there.ids.driver] : []),
      ...(said.includes('order') ? [x.byHisDriver] : []),
      ...(said.includes('delivery') ? [x.fromHisStore] : []),
      ...(said.includes('number') ? orders.map((id) => id.slice(-8)) : []),
    ];
  };
  const problems = new Set();
  let asked = 0;
  const ask = async (rule, address) => {
    const res = await read(his, address);
    asked += 1;
    if (res.status >= 500) problems.add(`${address}: ${res.status}`);
    const said = decodeURIComponent(textOf(res).replace(/%(?![0-9a-fA-F]{2})/g, '%25'));
    const allowed = mayName(keyOf(rule));
    for (const sign of [...signs, ...orders.map((id) => id.slice(-8))].filter((one) => !allowed.includes(one) && !allowed.some((id) => id.endsWith(one)))) {
      const at = said.indexOf(sign);
      if (at >= 0) problems.add(`${keyOf(rule)} says ${sign}: …${said.slice(Math.max(0, at - 80), at + 40)}…`);
    }
    return res;
  };
  for (const rule of routes('GET', 'rows', 'same', 'record')) {
    const { as, kind } = ROUTE_PLACES[keyOf(rule)];
    // The accounts the page opens this one for, each of his kinds.
    const ids = rule.path.startsWith('/admin/account-reports/:kind') ? [['driver', here.ids.driver], ['user', here.ids.user]]
      : [[null, null], ...(kind === 'storeOrder' ? [[null, x.hisStoreOrder]] : []), ...(kind === 'invoice' ? [[null, x.invoice]] : [])];
    const addresses = as !== 'record' ? listAddresses(rule, there)
      : ids.map(([type, id]) => (id ? rule.path.replace(':kind', type).replace(':id', id) : addressOf(rule, here)));
    for (const address of [...addresses, ...(as === 'record' ? [] : [...orders, x.hisStoreOrder].map((id) => `${listAddresses(rule, there)[0]}?q=${id.slice(-8)}&search=${id.slice(-8)}`))]) {
      // eslint-disable-next-line no-await-in-loop
      const res = await ask(rule, address);
      if (rule.path.startsWith('/admin/account-reports/:kind')) assert.equal(res.status, 200, address);
    }
  }
  const detail = { method: 'GET', path: '/admin/reports/detail/:id' };
  assert.equal((await ask(detail, '/admin/reports/detail/RPT-X1')).status, 200);
  assert.equal((await ask(detail, '/admin/reports/detail/RPT-X2')).status, 404);
  assert.deepEqual([...problems], []);
  assert.ok(asked > 1000);
});

/** Everything kept, except what the asking itself writes. */
const WRITTEN = ['staffactivities', 'sessions', 'admins', 'supportlocks', 'adminauditlogs', 'serverproblems'];
async function kept(world) {
  const lines = [];
  for (const collection of await mongoose.connection.db.collections()) {
    if (WRITTEN.includes(collection.collectionName)) continue;
    // eslint-disable-next-line no-await-in-loop
    for (const doc of await collection.find({}).toArray()) {
      const line = `${collection.collectionName} ${JSON.stringify(doc)}`;
      if (!world || world.signs.concat(Object.values(world.ids)).some((sign) => line.includes(sign))) lines.push(line);
    }
  }
  return lines.sort();
}
const BODY = {
  text: 'نص', message: 'نص', reason: 'سبب واضح', status: 'inactive', stopped: true, verified: true, governorates: [], password: 'Olive!Hill2026#New',
  amount: 5, days: 7, price: 30, title: 'عنوان', body: 'نص', ids: [], userIds: [], note: 'ملاحظة', hidden: true, value: true, payVia: 'cash', at: new Date().toISOString(),
};

test('no action reaches another governorate, by its record or by a part of it', async () => {
  const { here, there } = await twoWorlds();
  const his = await member(['نابلس']);
  const before_ = await kept(there);
  const problems = [];
  const send = (rule, address) => his[{ POST: 'post', PUT: 'put', DELETE: 'del' }[rule.method]](address, ...(rule.method === 'DELETE' ? [] : [
    { ...BODY, ids: [there.ids.user, there.ids.driver], userIds: [there.ids.user], driverId: there.ids.driver, fromPublicId: there.publicId.driver, governorate: 'الخليل', area: 'Hebron', driverGovernorate: 'الخليل', driverArea: 'Hebron', aboutId: there.ids.driver, fromId: there.ids.user },
  ]));
  for (const rule of routes('POST', 'record')) {
    // eslint-disable-next-line no-await-in-loop
    const res = await send(rule, addressOf(rule, there));
    if (res.status !== 404) problems.push(`${keyOf(rule)}: ${res.status} ${res.text.slice(0, 150)}`);
  }
  assert.deepEqual(await kept(there), before_, 'by its own id');
  // By a part of it inside a record of his, by the ids in the body, and in the
  // lists: the other governorate stays as it is.
  // (The parts first: an account deleted before them would hide them.)
  const size = (rule) => rule.path.split('/').length - (rule.method === 'DELETE' ? 10 : 0);
  for (const rule of routes('POST', 'record', 'rows', 'created').sort((a, b) => size(b) - size(a))) {
    const address = addressOf(rule, here, there);
    // eslint-disable-next-line no-await-in-loop
    const res = await send(rule, address);
    // (There is no mail server here.)
    if (res.status >= 500 && res.body.code !== 'EMAIL_VERIFICATION_SEND_FAILED') problems.push(`${keyOf(rule)} mixed: ${res.status} ${res.text.slice(0, 200)}`);
    // eslint-disable-next-line no-await-in-loop
    const now = await kept(there);
    const changed = now.filter((line) => !before_.includes(line)).concat(before_.filter((line) => !now.includes(line)));
    if (changed.length) { problems.push(`${keyOf(rule)} mixed changed ${changed.map((line) => line.slice(0, 300)).join('\n')}`); break; }
  }
  assert.deepEqual(problems, []);
});

test('what is for the whole platform is refused with every permission, and changes nothing', async () => {
  await twoWorlds();
  const his = await member(['نابلس']);
  const before_ = await kept();
  const wrong = [];
  for (const rule of ROUTE_RULES.filter((one) => ROUTE_PLACES[keyOf(one)].as === 'refused')) {
    const address = rule.path.replace(/:[a-zA-Z]+/g, '507f1f77bcf86cd799439011');
    // eslint-disable-next-line no-await-in-loop
    const res = await his[{ GET: 'get', POST: 'post', PUT: 'put', DELETE: 'del' }[rule.method]](address, ...(['GET', 'DELETE'].includes(rule.method) ? [] : [BODY]));
    if (res.status !== 403) wrong.push(`${keyOf(rule)}: ${res.status}`);
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(await kept(), before_);
});

test('where everything is of his governorate he gets exactly what the others get, and another governorate changes no list and no number of his', async () => {
  const section = await put('StoreSection', { name: 'قسم مشترك' });
  const here = await populate({ ...NABLUS, sectionId: section._id });
  const [his, all] = [await member(['نابلس']), await member()];
  // The fields in any order, and without the time of asking.
  const sorted = (value) => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
  // A sheet by what is written in it, not by its packed bytes.
  const written = (res) => (Buffer.isBuffer(res.body) && res.body.subarray(0, 2).toString() === 'PK' ? { sheet: unzip(res.body) } : res.body);
  const plain = (res) => (res.body && Object.keys(res.body).length ? JSON.stringify(sorted(written(res))) : res.text || '')
    // The test's server has another port each time (a rep's private link).
    .replace(/http:\/\/127\.0\.0\.1:\d+/g, '')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'T')
    // An invoice prints its time, and a minute may pass between two.
    .replace(/\d\d\/\d\d\/\d{4} \d{1,2}:\d\d (?:AM|PM)/g, 'T')
    // The sheet of a limited member ends by saying so.
    .replace(/\r\n"محافظات هذا الملف",[^\n]*\n/, '');
  const different = [];
  const gotten = new Map();
  const compare = (address, mine, theirs) => {
    const [a, b] = [plain(mine), plain(theirs)];
    if (mine.status === theirs.status && a === b) return true;
    const at = [...a].findIndex((_letter, i) => a[i] !== b[i]);
    different.push(`${address}: ${mine.status}/${theirs.status} …${a.slice(Math.max(0, at - 60), at + 80)}… / …${b.slice(Math.max(0, at - 60), at + 80)}…`);
    return false;
  };
  // Two lists of the governorates themselves: his line of them.
  const places = ['GET /admin/areas', 'GET /admin/broadcast/places'];
  const [areas, allAreas] = [(await his.get('/admin/areas')).body, (await all.get('/admin/areas')).body];
  assert.deepEqual(Object.keys(areas.stats), ['نابلس']);
  assert.deepEqual(areas.stats['نابلس'], allAreas.stats['نابلس']);
  assert.equal(Object.keys(allAreas.stats).length > 10, true);
  assert.deepEqual((await his.get('/admin/broadcast/places')).body.governorates.map((one) => one.name), ['نابلس']);
  for (const rule of [...routes('GET', 'rows'), ...routes('GET', 'record')].filter((one) => !places.includes(keyOf(one)))) {
    const addresses = ROUTE_PLACES[keyOf(rule)].as === 'record' ? [addressOf(rule, here)] : listAddresses(rule, here);
    for (const address of addresses) {
      // eslint-disable-next-line no-await-in-loop
      const [mine, theirs] = [await read(his, address), await read(all, address)];
      gotten.set(address, mine);
      if (!compare(address, mine, theirs)) break;
    }
  }
  assert.deepEqual(different, []);

  await populate({ ...HEBRON, sectionId: section._id });
  let grown = 0;
  for (const [address, before_] of gotten) {
    // eslint-disable-next-line no-await-in-loop
    compare(`${address} with Hebron there`, await read(his, address), before_);
    // eslint-disable-next-line no-await-in-loop
    if (/^\/admin\/(api\/attention|drivers)$/.test(address)) grown += plain(await read(all, address)) !== plain(before_) ? 1 : 0;
  }
  assert.deepEqual(different, []);
  assert.equal(grown, 2, 'the others see it at once');
});
