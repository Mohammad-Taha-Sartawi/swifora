# Stores (تسوّق): the owner's decisions

Agreed with the owner on 2026-12-04, one question at a time. This is what
the stores feature is; the design and the build follow it. Built on branch
`feature/stores`, tried on the staging copy (removed 2026-12-15) and merged
into the live app only when the owner says so, behind an on/off switch in
the dashboard.

The platform is only a go-between, as it is between customers and drivers:
it never holds or moves the money between customer, store and driver.

## For the customer

1. A new entry in the app, **"تسوّق"**. It shows the store sections
   (مطاعم، سوبرماركت، مخابز، صيدليات، ملابس وأحذية…). A section opens the
   list of its stores with a search box.
2. The list starts with the customer's governorate; the customer can switch
   governorate, and the search finds a store by name in any governorate and
   lets them order from it.
3. A store shows its name, picture, short description and location; open,
   or closed (shown as closed, no ordering). Its rating (stars) is shown
   under its name.
4. The customer writes the order freely ("2 شاورما وبيبسي"), as orders are
   written today. There is no product catalogue.
5. Flow of a store order:
   1. The order goes to the store first.
   2. The store accepts it and writes the price of the goods (or refuses it).
   3. The customer agrees to the price; only then the store starts
      preparing. Before agreeing the customer may cancel; after agreeing
      there is no cancelling.
   4. The store presses **"جاهز للتسليم"**: its part is over. The customer
      is notified ("طلبيتك جاهزة للتسليم") and may rate the store.
   5. The order goes out to the drivers as if the customer had asked for a
      delivery. The drivers' offers go to the customer, who chooses one, as
      today. The store has nothing to do with the offers.
   6. The driver pays the store the goods price on pick-up, and takes the
      goods price plus the delivery price from the customer.
6. Chat between the customer and the store from the order until "جاهز";
   after that the chat is with the driver, as today.
7. Rating the store: 1-5 stars, shown to customers. Offered when the order
   is ready; still possible after delivery; one rating per order (the
   owner did not object to keeping it open after delivery). The driver is
   rated as today.

## For the store

8. A store registers from the same Swifora app, as its own account type
   ("متجر"), with its own email: like a driver, it is not a customer
   account. The owner approves or refuses it from the dashboard, as with
   drivers.
