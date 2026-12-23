# Self-pickup («استلام من المحل») — implementation spec

Status: design, 2026-12-22, revised after the review of the same day. Implement from this file alone.
Paths are relative to the repo root `C:\Users\hammo\Projects\Delivery\swifora`.
`BE` = `swifora_backend/src`. Line numbers are those of commit `f0b3c3b`; each one is
given with the text to look for, because lines move.

Rules for every implementer:

- Never touch `marketing/`. Never push, deploy or contact a live server. Do not run `git commit`.
- A delivery order must behave exactly as today. Every change below is behind
  `fulfillment === 'pickup'` or adds a field old code ignores.
- No new `StoreOrder.status` value. A pickup order uses the existing statuses.
- Flutter UI work follows the project skill `swifora-ui-ux` (tokens in
  `lib/services/theme_service.dart`, `AppFeedback`, `showAppConfirmDialog`, `appToneStyle`).

## 0. Summary of the feature

When a customer orders from a store he may choose «استلام من المحل». The order goes
through the usual steps (pending, priced, preparing). When the store presses «جاهز»,
no delivery `Order` is made and no driver is told: the order becomes
`status: 'ready'`, `fulfillment: 'pickup'`, `orderId: null`, `handoverCode: null`, and
the customer is told to come. The store then presses one of:

- «تم التسليم»: the order is closed as sold, the customer's insurance fee becomes
  wallet credit, the debt part the store collected is cleared from the customer and
  booked on the store.
- «الزبون ما إجا» (only from 1 hour after ready): the order is cancelled, the store's
  commission and insurance line and the customer's held fee are voided.

Owner decisions 1–5 (in the task brief) are final. Points this spec had to decide on
its own are marked **OWNER TO CONFIRM** and collected in section 15.

Glossary used below:

| Term | Meaning |
|---|---|
| open pickup | `{ status: 'ready', fulfillment: 'pickup', deliveryClosedAt: null }` |
| handed over | open pickup after «تم التسليم»: `handedOverAt`, `deliveredAt`, `deliveryClosedAt` set, status stays `ready` |
| no-show | open pickup after «الزبون ما إجا»: `status: 'cancelled'`, `cancelledBy: 'store'`, `noShowAt` set |
| capable store app | a store app build that sends `pickup=1` (section 2) |

---

## 1. Data model changes

### 1.1 `BE/models/StoreOrder.js`

Add after `orderId` (line 95):

```js
// «استلام من المحل» (docs/stores/self-pickup-spec.md): the customer takes
// the order at the store himself. No delivery order is made: ready with
// orderId null. Orders from before the field are deliveries.
fulfillment: { type: String, enum: ['delivery', 'pickup'], default: 'delivery' },
// A pickup: the store pressed «تم التسليم» / «الزبون ما إجا», and when it
// was reminded that the customer has not come yet.
handedOverAt: { type: Date, default: null },
noShowAt: { type: Date, default: null },
pickupReminderAt: { type: Date, default: null },
// A pickup: when the team was told that the store pressed «جاهز» on it from
// an app that does not know pickups (once per order, section 3.4).
pickupOldAppAlertAt: { type: Date, default: null },
```

- `location` stays `required: true`. A pickup stores the constant
  `PICKUP_LOCATION_TEXT = 'استلام من المحل'` there (section 3.1), so no old reader ever
  meets an empty required field, and old apps that print the address print that text.
- `dropoff` is `null` for a pickup. `handoverCode` stays `null` (never generated).
- Reused existing fields: `readyAt`, `deliveredAt` and `deliveryClosedAt` (both set at
  «تم التسليم»), `cancelledBy`, `cancelReason`, `cancelledAt`. `pickedUpAt` is NOT set
  for a pickup (it means "the driver picked up").
- Update the header comment (lines 3–17): `ready` = "a delivery order was made, or, for
  a pickup, the customer was told to come".
- New index for the pickup sweep (section 8), tiny because partial. Its three keys
  serve both sweep queries inside the index: the open pickups
  (`status: 'ready'`, `deliveryClosedAt: null`, `readyAt ≤ …`) and the repair step
  (`status: 'cancelled'`, `deliveryClosedAt ≥ now − 48 h`):

```js
storeOrderSchema.index(
  { status: 1, deliveryClosedAt: 1, readyAt: 1 },
  { partialFilterExpression: { fulfillment: 'pickup' }, name: 'pickup_sweep' },
);
```

Reading rule everywhere: `fulfillment === 'pickup'` is a pickup; anything else
(missing on old documents with `.lean()`, `'delivery'`) is a delivery. In Mongo filters
exclude pickups with `{ fulfillment: { $ne: 'pickup' } }`, never with
`{ fulfillment: 'delivery' }` (old documents have no field).

### 1.2 `BE/models/Store.js`

Add after `freeEndedNoticeAt`:

```js
// Which store app this store runs (services/storePickup.js, noteStoreApp):
// when an app that knows «استلام من المحل» last asked for its orders, and
// every phone seen running an app that does not: its keyed hash (as in
// services/deviceIdentity.js; '' for a build that sent no id) and when it
// was last seen. At most 10, the latest.
pickupApp: {
  capableAt: { type: Date, default: null },
  legacyDevices: {
    type: [{
      _id: false,
      device: { type: String, default: '' },
      at: { type: Date, required: true },
    }],
    default: [],
  },
},
```

Stores from before the field have no `pickupApp`: every reader treats a missing
object or list as "nothing seen yet" (not capable, no old phone).

### 1.3 `BE/models/AppFeature.js`

No schema change. New key `'storePickup'` (only `enabled`, `updatedAt` used). No
document = OFF, so the default is OFF with no migration. Add the key to the header comment.

### 1.4 `BE/models/StoreBillingEntry.js`

- `KINDS`: add `'insurance_debt'` →
  `['commission', 'subscription', 'adjustment', 'payment', 'insurance', 'insurance_debt']`.
- Header comment, new line:
  `insurance_debt + a part of a customer's insurance debt the store took in cash with a pickup order («استلام من المحل»): it owes it to the platform.`
- New unique index. The key pattern must differ from the existing
  `{ storeOrderId: 1, kind: 1 }` index (an index's filter cannot be changed in place):

```js
storeBillingEntrySchema.index(
  { kind: 1, storeOrderId: 1 },
  { unique: true, partialFilterExpression: { kind: 'insurance_debt' } },
);
```

### 1.5 `BE/models/Notification.js`

Add to the `type` enum (it is strict: a missing type makes `createUserNotification`
fail and `notify()` only logs it, so the notification is silently lost):

```js
// «استلام من المحل»: the customer's (ready, handed over, did not come),
// then the store's reminder.
'store_pickup_ready', 'store_pickup_done', 'store_pickup_no_show', 'store_pickup_waiting',
```

### 1.6 `BE/models/InsuranceEntry.js`

No change. Kinds used: `fee` (existing line, `source: 'store'`), `debt_payment`.

### 1.7 `BE/services/adminAlerts.js`

Two new kinds in `KINDS`, both also in `KIND_PERMISSIONS` with `'stores.view'`,
exactly as `'store-no-driver'`:

- `'store-pickup-unconfirmed'`:
  `{ title: 'طلب استلام من المحل لم يُؤكَّد', body: 'مرّت 24 ساعة على طلب جاهز للاستلام بدون «تم التسليم» أو «الزبون ما إجا»، فأُغلق بدون احتساب. تأكد من المتجر.', page: 'store-orders' }`
  (section 8);
- `'store-pickup-old-app'`:
  `{ title: 'طلب استلام عالق عند متجر على نسخة قديمة', body: 'ضغط متجر «جاهز» على طلب استلام من المحل من تطبيق قديم فرُفض. اطلب منه تحديث التطبيق، أو ألغِ الطلب من طلبات المتاجر.', page: 'store-orders' }`
  (section 3.4).

---

## 2. Availability rule

### 2.1 New file `BE/services/storePickup.js`

It must not `require` `storeOrders.js`, `storeHandover.js` or `insurance.js` (they
require it). It requires only `AppFeature`, `Store`, `./deviceIdentity`.

```js
const KEY = 'storePickup';
const CACHE_MS = 5000;
const PICKUP_NO_SHOW_MS = 60 * 60 * 1000;          // owner decision 4
const PICKUP_AUTO_CLOSE_MS = 24 * 60 * 60 * 1000;  // section 8, OWNER TO CONFIRM
const PICKUP_VOID_REPAIR_MS = 48 * 60 * 60 * 1000; // section 8, step 0
// An old store app seen on a phone counts as "in use" this long after its
// last request (section 2.2, OWNER TO CONFIRM).
const LEGACY_APP_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const LEGACY_DEVICES_MAX = 10;
const APP_STAMP_EVERY_MS = 10 * 60 * 1000;
const PICKUP_LOCATION_TEXT = 'استلام من المحل';
const PICKUP_NO_SHOW_REASON = 'الزبون لم يحضر لاستلام الطلب';
const PICKUP_AUTO_CLOSE_REASON = 'لم يؤكّد المتجر تسليم الطلب خلال 24 ساعة';
```

Exports and exact behaviour:

| Function | Behaviour |
|---|---|
| `storePickupSettings({ fresh = false } = {})` | `{ enabled, updatedAt }` from `AppFeature.findOne({ key: KEY }).lean()`, cached `CACHE_MS`. Same shape of code as `insuranceSettings` (`BE/services/insurance.js:71`). `enabled` is `doc?.enabled === true`. |
| `storePickupInput(body)` | `{ value: { enabled } }` when `typeof body?.enabled === 'boolean'`, else `{ error: 'حدد هل الاستلام من المحل مفعّل.' }`. |
| `setStorePickup({ enabled })` | `AppFeature.findOneAndUpdate({ key: KEY }, { $set: { enabled, updatedAt: new Date() } }, { upsert: true, returnDocument: 'after' })`, refreshes the cache, returns the state. |
| `resetStorePickupCacheForTesting()` | clears the cache. |
| `isPickup(so)` | `so?.fulfillment === 'pickup'`. |
| `openPickupFilter()` | `{ status: 'ready', fulfillment: 'pickup', deliveryClosedAt: null }` (a fresh object each call). |
| `pickupStage(so)` | `null` for a delivery. `'no_show'` when `so.noShowAt`. Otherwise `null` unless `so.status === 'ready'`; then `'handed_over'` when `so.handedOverAt`, else `'waiting_customer'`. |
| `noShowAllowedAt(so)` | `so.readyAt ? new Date(new Date(so.readyAt).getTime() + PICKUP_NO_SHOW_MS) : null`. |
| `pickupView(so)` | the `pickup` object of section 3.2. |
| `legacyDevicesInUse(store, now = new Date())` | see 2.2. Pure, synchronous: the old phones still counted. |
| `storeAppReady(store, now = new Date())` | see 2.2. Pure, synchronous. |
| `pickupAvailableFor(store, { now } = {})` | `async`: `(await storePickupSettings()).enabled && storeAppReady(store, now)`. **This is the one function that decides "pickup is available for this store now".** |
| `noteStoreApp(req, { capable, now } = {})` | see 2.3. Never throws. |
| `clearLegacyStoreApps(storeId)` | `Store.updateOne({ _id: storeId }, { $set: { 'pickupApp.legacyDevices': [] } })`; returns nothing. The team's action of 11.1. |
| `storeAppView(store, now = new Date())` | for the dashboard's store file (11.1): `{ ready: storeAppReady(store, now), capableAt: store.pickupApp?.capableAt \|\| null, oldPhones: legacyDevicesInUse(store, now).length, lastOldAt }` where `lastOldAt` is the latest `at` of those phones, or `null`. Pure. |

### 2.2 The capability rule

```js
/** The phones seen running an old store app that still count as in use. */
function legacyDevicesInUse(store, now = new Date()) {
  const list = Array.isArray(store?.pickupApp?.legacyDevices) ? store.pickupApp.legacyDevices : [];
  return list.filter((entry) => entry?.at
    && now.getTime() - new Date(entry.at).getTime() < LEGACY_APP_WINDOW_MS);
}

function storeAppReady(store, now = new Date()) {
  if (!store?.pickupApp?.capableAt) return false;   // no capable app ever asked for its orders
  return legacyDevicesInUse(store, now).length === 0; // and no phone still runs an old one
}
```

In words: pickup is offered at a store once a capable store app has fetched the
store's orders at least once, and NO phone is known to run a store app without the
capability. A phone is known that way from its last request with an old app until
one of three things happens:

1. that same phone sends a request with the new app (it was updated): its entry is
   removed at once;
2. 30 days pass with no request from it (`LEGACY_APP_WINDOW_MS`: the phone was
   abandoned);
3. the team clears the store's old-phones list from the store's file in the
   dashboard (11.1: the phone was sold, lost or thrown away).

Why per phone and why 30 days, not 24 hours: an old store app asks for its orders
only when it is opened, resumed or gets an order event
(`lib/screens/store_home_screen.dart:176` and `:258`), while a store opens by itself
from its work hours on the server (`BE/services/workHours.js:62`) and
`POST /api/store-orders` checks only open/frozen. With a short quiet window, a store
that had a day off or no order for a day would be offered pickup again while its
working phone is still old; with one remembered phone, updating the second of two
old phones would forget the first. Both would put a pickup order on a phone that
cannot finish it.

Why not `PushToken.appBuild`: it exists only when FCM registration succeeded, is `null`
for old builds and for denied notifications, is per token (old tokens of an
uninstalled build linger), and Android and iOS build numbers differ. The explicit
flag follows the code's own precedent (`req.body.codes === true`,
`BE/routes/storeOrders.js:504`).

### 2.3 How a store app registers the capability

The new store app adds the query `pickup=1` to every
`GET /api/store-orders/store` call (the list it loads on its home screen, on the
orders screen, and on every `store_orders_changed` socket event). An old build never
sends it. Two requests tell the server which app a phone runs:

- `GET /api/store-orders/store` calls `await storePickup.noteStoreApp(req)` once per
  request, after the tab is validated (`capable` = the request has `pickup=1`);
- `PUT /api/store-orders/store/:id/ready` WITHOUT `{ pickup: true }` in its body
  (3.4) calls `await storePickup.noteStoreApp(req, { capable: false })` before doing
  anything else, for any order: a «جاهز» press from a build that does not send the
  flag is certain proof that an old app is in use on that phone. (A press WITH the
  flag notes nothing; the list request of the same app already did.)

```js
/** The phone of a request: the id that outlives a reinstall when there is one. */
function deviceKey(req) {
  const ids = requestDevice(req).ids;
  return ids.find((id) => id.kind === 'android')?.hash
    || ids.find((id) => id.kind === 'install')?.hash
    || '';
}

async function noteStoreApp(req, { capable = req.query?.pickup === '1', now = new Date() } = {}) {
  try {
    const device = deviceKey(req);
    const store = await Store.findOne({ userId: req.userId }).select('pickupApp').lean();
    if (!store) return;
    const app = store.pickupApp || {};
    const list = Array.isArray(app.legacyDevices) ? app.legacyDevices : [];
    const mine = list.find((entry) => (entry.device || '') === device);
    const fresh = (at) => at && now.getTime() - new Date(at).getTime() < APP_STAMP_EVERY_MS;
    if (capable) {
      const update = {};
      if (!fresh(app.capableAt)) update.$set = { 'pickupApp.capableAt': now };
      // This phone ran the old app and now runs the new one: it was updated.
      // Only its own entry goes. '' (a build that sent no id) is nobody's.
      if (device && mine) update.$pull = { 'pickupApp.legacyDevices': { device } };
      if (Object.keys(update).length) await Store.updateOne({ _id: store._id }, update);
      return;
    }
    if (mine && fresh(mine.at)) return;
    if (mine) {
      await Store.updateOne(
        { _id: store._id, 'pickupApp.legacyDevices.device': device },
        { $set: { 'pickupApp.legacyDevices.$.at': now } },
      );
      return;
    }
    // A phone not in the list yet. The $ne guard keeps two requests at the
    // same moment from adding it twice; the newest LEGACY_DEVICES_MAX are kept.
    await Store.updateOne(
      { _id: store._id, 'pickupApp.legacyDevices.device': { $ne: device } },
      { $push: { 'pickupApp.legacyDevices': {
        $each: [{ device, at: now }], $sort: { at: -1 }, $slice: LEGACY_DEVICES_MAX,
      } } },
    );
  } catch (error) {
    console.error('Store app capability note failed:', error.message);
  }
}
```

`requestDevice` is `BE/services/deviceIdentity.js:77` (the `X-Device-Id` header, sent
by every build since 2026-12-11; only keyed hashes are stored). The key is the
Android id when the phone sends one (it survives deleting and reinstalling the app;
the install id does not on Android), otherwise the install id (kept in the iPhone's
Keychain and in the browser's storage), otherwise `''`.

Edge cases, all intended:

| Case | Result |
|---|---|
| One phone, updated from an old build to the new one | first new request: `capableAt` set and that phone's own entry removed: pickup available at once (if the switch is ON). Also after delete + reinstall on Android (same Android id). |
| Store never updates | `capableAt` stays `null`: pickup never offered. |
| Two phones, one updated, the old one still used | the old phone's entry stays (and is re-stamped by its requests): pickup stays hidden until that phone is updated, is unused for 30 days, or the team clears the list. |
| Two OLD phones A and B, then B is updated | B's request removes only B's entry; A's stays: still hidden. (The reviewed bug: one remembered phone forgot A.) |
| Store had a day off / no order for some days, its working phone is old | its entry is still inside the 30 days: still hidden. (The reviewed bug: a 24 h window forgot it.) |
| Old phone opened once while pickup orders are in flight | new pickup orders stop being offered until that phone is updated, 30 days pass, or the team clears the list. Orders already placed continue (section 12 says what the old phone shows; it can never close or mis-send one, and a «جاهز» press on it alerts the team, 3.4). |
| The old phone was sold, lost or broken | the store tells the team; the team presses «مسح الجوالات القديمة» in the store's file (11.1). If an old phone is in fact still used, its next request puts it back, so a wrong press corrects itself. |
| More than 10 old phones | only the 10 seen last are kept; the others are forgotten (a store does not have that many). |
| Re-login, another account on the same phone | nothing is stored per session; the entries are on the `Store` and follow whichever phone asks for that store's orders. |
| Build from before 2026-12-11 with no `X-Device-Id` | its key is `''`: one shared entry for all such phones. No updated phone can prove it is that one, so it goes only after 30 days without such a request, or by the team's clear. |
| Web app (`/app/`) | rebuilt with every app deploy, so it sends `pickup=1`; a browser still running a cached old bundle counts as an old phone until it reloads (same browser storage, same id: the reload removes its entry). |
| Owner forces an update (`AppUpdateNotice.mandatory`) at or above the pickup build | old builds cannot be used, so no entry is ever written again and the existing ones age out or are replaced by the updated phones. Recommended once the build is in the stores. |

The capability (`pickup=1`) is deliberately read ONLY from the list: it is the one
request every running store app makes, repeatedly. The «جاهز» press adds only the
negative proof described above.

### 2.4 How the customer app learns that pickup is available

`GET /api/stores/:id` (`BE/routes/stores.js:759`) adds one field to its `store` object:

```js
// «استلام من المحل»: the switch is on and this store's app can handle it.
pickup: await pickupAvailableFor(store),
```

(`store` there is the aggregate row; it carries `pickupApp` because the pipeline does
not project fields away. Verify with a test.)

- Only this endpoint carries it. The lists (`/list`, `/search`, `/favorites`,
  ad follow) do not: `customerStore()` is unchanged. A `ShopStore` parsed from a list
  has `pickup == false`.
- The customer app's store page (`lib/screens/shop_store_screen.dart`, `_refresh()`)
  already calls `GET /stores/:id` on open and after every return, and hands that
  `_store` to `StoreOrderFormScreen`. The form shows the choice only when
  `widget.store.pickup` is true.
- The server never trusts the app: `POST /api/store-orders` with
  `fulfillment: 'pickup'` re-checks `pickupAvailableFor(store)` and answers
  `409 PICKUP_UNAVAILABLE` otherwise (section 3.1).
- Switch OFF, or store not capable: `pickup: false`. An old server sends no field,
  and the app reads a missing field as false.

Turning the switch OFF, or a store losing the capability, only stops NEW pickup
orders. Pickup orders already placed keep working to the end (ready, «تم التسليم»,
«الزبون ما إجا», sweeps): none of those steps reads the switch.

---

## 3. API contract

All paths below are under `/api/store-orders` (`BE/routes/storeOrders.js`) unless said.

### 3.1 `POST /api/store-orders` (customer)

New optional body field:

| Field | Type | Meaning |
|---|---|---|
| `fulfillment` | `'pickup'` \| `'delivery'` \| absent | absent or `'delivery'` = delivery (old apps). |

Changes, in the order of the handler:

1. Right after `storeId` is validated:
   ```js
   const rawFulfillment = req.body?.fulfillment;
   if (rawFulfillment !== undefined && rawFulfillment !== null
       && rawFulfillment !== 'delivery' && rawFulfillment !== 'pickup') {
     return invalid('طريقة استلام الطلب غير صحيحة.', 'INVALID_FULFILLMENT');
   }
   const pickup = rawFulfillment === 'pickup';
   ```
2. `phone`: unchanged, still required (it is the customer's contact and fills an
   account that has no number).
3. `location` (line 570): for a pickup skip the validation and use
   `const location = pickup ? storePickup.PICKUP_LOCATION_TEXT : boundedTrimmedString(...)`.
   Whatever the client sent in `location` is ignored. Delivery: unchanged
   (`LOCATION_REQUIRED` / `LOCATION_TOO_LONG`).
4. `dropoff` (line 579): for a pickup `const dropoff = pickup ? undefined : dropoffPoint(req.body?.dropoff)`;
   the `INVALID_DROPOFF` check runs only for a delivery. Stored as `null`.
5. The store, and for a pickup its availability, BEFORE the debt. Today the debt
   refusal (line 596–606) is answered before the store is even loaded (line 608), so
   a customer with a debt who chose pickup would see the debt window with the pickup
   words, agree to an amount, and only then learn that pickup is not available.
   Move the two reads up, to right after the `requestId` replay (line 594) and before
   the debt block, with their code unchanged:
   ```js
   const store = await Store.findById(storeId).lean();            // was line 608
   const owner = store ? await User.findOne({ ... }) : null;      // was lines 611–615, unchanged
   // STORE_NOT_FOUND / STORE_CLOSED with today's exact answers; true when it answered.
   const storeRefused = () => {
     if (!store || !owner) {
       res.status(404).json({ error: 'المتجر غير موجود.', code: 'STORE_NOT_FOUND' });
       return true;
     }
     if (store.open !== true || store.billing?.frozenAt) {
       res.status(409).json({ error: 'المتجر مغلق الآن ولا يستقبل طلبات.', code: 'STORE_CLOSED' });
       return true;
     }
     return false;
   };
   if (pickup) {
     if (storeRefused()) return undefined;
     if (!await storePickup.pickupAvailableFor(store)) {
       return res.status(409).json({
         error: 'هذا المتجر لا يوفّر الاستلام من المحل الآن. اختر التوصيل وأرسل الطلب من جديد.',
         code: 'PICKUP_UNAVAILABLE',
       });
     }
   }
   ```
   (`store` is the lean `Store`; it has `pickupApp`.) Order of answers for a pickup:
   `STORE_NOT_FOUND` → `STORE_CLOSED` → `PICKUP_UNAVAILABLE` → debt → `STORE_ORDER_OPEN` → …
6. Debt (`debtForNewOrder`): the block is unchanged and stays where it is.
   `debtCharge` is stored on the StoreOrder as today; for a pickup it stays there to
   the end (section 5). Right after it, where the store checks are today:
   `if (!pickup && storeRefused()) return undefined;`. For a DELIVERY the order of
   answers is therefore exactly today's (debt first, then `STORE_NOT_FOUND`,
   `STORE_CLOSED`); only two reads happen earlier. A test pins both orders (13.1).
