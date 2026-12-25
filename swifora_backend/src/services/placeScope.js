// What a staff member of some governorates may read (services/staffPlaces.js).
// The one place where each kind of record says which governorate it is of:
// MODEL_PLACES. A list route runs inside a scope (runInPlaces), and there
// every query and count of a model gets that model's condition, whatever
// service makes it, so a list, its count, its badge and its search never
// disagree. One record by its id is asked with the same condition (mayOpen).
//
// A page about one record of his names others beside it: the customers of
// his driver, the account a phone was blocked for. Every request of his runs
// in a scope, which filters nothing there ({ only: [] }), and what writes
// those names asks hisHere which of them are his to see.
//
// Without a scope (the owner, who has all the governorates, the apps, the
// timers) no query is touched.
//
// Closed by default: a model that is not here cannot be read inside a scope,
// and test/staff-places.test.js fails until it is added.
const { AsyncLocalStorage } = require('node:async_hooks');
const mongoose = require('mongoose');
const { PRIMARY_GOVERNORATES } = require('./registrationLocation');
const { inPlaces, placeCondition } = require('./staffPlaces');

const scopes = new AsyncLocalStorage();
const model = (name) => mongoose.models[name] || require(`../models/${name}`);

/** What is worked out once in a request: the ids of its accounts, stores, orders… */
function createSets(limit) {
  const kept = new Map();
  const once = (key, read) => {
    if (!kept.has(key)) kept.set(key, wholePlatform(read));
    return kept.get(key);
  };
  const idsOf = async (name, filter, field = '_id') => (await model(name).find(filter).select(field).lean())
    .map((row) => row[field]).filter(Boolean);
  const sets = {
    limit,
    // A deleted account keeps its place in its archive: its chat, reports
    // and orders stay with whoever had them.
    archives: (field) => once(`archives.${field}`, async () => idsOf('DeletedAccount', await conditionOf('DeletedAccount', sets), field)),
    accounts: () => once('accounts', async () => {
      const [live, gone] = await Promise.all([idsOf('User', await conditionOf('User', sets)), sets.archives('userId')]);
      return [...live, ...gone];
    }),
    storeOwners: () => once('storeOwners', () => idsOf('Store', placeCondition(limit), 'userId')),
    stores: () => once('stores', async () => {
      const [live, gone] = await Promise.all([idsOf('Store', placeCondition(limit)), sets.archives('storeId')]);
      return [...live, ...gone];
    }),
    reps: () => once('reps', () => idsOf('FieldRep', placeCondition(limit))),
    orders: () => once('orders', () => idsOf('Order', placeCondition(limit))),
    storeOrders: () => once('storeOrders', async () => idsOf('StoreOrder', await conditionOf('StoreOrder', sets))),
    reports: () => once('reports', async () => idsOf('Report', await conditionOf('Report', sets))),
  };
  return sets;
}

const own = (sets) => placeCondition(sets.limit);
const ofAccount = (field) => async (sets) => ({ [field]: { $in: await sets.accounts() } });
const ofStore = async (sets) => ({ storeId: { $in: await sets.stores() } });
const ofRep = async (sets) => ({ repId: { $in: await sets.reps() } });
const ofOrder = async (sets) => ({ orderId: { $in: await sets.orders() } });
const ofStoreOrder = async (sets) => ({ storeOrderId: { $in: await sets.storeOrders() } });
const ofEitherOrder = async (sets) => ({
  $or: [
    { kind: 'order', subject: { $in: await sets.orders() } },
    { kind: 'storeOrder', subject: { $in: await sets.storeOrders() } },
  ],
});
// «بوصّلها أنا» has no delivery: its case is kept by the store's order.
const ofOrderOrStoreOrder = async (sets) => ({
  $or: [{ orderId: { $in: await sets.orders() } }, { orderId: { $in: await sets.storeOrders() } }],
});
const nobodys = () => ({ _id: { $in: [] } });

/** A file every account shares, or the team's own: why it has no governorate. */
const noPlace = (why) => ({ why });

