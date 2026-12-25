// The vehicle and the papers it takes, without a database
// (services/vehiclePapers.js), and what the owner's day makes of it
// (services/papersDue.js).
const test = require('node:test');
const assert = require('node:assert/strict');

const { LISTS } = require('../src/services/readyTextLists');
const { CHOSEN_VEHICLE_TYPES } = require('../src/services/vehicleMatch');
const {
  PARTS, canSendIt, choicesFor, missingFromFile, neededKinds, owedBy, owedLabels, paperState, papersState, readSubmission,
} = require('../src/services/vehiclePapers');

const NOW = new Date('2027-03-01T10:00:00Z');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const picture = (buffer = JPEG, originalname = 'p.jpg') => [{ buffer, originalname, size: buffer.length, mimetype: 'image/jpeg' }];
const pictures = (...parts) => Object.fromEntries(parts.map((part) => [part, picture()]));
const paper = (kind, uploadedAt = '2026-01-01') => ({ kind, uploadedAt: new Date(`${uploadedAt}T10:00:00Z`) });
const driver = (vehicleType, kinds = [], extra = {}) => ({ vehicleType, providerDocuments: kinds.map((kind) => paper(kind)), ...extra });
const refusal = (fields, files, extra = {}) => {
  try {
    readSubmission(fields, files, { now: NOW, ...extra });
  } catch (error) {
    assert.match(error.message, /[؀-ۿ]/);
    return [error.status, error.code, error.more?.part];
  }
  return null;
};
const LICENCE = { vehicleType: 'public_car', way: 'licence', licenceDay: '2028-01-31' };

test('three vehicles take his licence, or his ID with the vehicle\'s licence; the electric bike his ID alone', () => {
  for (const vehicleType of ['public_car', 'private_car', 'motorcycle']) {
    const own = readSubmission({ ...LICENCE, vehicleType }, pictures('licenceFront', 'licenceBack'), { now: NOW });
    assert.deepEqual([own.vehicleType, own.way, own.licenceDay, own.pictures.map(({ kind, side }) => `${kind} ${side}`)],
      [vehicleType, 'licence', '2028-01-31', ['driver_license front', 'driver_license back']]);
    const other = readSubmission({ vehicleType, way: 'identity' }, pictures('identityFront', 'identityBack', 'vehicleLicence'), { now: NOW });
    assert.deepEqual([other.way, other.licenceDay, other.pictures.length], ['identity', '', 3]);
  }
  const ebike = readSubmission({ vehicleType: 'ebike' }, pictures('identityFront', 'identityBack'), { now: NOW });
  assert.deepEqual([ebike.way, ebike.pictures.length], ['identity', 2]);
});

test('all of it or none: which picture is missing is said, and what is not asked for is refused', () => {
  assert.deepEqual(refusal({}, {}), [400, 'VEHICLE_TYPE_REQUIRED', undefined]);
  // The team's old type is not offered, and a name from the prototype is no type.
  for (const vehicleType of ['delivery', '', 'constructor', ['ebike']]) assert.equal(refusal({ ...LICENCE, vehicleType }, {})[1], 'VEHICLE_TYPE_REQUIRED');
  assert.deepEqual(refusal({ vehicleType: 'public_car', way: 'toString' }, {}), [400, 'PAPERS_WAY_REQUIRED', undefined]);
  assert.deepEqual(refusal(LICENCE, pictures('licenceFront')), [400, 'PAPER_MISSING', 'licenceBack']);
  assert.deepEqual(refusal({ vehicleType: 'motorcycle', way: 'identity' }, pictures('identityFront', 'identityBack')), [400, 'PAPER_MISSING', 'vehicleLicence']);
  assert.deepEqual(refusal({ vehicleType: 'ebike' }, pictures('identityFront', 'identityBack', 'licenceFront')), [400, 'PAPER_NOT_NEEDED', 'licenceFront']);
  // The team asked for the vehicle's licence beside his own.
  assert.deepEqual(refusal(LICENCE, pictures('licenceFront', 'licenceBack'), { vehicleLicenceToo: true }), [400, 'PAPER_MISSING', 'vehicleLicence']);
  const asked = choicesFor({ vehicleLicenceToo: true }).find((choice) => choice.vehicleType === 'private_car').ways[0];
  assert.deepEqual(asked, { way: 'licence', parts: ['licenceFront', 'licenceBack', 'vehicleLicence'], licenceDay: true });
});

test('the licence\'s day: a real one that is not over; its last day still counts', () => {
  const both = pictures('licenceFront', 'licenceBack');
  for (const licenceDay of ['', '2028-02-30', 'soon', undefined]) assert.equal(refusal({ ...LICENCE, licenceDay }, both)[1], 'LICENCE_DAY_REQUIRED', licenceDay);
  assert.deepEqual(refusal({ ...LICENCE, licenceDay: '2027-02-28' }, both), [400, 'LICENCE_OVER', undefined]);
  assert.equal(refusal({ ...LICENCE, licenceDay: '2027-03-01' }, both), null);
});

