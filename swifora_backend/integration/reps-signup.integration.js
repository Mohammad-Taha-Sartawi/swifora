// «كود المندوب» in the sign-up, and who an account belongs to after it is
// approved (services/repCodes.js, services/repLinks.js). Real HTTP, real
// routes, in-memory MongoDB replica set.
const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./repsHarness');
const { ALL_PERMISSIONS } = require('../src/services/adminPermissions');
const { isoDay } = require('../src/services/displayTime');
const { setGoogleTokenVerifierForTests } = require('../src/services/googleSignIn');

const { JENIN, NABLUS } = h;
const User = h.model('User');
const Store = h.model('Store');
const FieldRep = h.model('FieldRep');
const RepLink = h.model('RepLink');

let owner;
before(() => h.start('swifora_reps_signup'));
beforeEach(async () => { await h.clean(); owner = await h.owner(); });
after(async () => { setGoogleTokenVerifierForTests(null); await h.stop(); });

const check = (body, ip = h.from()) => h.request().post('/api/reps/check').set('X-Forwarded-For', ip).send(body);

test('a code is made by the system, and is asked about as it is typed', async () => {
  const rep = await h.rep(owner);
  assert.match(rep.code, /^[A-HJKMNP-Z2-9]{4}(-[A-HJKMNP-Z2-9]{4}){3}$/);
  const ok = await check({ code: rep.code, ...NABLUS }).expect(200);
  assert.equal(ok.body.message, 'تمام، الكود صحيح لمحافظة نابلس.');
  assert.equal(ok.headers['cache-control'], 'no-store');
  // Small letters, spaces, no dashes, a direction mark a copy brings.
  for (const typed of [rep.code.toLowerCase(), rep.code.replaceAll('-', ' '), `  ${rep.code.replaceAll('-', '')}\n`, `\u200e${rep.code}\u200f`]) {
    // eslint-disable-next-line no-await-in-loop
    await check({ code: typed, ...NABLUS }).expect(200);
  }
  const other = await check({ code: rep.code, ...JENIN }).expect(400);
  assert.deepEqual([other.body.code, other.body.governorate], ['REP_CODE_OTHER_GOVERNORATE', 'نابلس']);
  assert.match(other.body.error, /هالكود لمحافظة نابلس/);
  assert.equal((await check({ code: rep.code }).expect(400)).body.code, 'REP_CODE_NEEDS_PLACE');
  for (const wrong of ['', 'ABCD', `${rep.code}X`, 'O0O0-1111-LLLL-IIII', { $gt: '' }, 'A'.repeat(5000), null]) {
    // eslint-disable-next-line no-await-in-loop
    assert.equal((await check({ code: wrong, ...NABLUS }).expect(400)).body.code, 'REP_CODE_INVALID', String(wrong).slice(0, 30));
  }
  // His name is nobody's business before the approval.
  assert.doesNotMatch(ok.text, new RegExp(rep.name));
});

test('guessing codes is stopped after a few', async () => {
  const ip = h.from();
  let last;
  for (let i = 0; i < 31; i += 1) last = await check({ code: 'ABCD-EFGH-JKMN-PQRS', ...NABLUS }, ip); // eslint-disable-line no-await-in-loop
  assert.equal(last.status, 429);
  await check({ code: 'ABCD-EFGH-JKMN-PQRS', ...NABLUS }).expect(400);
});

