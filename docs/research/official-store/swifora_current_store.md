# What Swifora already has for stores (codebase inventory, 2026-12-15)

Scope: a read-only study of the repository at `C:/Users/hammo/Projects/Delivery/swifora` (branch `feat/redesign-clear`). Sources are repository file paths, not URLs. "Inference" marks my reading; facts come from the cited file.

## 1. Data models: what fields exist

### Takeaway
A store is a profile (name, section, description, phone, governorate/area, map point, open switch, display-only hours, rating totals, billing plan) attached to a `User` with role `store`. There is no model for items, products, menus, prices per item, offers/discounts or store pictures. An order holds only free text plus one total goods price.

### Cited Findings
- `Store` fields: `userId` (unique, role-`store` User), `name` (max 60), `sectionId`, `logoUrl` (kept only so old logos can be deleted, "Never sent out"), `description` (max 300), `phone`, `governorate`, `area`, `location {lat,lng}`, `open` (Boolean, default false), `hours` (Mixed, null or 7 days Saturday first, each `[]` or 1-2 `{from,to}` ranges), `ratingSum`, `ratingCount`, `billing {plan none|subscription|commission, subscriptionAmount, commissionType percent|fixed, commissionValue, enabled, cycleDays 30, cycleStartedAt, cycleEndsAt, graceEndsAt, frozenAt, openAtFreeze, lastReminderAt, codeFailures, codeLockedUntil, pendingPlan}`, `approvedAt`, `createdAt` — [Store.js](../../../swifora_backend/src/models/Store.js)
- `StoreSection` fields: `name` (max 40), `imageUrl`, `sortOrder`, `active`, `createdAt`, `updatedAt`. One store belongs to one section — [StoreSection.js](../../../swifora_backend/src/models/StoreSection.js)
- `StoreOrder` statuses: `pending, priced, preparing, ready, refused, cancelled, expired`. Fields include `storeId`, `storeUserId`, `customerId`, `description` (free text, required, max 1000, comment: `"2 شاورما وبيبسي"`), `phone`, `location` (text, max 500), `dropoff {lat,lng}`, `goodsPrice` (one number), `insuranceFee`, `debtCharge`, `pendingGoodsPrice`/`pendingPriceNote`/`pendingPriceAt`, `previousGoodsPrice`, `priceNote`, `refuseReason`, `cancelledBy`, `cancelReason`, `orderId` (the delivery `Order`), timestamps per step, `handoverCode`/attempts/lock, `pickedUpAt`, `deliveredAt`, delivery-cancel fields, `noDriverAlertAt`, return fields (`returnStartedAt`, `returnedAt`, `returnCode`, attempts, lock, `returnRefusedAt`, `returnAlertAt`), `expiredWaitingFor`, `clientRequestId` — [StoreOrder.js](../../../swifora_backend/src/models/StoreOrder.js)
- No line-item array exists on `StoreOrder`; the only goods data is `description` (string) and `goodsPrice` (number) — [StoreOrder.js](../../../swifora_backend/src/models/StoreOrder.js)
- The delivery `Order` made at "ready" carries `storeOrderId`, `storeName`, `goodsPrice`, `storeInsuranceFee`, and `storeItems` (a String, max 2000: "What the customer asked the store for, on its own") — [Order.js](../../../swifora_backend/src/models/Order.js) lines 112-129
- `StoreRating`: `storeOrderId` (unique: one per order), `storeId`, `storeUserId`, `customerId`, `rating` 1-5, `comment` (max 500), `createdAt` — [StoreRating.js](../../../swifora_backend/src/models/StoreRating.js)
- `StoreBillingEntry` kinds: `commission, subscription, adjustment, payment, insurance`; fields `amount`, `storeOrderId`, `goodsPrice`, `rateType`, `rateValue`, `vat`, `vatPercent`, `periodFrom/To`, `method` (`manual_admin|store_code|store_code_partial`), `adminId`, `note`, `invoiceId`, `voidedAt`, `voidReason`, `creditedAt`. Unique: one commission per store order, one subscription per cycle — [StoreBillingEntry.js](../../../swifora_backend/src/models/StoreBillingEntry.js)
- `StoreInvoice`: `number`, `code` (SINV-...), store snapshot (name, publicId, phone, governorate, area), company tax details, `lines[] {kind, at, amount, description, storeOrderId, goodsPrice, vat}`, `plan`, `vatPercent`, `vatTotal`, `totalDue`, `paidAmount`, `remaining`, `partial` — [StoreInvoice.js](../../../swifora_backend/src/models/StoreInvoice.js)
- `PendingStore` (sign-up waiting for approval): `ownerName`, `email`, `password`, `storeName`, `sectionId`, `logoUrl` (legacy only), `description`, `phone`, `governorate`, `area`, `location`, `commissionPlan` (`per_order|subscription`), `banMatch`, email-verification fields — [PendingStore.js](../../../swifora_backend/src/models/PendingStore.js)
- `StorePaymentCode`: hashed one-time code, `kind full|partial`, `amount`, `graceDays`, expiry — [StorePaymentCode.js](../../../swifora_backend/src/models/StorePaymentCode.js)
- `Offer` is the driver's delivery-price offer on an `Order` (`price`, `estimatedTime`, `status`), not a store promotion — [Offer.js](../../../swifora_backend/src/models/Offer.js)
- Store pictures removed: "A store has no picture or logo, neither at sign-up nor in the app (the owner, 2026-12-08): the app shows its section's icon instead" — [requirements.md](../../stores/requirements.md) item 9; register route reads a legacy "logo" "in memory and dropped, never stored" — [routes/stores.js](../../../swifora_backend/src/routes/stores.js) lines 95-100
- Pictures that do exist: section images (`StoreSection.imageUrl`, uploaded via dashboard) and customer/store chat images (`StoreOrderChatImage`, stored in MongoDB, removed after a year) — [StoreSection.js](../../../swifora_backend/src/models/StoreSection.js); [StoreOrderChatImage.js](../../../swifora_backend/src/models/StoreOrderChatImage.js)
- Hours are "DISPLAY ONLY: whether the store takes orders stays its own switch (Store.open); nothing here opens or closes a store" — [services/storeHours.js](../../../swifora_backend/src/services/storeHours.js) header

