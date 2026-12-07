# Stores (تسوّق): the owner's decisions

Agreed with the owner on 2026-12-04, one question at a time. This is what
the stores feature is; the design and the build follow it. Built on branch
`feature/stores`, tried on the staging copy (deployment/staging) and merged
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
   picture/logo, short description, store phone, governorate and area,
   location on the map, owner's name. More can be added later.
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
14. Collecting it works exactly as for drivers: per-store cycle, notice,
    3 days' grace, then frozen (no new orders, customers see it as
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
- The store sees its driver at once: when the delivery order changes
  (an offer accepted or taken back, cancelled, started, delivered), the
  store's and the customer's open screens reload.
- The highest goods price a store can write stays 10000 ₪ (the owner,
  2026-12-07).

## Not decided yet

- The exact name of the account type on the sign-up screen.
- Whether a refused or frozen store's customers get a notice.