7. `STORE_ORDER_OPEN` (line 623): when the open order is a pickup
   (`open.fulfillment === 'pickup'`) the text is
   `'لديك طلب مفتوح من هذا المتجر بانتظار استلامك. إن نسيت شيئاً فاكتبه للمتجر في محادثة الطلب، ويمكنك الطلب من جديد بعد استلامه.'`;
   otherwise the text of today.
8. The customer's place (line 652, `LOCATION_REQUIRED_PLACE`): it exists to choose
   drivers. For a pickup the block becomes: if a valid `governorate`+`area` was sent,
   save it as today; if not, do NOT refuse (skip). Delivery: unchanged.
9. `StoreOrder.create`: add `fulfillment: pickup ? 'pickup' : 'delivery'`,
   `location` and `dropoff: pickup ? null : (dropoff || null)` as computed above.
10. Store notification (`store_new_order`, line 700), title for a pickup:
    `cart ? \`طلب جديد من قائمتك • استلام من المحل • ${priceText(cart.total)} ₪\` : 'طلب جديد • استلام من المحل'`.
    Body unchanged.

The `requestId` replay (lines 591–594 and the `11000` catch) is unchanged: the same
`requestId` returns the order first made, whatever `fulfillment` says now.

Response `201 { order }`: the customer view of 3.2.

### 3.2 `storeOrderView` additions (`BE/routes/storeOrders.js:56`)

Signature gains `legacyStoreApp = false`. Added to the returned object, for both
sides, right after `orderStatus`:

```js
fulfillment: storePickup.isPickup(storeOrder) ? 'pickup' : 'delivery',
// «استلام من المحل»: where it stands; null for a delivery.
pickup: storePickup.isPickup(storeOrder) ? storePickup.pickupView(storeOrder) : null,
```

`pickupView(so)` returns:

```jsonc
{
  "stage": "waiting_customer",          // null | "waiting_customer" | "handed_over" | "no_show"
  "readyAt": "2026-12-22T10:00:00.000Z",        // or null
  "handedOverAt": null,
  "noShowAt": null,
  // From when the store may press «الزبون ما إجا»; only while stage is
  // "waiting_customer", else null.
  "noShowAllowedAt": "2026-12-22T11:00:00.000Z",
  // What the customer pays the store at the counter: goods + insurance +
  // debt part; null until the store wrote its price.
  "collectTotal": 31.5
}
```

`collectTotal = round2(goodsPrice + insuranceFee + debtCharge)`. The parts are the
existing top-level fields `goodsPrice`, `insuranceFee`, `debtCharge`, which the store
view already receives (lines 91, 99, 100): that is "the debt shown to the store".

Other view rules:

- `delivery`: `storeHandover.deliveryStage()` returns `null` for a pickup (section 6),
  so `delivery` is `null`: no stage, no `handoverCode`, no `returnCode`.
  One exception, the old-store-app shim: when `legacyStoreApp && forStore` and
  `pickupStage === 'handed_over'`, send
  `delivery: { stage: 'delivered', pickedUpAt: handedOverAt, deliveredAt, cancelledAt: null, noDriverAlertAt: null, returnStartedAt: null, returnedAt: null, returnRefusedAt: null, handoverCode: null, returnCode: null, cancelReason: '' }`
  so an old store app shows «تم التوصيل» in its past tab instead of «أُرسل للسائقين».
- `orderId`, `orderStatus`: `null` for a pickup (already null-safe).
- `location`: `'استلام من المحل'` for a pickup (stored value).
- `store` (customer side): for a pickup add `location: { lat, lng }` of the store, so
  the customer can open the map. `withStores` (line 181) adds `location` to its
  `Store.find(...).select(...)`. Not added for deliveries.
- `canRate`: section 6 (`storeRatings`).
- The store still does not get the customer's phone (as today; the chat stays open
  for a waiting pickup, section 6). **OWNER TO CONFIRM** (section 15).

`withCustomers(rows, { legacyStoreApp = false } = {})` passes the flag through.
`withStores` is unchanged apart from the `select`.

### 3.3 `GET /api/store-orders/store` (store list)

New query parameter `pickup=1` (capability flag, section 2.3) and new tab value
`pickup`.

```js
const withDriver = storeHandover.withDriverFilter();   // now excludes pickups
const pickupOpen = storePickup.openPickupFilter();
const filter = {
  new: { status: { $in: ['pending', 'priced'] } },
  preparing: { status: 'preparing' },
  with_driver: withDriver,
  pickup: pickupOpen,
  past: { status: { $in: ['ready', 'refused', 'cancelled', 'expired'] }, $nor: [withDriver, pickupOpen] },
}[tab];
if (!filter) return 400 INVALID_TAB;            // unchanged
await storePickup.noteStoreApp(req);
const legacyStoreApp = req.query.pickup !== '1';
```

- `counts` gains `pickup: await StoreOrder.countDocuments({ storeUserId, ...pickupOpen })`
  (add it to the existing `Promise.all`). All other keys unchanged.
- `orders: await withCustomers(rows, { legacyStoreApp })`.
- Today/month figures: unchanged. A handed-over pickup counts (status `ready`), a
  no-show does not (status `cancelled`).
- A pickup in `pending`/`priced`/`preparing` is in the `new`/`preparing` tabs for every
  app, as any order.

### 3.4 `PUT /api/store-orders/store/:id/ready`

New optional body `{ "pickup": true }`: "this app knows pickup orders" (same idea as
`{ codes: true }` on `/returned`). The route:

```js
const pickupApp = req.body?.pickup === true;
// A «جاهز» from a build that does not send the flag: an old app is in use
// on this phone (section 2.3). For any order, before anything else.
if (!pickupApp) await storePickup.noteStoreApp(req, { capable: false });
const result = await storeOrders.markStoreOrderReady({ io, storeUserId: req.userId, storeOrderId: req.params.id, pickupApp });
if (result?.pickupAppRequired) {
  // The team is told, once per order: this pickup cannot be finished on that phone.
  await storePickupFlow.alertPickupOnOldApp(req.params.id);
  return res.status(409).json({ error: '…', code: 'PICKUP_APP_UPDATE_REQUIRED' });   // text below
}
```

`markStoreOrderReady({ io, storeUserId, storeOrderId, pickupApp = false })`
(`BE/services/storeOrders.js:649`): after the existing `current` load and the
`priceChangePending` check, add the pickup branch and leave everything after it
untouched:

```js
if (current.fulfillment === 'pickup') {
  // An app from before «استلام من المحل» would say "sent to the drivers".
  if (!pickupApp) return { pickupAppRequired: true };
  const readyAt = new Date();
  const updated = await StoreOrder.findOneAndUpdate(
    { _id: current._id, storeUserId, status: 'preparing', fulfillment: 'pickup',
      goodsPrice: current.goodsPrice, ...noPendingPriceChange(readyAt) },
    { $set: { status: 'ready', readyAt, pendingGoodsPrice: null, pendingPriceNote: '', pendingPriceAt: null } },
    { returnDocument: 'after' },
  ).lean();
  if (!updated) return null;
  const store = await Store.findById(updated.storeId).select('name').lean();
  emitChanged(io, updated);
  notify(io, {
    userId: updated.customerId,
    storeOrder: updated,                 // orderId: the store order's id
    type: 'store_pickup_ready',
    title: 'طلبك جاهز للاستلام',
    body: pickupReadyBody(updated, store?.name || 'المتجر'),
  });
  return { storeOrder: updated, order: null };
}
```

`pickupReadyBody` (private helper in the same file):
`` `طلبك من ${name} جاهز. استلمه من المحل وادفع للمتجر ${total} ₪ (ثمن البضاعة ${goods} ₪${fee > 0 ? ` + تأمين ${fee} ₪` : ''}${debt > 0 ? ` + دين تأمين سابق ${debt} ₪` : ''}).`.slice(0, 300) ``
with `priceText()` for every amount.

No transaction, no `Order.create`, no `newHandoverCode()`, no
`recordActivity('order_created')`, no `announceOrderToDrivers`. `orderId` and
`handoverCode` stay `null` (schema defaults).

Route answers: `result?.pickupAppRequired` →

```json
409 { "error": "هذا الطلب «استلام من المحل»: الزبون سيأتي لاستلامه بنفسه. حدّث التطبيق لآخر نسخة لتكمله.", "code": "PICKUP_APP_UPDATE_REQUIRED" }
```

Everything else as today (`PRICE_CHANGE_PENDING`, `answerMissing`, `200 { order }`).

`alertPickupOnOldApp` (exported by `storePickupFlow.js`, 5.2), so that a pickup stuck
on an old phone is never silent:

```js
/** A pickup the store tried to make ready from an old app: the team is told, once per order. Never throws. */
async function alertPickupOnOldApp(storeOrderId, { now = new Date() } = {}) {
  try {
    const first = await StoreOrder.updateOne(
      { _id: storeOrderId, fulfillment: 'pickup', status: 'preparing', pickupOldAppAlertAt: null },
      { $set: { pickupOldAppAlertAt: now } },
    );
    if (first.modifiedCount === 1) alertAdmins('store-pickup-old-app');
  } catch (error) {
    console.error('Pickup old-app alert failed:', error.message);
  }
}
```

What happens to that order: it stays `preparing` (nothing was booked wrongly, no
driver was told). The same press also put that phone in the store's old-phones list
(2.3), so no further pickup is offered at the store. The dashboard's store-orders
row carries a warning (`oldAppBlockedAt`, 11.2/11.3) and keeps its «إلغاء الطلب»
button. The order ends in one of the existing ways: the store updates the app and
presses «جاهز للاستلام»; the store cancels it with a reason from the old app
(`storeCancelStoreOrder`, unchanged); or the team cancels it.

### 3.5 `PUT /api/store-orders/store/:id/picked-up` (new, store)

No body. Calls `storePickupFlow.handOverPickup({ io, storeUserId: req.userId, storeOrderId: req.params.id })`.

- `200 { order }` (store view; `pickup.stage === 'handed_over'`).
- `null` → `answerMissing` → `404 STORE_ORDER_NOT_FOUND` or
  `409 STORE_ORDER_STATE_CHANGED` (already handed over, no-show, cancelled, not a
  pickup, not ready). The app reloads.
- No code from the customer (owner decision 1).

### 3.6 `PUT /api/store-orders/store/:id/no-show` (new, store)

No body. Calls `storePickupFlow.pickupNoShow({ io, storeUserId, storeOrderId })`.

- Too early (server clock): 
  ```json
  409 { "error": "يمكنك الضغط على «الزبون ما إجا» بعد ساعة من جاهزية الطلب.", "code": "PICKUP_NO_SHOW_TOO_EARLY", "allowedAt": "2026-12-22T11:00:00.000Z" }
  ```
- `200 { order }`: `status: 'cancelled'`, `cancelledBy: 'store'`,
  `cancelReason: 'الزبون لم يحضر لاستلام الطلب'`, `pickup.stage: 'no_show'`.
- `null` → `answerMissing`.

Both new routes: `requireRole('store')`, same `try/catch` + `sendInternalServerError`
shape as `/store/:id/ready`. Declare them next to it.

### 3.7 Customer cancel rules for a pickup order

`PUT /:id/cancel` and `cancelStoreOrder` are unchanged.

| Status | Customer may cancel? | Why |
|---|---|---|
| `pending`, `priced` | yes, as today | nothing is prepared, no money is booked. |
| `preparing` | no (only through the store's price-change flow, as today) | same rule as a delivery: after agreeing «لا يمكن إلغاء الطلب»; the commission and insurance are booked and the store is working on it. |
| `ready`, waiting for the customer | no | the goods are prepared. The customer app has no cancel for a store order after ready today either (`my_orders_screen.dart` hides it). He writes to the store in the chat (kept open, section 6); the store presses «الزبون ما إجا» once the hour has passed, or the team cancels from the dashboard at any time. |
| handed over / no-show / cancelled | no | closed. |

### 3.8 Admin cancel (`POST /admin/stores/orders/:id/cancel`, `BE/routes/adminStores.js:681`)

`adminCancelStoreOrder` is unchanged (pending/priced/preparing, for both kinds). The
route falls through to the pickup case:

```js
const args = { io: req.app.get('io'), storeOrderId: req.params.id, reason };
const updated = await adminCancelStoreOrder(args) || await cancelReadyPickupByAdmin(args);
```

`cancelReadyPickupByAdmin` (section 5.4) cancels an open pickup: same money effect as
a no-show, `cancelledBy: 'admin'`, the team's reason, no `noShowAt`. Both sides get
the same two notifications `adminCancelStoreOrder` sends
(`store_order_cancelled_customer` «ألغت إدارة سويفورا طلبك من المتجر», `store_order_cancelled`
«ألغت إدارة سويفورا طلباً لديك», body `السبب: …`).
A handed-over pickup cannot be cancelled (409 with the existing text
«الطلب لم يعد لدى المتجر، فلا يمكن إلغاؤه من هنا.»).
Same permission and staff-log rule as today (`stores.cancelOrder`).

### 3.9 Other customer endpoints

- `GET /` (line 715): rank an open pickup with the active ones:
  `const rank = (row) => (row.status in active || (row.status === 'ready' && row.fulfillment === 'pickup' && !row.deliveryClosedAt) ? 0 : 1);`
- `GET /:id`, `PUT /:id/agree`, price-change routes, `PUT /:id/content`: unchanged.
- `POST /:id/rating`: unchanged route; rule in section 6.

### 3.10 Store-order chat payload (`BE/services/storeOrderChat.js`)

`GET` of a store order's chat (`listMessages`, line 59; the route
`BE/routes/storeOrderChat.js:43` sends its result as is) gains one field beside
`open` / `status`:

```js
// «استلام من المحل»: the chat's own notes differ (no driver, open until handed over).
fulfillment: order.fulfillment === 'pickup' ? 'pickup' : 'delivery',
```

`conversationFor` (line 34) selects `fulfillment` and `deliveryClosedAt` too (S17).
The chat screen is opened from four places that know only the order id (the order
page, the store's card, the store page's "open order" dialog, a tap on a chat push),
so the fulfilment must come with the chat itself, not from the caller. An old app
ignores the field; a new app reads a missing field (old server) as a delivery.

---

## 4. State machine of a pickup order

`fulfillment` is fixed at creation and never changes.

| # | State (status · stage) | How it is entered | Customer can | Store can | Team can | Notifications fired on entry | Customer app shows | New store app shows |
|---|---|---|---|---|---|---|---|---|
| 1 | `pending` | `POST /` with `fulfillment:'pickup'` | cancel, edit content | price / confirm / refuse / edit lines | cancel | store: `store_new_order` («طلب جديد • استلام من المحل») | "sent to the store" (as today) + «استلام من المحل» | tab «جديدة», badge «الزبون جاي يستلم» |
| 2 | `priced` | store priced (or edited a cart) | agree, cancel | change price | cancel | customer: `store_order_priced` (unchanged) | price to agree to | tab «جديدة», "waiting for the customer" |
| 3 | `preparing` | customer agreed / store confirmed a cart straight | answer a price change | «جاهز للاستلام», change price, cancel with a reason | cancel | store: `store_order_agreed`; or customer: `store_order_confirmed` (unchanged). Commission + store insurance line + customer pending fee are booked here, exactly as a delivery. | "the store is preparing it; we tell you when to come" | tab «قيد التحضير» |
| 4 | `ready` · `waiting_customer` | store pressed ready (3.4) | chat; nothing else | «تم التسليم» always; «الزبون ما إجا» from `readyAt + 1 h`; chat | cancel | customer: `store_pickup_ready` «طلبك جاهز للاستلام». After 1 h, once: store `store_pickup_waiting` (section 8). | «طلبك جاهز للاستلام», what to pay, store place + map button; no offers button | tab «استلام من المحل», goods / insurance / debt / total, the two buttons |
| 5 | `ready` · `handed_over` | `PUT /store/:id/picked-up` | rate the store | — | — | customer: `store_pickup_done` «تم تسليم طلبك» | «تم تسليم طلبك», rating | tab «السابقة», «سلّمته للزبون» |
| 6 | `cancelled` · `no_show` | `PUT /store/:id/no-show` (≥ 1 h) | — (order again) | — | — | customer: `store_pickup_no_show` «أُلغي طلبك لأنك لم تستلمه» | «أُلغي الطلب لأنك لم تستلمه» (no «اطلب من متجر ثاني» button) | tab «السابقة», «الزبون ما إجا» |
| 7 | `cancelled` (by `admin`) | team cancel of state 4, or automatic close after 24 h (section 8) | — | — | — | both: as an admin cancel; automatic close has its own texts | "Swifora cancelled this order" + reason (existing texts) | tab «السابقة», «ألغته الإدارة» + reason |
| 8 | `refused` / `cancelled` / `expired` from 1–3 | exactly as a delivery | | | | unchanged | unchanged | unchanged |

Notification texts (type → who, title, body). `orderId` of every one is the
StoreOrder id (`notify()` default):

