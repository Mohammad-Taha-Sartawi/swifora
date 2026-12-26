// The reps' tests (reps*.integration.js; not a test itself): the dashboard of
// staffHarness.js with the app's routes and the private page beside it, and
// drivers, stores, orders and payments written as the server keeps them.
process.env.EMAIL_DOMAIN_CHECK = 'off';
process.env.PASSWORD_RECOVERY_SECRET ||= 'swifora-integration-recovery-secret-2026-12-reps';
process.env.GOOGLE_OAUTH_CLIENT_IDS ||= 'reps-test.apps.googleusercontent.com';

const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const request = require('supertest');
const h = require('./staffHarness');

const model = (name) => require(`../src/models/${name}`);
// Whose unique indexes the rules lean on.
const INDEXED = ['FieldRep', 'RepLink', 'RepPayment', 'RepInvoice', 'MoneyEntry', 'PendingProvider', 'PendingStore'];

const PASSWORD = 'Cedar!River2026#Strong';
const NABLUS = { governorate: 'نابلس', area: 'Nablus' };
const HUWARA = { governorate: 'نابلس', area: 'Huwara' };
const JENIN = { governorate: 'جنين', area: 'Jenin' };
const DAY = 24 * 60 * 60 * 1000;
const at = (day, hour = 10) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00Z`);

let app;
let ip = 0;
let n = 0;
const from = () => { ip += 1; return `198.51.${100 + Math.floor(ip / 250)}.${(ip % 250) + 1}`; };

async function start(name) {
  app = await h.start(name);
  app.set('trust proxy', 'loopback');
  await Promise.all(INDEXED.map((one) => model(one).createIndexes()));
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/stores', require('../src/routes/stores'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/reps', require('../src/routes/reps'));
  app.use('/rep', require('../src/routes/repPage'));
  return app;
}

/** A rep added by the owner on his page: his row as the page shows it. */
async function rep(owner, extra = {}) {
  n += 1;
  const { body } = await owner.post('/admin/reps', { name: `مندوب ${n}`, governorate: 'نابلس', driverPercent: 30, storePercent: 20, months: 6, ...extra }).expect(200);
  return row(owner, body.id);
}
const row = async (owner, id) => (await owner.get('/admin/reps').expect(200)).body.reps.find((one) => one.id === String(id));
const details = async (owner, id) => (await owner.get(`/admin/reps/${id}`).expect(200)).body;

/** The app's sign-up of a driver or a store, from its own network. */
function signUp(side, extra = {}) {
  n += 1;
  const phone = `05981${String(n).padStart(5, '0')}`;
  const email = `new${n}@example.test`;
  const place = { ...NABLUS, ...(extra.place || {}) };
  const { place: ignored, ip: address = from(), ...more } = extra;
  if (side === 'store') {
    return request(app).post('/api/stores/register').set('X-Forwarded-For', address).send({
      ownerName: `تاجر ${n}`, email, password: PASSWORD, storeName: `متجر ${n}`, description: '', phone, ...place, lat: 32.22, lng: 35.25,
      privacyPolicy: 'true', sectionNote: 'بيع خبز', ...more,
    });
  }
  return request(app).post('/api/auth/register').set('X-Forwarded-For', address).send({
    fullName: `سائق ${n}`, email, phone, password: PASSWORD, role: 'provider', ...place, serviceTypes: ['product'], privacyPolicy: true, ...more,
  });
}

/** Waiting requests, newest last; the team has picked a store's section. */
async function waiting(side) {
  if (side !== 'store') return model('PendingProvider').find({}).sort({ _id: 1 }).lean();
  const section = await model('StoreSection').findOneAndUpdate({ name: 'مخابز' }, { $setOnInsert: { name: 'مخابز' } }, { upsert: true, returnDocument: 'after' });
  await model('PendingStore').updateMany({ sectionId: null }, { $set: { sectionId: section._id } });
  return model('PendingStore').find({}).sort({ _id: 1 }).lean();
}
const approveUrl = (side, id) => (side === 'store' ? `/admin/stores/requests/${id}/approve` : `/admin/drivers/pending/${id}/approve`);

/** Signs in on the app: { as } sends a request of it. */
async function phoneOf(user) {
  await model('User').updateOne({ _id: user._id }, { $set: { password: await bcrypt.hash(PASSWORD, 4), verified: true } });
  const login = await request(app).post('/api/auth/login').set('X-Forwarded-For', from()).send({ email: user.email, password: PASSWORD, role: user.role });
  assert.equal(login.status, 200, login.text);
  return (method, url, body = {}) => request(app)[method](url).set('Authorization', `Bearer ${login.body.token}`).set('X-Forwarded-For', from()).send(body);
}

const driver = (extra = {}) => h.user('provider', { ...NABLUS, ...extra });
async function store(extra = {}) {
  const { owner: ownerExtra = {}, ...fields } = extra;
  const user = await h.user('store', { ...NABLUS, ...ownerExtra });
  n += 1;
  return model('Store').create({
    userId: user._id, name: `متجر ${n}`, phone: '0599123456', sectionId: new mongoose.Types.ObjectId(), ...NABLUS, location: { lat: 32.22, lng: 35.25 },
    billing: { plan: 'commission', enabled: true }, ...fields,
  });
}

/** An order he was charged [net] + [vat] for. */
const order = (who, day, net, vat = 0) => model('Order').collection.insertOne({
  providerId: who._id, customerId: new mongoose.Types.ObjectId(), type: 'product', description: 'خبز', status: 'completed', price: 100, demoKitId: null,
  platformCommission: Math.round((net + vat) * 100) / 100, commissionVat: vat, commissionVatPercent: vat ? 16 : 0, acceptedAt: at(day), completedAt: at(day, 11), createdAt: at(day, 9),
});
const paid = (who, day, amount) => model('CommissionPayment').create({ driverId: who._id, amount, paidAt: at(day, 12) });
const storeLine = (shop, fields) => model('StoreBillingEntry').create({ storeId: shop._id, ...fields });

/** The link of an account, moved to have started on [day]. */
const linkedOn = (accountId, day, extra = {}) => model('RepLink').updateOne({ accountId }, { $set: { from: at(day, 0), signedUpAt: at(day, 0), ...extra } });

/** The rep's own terms, as if he had been added on [day]. */
const repSince = (id, day) => model('FieldRep').updateOne({ _id: id }, { $set: { 'terms.0.at': at(day, 0), createdAt: at(day, 0) } });

/** A payment of before the rule that a month is paid when it is over: it may be more than what was his. */
async function takenBefore(rep, day, amount) {
  const payment = await model('RepPayment').create({ repId: rep.id, amount, day, at: at(day), adminName: 'المدير' });
  await require('../src/services/moneyEntries').writeRepExpense(payment, rep.name, {});
  return payment;
}

module.exports = {
  ...h, DAY, HUWARA, JENIN, NABLUS, PASSWORD, app: () => app, approveUrl, at, details, driver, from, linkedOn, model, order, paid, phoneOf, rep, repSince, request: () => request(app), row, signUp, start, store, storeLine, takenBefore, waiting,
};
