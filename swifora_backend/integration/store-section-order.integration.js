// The order of the sections on «تسوّق» (the owner, 2026-12-24): the team
// moves one up or down, every customer sees it, and two people pressing at
// the same time never spoil it. The real app and dashboard routes on a real
// MongoDB (integration/orderWindowHarness.js).
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./orderWindowHarness');
const Store = require('../src/models/Store');
const StoreSection = require('../src/models/StoreSection');
const StaffActivity = require('../src/models/StaffActivity');
const { presentActivity } = require('../src/services/staffActivity');

const NAMES = ['مطاعم', 'مخابز', 'صيدليات', 'لحوم'];

before(() => harness.start('swifora_section_order'));
after(harness.stop);
let sections;
beforeEach(async () => {
  await harness.reset();
  sections = [];
  for (const [index, name] of NAMES.entries()) {
    sections.push(await StoreSection.create({ name, sortOrder: index, createdAt: new Date(2026, 0, index + 1) }));
  }
});

let made = 0;
async function shopIn(section) {
  made += 1;
  const owner = await require('../src/models/User').create({
    fullName: 'صاحب', email: `order${made}@example.test`, password: 'x', role: 'store', status: 'active',
    area: harness.AREA, governorate: harness.GOVERNORATE, publicId: String(71000 + made),
  });
  await Store.create({
    userId: owner._id, name: `متجر ${made}`, sectionId: section._id, phone: '0590000022',
    governorate: harness.GOVERNORATE, area: harness.AREA, location: harness.PLACE, open: true,
  });
}

const inDashboard = async (owner) => (await owner.get('/admin/stores/sections').expect(200)).body.map((row) => row.name);
const inApp = async (customer) => (await customer.get('/api/stores/sections').expect(200)).body.sections.map((row) => row.name);
const move = (person, section, rankNow, rankNew, rankPast) => person.put(`/admin/stores/sections/${section._id}/order`, { rankNow, rankNew, rankPast });

test('nobody moved one: the order they were added in; a move shows to every customer', async () => {
  for (const section of sections) await shopIn(section);
  const owner = await harness.dashboard();
  const customer = await harness.account('customer');
  assert.deepEqual(await inApp(customer), NAMES);
  const answer = await move(owner, sections[2], 3, 2, 'مخابز').expect(200);
  assert.equal(answer.body.message, 'قسم «صيدليات» صار رقم 2 من 4.');
  await move(owner, sections[2], 2, 1, 'مطاعم').expect(200);
  assert.deepEqual(await inApp(customer), ['صيدليات', 'مطاعم', 'مخابز', 'لحوم']);
  assert.deepEqual(await inDashboard(owner), ['صيدليات', 'مطاعم', 'مخابز', 'لحوم']);
  await move(owner, sections[2], 1, 2, 'مطاعم').expect(200);
  assert.deepEqual(await inApp(customer), ['مطاعم', 'صيدليات', 'مخابز', 'لحوم']);

  // A new one goes last, as always.
  await owner.post('/admin/stores/sections', { name: 'ورد' }).expect(201);
  assert.deepEqual(await inDashboard(owner), ['مطاعم', 'صيدليات', 'مخابز', 'لحوم', 'ورد']);
  // It has no store yet: after the others, wherever it is put.
  const flowers = await StoreSection.findOne({ name: 'ورد' });
  await move(owner, flowers, 5, 4, 'لحوم').expect(200);
  assert.deepEqual(await inApp(customer), ['مطاعم', 'صيدليات', 'مخابز', 'لحوم', 'ورد']);
});

test('sections with the same number or gaps are put right by the first move', async () => {
  await StoreSection.updateMany({}, { $set: { sortOrder: 0 } });
  await StoreSection.updateOne({ _id: sections[3]._id }, { $set: { sortOrder: 9 } });
  const owner = await harness.dashboard();
  assert.deepEqual(await inDashboard(owner), NAMES);
  await move(owner, sections[1], 2, 1, 'مطاعم').expect(200);
  assert.deepEqual(await inDashboard(owner), ['مخابز', 'مطاعم', 'صيدليات', 'لحوم']);
  assert.deepEqual((await StoreSection.find().sort({ sortOrder: 1 }).lean()).map((row) => row.sortOrder), [0, 1, 2, 3]);
});

test('two people at the same time: one is told the order changed, or both moves stay', async () => {
  const owner = await harness.dashboard();
  const staff = await harness.dashboard(['stores.view', 'stores.sections']);
  // The same section, and a press sent twice: one move.
  const same = await Promise.all([move(owner, sections[1], 2, 1, 'مطاعم'), move(staff, sections[1], 2, 1, 'مطاعم')]);
  assert.deepEqual(same.map((res) => res.status).sort(), [200, 409]);
  assert.match(same.find((res) => res.status === 409).body.message, /الترتيب|ترتيب/);
  assert.deepEqual(await inDashboard(owner), ['مخابز', 'مطاعم', 'صيدليات', 'لحوم']);
  // Two that share a neighbour.
  const near = await Promise.all([move(owner, sections[0], 2, 1, 'مخابز'), move(staff, sections[2], 3, 2, 'مطاعم')]);
  assert.deepEqual(near.map((res) => res.status).sort(), [200, 409]);
  // Two far apart, on numbers never put right: nothing is lost.
  await StoreSection.updateMany({}, { $set: { sortOrder: 0 } });
  const far = await Promise.all([move(owner, sections[0], 1, 2, 'مخابز'), move(staff, sections[2], 3, 4, 'لحوم')]);
  assert.deepEqual(far.map((res) => res.status), [200, 200]);
  assert.deepEqual(await inDashboard(owner), ['مخابز', 'مطاعم', 'لحوم', 'صيدليات']);
});

test('only one step from what is on the screen, only who may, and the log says it', async () => {
  const owner = await harness.dashboard();
  for (const [now, next, past] of [[1, 3, 'صيدليات'], [1, 1, 'مطاعم'], [1, 0, ''], ['1', '2', 'مخابز'], [undefined, 2, 'مخابز'], [1.5, 2.5, 'مخابز']]) {
    await move(owner, sections[0], now, next, past).expect(400);
  }
  await move(owner, sections[0], 2, 1, 'مطاعم').expect(409);
  await move(owner, sections[0], 1, 2, 'صيدليات').expect(409);
  await move(owner, sections[3], 4, 5, undefined).expect(409);
  await owner.put('/admin/stores/sections/64b000000000000000000001/order', { rankNow: 1, rankNew: 2, rankPast: 'مخابز' }).expect(404);
  assert.deepEqual(await inDashboard(owner), NAMES);
  const viewer = await harness.dashboard(['stores.view']);
  const refused = await move(viewer, sections[0], 1, 2, 'مخابز').expect(403);
  assert.equal(refused.body.requestable, true, 'offers to ask the owner for this move');
  const staff = await harness.dashboard(['stores.view', 'stores.sections']);
  await move(staff, sections[0], 1, 2, 'مخابز').expect(200);
  await harness.settle();
  const line = await StaffActivity.findOne({ permission: 'stores.sections', success: true, denied: false }).sort({ at: -1 }).lean();
  const shown = presentActivity(line);
  assert.match(shown.headline, /تغيير ترتيب قسم متاجر.*مطاعم/);
  assert.deepEqual(shown.changes, [{ label: 'ترتيبه بصفحة «تسوّق»', from: '1', to: '2' }]);
});