for (const side of ['driver', 'store']) {
  test(`a ${side} signs up with a code: the request says whose, and the approval links it`, async () => {
    const rep = await h.rep(owner, { name: 'سامر عودة' });
    await h.signUp(side, { repCode: rep.code.toLowerCase().replaceAll('-', ' ') }).expect(201);
    const [request] = await h.waiting(side);
    const list = (await owner.get(side === 'store' ? '/admin/stores/requests' : '/admin/drivers/pending').expect(200)).body;
    const shown = (Array.isArray(list) ? list : list.requests || list.pending)[0];
    assert.deepEqual(shown.rep, { id: rep.id, name: 'سامر عودة', governorate: 'نابلس', problem: '' });
    assert.equal(shown.repId, undefined);
    // Not his before the approval.
    assert.equal(await RepLink.countDocuments(), 0);

    const done = await owner.post(h.approveUrl(side, request._id)).expect(200);
    assert.match(done.body.message, /وصار تابع للمندوب سامر عودة/);
    const account = side === 'store' ? await Store.findOne().lean() : await User.findOne({ role: 'provider' }).lean();
    const link = await RepLink.findOne().lean();
    assert.deepEqual([String(link.accountId), String(link.repId), link.side, link.by, link.open], [String(account._id), rep.id, side, 'code', true]);
    assert.equal(new Date(link.free[0].until).getTime(), new Date(account.freeUntil).getTime(), 'with its free month');
    const { accounts: [row], rep: after } = await h.details(owner, rep.id);
    assert.deepEqual([row.state, row.stateText, row.received, row.canOpen], ['free', 'بالشهر المجاني', 0, true]);
    assert.deepEqual([after.drivers.joined, after.stores.joined], side === 'store' ? [0, 1] : [1, 0]);
  });

  test(`a ${side} with a wrong code is told, and may go on without it`, async () => {
    const rep = await h.rep(owner);
    const wrong = await h.signUp(side, { repCode: 'ABCD-EFGH-JKMN-PQRS' }).expect(400);
    assert.equal(wrong.body.code, 'REP_CODE_INVALID');
    const other = await h.signUp(side, { repCode: rep.code, place: JENIN }).expect(400);
    assert.equal(other.body.code, 'REP_CODE_OTHER_GOVERNORATE');
    assert.equal((await h.waiting(side)).length, 0);
    // An empty one, none (an old app) and another governorate without it.
    await h.signUp(side, { repCode: '  ' }).expect(201);
    await h.signUp(side).expect(201);
    await h.signUp(side, { place: JENIN }).expect(201);
    const requests = await h.waiting(side);
    assert.deepEqual(requests.map((one) => one.repId), [null, null, null]);
    await owner.post(h.approveUrl(side, requests[0]._id)).expect(200);
    assert.equal(await RepLink.countDocuments(), 0);
  });

  test(`two approvals of one ${side} at once: one account, one link`, async () => {
    const rep = await h.rep(owner);
    await h.signUp(side, { repCode: rep.code }).expect(201);
    const [request] = await h.waiting(side);
    const answers = await Promise.all([owner, await h.owner()].map((who) => who.post(h.approveUrl(side, request._id))));
    assert.equal(answers.filter((res) => res.status === 200).length, 1, answers.map((res) => res.text).join('\n'));
    assert.equal(await RepLink.countDocuments(), 1);
  });

  test(`a rep stopped between the sign-up of a ${side} and its approval`, async () => {
    const rep = await h.rep(owner);
    await h.signUp(side, { repCode: rep.code }).expect(201);
    await owner.post(`/admin/reps/${rep.id}/stop`, { version: rep.version }).expect(200);
    // New sign-ups with it are refused, as if there were none.
    assert.equal((await h.signUp(side, { repCode: rep.code }).expect(400)).body.code, 'REP_CODE_INVALID');
    const [request] = await h.waiting(side);
    const done = await owner.post(h.approveUrl(side, request._id)).expect(200);
    assert.match(done.body.message, /ما انربط بمندوب: كود المندوب .* موقوف/);
    assert.equal(await RepLink.countDocuments(), 0);
  });

  test(`the governorate of a ${side}'s request is not the rep's any more at the approval`, async () => {
    const rep = await h.rep(owner);
    await h.signUp(side, { repCode: rep.code }).expect(201);
    const [request] = await h.waiting(side);
    await h.model(side === 'store' ? 'PendingStore' : 'PendingProvider').updateOne({ _id: request._id }, { $set: JENIN });
    const list = (await owner.get(side === 'store' ? '/admin/stores/requests' : '/admin/drivers/pending').expect(200)).body;
    assert.match((Array.isArray(list) ? list : list.requests || list.pending)[0].rep.problem, /لمحافظة نابلس، والطلب من جنين/);
    const done = await owner.post(h.approveUrl(side, request._id)).expect(200);
    assert.match(done.body.message, /ما انربط بمندوب/);
    assert.equal(await RepLink.countDocuments(), 0);
  });
}