// How each kind finds its governorate.
const MODEL_PLACES = Object.freeze({
  // Its own governorate.
  User: async (sets) => ({
    // A store's account is where its store is.
    $or: [{ role: { $ne: 'store' }, ...placeCondition(sets.limit) }, { role: 'store', _id: { $in: await sets.storeOwners() } }],
  }),
  Store: own,
  Order: own,
  PendingProvider: own,
  PendingStore: own,
  RejectedSignup: own,
  DeletedAccount: (sets) => ({
    $or: [
      { role: { $ne: 'store' }, ...placeCondition(sets.limit, 'account.') },
      { role: 'store', ...placeCondition(sets.limit, 'store.') },
    ],
  }),
  FieldRep: own,
  // The rep's.
  RepInvoice: ofRep,
  RepLink: ofRep,
  RepPayment: ofRep,
  // The account's.
  AccountBan: ofAccount('sourceUserId'),
  AccountChange: ofAccount('userId'),
  AccountDeletionRequest: ofAccount('userId'),
  AdEventUser: ofAccount('userId'),
  BroadcastRecipient: ofAccount('userId'),
  ChatMessage: ofAccount('userId'),
  CommissionAction: ofAccount('driverId'),
  CommissionPayment: ofAccount('driverId'),
  CustomerRating: ofAccount('customerId'),
  CustomerRefund: ofAccount('customerId'),
  Device: ofAccount('users.userId'),
  DriverInvoice: ofAccount('driverId'),
  DriverNameRequest: ofAccount('userId'),
  DriverSubscriptionCharge: ofAccount('driverId'),
  Feedback: ofAccount('userId'),
  GovernorateChange: ofAccount('userId'),
  InsuranceEntry: ofAccount('accountId'),
  LegalAcceptance: ofAccount('userId'),
  LegalAppSeen: ofAccount('userId'),
  Notification: ofAccount('userId'),
  PaymentCode: ofAccount('driverId'),
  PushToken: ofAccount('userId'),
  OrderRing: ofAccount('userId'),
  Rating: ofAccount('providerId'),
  SupportVoice: ofAccount('userId'),
  WebDeletionLink: ofAccount('userId'),
  // The store's.
  StoreBillingEntry: ofStore,
  StoreCategory: ofStore,
  StoreChangeRequest: ofStore,
  StoreInvoice: ofStore,
  StoreItem: ofStore,
  StoreOrder: ofStore,
  StorePaymentCode: ofStore,
  StoreRating: ofStore,
  // The order's.
  DeliveryPhoto: ofOrder,
  DeliveryReturn: ofOrder,
  InsuranceCase: ofOrderOrStoreOrder,
  Offer: ofOrder,
  OrderChatImage: ofOrder,
  OrderChatMessage: ofOrder,
  RejectedOrder: ofOrder,
  StoreOrderChatImage: ofStoreOrder,
  StoreOrderChatMessage: ofStoreOrder,
  OrderEvent: ofEitherOrder,
  OrderPriceChange: ofEitherOrder,
  CommissionExemption: async (sets) => ({
    $or: [
      { side: 'driver', subject: { $in: await sets.orders() } },
      { side: 'store', subject: { $in: await sets.storeOrders() } },
    ],
  }),
  // A movement: its order's, or without one its account's.
  AccountActivity: async (sets) => {
    const accounts = await sets.accounts();
    return {
      $or: [
        { orderId: { $in: await sets.orders() } },
        { orderId: null, providerId: { $in: accounts } },
        { orderId: null, providerId: null, customerId: { $in: accounts } },
      ],
    };
  },
  // The account it is about; without one its order's, then who sent it.
  Report: async (sets) => {
    const accounts = await sets.accounts();
    return {
      $or: [
        { reportedUserId: { $in: accounts } },
        { reportedUserId: null, orderId: { $in: await sets.orders() } },
        { reportedUserId: null, orderId: null, storeOrderId: { $in: await sets.storeOrders() } },
        { reportedUserId: null, orderId: null, storeOrderId: null, reporterId: { $in: accounts } },
      ],
    };
  },
  SupportImage: async (sets) => ({
    $or: [{ reportId: { $in: await sets.reports() } }, { reportId: null, userId: { $in: await sets.accounts() } }],
  }),
  AccountNote: async (sets) => ({
    $or: [
      { kind: { $in: ['driver', 'user'] }, subject: { $in: await sets.accounts() } },
      { kind: 'store', subject: { $in: await sets.stores() } },
      { kind: 'order', subject: { $in: await sets.orders() } },
      { kind: 'storeOrder', subject: { $in: await sets.storeOrders() } },
      { kind: 'report', subject: { $in: await sets.reports() } },
    ],
  }),
  // A group message to one of the governorates, or a message to one account.
  BroadcastMessage: async (sets) => ({
    $or: [
      { governorate: { $in: sets.limit }, recipientId: null },
      { recipientId: { $in: await sets.accounts() } },
    ],
  }),
  ScheduledBroadcast: (sets) => ({ governorate: { $in: sets.limit } }),
  // A visitor's: he has no account, so no governorate.
  ContactRequest: nobodys,

  Ad: noPlace('إعلان لكل المنصة'),
  AdStat: noPlace('أعداد إعلان، بلا أسماء'),
  Admin: noPlace('حسابات الفريق'),
  AdminAuditLog: noPlace('سجل الدخول: للمدير فقط'),
  AdminPushSubscription: noPlace('أجهزة الفريق'),
  AppFeature: noPlace('إعداد'),
  AppUpdateNotice: noPlace('تحديث التطبيق لكل المنصة'),
  CommissionSetting: noPlace('إعداد'),
  Counter: noPlace('عدّاد أرقام'),
  DemoKit: noPlace('حسابات العرض: للمدير فقط'),
  EmailVerification: noPlace('رمز تأكيد إيميل، ما بينقرا باللوحة'),
  FailedMail: noPlace('مشاكل الخادم: للمدير فقط'),
  IdentityLock: noPlace('قفل تقني'),
  LegalDocument: noPlace('نص منشور'),
  LegalVersion: noPlace('نص منشور'),
  LocationGovernorate: noPlace('قائمة الأماكن'),
  LooseFile: noPlace('أسماء ملفات بلا أصحاب، ما بتنقرا باللوحة'),
  MoneyClosing: noPlace('حساب المصاري: للمدير فقط'),
  MoneyEntry: noPlace('حساب المصاري: للمدير فقط'),
  MoneyMonths: noPlace('حساب المصاري: للمدير فقط'),
  MoneyRule: noPlace('حساب المصاري: للمدير فقط'),
  MoneyShare: noPlace('حساب المصاري: للمدير فقط'),
  OwnerSetting: noPlace('إعداد'),
  PaidCounter: noPlace('عدّاد المدير: ما بينعرض لموظف محدود'),
  PasswordRecoveryChallenge: noPlace('رمز استرجاع، ما بينقرا باللوحة'),
  PlaceChange: noPlace('قائمة الأماكن'),
  PlaceStop: noPlace('قائمة الأماكن'),
  ServerHealthAlert: noPlace('صحة الخادم: للمدير فقط'),
  ServerHealthSample: noPlace('صحة الخادم: للمدير فقط'),
  ServerProblem: noPlace('مشاكل الخادم: للمدير فقط'),
  StaffActivity: noPlace('سجل الحركات: للمدير فقط'),
  StaffRequest: noPlace('طلباته هو، وبتنفحص وحدة وحدة (services/staffRequests.js)'),
  StaffRequestFile: noPlace('للمدير فقط'),
  StoreSection: noPlace('أقسام المتاجر لكل المنصة'),
  SupportAutoReply: noPlace('رد الدعم التلقائي'),
  SupportLock: noPlace('مين ماسك المحادثة: بتنقرا بأرقام محادثات مفلترة'),
  SupportQuickReply: noPlace('ردود جاهزة'),
});

