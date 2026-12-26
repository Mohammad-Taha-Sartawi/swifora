// The governorate of a driver or a store (the owner, 2026-12-25): never
// changed by himself, by any version of the app; the team changes it with a
// reason, and an account that has a rep leaves him then
// (services/governorateChanges.js). Real HTTP, in-memory MongoDB replica set.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./repsHarness');
const { presentActivity } = require('../src/services/staffActivity');

const { HUWARA, JENIN, NABLUS, at } = h;
const User = h.model('User');
const Store = h.model('Store');
const RepLink = h.model('RepLink');
const GovernorateChange = h.model('GovernorateChange');

let owner;
before(() => h.start('swifora_governorate_change'));
beforeEach(async () => { await h.clean(); owner = await h.owner(); });
after(() => h.stop());

const placeOf = async (Model, id) => { const { governorate, area } = await Model.findById(id).lean(); return { governorate, area }; };
const repOf = async (side, account, extra) => {
  const rep = await h.rep(owner, extra);
  await owner.post(`/admin/reps/${rep.id}/accounts`, { side, accountId: String(account._id) }).expect(200);
  return rep;
};
const REASON = 'انتقل على بيت جديد';
const change = (side, id, body) => owner.put(`/admin/${side}s/${id}/governorate`, body);

test('a driver picks his village, never another governorate, whatever his app is', async () => {
  const one = await h.driver();
  const app = await h.phoneOf(one);
  await app('put', '/api/users/area', { area: 'Jenin' }).expect(400);
  for (const body of [JENIN, { ...JENIN, governorateReason: REASON, leaveRep: true }]) {
    const refused = await app('put', '/api/users/area', body).expect(409); // eslint-disable-line no-await-in-loop
    assert.deepEqual([refused.body.code, refused.body.error], ['GOVERNORATE_LOCKED', 'ما بتقدر تغيّر محافظتك لحالك. احكي مع الدعم وهم بيغيّروها إلك.']);
  }
  assert.deepEqual(await placeOf(User, one._id), NABLUS);
  const moved = await app('put', '/api/users/area', HUWARA).expect(200);
  assert.equal(moved.body.user.area, 'Huwara');
  assert.deepEqual(await placeOf(User, one._id), HUWARA);
  assert.equal(await GovernorateChange.countDocuments(), 0);

  // An old account with only its village: its governorate is known from it.
  const old = await h.driver({ governorate: '' });
  const his = await h.phoneOf(old);
  await his('put', '/api/users/area', JENIN).expect(409);
  await his('put', '/api/users/area', HUWARA).expect(200);
  // One with neither picks its first.
  const blank = await h.driver({ governorate: '', area: '' });
  await (await h.phoneOf(blank))('put', '/api/users/area', JENIN).expect(200);
});

test('a store is where the team put it; a customer moves as before', async () => {
  const shop = await h.store();
  const merchant = await User.findById(shop.userId).lean();
  await (await h.phoneOf(merchant))('put', '/api/users/area', JENIN).expect(403);
  assert.deepEqual([await placeOf(User, merchant._id), await placeOf(Store, shop._id)], [NABLUS, NABLUS]);
  const buyer = await h.user('customer', NABLUS);
  await (await h.phoneOf(buyer))('put', '/api/users/area', JENIN).expect(200);
  assert.deepEqual(await placeOf(User, buyer._id), JENIN);
});