### Inferences
- An "official store" with a catalogue would need new collections (e.g. items/products, categories inside a store, prices, availability, images, offers) and a structured line-item field on `StoreOrder`; none exist today.
- `logoUrl` is still in the schema, so re-enabling a store logo would be a product decision more than a schema change, but the upload path for store logos is deliberately disabled.

### Gaps
- No model for item, product, menu, category-within-store, discount, coupon, minimum order, delivery zone, or prep time was found (searched models directory and grepped for catalog/product/menu/صنف/أصناف/منيو/خصم/كوبون).

## 2. The order flow today

### Takeaway
Confirmed: free-text order -> store prices it (or refuses) -> customer agrees (or cancels) -> store prepares -> "جاهز للتسليم" creates an ordinary delivery `Order` that drivers bid on -> 4-digit hand-over code at pick-up -> customer's delivery code at drop-off; returns use a store return code. The platform never holds goods money.

### Cited Findings
- Owner decisions (2026-12-04): "The customer writes the order freely ... There is no product catalogue." Flow: store first, store writes goods price or refuses, customer agrees (may cancel only before agreeing), store presses "جاهز للتسليم", order goes to drivers, customer picks a driver offer, driver pays the store goods price on pick-up and collects goods + delivery from the customer — [requirements.md](../../stores/requirements.md) items 4-5
- "The platform is only a go-between ... it never holds or moves the money between customer, store and driver" — [requirements.md](../../stores/requirements.md)
- Time limits: store has 10 minutes to price/refuse a new order, customer 30 minutes to agree; otherwise `expired`. Max goods price 10,000 ₪, rounded to agorot — [services/storeOrders.js](../../../swifora_backend/src/services/storeOrders.js) lines 29-50
- Creation: `POST /store-orders` (customer) validates `storeId`, `description` (required, ≤1000), `phone`, `location` (≤500), optional `dropoff`, insurance-debt handling; refuses if store closed or frozen (`STORE_CLOSED`) or if the customer already has an open order there (`STORE_ORDER_OPEN`) — [routes/storeOrders.js](../../../swifora_backend/src/routes/storeOrders.js) lines 409-532
- Pricing sets `status: 'priced'`, `goodsPrice`, and an `insuranceFee` from the insurance service; agreeing (with `seenPrice` guard against a changed price) sets `preparing` and books commission and insurance — [services/storeOrders.js](../../../swifora_backend/src/services/storeOrders.js) `priceStoreOrder`, `agreeToStoreOrder`
- Price change by the store ("تعديل السعر") until ready: before agreement replaces the price and restarts 30 min; after agreement waits for customer's yes/no (30 min), and "ready" is blocked meanwhile; accepted change rebooks commission — [requirements.md](../../stores/requirements.md) "Decided while building"; [services/storeOrders.js](../../../swifora_backend/src/services/storeOrders.js) `changeStoreOrderPrice`, `markStoreOrderReady`
- At "ready" a delivery `Order` of `type: 'product'` is created in a transaction; its `description` is text: store name/place, the customer's free text, and "ثمن البضاعة X ₪ ... يدفعه السائق للمتجر عند الاستلام"; `storeItems` = the free text sliced to 2000 chars; then `announceOrderToDrivers` — [services/storeOrders.js](../../../swifora_backend/src/services/storeOrders.js) `deliveryOrderFields`, `markStoreOrderReady`
- Hand-over: store card shows a 4-digit code; driver types it at pick-up (5 wrong tries -> 15 min lock); no offer in 10 min -> everyone told, order widened to whole governorate, dashboard alerted — [services/storeHandover.js](../../../swifora_backend/src/services/storeHandover.js) header and constants
- Return code (owner, 2026-12-13): after "customer does not answer" a wait, then "استرجاع"; store gets a return code and either takes goods back (pays driver back, no commission owed) or refuses (goods stay with driver, store keeps owing commission); team alerted if store does neither — [services/storeReturns.js](../../../swifora_backend/src/services/storeReturns.js) header
- Store endpoints: `GET /store-orders/store?tab=new|preparing|with_driver|past`, `PUT /store/:id/price|refuse|cancel|price-change|ready|returned|refuse-return`. Customer endpoints: `POST /`, `GET /`, `GET /:id`, `PUT /:id/agree`, price-change answers, `PUT /:id/cancel`, `POST /:id/rating` — [routes/storeOrders.js](../../../swifora_backend/src/routes/storeOrders.js)
- Chat customer<->store open in `pending, priced, preparing`; text and pictures; "What is agreed in the chat does not change the price the store wrote" — [services/storeOrderChat.js](../../../swifora_backend/src/services/storeOrderChat.js)
- One open order per customer per store; "A forgotten item goes in that order's chat" — [requirements.md](../../stores/requirements.md) 2026-12-08 entry

