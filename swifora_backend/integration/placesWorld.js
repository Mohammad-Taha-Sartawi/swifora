// One governorate with something of every kind in it, each written with a
// [mark] nothing else has, for the staff-places*.integration.js files (not a
// test itself). Two of these side by side show whose is whose; [cross] ties
// the two together: orders of the one with the people of the other.
const mongoose = require('mongoose');

const model = (name) => require(`../src/models/${name}`);
const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(Date.now() - days * DAY);
const ahead = (days) => new Date(Date.now() + days * DAY);
const PICTURE = { contentType: 'image/png', data: Buffer.from('89504e470d0a1a0a', 'hex'), size: 8, expiresAt: ahead(30) };

/** Kept as the app keeps it, with the model's own defaults. */
async function put(name, fields) {
  const Model = model(name);
  const doc = new Model(fields);
  await Model.collection.insertOne(doc.toObject(), { ignoreUndefined: true });
  return doc;
}

/** [mark]: in every name and text; [digit]: starts every ID and phone; [sectionId]: the shared store section. */
async function populate({ mark, digit, governorate, area, sectionId }) {
  let next = 0;
  const number = () => { next += 1; return `${digit}${String(next).padStart(4, '0')}`; };
  const phone = () => `0597${number()}`;
  const mail = (who) => `${who}.${digit}@${digit}.example.test`;
  const person = (role, name, extra = {}) => put('User', {
    fullName: `${name} ${mark}`, email: mail(`${role}${number()}`), password: 'x', role, status: 'active', publicId: number(),
    governorate, area, phoneNumbers: [{ number: phone(), primary: true }], createdAt: ago(20),
    ...(role === 'provider' ? { serviceTypes: ['product'], vehiclePlate: `${digit}-${digit}` } : {}), ...extra,
  });

  const driver = await person('provider', 'سائق', {
    licenseExpiresOn: ago(3).toISOString().slice(0, 10), licenseNoticeOpen: true, licenseNoticeStage: 'expired', papersNewAt: ago(1),
    providerDocuments: [{ kind: 'other', storageKey: `${digit}.png`, contentType: 'image/png', size: 8, uploadedAt: ago(1) }],
    fakePlace: { count: 2, first: ago(5), last: ago(1), alertDay: '' }, crossGovernorateOptIn: true, insuranceDue: 5,
  });
  const blocked = await person('provider', 'سائق موقوف', { status: 'inactive', freezeReason: `سبب ${mark}`, frozenByStaffAt: ago(2) });
  const customer = await person('customer', 'زبون', { status: 'active', emailVerificationRequired: false, emailVerifiedAt: null });
  const held = await person('customer', 'زبون مراجعة', { status: 'pending', reviewHold: { at: ago(1), kind: 'phone', name: `حساب ${mark}` } });
  const merchant = await person('store', 'تاجر');
  const store = await put('Store', {
    userId: merchant._id, name: `متجر ${mark}`, sectionId, phone: phone(), governorate, area, location: { lat: 32, lng: 35 }, open: true,
    description: `وصف ${mark}`, approvedAt: ago(20), billing: { plan: 'commission', enabled: true },
    logo: { pendingUrl: `/uploads/${digit}.png`, pendingAt: ago(1) },
  });
  const category = await put('StoreCategory', { storeId: store._id, name: `قسم ${mark}` });
  const item = await put('StoreItem', {
    storeId: store._id, categoryId: category._id, name: `صنف ${mark}`, price: 10, image: { pendingUrl: `/uploads/${digit}i.png`, pendingAt: ago(1) },
    deal: { price: 8, endsAt: ahead(5), startsAt: ago(1) },
  });

  const place = { governorate, area };
  const order = await put('Order', {
    customerId: customer._id, providerId: driver._id, type: 'product', description: `طلب ${mark}`, phone: phone(), ...place, status: 'completed',
    price: 20, providerEarning: 17, platformCommission: 3, acceptedAt: ago(0.02), completedAt: ago(0.01), createdAt: ago(0.03), shopName: `محل ${mark}`,
  });
  const waiting = await put('Order', {
    customerId: customer._id, type: 'product', description: `طلب ثاني ${mark}`, phone: phone(), ...place, status: 'offered', price: 20, createdAt: ago(0.03),
  });
  const underway = await put('Order', {
    customerId: customer._id, providerId: driver._id, type: 'product', description: `طلب ثالث ${mark}`, phone: phone(), ...place, status: 'fulfilling',
    price: 20, providerEarning: 17, platformCommission: 3, acceptedAt: ago(2), fulfillingAt: ago(2), createdAt: ago(2),
  });
  const offer = await put('Offer', { orderId: waiting._id, providerId: driver._id, price: 21, status: 'pending', expiresAt: ahead(1) });
  await put('RejectedOrder', { orderId: waiting._id, providerId: blocked._id, reason: 'driver_rejected' });
  const storeOrder = await put('StoreOrder', {
    storeId: store._id, storeUserId: merchant._id, customerId: customer._id, description: `شراء ${mark}`, phone: phone(), location: `عنوان ${mark}`,
    status: 'ready', goodsPrice: 40, agreedAt: ago(0.02), readyAt: ago(0.02), createdAt: ago(0.03), kind: 'cart',
    items: [{ itemId: item._id, name: `صنف ${mark}`, price: 10, quantity: 4 }], listTotal: 40, customerTotal: 40,
  });
  const gone = await put('StoreOrder', {
    storeId: store._id, storeUserId: merchant._id, customerId: customer._id, description: `شراء ملغى ${mark}`, phone: phone(), location: `عنوان ${mark}`,
    status: 'cancelled', cancelledBy: 'admin', cancelReason: `إلغاء ${mark}`, cancelledAt: ago(0.02), createdAt: ago(0.03),
  });

  const chatFields = { orderId: order._id, customerId: customer._id, providerId: driver._id, expiresAt: ahead(20) };
  const orderImage = await put('OrderChatImage', { ...chatFields, ...PICTURE });
  const orderMessage = await put('OrderChatMessage', { ...chatFields, sender: 'customer', text: `كلام ${mark}` });
  await put('DeliveryPhoto', { ...chatFields, ...PICTURE });
  const storeChat = { storeOrderId: storeOrder._id, customerId: customer._id, storeUserId: merchant._id, expiresAt: ahead(20) };
  const storeImage = await put('StoreOrderChatImage', { ...storeChat, ...PICTURE });
  const storeMessage = await put('StoreOrderChatMessage', { ...storeChat, sender: 'customer', text: `كلام ${mark}` });
  await put('OrderEvent', { kind: 'order', subject: order._id, customerId: customer._id, type: 'edited', at: ago(0.02), adminName: 'موظف', reason: `سبب ${mark}` });
  await put('OrderPriceChange', { kind: 'order', subject: order._id, customerId: customer._id, stage: 'order', oldPrice: 20, newPrice: 22, answer: 'agreed', note: `سعر ${mark}`, askedAt: ago(0.02) });
  const returned = await put('DeliveryReturn', { orderId: underway._id, providerId: driver._id, customerId: customer._id, stage: 'after_start', reason: 'other', reasonNote: `ترجيع ${mark}` });

  const rating = await put('Rating', { orderId: order._id, customerId: customer._id, providerId: driver._id, rating: 2, comment: `تقييم ${mark}` });
  const customerRating = await put('CustomerRating', { orderId: order._id, customerId: customer._id, providerId: driver._id, rating: 2, comment: `تقييم ${mark}` });
  const storeRating = await put('StoreRating', { storeOrderId: storeOrder._id, storeId: store._id, storeUserId: merchant._id, customerId: customer._id, rating: 2, comment: `تقييم ${mark}` });

  const report = await put('Report', {
    reportId: `RPT-${digit}001`, reportType: 'driver', reporterId: customer._id, reporter: String(customer._id), reportedPublicId: driver.publicId,
    reportedUserId: driver._id, category: 'الابلاغ عن سائق', content: `بلاغ ${mark}`, orderId: order._id, status: 'in-review',
  });
  for (const [type, about] of [['user', customer], ['store', merchant]]) {
    // eslint-disable-next-line no-await-in-loop
    await put('Report', {
      reportId: `RPT-${digit}-${type}`, reportType: type, reporterId: driver._id, reporter: String(driver._id), reportedPublicId: about.publicId,
      reportedUserId: about._id, category: 'بلاغ', content: `بلاغ ${mark}`, status: 'in-review',
    });
  }
  const reportImage = await put('SupportImage', { reportId: report._id, uploadedBy: 'user', ...PICTURE });
  const chatImage = await put('SupportImage', { userId: customer._id, uploadedBy: 'user', ...PICTURE });
  await put('ChatMessage', { userId: customer._id, sender: 'user', text: `رسالة ${mark}`, createdAt: ago(0.01) });
  await put('ChatMessage', { userId: driver._id, sender: 'user', text: `رسالة قديمة ${mark}`, createdAt: ago(9), resolvedAt: ago(8) });

  const note = {};
  for (const [kind, subject] of [['driver', driver], ['user', customer], ['store', store], ['order', order], ['storeOrder', storeOrder], ['report', report]]) {
    // eslint-disable-next-line no-await-in-loop
    note[kind] = String((await put('AccountNote', { kind, subject: subject._id, text: `ملاحظة ${mark}`, authorName: 'موظف' }))._id);
  }
  const ban = await put('AccountBan', { kind: 'phone', key: phone(), sourceUserId: blocked._id, sourceRole: 'provider', reason: `حظر ${mark}` });
  const device = await put('Device', { hash: `hash-${digit}`, kind: 'install', platform: 'android', users: [driver, customer].map((user) => ({ userId: user._id, lastSeenAt: ago(1), firstSeenAt: ago(9) })), firstSeenAt: ago(9), lastSeenAt: ago(1) });
  await put('PushToken', { userId: driver._id, token: `token-${digit}`, platform: 'android', appBuild: 10 });
  const nameRequest = await put('DriverNameRequest', { userId: driver._id, name: `اسم جديد ${mark}`, status: 'pending' });
  await put('AccountChange', { userId: driver._id, field: 'phone', from: phone(), to: phone(), at: ago(1), by: 'self', unseen: true });
  const changeRequest = await put('StoreChangeRequest', { storeId: store._id, userId: merchant._id, message: `غيّروا ${mark}`, status: 'pending' });
  const suggestion = await put('Feedback', { userId: customer._id, role: 'customer', fullName: customer.fullName, publicId: customer.publicId, category: 'suggestion', message: `اقتراح ${mark}`, status: 'new' });
  const deletion = await put('AccountDeletionRequest', { userId: customer._id, role: 'customer', fullName: customer.fullName, email: customer.email, publicId: customer.publicId, reason: 'other', reasonText: `حذف ${mark}`, status: 'pending' });
  const pendingProvider = await put('PendingProvider', { fullName: `سائق جديد ${mark}`, email: mail('newdriver'), phone: phone(), password: 'x', governorate, area });
  const pendingStore = await put('PendingStore', { ownerName: `تاجر جديد ${mark}`, email: mail('newstore'), password: 'x', storeName: `متجر جديد ${mark}`, sectionId, phone: phone(), governorate, area, location: { lat: 32, lng: 35 } });
  const refused = await put('RejectedSignup', { email: mail('refused'), role: 'provider', password: 'x', reason: `رفض ${mark}`, name: `مرفوض ${mark}`, phone: phone(), governorate, area, application: { fullName: `مرفوض ${mark}`, email: mail('refused'), password: 'x', phone: phone(), governorate, area } });
  const archivedId = new mongoose.Types.ObjectId();
  const archived = await put('DeletedAccount', {
    userId: archivedId, role: 'customer', fullName: `محذوف ${mark}`, email: mail('gone'), phones: [phone()], publicId: number(),
    account: { _id: archivedId, fullName: `محذوف ${mark}`, role: 'customer', governorate, area }, deletedAt: ago(2), purgeAt: ahead(80), source: 'users_page',
  });

  const invoice = await put('DriverInvoice', {
    number: Number(`${digit}1`), code: `INV-${digit}`, driverId: driver._id, driver: { name: driver.fullName, publicId: driver.publicId, governorate, area },
    issuedAt: ago(1), periodTo: ago(1), orders: [], paidAmount: 3, totalDue: 3,
  });
  const payment = await put('CommissionPayment', { driverId: driver._id, amount: 3, note: `دفعة ${mark}`, paidAt: ago(1) });
  const action = await put('CommissionAction', { driverId: driver._id, type: 'payment', at: ago(1), amount: 3, previous: { commissionPaid: 0 }, paymentId: payment._id, note: `دفعة ${mark}` });
  const storePayment = await put('StoreBillingEntry', { storeId: store._id, kind: 'payment', amount: -5, at: ago(1), note: `دفعة ${mark}`, method: 'manual_admin' });
  await put('StoreBillingEntry', { storeId: store._id, kind: 'commission', storeOrderId: storeOrder._id, amount: 12, at: ago(1), goodsPrice: 40, note: `عمولة ${mark}` });
  const storeInvoice = await put('StoreInvoice', { number: Number(`${digit}2`), code: `SINV-${digit}`, storeId: store._id, store: { name: store.name, governorate, area }, issuedAt: ago(1), paymentId: storePayment._id, paidAmount: 5 });
  await put('CommissionExemption', { side: 'driver', subject: order._id, orderNumber: String(order._id).slice(-8), driverId: driver._id, amount: 3, bookedAt: ago(0.02), at: ago(0.01), reason: `إعفاء ${mark}`, active: true });
  const refund = await put('CustomerRefund', { customerId: customer._id, orderId: order._id, amount: 4, reason: `ترجيع ${mark}`, payVia: 'cash', at: ago(0.01) });
  const insuranceCase = await put('InsuranceCase', { customerId: customer._id, orderId: underway._id, providerId: driver._id, deliveryReturnId: returned._id, reason: 'other', status: 'open', order: { type: 'product', description: `طلب ${mark}`, price: 20 }, reportedAt: ago(1), total: 20 });
  await put('InsuranceEntry', { accountId: customer._id, role: 'customer', kind: 'fee', amount: 7, state: 'settled', at: ago(1), note: `رصيد ${mark}` });
  await put('AccountActivity', { type: 'offer_accepted', at: ago(0.02), by: 'driver', orderId: order._id, customerId: customer._id, providerId: driver._id, note: `حركة ${mark}` });

  const rep = await put('FieldRep', {
    name: `مندوب ${mark}`, governorate, code: digit.replaceAll('1', '7').repeat(8), linkToken: `${digit}`.repeat(22).slice(0, 43),
    terms: [{ at: ago(20), driverPercent: 30, storePercent: 20, months: 6, byName: 'المدير' }], createdAt: ago(20),
  });
  for (const [side, account, owner_] of [['driver', driver, driver], ['store', store, merchant]]) {
    // eslint-disable-next-line no-await-in-loop
    await put('RepLink', { repId: rep._id, side, accountId: account._id, userId: owner_._id, name: account.fullName || account.name, publicId: owner_.publicId, from: ago(15), signedUpAt: ago(15), by: 'team' });
  }
  await put('RepPayment', { repId: rep._id, amount: 2, day: ago(1).toISOString().slice(0, 10), note: `دفعة ${mark}`, at: ago(1) });
  const repInvoice = await put('RepInvoice', {
    repId: rep._id, number: Number(`${digit}3`), fromDay: '2026-11-01', toDay: '2026-11-30', month: '2026-11', issuedAt: ago(1),
    rep: { name: rep.name, governorate, driverPercent: 30, storePercent: 20 }, totals: { received: 0, earned: 0, before: 0, taken: 0, left: 0 },
    rows: [{ accountId: driver._id, side: 'driver', name: driver.fullName, publicId: driver.publicId, signedUpDay: '2026-11-02', received: 0, share: 0, percents: [], state: 'on' }],
  });
  await put('GovernorateChange', { side: 'driver', accountId: driver._id, userId: driver._id, from: governorate, to: governorate, reason: `انتقال ${mark}`, at: ago(3), repName: rep.name });

  const sent = await put('BroadcastMessage', { target: 'drivers', audience: 'all', governorate, title: `رسالة ${mark}`, body: `نص ${mark}`, recipientCount: 1, readsCounted: true, textVersion: 1, sentAt: ago(0.01) });
  await put('BroadcastRecipient', { broadcastId: sent._id, userId: driver._id, expireAt: ahead(20) });
  const responsibleId = new mongoose.Types.ObjectId();
  const later = await put('ScheduledBroadcast', { target: 'drivers', audience: 'all', governorate, title: `لاحقاً ${mark}`, body: `نص ${mark}`, sendAt: ahead(1), responsibleId });

  const ids = {
    account: customer._id, driver: driver._id, blocked: blocked._id, held: held._id, user: customer._id, merchant: merchant._id, store: store._id,
    order: order._id, waiting: waiting._id, underway: underway._id, offer: offer._id, storeOrder: storeOrder._id, goneStoreOrder: gone._id,
    pendingProvider: pendingProvider._id, pendingStore: pendingStore._id, refusedSignup: refused._id, report: report.reportId, reportKey: report._id,
    invoice: invoice._id, deletionRequest: deletion._id, deletedAccount: archived._id, feedback: suggestion._id, broadcast: sent._id,
    scheduledBroadcast: later._id, insuranceCase: insuranceCase._id, commissionAction: action._id, supportImage: chatImage._id, reportImage: reportImage._id,
    conversation: customer._id, item: item._id, category: category._id, ban: ban._id, device: device._id, nameRequest: nameRequest._id,
    changeRequest: changeRequest._id, storePayment: storePayment._id, storeInvoice: storeInvoice._id, refund: refund._id, rating: rating._id,
    customerRating: customerRating._id, storeRating: storeRating._id, orderImage: orderImage._id, orderMessage: orderMessage._id,
    storeImage: storeImage._id, storeMessage: storeMessage._id, rep: rep._id, repInvoice: repInvoice._id,
  };
  return {
    governorate,
    area,
    ids: Object.fromEntries(Object.entries(ids).map(([key, id]) => [key, String(id)])),
    note,
    publicId: { driver: driver.publicId, user: customer.publicId, store: merchant.publicId },
    phone: { driver: driver.phoneNumbers[0].number, user: customer.phoneNumbers[0].number },
    // What must not be in an answer about another governorate.
    signs: [mark, `${digit}.example.test`, `0597${digit}`, driver.publicId, customer.publicId, merchant.publicId],
  };
}

