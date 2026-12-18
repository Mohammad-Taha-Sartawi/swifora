// The X-Device-Id header the app sends (lib/services/device_identity.dart)
// and the keyed hash the server keeps instead of the ids.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { deviceHash, parseDeviceHeader, requestDevice } = require('../src/services/deviceIdentity');

const INSTALL = '1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b';
const ENV = { DEVICE_ID_SECRET: 'a-device-secret-of-at-least-32-characters!' };

test('reads the platform, the install id and ANDROID_ID', () => {
  assert.deepEqual(parseDeviceHeader(`p:android,i:${INSTALL.toUpperCase()},a:3F2A9C1D7E6B5A40`), {
    platform: 'android',
    ids: [{ kind: 'install', value: INSTALL }, { kind: 'android', value: '3f2a9c1d7e6b5a40' }],
  });
  assert.deepEqual(parseDeviceHeader(`p:ios,i:${INSTALL}`).ids, [{ kind: 'install', value: INSTALL }]);
});

test('drops what is malformed, shared by many phones, repeated or too long', () => {
  assert.deepEqual(parseDeviceHeader('p:windows,i:not-a-uuid,a:xyz').ids, []);
  assert.equal(parseDeviceHeader('p:windows').platform, '');
  assert.deepEqual(parseDeviceHeader('a:9774d56d682e549c').ids, [], 'the old emulator id many phones share');
  assert.deepEqual(parseDeviceHeader('a:00000000').ids, []);
  assert.equal(parseDeviceHeader(`i:${INSTALL},i:5d0c8e3a-7f21-4b9c-8e6d-2a1f0b9c3d4e`).ids.length, 1);
  assert.deepEqual(parseDeviceHeader(`i:${INSTALL},${'x'.repeat(200)}`).ids, []);
  assert.deepEqual(parseDeviceHeader(undefined).ids, []);
});

test('keeps a keyed hash, different per kind and per key', () => {
  const hash = deviceHash('install', INSTALL, ENV);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.ok(!hash.includes(INSTALL.replace(/-/g, '')));
  assert.notEqual(hash, deviceHash('android', INSTALL, ENV));
  assert.notEqual(hash, deviceHash('install', INSTALL, { DEVICE_ID_SECRET: 'another-device-secret-of-32-characters!!' }));
  assert.equal(hash, deviceHash('install', INSTALL, ENV));
});

test('a request without the header has no device', () => {
  assert.deepEqual(requestDevice({ headers: {} }, ENV), { platform: '', ids: [] });
  const device = requestDevice({ headers: { 'x-device-id': `p:ios,i:${INSTALL}` } }, ENV);
  assert.equal(device.platform, 'ios');
  assert.deepEqual(device.ids, [{ kind: 'install', hash: deviceHash('install', INSTALL, ENV) }]);
});

test('the web link sends its own install id: a ban covers it too', () => {
  const parsed = parseDeviceHeader('p:web,i:0f8fad5b-d9cb-469f-a165-70867728950e');
  assert.equal(parsed.platform, 'web');
  assert.deepEqual(parsed.ids.map((id) => id.kind), ['install']);
});
