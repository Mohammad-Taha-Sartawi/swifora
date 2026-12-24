// «رجّع الطلب» (services/orderUndo.js): while the window offers it, and the
// owner's approval it needs. The undo itself: integration/order-undo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { undoHint } = require('../src/services/orderUndo');
const { KINDS } = require('../src/services/staffRequests');
const StaffRequest = require('../src/models/StaffRequest');

const now = new Date('2026-12-24T12:00:00Z');
const ago = (hours) => new Date(now.getTime() - hours * 60 * 60 * 1000);

test('offered for a day after the end, for the order that ended', () => {
  const hint = (order, storeOrder = null) => undoHint({ order, storeOrder, now })?.undone;
  assert.equal(hint({ _id: 1, status: 'completed', completedAt: ago(23) }), 'completed');
  assert.equal(hint({ _id: 1, status: 'cancelled', cancelledAt: ago(1) }), 'cancelled');
  assert.equal(hint({ _id: 1, status: 'cancelled', cancelledAt: ago(25) }), undefined);
  assert.equal(hint({ _id: 1, status: 'completed' }), undefined, 'an old order without its time');
  for (const status of ['pending', 'offered', 'accepted', 'fulfilling']) assert.equal(hint({ _id: 1, status }), undefined);
  assert.equal(hint(null, { _id: 2, status: 'cancelled', cancelledAt: ago(1) }), 'cancelled');
  assert.equal(hint(null, { _id: 2, status: 'ready', fulfillment: 'pickup', handedOverAt: ago(1) }), 'completed');
  assert.equal(hint(null, { _id: 2, status: 'expired' }), undefined);
  // A store's order with a delivery: the delivery is the one that ended.
  assert.deepEqual(undoHint({ order: { _id: 1, status: 'cancelled', cancelledAt: ago(1) }, storeOrder: { _id: 2, status: 'ready' }, now }), { kind: 'order', id: '1', undone: 'cancelled' });
});

test('every kind of approval can be saved, and has its name on the dashboard', () => {
  const saved = StaffRequest.schema.path('kind').enumValues;
  const main = fs.readFileSync(path.join(__dirname, '../src/public/js/main.js'), 'utf8');
  const names = main.match(/const OWNER_APPROVAL_KINDS = Object\.freeze\(\{([\s\S]*?)\}\)/)[1];
  for (const kind of Object.keys(KINDS)) {
    assert.ok(saved.includes(kind), kind);
    assert.match(names, new RegExp(`\\b${kind}:`));
  }
});