### Inferences
- Because the store types one total price after reading free text, there is a manual negotiation step on every order (10 + up to 30 minutes of waiting). A catalogue with fixed prices could let the order be priced at creation, but would conflict with the current "store sets the price" step, the price-change flow and the `seenPrice` guard; these would need redesign, not just extension.

### Gaps
- None for the flow itself; I did not trace every notification type.

## 3. What the customer sees

### Takeaway
تسوّق entry -> sections (with search over sections and store names) -> section's store list (starts with the customer's governorate, switchable; name search across all governorates; open first) -> store page (section icon, name, open/closed badge, rating, description, place, hours card, next opening) -> free-text order form -> live order screen with price agreement, countdowns, chat, then driver offers.

### Cited Findings
- Screens: `shop_sections_screen.dart` (651 lines), `shop_stores_screen.dart` (405), `shop_store_screen.dart` (473), `store_order_form_screen.dart` (495), `store_order_screen.dart` (1374, also `CustomerStoreOrdersScreen`) — [lib/screens](../../../lib/screens)
- Sections screen: search finds sections and, from two letters, stores by name in every section and governorate (owner, 2026-12-12) — [shop_sections_screen.dart](../../../lib/screens/shop_sections_screen.dart) lines 19-25
- Store list: "starts with the customer's governorate, which they can change; a search by name looks in every governorate. Open stores come first." — [shop_stores_screen.dart](../../../lib/screens/shop_stores_screen.dart) lines 16-18; server: `GET /stores/list?sectionId&governorate&q&page` (20 per page, sort `open desc, name`) and `GET /stores/search?q` (≥2 letters, Arabic letter variants matched) — [routes/stores.js](../../../swifora_backend/src/routes/stores.js); [services/storeNameSearch.js](../../../swifora_backend/src/services/storeNameSearch.js)
- What a customer receives per store: id, name, sectionId/sectionName, description, governorate, area, location, open, `nextOpening` (when closed), rating summary, publicId, verified badge; not phone or owner — [routes/stores.js](../../../swifora_backend/src/routes/stores.js) `customerStore`
- Store page adds `hours` and `openOrderId` (shows "عندك طلب مفتوح" instead of ordering) — [routes/stores.js](../../../swifora_backend/src/routes/stores.js) `GET /:id`; [shop_store_screen.dart](../../../lib/screens/shop_store_screen.dart) lines 440-446
- Store logo widget shows the section's icon in a circle: "A store has no picture (the owner, 2026-12-08)" — [shop_store_screen.dart](../../../lib/screens/shop_store_screen.dart) lines 20-23
- Order form: free text "(... there is no product catalogue)", delivery address and phone; asks governorate/city once when the account has none — [store_order_form_screen.dart](../../../lib/screens/store_order_form_screen.dart) lines 25-34
- Sections endpoint returns each section's `storesCount` (app shows e.g. "أكثر من 80 متجراً") — [routes/stores.js](../../../swifora_backend/src/routes/stores.js) `GET /sections`
- Feature switch: `GET /stores/status` returns `enabled: true` always ("Always on (owner, 2026-12-12)") — [routes/stores.js](../../../swifora_backend/src/routes/stores.js) lines 69-77