test('somebody whose account was deleted a short while ago: the request says where he was', async () => {
  const rep = await h.rep(owner);
  const one = await h.driver(JENIN);
  const merchant = await User.findById((await h.store(JENIN)).userId).lean();
  await owner.del(`/admin/drivers/${one._id}`).expect(200);
  await owner.del(`/admin/stores/${(await Store.findOne({ userId: merchant._id }).lean())._id}`).expect(200);
  // By his number, and by his email; a new one is nobody's.
  await h.signUp('driver', { repCode: rep.code, phone: one.phoneNumbers[0].number }).expect(201);
  await h.signUp('store', { email: merchant.email }).expect(201);
  await h.signUp('driver').expect(201);
  const read = async (who, side) => (await who.get(side === 'store' ? '/admin/stores/requests' : '/admin/drivers/pending').expect(200)).body;
  const day = isoDay(new Date());
  const [fresh, back] = await read(owner, 'driver');
  assert.equal(fresh.deletedBefore, null);
  assert.deepEqual([back.deletedBefore, back.rep.name], [{ role: 'provider', governorate: 'جنين', day }, rep.name]);
  assert.deepEqual((await read(owner, 'store'))[0].deletedBefore, { role: 'store', governorate: 'جنين', day });
  // Staff of نابلس: that he had one, not where.
  const limited = await h.browserOf(await h.staffAccount([...ALL_PERMISSIONS], { governorates: ['نابلس'] }));
  assert.equal((await read(limited, 'driver')).at(-1).deletedBefore.governorate, 'ثانية');
});

test('one governorate has several reps: each with his own code, and who signs up is of the one whose code it was', async () => {
  const reps = [await h.rep(owner, { name: 'سامر عودة' }), await h.rep(owner, { name: 'رامي حسن' }), await h.rep(owner, { name: 'ليث كمال' })];
  assert.equal(new Set(reps.map((rep) => rep.code)).size, 3);
  assert.equal(new Set(reps.map((rep) => rep.link)).size, 3);
  assert.deepEqual(reps.map((rep) => rep.governorate), ['نابلس', 'نابلس', 'نابلس']);
  for (const [i, rep] of reps.entries()) {
    /* eslint-disable no-await-in-loop */
    await check({ code: rep.code, ...NABLUS }).expect(200);
    const side = i === 1 ? 'store' : 'driver';
    await h.signUp(side, { repCode: rep.code }).expect(201);
    const [request] = await h.waiting(side);
    assert.match((await owner.post(h.approveUrl(side, request._id)).expect(200)).body.message, new RegExp(`تابع للمندوب ${rep.name}`));
    /* eslint-enable no-await-in-loop */
  }
  const joined = async (rep) => { const { drivers, stores } = await h.row(owner, rep.id); return [drivers.joined, stores.joined]; };
  assert.deepEqual([await joined(reps[0]), await joined(reps[1]), await joined(reps[2])], [[1, 0], [0, 1], [1, 0]]);
  // One of them stopped: the others' codes go on.
  await owner.post(`/admin/reps/${reps[0].id}/stop`, { version: (await h.row(owner, reps[0].id)).version }).expect(200);
  assert.equal((await check({ code: reps[0].code, ...NABLUS }).expect(400)).body.code, 'REP_CODE_INVALID');
  await check({ code: reps[1].code, ...NABLUS }).expect(200);
  // The same name in the same governorate is asked about, and may be another man.
  const same = { name: 'رامي حسن', governorate: 'نابلس', driverPercent: 30, storePercent: 20, months: 6 };
  assert.equal((await owner.post('/admin/reps', same).expect(409)).body.code, 'REP_EXISTS');
  await owner.post('/admin/reps', { ...same, sameName: true }).expect(200);
  assert.equal(await FieldRep.countDocuments({ governorate: 'نابلس' }), 4);
});

test('a customer has no rep', async () => {
  const rep = await h.rep(owner);
  await h.request().post('/api/auth/register').set('X-Forwarded-For', h.from()).send({
    fullName: 'زبون جديد', email: 'buyer@example.test', phone: '0598199999', password: h.PASSWORD, role: 'customer', ...NABLUS, privacyPolicy: true, repCode: rep.code,
  }).expect(201);
  assert.equal(await RepLink.countDocuments(), 0);
});