/** The condition of [name] in the governorates of [sets]; null when it has no place. */
async function conditionOf(name, sets) {
  const place = MODEL_PLACES[name];
  if (!place) throw new Error(`${name} has no place in services/placeScope.js`);
  return typeof place === 'function' ? place(sets) : null;
}

/**
 * A scope of [limit]'s governorates. For what a page reads beside its own rows:
 * [names]: models read by their ids too, whose ids came from those rows (the
 * people of an order); [whole]: read as they are, when nothing of them
 * is shown but what a row of his own needs; [only]: the only models to
 * filter, once the record itself was found to be his ([]: nothing).
 */
const createScope = (limit, { names = [], whole = [], only = null } = {}) => ({
  sets: createSets(limit), names: new Set(names), whole: new Set(whole), only: only && new Set(only),
});

/** Runs [next] in a scope; what it starts and awaits stays in it. */
const runInPlaces = (limit, options, next) => scopes.run(createScope(limit, options), next);

/** Runs [work] outside any scope. */
function wholePlatform(work) {
  return scopes.run(undefined, async () => work());
}

/** Runs [work] with [models] read whole (a driver's debt is over all his orders). */
function readWhole(models, work) {
  const scope = scopes.getStore();
  if (!scope) return Promise.resolve().then(work);
  return scopes.run({ ...scope, whole: new Set([...scope.whole, ...models]) }, async () => work());
}