for (const side of ['driver', 'store']) {
  test(`the team moves a ${side}: with a reason, told of its rep, and it is all kept`, async () => {
    const Model = side === 'store' ? Store : User;
    const account = side === 'store' ? await h.store() : await h.driver();
    const rep = await repOf(side, account, { name: 'سامر عودة' });
    const id = account._id;
    const view = async () => (await owner.get(`/admin/${side}s/${id}/governorate`).expect(200)).body;
    const seen = await view();
    assert.deepEqual([seen.governorate, seen.area, seen.rep.name, seen.changes], ['نابلس', 'Nablus', 'سامر عودة', []]);

    assert.equal((await change(side, id, JENIN).expect(400)).body.code, 'GOVERNORATE_REASON_REQUIRED');
    assert.equal((await change(side, id, { ...JENIN, governorateReason: 'x' }).expect(400)).status, 400);
    assert.equal((await change(side, id, { governorate: 'جنين', area: 'Huwara', governorateReason: REASON }).expect(400)).body.code, 'INVALID_AREA');
    assert.equal((await change(side, id, { ...HUWARA, governorateReason: REASON }).expect(409)).body.code, 'SAME_GOVERNORATE');
    const told = await change(side, id, { ...JENIN, governorateReason: REASON }).expect(409);
    assert.deepEqual([told.body.code, told.body.rep.name], ['LEAVES_REP', 'سامر عودة']);
    assert.match(told.body.message, /بيبطّل تابع إله/);
    assert.deepEqual(await placeOf(Model, id), NABLUS, 'nothing before he says yes');

    // Two people at once: moved once.
    const both = await Promise.all([1, 2].map(() => change(side, id, { ...JENIN, governorateReason: REASON, leaveRep: true })));
    assert.deepEqual(both.map((res) => res.status).sort(), [200, 409], both.map((res) => res.text).join('\n'));
    assert.match(both.find((res) => res.status === 200).body.message, /من نابلس إلى جنين.*انتهت تبعيته للمندوب سامر عودة/);
    assert.deepEqual(await placeOf(Model, id), JENIN);
    if (side === 'store') assert.deepEqual(await placeOf(User, account.userId), JENIN);
    const link = await RepLink.findOne().lean();
    assert.deepEqual([link.open, link.ended.why, link.ended.to, link.ended.reason], [false, 'governorate', 'جنين', REASON]);
    const [kept] = (await view()).changes;
    assert.deepEqual([kept.from, kept.to, kept.reason, kept.repName, kept.byName], ['نابلس', 'جنين', REASON, 'سامر عودة', 'صاحب المنصة']);
    assert.equal(new Date(kept.at).getTime(), new Date(link.until).getTime(), 'left at that moment');

    // Coming back does not bring the rep back.
    await change(side, id, { ...NABLUS, governorateReason: 'رجع' }).expect(200);
    assert.equal((await view()).rep, null);
    assert.equal(await RepLink.countDocuments({ open: true }), 0);
    assert.equal((await view()).changes.length, 2);
    // Only the owner gives it again, from that day.
    await owner.post(`/admin/reps/${rep.id}/accounts`, { side, accountId: String(id) }).expect(200);
    const { accounts, rep: row } = await h.details(owner, rep.id);
    assert.deepEqual([accounts.length, row[`${side}s`]], [2, { joined: 1, now: 1 }]);

    const entry = await h.logged({ action: side === 'store' ? 'تغيير محافظة متجر' : 'تغيير محافظة سائق', success: true });
    assert.match(entry.message, /من نابلس إلى جنين|من جنين إلى نابلس/);
    // Read with the change itself: why, and whose it was.
    const first = await h.logged({ _id: { $ne: entry._id }, action: entry.action, success: true, message: /للمندوب سامر عودة/ });
    const { details } = presentActivity(first);
    assert.deepEqual(details.filter(({ value }) => [REASON, 'سامر عودة'].includes(value)).length, 2, JSON.stringify(details));
  });
}

test('what the driver owed from before he left is his rep\'s when it is paid later; nothing after', async () => {
  const one = await h.driver();
  const rep = await repOf('driver', one);
  await h.repSince(rep.id, '2026-08-01');
  await h.linkedOn(one._id, '2026-09-01');
  await h.order(one, '2026-11-10', 100);
  await change('driver', one._id, { ...JENIN, governorateReason: REASON, leaveRep: true }).expect(200);
  await RepLink.updateOne({}, { $set: { until: at('2026-11-14') } });
  await h.order(one, '2026-11-20', 100);
  assert.equal((await h.row(owner, rep.id)).earned, 0);
  await h.paid(one, '2026-12-05', 200);
  assert.deepEqual([(await h.row(owner, rep.id)).received, (await h.row(owner, rep.id)).earned], [100, 30]);
});

test('the profile form asks the same, and leaves the rest alone without it', async () => {
  const one = await h.driver();
  await repOf('driver', one, { name: 'سامر عودة' });
  const saved = await User.findById(one._id).lean();
  const form = (extra) => ({ fullName: 'اسم معدّل', email: saved.email, phone: saved.phoneNumbers[0].number, ...NABLUS, publicId: saved.publicId, isAvailable: true, status: 'active', ...extra });
  const put = (extra) => owner.put(`/admin/drivers/${one._id}/profile`, form(extra));
  assert.equal((await put(JENIN).expect(400)).body.code, 'GOVERNORATE_REASON_REQUIRED');
  assert.equal((await put({ ...JENIN, governorateReason: REASON }).expect(409)).body.code, 'LEAVES_REP');
  assert.equal((await User.findById(one._id).lean()).fullName, saved.fullName);
  // Same governorate, another village: no reason.
  assert.equal((await put(HUWARA).expect(200)).body.success, true);
  assert.equal((await put({ ...JENIN, governorateReason: REASON, leaveRep: true }).expect(200)).body.success, true);
  assert.deepEqual(await placeOf(User, one._id), JENIN);
  assert.equal(await RepLink.countDocuments({ open: true }), 0);
  assert.equal(await GovernorateChange.countDocuments(), 1);
});