### Inferences
- The customer can browse stores but not what a store sells; the only "content" on a store page is a ≤300-char description.

### Gaps
- I did not verify sorting by distance; code shows sorting by open status and name only (no distance-based ordering found in `routes/stores.js`).

## 4. What the store owner has

### Takeaway
A separate store account type with sign-up (approved by staff), home with open/closed switch and today's counts, four order tabs, price/refuse/ready/price-change, hand-over and return codes, chat, ratings page, billing page with payment code and invoices, hours editor, account page, notifications, support and reports. No catalogue editing, no monthly sales report found, and no self-edit of description/phone.

### Cited Findings
- Screens: `store_register_screen.dart`, `store_home_screen.dart` (1016), `store_orders_screen.dart` (1291), `store_hours_screen.dart`, `store_ratings_screen.dart`, `store_billing_screen.dart` (828, incl. invoice screen), `store_account_screen.dart`, `store_location_picker_screen.dart` — [lib/screens](../../../lib/screens)
- Sign-up fields: store name, section (from all sections, with icons and search), description, phone, governorate and area, map point, owner name, email, password; reviewed in dashboard — [store_register_screen.dart](../../../lib/screens/store_register_screen.dart) lines 58-61; [routes/stores.js](../../../swifora_backend/src/routes/stores.js) `POST /register`
- Order tabs: new (pending + priced), preparing, with_driver, past (latest 30) — [routes/storeOrders.js](../../../swifora_backend/src/routes/storeOrders.js) `GET /store`; [store_orders_screen.dart](../../../lib/screens/store_orders_screen.dart) lines 340-346
- Store pricing UI is a single "goods price" dialog (`_GoodsPriceDialog`) — [store_orders_screen.dart](../../../lib/screens/store_orders_screen.dart) lines 1114-1122
- Today's figures only: `counts.todayOrders` and `counts.todaySales` (orders the customer agreed to, not cancelled or returned) — [routes/storeOrders.js](../../../swifora_backend/src/routes/storeOrders.js) lines 206-235
- Open/close: `PUT /stores/me/open` (refused while billing-frozen); hours: `PUT /stores/me/hours` — [routes/stores.js](../../../swifora_backend/src/routes/stores.js)
- Account page: "The name, section and place are changed through support (the team approves them); the store changes its password itself" — [store_account_screen.dart](../../../lib/screens/store_account_screen.dart) lines 19-22; no `PUT /stores/me` profile endpoint exists (only `/me/open`, `/me/hours`, billing) — [routes/stores.js](../../../swifora_backend/src/routes/stores.js)
- Home page tiles: past orders, ratings, billing ("حسابي مع المنصة"), store info; top bar has report button (report a customer or driver) — [store_home_screen.dart](../../../lib/screens/store_home_screen.dart) lines 470-490, 819-855
- Ratings: average, star distribution, comments with first names — [routes/stores.js](../../../swifora_backend/src/routes/stores.js) `GET /me/ratings`
- Billing: plan, owed, cycle/deadlines, code box, invoices; store may switch plan only when nothing is owed — [store_billing_screen.dart](../../../lib/screens/store_billing_screen.dart) lines 17-20; [routes/stores.js](../../../swifora_backend/src/routes/stores.js) `/me/billing*`
- One account = one store; branches are separate unlinked accounts — [requirements.md](../../stores/requirements.md) item 10

