// The phones an account's notifications go to. A changed password or email
// signs every phone out, so notifications (pickup codes, chat) must stop
// reaching them too, or a lost phone keeps showing them (the owner,
// 2026-12-23). A phone that signs in again registers itself again.
const PushToken = require('../models/PushToken');
const { requestDevice } = require('./deviceIdentity');

/** The phone of a request as kept with its push token ('' when unknown). */
function pushDeviceOf(req) {
  return requestDevice(req).ids[0]?.hash || '';
}

/**
 * Stops the notifications of every phone of the account, except the phone
 * [exceptDevice] (pushDeviceOf) the change was made from.
 */
async function forgetOtherPhones(userId, { exceptDevice = '' } = {}) {
  await PushToken.deleteMany({
    userId,
    ...(exceptDevice ? { device: { $ne: exceptDevice } } : {}),
  });
}

module.exports = { forgetOtherPhones, pushDeviceOf };