test('a store\'s own change request that moves it does the same', async () => {
  const section = await h.model('StoreSection').create({ name: 'مخابز' });
  const shop = await h.store({ sectionId: section._id });
  const merchant = await User.findById(shop.userId).lean();
  await repOf('store', shop, { name: 'سامر عودة' });
  const sent = await (await h.phoneOf(merchant))('post', '/api/stores/me/change-request', { message: 'نقلنا المتجر على جنين' });
  assert.ok(sent.status < 300, sent.text);
  const request = await h.model('StoreChangeRequest').findOne().lean();
  const form = (extra) => ({
    name: shop.name, ownerName: merchant.fullName, phone: '0599123456', email: merchant.email, description: '', sectionId: String(section._id), changeRequestId: String(request._id), ...JENIN, ...extra,
  });
  const url = `/admin/stores/${shop._id}/profile`;
  assert.equal((await owner.put(url, form()).expect(400)).body.code, 'GOVERNORATE_REASON_REQUIRED');
  assert.equal((await owner.put(url, form({ governorateReason: REASON })).expect(409)).body.code, 'LEAVES_REP');
  assert.equal((await h.model('StoreChangeRequest').findOne().lean()).status, 'pending');
  await owner.put(url, form({ governorateReason: REASON, leaveRep: true })).expect(200);
  assert.notEqual((await h.model('StoreChangeRequest').findOne().lean()).status, 'pending');
  assert.deepEqual([await placeOf(Store, shop._id), await placeOf(User, merchant._id)], [JENIN, JENIN]);
  assert.equal(await RepLink.countDocuments({ open: true }), 0);
  assert.equal((await GovernorateChange.findOne().lean()).reason, REASON);
});

test('staff: who may edit an account, inside his governorates', async () => {
  const one = await h.driver();
  const watcher = await h.browserOf(await h.staffAccount(['drivers.view']));
  await watcher.get(`/admin/drivers/${one._id}/governorate`).expect(200);
  await watcher.put(`/admin/drivers/${one._id}/governorate`, { ...JENIN, governorateReason: REASON }).expect(403);
  const limited = await h.browserOf(await h.staffAccount(['drivers.view', 'drivers.edit'], { governorates: ['نابلس'] }));
  assert.equal((await limited.put(`/admin/drivers/${one._id}/governorate`, { ...JENIN, governorateReason: REASON }).expect(400)).body.code, 'NOT_YOUR_PLACE');
  const far = await h.browserOf(await h.staffAccount(['drivers.view', 'drivers.edit'], { governorates: ['جنين'] }));
  assert.ok([403, 404].includes((await far.get(`/admin/drivers/${one._id}/governorate`)).status));
  const both = await h.browserOf(await h.staffAccount(['drivers.view', 'drivers.edit'], { governorates: ['نابلس', 'جنين'] }));
  // His rep was edited to a governorate this staff member has no part in:
  // the account leaves him all the same.
  const rep = await repOf('driver', one);
  await owner.put(`/admin/reps/${rep.id}`, { ...rep, governorate: 'الخليل', confirmGovernorate: true }).expect(200);
  const move = (extra) => both.put(`/admin/drivers/${one._id}/governorate`, { ...JENIN, governorateReason: REASON, ...extra });
  assert.equal((await move().expect(409)).body.code, 'LEAVES_REP');
  await move({ leaveRep: true }).expect(200);
  assert.deepEqual(await placeOf(User, one._id), JENIN);
  assert.equal(await RepLink.countDocuments({ open: true }), 0);
});

test('a driver deleted for good leaves no trace of where he moved', async () => {
  const one = await h.driver();
  await repOf('driver', one);
  await change('driver', one._id, { ...JENIN, governorateReason: 'انتقل عند أهله', leaveRep: true }).expect(200);
  await owner.del(`/admin/drivers/${one._id}`).expect(200);
  assert.equal(await GovernorateChange.countDocuments(), 1, 'kept while he may be restored');
  await require('../src/services/deletedAccounts').purgeDeletedAccount(await h.model('DeletedAccount').findOne().lean());
  assert.equal(await GovernorateChange.countDocuments(), 0);
  assert.equal((await RepLink.findOne().lean()).ended.reason, '');
});