### Inferences
- Discrepancies between the requirements doc and the code (worth flagging in the report):
  - Req 11.1 says "the app opens and closes the store by its hours"; code says hours are display only — [requirements.md](../../stores/requirements.md) vs [services/storeHours.js](../../../swifora_backend/src/services/storeHours.js).
  - Req 11.5 asks for "orders today and this month, total sales"; only today's count and sales were found in the store order endpoint (inference from `routes/storeOrders.js`; I did not find a month report for stores).
  - Req 11.8 says the store changes its own picture, description, phone and hours; code allows only hours (picture removed, description/phone via the team).
  - Req 16 on/off switch; code now always returns enabled.

### Gaps
- I did not read every widget (e.g. `lib/widgets/store_report.dart`, `store_hours_view.dart`) in full.

## 5. What the dashboard has for stores

### Takeaway
Pages for stores list/file, store requests, sections, store orders (with chat reading and admin cancel), store billing, and store reports; staff can add a store directly, edit profile, freeze/activate, close now, change password, verify badge, delete, set plan, record payments/adjustments, generate payment codes and open invoices.

### Cited Findings
- Dashboard pages: `page-stores`, `page-store-requests`, `page-store-sections`, `page-store-orders`, `page-store-billing`, `page-store-reports` — [views/admin/index.ejs](../../../swifora_backend/src/views/admin/index.ejs) lines 528, 704-761
- Admin API: sections `GET/POST/PUT/DELETE /sections` (with image upload); requests `GET /requests`, approve, reject; `POST /` add store directly (owner, 2026-12-12: "as «إضافة سائق»", active at once, first password must be changed); `GET /` list; `GET /billing`; `GET /orders`, `POST /orders/:id/cancel`, `GET /orders/:id/chat` (+images); `GET/PUT /:id/billing`, payments, adjustments, code, invoices; `GET /:id` store file; `PUT /:id/profile|status|password|account-verified|close`; `DELETE /:id` — [routes/adminStores.js](../../../swifora_backend/src/routes/adminStores.js)
- Store file returns details, hours (read-only), owner, email state, status, order counts (total/active/ready/last) and latest 20 ratings — [routes/adminStores.js](../../../swifora_backend/src/routes/adminStores.js) lines 787-842
- Profile edit by staff: name, section, phone, description, owner name and email; "Its place and map point stay as approved" — [routes/adminStores.js](../../../swifora_backend/src/routes/adminStores.js) lines 844-901
- Front-end functions: `loadStoresList`, `openStoreFile`, `renderStoreFile`, `openEditStore`, `freezeStore`, `closeStoreNow`, `cancelStoreOrderByAdmin`, `loadStoreOrders`, `loadStoreBilling`, `renderStoreBillingDetail`, `recordStoreBillingPayment`, `loadStoreReports`, `fillAddStoreSections`, `openAddStorePanel` — [public/js/main.js](../../../swifora_backend/src/public/js/main.js) (11,933 lines; functions around 1930-2000, 5606, 9412-10217)
- Store sections seeded/extended: 20 more sections added 2026-12-08 via `npm run stores:add-sections` (e.g. حلويات، قهوة وكافيهات، لحوم ودواجن، إلكترونيات وجوالات، قطع سيارات) — [requirements.md](../../stores/requirements.md)

### Inferences
- Nothing in the dashboard manages a store's items, menu, prices or offers, because no such data exists.

### Gaps
- Req 15.10 "Store documents (licence and others), added by staff" — no documents/licence handling found in `routes/adminStores.js` or the store parts of `index.ejs` (grep for documents/licen). Likely not built; not confirmed against driver document code.

## 6. Anything planned about items, products, menu, catalogue, offers

### Takeaway
Nothing is planned; the only mention is an explicit owner decision against a catalogue.

### Cited Findings
- "There is no product catalogue." — [requirements.md](../../stores/requirements.md) item 4, repeated in the order form comment — [store_order_form_screen.dart](../../../lib/screens/store_order_form_screen.dart) lines 25-28
- Grep over `docs`, `lib`, `swifora_backend/src` for catalog/catalogue/products/menu item/صنف/أصناف/منيو/كتالوج/discount/promo/coupon/خصم/كوبون/متجر رسمي returned no store-related hits other than the line above (hits for "catalog" were `LocationCatalog`, a place-names helper; "MenuItem" hits were Flutter `DropdownMenuItem`).
- "عرض"/"Offer" in the code means a driver's delivery-price offer (`Offer` model, `order_offers_screen.dart`), not a store promotion — [Offer.js](../../../swifora_backend/src/models/Offer.js)
- "Not decided yet": the sign-up account-type name, and whether customers of a refused/frozen store get a notice — [requirements.md](../../stores/requirements.md)
- The closest thing to structured items is `Order.storeItems` — still a free-text string — [Order.js](../../../swifora_backend/src/models/Order.js)