| Type | To | Title | Body |
|---|---|---|---|
| `store_pickup_ready` | customer | `طلبك جاهز للاستلام` | `pickupReadyBody` (3.4) |
| `store_pickup_done` | customer | `تم تسليم طلبك` | `` `استلمت طلبك من ${storeName}. شكراً لك، ويمكنك تقييم المتجر.` `` |
| `store_pickup_no_show` | customer | `أُلغي طلبك لأنك لم تستلمه` | `` `انتظرك ${storeName} أكثر من ساعة بعد جاهزية الطلب ولم تحضر لاستلامه، فأُلغي.` `` |
| `store_pickup_waiting` | store | `الزبون لم يستلم طلبه بعد` | `مرّت ساعة على جاهزية طلب استلام من المحل. إن استلمه الزبون اضغط «تم التسليم»، وإن لم يأتِ اضغط «الزبون ما إجا».` |
| `store_order_cancelled_customer` (existing), automatic close | customer | `` `أُغلق طلبك من ${storeName}` `` | `لم يؤكّد المتجر تسليم الطلب خلال 24 ساعة فأُغلق. إن كنت استلمته أو دفعت شيئاً فتواصل مع الدعم.` |
| `store_order_cancelled` (existing), automatic close | store | `أُغلق طلب استلام لم تؤكّد تسليمه` | `مرّت 24 ساعة على جاهزية الطلب بدون «تم التسليم» أو «الزبون ما إجا»، فأُغلق ولم تُحسب عمولته. إن كنت سلّمته للزبون فتواصل مع الدعم.` |

Never send `store_order_ready` for a pickup: old and new customer apps open the
delivery offers page for it.

Every transition calls `storeOrders.emitChanged(io, updated)` (socket
`store_orders_changed` to both sides).

---

## 5. Money

### 5.1 What exists when the store presses a button

Booked at agree time, unchanged for a pickup (`agreeToStoreOrder`,
`storeCart.confirmCartOrder`):

- `StoreBillingEntry { kind: 'commission', storeOrderId }` (none in the free month or
  on a non-commission plan);
- `StoreBillingEntry { kind: 'insurance', storeOrderId, amount: insuranceFee }` (the
  store owes the platform the fee it will collect);
- `InsuranceEntry { storeOrderId, kind: 'fee', source: 'store', role: 'customer', state: 'pending' }`;
- `StoreOrder.debtCharge`: the debt part the customer agreed to pay (no ledger line yet).

At the counter the customer pays the store `goodsPrice + insuranceFee + debtCharge`.

### 5.2 New file `BE/services/storePickupFlow.js`

Requires `StoreOrder`, `Store`, `./transaction` (`executeTransaction`),
`./storeOrders` (`emitChanged`, `notify`), `./insurance`
(`settlePickedUpStoreOrder`, `voidStoreOrderFee`), `./storeBilling`
(`voidStoreCommission`, `ordersWithOwedLines`), `./storePickup`, `./adminAlerts`
(`alertAdmins`, required late inside the functions that use it, as
`storeHandover.js:462` does).
Exports: `handOverPickup`, `pickupNoShow`, `cancelReadyPickupByAdmin`,
`alertPickupOnOldApp` (3.4), `runPickupSweep`.
Nothing else may `require` this file except `routes/storeOrders.js`,
`routes/adminStores.js` and `index.js` (no cycles).

### 5.3 Settle on «تم التسليم»

```js
async function handOverPickup({ io, storeUserId, storeOrderId, now = new Date() }) {
  const storeOrder = await executeTransaction({
    startSession: () => StoreOrder.startSession(),
    work: async (session) => {
      // The claim: one conditional update. A second tap, or «الزبون ما إجا»
      // at the same moment, finds deliveryClosedAt set and gets null.
      const updated = await StoreOrder.findOneAndUpdate(
        { _id: storeOrderId, storeUserId, ...openPickupFilter() },
        { $set: { handedOverAt: now, deliveredAt: now, deliveryClosedAt: now } },
        { returnDocument: 'after', session },
      ).lean();
      if (!updated) return null;
      await settlePickedUpStoreOrder(updated, { session, now });
      return updated;
    },
  });
  if (!storeOrder) return null;
  emitChanged(io, storeOrder);
  const storeName = await storeNameOf(storeOrder.storeId);
  notify(io, { userId: storeOrder.customerId, storeOrder, type: 'store_pickup_done', title: 'تم تسليم طلبك', body: ... });
  return storeOrder;
}
```

Rule for every function of this file: once the transaction has committed, nothing may
throw before `emitChanged` and `notify` ran (the order is closed; a 500 here would
leave both apps showing the old state and the customer untold, and a second press
gets 409). So `emitChanged` comes first, and the store's name for the notification
text comes from a private helper that cannot throw:

```js
const storeNameOf = async (storeId) => {
  try {
    return (await Store.findById(storeId).select('name').lean())?.name || 'المتجر';
  } catch (_) {
    return 'المتجر';
  }
};
```

`now` is taken once, outside the transaction, so a retried transaction
(`withTransaction` retries transient write conflicts) writes the same values.

New function in `BE/services/insurance.js`, next to `settleCompletedOrder`
(exported):

```js
/**
 * A pickup order the store handed to the customer («تم التسليم»), once: the
 * customer's fee becomes credit, the debt part the store took in cash is paid
 * off the customer's debt and owed by the store, and that money goes to the
 * customer's debts first. Inside the transaction that closed the store order
 * (storePickupFlow.handOverPickup): that conditional update is the claim.
 */
async function settlePickedUpStoreOrder(storeOrder, { session = null, now = new Date() } = {}) {
  const fees = await InsuranceEntry.find({
    kind: 'fee', state: 'pending', storeOrderId: storeOrder._id, source: 'store',
  }).session(session).lean();
  if (fees.length > 0) {
    await InsuranceEntry.updateMany(
      { _id: { $in: fees.map((fee) => fee._id) } },
      { $set: { state: 'settled', settledAt: now } },
      { session },
    );
  }
  const feeCredit = round2(fees.reduce((sum, fee) => sum + fee.amount, 0));
  const charge = round2(storeOrder.debtCharge);
  if (charge > 0) {
    await StoreBillingEntry.create([{
      storeId: storeOrder.storeId,
      kind: 'insurance_debt',
      amount: charge,
      at: now,
      // Kept: the unique index needs it. No goodsPrice: it is not a sale line
      // (the app and the invoice print a line's goodsPrice when it has one).
      storeOrderId: storeOrder._id,
      note: `دين تأمين على الزبون قبضه المتجر مع طلب الاستلام #${shortId(storeOrder._id)}`,
    }], { session });
    await InsuranceEntry.create([{
      accountId: storeOrder.customerId,
      role: 'customer',
      kind: 'debt_payment',
      amount: charge,
      storeOrderId: storeOrder._id,
      note: `دفعة من دين التأمين مع طلب المتجر #${shortId(storeOrder._id)} (استلام من المحل)`,
      at: now,
      settledAt: now,
    }], { session });
  }
  const credit = round2(feeCredit + charge);
  if (credit > 0) await payDebts(storeOrder.customerId, credit, { session, now, orderId: storeOrder._id });
  return { feeCredit, charge };
}
```

Invariants (each is a test, section 13):

1. **Idempotent**: the only claim is the StoreOrder update on `deliveryClosedAt: null`
   inside the same transaction as every ledger write. A second call, a retry, or a
   race with no-show writes nothing. The unique index on `insurance_debt` is a second
   wall.
2. **Transactional**: every write takes `{ session }`; `create` uses the array form.
   A failure rolls the StoreOrder back to open, so the store can press again.
3. **No double store fee**: the settle does NOT book `insuranceFee` on the store. The
   store owes it since agree time (`kind: 'insurance'`). Only `debtCharge` is new.
4. **Customer wallet (decision 3)**: the fee line goes `pending → settled` here and
   nowhere else, so the customer's credit appears exactly when the store presses
   «تم التسليم». It tolerates a missing fee line (`bookStoreInsurance` never throws).
5. **Debt (decision 5)**: `debt_payment +charge` clears it from the customer;
   `insurance_debt +charge` books it on the store as owed to the platform;
   `payDebts` hands `feeCredit + charge` to those the debt harmed (off what they owe
   the platform), exactly as `settleCompletedOrder` does. If the harmed party is this
   same store, its `adjustment -share` and the `insurance_debt +charge` net out.
6. **No driver money**: `User.insuranceDue` is never touched; no `collected` line is
   written (a store's fee is not written as `collected` today either, so one for the
   debt alone would make the store wallet's «قبضه للمنصة» figure half-true).
7. **Free month**: `insurance_debt` is booked also in the free month (it is the
   customer's money, not a fee), like the `insurance` line.
8. **No cap**, as for deliveries: `charge` is not capped to the debt left at that
   moment (if the team struck the debt off meanwhile, the payment becomes credit).
   The store physically took the money. Pre-existing behaviour, kept.
9. **Final**: a handed-over pickup has no return, no undo, no later void. The team
   corrects mistakes by hand with the existing adjustment tools.

What the store owes picks the new line up by itself: `balanceOf` (sum of non-voided
lines), grace/freeze, payment codes, `issueStoreInvoice` (all non-voided,
non-invoiced, non-payment lines), the dashboard's money-due list.
`commissionMonthExport` counts only commission/subscription lines, so the debt is
rightly not platform income.

### 5.4 Void on no-show / admin cancel / automatic close

New function in `BE/services/insurance.js` (exported):

```js
/** The customer's held fee of a store order that was not sold: voided now. */
async function voidStoreOrderFee(storeOrderId, { session = null, now = new Date() } = {}) {
  const result = await InsuranceEntry.updateMany(
    { storeOrderId, kind: 'fee', source: 'store', state: 'pending' },
    { $set: { state: 'voided', settledAt: now } },
    { session },
  );
  return result.modifiedCount;
}
```

Private helper in `storePickupFlow.js`, the single path that ends an open pickup as
not sold:

```js
async function closePickupUnsold({ match, by, reason, noShow = false, voidReason, now = new Date() }) {
  const updated = await executeTransaction({
    startSession: () => StoreOrder.startSession(),
    work: async (session) => {
      const row = await StoreOrder.findOneAndUpdate(
        { ...match, ...openPickupFilter() },
        { $set: {
          status: 'cancelled', cancelledAt: now, cancelledBy: by, cancelReason: reason,
          deliveryClosedAt: now, ...(noShow ? { noShowAt: now } : {}),
        } },
        { returnDocument: 'after', session },
      ).lean();
      if (!row) return null;
      await voidStoreOrderFee(row._id, { session, now });
      return row;
    },
  });
  // As endStoreOrder does: after the commit. Voids the commission AND the
  // store's insurance line (or credits them back when an invoice already
  // settled them). It must not stop the caller: the order IS closed, so the
  // sockets and the customer's notification still have to go. What did not
  // get voided here is voided by the sweep's repair step (section 8, step 0).
  if (updated && updated.agreedAt) {
    try {
      await voidStoreCommission(updated._id, voidReason, { now });
    } catch (error) {
      console.error('Pickup store void failed:', error.message);
    }
  }
  return updated;
}
```

Why the `try/catch` and the repair step: `voidStoreCommission` is not fully "never
throws". Its first check (`StoreOrder.exists(...)`, `BE/services/storeBilling.js:444`)
runs outside its `try`, and what fails inside its `try` is only logged. And the void
runs after the commit, so a process restart between the two leaves a cancelled
pickup whose commission and insurance line the store would owe for ever (the order
can never be closed again: it is no longer an open pickup). So the outcome is never
taken on trust: the sweep looks at the ledger itself.

New helper in `BE/services/storeBilling.js` (exported), the only place that knows
what "still owed" means for these lines:

```js
/**
 * Which of [storeOrderIds] still have a commission or an insurance line the
 * store owes: not voided, and not given back after an invoice. Two queries,
 * each on one kind, so each uses that kind's partial index.
 */
async function ordersWithOwedLines(storeOrderIds) {
  if (!storeOrderIds.length) return [];
  const owed = { storeOrderId: { $in: storeOrderIds }, voidedAt: null, creditedAt: null };
  const [commission, insurance] = await Promise.all([
    StoreBillingEntry.distinct('storeOrderId', { ...owed, kind: 'commission' }),
    StoreBillingEntry.distinct('storeOrderId', { ...owed, kind: 'insurance' }),
  ]);
  return [...new Set([...commission, ...insurance].map(String))];
}
```

The void reason of a closed pickup is read back from the order itself (private
helper in `storePickupFlow.js`, used by the repair step):

```js
const voidReasonOf = (row) => {
  if (row.noShowAt) return 'pickup_no_show';
  return row.cancelReason === PICKUP_AUTO_CLOSE_REASON ? 'pickup_unconfirmed' : 'admin_cancelled';
};
```

Callers:

| Function | `match` | `by` | `reason` | `noShow` | `voidReason` |
|---|---|---|---|---|---|
| `pickupNoShow` | `{ _id, storeUserId, readyAt: { $lte: new Date(now - PICKUP_NO_SHOW_MS) } }` | `'store'` | `PICKUP_NO_SHOW_REASON` | `true` | `'pickup_no_show'` |
| `cancelReadyPickupByAdmin` | `{ _id }` | `'admin'` | the team's text | `false` | `'admin_cancelled'` |
| `runPickupSweep` (auto close) | `{ _id, readyAt: { $lte: new Date(now - autoCloseMs) } }` (section 8) | `'admin'` | `PICKUP_AUTO_CLOSE_REASON` | `false` | `'pickup_unconfirmed'` |

`pickupNoShow({ io, storeUserId, storeOrderId, now = new Date() })`:

```js
const current = await StoreOrder.findOne({ _id: storeOrderId, storeUserId, ...openPickupFilter() })
  .select('readyAt').lean();
if (!current) return null;
const allowedAt = noShowAllowedAt(current);
if (!allowedAt || allowedAt > now) return { tooEarly: true, allowedAt };
const updated = await closePickupUnsold({ ...row of the table });
if (!updated) return null;
emitChanged(io, updated);
notify(io, { userId: updated.customerId, storeOrder: updated, type: 'store_pickup_no_show', ... });
return updated;
```

The 1-hour rule is enforced twice on the server: the early answer above, and
`readyAt: { $lte }` inside the conditional update itself (so it cannot be raced).

Effects of a void, per decision 4:

- commission line: voided, or credited back if already invoiced (`voidStoreCommission`);
- store insurance line: same (`voidStoreInsurance`, called by `voidStoreCommission`);
- customer's held fee: `pending → voided`, in the transaction;
- debt: nothing is written. `debtCharge` stops being reserved because the order is no
  longer an open pickup (5.5), so the debt stays on the customer in full;
- no `insurance_debt` line exists (it is only written at «تم التسليم»).

`voidStoreCommission`'s early return (goods kept by a driver / `returnRefusedAt`) can
never apply to a pickup: there is no delivery order and no return. It is idempotent
(its updates filter on `voidedAt: null` / `creditedAt: null`), so the repair step may
call it again safely.

Known limit, pre-existing and shared with deliveries (not changed here): for a line
already paid on an invoice, `voidStoreCommission` / `voidStoreInsurance` first mark it
`creditedAt` and then write the credit line; a failure between those two is not
repaired by anything.

### 5.5 Reserved debt — `debtLeftForNewOrders` (`BE/services/insurance.js:454`)

Today a debt part is reserved by live Orders and by StoreOrders in
pending/priced/preparing; a delivery moves it to its Order at ready. A pickup keeps it
on a `ready` StoreOrder, which nothing counts: the customer would be asked for the
same debt again, and at settle the payment would exceed the debt. Change the
StoreOrder query to:

```js
StoreOrder.find({
  customerId,
  debtCharge: { $gt: 0 },
  $or: [
    { status: { $in: LIVE_STORE_ORDER_STATUSES } },
    { status: 'ready', fulfillment: 'pickup', deliveryClosedAt: null },
  ],
}).select('debtCharge').lean(),
```

### 5.6 `reconcilePending` (`BE/services/insurance.js:399`) — no code change

For a store fee it keeps the line while
`status === 'preparing' || (status === 'ready' && !returnedAt && (no delivery || delivery not cancelled/expired))`.

- waiting pickup (`ready`, no delivery): kept. Correct.
- handed over: the line is already `settled`, reconcile only reads `pending`.
- no-show / admin cancel / auto close: already `voided` in the transaction; if that
  ever failed, reconcile voids it (status `cancelled`). It is the safety net.

A test must pin this (section 13).

### 5.7 Every sweep and the pickup order

`BE/index.js:375` sweep, every 30 s:

| Step | Touches a pickup? |
|---|---|
| `expireStoreOrders` | pending/priced only: a pickup expires there exactly as a delivery. Never at `ready`. |
| `alertStoreOrdersWithoutDriver` | no: filter has `orderId: { $ne: null }`. |
| `alertUnansweredReturns` | no: needs `returnCode`. |
| `runStoreBillingSweep` | sees the `insurance_debt` line as any owed line. Intended. |
| free month notices, demo kits, order steps | no. |
| **new** `runPickupSweep` | section 8: repairs a store-side void that did not finish, reminds the store, closes after 24 h. |

`storeHandover.syncDeliveryStages` uses `withDriverFilter()`, which now excludes
pickups, so it can never void a pickup's commission.

### 5.8 Invoices and labels (`BE/services/storeBilling.js`)

- `entryDescription(row, { pickup = false } = {})` (line 813):
  - `insurance`: `pickup ? \`تأمين طلب #… (قبضته من الزبون للمنصة)\`` : the text of today;
  - new: `if (row.kind === 'insurance_debt') return \`دين تأمين على الزبون، طلب #${…slice(-8)} (قبضته من الزبون للمنصة)\`;`
    placed before the final `return 'دفعة'`.
- `issueStoreInvoice` (line 941): before mapping `lines`, load
  `pickupIds = new Set(ids of StoreOrder.find({ _id: { $in: line storeOrderIds }, fulfillment: 'pickup' }))`
  and call `entryDescription(row, { pickup: pickupIds.has(String(row.storeOrderId)) })`.
- The debt line appears in the invoice's «بنود الحساب» list with that description and
  is in the totals. The per-order table (goods / commission / VAT / insurance) is not
  changed and `StoreInvoice` gets no new field.
- `invoiceActivity` (line 870), which orders an invoice lists. `insurance_debt` is the
  first order line booked at a time other than the agreement. Today every line with a
  `storeOrderId` pulls its order into the invoice's orders table (`lineOrders`,
  line 872; the `$or` at line 877; `goodsTotal` sums every listed order, line 934).
  If the store paid in full between the agreement and «تم التسليم», the debt line
  would list the same order again on the next invoice with commission 0 and count its
  goods price a second time in the invoice's sales. The existing late lines avoid
  this by having `storeOrderId: null` (lines 474 and 523); the debt line cannot (its
  unique index needs the id), so the filter changes:
  ```js
  // Only the lines that ARE the order's sale bring it into the table. A debt
  // the store took in cash for the platform is a line, not a sale.
  const lineOrders = [...new Set(lines
    .filter((line) => line.storeOrderId && (line.kind === 'commission' || line.kind === 'insurance'))
    .map((line) => String(line.storeOrderId)))];
  ```
  The `byOrder` loop below it already adds up only `commission` and `insurance`
  lines; no change there.
- `invoiceActivity`, statuses: add `fulfillment deliveredAt` to both `.select(...)`;
  ```js
  const pickedUp = (row) => row.fulfillment === 'pickup' && Boolean(row.deliveredAt);
  const isDelivered = (row) => pickedUp(row) || Boolean(row.orderId && delivered.has(String(row.orderId)) && !row.returnedAt);
  ...
  if (row.returnedAt) statusKey = 'returned';
  else if (pickedUp(row)) statusKey = 'handed_over';
  else if (isDelivered(row)) statusKey = 'delivered';
  else if (row.status === 'ready' && row.fulfillment === 'pickup') statusKey = 'waiting_customer';
  ```
- `STORE_INVOICE_STATUS` (line 837): add `handed_over: 'استلمه الزبون من المحل'`,
  `waiting_customer: 'جاهز بانتظار الزبون'`. (Apps print the server's `status` text, so
  old apps get the right words.)
- `summary.delivered` counts handed-over pickups too (its label «طلبات توصّلت للزبون»
  stays).

---

## 6. Existing code that assumes "ready ⇒ a delivery Order exists"

Server (package A). "No change" rows were checked and are listed so nobody "fixes" them.