test('a driver signing up with Google writes the code with his details', async () => {
  setGoogleTokenVerifierForTests(async () => ({ sub: 'g-1', email: 'gdriver@example.test', email_verified: true, name: 'سائق جوجل', aud: process.env.GOOGLE_OAUTH_CLIENT_IDS, iss: 'https://accounts.google.com' }));
  const rep = await h.rep(owner);
  const ip = h.from();
  const post = (url, body) => h.request().post(url).set('X-Forwarded-For', ip).send(body);
  const first = await post('/api/auth/google', { idToken: `${'x'.repeat(30)}.${'y'.repeat(30)}.${'z'.repeat(30)}`, role: 'provider' }).expect(200);
  const form = { registrationToken: first.body.registrationToken, fullName: 'سائق جوجل', phone: '0598188888', ...NABLUS, serviceTypes: ['product'], privacyPolicy: true };
  assert.equal((await post('/api/auth/google/complete', { ...form, repCode: 'nope' }).expect(400)).body.code, 'REP_CODE_INVALID');
  assert.equal((await post('/api/auth/google/complete', { ...form, ...JENIN, repCode: rep.code }).expect(400)).body.code, 'REP_CODE_OTHER_GOVERNORATE');
  const done = await post('/api/auth/google/complete', { ...form, repCode: rep.code });
  assert.ok(done.status < 300, done.text);
  assert.equal(String((await h.waiting('driver'))[0].repId), rep.id);
});

test('a refused sign-up that is put back still knows its rep', async () => {
  const rep = await h.rep(owner);
  await h.signUp('driver', { repCode: rep.code }).expect(201);
  const [request] = await h.waiting('driver');
  await owner.del(`/admin/drivers/pending/${request._id}/reject`).send({ reason: 'الصورة مش واضحة' }).expect(200);
  const refused = await h.model('RejectedSignup').findOne().lean();
  await owner.post(`/admin/refused-signups/drivers/${refused._id}/return`).expect(200);
  const [again] = await h.waiting('driver');
  assert.equal(String(again.repId), rep.id);
  await owner.post(h.approveUrl('driver', again._id)).expect(200);
  assert.equal(await RepLink.countDocuments({ open: true }), 1);
});

