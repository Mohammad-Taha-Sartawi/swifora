'use strict';

// The words the owner writes over the usual ones (services/noticeTexts.js):
// what may be saved, and that a notice always arrives whole.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const OwnerSetting = require('../src/models/OwnerSetting');
const Notification = require('../src/models/Notification');
const { resetOwnerSettingsCacheForTesting } = require('../src/services/ownerSettings');
const notices = require('../src/services/noticeTexts');
const { createUserNotification } = require('../src/services/mobileNotifications');

// A database that answers from here.
let saved = {};
let written = [];
const real = { findOne: OwnerSetting.findOne, create: Notification.create };
Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
OwnerSetting.findOne = () => ({ select: () => ({ lean: async () => {
  if (saved instanceof Error) throw saved;
  return { value: saved, version: 1 };
} }) });
Notification.create = async (doc) => { written.push(doc); return { ...doc, _id: new mongoose.Types.ObjectId() }; };
after(() => {
  OwnerSetting.findOne = real.findOne;
  Notification.create = real.create;
  delete mongoose.connection.readyState;
});
beforeEach(() => { saved = {}; written = []; resetOwnerSettingsCacheForTesting(); });

const offer = { السائق: 'أحمد', السعر: '15.00' };

test('nothing written: the usual words; reworded: the owner\'s, with the parts filled', async () => {
  assert.deepEqual(await notices.noticeWords('new_offer', offer), {
    title: 'عرض سعر جديد', body: 'قدم أحمد عرض سعر بقيمة 15.00 ₪.', silent: false,
  });
  resetOwnerSettingsCacheForTesting();
  saved = { new_offer: { title: 'إجاك عرض', body: '{السعر} ₪ من {السائق}' } };
  assert.deepEqual(await notices.noticeWords('new_offer', offer), { title: 'إجاك عرض', body: '15.00 ₪ من أحمد', silent: false });
});

test('a saved text that cannot be filled, or cannot be read, is left for the usual one', async () => {
  saved = { new_offer: { title: 'إجاك عرض', body: '{السعر} ₪ لحد {جزء_قديم}' } };
  assert.equal((await notices.noticeWords('new_offer', offer)).title, 'عرض سعر جديد');
  resetOwnerSettingsCacheForTesting();
  // A part with no value this time.
  saved = { new_offer: { title: 'إجاك عرض', body: '{السعر} ₪' } };
  assert.equal((await notices.noticeWords('new_offer', { السائق: 'أحمد' })).title, 'عرض سعر جديد');
  resetOwnerSettingsCacheForTesting();
  // Nothing left of it.
  saved = { store_refused_why: { title: '{المتجر}', body: '{السبب}' } };
  assert.equal((await notices.noticeWords('store_refused_why', { المتجر: '', السبب: 'سكّرنا' })).title, 'اعتذر عن طلبك');
  resetOwnerSettingsCacheForTesting();
  saved = new Error('down');
  assert.equal((await notices.noticeWords('new_offer', offer)).title, 'عرض سعر جديد');
  await assert.rejects(notices.noticeWords('no_such_notice'), /Unknown automatic notice/);
});

test('what a person wrote is never read as a part, and an empty part leaves no gap', () => {
  assert.equal(notices.originalWords('chat_to_store', { الرسالة: '{السبب} {x}' }).body, '{السبب} {x}');
  assert.equal(notices.originalWords('cancelled_by_team_customer', { وصف_الطلب: '', السبب_بجملة: '' }).body,
    'ألغت إدارة سويفورا طلبك. للاستفسار تواصل مع الدعم.');
  // A long order is cut so the whole stays in 300, as before the owner's texts.
  const long = notices.originalWords('store_order_agreed', { الطلبية: 'خ'.repeat(5000) }).body;
  assert.equal(long, `ابدأ بتحضير الطلب: ${'خ'.repeat(5000)}`.slice(0, 300));
});

test('long words of the owner never push out the order or the reason the notice carries', async () => {
  const order = 'خبز '.repeat(100).trim();
  const usual = notices.originalWords('store_order_agreed', { الطلبية: order }).body.replace('ابدأ بتحضير الطلب: ', '');
  saved = { store_order_agreed: { title: 'يلا', body: `${'كلام طويل من المدير. '.repeat(25)}الطلب: {الطلبية}` } };
  const { title, body } = await notices.noticeWords('store_order_agreed', { الطلبية: order });
  assert.equal(title, 'يلا');
  assert.equal(body.split('الطلب: ')[1], usual, 'as much of it as the usual words carry');
});

test('switched off: the phone is silent and the line is still written; an important one cannot be off', async () => {
  saved = { new_rating: { off: true }, account_frozen: { off: true } };
  assert.equal((await notices.noticeWords('new_rating', { النجوم: 5 })).silent, true);
  // However it got there.
  assert.equal((await notices.noticeWords('account_frozen', { لحد_متى: '', السبب_بجملة: '' })).silent, false);
  const line = await createUserNotification({
    userId: new mongoose.Types.ObjectId(), type: 'new_rating', notice: 'new_rating', parts: { النجوم: 5 },
  });
  assert.ok(line);
  assert.equal(written[0].body, 'قيّم الزبون خدمتك بـ 5 من 5.');
  assert.equal(written[0].noticeKey, 'new_rating');
});

test('what may be saved', () => {
  const save = (key, input) => notices.inputOf(key, input);
  const good = { title: ' إجاك  عرض ', body: 'السعر {السعر} ₪' };
  assert.deepEqual(save('new_offer', good), { value: { title: 'إجاك عرض', body: 'السعر {السعر} ₪' } });
  // As it is: nothing is kept.
  assert.deepEqual(save('new_offer', { title: 'عرض سعر جديد', body: 'قدم {السائق} عرض سعر بقيمة {السعر} ₪.' }), { value: null });
  assert.match(save('new_offer', { ...good, body: 'السعر {المبلغ} {السعر}' }).error, /مش معروف هون: \{المبلغ\}/);
  assert.match(save('new_offer', { ...good, body: 'إجاك عرض' }).error, /لازم يضل بالنص: \{السعر\}/);
  assert.match(save('new_offer', { ...good, body: 'السعر {السعر} } ₪' }).error, /قوس/);
  assert.match(save('new_offer', { ...good, title: '  ' }).error, /فاضي/);
  assert.match(save('new_offer', { ...good, body: `{السعر}${'خ'.repeat(600)}` }).error, /600/);
  assert.match(save('new_offer', { title: 'عنوان' }).error, /اكتب/);
  // Off: only what may be.
  assert.match(save('new_offer', { ...good, off: true }).error, /مهم/);
  const rating = notices.viewOf('new_rating');
  assert.deepEqual(save('new_rating', { title: rating.title, body: rating.body, off: true }), { value: { off: true } });
  assert.match(save('new_rating', { title: rating.title, body: rating.body, off: 'yes' }).error, /حدد/);
  const silent = notices.viewOf('store_category_added');
  assert.match(save('store_category_added', { title: silent.title, body: silent.body, off: true }).error, /بدون رنّة/);
});

test('every notice can be saved as it is: its usual words pass their own check', () => {
  for (const entry of notices.pageOf({}).entries) {
    assert.deepEqual(notices.inputOf(entry.key, entry), { value: null }, entry.key);
  }
});