| # | Where | Today | Change |
|---|---|---|---|
| S1 | `BE/services/storeHandover.js:65` `deliveryStage` | `ready` with no Order → `'waiting_driver'` | first line after the status check: `if (storeOrder.fulfillment === 'pickup') return null;`. A pickup never has a delivery stage. |
| S2 | `storeHandover.js:84` `withDriverFilter` | matches an open pickup (`pickedUpAt: null, deliveryClosedAt: null`) | add `fulfillment: { $ne: 'pickup' }` at the top level of the returned filter. Feeds the «مع السائق» tab, its count and `syncDeliveryStages` (line 99). |
| S3 | `storeHandover.js:443` `alertStoreOrdersWithoutDriver` | has `orderId: { $ne: null }` | no change. |
| S4 | `BE/services/storeOrders.js:478` `openStoreOrderOf` | a ready row counts as open only if its Order is live; a pickup has none → the customer could place a second order and the store page shows the form | `.select('_id status orderId fulfillment')` and `if (row.status !== 'ready' || row.fulfillment === 'pickup') return row;`. (The filter already demands `deliveryClosedAt: null`.) Used by `POST /` and by `GET /api/stores/:id` (`openOrderId`). |
| S5 | `storeOrders.js:649` `markStoreOrderReady` | always makes an Order, a hand-over code, announces to drivers, sends `store_order_ready` | pickup branch of 3.4. |
| S6 | `storeOrders.js:445` `adminCancelStoreOrder` | pending/priced/preparing | no change; the route adds `cancelReadyPickupByAdmin` (3.8). |
| S7 | `BE/routes/storeOrders.js:56` `storeOrderView` | `delivery` built from the stage, `handoverCode` for `waiting_driver` | S1 makes `delivery` null; add `fulfillment`, `pickup`, store `location`, the legacy shim (3.2). |
| S8 | `routes/storeOrders.js:244` store tabs | `past` = ready & not with driver | new `pickup` tab, `past` excludes open pickups, `counts.pickup`, capability note (3.3). |
| S9 | `routes/storeOrders.js:545` `POST /` | location required, no fulfillment | 3.1. |
| S10 | `routes/storeOrders.js:715` `GET /` | active = pending/priced/preparing | rank open pickup as active (3.9). |
| S11 | `BE/services/insurance.js:454` `debtLeftForNewOrders` | ready StoreOrders not reserved | 5.5. |
| S12 | `insurance.js:399` `reconcilePending` | ready + no delivery = live | no change (5.6); test it. |
| S13 | `insurance.js:339` `settleCompletedOrder` | Order-based | no change; new sibling 5.3. |
| S14 | `BE/services/storeBilling.js:870` `invoiceActivity`, `:837`, `:813` | delivered = completed Order; ready label «مع السائق»; every line with a `storeOrderId` lists its order on the invoice | 5.8 (statuses, labels, and `lineOrders` only from `commission` / `insurance` lines). |
| S15 | `BE/services/storeDeletion.js:17` `activeStoreOrders` | counts pending/priced/preparing; `storeOrdersOutWithDriver` (line 22) would skip a pickup once S1 returns null | `countDocuments({ storeId: store._id, $or: [{ status: { $in: ACTIVE_STORE_ORDER } }, openPickupFilter()] })`. An open pickup blocks deleting the store with the existing `STORE_HAS_ACTIVE_ORDERS` message. `storeOrdersOutWithDriver`: no change. |
| S16 | `BE/services/accountDeletion.js:84`, `BE/routes/adminDeletionRequests.js:59` | `{ status: 'ready', deliveryClosedAt: null }` blocks the customer's deletion | no change: every pickup ending sets `deliveryClosedAt` or leaves `ready`. |
| S17 | `BE/services/storeOrderChat.js:22,34,41` | chat open only in pending/priced/preparing | `.select('customerId storeUserId status fulfillment deliveryClosedAt')` and `open: STORE_CHAT_OPEN_STATUSES.includes(order.status) \|\| (order.status === 'ready' && order.fulfillment === 'pickup' && !order.deliveryClosedAt)`. A waiting pickup has no driver chat, and the store has no phone number: this is the only channel before a no-show. `listMessages` (line 59) also returns `fulfillment` (3.10), so the chat screen picks its notes whoever opened it. |
| S18 | `BE/services/storeRatings.js:26` `canRateStoreOrder` | ready and stage not called off | first line: `if (storeOrder?.fulfillment === 'pickup') return storeOrder.status === 'ready' && Boolean(storeOrder.handedOverAt);`. In `rateStore` (line 79), when it refuses a pickup use the message `'يمكنك تقييم المتجر بعد أن تستلم طلبك.'` (same code `ORDER_NOT_RATEABLE`). |
| S19 | `BE/routes/adminStores.js:526` `storeOrderCounts` | `ready` labelled «أُرسلت للسائقين» | add `pickup: { $sum: { $cond: [{ $and: [{ $eq: ['$status', 'ready'] }, { $eq: ['$fulfillment', 'pickup'] }] }, 1, 0] } }`. |
| S20 | `adminStores.js:586` `GET /orders` | no fulfillment; `active` = with the store | section 11.2. |
| S21 | `adminStores.js:681` cancel | | 3.8. |
| S22 | `BE/routes/adminApi.js:663` order lookup | `select('status storeId customerId createdAt')` | add `fulfillment handedOverAt noShowAt` to the select and `fulfillment`, `pickupStage: storePickup.pickupStage(row)` to each `storeOrders` row. |
| S23 | `BE/routes/adminDeletedAccounts.js:120` | `select('createdAt status goodsPrice')` | same two fields added to select and row. |
| S24 | `BE/services/commissionMonthExport.js:257` `soldStoreOrdersPipeline` | sold = not cancelled and (`deliveryClosedAt: null` or `deliveredAt` set …) | no change: handed over sets `deliveredAt`; no-show is `cancelled`. |
| S25 | `BE/services/storeCart.js:337,370` month / sales figures | by `agreedAt`, `status != 'cancelled'`, `returnedAt: null` | no change. |
| S26 | `BE/services/storeBatch.js:74,158` | `orderId: { $ne: null }` | no change. |
| S27 | `BE/services/storeReturns.js:110,244,394`, `storeHandover.confirmGoodsReturned`, `checkPickupCode`, `storeDeliveryEvent` | start from an Order or need `returnStartedAt` / `returnCode` | unreachable for a pickup; no change. |
| S28 | `BE/services/storeContacts.js`, `BE/services/reportContext.js:59` | null-safe on `orderId` | no change. |
| S29 | `models/Notification.js` enum | | 1.5. |
| S30 | `models/AccountActivity.js` | `order_created` recorded at ready | nothing recorded for a pickup; no new activity type. |
| S31 | `BE/services/storeBilling.js:437` `voidStoreCommission` | called after the commit by its callers; its first check can throw, the rest only logs | no change to it. The pickup caller wraps it and the sweep repairs what it left (5.4, section 8 step 0); new helper `ordersWithOwedLines`. |
| S32 | `BE/routes/storeOrders.js:596–619` `POST /`, order of checks | debt refusal before the store is loaded | for a pickup the store and the availability are checked before the debt (3.1 step 5); a delivery keeps today's order. |
| S33 | `BE/routes/storeOrders.js:477` `PUT /store/:id/ready` | no capability flag | `{ pickup: true }`; a press without it notes the phone as old; a refused pickup alerts the team once (3.4). |
| S34 | `BE/routes/adminStores.js:1103` `GET /admin/stores/:id` | no app state | adds `pickupApp` (11.1); new `DELETE /admin/stores/:id/pickup-app/old-phones`. |

Dashboard (package C):

| # | Where | Change |
|---|---|---|
| D1 | `BE/public/js/main.js:11525` `STORE_ORDER_STATUS_LABELS.ready` = «جاهزة وأُرسلت للسائقين» | keep for deliveries; new `storeOrderStatusText(order)` (11.3) used wherever a row is known. |
| D2 | `main.js:11541` `STORE_ORDER_CANCELLABLE` | button also when `order.adminCancellable === true` (11.2). |
| D3 | `main.js:11552` stage labels | new `STORE_PICKUP_STAGE_LABELS`. |
| D4 | `main.js:11563` `storeOrderStatusBadge(status)` | takes the order (11.3). |
| D5 | `main.js:11568` `storeOrderCountsHtml` «أُرسلت للسائقين: ready» | `ready - pickup`, plus «استلام من المحل: n» when n > 0. |
| D6 | `main.js:11581` `loadStoreOrders` | filter, row block, counts (11.3). |
| D7 | `main.js:8568` chip «عند المتاجر هلأ», `:8592` popup | server's `active` now includes waiting pickups; the popup row uses `storeOrderStatusText(order)`. |
| D8 | `main.js:1903` global search, `:7006` deleted accounts | `storeOrderStatusText(order)` instead of the label map. |
| D9 | `BE/public/js/quick-access.js:198` `quickStoreOrderHtml` | pickup rows (11.4). |
| D10 | `BE/views/admin/index.ejs:856` | switch, filter, option text (11.1). |
| D11 | `main.js:11659` `STORE_BILLING_KIND_LABELS` | add `insurance_debt: 'دين تأمين على زبون (قبضه المتجر للمنصة)'`. |
| D12 | `main.js:11006` `renderStoreFile`, section `manage` | new field «استلام من المحل» and, when old phones are counted, the button «مسح الجوالات القديمة» (11.3). |
| D13 | `main.js:843` `ACTION_PERMISSIONS`, `:2681` the actions map, `BE/services/adminUiLabels.js:102` `ACTIONS` | new action `clearStoreOldPhones` in all three (11.3). |

Flutter (package B):

| # | Where | Change |
|---|---|---|
| F1 | `lib/services/store_order_service.dart:325` `isActive` | also a waiting pickup (9.1). |
| F2 | `lib/screens/store_order_screen.dart:34` `storeOrderChatOpen(status)` | new `storeOrderChatOpenFor(order)`; 4 call sites (9.3, 10.2). |
| F3 | `store_order_screen.dart:136` `customerStoreOrderStep` — ready text says "sent to the drivers… pay the driver"; preparing text says "goes to the drivers" | pickup texts (9.3). |
| F4 | `store_order_screen.dart:801` `_endedByStore` — a no-show has `cancelledBy: 'store'` and would show «اعتذر المتجر» + «اطلب من متجر ثاني» | exclude no-show (9.3). |
| F5 | `store_order_screen.dart:1027` debt card "pay it to the driver" | pickup text (9.3). |
| F6 | `store_order_screen.dart:1132` offers block (guarded by `orderId != null`) | explicit `&& !order.isPickup`, plus the pickup box (9.3). |
| F7 | `store_order_screen.dart:1206` «عنوان التوصيل» | pickup tile (9.3). |
| F8 | `lib/screens/store_order_form_screen.dart:706` `shop_order_how`, `:638` `store_cart_delivery_note`, `:728–752` address block | pickup variants (9.2). |
| F8b | `store_order_form_screen.dart:213` (`_needsPlace` guard), `:228–229` (governorate / area sent), `:753` (place fields) | the customer's place is asked and sent only for a delivery: `_needsPlace && !_pickup` in all three (9.2). |
| F8c | `store_order_form_screen.dart:88`, `:258`, `:270`, `:298–300` `_debtPayment` | agreed under one way's words, it must not be sent with the other way: cleared whenever the way changes (9.2). |
| F9 | `lib/widgets/insurance_debt_dialog.dart:87` `insurance_debt_how` "pay it to the driver" | pickup text (9.2). |
| F10 | `lib/services/notification_router.dart:51` `store_order_ready` opens the offers | never sent for a pickup; new types routed (9.5). |
| F11 | `lib/screens/store_orders_screen.dart:868` ready badge = `storeDeliveryStep(null)` → «أُرسل للسائقين» | pickup badge first (10.2). |
| F12 | `store_orders_screen.dart:360` `_ready` dialog/toast "sent to the drivers" | pickup texts, `{ pickup: true }` (10.2). |
| F13 | `store_orders_screen.dart:976` `insurance_store_note` "the driver pays you" | pickup collect box (10.2). |
| F14 | `store_orders_screen.dart:1032` hand-over code box | server sends no code; nothing to do. |
| F15 | `store_orders_screen.dart:447,453,779`, `store_order_service.dart:774`, test fakes | new `StoreOrderTab.pickup` in every exhaustive switch (10.1). |
| F16 | `lib/screens/store_billing_screen.dart:279` unknown kind → «دفعة» | cases for `insurance`, `insurance_debt` (10.5). |
| F17 | `lib/screens/order_chat_screen.dart:366` `store_chat_price_note` "the chat ends when the order is ready", `store_chat_closed` "after it is ready you chat with the driver" | pickup notes, chosen from the chat payload's `fulfillment` read at line 183 (9.3). The three other places that open this chat (`shop_store_screen.dart:1176`, `notification_router.dart:184`, `openStoreChat`) need no change. |
| F18 | `lib/screens/my_orders_screen.dart` | lists delivery Orders only: a pickup is not there (it is in «طلباتي من المتاجر»). No change; no crash. |

---

## 7. Store tabs and filters (new store app)

`enum StoreOrderTab { newOrders, preparing, withDriver, pickup, past }` (server values
`new`, `preparing`, `with_driver`, `pickup`, `past`).

| Order state | Tab | Count shown |
|---|---|---|
| pickup `pending` / `priced` | «جديدة» | `counts.pending` (as today) |
| pickup `preparing` | «قيد التحضير» | `counts.preparing` |
| pickup `ready` · waiting | «استلام من المحل» (new) | `counts.pickup` |
| pickup handed over | «السابقة» | — |
| pickup no-show / admin cancel / auto close | «السابقة» | — |
| any delivery | unchanged; never in the new tab | unchanged; `counts.withDriver` no longer can include a pickup |

The past tab keeps "latest 30, newest first". The pickup tab is sorted oldest first
like the other open tabs. The tab is always present (it explains itself when empty,
string `store_pickup_tab_empty`); the home tile appears only when `counts.pickup > 0`.

---

## 8. Timeouts and sweeps

`runPickupSweep({ io = null, now = new Date(), autoCloseMs = PICKUP_AUTO_CLOSE_MS } = {})`
in `storePickupFlow.js`, added to the sweep list in `BE/index.js` right after
`'store orders with no driver'`:

```js
['store pickups waiting', () => runPickupSweep({ io })],
```

`index.js` always calls it with `{ io }` only. `autoCloseMs` exists so that step 2 has
one switch (`0` = no automatic close) and a test can pass it; nothing else passes it.
The three steps run in this order; each is wrapped in its own `try/catch` that logs,
so a failure of one does not skip the others.

Step 0 — repair of a store-side void that did not finish (5.4). No money rule of its
own: it only finishes what «الزبون ما إجا» / the team's cancel / the automatic close
already decided.

```js
const closed = await StoreOrder.find({
  status: 'cancelled', fulfillment: 'pickup', agreedAt: { $ne: null },
  deliveryClosedAt: { $gte: new Date(now.getTime() - PICKUP_VOID_REPAIR_MS) },
}).select('_id noShowAt cancelReason').lean();   // no limit: the 48 h window bounds it
const owed = new Set(await ordersWithOwedLines(closed.map((row) => row._id)));
for (const row of closed) {
  if (!owed.has(String(row._id))) continue;
  try {
    await voidStoreCommission(row._id, voidReasonOf(row), { now });
  } catch (error) {
    console.error('Pickup store void repair failed:', error.message);
  }
}
```

- Only `closePickupUnsold` writes `status: 'cancelled'` together with
  `deliveryClosedAt` on a pickup, so the filter finds exactly the pickups it closed
  (a pickup cancelled in pending/priced/preparing has `deliveryClosedAt: null` and
  goes through `endStoreOrder` as a delivery does).
- Cost in the normal case: one query bounded inside the `pickup_sweep` index, and,
  only when a pickup was closed in the last 48 h, two indexed `distinct` queries that
  return nothing. `voidStoreCommission` runs only for an order that still has an owed
  line; it is idempotent, so a repeat is safe.
- It emits nothing and notifies nobody: both sides were told when the order closed.
  The store's balance simply becomes right (within 30 s of the failure in the usual
  case; 48 h is the bound, after which a still-owed line needs the team).

Step 1 — reminder to the store, once, when «الزبون ما إجا» becomes available:

```js
const due = await StoreOrder.find({
  ...openPickupFilter(), pickupReminderAt: null,
  readyAt: { $lte: new Date(now.getTime() - PICKUP_NO_SHOW_MS) },
}).select('_id').limit(100).lean();
for (const row of due) {
  const so = await StoreOrder.findOneAndUpdate(
    { _id: row._id, ...openPickupFilter(), pickupReminderAt: null },
    { $set: { pickupReminderAt: now } }, { returnDocument: 'after' }).lean();
  if (!so) continue;
  emitChanged(io, so);
  notify(io, { userId: so.storeUserId, storeOrder: so, type: 'store_pickup_waiting', ... });
}
```

No money moves. It answers "the store never presses anything" for the normal case:
most forgotten orders are handed-over ones nobody closed.

Step 2 — automatic close, **OWNER TO CONFIRM**:

Skipped entirely when `autoCloseMs` is not `> 0`. Otherwise a pickup still open
`autoCloseMs` (default `PICKUP_AUTO_CLOSE_MS`, 24 h) after `readyAt` is closed by the
server through the same path as «الزبون ما إجا» (`closePickupUnsold`, table in 5.4;
the sweep's `match` uses `autoCloseMs`):
`cancelledBy: 'admin'`, reason «لم يؤكّد المتجر تسليم الطلب خلال 24 ساعة», no
`noShowAt`. Then: both sides are told (texts in section 4), `emitChanged`, and
`alertAdmins('store-pickup-unconfirmed')` once per sweep run that closed anything.
Batch of 100 per run; each one is its own conditional update.

Why this option: it applies the owner's own decision-4 rule and nothing new. It books
no charge on anyone: commission and store insurance are voided, the customer's fee
is voided, the debt stays where it was. The other possible automatic rule (close it
as handed over) would book the customer's debt on the store and keep its commission
for goods that may never have left the shop; that could wrongly take money, so it is
rejected.

What it costs when the goods WERE handed over and the store only forgot to press:
the platform loses that commission, the customer does not get his +1 ₪ credit and a
debt part he paid in cash is not cleared. That is why both sides' messages say
"contact support" and the team is alerted: the team fixes the ledgers by hand
(existing store adjustment and insurance tools). Without any automatic close the
order would stay open for ever: the customer could not order from that store again
(`STORE_ORDER_OPEN`), neither account could be deleted, and the debt part would stay
reserved.

If the owner does not want an automatic close: set `PICKUP_AUTO_CLOSE_MS = 0`; step 2
then skips (the guard above, implemented now and tested). The reminder and the
dashboard's «إلغاء الطلب» on a waiting pickup then remain the only tools.

---

## 9. Customer app (package B)

### 9.1 `lib/services/store_order_service.dart`

```dart
/// «استلام من المحل»: where a pickup order stands once it is ready.
enum StorePickupStage { waitingCustomer, handedOver, noShow }
// 'waiting_customer' | 'handed_over' | 'no_show'; anything else -> null.
```

`StoreOrderItem` new fields (named, all with defaults, so every existing
`StoreOrderItem(...)` in tests still compiles):

| Field | From JSON | Default |
|---|---|---|
| `bool isPickup` | `json['fulfillment'] == 'pickup'` | `false` |
| `StorePickupStage? pickupStage` | `json['pickup']['stage']` | `null` |
| `DateTime? readyAt` | `_dateOf(json['readyAt'])` | `null` |
| `DateTime? handedOverAt`, `noShowAt`, `noShowAllowedAt` | `json['pickup'][...]` | `null` |
| `double? collectTotal` | `json['pickup']['collectTotal']` | `null` |
| `double? storeLat`, `storeLng` | `json['store']['location']['lat'/'lng']` | `null` |

Getters:

```dart
/// A pickup order that is ready and still waiting for the customer.
bool get waitingForCustomer =>
    isPickup && status == StoreOrderStatus.ready && pickupStage == StorePickupStage.waitingCustomer;

bool get isActive => /* today's three statuses */ || waitingForCustomer;

/// What the customer pays the store at the counter (a pickup).
double get pickupTotal => collectTotal ?? ((goodsPrice ?? 0) + insuranceFee + debtCharge);
```

`canCancel`, `canChangePrice`: unchanged.

Service methods:

- `place(...)` and `placeCart(...)`: new named parameter `String? fulfillment`, sent as
  `'fulfillment': ?fulfillment` (null-aware, like `'dropoff': ?dropoff`). The form
  passes `'pickup'` or `null`; `null` sends nothing, so an old server and the delivery
  path are byte-for-byte as today. `location` stays `required String`; a pickup passes `''`.
- `storeOrders(token, tab)`: add `'pickup': '1'` to `queryParameters`; tab switch gains
  `StoreOrderTab.pickup => 'pickup'`; `StoreOrderList` gains `final int pickup` (default
  0) parsed with `count('pickup')`.
- `ready(token, id)`: add `data: const {'pickup': true}`.
- New: `Future<StoreOrderItem> pickedUp(String token, String id)` →
  `PUT /store-orders/store/:id/picked-up`; `Future<StoreOrderItem> noShow(String token, String id)`
  → `PUT /store-orders/store/:id/no-show`. Same `_call` / `_one` / `_bearer` pattern as `ready`.

`lib/services/store_service.dart` — `ShopStore`: new `final bool pickup` (default
`false`), `fromJson`: `pickup: json['pickup'] == true`, and copy it in `withFavorite()`
(that method copies every field by hand).

### 9.2 Order form — `lib/screens/store_order_form_screen.dart`

State: `late bool _pickupOffered = widget.store.pickup;` and
`String _fulfillment = 'delivery';` (`'delivery' | 'pickup'`), `bool get _pickup => _pickupOffered && _fulfillment == 'pickup';`.

Layout, in `build()` after the items/description block and before the address block
(line 728):

1. Only when `_pickupOffered`: a label `store_pickup_choice_label` and a full-width
   `SegmentedButton<String>` with `key: Key('storeOrderFulfillment')`,
   `showSelectedIcon: false` (the pattern of `store_item_form_screen.dart:784`), two
   segments: `'delivery'` (icon `Icons.delivery_dining_outlined`, label
   `store_pickup_option_delivery`) and `'pickup'` (icon `Icons.storefront_outlined`,
   label `store_pickup_option_pickup`). Min height `AppSizes.minTouchTarget`.
   `onSelectionChanged: (value) => _setFulfillment(value.first)`, disabled while
   `_sending`.
   When `_pickupOffered` is false nothing is rendered and nothing is sent: the screen
   is exactly today's.
   ```dart
   /// The way changed: a debt part agreed to under the other way's words (pay
   /// the driver / pay the store) is asked for again with the right ones.
   void _setFulfillment(String value, {bool offered = true}) {
     if (value == _fulfillment && offered == _pickupOffered) return;
     setState(() {
       _pickupOffered = offered;
       _fulfillment = value;
       _debtPayment = null;
     });
   }
   ```
2. `if (!_pickup)` → today's address block unchanged (location field
   `Key('storeOrderLocation')` with its required validator, `DropoffPinCard`,
   `SavedDropoffPlacesBar`), followed by the place fields with today's condition:
   `if (_needsPlace && !_pickup) ..._placeFields(context)` (line 753). The customer's
   governorate and area exist to choose drivers; a pickup neither asks for them nor
   sends them (server: 3.1 step 8).
   `if (_pickup)` → an info box `Key('storeOrderPickupInfo')` (tone `AppTone.info`,
   icon `Icons.storefront_outlined`): text `store_pickup_form_info` with `{store}` =
   `widget.store.name`, the store's place line (`shopStorePlace(context, widget.store)`),
   and, when `widget.store.lat != null && widget.store.lng != null`,
   `DirectionsButton.toStore(destination: '$lat,$lng')`.