test('a picture is one by its bytes: no PDF, no page, no other picture under a wrong name, none too large', () => {
  const back = pictures('licenceBack');
  const front = (buffer, name) => ({ licenceFront: picture(buffer, name), ...back });
  assert.deepEqual(refusal(LICENCE, front(Buffer.from('%PDF-1.7\n1 0 obj'), 'p.pdf')), [415, 'PAPER_NOT_PICTURE', 'licenceFront']);
  assert.deepEqual(refusal(LICENCE, front(Buffer.from('<html></html>'), 'p.jpg')), [415, 'PAPER_NOT_PICTURE', 'licenceFront']);
  assert.deepEqual(refusal(LICENCE, front(Buffer.alloc(0), 'p.jpg')), [415, 'PAPER_NOT_PICTURE', 'licenceFront']);
  assert.deepEqual(refusal(LICENCE, front(Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]), 'p.jpg')), [413, 'PAPER_TOO_LARGE', 'licenceFront']);
});

test('what the app offers: the four vehicles, each way with its pictures', () => {
  const choices = choicesFor();
  assert.deepEqual(choices.map((choice) => choice.vehicleType), [...CHOSEN_VEHICLE_TYPES]);
  assert.ok(!CHOSEN_VEHICLE_TYPES.includes('delivery'));
  assert.deepEqual(choices.at(-1).ways, [{ way: 'identity', parts: ['identityFront', 'identityBack'], licenceDay: false }]);
  for (const { ways } of choices) for (const { parts } of ways) for (const part of parts) assert.ok(PARTS[part]);
});

test('a paper is there, missing, or its licence ran out and none was sent since', () => {
  const one = driver('public_car', ['driver_license'], { licenseExpiresOn: '2027-02-10' });
  assert.equal(paperState(one, 'driver_license', NOW), 'expired');
  assert.equal(paperState(one, 'vehicle_license', NOW), 'missing');
  one.providerDocuments.push(paper('driver_license', '2027-02-20'));
  assert.equal(paperState(one, 'driver_license', NOW), 'arrived');
  assert.equal(paperState({ ...one, licenseExpiresOn: '' }, 'driver_license', NOW), 'arrived');
});

test('who owes what: by his vehicle, and one of the two ways is enough', () => {
  const owes = (one) => missingFromFile(one, NOW);
  assert.deepEqual(owes(driver('public_car', ['driver_license'])), []);
  assert.deepEqual(owes(driver('private_car', ['identity_document', 'vehicle_license'])), []);
  assert.deepEqual(owes(driver('motorcycle', ['identity_document'])), ['vehicle_license']);
  assert.deepEqual(owes(driver('motorcycle')), ['driver_license']);
  assert.deepEqual(owes(driver('ebike', ['driver_license'])), ['identity_document']);
  assert.deepEqual(owes(driver('ebike', ['identity_document'])), []);
  assert.deepEqual(owes(driver('delivery', ['driver_license'])), []);
  assert.deepEqual(owes(driver('', ['driver_license'])), ['vehicle_type']);
  assert.deepEqual(owes({}), ['vehicle_type', 'driver_license']);
  assert.deepEqual(owes(driver('public_car', [], { licenseNotAvailable: true })), ['identity_document', 'vehicle_license']);
  // Its licence ran out: the other way in his file covers him.
  const over = driver('public_car', ['driver_license', 'identity_document', 'vehicle_license'], { licenseExpiresOn: '2027-02-10' });
  assert.deepEqual([neededKinds(over, NOW), owes(over)], [['identity_document', 'vehicle_license'], []]);
  // It ran out, and the vehicle's licence is there because the team asked for
  // it beside his own: his licence is what he owes, not his ID.
  const both = driver('public_car', ['driver_license', 'vehicle_license'], { licenseExpiresOn: '2027-02-10' });
  assert.deepEqual([owes(both), owedLabels(owes(both))], [['driver_license'], ['رخصة القيادة (أو الهوية مع رخصة المركبة)']]);
  assert.deepEqual(owes({ ...both, licenseNotAvailable: true }), ['identity_document']);
  assert.deepEqual(owedLabels(['vehicle_type', 'driver_license']), ['نوع المركبة', 'رخصة القيادة (أو الهوية مع رخصة المركبة)']);
});

test('while the team looks he owes nothing; refused, he owes again', () => {
  const sent = (status, kinds = []) => driver('', kinds, { papersSent: { status } });
  assert.deepEqual([owedBy(sent('waiting'), NOW), papersState(sent('waiting'), NOW)], [[], 'waiting']);
  assert.deepEqual([owedBy(sent('refused'), NOW), papersState(sent('refused'), NOW)], [['vehicle_type', 'driver_license'], 'refused']);
  assert.equal(papersState({}, NOW), 'missing');
  // A change of type that was refused takes nothing from a file that is whole.
  assert.equal(papersState({ ...sent('refused', ['driver_license']), vehicleType: 'public_car' }, NOW), 'complete');
});

test('whose app can send it: the new page, or the one from before when only papers are missing', () => {
  assert.equal(canSendIt({ papersFormAt: NOW }, ['vehicle_type']), true);
  assert.equal(canSendIt({ papersAppAt: NOW }, ['vehicle_type', 'driver_license']), false);
  assert.equal(canSendIt({ papersAppAt: NOW }, ['driver_license']), true);
  assert.equal(canSendIt({}, ['driver_license']), false);
});

test('the reason that asks for the vehicle\'s licence too is fixed: his page is known by its words', () => {
  const fixed = LISTS['driver-papers'].items.filter((item) => item.fixed);
  assert.deepEqual(fixed.map((item) => [item.label, item.text]), [['اطلب رخصة المركبة', 'ابعت رخصة المركبة كمان']]);
});
