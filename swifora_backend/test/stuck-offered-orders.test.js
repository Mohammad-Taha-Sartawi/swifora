// The 30-second sweep reopens 'offered' orders that have no open offer left
// (behaviour: integration/stuck-offered-orders.integration.js). This checks
// the sweep is actually wired in, right after expired offers are removed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const index = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.js'), 'utf8');

test('the offer sweep reopens orders left without an open offer', () => {
  assert.match(
    index,
    /\['expire stale offers', \(\) => expireStaleOffers\(\)\],\s*\['reopen orders without a live offer', \(\) => reopenOrdersWithoutLiveOffers\(\)\],/,
  );
  const lifecycle = require('../src/services/orderLifecycle');
  assert.equal(typeof lifecycle.reopenOrdersWithoutLiveOffers, 'function');
  assert.equal(typeof lifecycle.reopenIfNoLiveOffer, 'function');
});