3. The phone field stays (label `contact_phone_label`, still required).
4. Texts: `shop_order_how` → `store_pickup_order_how` when `_pickup`;
   in `_cartSummary` `store_cart_delivery_note` → `store_pickup_cart_note` when `_pickup`.
   The insurance row and the total of the cart summary are unchanged.

`_send()` (read `final pickup = _pickup;` once at its top and use that local
everywhere below, so one send is one way from start to end):

- The places guard (line 213) becomes
  `if (_needsPlace && !pickup && _governorates.isEmpty)`: a pickup is never stopped
  by `profile_areas_failed`.
- `final location = pickup ? '' : _location.text.trim();`
  `final dropoff = pickup ? null : DropoffPinCard.toJson(_dropoff);`
  `final point = pickup ? null : _dropoff;` (so `SavedDropoffPlaces.remember` is skipped).
  `final governorate = _needsPlace && !pickup ? _governorate : null;`
  `final area = _needsPlace && !pickup ? _area : null;` (lines 228–229).
- The location field and the place fields are not in the tree for a pickup, so
  `validateGranularly()` and `showMissingFields` never name them.
- `requestId` content list: add `if (pickup) 'pickup'` as one more line, so the same
  text ordered once for delivery and once for pickup are two orders.
- Pass `fulfillment: pickup ? 'pickup' : null` to `placeCart` and `place`.
- Debt dialog: `showInsuranceDebtDialog(context, debt.wallet, pickup: pickup)`.
  `lib/widgets/insurance_debt_dialog.dart`: new named parameter `bool pickup = false`;
  line 87 uses `pickup ? 'store_pickup_debt_how' : 'insurance_debt_how'`. The other
  caller (`create_order_screen.dart:1024`) is untouched.
- New error branch, before the generic handling inside `on StoreRequestException`:
  ```dart
  if (e.code == 'PICKUP_UNAVAILABLE') {
    // Back to delivery, and the debt part (if one was agreed to) is forgotten:
    // the next send shows the debt window again with the delivery words.
    _setFulfillment('delivery', offered: false);
    AppFeedback.error(context, e.message);   // the server's Arabic text
    return;
  }
  ```
  The choice disappears, the address fields (and the place fields when
  `_needsPlace`) come back, nothing was ordered, `_debtPayment` is `null`.
  The server now answers `PICKUP_UNAVAILABLE` before the debt refusal (3.1 step 5),
  so normally no debt window was shown yet; clearing covers the case where pickup
  stopped being available between two sends (switch turned off, old phone seen).
- `LOCATION_REQUIRED_PLACE` is never answered for a pickup (3.1 step 8); the existing
  branch stays for deliveries. A customer who got it on a delivery attempt
  (`_needsPlace` is then true) and switches to pickup no longer sees the place
  fields and sends without them; switching back shows them again with what he chose.

### 9.3 Order page — `lib/screens/store_order_screen.dart`

`storeOrderChatOpen(StoreOrderStatus)` stays. Add under it:

```dart
/// A pickup order's chat stays open until the store hands it over.
bool storeOrderChatOpenFor(StoreOrderItem order) =>
    storeOrderChatOpen(order.status) || order.waitingForCustomer;
```

and use it at lines 953 and 962 (and in the store screen, 10.2).

`customerStoreOrderStep(...)`: two new named parameters
`bool pickup = false, StorePickupStage? pickupStage`. New arms (checked before the
existing ones of the same status):

| Condition | title key | body key | icon | tone |
|---|---|---|---|---|
| `preparing && pickup` | `store_order_status_preparing` (existing) | `store_pickup_status_preparing_body` | as today | as today |
| `ready && pickup && pickupStage == handedOver` | `store_pickup_status_done` | `store_pickup_status_done_body` | `Icons.check_circle_outline` | `AppTone.success` |
| `ready && pickup` (otherwise) | `store_pickup_status_ready` | `store_pickup_status_ready_body` | `Icons.storefront_outlined` | `AppTone.success` |
| `cancelled && pickupStage == noShow` | `store_pickup_status_no_show` | `store_pickup_status_no_show_body` | `Icons.cancel_outlined` | `AppTone.neutral` |

Both callers pass `pickup: order.isPickup, pickupStage: order.pickupStage`: `_body`
(line 825) and the list item in `CustomerStoreOrdersScreen` (line 1423). An admin
cancel or automatic close of a pickup falls to the existing `cancelledBy == 'admin'`
texts, and the reason line (line 921) shows the server's reason.

`_endedByStore` (line 801):
`StoreOrderStatus.cancelled => order.cancelledBy != 'customer' && order.pickupStage != StorePickupStage.noShow,`

`_body` sections:

- After the step box, when `order.waitingForCustomer`: a card
  `Key('storeOrderPickupBox')`:
  - title `store_pickup_pay_title`;
  - rows: `store_order_goods_price` (existing key) → goods price; if
    `insuranceFee > 0` `store_cart_insurance` (existing) → fee; if `debtCharge > 0`
    `insurance_order_debt_title` (existing) → debt, `Key('storeOrderPickupDebt')`;
    total row `store_pickup_pay_total` → `pickupTotal`, `Key('storeOrderPickupTotal')`,
    bold. Amounts with `storeOrderPrice(...)` + ` ₪`;
  - the store name and place (`order.storeName`, governorate/area as elsewhere on the
    page);
  - when `order.storeLat != null && order.storeLng != null`:
    `DirectionsButton.toStore(destination: '${order.storeLat},${order.storeLng}')`
    (button key `directionsToStore`, existing widget, `lib/widgets/ui/directions_button.dart`).
- Debt card (line 1027): `subtitle: Text(t(order.isPickup ? 'store_pickup_debt_note' : 'insurance_order_debt_note'))`.
  Hide this card while the pickup box above already shows the debt
  (`order.waitingForCustomer`), to avoid showing it twice.
- Offers block (line 1132): condition becomes
  `order.status == StoreOrderStatus.ready && order.orderId != null && !order.isPickup`.
- Address tile (line 1206): for a pickup
  `ListTile(key: Key('storeOrderPickupAddress'), leading: Icon(Icons.storefront_outlined), title: Text(t('store_pickup_label')), subtitle: Text(order.storeName))`.
- Chat: `_openChat` and `openStoreChat` (mixin `StoreChatUnread`, line 112) are NOT
  changed, and `OrderChatScreen` gets no new constructor parameter. The chat screen
  is also opened by the store page's "you have an open order" dialog
  (`lib/screens/shop_store_screen.dart:1176`) and by a tap on a chat push
  (`lib/services/notification_router.dart:184`), which know only the order id; so
  the screen learns the fulfilment from the chat itself (server field, 3.10).
  `lib/screens/order_chat_screen.dart`:
  - new state `bool _storePickup = false;`;
  - in `_apply` (line 183), inside the same `setState`, next to `_open`:
    `_storePickup = chat['fulfillment'] == 'pickup';` (a missing field, from an old
    server or the driver chat, is a delivery);
  - the note at line 366 becomes, for `widget.store`:
    closed (`!_loading && !_open && !_loadFailed`) →
    `_storePickup ? 'store_pickup_chat_closed' : 'store_chat_closed'`;
    otherwise → `_storePickup ? 'store_pickup_chat_note' : 'store_chat_price_note'`.
    The driver-chat keys (`order_chat_*`) are untouched.
  Whether the chat can be written in still comes from the server's `open`. Until the
  first load answers, the delivery note shows for a moment, as the "open" state does.
- Rating, price card, edit, cancel button: unchanged (server `canRate` / `canCancel`).
- `DeliveryCodeCard`: never shown (no `deliveryCode`).

### 9.4 Lists

- `lib/screens/home_screen.dart:628` uses `order.isActive`: a waiting pickup is now in
  «Orders with stores: n». No edit in that file.
- `CustomerStoreOrdersScreen`: the step badge uses the pickup titles (9.3).
- `MyOrdersScreen` («تقرير الطلبات»): delivery Orders only; a pickup is not listed
  there. No change (flagged in section 15).

### 9.5 `lib/services/notification_router.dart`

- `customerStoreOrderTypes`: add `'store_pickup_ready'`, `'store_pickup_done'`,
  `'store_pickup_no_show'`. They then open `StoreOrderScreen(orderId)` and are live
  types (`customerLiveTypes` spreads the set; `liveTagFor` → `store_order:<id>`).
- `storeOrderTabs`: add `'store_pickup_waiting': StoreOrderTab.pickup`.
- `customerOrderTypes`: unchanged.

### 9.6 Strings (customer) — `lib/services/localization_service.dart`

4-space indent, the multi-line form, placed after the `store_order_*` block.

| Key | ar | en |
|---|---|---|
| `store_pickup_label` | استلام من المحل | Pick-up from the store |
| `store_pickup_choice_label` | كيف بدك تستلم طلبك؟ | How do you want to get your order? |
| `store_pickup_option_delivery` | توصيل | Delivery |
| `store_pickup_option_pickup` | استلام من المحل | Pick up at the store |
| `store_pickup_form_info` | بتيجي تستلم طلبك من {store} وبتدفع للمتجر مباشرة. ما في سائق ولا أجرة توصيل. | You collect your order at {store} and pay the store directly. No driver and no delivery price. |
| `store_pickup_order_how` | اكتب ما تريد، فيكتب المتجر ثمن البضاعة. بعد موافقتك يحضّر طلبك، ولما يجهز بنبلّغك لتيجي تستلمه من المحل. | Write what you want and the store writes the goods price. Once you agree it prepares your order, and we tell you when to come and collect it. |
| `store_pickup_cart_note` | بدون توصيل: بتستلم الطلب من المحل وبتدفع للمتجر. | No delivery: you collect the order at the store and pay the store. |
| `store_pickup_debt_how` | لتقديم طلب، وافق على دفع جزء منه مع هذا الطلب (2 ₪ على الأقل). تدفعه للمتجر مع ثمن البضاعة عند الاستلام، ويصل لمن تضرّر. | To order, agree to pay a part of it with this order (at least 2 ₪). You pay it to the store with the goods price when you collect, and it goes to whoever was harmed. |
| `store_pickup_status_preparing_body` | لما يجهز بنبعتلك إشعار لتيجي تستلمه من المحل. | When it's ready we notify you to come and collect it. |
| `store_pickup_status_ready` | طلبك جاهز للاستلام | Your order is ready to collect |
| `store_pickup_status_ready_body` | تعال استلمه من المحل وادفع للمتجر المبلغ المكتوب تحت. | Come and collect it at the store and pay the store the amount below. |
| `store_pickup_status_done` | تم تسليم طلبك | Your order was handed to you |
| `store_pickup_status_done_body` | استلمت طلبك من المحل. شكراً لك. | You collected your order at the store. Thank you. |
| `store_pickup_status_no_show` | أُلغي الطلب لأنك لم تستلمه | Cancelled: you did not collect it |
| `store_pickup_status_no_show_body` | انتظرك المتجر أكثر من ساعة بعد جاهزية الطلب ولم تحضر لاستلامه. | The store waited more than an hour after the order was ready and you did not come. |
| `store_pickup_pay_title` | المبلغ الذي تدفعه للمتجر | What you pay the store |
| `store_pickup_pay_total` | المجموع | Total |
| `store_pickup_debt_note` | وافقت تدفعه لما طلبت. بتدفعه للمتجر مع ثمن البضاعة. | You agreed to pay it when ordering. Pay it to the store with the goods price. |
| `store_pickup_chat_note` | ما تتفقان عليه في المحادثة لا يغيّر السعر الذي كتبه المتجر. تنتهي المحادثة عند تسليم الطلب. | What you agree on in the chat does not change the price the store wrote. The chat ends when the order is handed over. |
| `store_pickup_chat_closed` | انتهت محادثة المتجر لهذا الطلب: يمكنك قراءتها فقط. | The store chat for this order has ended: you can only read it. |

`test/no_dead_code_test.dart` fails on any key not referenced as a literal in `lib/`:
every key above and in 10.6 must be used.

---

## 10. Store app (package B)

### 10.1 Tabs and counts

- `enum StoreOrderTab { newOrders, preparing, withDriver, pickup, past }`.
- `lib/screens/store_orders_screen.dart`: `_tabLabel` (line 447) label
  `StoreOrderTab.pickup => 'store_pickup_tab'`, count
  `StoreOrderTab.pickup => newCount?.pickup ?? 0`; `_tabBody` empty text (line 779)
  `StoreOrderTab.pickup => 'store_pickup_tab_empty'`. Tab key stays
  `Key('storeOrdersTab-${tab.name}')` → `storeOrdersTab-pickup`.
- `lib/screens/store_home_screen.dart` `_ordersCounts` (line 912): under the three
  tiles, like `storeWaitingCount` (line 975), when `(counts?.pickup ?? 0) > 0`:
  a `TextButton` `Key('storePickupOrdersRow')` with text
  `count('store_pickup_waiting_count', counts.pickup)` that calls
  `_openOrders(StoreOrderTab.pickup)`. The three tiles are unchanged.
- Capability registration: nothing else to do. Both screens call
  `StoreOrderService.storeOrders`, which now always sends `pickup=1` (9.1); the home
  screen calls it on open, so a store that only opens the app is registered.

### 10.2 The order card — `store_orders_screen.dart` `_orderCard` (line 850)

1. **Badge**: when `order.isPickup`, right under the header row (before the
   "customer edited" row, line 934): `StoreOrderStepBadge(label: t('store_pickup_badge'), icon: Icons.storefront_outlined, tone: AppTone.info)`
   wrapped with `key: Key('storeOrderPickupBadge-${order.id}')`. Shown in every status,
   so the store knows before it prices and before it presses ready.
2. **Step** (the `switch (order.status)` at line 861):
   - `StoreOrderStatus.ready` → `order.isPickup ? storePickupStep(context, order) : storeDeliveryStep(...)`;
   - `StoreOrderStatus.cancelled` → when `order.pickupStage == StorePickupStage.noShow`
     the label is `t('store_pickup_stage_no_show')` (icon and tone as the cancelled arm).
   New top-level function next to `storeDeliveryStep`:
   ```dart
   ({String label, IconData icon, AppTone tone}) storePickupStep(BuildContext context, StoreOrderItem order)
   // handedOver -> ('store_pickup_stage_done', Icons.check_circle_outline, AppTone.success)
   // otherwise  -> ('store_pickup_stage_waiting', Icons.hourglass_top_outlined, AppTone.warning)
   ```
3. **Price block** (line 960). The goods-price line stays. For a pickup, replace the
   `insurance_store_note` line (line 976) by a box
   `Key('storeOrderPickupCollect-${order.id}')` with separate lines (decision 5):
   - if `insuranceFee > 0`: `store_pickup_collect_insurance` (`{amount}`),
     `Key('storeOrderPickupInsurance-<id>')`;
   - if `debtCharge > 0`: `store_pickup_collect_debt` (`{amount}`),
     `Key('storeOrderPickupDebt-<id>')`, tone `AppTone.warning`;
   - always: `store_pickup_collect_total` (`{amount}` = `order.pickupTotal`),
     `Key('storeOrderPickupTotal-<id>')`, `titleSmall` w800.
   Shown whenever `price != null` (priced, preparing, waiting, past). Deliveries keep
   `insurance_store_note` exactly as today.
4. **Ready** (preparing block, line 1225): button label
   `t(order.isPickup ? 'store_pickup_ready_button' : 'store_order_ready_button')`.
   `_ready(order)` (line 360): for a pickup the dialog uses
   `store_pickup_ready_title`, `store_pickup_ready_body`, confirm
   `store_pickup_ready_button`, done toast `store_pickup_ready_done`. The service call
   is the same `_service.ready(...)`.
5. **Waiting pickup actions**: after the return buttons block (line 1224), when
   `order.waitingForCustomer`:
   - `ElevatedButton.icon` `Key('storeOrderPickedUp-${order.id}')`, height 48,
     icon `Icons.task_alt`, label `store_pickup_done_button`, `onPressed: busy ? null : () => _pickedUp(order)`;
   - `StorePickupNoShowGate(key: Key('storeOrderNoShowGate-${order.id}'), allowedAt: order.noShowAllowedAt, onPressed: busy ? null : () => _noShow(order))`.
   ```dart
   Future<void> _pickedUp(StoreOrderItem order)   // not destructive
   // showAppConfirmDialog: title 'store_pickup_done_title',
   //   message: debtCharge > 0 ? 'store_pickup_done_body_debt' ({amount},{debt})
   //                           : 'store_pickup_done_body' ({amount}),
   //   confirmLabel 'store_pickup_done_button'
   // then _run(order, () => _service.pickedUp(token, id), done: t('store_pickup_done_toast'))

   Future<void> _noShow(StoreOrderItem order)     // destructive: true
   // title 'store_pickup_no_show_title', message 'store_pickup_no_show_body',
   //   confirmLabel 'store_pickup_no_show_button'
   // then _run(order, () => _service.noShow(token, id), done: t('store_pickup_no_show_toast'))
   ```
   `_run` already shows the server's message on an error (e.g.
   `PICKUP_NO_SHOW_TOO_EARLY` when the phone's clock runs ahead) and reloads all tabs.