9. Registration asks for: store name, section (from the owner's list),
   short description, store phone, governorate and area, location on the
   map, owner's name. More can be added later. A store has no picture or
   logo, neither at sign-up nor in the app (the owner, 2026-12-08): the app
   shows its section's icon instead.
10. Every store account is one store. A business with several branches has
    one independent account per branch; there is no link between them and
    each sees only its own reports.
11. The store's screens:
    1. Open/closed switch and opening hours: the app opens and closes the
       store by its hours, and the store can close at any time by hand.
    2. New orders, with a sound like the driver's; accept and write the
       price, or refuse.
    3. Orders being prepared, each with "جاهز للتسليم" and the chat with
       the customer.
    4. Past orders.
    5. Reports: orders today and this month, total sales through the app.
    6. What it owes (subscription or commission), the due date, and where
       to enter the payment code.
    7. Its rating: stars and customers' comments.
    8. Its details: picture, description, phone and hours it changes
       itself; name, section and location changes need the owner's
       approval.

## Money

12. Drivers' commission stays exactly as it is; stores do not change it.
13. Each store pays the platform, chosen per store from the dashboard:
    - a fixed monthly subscription, or
    - a commission on every order, per store either a percentage of the
      goods price or a fixed amount per order.
14. Collecting it works exactly as for drivers: the calendar month, a
    notice in its last 3 days, then, unpaid as the next month starts (the
    owner, 2026-12-24), frozen (no new orders, customers see it as
    temporarily closed; orders already taken are finished), payment code
    from the dashboard or a payment recorded there, partial payments,
    invoices.

## Dashboard

15. Like the drivers' pages, fitted to stores:
    1. New store requests: approve or refuse.
    2. All stores and their details.
    3. Suspend or block a store.
    4. Edit a store's details (and approve the changes stores ask for).
    5. Per store: subscription or commission, and how much.
    6. Each store's orders and counts.
    7. What each store owes, and recording payments.
    8. The sections: add, rename, change picture, remove, order.
    9. Store ratings.
    10. Store documents (licence and others), added by staff in the
        dashboard, as for drivers.
16. An on/off switch for the whole feature; it goes live switched off.

## Decided while building

- The تسوّق entry is a card under the main "إنشاء طلب جديد" card on the
  customer's home, naming the first sections; it shows only while the
  stores are on and have a visible section (the owner chose it from three
  placements, 2026-12-04).
- A newly approved store starts closed until it opens itself.
- The customer sees a store's name, picture, description, place and
  whether it is open; not its phone or its owner.
- Phones on a store order (the owner, 2026-12-07): the driver sees the
  store's full number from the moment the order shows up, with a call
  button; the store sees the driver's name and number once the customer
  accepts the driver's offer. Neither is private. The customer's number
  keeps its usual masking until the customer accepts an offer.
- «استلام من المحل» (the owner, 2026-12-23): no driver calls the customer,
  so the store sees the customer's number once the price is agreed, until
  the order closes. On a delivery it still does not.
- The store sees its driver at once: when the delivery order changes
  (an offer accepted or taken back, cancelled, started, delivered), the
  store's and the customer's open screens reload.
- The highest goods price a store can write stays 10000 ₪ (the owner,
  2026-12-07).
- The hand-over between store, driver and customer (the owner, 2026-12-07,
  from the options offered):
  - The store's orders get a tab "مع السائق" between "قيد التحضير" and
    "السابقة": ready orders the driver has not picked up yet. Their badge
    follows the delivery: waiting for a driver, the driver on the way,
    picked up, delivered.
  - The store is notified when a driver is accepted, when the driver
    picks the goods up and when the customer has them.
  - A hand-over code: the store's card shows a 4-digit code; the driver
    types it when picking up (and paying the goods price). That starts
    the delivery.
  - Once the store pressed "جاهز للتسليم" the customer cannot cancel the
    whole order; to cancel anyway they give a reason, the store is told
    and the dashboard records it against the customer.
  - No offer within 10 minutes: the customer and the store are told, the
    order goes out wider, and the dashboard is alerted.
  - A driver who cannot deliver before pick-up: the order goes back to the
    drivers and the store is told. After pick-up: the driver brings the
    goods back to the store, which confirms "استلمت البضاعة المرتجعة" (and
    pays the driver back the goods price); each step is recorded.
- Store billing, like the drivers' (items 13 and 14; the owner,
  2026-12-07), as built:
  - Per store in the dashboard ("حسابات المتاجر", or "حسابه مع المنصة"
    in the store's file): no fees, a subscription every month (the
    calendar month by default, or a length in days), or a commission per order (a percentage of the goods
    price, or a fixed amount, never more than the goods price).
  - A commission is booked when the customer agrees to the store's price,
    as a driver's is when the customer accepts the driver's offer (the
    owner, 2026-12-08; it was booked at "جاهز للتسليم" before), and taken
    off if that delivery is cancelled or the goods come back.
  - Collection is switched on per store. The subscription is owed when a
    month starts (a first month begun inside it: the days left). Anything
    owed brings a notice in the last 3 days of the month (a reminder each
    day), to pay before it ends; unpaid on day 1 of the next month the
    store is frozen: closed, it cannot open itself, customers cannot
    order. Paying in full reopens it as it was; the months keep their
    dates. What comes after a payment in those last days, or when nothing
    was owed as they started, is due with the next month
    (services/billingMonth.js).
  - Payment: recorded in the dashboard, or an 8-digit code from the
    dashboard (one store, once, 24 hours; 5 wrong codes pause it for an
    hour) typed in the store's "حسابي مع المنصة". A partial payment while
    due or frozen gives the store a number of days (1 to 30) for the
    rest. The team can add or take off an amount with a reason.
  - Every payment issues an invoice (SINV-000001...) with its lines; the
    store and the dashboard can open it.
  - Its own permissions: view, plan, record payments and adjust, make
    codes; they count as money permissions.
- The store's account menu, like customers' and drivers': its details,
  change password, suggestions, settings (language, appearance), the
  policies and signing out. Details changes go through the team.
- The customer's delivery code ("رمز الاستلام", 2026-12-07), for every
  product and goods order (store orders included), not passengers:
  - Made when the driver starts the delivery; only the customer sees it
    (the order, the store order, the "السائق في الطريق" notification),
    with copy and send (WhatsApp) for someone else receiving it.
  - The driver types it to finish: the right code completes the order at
    once. Five wrong codes pause typing for 15 minutes.
  - "الزبون ما معه الرمز": the customer is asked to confirm as before
    (completed after 15 minutes), and the dashboard shows the order was
    delivered without the code.
- One open order per customer and store (2026-12-08): a new order waits
  until the last one from that store ends (delivered, with or without the
  code; refused, cancelled or expired; its delivery cancelled or the goods
  back). One driver brings one order with one code. A forgotten item goes
  in that order's chat; the store page shows "عندك طلب مفتوح" with the
  order and its chat instead of "اطلب". Other stores are not held.