### Inferences
- An "official store" (catalogue, item prices, pictures, offers) would reverse the 2026-12-04 "no catalogue" and 2026-12-08 "no picture" owner decisions; the report should present it as a new owner decision.

### Gaps
- No design notes, mockups or tickets about a catalogue were found in `docs/` (only `docs/stores/requirements.md` covers stores; `docs/ux` not searched exhaustively for store items).

## 7. Store commission model and the effect of structured orders

### Takeaway
Each store is on no fees, a 30-day subscription (default 149 ₪, VAT 0) or a per-order commission (percent of goods price or fixed, default from platform settings, VAT 16% on top), booked when the customer agrees to the price, rebooked on accepted price change, voided on delivery cancel or return. It depends only on `goodsPrice`, so itemised orders would feed it unchanged as long as a single goods total is kept.

### Cited Findings
- `commissionFor(store, goodsPrice)`: 0 unless plan is commission; fixed = `commissionValue`, percent = `goodsPrice * value / 100`; capped at the goods price — [services/storeBilling.js](../../../swifora_backend/src/services/storeBilling.js) lines 107-115
- `bookStoreCommission`: creates a `commission` entry with `amount = share + VAT` (VAT from plan settings), `goodsPrice`, `rateType`, `rateValue`, at `agreedAt` — [services/storeBilling.js](../../../swifora_backend/src/services/storeBilling.js) lines 381-400
- Booked at agreement (owner, 2026-12-08; earlier at "ready"), taken off if the delivery is cancelled or goods come back; accepted price change -> commission follows new price (difference line if already invoiced) — [requirements.md](../../stores/requirements.md); [services/storeBilling.js](../../../swifora_backend/src/services/storeBilling.js) `rebookStoreCommission`, `voidStoreCommission`
- Plans (owner, 2026-12-09): `per_order` "(1 ₪ by default), with VAT added on top (16% by default)"; `subscription` "a fixed amount each 30-day cycle (149 ₪ by default) ... VAT 0" — [services/commissionSettings.js](../../../swifora_backend/src/services/commissionSettings.js) lines 28-41
- Store picks plan at sign-up (`PendingStore.commissionPlan`), may change in-app only when nothing is owed; subscription starts a new month at once — [services/storeBilling.js](../../../swifora_backend/src/services/storeBilling.js) `changeStorePlan`, `approvedStoreBilling`
- Collection: per-store cycle, notice, 3 days' grace with daily reminder, then frozen (closed, cannot open, customers cannot order); payment by 8-digit dashboard code (24 h, 5 wrong -> 1 h pause) or recorded by staff; partial payments give 1-30 days; invoice per payment — [requirements.md](../../stores/requirements.md); [services/storeBilling.js](../../../swifora_backend/src/services/storeBilling.js) header
- Insurance: an `insuranceFee` is added on top of goods price at pricing; the driver pays it to the store and the store owes it to the platform (`insurance` billing entry, voided with the commission) — [StoreBillingEntry.js](../../../swifora_backend/src/models/StoreBillingEntry.js); [services/storeOrders.js](../../../swifora_backend/src/services/storeOrders.js)
- Drivers' commission is unchanged by stores — [requirements.md](../../stores/requirements.md) item 12

### Inferences
- If orders became itemised, the simplest compatible path is to compute `goodsPrice` as the sum of line items and keep billing keyed on that total; ledger, invoices (`lines[].goodsPrice`) and the VAT logic would not need to change.
- A fixed catalogue price would make the platform's percentage commission predictable at order time, and could let commission be booked at checkout instead of at "agree"; that changes the owner's 2026-12-08 booking rule.
- Per-item commission rates, discounts/offers funded by the store or the platform, or item substitutions ("we have no 1.5 L") would need new rules: today substitutions happen in chat plus a store price change.
- Since money moves cash via the driver, a catalogue does not by itself require online payment; the "platform never holds money" rule can stay.

### Gaps
- I did not read the default `perOrder` type/value in `DEFAULT_COMMISSION` beyond the comment "1 ₪ by default"; whether stores and drivers share the same per-order setting was not fully traced (the code uses one `getPlanSettings().perOrder` for both, per `approvedStoreBilling`).