6. **Chat** (line 1103): `storeOrderChatOpenFor(order)` in both places. The
   `openStoreChat(...)` call is unchanged: the chat screen reads the fulfilment from
   the chat payload (9.3).
7. Hand-over code box, driver card, «تتبع السائق», batch note: need a code / driver /
   `orderId`; a pickup has none, so they stay hidden with no change.

### 10.3 New file `lib/widgets/store_pickup_parts.dart`

`StorePickupNoShowGate`, a StatefulWidget:

```dart
class StorePickupNoShowGate extends StatefulWidget {
  const StorePickupNoShowGate({super.key, required this.allowedAt, required this.onPressed});

  final DateTime? allowedAt;
  final VoidCallback? onPressed;

  /// The time the gate goes by. Tests replace it and put it back
  /// (`addTearDown(() => StorePickupNoShowGate.clock = DateTime.now)`).
  @visibleForTesting
  static DateTime Function() clock = DateTime.now;
  ...
}
```

- Every reading of the time in this widget is `StorePickupNoShowGate.clock()`, never
  `DateTime.now()` directly: the comparison with `allowedAt`, the mm:ss text and the
  timer's stop check. Reason: in a widget test `tester.pump(duration)` moves the fake
  timers but NOT `DateTime.now()`, so a gate on the real clock could not be tested
  and the app-side check of the 1-hour rule would be lost. The hook is the pattern of
  `DirectionsButton.launch` (`lib/widgets/ui/directions_button.dart:52`); no new
  package (`pubspec.yaml` is not in B's list). `store_orders_screen.dart` passes
  nothing: the app runs on the real clock.
- A `Timer.periodic(const Duration(seconds: 1))` rebuilds it and cancels itself once
  `allowedAt` has passed (same pattern as `StoreOrderCountdown`,
  `store_order_screen.dart:204`). Started in `initState` only when `allowedAt` is not
  null and still ahead; restarted in `didUpdateWidget` when `allowedAt` changes;
  cancelled in `dispose`.
- Before `allowedAt` (or `allowedAt == null`): only a text line
  `Key('storeOrderNoShowWait')`: `'${t('store_pickup_no_show_wait')} $minutes:$seconds'`
  (when `allowedAt == null`, just the key's text). `minutes` and `seconds` are the
  whole seconds left on `clock()`, seconds with two digits (`2:00`, `0:59`). No
  button exists in the tree.
- From `allowedAt`: an `OutlinedButton.icon` `Key('storeOrderNoShow')`, error
  foreground (`scheme.error`), min size 48, icon `Icons.person_off_outlined`, label
  `store_pickup_no_show_button`.

The button therefore appears by itself one hour after ready, without a refresh; the
server stays the authority.

### 10.4 Notifications

`store_pickup_waiting` opens the orders screen on the pickup tab (9.5).
`_showTabOf` / `_openForNotification` need no change (they read the map).

### 10.5 Store billing — `lib/screens/store_billing_screen.dart:279`

Add two cases before `_`:

```dart
'insurance' => '${t('store_billing_kind_insurance')} #$orderTail',
'insurance_debt' => '${t('store_billing_kind_insurance_debt')} #$orderTail',
```

(`orderTail` = the last 8 characters of `entry.storeOrderId`, as the commission case
does.) The `insurance` case fixes an existing mislabel («دفعة»); it is display only.

### 10.6 Strings (store)

| Key | ar | en |
|---|---|---|
| `store_pickup_badge` | الزبون جاي يستلم | The customer collects it |
| `store_pickup_tab` | استلام من المحل | Pick-up |
| `store_pickup_tab_empty` | لا توجد طلبات بانتظار الزبون. هنا تظهر الطلبات الجاهزة التي اختار الزبون استلامها من محلك. | No orders waiting for a customer. Ready orders the customer chose to collect at your store show here. |
| `store_pickup_waiting_count` | بانتظار الزبون ليستلم: {n} | Waiting for the customer: {n} |
| `store_pickup_ready_button` | جاهز للاستلام | Ready to collect |
| `store_pickup_ready_title` | الطلب جاهز للاستلام؟ | Is the order ready to collect? |
| `store_pickup_ready_body` | نبلّغ الزبون أن طلبه جاهز ليأتي ويستلمه من محلك ويدفع لك مباشرة. لا يوجد سائق. | We tell the customer it is ready so he comes, collects it at your store and pays you directly. There is no driver. |
| `store_pickup_ready_done` | أُبلغ الزبون أن طلبه جاهز. | The customer was told it is ready. |
| `store_pickup_collect_insurance` | تأمين الطلب: {amount} ₪ (تدفعه للمنصة مع عمولتها) | Order insurance: {amount} ₪ (you pay it to the platform with its commission) |
| `store_pickup_collect_debt` | دين تأمين على الزبون: {amount} ₪ (تقبضه منه وتدفعه للمنصة) | Customer's insurance debt: {amount} ₪ (collect it and pay it to the platform) |
| `store_pickup_collect_total` | المجموع الذي تقبضه من الزبون: {amount} ₪ | Total to collect from the customer: {amount} ₪ |
| `store_pickup_stage_waiting` | جاهز، بانتظار الزبون | Ready, waiting for the customer |
| `store_pickup_stage_done` | سلّمته للزبون | Handed to the customer |
| `store_pickup_stage_no_show` | الزبون ما إجا | The customer did not come |
| `store_pickup_done_button` | تم التسليم | Handed over |
| `store_pickup_done_title` | سلّمت الطلب للزبون؟ | Did you hand the order to the customer? |
| `store_pickup_done_body` | تأكد أنك قبضت {amount} ₪ من الزبون. لا يمكن التراجع بعد التأكيد. | Make sure you collected {amount} ₪ from the customer. This cannot be undone. |
| `store_pickup_done_body_debt` | تأكد أنك قبضت {amount} ₪ من الزبون، منها {debt} ₪ دين تأمين يُسجَّل عليك للمنصة. لا يمكن التراجع بعد التأكيد. | Make sure you collected {amount} ₪ from the customer; {debt} ₪ of it is an insurance debt booked on you for the platform. This cannot be undone. |
| `store_pickup_done_toast` | تم تسليم الطلب. | The order was handed over. |
| `store_pickup_no_show_wait` | إن لم يأتِ الزبون، يظهر زر «الزبون ما إجا» بعد | If the customer does not come, «did not come» appears in |
| `store_pickup_no_show_button` | الزبون ما إجا | The customer did not come |
| `store_pickup_no_show_title` | الزبون ما إجا؟ | The customer did not come? |
| `store_pickup_no_show_body` | يُلغى الطلب ويُبلَّغ الزبون، ولا تُحسب عليك عمولته ولا تأمينه. لا يمكن التراجع. | The order is cancelled and the customer is told; its commission and insurance are not charged to you. This cannot be undone. |
| `store_pickup_no_show_toast` | أُلغي الطلب وأُبلغ الزبون. | The order was cancelled and the customer was told. |
| `store_billing_kind_insurance` | تأمين طلب | Order insurance |
| `store_billing_kind_insurance_debt` | دين تأمين على زبون قبضته للمنصة، طلب | Customer insurance debt you collected for the platform, order |

---

## 11. Dashboard

### 11.1 Server routes and permissions (package A)

`BE/services/adminPermissions.js`:

- stores group (line 144), new permission:
  `['stores.pickup', 'تشغيل أو إيقاف «استلام من المحل» لطلبات المتاجر']`.
  (Not under `insurance.*` / `storeBilling.*`: it is not a money permission.)
- `ROUTE_RULES`, next to `'/admin/stores/orders'` (line 354) and BEFORE the
  `'/admin/stores/:id'` rules (first match wins):
  ```js
  R('GET', '/admin/stores/pickup', 'stores.view', 'عرض إعداد الاستلام من المحل'),
  R('PUT', '/admin/stores/pickup', 'stores.pickup', 'تشغيل أو إيقاف الاستلام من المحل'),
  ```
  The PUT is written to the staff log automatically (`requireAdminPermission`,
  `logOnFinish`) with that action text. The cancel of a waiting pickup is logged by
  the existing rule (line 367, target `storeOrder`).
- `ROUTE_RULES`, next to `'/admin/stores/:id/close'` (line 385):
  ```js
  R('DELETE', '/admin/stores/:id/pickup-app/old-phones', 'stores.edit', 'مسح الجوالات القديمة لمتجر (استلام من المحل)', { target: ['store', 'id'] }),
  ```
  `stores.edit` («تعديل بيانات متجر»): it corrects what the platform knows about one
  store, as an edit of its data does. Logged in the staff log like every write rule.

`BE/routes/adminStores.js` (declare before any `/:id` route, beside `/orders`):

```
GET /admin/stores/pickup  -> 200 { "enabled": false, "updatedAt": null }
PUT /admin/stores/pickup  { "enabled": true }
   -> 200 { "success": true, "enabled": true, "updatedAt": "...", "message": "..." }
   -> 400 { "success": false, "message": "حدد هل الاستلام من المحل مفعّل." }
```

`message`: ON → `'تم تشغيل «استلام من المحل»: يظهر للزبائن عند المتاجر التي حدّثت تطبيقها.'`;
OFF → `'تم إيقاف «استلام من المحل»: الطلبات الجديدة توصيل فقط، والطلبات الجارية تكمل.'`.
GET sets `Cache-Control: no-store` and reads `storePickupSettings({ fresh: true })`.

The store's file and its old phones (the team's way out of rule 2.2):

- `GET /admin/stores/:id` (line 1103) adds to its `store` object:
  ```js
  // «استلام من المحل»: which app the store runs (services/storePickup.js).
  pickupApp: storePickup.storeAppView(store),
  // -> { ready: false, capableAt: "…"|null, oldPhones: 1, lastOldAt: "…"|null }
  ```
  No device hash leaves the server: only the count and the latest date.
- New route, declared beside `PUT /:id/close` (line 1410), same shape:
  ```
  DELETE /admin/stores/:id/pickup-app/old-phones
     -> 200 { "success": true, "message": "تم مسح الجوالات القديمة لهذا المتجر. إن كان أحدها ما زال يُستعمل بنسخة قديمة فسيعود للقائمة عند أول استعمال." }
     -> 404 STORE_NOT_FOUND (storeWithOwner, as the other /:id routes)
  ```
  It calls `storePickup.clearLegacyStoreApps(store._id)` and nothing else: no
  notification, `capableAt` untouched, the global switch untouched. Pickup is then
  offered at that store at once if a capable app was ever seen and the switch is ON.

### 11.2 `GET /admin/stores/orders` additions (package A)

- New query `fulfillment` = `all` (default) | `delivery` | `pickup`; anything else →
  `400 'طريقة استلام غير صحيحة'`. `pickup` → `match.fulfillment = 'pickup'`;
  `delivery` → `match.fulfillment = { $ne: 'pickup' }`.
- `status=active` becomes
  `match.$or = [{ status: { $in: ACTIVE_STORE_ORDER } }, storePickup.openPickupFilter()]`
  (a waiting pickup is still at the store). Other status values unchanged.
- Each row gains:
  `fulfillment`, `pickupStage` (`storePickup.pickupStage(row)`), `handedOverAt`,
  `noShowAt`, `noShowAllowedAt` (only while waiting), `insuranceFee`, `debtCharge`,
  `collectTotal` (pickup only, else `null`),
  `adminCancellable` (`ACTIVE_STORE_ORDER.includes(row.status) || pickupStage === 'waiting_customer'`),
  `oldAppBlockedAt` (`row.status === 'preparing' && row.fulfillment === 'pickup' ? row.pickupOldAppAlertAt || null : null`:
  the store pressed «جاهز» on this pickup from an old app and was refused, 3.4).
- `counts` keeps its exact shape (per status; an existing test asserts it). New
  top-level `pickupCounts: { waiting, handedOver }` computed with the same store
  match (`waiting` = open pickups, `handedOver` = `ready` + pickup + `handedOverAt` set).
- `storeOrderCounts` (stores list and store file): `pickup` (S19).

### 11.3 `BE/public/js/main.js` (package C)

```js
const STORE_PICKUP_STAGE_LABELS = Object.freeze({
  waiting_customer: 'جاهزة، بانتظار الزبون ليستلمها من المحل',
  handed_over: 'استلمها الزبون من المحل',
  no_show: 'الزبون ما إجا (ألغاها المتجر)',
});
/** The words of a store order's state; a pickup has its own once ready. */
function storeOrderStatusText(order) {
  return STORE_PICKUP_STAGE_LABELS[order.pickupStage] || STORE_ORDER_STATUS_LABELS[order.status] || order.status;
}
```

- `storeOrderStatusBadge(order)`: takes the order; class `paid-badge` for
  `ready` unless `pickupStage === 'waiting_customer'` (`reset-badge`), `unpaid-badge`
  for refused/cancelled/expired; text `storeOrderStatusText(order)`. For a pickup add
  after it `<span class="reset-badge">استلام من المحل</span>` (the type label).
  Deliveries render exactly as today.
- `loadStoreOrders`: reads `#storeOrderFulfillmentFilter` and adds
  `&fulfillment=…` to the request; a `change` listener like the status filter's.
  Row, for a pickup (instead of the `delivery` block, which needs `orderId`):
  ```
  <br><small>ثمن البضاعة: X ₪</small>
  <br><small>تأمين الطلب: Y ₪</small>               (if > 0)
  <br><small>دين تأمين على الزبون: Z ₪</small>      (if > 0)
  <br><small>يقبض المتجر من الزبون: T ₪</small>     (collectTotal)
  <br><small>جهزت: <time></small>                    (readyAt)
  <br><small>سُلّمت: <time></small> / <small>الزبون ما إجا: <time></small>
  ```
  Goods and debt on separate lines, as on the store's card. The «العنوان» line prints
  the stored `location` («استلام من المحل»). No-show rows: the existing `cancelled`
  line prints `STORE_ORDER_CANCELLED_BY.store` + reason; for
  `pickupStage === 'no_show'` print only `السبب: …` (the store did not "cancel while
  preparing").
  Cancel button: `STORE_ORDER_CANCELLABLE.has(order.status) || order.adminCancellable === true`.
  Counts line: append `` ` · استلام من المحل بانتظار الزبون: ${pickupCounts.waiting || 0}` ``.
  Stuck on an old app: when `order.oldAppBlockedAt`, one more line in the row, in the
  cell of the status badge:
  `<br><small><strong>حاول المتجر تجهيزه من تطبيق قديم (<time>): لا يكتمل حتى يحدّث المتجر التطبيق، أو ألغِ الطلب.</strong></small>`
  (`<time>` = `formatDisplayDate(order.oldAppBlockedAt)`). The row keeps its cancel
  button (status `preparing`).
- `storeOrderCountsHtml`: `أُرسلت للسائقين: ${(counts.ready || 0) - (counts.pickup || 0)}`
  and, when `counts.pickup > 0`, `` ` · استلام من المحل: ${counts.pickup}` ``.
- `openStoreOrdersPopup`, global search (line 1903), deleted accounts (line 7006):
  `storeOrderStatusText(order)`.
- `STORE_BILLING_KIND_LABELS.insurance_debt` (D11).
- The store's file, `renderStoreFile` (line 11006), section `manage` («إدارة الحساب»).
  No new section (an existing test pins the list of sections), and nothing is
  rendered for a store object without `pickupApp` (an old server, the existing test's
  fixture; the page must never print `undefined`):
  ```js
  /** «استلام من المحل» at this store: can its app do it, and what stands in the way. */
  function storePickupAppText(app) {
    if (!app) return '';
    if (app.oldPhones > 0) {
      return `غير متاح: ${app.oldPhones} جوال على نسخة قديمة من التطبيق`
        + (app.lastOldAt ? `، آخر استعمال ${formatDisplayDate(app.lastOldAt)}` : '');
    }
    return app.capableAt ? 'متاح: تطبيق المتجر محدَّث' : 'غير متاح: المتجر لم يفتح النسخة الجديدة من التطبيق بعد';
  }
  ```
  - field, added to the section's `accountFields([...])` after «المتجر الآن», only when
    `store.pickupApp` exists: `['استلام من المحل', escapeHtml(storePickupAppText(store.pickupApp))]`
    (build the array with a conditional spread so no empty row is added);
  - button, added to the section's `actions` after the `closeStoreNow` entry, only
    when `store.pickupApp?.oldPhones > 0`:
    `accountActionButton('clearStoreOldPhones', [id], 'مسح الجوالات القديمة', 'mobile-screen-button')`;
  - handler, next to `closeStoreNow` (line 11230):
    ```js
    async function clearStoreOldPhones(id) {
      if (!await adminConfirm('امسح فقط إذا أكّد المتجر أن الجوال القديم لم يعد يُستعمل (بيع أو تعطّل أو حُدّث). بعدها يظهر «استلام من المحل» للزبائن عند هذا المتجر. متابعة؟')) return;
      storeRequest(id, '/pickup-app/old-phones', { method: 'DELETE' });
    }
    ```
    (`storeRequest` shows the server's message and reloads the file.)
  - the action is registered in the three places that must agree, or
    `test/admin-activity-log.test.js` fails: `ACTION_PERMISSIONS` (line 843)
    `clearStoreOldPhones: 'stores.edit'`; the actions map (line 2681)
    `clearStoreOldPhones,`; and `BE/services/adminUiLabels.js` `ACTIONS` (line 102)
    `clearStoreOldPhones: ['مسح الجوالات القديمة لمتجر', 'stores.edit'],`.
  The global on/off switch is not repeated here: this field is about the store's app
  only.
- No new `PAGE_PERMISSIONS` entry.

### 11.4 `BE/public/js/quick-access.js` `quickStoreOrderHtml` (package C)

For a pickup add rows: «طريقة الاستلام» = `استلام من المحل`; «تأمين الطلب»;
«دين تأمين على الزبون»; «يقبض المتجر من الزبون»; «مرحلة الاستلام» =
`STORE_PICKUP_STAGE_LABELS[order.pickupStage]` (guard `typeof ... !== 'undefined'` as
the file does for the delivery labels). The delivery rows («طلب التوصيل», «التسليم»)
already need `orderId` / `deliveryStage` and stay hidden.

### 11.5 `BE/views/admin/index.ejs` (package C)

In `#page-store-orders` (line 856):

- Above the toolbar, the switch (markup copied from the maintenance bar, lines 955–965):
  ```html
  <section id="storePickupPanel" class="maintenance-panel" data-perm-any="stores.view" aria-labelledby="storePickupTitle">
    <div id="storePickupBar" class="feature-bar" data-state="loading">
      <span class="feature-bar-icon" aria-hidden="true"><i class="fas fa-store"></i></span>
      <div class="feature-bar-text">
        <strong id="storePickupTitle">استلام من المحل</strong>
        <p id="storePickupStatus" class="feature-bar-message" role="status">جاري التحميل...</p>
      </div>
      <button type="button" id="storePickupEnabled" class="feature-switch" role="switch" aria-checked="false" aria-labelledby="storePickupTitle storePickupState" data-perm-disable="stores.pickup" disabled>
        <span class="feature-switch-track" aria-hidden="true"><span class="feature-switch-thumb"></span></span>
        <span id="storePickupState" class="feature-switch-label">...</span>
      </button>
    </div>
    <p id="storePickupMessage" class="settings-message" role="status"></p>
  </section>
  ```
- In `.feedback-toolbar`, a second select:
  ```html
  <select id="storeOrderFulfillmentFilter" aria-label="طريقة استلام الطلب">
    <option value="all">توصيل واستلام</option>
    <option value="delivery">توصيل فقط</option>
    <option value="pickup">استلام من المحل فقط</option>
  </select>
  ```
- Status filter option `ready`: text → `جاهزة (أُرسلت للسائقين أو بانتظار الزبون)`.
- Script tag after `maintenance.js` (line 1319):
  `<script src="/js/store-pickup.js?v=<%= assetVersion %>"></script>`.

New `BE/public/js/store-pickup.js` (IIFE, same structure as `maintenance.js`, uses
`adminFetch`, `adminDialog`, `adminAccountRestricted`):

- loads `GET /admin/stores/pickup` when the store-orders page opens (and once at start);
- status text: ON → `مفعّل: الزبون يختار «استلام من المحل» عند المتاجر التي حدّثت تطبيقها.`;
  OFF → `متوقف: كل طلبات المتاجر توصيل.`; unknown → the error text and a disabled switch;
- click: turning ON asks `adminDialog({ kind: 'confirm', message: 'سيظهر للزبائن خيار «استلام من المحل» عند المتاجر التي حدّثت تطبيقها. المتاجر على نسخة قديمة لا يظهر عندها. هل تريد التشغيل؟' })`;
  then `PUT { enabled }`, shows the server's `message` in `#storePickupMessage`;
- the switch is disabled for an account without `stores.pickup`
  (`data-perm-disable`, and the `perm-locked` check `maintenance.js` uses).

---

## 12. Old-app behaviour matrix

"Old" = a build from before this feature. The server and dashboard are new in every row.

| App | Switch OFF | Switch ON |
|---|---|---|
| **Old customer app** | No difference from today. | Cannot send `fulfillment` → always a delivery. Ignores `store.pickup`. Never has a pickup order of its own. (Only if the same account made one from a new phone: the old phone shows it with «عنوان التوصيل: استلام من المحل»; at ready it shows the old "sent to the drivers" words and no offers button because `orderId` is null; the new notification types open the notifications list. Nothing crashes, nothing can be done wrong.) |
| **New customer app** | `store.pickup` false → no choice, sends no field: today's screen. | Choice shown only at stores whose app is capable and that have no phone known to run an old copy (2.2). Server refuses otherwise (`PICKUP_UNAVAILABLE`, answered before the debt window) and the form falls back to delivery and forgets a debt part agreed to for the pickup. |
| **Old store app, the store's only app** | No difference. | Never sends `pickup=1` → `capableAt` null → customers are never offered pickup at this store and the server refuses it. The store never sees a pickup order. |
| **Old store app as a second phone** (another phone is updated) | No difference (its requests are still noted, so the list is right the day the switch is turned ON). | Its list requests, and any «جاهز» press on it, keep that phone in the store's old-phones list: no NEW pickup order at the store until that phone is updated, is unused for 30 days, or the team clears the list (2.2). A day off, a quiet week, or the update of yet another phone does not change that. |
| **A pickup order that still reaches an old phone** (the phone came back after 30 days unused, the team cleared the list wrongly, or an old build was installed on a new phone, each while a pickup was open) | — | In «جديدة» / «قيد التحضير» it looks like any order (the old card has no address line, so it cannot tell a pickup apart) and can be priced, confirmed, refused or cancelled correctly. Opening the list already put the phone in the old-phones list, so no further pickup is offered. Pressing «جاهز للتسليم» is refused with `PICKUP_APP_UPDATE_REQUIRED` and the message "update the app" (the old app prints the server's text, `store_orders_screen.dart:193`), so the wrong "sent to the drivers" path never runs; the team gets the dashboard alert `store-pickup-old-app` once for that order and its row in «طلبات المتاجر» carries the warning (3.4, 11.3). It ends when the store updates and presses «جاهز للاستلام», cancels it with a reason, or the team cancels it. A waiting pickup is in neither «مع السائق» nor «السابقة» on an old phone (no driver code, no wrong count); once closed it is in «السابقة» as «تم التوصيل» (shim, 3.2) or «ألغيتَه» + reason. The billing screen shows the debt line as «دفعة» with a plus amount (the same pre-existing mislabel the `insurance` line has there). |
| **New store app** | Sends `pickup=1`, gets an always-empty «استلام من المحل» tab; nothing else changes. | Full flow. |
| **Old driver app / new driver app** | No difference. | No difference: a pickup never creates an `Order`, an offer or an announcement, and `User.insuranceDue` is never touched. |

Other compatibility facts:

- Old documents have no `fulfillment`; every reader treats that as a delivery and every
  filter uses `$ne: 'pickup'`.
- `counts.pickup`, `fulfillment`, `pickup`, `store.location`, `store.pickup` are new
  JSON fields; the old apps' parsers read only the keys they know.
- No new status value, no new `cancelledBy` value, no new delivery stage string.

---

## 13. Test plan

### 13.1 Backend

New file `swifora_backend/integration/store-pickup.integration.js`: copy the setup
and helpers of `integration/store-orders.integration.js` (lines 62–245:
`MongoMemoryReplSet`, real routes, `fakeIo`, `account`, `openStore`, `customer`,
`api(token)`, `placeOrder`, `ownerBrowser`, `notificationsOf`). In `beforeEach` also
call `resetStorePickupCacheForTesting()` and `resetInsuranceCacheForTesting()`.
Helpers to add: `enablePickup()` (`setStorePickup({ enabled: true })`),
`capableStore(storeToken)` (`GET /store?tab=new&pickup=1`), `readyPickup()` (place with
`fulfillment: 'pickup'`, price, agree, `PUT /store/:id/ready { pickup: true }`),
`ageReady(id, minutes)` (direct `StoreOrder.updateOne` moving `readyAt` back),
`deviceHeader(n)` (an `X-Device-Id` value `p:android,i:<uuid n>,a:<16 hex n>` for
phone number n, set on a request with `.set('X-Device-Id', …)`),
`failOnce(model, method, when = () => true)` (replaces `model[method]` by a function
that, on its first call for which `when(...args)` is true, puts the original back and
rejects with `new Error('forced')`, and otherwise calls the original; the test
restores the original in a `finally` as well). `failOnce` is how a failure is forced:
the services call each other through local bindings (`payDebts` inside
`insurance.js:390`, `voidStoreCommission` required by name), so replacing a function
on a module's `exports` changes nothing; a model's static method is shared by all.
The team's alerts are asserted with `alertsDuring(fn)`: it replaces
`adminAlerts.alertAdmins` on the module's exports by a recorder for the time of `fn`
and returns the kinds recorded. That works only because `storePickupFlow.js` requires
it late, inside the function that uses it
(`const { alertAdmins } = require('./adminAlerts');`, as `storeHandover.js:462`):
keep that form.

Cases (each its own `test`):

Availability and gating
1. Default: no AppFeature document → `GET /api/stores/:id` has `pickup: false`;
   `POST` with `fulfillment:'pickup'` → `409 PICKUP_UNAVAILABLE`; no StoreOrder made.
2. Switch ON, store never sent `pickup=1` → `pickup: false`, POST refused.
3. Switch ON + `GET /store?pickup=1` once → `pickup: true`, POST `201`,
   `order.fulfillment === 'pickup'`, `location === 'استلام من المحل'`, `dropoff` null.
4. Old-phones rule (2.2, 2.3), each step checked on `GET /api/stores/:id` `pickup`
   and on the POST. Start: switch ON, a capable list request from phone 1.
   - 4a. A list request without the flag from phone 2 → `pickup: false`, POST
     `PICKUP_UNAVAILABLE`.
   - 4b. Not forgotten by a quiet day: move phone 2's `at` back 25 hours → still
     `false`; back 29 days → still `false`; back 31 days → `true`.
   - 4c. The phone itself is updated: (entry fresh again) a capable request from
     phone 2 → `true` at once and `pickupApp.legacyDevices` is empty.
   - 4d. Two old phones: flag-less requests from phones 2 and 3, then a capable request
     from phone 3 → still `false`; the list holds exactly phone 2's entry.
   - 4e. No `X-Device-Id` (key `''`) and no flag → `false`; a capable request with a
     device id does not remove that entry, and neither does a capable request with
     no device id.
   - 4f. No duplicates and the cap: the same old phone asking twice, and
     `Promise.all` of five flag-less requests from one new old phone → one entry
     each; twelve different old phones → ten entries, the ten latest.
   - 4g. Android reinstall: flag-less request with `i:A,a:X`, then capable with
     `i:B,a:X` → the entry is removed (the Android id is the key).
   - 4h. «جاهز» as proof: store capable and with no old phone; `PUT /store/:id/ready`
     WITHOUT `{ pickup: true }` from phone 4 on a DELIVERY order in `preparing` →
     `200`, the delivery is made exactly as today; phone 4 is now in the list and
     `pickup` is `false`. The same press WITH `{ pickup: true }` adds nothing.
   - 4i. Switch OFF: the same requests still write `capableAt` / the entries (so the
     state is right the day the switch is turned ON).
5. Switch turned OFF with a pickup in `preparing`: it can still be made ready,
   handed over; new pickups are refused.
6. Old-app defaults: POST without `fulfillment` → `delivery`; `location` still required
   (`400 LOCATION_REQUIRED`); `fulfillment: 'x'` → `400 INVALID_FULFILLMENT`.
7. Pickup POST with no `location` and no `dropoff` → `201`; a customer with no area
   and no place sent → `201` (no `LOCATION_REQUIRED_PLACE`).
8. Admin switch: `GET /admin/stores/pickup` (stores.view) and `PUT` (stores.pickup);
   a staff account without `stores.pickup` is refused on PUT (the status the
   permission middleware already answers) and the switch stays as it was; the PUT is in the staff
   activity log; `{ enabled: 'yes' }` → 400.

Lifecycle
9. Ready (pickup branch): no `Order` document created, `orderId` null,
   `handoverCode` null, no driver announcement (`fakeIo` has no order event), no
   `order_created` activity; customer notification type `store_pickup_ready` whose
   `orderId` is the StoreOrder id and whose body has goods, insurance, debt and total;
   NO `store_order_ready` notification.
10. Ready on a pickup without `{ pickup: true }` → `409 PICKUP_APP_UPDATE_REQUIRED`,
    order still `preparing`, no ledger line changed; `pickupOldAppAlertAt` is set and
    `alertsDuring` recorded exactly `['store-pickup-old-app']`; that phone is in the
    store's old-phones list. A second such press → `409` again, NO second alert,
    `pickupOldAppAlertAt` unchanged. `GET /admin/stores/orders` shows the row with
    `oldAppBlockedAt` and `adminCancellable: true`. Then the way out: the same order
    with `{ pickup: true }` → `200`, ready as a pickup (and its row's
    `oldAppBlockedAt` is `null`, the status is no longer `preparing`).
11. Ready while a price change is pending → `409 PRICE_CHANGE_PENDING` (unchanged rule).
12. Views: store view has `delivery: null`, `pickup.stage: 'waiting_customer'`,
    `pickup.noShowAllowedAt = readyAt + 1 h`, `collectTotal`; customer view has
    `store.location`; a delivery order's view has `fulfillment: 'delivery'`,
    `pickup: null` and is otherwise byte-equal to before (snapshot the keys).
13. Tabs: waiting pickup is in `tab=pickup` only (not `with_driver`, not `past`);
    `counts.pickup === 1`, `counts.withDriver === 0`; after picked-up it is in `past`;
    a delivery ready order is still in `with_driver` and not in `pickup`.
    Legacy request (no `pickup=1`): handed-over pickup in `past` carries
    `delivery.stage === 'delivered'`.
14. `openStoreOrderOf`: second POST at the same store while a pickup waits →
    `409 STORE_ORDER_OPEN` with the pickup text; `GET /api/stores/:id`
    `openOrderId` is set; after picked-up a new order is accepted.
15. Customer cancel: allowed in pending/priced; `409` in preparing and in ready.
16. Chat: sending a message on a waiting pickup works for both sides; after
    picked-up / no-show → `409 CHAT_CLOSED`. A ready delivery order's chat is closed
    as today. The chat `GET` carries `fulfillment: 'pickup'` for a pickup (for the
    customer and for the store, in every status) and `fulfillment: 'delivery'` for a
    delivery; its other keys are unchanged.
17. Rating: waiting pickup → `409 ORDER_NOT_RATEABLE` with the pickup text,
    `canRate: false`; handed over → `canRate: true`, rating saved; no-show → not rateable.

Money — «تم التسليم»
18. No debt: after agree there are a `commission` line, an `insurance` line and a
    pending customer `fee`. After `PUT picked-up`: fee `settled`; customer wallet
    credit = fee; commission and insurance lines untouched (not voided, amounts
    equal); NO `insurance_debt` line; store `balanceOf` unchanged by the press;
    `handedOverAt`, `deliveredAt`, `deliveryClosedAt` set, status `ready`;
    notification `store_pickup_done`; socket `store_orders_changed`.
19. With debt: customer owes 10 (an `InsuranceCase` in `debt` whose beneficiary is a
    driver), orders with `insuranceDebtPayment: 4`, fee 1. After picked-up:
    `StoreBillingEntry { kind: 'insurance_debt', amount: 4, storeOrderId }` exists;
    `InsuranceEntry { kind: 'debt_payment', amount: 4, storeOrderId }` exists;
    `customerDebt` = 10 − 4 − 1 = 5; the driver's `insuranceDue` fell by 5 and a
    `compensation` line of 5 exists; store `balanceOf` rose by exactly 4; no
    `User.insuranceDue` rose; no `collected` line.
20. Free month store: no commission line, but `insurance` and `insurance_debt` are booked.
21. Idempotency: second `PUT picked-up` → `409 STORE_ORDER_STATE_CHANGED`, ledger
    document counts unchanged; `Promise.all` of two simultaneous presses → exactly
    one `200`, exactly one `insurance_debt` line, one `debt_payment`.
22. Transactionality (on the order of case 19, which has a debt part): force a
    failure INSIDE the transaction with `failOnce(StoreBillingEntry, 'create')` (the
    `insurance_debt` line; at that point the StoreOrder claim and the fee update were
    already written in the same transaction). `PUT picked-up` → `500`; then: the
    StoreOrder is still an open pickup (`handedOverAt`, `deliveredAt`,
    `deliveryClosedAt` all `null`), the fee is still `pending`, there is no
    `insurance_debt` and no `debt_payment` line, the customer's debt and the driver's
    `insuranceDue` are unchanged, no `store_pickup_done` notification. Pressing again
    → `200` and everything of case 19 holds. (Do not stub `payDebts`: it is called
    through a local binding, `insurance.js:390`, so a stub on the exports is never
    reached and the test would pass without testing anything.)
23. Reserved debt: while the pickup of case 19 waits, `debtLeftForNewOrders` = 6
    (10 − 4): a new delivery order elsewhere is asked for at most 6. After a no-show
    instead, it is 10 again.
24. `reconcilePending` (via the wallet endpoint): fee stays pending while waiting;
    stays settled after picked-up; is voided after no-show.

Money — no-show, admin cancel, sweeps
25. 1-hour rule: `PUT no-show` 59 min after ready → `409 PICKUP_NO_SHOW_TOO_EARLY`
    with `allowedAt`; nothing changed. At 61 min → `200`: status `cancelled`,
    `cancelledBy: 'store'`, `cancelReason` set, `noShowAt`, `deliveryClosedAt` set;
    `pickup.stage: 'no_show'`.
26. No-show money: commission line `voidedAt` set (`voidReason: 'pickup_no_show'`),
    insurance line voided, customer fee `voided`; customer debt unchanged; no
    `insurance_debt` line; store `balanceOf` back to what it was before the order;
    notification `store_pickup_no_show` to the customer.
27. No-show on an already invoiced commission (pay the store's invoice first): a
    negative `adjustment` credits it back once (existing behaviour of
    `voidStoreCommission`).
28. Mutual exclusion: no-show after picked-up → 409; picked-up after no-show → 409;
    both at once → exactly one wins and the ledgers match the winner.
29. Another store's account → 404 on both new routes; a delivery order → 409 on both.
30. Admin cancel of a waiting pickup: `200`, `cancelledBy: 'admin'`, no `noShowAt`,
    same voids as case 26, both sides notified; admin cancel of a handed-over pickup
    → 409; admin cancel of a preparing pickup → unchanged path.
31. Sweep reminder: 61 min after ready `runPickupSweep` sends ONE `store_pickup_waiting`
    to the store and sets `pickupReminderAt`; a second run sends nothing.
32. Sweep auto close: 24 h + 1 min after ready, `runPickupSweep({ io })` →
    `cancelled` by `admin` with the auto reason, voids as case 26
    (`voidReason: 'pickup_unconfirmed'`), both notified, `alertsDuring` recorded
    `'store-pickup-unconfirmed'` once. The same aged order with
    `runPickupSweep({ io, autoCloseMs: 0 })` → nothing closes (the reminder of case 31
    is still sent). `expireStoreOrders` and `alertStoreOrdersWithoutDriver` never
    touch a waiting pickup (run them, assert no change and no `noDriverAlertAt`).
33. Store deletion blocked by a waiting pickup (`STORE_HAS_ACTIVE_ORDERS`); customer
    deletion blocked while waiting, allowed after it closed.
34. Figures: a handed-over pickup counts in today/month sales and in
    `soldStoreOrdersPipeline`; a no-show does not. Invoice: issuing one after a
    handed-over pickup lists the `insurance_debt` line with its description and the
    order's status text «استلمه الزبون من المحل».
35. Dashboard API: `GET /admin/stores/orders?fulfillment=pickup|delivery` filters;
    `status=active` includes a waiting pickup; rows carry `pickupStage`,
    `adminCancellable`, `debtCharge`; `counts` keeps its exact old shape;
    `pickupCounts` is right; order lookup rows carry `pickupStage`.

Added after review
36. Order of checks (3.1 step 5), a customer with an insurance debt:
    pickup at a store that is not capable, no `insuranceDebtPayment` sent →
    `409 PICKUP_UNAVAILABLE` (NOT `INSURANCE_DEBT_UNPAID`); pickup at a capable but
    closed store → `409 STORE_CLOSED`; pickup at a capable open store → the debt
    refusal `INSURANCE_DEBT_UNPAID` exactly as today, and with a valid
    `insuranceDebtPayment` → `201`. Delivery, pinned unchanged: the same debtor with
    no payment at a CLOSED store and at an unknown store id → still
    `INSURANCE_DEBT_UNPAID` first.
37. Store-side void that did not finish (5.4, section 8 step 0). A waiting pickup
    aged 61 min, with a commission and an insurance line. Force the escape with
    `failOnce(StoreOrder, 'exists', (filter) => 'returnRefusedAt' in (filter || {}))`
    (the check at the top of `voidStoreCommission`, outside its `try`).
    `PUT no-show` → still `200`; the order is `cancelled` with `noShowAt`; the
    customer got `store_pickup_no_show`; `store_orders_changed` was emitted; the
    customer's fee is `voided`; BUT both store lines are still owed (`voidedAt` null).
    A second `PUT no-show` → `409` and changes nothing. Then `runPickupSweep({ io })`
    once → both lines have `voidedAt` and `voidReason: 'pickup_no_show'`, the store's
    `balanceOf` is what it was before the order, and no notification or socket event
    was added by the repair. A further run changes nothing. Variants: the same for
    an admin cancel (`'admin_cancelled'`) and for the automatic close
    (`'pickup_unconfirmed'`); a no-show closed 49 h ago (move `deliveryClosedAt`)
    with an owed line is NOT touched (the bound).
38. Invoice lists an order once (5.8). Pickup with a debt part of 4: agree; the store
    pays everything it owes (invoice 1: the order is in its orders table with its
    commission and insurance, `goodsTotal` = its goods price); `PUT picked-up`; the
    store pays again (invoice 2). Invoice 2: its lines hold the `insurance_debt` line
    with the text «دين تأمين على الزبون…» and amount 4; its `orders` is empty; its
    `goodsTotal` is 0; the total paid is 4. Control: hand over BEFORE any payment →
    the single invoice lists the order once and the debt line once.
39. Store file and the team's clear: `GET /admin/stores/:id` carries
    `pickupApp: { ready, capableAt, oldPhones, lastOldAt }` (`oldPhones: 1` after
    case 4a, `ready: false`), and no device hash anywhere in the answer.
    `DELETE /admin/stores/:id/pickup-app/old-phones` with `stores.edit` → `200`,
    `pickupApp.legacyDevices` is `[]`, `capableAt` unchanged, `GET /api/stores/:id`
    `pickup: true`; it is in the staff activity log; a staff account without
    `stores.edit` is refused and nothing changes; an unknown store → `404`. After the
    clear, one more flag-less list request from the old phone → `pickup: false` again.

Regression guards (delivery unchanged): rerun the whole existing
`integration/store-orders.integration.js`, `insurance-wallet`, `store-billing`,
`store-cart`, `store-batch`, `store-deletion`. One assertion there changes: the
`deepEqual` of the store's `counts` (line 268) gains `pickup: 0`.

New unit file `swifora_backend/test/store-pickup.test.js` (stubbed models, like
`test/maintenance-mode.test.js`): `storeAppReady` / `legacyDevicesInUse` truth table
(no `pickupApp` → not ready; `capableAt` only → ready; `capableAt` + one entry seen
1 hour, 25 hours, 29 days ago → not ready; seen 31 days ago → ready; two entries, one
of them 31 days old and one fresh → not ready; a missing or non-array
`legacyDevices` on an old document → as no entries; an entry with no `at` → ignored),
`storeAppView` (count and latest date of the entries in use only, never a hash),
`pickupStage` for every combination, `noShowAllowedAt`,
`storePickupInput`, settings default OFF with no document, `openPickupFilter` shape,
`deliveryStage` returns null for a pickup and is unchanged for a delivery,
`withDriverFilter` has `fulfillment: { $ne: 'pickup' }`. `test/admin-permissions.test.js`
must pass untouched (every new route has a rule with a known permission).

Dashboard static test (package C), new `swifora_backend/test/store-pickup-dashboard.test.js`
(reads the sources as the other static tests do): `index.ejs` has `storePickupPanel`,
`storeOrderFulfillmentFilter` and the script tag; `main.js` defines
`STORE_PICKUP_STAGE_LABELS`, `storeOrderStatusText` and
`STORE_BILLING_KIND_LABELS.insurance_debt`; `store-pickup.js` calls
`/admin/stores/pickup`; `main.js` defines `storePickupAppText` and
`clearStoreOldPhones`, calls `/pickup-app/old-phones` with `DELETE`, and prints the
`oldAppBlockedAt` warning in the store-orders row.

Package C also adds ONE case to `swifora_backend/test/admin-account-card.test.js`,
after «the store page follows the same layout…», with that test's `store` fixture and
its helpers (`draw`, `sectionActions`, `sections`):
- `pickupApp: { ready: false, capableAt: '2026-12-20', oldPhones: 2, lastOldAt: '2026-12-21' }`
  → the `manage` section's actions are
  `['toggleAccountVerified', 'changeStorePassword', 'closeStoreNow', 'clearStoreOldPhones', 'openAccountActivity', 'freezeStore']`,
  the html has «غير متاح: 2 جوال على نسخة قديمة», the list of sections is unchanged;
- `pickupApp: { ready: true, capableAt: '2026-12-20', oldPhones: 0, lastOldAt: null }`
  → «متاح: تطبيق المتجر محدَّث», no `clearStoreOldPhones` button;
- `pickupApp: { ready: false, capableAt: null, oldPhones: 0, lastOldAt: null }` →
  «المتجر لم يفتح النسخة الجديدة», no button;
- in all three `assert.doesNotMatch(html, /undefined/)`. The existing case (a store
  with no `pickupApp`) must pass untouched: same sections, same `manage` actions.
`test/admin-activity-log.test.js` must pass untouched: it compares
`ACTION_PERMISSIONS` in `main.js` with `ACTIONS` in `adminUiLabels.js`, both of which
C edits.

Commands (from `swifora_backend/`):

```
npm run check
npm test
node --test integration/store-pickup.integration.js
npm run test:integration
```

### 13.2 Flutter

New file `test/store_pickup_test.dart`, with the fakes pattern of
`test/stores_stage3_test.dart` (`class _FakeOrders extends StoreOrderService`,
`_app(...)`, `ApiConfig.initForTesting('http://127.0.0.1:1')`). Behavioural widget
tests, one per line:

Model and service
1. `StoreOrderItem.fromJson` without `fulfillment` → `isPickup == false`,
   `pickupStage == null` (old server); with the pickup object → every field parsed;
   `waitingForCustomer`, `isActive`, `pickupTotal` right for each stage.
2. With `MobileApiClient.testAdapter`: `storeOrders` sends `pickup=1` and `tab=pickup`;
   `ready` sends body `{pickup: true}`; `pickedUp` / `noShow` hit the right paths;
   `place` / `placeCart` send `fulfillment: 'pickup'` only when given (key absent otherwise).
3. `ShopStore.fromJson`: `pickup` true/absent; `withFavorite` keeps it.

Customer form
4. `store.pickup == false`: no `storeOrderFulfillment` widget; sending calls `place`
   with `fulfillment == null`; the screen matches today's (location field present).
5. `store.pickup == true`: the choice is shown, delivery selected; tapping pickup
   removes `storeOrderLocation`, the pin card and the saved places, shows
   `storeOrderPickupInfo` with the store's name; text `store_pickup_order_how` replaces
   the drivers text.
6. Sending a pickup with an empty address succeeds: fake received
   `fulfillment: 'pickup'`, `location: ''`, `dropoff: null`; the missing-fields message
   never names the address; the phone is still required.
   The customer's place: the fake answers the first (delivery) send with
   `LOCATION_REQUIRED_PLACE`, so the place fields appear; switching to pickup removes
   them; sending then succeeds with `governorate == null` and `area == null`, also
   when the places list failed to load (no `profile_areas_failed` message);
   switching back to delivery shows the place fields again.
7. Cart order as pickup: `placeCart` gets `fulfillment: 'pickup'`; the summary shows
   `store_pickup_cart_note`, not the delivery note.
8. Server answers `PICKUP_UNAVAILABLE`: error shown, the choice disappears, the address
   field is back, no navigation.
   With a debt: the fake answers the first pickup send with `InsuranceDebtRequired`
   (the customer agrees to 4 in the dialog), the second with `PICKUP_UNAVAILABLE`.
   After the customer fills the address and sends again, the fake's next `place` call
   has `fulfillment == null` and `insuranceDebtPayment == null`; answering it with
   `InsuranceDebtRequired` shows the dialog with the DELIVERY text
   (`insurance_debt_how`), not the pickup text.
9. Same text sent as delivery then as pickup → two different `requestId`s.
10. `InsuranceDebtRequired` on a pickup: the dialog shows `store_pickup_debt_how`.
    A debt part agreed to for a delivery (the send then failed for another reason)
    is not sent after the customer switches to pickup: the next `place` call has
    `insuranceDebtPayment == null`.

Customer order page and list
11. Pickup `preparing`: body is the pickup text.
12. Pickup waiting: title «طلبك جاهز للاستلام»; `storeOrderPickupBox` shows goods,
    insurance, the debt on its own row (`storeOrderPickupDebt`) and the total; the
    directions button exists when the store has coordinates and opens the map chooser
    (replace `DirectionsButton.launch`); no `storeOrderOffers` button; chat button is
    open; no cancel button; the address tile reads «استلام من المحل».
13. Handed over: «تم تسليم طلبك»; with `canRate` the rating entry shows.
14. No-show: «أُلغي الطلب لأنك لم تستلمه»; NO `storeOrderOtherStore` button.
15. A delivery ready order still shows the offers button and the drivers text.
16. `CustomerStoreOrdersScreen` badge uses the pickup titles.

Store app
17. A pickup in «جديدة» and «قيد التحضير» shows `storeOrderPickupBadge-<id>`; a delivery
    order does not.
18. Preparing pickup: the button reads «جاهز للاستلام»; the dialog shows the pickup
    body (not "للسائقين"); confirming calls `ready` once and shows
    «أُبلغ الزبون أن طلبه جاهز.».
19. Pickup tab: label «استلام من المحل (1)» from `counts.pickup`; the card shows the
    goods price, `storeOrderPickupDebt-<id>` on its own line and
    `storeOrderPickupTotal-<id>`; no `storeOrderHandoverCode-<id>`; step badge
    «جاهز، بانتظار الزبون»; empty tab shows `store_pickup_tab_empty`.
20. «تم التسليم»: tap → confirm dialog names the total (and the debt when there is
    one) → confirm → `pickedUp` called once, success toast, tabs reloaded.
21. No-show gate (the app side of the 1-hour rule), on the store's orders screen with
    a test clock: `var now = DateTime(2026, 12, 22, 10);`
    `StorePickupNoShowGate.clock = () => now;`
    `addTearDown(() => StorePickupNoShowGate.clock = DateTime.now);` and a waiting
    pickup whose `noShowAllowedAt` is `now + 2 minutes`.
    - First: `storeOrderNoShowWait` exists with the text «… 2:00» and there is NO
      `storeOrderNoShow` button in the tree.
    - `now = now.add(const Duration(seconds: 61)); await tester.pump(const Duration(seconds: 1));`
      → the wait text reads «… 0:59», still no button.
    - `now = now.add(const Duration(minutes: 1)); await tester.pump(const Duration(seconds: 1));`
      → `storeOrderNoShow` exists and `storeOrderNoShowWait` does not; a further
      `pump(const Duration(seconds: 5))` leaves no pending timer (the test ends
      without the "Timer is still pending" failure).
    - Tap it → the destructive confirm dialog → confirm → `noShow` called once.
    - Separate case: `noShowAllowedAt == null` → the wait line without a time and no
      button, however far the test clock is moved.
    (`tester.pump(duration)` moves the timers, not `DateTime.now()`: a test that only
    pumps 3 seconds on the real clock cannot pass, which is why the gate has the
    `clock` hook, 10.3.)
22. `noShow` failing with `PICKUP_NO_SHOW_TOO_EARLY` → the server's message is shown.
23. Past tab: handed over → «سلّمته للزبون»; no-show → «الزبون ما إجا» + reason.
24. A ready DELIVERY order still shows its stage badge and hand-over code (regression).
25. Chat button on a waiting pickup is writable (not "قراءة المحادثة").
26. Home screen: `counts.pickup == 2` shows `storePickupOrdersRow` and opens the
    pickup tab; `0` shows nothing.
27. Router: `store_pickup_waiting` → `StoreOrderTab.pickup`; the three customer types
    are in `customerStoreOrderTypes` and `pageFor` opens `StoreOrderScreen`;
    `store_order_ready` still opens the offers.
28. Billing screen: an `insurance_debt` entry and an `insurance` entry show their own
    labels, not «دفعة».
29. Chat notes (`OrderChatScreen(store: true)` with a fake `OrderChatService`, opened
    with only an order id, as the router and the store page open it): a chat payload
    with `fulfillment: 'pickup'` and `open: true` shows `store_pickup_chat_note`; with
    `open: false` shows `store_pickup_chat_closed`; a payload without the field
    shows today's `store_chat_price_note` / `store_chat_closed`.

Tapping a tab in these tests: the store's `TabBar` is scrollable
(`store_orders_screen.dart:465`, `isScrollable: true`, `TabAlignment.start`). With the
fifth tab, «السابقة» (and, in a narrow test view, «استلام من المحل») can lie outside
the 800 px test view, and `tester.tap` on it then misses ("derived an Offset … that
would not hit test"). Before EVERY tap on a tab key, in the new file and in the
existing ones, bring it into view:

```dart
final tab = find.byKey(const Key('storeOrdersTab-past'));   // or -pickup
await tester.ensureVisible(tab);
await tester.pumpAndSettle();
await tester.tap(tab);
await tester.pumpAndSettle();
```

Existing tests that must change (they are part of B's work, not an afterthought:
without these edits `flutter test` is red):

- runtime, the off-screen tab: add the two lines above before the tap on
  `storeOrdersTab-past` in `test/stores_chat_test.dart:243`,
  `test/stores_expiry_test.dart:224`, `test/stores_handover_test.dart:159` (these
  three fail without it: reproduced with only the enum value, the switch arms and
  the tab label added), and, for the same reason and at no cost, in
  `test/stores_contacts_test.dart:164` and `test/stores_stage3_test.dart:799`;
- signatures: add `String? fulfillment` to the `place` overrides in
  `test/stores_stage3_test.dart:140`, `test/stores_price_change_test.dart:132`,
  `test/saved_dropoff_places_test.dart:389` and the `placeCart` override in
  `test/store_cart_customer_test.dart:135`;
- enum: add the `StoreOrderTab.pickup` case to the exhaustive switches in
  `test/stores_stage3_test.dart:201`, `test/stores_chat_test.dart:52`,
  `test/stores_expiry_test.dart:51` (`StoreOrderTab.pickup => false` in these fakes;
  the switches in `stores_price_change_test.dart:66` and
  `store_orders_glance_test.dart:25` have a `_` arm and need nothing);
- any other test that taps a tab or asserts the number or order of tabs and fails in
  the full run: the same two lines. Every Dart file under `test/` is B's to edit
  (A and C never touch them).

The gate for B is the FULL `flutter test` run, green, not only the new file.

Commands (from the repo root):

```
flutter analyze
flutter test test/store_pickup_test.dart
flutter test test/no_dead_code_test.dart
flutter test
```

---

## 14. Implementation order — three packages, no shared file

The contract between them is sections 1–5 and 11 of this file. A goes first (B and C
can start against the contract, but their end-to-end checks need A).

### Package A — server + backend tests

Owns (edits or creates) only:

```
swifora_backend/src/models/StoreOrder.js
swifora_backend/src/models/Store.js
swifora_backend/src/models/StoreBillingEntry.js
swifora_backend/src/models/Notification.js
swifora_backend/src/models/AppFeature.js              (comment)
swifora_backend/src/services/storePickup.js           (new)
swifora_backend/src/services/storePickupFlow.js       (new)
swifora_backend/src/services/storeOrders.js
swifora_backend/src/services/storeHandover.js
swifora_backend/src/services/insurance.js
swifora_backend/src/services/storeBilling.js
swifora_backend/src/services/storeDeletion.js
swifora_backend/src/services/storeOrderChat.js
swifora_backend/src/services/storeRatings.js
swifora_backend/src/services/adminAlerts.js
swifora_backend/src/services/adminPermissions.js
swifora_backend/src/routes/storeOrders.js
swifora_backend/src/routes/stores.js
swifora_backend/src/routes/adminStores.js
swifora_backend/src/routes/adminApi.js
swifora_backend/src/routes/adminDeletedAccounts.js
swifora_backend/src/index.js                          (one sweep line + require)
swifora_backend/integration/store-pickup.integration.js   (new)
swifora_backend/integration/store-orders.integration.js   (counts assertion)
swifora_backend/test/store-pickup.test.js             (new)
```

Order inside A: models → `storePickup.js` → `storeHandover.js` (S1, S2) →
`insurance.js` (5.3–5.5) → `storeBilling.js` (5.4 helper, 5.8) → `storeOrders.js`
(S4, S5) → `storePickupFlow.js` → routes → deletion/chat/ratings → admin routes and
permissions → sweep → tests.
Done means: `npm run check`, `npm test`, the new integration file and
`npm run test:integration` green (from `swifora_backend/`).

### Package B — Flutter

Owns only:

```
lib/services/store_order_service.dart
lib/services/store_service.dart
lib/services/localization_service.dart
lib/services/notification_router.dart
lib/screens/store_order_form_screen.dart
lib/screens/store_order_screen.dart
lib/screens/order_chat_screen.dart
lib/screens/store_orders_screen.dart
lib/screens/store_home_screen.dart
lib/screens/store_billing_screen.dart
lib/widgets/insurance_debt_dialog.dart
lib/widgets/store_pickup_parts.dart                   (new)
test/store_pickup_test.dart                           (new)
test/stores_stage3_test.dart          (place signature, tab switch, tab tap in view)
test/stores_chat_test.dart            (tab switch, tab tap in view)
test/stores_expiry_test.dart          (tab switch, tab tap in view)
test/stores_handover_test.dart        (tab tap in view)
test/stores_contacts_test.dart        (tab tap in view)
test/stores_price_change_test.dart    (place signature)
test/saved_dropoff_places_test.dart   (place signature)
test/store_cart_customer_test.dart    (placeCart signature)
```

and any other Dart file under `test/` that the full run shows needs the "tab tap in
view" lines of 13.2 (no other package edits `test/`). The edits to existing tests
are listed one by one in 13.2; they change no expectation of those tests.
`lib/screens/shop_store_screen.dart` and `pubspec.yaml` are NOT in the list and need
no edit (the chat reads its fulfilment from the server, 9.3; the gate's clock is a
static hook, 10.3).

Order inside B: service + model (9.1) → strings (9.6, 10.6) → router → customer form
→ customer order page → chat notes → store card, tab, home tile, no-show gate →
billing labels → tests (existing ones first, so the full run is green before the new
file is written).
Done means: `flutter analyze` clean and the FULL `flutter test` green.
No version bump, no build (project rule "fix only"): the apps get it with the next build.

### Package C — dashboard

Owns only:

```
swifora_backend/src/views/admin/index.ejs
swifora_backend/src/public/js/main.js
swifora_backend/src/public/js/quick-access.js
swifora_backend/src/public/js/store-pickup.js         (new)
swifora_backend/src/services/adminUiLabels.js         (one line: the clearStoreOldPhones action)
swifora_backend/test/store-pickup-dashboard.test.js   (new)
swifora_backend/test/admin-account-card.test.js       (one new case; the existing ones untouched)
```

`adminUiLabels.js` sits under `services/` but is the dashboard's list of button names:
it must change in the same package as `main.js` `ACTION_PERMISSIONS`, or
`test/admin-activity-log.test.js` fails. A does not edit it.

C depends on A's `stores.pickup` permission, the two `/admin/stores/pickup` routes,
`DELETE /admin/stores/:id/pickup-app/old-phones`, the store file's `pickupApp` and
the new row fields; it does not edit any file of A.
Done means: `npm run check` and `npm test` green (from `swifora_backend/`).

---

## 15. Points for the owner (OWNER TO CONFIRM)

1. **Automatic close after 24 hours** (section 8). Proposed: a pickup nobody closed
   24 h after it was ready is closed by the server exactly like «الزبون ما إجا»
   (nothing charged to anyone), both sides are told to contact support if the goods
   were in fact handed over, and the team gets a dashboard alert. To confirm: keep it
   or not, and the 24 hours. Without it an unclosed order blocks the customer from
   ordering at that store again.
2. **Reminder to the store after 1 hour** («الزبون لم يستلم طلبه بعد», once). No money
   effect; drop it if unwanted.
3. **The store does not see the customer's phone number**, as today. Instead the
   order's chat stays open until «تم التسليم» / «الزبون ما إجا». To confirm, or ask
   for the number to be shown on pickup orders.
4. **Customer cannot cancel after the store pressed ready** (same rule as today for
   store orders); the way out is the chat, the store's «الزبون ما إجا» after the hour,
   or the team.
5. **Rating**: a pickup can be rated only after «تم التسليم».
6. **Hidden at a store while any phone is known to run an old copy of its app**
   (section 2.2). The phone stops counting when it is updated (at once), after
   **30 days** without use, or when the team presses «مسح الجوالات القديمة» in the
   store's file. To confirm: the 30 days (shorter = a store with a quiet week could
   get a pickup order on a phone that cannot finish it; longer = a store that threw
   an old phone away waits longer unless it tells the team), and that staff with
   «تعديل بيانات متجر» may press the button. Forcing the update of the pickup build
   removes the whole case.
7. A pickup order is listed under the customer's orders from stores, not in
   «تقرير الطلبات» (which lists delivery orders only).
8. **Stores on a build from before 2026-12-11** (it sends no phone id): after such a
   store updates, the server cannot tell that the updated phone is the same one, so
   pickup appears there only after 30 days or after the team's «مسح الجوالات
   القديمة». To confirm that this is acceptable, or to decide to clear those stores
   by hand as they update.
9. **A pickup that still lands on an old phone** (rare, section 12): the store's
   «جاهز» is refused with "update the app", the team gets a dashboard alert once for
   that order and the order's row shows a warning; nothing is cancelled by itself.
   To confirm, or ask for the order to be cancelled automatically instead.

## 16. Changes made after the review (2026-12-23) — these override the sections named

- 10.3: the «الزبون ما إجا» gate counts on the server's clock (offset taken from `pickup.serverNow` when sent, else the answer's HTTP `Date` header), not on the phone's clock; a `PICKUP_NO_SHOW_TOO_EARLY` refusal re-syncs it.
- 9.x / 10.x texts: the agree window, the store's price note, the open-order notice and the pickup ready box have pickup wordings (`store_pickup_agree_body`, `store_pickup_price_note`, `shop_open_order_body_pickup`, store town beside the governorate). Unsold pickups in «السابقة» show no "collect" lines.
- 11.2: the store file and the stores list also carry `orders.pickupWaiting` (ready pickups not closed), counted in «عند المتجر الآن».
- 11.3: `GET /admin/stores/:id` also answers `pickupEnabled`; the store file says so when the global switch is off.
- 11.5: the switch is not disabled for staff without `stores.pickup`: the server refuses and the owner is asked (the dashboard-wide rule).
- Staff log: `pickupApp` is never diffed or stored (no device hash in the log); clearing old phones logs the number of phones cleared.
- Deletion requests: a customer with a waiting pickup gets a pickup wording (`storePickupsInProgress`).
- 3.x / 15.3 (the owner, 2026-12-23): the store of a pickup sees the customer's number, with a call button, from the agreed price (`preparing`) until the order closes: `customer.phone` of the store's view (`storePickup.customerPhoneForStore`). Never on a new or priced order, a closed one, or a delivery. The form and the agree note tell the customer.
- The agree note of a pickup (`store_pickup_agree_warning`) does not speak of a violation: not collecting is not recorded as one.
