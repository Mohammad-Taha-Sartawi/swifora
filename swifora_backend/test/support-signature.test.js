// The owner's name in support chats: what may be saved (services/supportSignature.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { STAFF_TITLE, TITLES, signatureFor, signatureFromBody } = require('../src/services/supportSignature');

test('a title and a plain name are kept, spaces tidied', () => {
  assert.deepEqual(TITLES, ['موظف', 'موظفة']);
  assert.deepEqual(signatureFromBody({ title: 'موظفة', name: '  سارة   أحمد ' }).signature, { title: 'موظفة', name: 'سارة أحمد' });
  assert.deepEqual(signatureFromBody({ title: 'موظف', name: 'Ahmad' }).signature, { title: 'موظف', name: 'Ahmad' });
  assert.equal(signatureFromBody({ clear: true }).signature, null);
});

test('a wrong title, a short, long or odd name is refused in Arabic', () => {
  for (const body of [
    { title: 'مدير', name: 'سارة' },
    { title: 'موظفة', name: 'س' },
    { title: 'موظفة', name: 'س'.repeat(31) },
    { title: 'موظفة', name: '<b>سارة</b>' },
    { title: 'موظفة', name: 'www.example.com' },
    {},
  ]) {
    const { error, signature } = signatureFromBody(body);
    assert.equal(signature, undefined);
    assert.match(error, /[؀-ۿ]/);
  }
});

test('no account signs nothing; staff lines say «فريق الدعم»', async () => {
  assert.equal(await signatureFor(null), null);
  assert.equal(await signatureFor({ isOwner: true }), null);
  assert.equal(STAFF_TITLE, 'فريق الدعم');
});
