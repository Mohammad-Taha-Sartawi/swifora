// One governorate with something of every kind in it, each written with a
// [mark] nothing else has, for staff-places.integration.js (not a test
// itself). Two of these side by side show whose is whose.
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
    storeImage: storeImage._id, storeMessage: storeMessage._id,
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

module.exports = { ago, ahead, populate, put };