test('the owner gives an account to a rep: his governorate only, one rep, no demo account', async () => {
  const [rep, second] = [await h.rep(owner), await h.rep(owner)];
  const [mine, far, demo] = [await h.driver({ createdAt: new Date('2026-05-02T10:00:00Z') }), await h.driver(JENIN), await h.driver({ demoKitId: '0123456789abcdef01234567' })];
  const shop = await h.store();
  const demoShop = await h.store({ owner: { demoKitId: '0123456789abcdef01234567' } });
  const listed = async (side, search = '') => (await owner.get(`/admin/reps/${rep.id}/candidates?side=${side}&search=${encodeURIComponent(search)}`).expect(200)).body.accounts.map((one) => one.accountId);
  assert.deepEqual(await listed('driver'), [String(mine._id)]);
  assert.deepEqual(await listed('store'), [String(shop._id)]);
  assert.deepEqual(await listed('store', shop.name), [String(shop._id)]);
  assert.deepEqual(await listed('driver', mine.publicId), [String(mine._id)]);
  assert.deepEqual(await listed('driver', 'لا أحد'), []);

  const add = (one, side, accountId) => owner.post(`/admin/reps/${one.id}/accounts`, { side, accountId: String(accountId) });
  const added = await add(rep, 'driver', mine._id).expect(200);
  assert.match(added.body.message, new RegExp(`${mine.fullName} تابع للمندوب ${rep.name}`));
  assert.equal((await add(rep, 'driver', far._id).expect(409)).body.code, 'OTHER_GOVERNORATE');
  assert.equal((await add(rep, 'driver', demo._id).expect(409)).body.code, 'DEMO_ACCOUNT');
  assert.equal((await add(rep, 'store', demoShop._id).expect(409)).body.code, 'DEMO_ACCOUNT');
  assert.match((await add(second, 'driver', mine._id).expect(409)).body.message, new RegExp(`تابع للمندوب ${rep.name}`));
  assert.equal((await add(rep, 'customer', mine._id).expect(400)).body.code, 'INVALID_SIDE');
  assert.equal((await add(rep, 'store', mine._id).expect(404)).body.code, 'ACCOUNT_NOT_FOUND');
  assert.deepEqual(await listed('driver'), []);
  const { accounts: [row] } = await h.details(owner, rep.id);
  assert.deepEqual([row.by, row.signedUpDay, row.state], ['team', '2026-05-02', 'on']);

  // Two reps at once: one of them.
  const both = await Promise.all([add(rep, 'store', shop._id), add(second, 'store', shop._id)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
  // Taken off him again: free for another.
  await owner.post(`/admin/reps/${rep.id}/accounts/${row.linkId}/remove`, {}).expect(400);
  await owner.post(`/admin/reps/${rep.id}/accounts/${row.linkId}/remove`, { reason: 'انضاف بالغلط' }).expect(200);
  assert.equal((await owner.post(`/admin/reps/${rep.id}/accounts/${row.linkId}/remove`, { reason: 'انضاف بالغلط' }).expect(409)).body.code, 'LINK_ENDED');
  await add(second, 'driver', mine._id).expect(200);
});

test('accounts added by hand and those from before belong to nobody', async () => {
  await h.rep(owner);
  await owner.post('/admin/drivers', {
    driverName: 'سائق باليد', driverEmail: 'hand@example.test', driverPhone: '0598177777', driverGovernorate: 'نابلس', driverArea: 'Nablus',
    driverPassword: h.PASSWORD, driverPasswordConfirm: h.PASSWORD,
  }).expect(200);
  assert.equal(await RepLink.countDocuments(), 0);
});

test('a rep is edited, stopped and started; a code never changes', async () => {
  const rep = await h.rep(owner, { name: 'سامر' });
  const edit = (version, extra = {}) => owner.put(`/admin/reps/${rep.id}`, { name: 'سامر', governorate: 'نابلس', driverPercent: 30, storePercent: 20, months: 6, version, ...extra });
  assert.equal((await edit(rep.version).expect(200)).body.message, 'ما تغيّر إشي.');
  const changed = await edit(rep.version, { name: 'سامر عودة', driverPercent: 25.5, months: 12, code: 'AAAA' }).expect(200);
  assert.match(changed.body.message, /نسبته من السائق من «30%» إلى «25.5%».*بتنحسب من هلأ وطالع/);
  const now = await h.row(owner, rep.id);
  assert.deepEqual([now.name, now.code, now.driverPercent, now.months, now.storePercent], ['سامر عودة', rep.code, 25.5, 12, 20]);
  assert.equal((await edit(rep.version, { name: 'غيره' }).expect(409)).body.code, 'REP_CHANGED');
  for (const [field, value, code] of [['name', ' ', 'INVALID_NAME'], ['governorate', 'باريس', 'INVALID_GOVERNORATE'], ['driverPercent', 101, 'INVALID_PERCENT'], ['storePercent', '', 'INVALID_PERCENT'], ['storePercent', 1.234, 'INVALID_PERCENT'], ['months', 0, 'INVALID_MONTHS'], ['months', 1.5, 'INVALID_MONTHS']]) {
    // eslint-disable-next-line no-await-in-loop
    assert.equal((await edit(now.version, { [field]: value }).expect(400)).body.code, code, field);
  }
  // Another governorate: what he has stays his, after saying so.
  const mine = await h.driver();
  await owner.post(`/admin/reps/${rep.id}/accounts`, { side: 'driver', accountId: String(mine._id) }).expect(200);
  const asked = await edit(now.version, { governorate: 'جنين' }).expect(409);
  assert.deepEqual([asked.body.code, asked.body.linked], ['REP_HAS_ACCOUNTS', 1]);
  await edit(now.version, { governorate: 'جنين', confirmGovernorate: true }).expect(200);
  await check({ code: rep.code, ...JENIN }).expect(200);
  assert.equal(await RepLink.countDocuments({ open: true }), 1);

  // The same man twice.
  const again = { name: 'سامر', governorate: 'جنين', driverPercent: 25.5, storePercent: 20, months: 12 };
  assert.equal((await owner.post('/admin/reps', again).expect(409)).body.code, 'REP_EXISTS');
  await owner.post('/admin/reps', { ...again, sameName: true }).expect(200);
  assert.equal(new Set((await FieldRep.find().lean()).map((one) => one.code)).size, 2);

  const { version } = await h.row(owner, rep.id);
  await owner.post(`/admin/reps/${rep.id}/stop`, { version }).expect(200);
  assert.ok((await h.row(owner, rep.id)).stoppedAt);
  assert.equal((await owner.post(`/admin/reps/${rep.id}/accounts`, { side: 'driver', accountId: String((await h.driver(JENIN))._id) }).expect(409)).body.code, 'REP_STOPPED');
  await owner.post(`/admin/reps/${rep.id}/start`, { version: version + 1 }).expect(200);
  await check({ code: rep.code, ...JENIN }).expect(200);
});