- The store changes its price ("تعديل السعر", 2026-12-08), on its order
  card and in the order's chat, until "جاهز للتسليم", with what changed:
  - Before the customer agreed, the new price replaces the old one and
    the customer's 30 minutes start again.
  - After they agreed, it waits for their "موافق" or "لا، خليه" (a
    notification and a question in the order). Refused, or no answer in
    30 minutes, the agreed price stays. "جاهز للتسليم" waits meanwhile.
  - Accepted, the commission follows the new price (a difference line if
    the commission was invoiced already).
- What changes opens by itself (2026-12-08), as a new offer opens the
  offers: the store's new price, an order that is ready or on its way
  open the customer's order; a new or answered order opens the store's
  orders on its tab. It opens only from the home screen or a list, never
  over a form or a chat: there a message says what happened, with "عرض".
  With the app closed the push notification does the same on tap.
- The driver changes the delivery price too (2026-12-08), as the store:
  - On an offer still waiting for the customer ("تعديل السعر" in the
    offered orders): the new price replaces the old one at once, and the
    offer gets its full 3 minutes again.
  - After the customer accepted, until "بدء التوصيل" (on the order card
    and in the chat): it waits for the customer's "موافق" or "لا، خليه",
    on a screen that opens by itself. Refused, or no answer in 30
    minutes, the accepted price stays. "بدء التوصيل" waits meanwhile.
    Accepted, the commission and the driver's share follow it. A
    commission already paid keeps the price.

- Order cards read the same everywhere (2026-12-08), for the driver (new
  orders, offers, active orders, the report, the order's details, the
  price screen) and the customer (their orders, the order's report): what
  it is ("طلبية من متجر"), the way ("الاستلام من" the store, with "اتصل"
  and "الطريق للمتجر" for its driver, then "التوصيل إلى"), "الطلبية"
  (only what the customer asked for), the goods price apart, then the
  customer. The store's map link left the order's text.

- The three home screens say more at a glance (2026-12-08):
  - The store's orders show "مفتوح" or "مغلق" in the bar, and today's
    orders (those the customer agreed to, not cancelled or returned) and
    their sales above the tabs (`counts.todayOrders` and
    `counts.todaySales` from `GET /store-orders/store`).
  - The empty new tab says why: open, "لا طلبات جديدة الآن"; closed,
    "متجرك مغلق، لا تصلك طلبات" with "افتح المتجر". While orders are being
    prepared, a line on the new tab leads to them.
  - The customer's store orders are a row inside "طلباتي". "تسوّق" sits
    beside how many drivers are nearby; with none, the warning stays.
  - The store's home is laid out like the others (2026-12-08): the
    notifications, "التواصل مع الدعم" (with its unread count) and
    "الإبلاغ" (a customer or a driver) at the top, and the bottom bar
    (الرئيسية، الطلبات، الإشعارات، حسابي). The server lets a store use
    support, reports and its notifications; the dashboard marks a store's
    conversations "متجر" and its reports "(متجر)". Each store order
    carries its customer's and driver's ID, so "إبلاغ" on the order fills
    it in.
  - The orders reports, the customer's and the driver's, follow design
    "ب" (2026-12-08): filters with their counts (customer: الكل، جارية،
    مكتملة، لم تتم; driver: الكل، تم توصيلها، لم يُختر عرضي، مرفوضة), the
    orders under their day (اليوم، أمس، the date), and one short card each
    (store or kind, what ← where, time and prices, "قيّم" and "اطلب
    ثانية"). The customer's card opens the order's report, or its live
    screen while under way; the driver's opens in place to the whole order.
  - The driver's availability says its state ("متاح لاستقبال الطلبات"),
    the three counts always show (0 too), and the delivery under way
    shows its way ("من المتجر إلى المنطقة").

- 2026-12-08: a store picks its section when it signs up from every
  section, shown with their icons and a search (not a plain list). Twenty
  more sections were added (`npm run stores:add-sections`, which skips a
  name already there): حلويات، قهوة وكافيهات، عصائر ومشروبات، لحوم ودواجن،
  أسماك، ألبان وأجبان، بهارات وعطارة، مياه وغاز، إلكترونيات وجوالات، أدوات
  منزلية ومنظفات، أدوات بناء وعدة، أثاث ومفروشات، عطور وتجميل، ساعات
  ومجوهرات، بصريات ونظارات، مستلزمات أطفال، رياضة ولياقة، ورود ونباتات،
  مستلزمات حيوانات أليفة، قطع سيارات. Each has an icon of its own kind.

## Not decided yet

- The exact name of the account type on the sign-up screen.
- Whether a refused or frozen store's customers get a notice.