/** The scope this runs in when it filters what is read, or null. */
function filteringScope() {
  const scope = scopes.getStore();
  return scope && scope.only?.size !== 0 ? scope : null;
}

/** The governorates of the scope this runs in, or null outside one. */
const placesHere = () => scopes.getStore()?.sets.limit || null;

/** Of [records] with a place of their own, those of this scope (all of them outside one). */
const onlyHere = (records) => {
  const limit = placesHere();
  return limit ? records.filter((record) => inPlaces(limit, record)) : records;
};

/** [missing], unless the name may be missing only because it is of another governorate. */
const nameless = (missing, elsewhere) => (placesHere() ? elsewhere : missing);

const isPlain = (value) => Object.prototype.toString.call(value) === '[object Object]';

/** Asked by its ids: find({ _id }) or find({ _id: { $in } }). */
function readsByIds(query) {
  if (!['find', 'findOne'].includes(query.op)) return false;
  const { _id: id } = query.getFilter();
  if (id === undefined || id === null) return false;
  return !isPlain(id) || Boolean(id.$in || id.$eq);
}

function filtersHere(scope, name) {
  if (scope.only && !scope.only.has(name)) return false;
  return !scope.whole.has(name);
}

const { exec: queryExec, cursor: queryCursor } = mongoose.Query.prototype;
const { exec: aggregateExec } = mongoose.Aggregate.prototype;

mongoose.Query.prototype.exec = function exec(...args) {
  const scope = filteringScope();
  if (!scope) return queryExec.apply(this, args);
  return (async () => {
    const name = this.model?.modelName;
    if (filtersHere(scope, name) && !(scope.names.has(name) && readsByIds(this))) {
      const condition = await conditionOf(name, scope.sets);
      if (condition) {
        if (this.getOptions().upsert) throw new Error(`${name} cannot be upserted for some governorates only`);
        // A new filter: the caller's own object may be shared (a constant, a
        // list and its count).
        const asked = this.getFilter();
        this.setQuery(Object.keys(asked).length > 0 ? { $and: [asked, condition] } : condition);
      }
    }
    return queryExec.apply(this, args);
  })();
};

mongoose.Query.prototype.cursor = function cursor(...args) {
  if (filteringScope()) throw new Error('A cursor does not know the governorates (services/placeScope.js)');
  return queryCursor.apply(this, args);
};

mongoose.Aggregate.prototype.exec = function exec(...args) {
  const scope = filteringScope();
  if (!scope) return aggregateExec.apply(this, args);
  return (async () => {
    const name = this._model?.modelName;
    if (this.pipeline().some((stage) => stage.$lookup || stage.$graphLookup || stage.$unionWith)) {
      throw new Error('A join does not know the governorates (services/placeScope.js)');
    }
    if (filtersHere(scope, name)) {
      const condition = await conditionOf(name, scope.sets);
      if (condition) this.pipeline().unshift({ $match: condition });
    }
    return aggregateExec.apply(this, args);
  })();
};