// In every text about an order of the other governorate.
const FAR = 'بعيدسري';

/**
 * Records that belong to both: orders of [there] with the driver or the
 * customer of [here], and an order of the store of [here] for a customer of
 * [there]. { byHisDriver, ofHisCustomer, underway, fromHisStore,
 * hisStoreOrder, theirStoreOrder }.
 */
async function cross(here, there) {
  const [his, theirs] = [here.ids, there.ids];
  const place = { governorate: there.governorate, area: there.area };
  const delivery = (fields) => put('Order', {
    type: 'product', description: `طلب ${FAR}`, phone: '0597920999', location: `عنوان ${FAR}`, shopName: `محل ${FAR}`, ...place, status: 'completed',
    price: 31, providerEarning: 27, platformCommission: 4, acceptedAt: ago(0.03), completedAt: ago(0.02), createdAt: ago(0.04), ...fields,
  });
  const sale = (fields) => put('StoreOrder', {
    description: `شراء ${FAR}`, phone: '0597920999', location: `عنوان ${FAR}`, status: 'ready', goodsPrice: 40, agreedAt: ago(0.03), createdAt: ago(0.04), ...fields,
  });
  const byHisDriver = await delivery({ customerId: theirs.user, providerId: his.driver });
  const underway = await delivery({ customerId: theirs.user, providerId: his.driver, status: 'fulfilling', completedAt: null, fulfillingAt: ago(2), acceptedAt: ago(2), createdAt: ago(2) });
  const theirStoreOrder = await sale({ storeId: theirs.store, storeUserId: theirs.merchant, customerId: his.user });
  const ofHisCustomer = await delivery({ customerId: his.user, providerId: theirs.driver, storeOrderId: theirStoreOrder._id });
  // The store order is his; its delivery is not.
  const hisStoreOrder = await sale({ storeId: his.store, storeUserId: his.merchant, customerId: theirs.user, description: 'شراء من متجر هون', location: '' });
  const fromHisStore = await delivery({ customerId: theirs.user, providerId: theirs.driver, storeOrderId: hisStoreOrder._id });
  for (const [id, orderId] of [[theirStoreOrder._id, ofHisCustomer._id], [hisStoreOrder._id, fromHisStore._id]]) {
    // eslint-disable-next-line no-await-in-loop
    await model('StoreOrder').collection.updateOne({ _id: id }, { $set: { orderId } });
  }

  for (const { _id: orderId, customerId, providerId } of [byHisDriver, underway, ofHisCustomer]) {
    const people = { orderId, customerId, providerId };
    const about = { kind: 'order', subject: orderId, customerId };
    /* eslint-disable no-await-in-loop */
    await put('Rating', { ...people, rating: 1, comment: 'تقييم متقاطع' });
    await put('CustomerRating', { ...people, rating: 1, comment: 'تقييم متقاطع' });
    await put('Offer', { orderId, providerId, price: 20, status: 'accepted' });
    await put('OrderEvent', { ...about, type: 'edited', at: ago(0.02), adminName: 'موظف', reason: `حدث ${FAR}` });
    await put('OrderPriceChange', { ...about, stage: 'order', oldPrice: 20, newPrice: 22, answer: 'refused', note: `سعر ${FAR}`, askedAt: ago(0.02) });
    await put('AccountActivity', { ...people, type: 'order_cancelled', at: ago(0.02), by: 'driver', note: `حركة ${FAR}` });
    await put('CommissionExemption', { side: 'driver', subject: orderId, orderNumber: String(orderId).slice(-8), driverId: providerId, amount: 4, bookedAt: ago(0.02), at: ago(0.01), reason: `إعفاء ${FAR}`, active: true });
    await put('CustomerRefund', { customerId, orderId, amount: 4, reason: `ترجيع ${FAR}`, payVia: 'cash', at: ago(0.01) });
    const returned = await put('DeliveryReturn', { ...people, stage: 'after_start', reason: 'other', reasonNote: `ارجاع ${FAR}` });
    await put('InsuranceCase', { ...people, deliveryReturnId: returned._id, reason: 'other', status: 'open', order: { type: 'product', description: `طلب ${FAR}`, price: 20 }, reportedAt: ago(1), total: 20 });
    await put('InsuranceEntry', { accountId: providerId, role: 'driver', kind: 'debit', amount: 7, state: 'settled', at: ago(1), orderId, note: `خصم ${FAR}` });
    await put('InsuranceEntry', { accountId: customerId, role: 'customer', kind: 'credit', amount: 3, state: 'settled', at: ago(1), orderId, note: `تعويض ${FAR}` });
    /* eslint-enable no-await-in-loop */
  }
  await put('StoreRating', { storeOrderId: hisStoreOrder._id, storeId: his.store, storeUserId: his.merchant, customerId: theirs.user, rating: 2, comment: 'تقييم متقاطع' });
  await model('User').collection.updateOne({ _id: new mongoose.Types.ObjectId(his.user) }, { $set: {
    storeRefusals: [{ at: ago(1), orderId: ofHisCustomer._id, storeOrderId: theirStoreOrder._id, reason: 'customer_refused' }],
  } });
  // One phone of people of the two, and the blocks of it and of a number.
  await put('Device', {
    hash: 'hash-shared', kind: 'install', platform: 'android', firstSeenAt: ago(9), lastSeenAt: ago(1),
    users: [his.driver, his.user, theirs.driver, theirs.blocked].map((userId) => ({ userId, lastSeenAt: ago(1), firstSeenAt: ago(9) })),
  });
  const ban = await put('AccountBan', { kind: 'device', key: 'hash-shared', platform: 'android', sourceUserId: theirs.blocked, sourceRole: 'provider', reason: `احتيال ${FAR}`, active: true });
  for (const [name, id] of [['PendingProvider', his.pendingProvider], ['PendingStore', his.pendingStore]]) {
    // eslint-disable-next-line no-await-in-loop
    await model(name).collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { banMatch: { at: ago(1), device: true, phone: false, sourceUserIds: [new mongoose.Types.ObjectId(theirs.blocked)] } } });
  }
  // A customer of theirs complains of his driver (his), and the other way (not his), about their order.
  const complaint = { status: 'in-review', createdAt: ago(0.01), orderId: byHisDriver._id };
  await put('Report', { ...complaint, reportId: 'RPT-X1', reportType: 'driver', reporterId: theirs.user, reporter: theirs.user, reportedPublicId: here.publicId.driver, reportedUserId: his.driver, category: 'الابلاغ عن سائق', content: 'بلاغ متقاطع' });
  await put('Report', { ...complaint, reportId: 'RPT-X2', reportType: 'user', reporterId: his.driver, reporter: his.driver, reportedPublicId: there.publicId.user, reportedUserId: theirs.user, category: 'الابلاغ عن زبون', content: `بلاغ ${FAR}` });
  const invoice = await put('DriverInvoice', {
    number: 7777, code: 'INV-7777', driverId: his.driver, driver: { name: 'سائق', publicId: here.publicId.driver, ...place, governorate: here.governorate, area: here.area }, issuedAt: ago(1), periodTo: ago(1), paidAmount: 4, totalDue: 4,
    orders: [{ orderId: byHisDriver._id, orderNumber: String(byHisDriver._id).slice(-8), type: 'توصيل', description: `طلب ${FAR}`, customerName: `زبون ${there.signs[0]}`, customerPublicId: there.publicId.user, price: 31, commission: 4 }],
  });
  // An account of theirs that was his rep's until it moved there.
  const left = { repId: his.rep, open: false, until: ago(5), ended: { why: 'governorate', to: there.governorate, reason: `انتقل ${FAR}`, byName: 'المدير' }, from: ago(15), signedUpAt: ago(15), by: 'team' };
  await put('RepLink', { ...left, side: 'driver', accountId: theirs.driver, userId: theirs.driver, name: `سائق ${there.signs[0]}`, publicId: there.publicId.driver });
  await put('RepLink', { ...left, side: 'store', accountId: theirs.store, userId: theirs.merchant, name: `متجر ${there.signs[0]}` });
  const repInvoice = await put('RepInvoice', {
    repId: his.rep, number: 7778, fromDay: '2026-10-01', toDay: '2026-10-31', month: '2026-10', issuedAt: ago(1),
    rep: { name: 'مندوب', governorate: here.governorate, driverPercent: 30, storePercent: 20 }, totals: { received: 40, earned: 12, before: 0, taken: 0, left: 12 },
    rows: [{ accountId: theirs.driver, side: 'driver', name: `سائق ${there.signs[0]}`, publicId: there.publicId.driver, signedUpDay: '2026-10-02', received: 40, share: 12, percents: [{ percent: 30, received: 40, share: 12 }], state: 'left', leftTo: there.governorate, leftDay: '2026-10-20', leftWhy: 'governorate' }],
  });
  const ids = { byHisDriver, underway, ofHisCustomer, fromHisStore, hisStoreOrder, theirStoreOrder, ban, invoice, repInvoice };
  return Object.fromEntries(Object.entries(ids).map(([name, doc]) => [name, String(doc._id)]));
}

module.exports = { FAR, ago, ahead, cross, populate, put };
