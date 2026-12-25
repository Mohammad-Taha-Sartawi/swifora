// The reps' codes (services/repCodes.js), and the words on their invoice
// (services/repInvoiceFile.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ALPHABET, hasCode, isToken, makeCode, makeToken, shownCode, typedCode } = require('../src/services/repCodes');
const { periodText, repInvoiceDocument, stateNote } = require('../src/services/repInvoiceFile');
const { logServerError } = require('../src/services/errorLog');

test('a code: 16 of 31 letters and digits no eye mistakes, in fours, typed any way', () => {
  assert.equal(new Set(ALPHABET).size, 31);
  assert.doesNotMatch(ALPHABET, /[0O1IL]/);
  const codes = Array.from({ length: 500 }, makeCode);
  assert.equal(new Set(codes).size, 500);
  codes.forEach((code) => assert.equal(typedCode(shownCode(code).toLowerCase()), code));
  assert.equal(shownCode('K7QXM4RT9WHDP3VC'), 'K7QX-M4RT-9WHD-P3VC');
  for (const typed of ['k7qx m4rt 9whd p3vc', '\u202aK7QX–M4RT—9WHD_P3VC\u202c', 'K7QX.M4RT.9WHD.P3VC\n']) assert.equal(typedCode(typed), 'K7QXM4RT9WHDP3VC');
  for (const wrong of ['', 'K7QX', 'K7QX-M4RT-9WHD-P3V0', 'K7QX-M4RT-9WHD-P3VC-A', undefined, 5, ['K7QXM4RT9WHDP3VC'], { $ne: '' }]) assert.equal(typedCode(wrong), '');
  assert.deepEqual([hasCode(' '), hasCode(undefined), hasCode('x')], [false, false, true]);
});

test('the secret of a private link: 256 bits, and never in the server\'s log', () => {
  const token = makeToken();
  assert.ok(isToken(token) && !isToken(`${token}a`) && !isToken({ $gt: '' }));
  const lines = [];
  const { error } = console;
  console.error = (...args) => lines.push(args.join(' '));
  try {
    logServerError(new Error('test'), { req: { method: 'GET', originalUrl: `/rep/${token}` } });
  } finally {
    console.error = error;
  }
  assert.ok(lines.join('\n').includes('GET /rep/…') && !lines.join('\n').includes(token), lines.join('\n'));
});

test('the invoice says its period, and where an account went and when', () => {
  assert.equal(periodText({ month: '2026-11' }), 'عن شهر 11/2026');
  assert.equal(periodText({ fromDay: '2026-11-03', toDay: '2026-11-09', month: '' }), 'من 03/11/2026 لـ 09/11/2026');
  const left = { state: 'left', leftWhy: 'governorate', leftTo: 'الخليل', leftDay: '2026-11-14' };
  assert.equal(stateNote(left), 'غيّر محافظته للخليل يوم 14/11/2026، محسوب لحد هاليوم بس');
  assert.equal(stateNote({ ...left, leftWhy: 'removed', leftTo: '' }), 'انشال عنه يوم 14/11/2026، محسوب لحد هاليوم بس');
  const figures = {
    rep: { name: 'سامر عودة', governorate: 'نابلس', driverPercent: 30, storePercent: 20 }, period: { fromDay: '2026-11-01', toDay: '2026-11-30', month: '2026-11' },
    rows: [{ name: 'أحمد', side: 'driver', publicId: '7', signedUpDay: '2026-09-10', received: 20, share: 5, percents: [{ percent: 30 }, { percent: 20 }], state: 'on', stateText: 'تابع له' }],
    totals: { received: 20, earned: 5, before: 0, taken: 0, left: 5 },
  };
  assert.equal(repInvoiceDocument(figures).number, 'كشف قبل إصدار الفاتورة');
  const doc = repInvoiceDocument({ ...figures, number: 7 });
  assert.deepEqual([doc.number, doc.rows[0].percent, doc.about], ['فاتورة رقم 7', '30% و20%', 'محافظة نابلس · عن شهر 11/2026 · نسبته 30% من السائق و20% من المتجر']);
});