// One record by its id: where it is kept, and by which field.
const byId = (name, field = '_id') => ({ name, field });
const RECORDS = Object.freeze({
  account: [byId('User'), byId('DeletedAccount', 'userId')],
  driver: [byId('User')],
  user: [byId('User')],
  store: [byId('Store'), byId('DeletedAccount', 'storeId')],
  order: [byId('Order')],
  storeOrder: [byId('StoreOrder')],
  pendingProvider: [byId('PendingProvider')],
  pendingStore: [byId('PendingStore')],
  refusedSignup: [byId('RejectedSignup')],
  report: [byId('Report'), byId('Report', 'reportId')],
  invoice: [byId('DriverInvoice')],
  rep: [byId('FieldRep')],
  deletionRequest: [byId('AccountDeletionRequest')],
  deletedAccount: [byId('DeletedAccount')],
  feedback: [byId('Feedback')],
  broadcast: [byId('BroadcastMessage')],
  scheduledBroadcast: [byId('ScheduledBroadcast')],
  insuranceCase: [byId('InsuranceCase')],
  commissionAction: [byId('CommissionAction')],
  supportImage: [byId('SupportImage')],
});

/** «contact:…» or a user's id, and in the archive «<user>:<when>». */
const chatAccount = (key) => (/^contact:/.test(key) ? null : key.split(':')[0]);

/** Whether the record [kind]/[id] is there, and in the governorates of [sets] when given. */
async function isThere(kind, id, sets = null) {
  let [of, key] = [kind, String(id ?? '')];
  if (kind === 'conversation') [of, key] = ['account', chatAccount(key)];
  if (!RECORDS[of]) throw new Error(`${of} has no place in services/placeScope.js`);
  if (!key) return false;
  for (const { name, field } of RECORDS[of]) {
    if (field !== 'reportId' && !mongoose.isValidObjectId(key)) continue;
    // eslint-disable-next-line no-await-in-loop
    const found = await wholePlatform(async () => model(name)
      .exists({ $and: [{ [field]: key }, sets ? await conditionOf(name, sets) : {}] }));
    if (found) return true;
  }
  return false;
}

/** Whether the record [kind]/[id] is there and in [limit] (null: everywhere, not asked). */
const mayOpen = async (limit, kind, id) => limit === null || isThere(kind, id, createSets(limit));

/** What stands for the name of another governorate's record. */
const NOT_HIS = Object.freeze({
  account: 'حساب من محافظة ثانية',
  // An order may be of a governorate nobody knows.
  order: 'طلب مش من محافظاتك',
});

/**
 * Which of [ids], records of [kind] a page of his names beside its own, he
 * may see: a function of the id. Everything, outside a scope.
 */
async function hisHere(kind, ids) {
  const sets = scopes.getStore()?.sets;
  if (!sets) return () => true;
  const asked = [...new Set(ids.filter(Boolean).map(String))].filter((id) => mongoose.isValidObjectId(id));
  const his = new Set();
  for (const { name, field } of RECORDS[kind]) {
    if (asked.length === 0 || field === 'reportId') continue;
    // eslint-disable-next-line no-await-in-loop
    const rows = await wholePlatform(async () => model(name)
      .find({ $and: [{ [field]: { $in: asked } }, await conditionOf(name, sets)] }).select(field).lean());
    for (const row of rows) his.add(String(row[field]));
  }
  return (id) => his.has(String(id));
}

/**
 * Marks ([elsewhere]) those of [people], accounts read beside a record of
 * his, whose own file is not his to open. Outside a scope, nobody.
 */
async function markElsewhere(people) {
  if (!placesHere()) return;
  const known = people.filter((person) => person?._id);
  const his = await hisHere('account', known.map((person) => person._id));
  for (const person of known) if (!his(person._id)) person.elsewhere = true;
}

/** The governorate of the record [kind]/[id], or '' when nobody knows or it is not there. */
async function governorateOfRecord(kind, id) {
  for (const governorate of PRIMARY_GOVERNORATES) {
    // eslint-disable-next-line no-await-in-loop
    if (await mayOpen([governorate], kind, id)) return governorate;
  }
  return '';
}

module.exports = {
  MODEL_PLACES,
  NOT_HIS,
  governorateOfRecord,
  hisHere,
  isThere,
  markElsewhere,
  mayOpen,
  nameless,
  onlyHere,
  placesHere,
  readWhole,
  runInPlaces,
  wholePlatform,
};
