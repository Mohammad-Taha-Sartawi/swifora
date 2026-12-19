# Merchant day-to-day order operations and business dashboard in delivery marketplace apps

Research date: 2026-12-15. Sources are mostly official merchant learning centers (Uber Eats, Wolt, Deliveroo, Careem), official app-store listings (talabat partner, Jahez for Owners), and Delivery Hero developer docs (the parent of talabat and HungerStation). Several official help pages (DoorDash help center, DoorDash learning center, Deliveroo operations page, talabat vendor terms) returned HTTP 403 to the fetch tool, so what they say comes only from search-result snippets and is marked as such. Middle East merchant documentation is thin publicly. talabat, HungerStation, Jahez and Careem publish far less than Uber/DoorDash/Wolt, so most detailed workflows below come from global apps.

## 1. Order handling (alerts, accept/reject, prep time, ready, printing, missing items, history)

### Takeaway
The standard flow across platforms: a loud, flashing new-order alert, then a short window to accept (Wolt: 3 minutes before auto-reject), then the merchant confirms or adjusts prep time, presses "Ready" to call the courier, and has an "Adjust order" menu for out-of-stock items, customer contact, delay and cancel. Rejection always needs a reason from a fixed list. Auto-accept exists mainly through POS integration (Careem), not as a tablet toggle in the sources found.

### Cited Findings
**New-order alert and acceptance**
- Uber Eats Orders: on a new order the tablet flashes green and plays a sound. Scheduled orders show a blue screen. The merchant taps the order to see details: a tag shows Pick-up or Dine-in, and no tag means delivery. They confirm with "Accept". — [Uber Eats: How to manage your orders with Uber Eats Orders (GB)](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/)
- Uber Eats scheduled orders are accepted in advance. A second green alert, "Start scheduled order", fires about 25–45 minutes before the scheduled time. — [Uber Eats Orders app guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/)
- Wolt: "You've got 3 minutes to accept an order before it's auto-rejected". Accepting shows the customer details and the courier's estimated arrival. Scheduled orders must be confirmed within 15 minutes of the venue opening. — [Wolt: A guide to managing your Wolt orders](https://merchant.wolt.com/en/alb/learning-center/manage-wolt-orders)
- Careem: restaurants integrated with a POS have orders accepted automatically. Tablet users "should accept orders immediately", and Careem warns that delays cause bad ratings and fewer orders. Live order support is by phone (+97144540100, UAE). — [Careem Food Partner FAQs (UAE)](https://www.careem.com/en-AE/food-partner-faqs/)
- Delivery Hero (talabat UAE/KW/BH/OM/QA/JO, HungerStation KSA): in the standard "indirect flow" the vendor accepts or rejects each order in the Delivery Hero Vendor App on a tablet supplied by the platform. Only accepted orders are forwarded to the vendor's POS. An accepted order must return a delivery/pickup time. The vendor (or an algorithm) must signal when the order is ready for driver pickup. If POS transmission fails, the Vendor App is the mandatory fallback. — [Delivery Hero POS integration docs](https://developers.deliveryhero.com/documentation/pos.html)
- Auto-accept: none of the Uber Eats sources found mention a tablet auto-accept toggle; acceptance is a tap. (Search-snippet finding, not a confirmed absence.) — [Uber Eats Academy: Accepting orders](https://merchants.ubereats.com/au/en/academy/orders)

**Rejection with reason**
- Wolt: tap the three dots, then "Reject order", choose a reason (the reason is shared with the customer), then "Continue". From the rejection screen the merchant can also disable an unavailable item so it stops being ordered. — [Wolt order guide](https://merchant.wolt.com/en/alb/learning-center/manage-wolt-orders)
- Delivery Hero: a rejection must carry a reason from a predefined list. The docs link the list but do not reproduce it. — [Delivery Hero POS docs](https://developers.deliveryhero.com/documentation/pos.html)
- A 2024 user review of the talabat partner app complains of "inconsistent" rejections and approvals and glitchy software. This is one anecdote. — [talabat partner, App Store](https://apps.apple.com/us/app/talabat-portal/id6448633451)

**Preparation time**
- Uber Eats: the merchant can edit an order's ready time and then accept. A default typical prep time is set in Uber Eats Manager. — [Uber Eats Orders guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/); [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/)
- Wolt: keep delivery prep times around 15 minutes; any change is notified to the customer. Wolt's average delivery time is 35 minutes. Wolt may propose its own prep estimate, which the merchant can accept or replace. An order counts as "late" if it is marked ready more than 2.5 minutes after the committed prep time. — [Wolt order guide](https://merchant.wolt.com/en/alb/learning-center/manage-wolt-orders); [Wolt: How to reduce late orders](https://merchant.wolt.com/en/cze/learning-center/how-to-reduce-late-orders)
- Uber Eats: you can delay an order already in progress. — [Uber help: How do I delay an order?](https://help.uber.com/h/64ca9a31-7dfd-45c1-91a2-f871a2d0d2b3)

**Ready for pickup and handover**
- Uber Eats: tap "Ready" to notify couriers. A warning appears when an order passes its predicted delivery time. When the courier arrives, the app shows the order, the courier's contact and the courier's progress. For large orders the merchant can request more couriers. An order can be switched to Uber delivery if the store's own staff can't deliver. — [Uber Eats Orders guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/)
- Wolt: "Ready" notifies the courier. Pickup orders are closed with a "Picked up" button. Scheduled orders should be labelled with the order number. — [Wolt order guide](https://merchant.wolt.com/en/alb/learning-center/manage-wolt-orders)

**Printing**
- Uber Eats: a print icon on any order. Auto-print is under Settings → Receipt printing. — [Uber Eats Orders guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/)

**Missing items and order adjustment**
- Uber Eats: use the three-dot menu on an item to mark it out of stock. The customer is notified and has 10 minutes to confirm or update the order, and the item stays unavailable on the menu until the next day. The "Adjust order" button offers: mark items out of stock, edit prices, contact the customer, request more couriers, delay, cancel, contact Support. — [Uber Eats Orders guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/)
- DoorDash Business Manager "Live Order Management" (search snippets only; page returned 403): merchants can refund or cancel specific items, offer substitutions from the menu, or mark items out of stock. When an item is refunded or replaced, the app automatically asks whether it is out of stock. Out-of-stock duration can be set to a few hours or the end of the day. — [DoorDash: Live Order Management](https://merchants.doordash.com/learning-center/live-order-management); [DoorDash: Manage Item Availability](https://help.doordash.com/en-us/merchants/article/temporarily-deactivate-an-item-out-of-stock-using-menu-editor)
- DoorDash integrations call temporary unavailability "86ing": immediate, temporary marking of items or modifiers as unavailable by webhook, distinct from permanently removing them. — [DoorDash developer: item status](https://developer.doordash.com/docs/marketplace/how_to/item_status)

**Order history and search**
- Uber Eats Orders tabs: Orders (in preparation and ready), Order history (completed), Scheduled, Menu (stock status), and Inbox (messages from Uber). — [Uber Eats Orders guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/)
- talabat partner app: "track order history in real time and solve issues on the go". — [talabat partner, App Store](https://apps.apple.com/us/app/talabat-portal/id6448633451)
- Delivery Hero Order Report service: query accepted and cancelled orders from the last 24 hours (integration side). — [Delivery Hero POS docs](https://developers.deliveryhero.com/documentation/pos.html)

### Inferences
- A minimum viable merchant flow for Swifora: (1) loud repeating sound plus a full-screen alert until handled; (2) a visible countdown with auto-reject or escalation at about 3 minutes; (3) accept with an editable prep time; (4) reject with a mandatory reason from a fixed list, with an option to mark the item unavailable at the same time; (5) "Ready" button; (6) an "Adjust order" menu: item unavailable, then customer notified with a timed confirm window (Uber uses 10 minutes), call the customer, delay, cancel; (7) print or auto-print; (8) a history tab.
- For a small Palestinian market, a phone-call fallback (as Careem offers live phone support) is likely important alongside in-app tools.

### Gaps
- Exact talabat, HungerStation, Jahez and Careem tablet screens, alert behavior and acceptance time limits: no public official documentation found.
- The Delivery Hero rejection-reason list was not retrievable.
- Order search filters (by ID, phone, date) are not documented in the sources reached.

## 2. Store controls (open/close, busy, pause, zones, holiday hours, branches, staff roles)

### Takeaway
Every platform offers pause/close for a set duration, a "busy mode" that adds prep time, regular and holiday hours, item stock toggles, multi-branch management, and role-based staff accounts. Uber Eats has the clearest role model: Analyst, then Staff, then Manager, then Admin.

### Cited Findings
- Uber Eats pause: stop new orders for a chosen duration, then resume via Paused → Open. Busy mode adds prep time with "Add ready time", and the estimated delivery times shown to customers and couriers update. — [Uber Eats Orders guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/); [Uber Eats Academy: orders (CA)](https://merchants.ubereats.com/ca/en/academy/orders/)
- Uber Eats hours: regular hours per menu (Settings → Shop hours). Holiday hours by date, with an option to close the whole day. In Manager: holiday hours, shop info (name, address, phone, pickup instructions), and menu hours per day and time. — [Uber Eats Orders guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/); [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/)
- Uber Eats item stock: mark out of stock "for the day" or indefinitely. — [Uber Eats Orders guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/)
- Uber Eats Manager roles: **Analyst** has analytics, feedback, orders, reports and Top Eats. **Staff** adds documents, opening hours, menu updates, online orders, prep times and reports. **Manager** adds auto-replies, invoices, payments and tax info, user access management and marketing. **Admin** adds bank information changes and ownership changes. Users are invited by name and email. — [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/)
- Uber Eats multi-location: "Add shop", with the option to copy settings from an existing shop. Reports and auto-replies are selectable per shop. — [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/)
- Careem: two accounts per partner, one for the owner and one for operational staff. Hours are updated in the dashboard but requests take up to 24 hours. Full menu changes go through a helpdesk ticket and take 7 working days. Items can be marked unavailable directly in the menu section. — [Careem Food Partner FAQs](https://www.careem.com/en-AE/food-partner-faqs/)
- Delivery Hero: a vendor can be set open or closed (a closed vendor appears offline), or busy for a set time, and can signal a delivery delay. POS integrations must report "unreachable" and "reachable" status. — [Delivery Hero POS docs](https://developers.deliveryhero.com/documentation/pos.html)
- talabat partner app: change opening hours, update product prices and variations. — [talabat partner, App Store](https://apps.apple.com/us/app/talabat-portal/id6448633451)
- Jahez for Owners (separate owner app, first released Jan, latest v1.3): single- and multi-branch support, per-branch dashboard, and cross-branch comparison. — [Jahez for Owners, App Store](https://apps.apple.com/app/id6756260356)
- Jahez manager can update branch visibility and create or update products and categories (per a third-party integrator description, not official). — [Search snippet: Odoo Jahez connector](https://apps.odoo.com/apps/modules/14.0/easyerps_jahez_sale)

### Inferences
- The split between an ops tablet app (cashier or kitchen) and an owner app or portal (money, analytics, staff) is a common pattern: Uber Orders vs Uber Eats Manager, Jahez vendor vs "Jahez for Owners", Careem owner vs staff accounts. Swifora could do the same with two roles at minimum (owner, staff).
- Pause should be self-serve and time-boxed, with auto-reopen. Careem's 24-hour hours change and 7-day menu change are examples of slow, ticket-based processes.

### Gaps
- Delivery radius and zone control by the merchant: no source found showing merchant self-serve radius editing on these platforms. It appears to be set by the platform, but this is unconfirmed.

## 3. Analytics and reports

### Takeaway
Uber Eats Manager is the most documented reference. It covers today's sales, orders and average ticket; sales by channel; an operations report (inaccurate orders, refunds, unfulfilled orders, downtime); new, returning and lapsed customers; menu conversion; item ratings; review replies including auto-replies; and scheduled, downloadable reports. Middle East apps (Jahez for Owners, talabat partner) advertise sales and operations reports, peak hours and offer impact, with less public detail.

### Cited Findings
- Uber Eats Manager Home shows today's sales, order count and average ticket size. Sales shows revenue across channels, total orders and average basket. Operations shows inaccurate orders (missing or wrong items), refunds, unfulfilled orders and the items most often wrong. It also covers Top Eats badge progress, menu conversion, new-customer insights, retention, and "Recommendations". — [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/)
- Uber customer groups: New means a first order in the last 30 days; Returning means more than one order in 30 days; Lapsed means no orders in 30 days. A June 2025 update brought customer insights (trends, frequency, retention) to the mobile app. — [Uber Eats Manager guide (CH)](https://merchants.ubereats.com/ch/en/resources/learning-center/uber-eats-manager/); [Uber Eats Manager updates June 2025](https://merchants.ubereats.com/es/en/resources/articles/product-highlights/uber-eats-manager-updates-june-2025)
- Uber feedback: overall star rating, menu item ratings (thumbs up or down, highest and lowest items, common issues), and delivery handoff ratings. Each review shows whether the customer is new or how many orders they have placed. Ratings cannot be deleted. — [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/); [Uber help article](https://help.uber.com/pt-PT/h/25a280eb-2e90-4124-b52d-c79a83263ba1)
- Uber review replies: 7 days to reply. The reply is a one-time private message the customer cannot answer and can include a self-funded discount code. Auto-reply rules can filter by stars, new vs returning, and minimum spend. — [Uber help article](https://help.uber.com/pt-PT/h/25a280eb-2e90-4124-b52d-c79a83263ba1)
- Uber reports (payments, operations including downtime and accuracy, feedback) can be created, scheduled and downloaded per shop and date range. — [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/)
- Deliveroo Partner Hub: color-coded star ratings, refreshed at each login. Replies to reviews are sent to customers by email, not shown in the app. Hub surfaces prep times, rejected orders and ratings. A newer homepage adds service-level insights and "menu health". (Search snippets; one Deliveroo page returned 403.) — [Deliveroo: ratings and reviews](https://help.deliveroo.com/en/articles/6258682-ratings-and-reviews-in-the-deliveroo-app); [Deliveroo: new Hub homepage](https://help.deliveroo.com/en/articles/9515129-how-to-use-the-new-hub-homepage); [Deliveroo operations](https://merchants.deliveroo.com/en-AE/why-deliveroo/operations)
- Jahez for Owners: per-branch sales, orders and growth trends; branch comparison; peak hours and demand patterns; customer behavior and order performance analytics; enrolling in offers and campaigns and tracking offer impact. — [Jahez for Owners, App Store](https://apps.apple.com/app/id6756260356)
- talabat partner app: full sales and operations reports, discounts for talabat users, joining marketing campaigns. Rated 2.9/5 from 45 ratings; complaints about a redesign that is hard to navigate, and bugs. — [talabat partner, App Store](https://apps.apple.com/us/app/talabat-portal/id6448633451)

### Inferences
- Core dashboard KPIs common across sources: sales, order count, average order value, top or worst items, rejected and cancelled orders, prep time and late orders, ratings, and new vs returning customers. Promotion-impact tracking is present in Jahez and Uber marketing.
- talabat's low partner-app rating suggests that simplicity and reliability of the merchant app is a real differentiator.

### Gaps
- Item views and store-page conversion funnels: only "menu conversion" (Uber) is named, with no details.
- Promotion ROI report formats are not documented publicly.

## 4. Money (commission, invoices, payouts, cash, refunds, disputes)

### Takeaway
Merchants get a per-order earnings breakdown, downloadable invoices and statements, and a regular payout cycle (Careem: weekly on Thursday, monthly invoices by the 10th). Refunds for inaccurate orders feed into operations reports. Disputes go mainly through an account manager or support, not a formal in-app dispute flow, in the ME sources found.

### Cited Findings
- Careem: weekly payouts every Thursday. Invoices are sent monthly within the first 10 days. Statements of account are in the dashboard. For incorrect or missing payments, "contact your Account Manager immediately". Delivery prices must match the restaurant's own menu and other platforms, or the restaurant can be removed. — [Careem Food Partner FAQs](https://www.careem.com/en-AE/food-partner-faqs/)
- Uber Eats Manager: pay breakdown and earnings per order, tax documents, invoices, bank account details and payout frequency settings. Changing bank info is Admin-only. — [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/)
- Deliveroo Hub: an Invoices section with downloadable invoices and payment statements, plus a Payment Guide. — [Deliveroo: new Hub homepage](https://help.deliveroo.com/en/articles/9515129-how-to-use-the-new-hub-homepage)
- Wolt Merchant Portal includes "Purchase Data" and "Payout Reports". — [Wolt: reduce late orders / portal mention](https://merchant.wolt.com/en/aze/learning-center/how-to-reduce-late-orders)
- talabat UAE restaurant terms define a one-time registration fee and are read together with a separate Letter of Agreement (commission is in the LOA, not public). The page returned 403, so this comes from a snippet. — [talabat UAE restaurant terms](https://www.talabat.com/page/vendor/terms/restaurants/uae)
- noon Food (UAE/KSA) advertised 0% commission for new restaurant partners until 30 April 2026 (snippet; page timed out). — [noon Food partners](https://food-partners.noon.com)

### Inferences
- Swifora's merchant money screen should show, per order: subtotal, commission, delivery and other fees, refunds or adjustments, and the net amount. Add a periodic statement (weekly or monthly) and a payout date. Cash-on-delivery collected by drivers needs a reconciliation view between the driver, the platform and the store.

### Gaps
- Cash-on-delivery handling between store, driver and platform: no official ME source found describing the merchant-side COD settlement UI.
- Commission percentages for talabat, HungerStation, Jahez and Careem: not published, since they sit in individual contracts.
- A formal refund-dispute window or process for merchants: not found.

## 5. Quality and penalties

### Takeaway
Platforms enforce responsiveness mainly through automation: auto-reject after a timeout (Wolt, 3 minutes), automatic store pausing after consecutive unaccepted orders (Uber), late-order tracking against committed prep time (Wolt, 2.5-minute grace), and "downtime" metrics. Badges such as Uber's "Top Eats" reward performance. Numeric acceptance-rate thresholds are generally not published.

### Cited Findings
- Uber automatic pausing: triggered when several orders in a row go unaccepted, or when the store appears too busy or unavailable. The store stays paused until manually unpaused, or is auto-unpaused by 6:00am the next day. It can be unpaused from the tablet, Uber Eats Manager, or email. No numeric acceptance-rate threshold is given. Prevention tips: set holiday hours ahead, keep hours current, check prep times, use Busy Mode in surges. — [Uber: Automatic pausing for merchants (AU)](https://www.uber.com/au/en/blog/automatic-pausing-for-merchants)
- DoorDash: store downtime can be caused by paused stores, wrong hours, excessive avoidable cancellations, long prep times, or an offline tablet or closed Order Manager app; the advice is to mark items out of stock promptly (snippet). — [DoorDash: Live Order Management](https://merchants.doordash.com/learning-center/live-order-management); [DoorDash: Why is delivery unavailable for my store](https://merchants.doordash.com/en-us/learning-center/why-is-doordash-delivery-unavailable)
- Wolt: auto-reject after 3 minutes. Rejections "hurt customer experience and future orders". An order is late if marked ready more than 2.5 minutes after the committed prep time. — [Wolt order guide](https://merchant.wolt.com/en/alb/learning-center/manage-wolt-orders); [Wolt: reduce late orders](https://merchant.wolt.com/en/cze/learning-center/how-to-reduce-late-orders)
- Wolt publishes an "algorithmic transparency" statement for merchants on ranking factors. — [Wolt press: algorithmic transparency merchants](https://press.wolt.com/en-WW/237307-algorithmic-transparency-merchants)
- Uber "Top Eats" badge, with progress shown in Manager. — [Uber Eats Manager guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-manager/)
- Careem: slow acceptance leads to bad ratings and fewer orders. Price parity is required, with removal as the sanction. — [Careem Food Partner FAQs](https://www.careem.com/en-AE/food-partner-faqs/)

### Inferences
- A fair, simple ruleset for Swifora: auto-reject or escalate after N minutes; auto-pause after X consecutive missed orders, with automatic reopening the next morning and a notification to the owner; track late-ready and rejection rate on the merchant dashboard; optionally add a "reliable store" badge.

### Gaps
- Hygiene or quality badges: no source found in this pass (for example, display of UK FSA hygiene ratings on Deliveroo was not verified).
- Published numeric acceptance-rate or cancellation-rate thresholds: none found for any platform.

## 6. Onboarding (documents, menu setup, training)

### Takeaway
Onboarding in the Gulf typically requires a trade license or commercial registration, a VAT certificate or declaration, the legal name, and bank details (IBAN or SWIFT plus a bank letter or cancelled cheque), and for kitchens health cards and staff permits. Platforms train staff before go-live and often help with photography.

### Cited Findings
- noon Food requirements (snippet): trading license or commercial registration, a VAT certificate or non-VAT declaration on letterhead, the company's legal name, bank details including IBAN and SWIFT, and a cancelled cheque or bank letter. — [noon Food partners](https://food-partners.noon.com)
- Delivery Hero (talabat parent) job posting: partner brands must supply a trade license, staff permits, health cards and a PIC for onboarding and trading. This is indirect evidence, not a published checklist. — [Delivery Hero careers: Kitchen Onboarding Specialist, Dubai](https://careers.deliveryhero.com/job/specialist-kitchen-onboarding-in-dubai-uae-jid-414)
- Careem: partners are trained before going live, and credentials are emailed at go-live. Image specs: hero image at least 1 MB, 1125×780 JPG; item image at least 1 MB, 1200×1200 JPG. A photography partner (GetFlashy) gives a 10% discount. Careem recommends modifiers and upsells to raise average order value. — [Careem Food Partner FAQs](https://www.careem.com/en-AE/food-partner-faqs/)
- Wolt publishes a guide for quickly training a team to use Wolt. — [Wolt: Tips to train your team](https://merchant.wolt.com/en/fin/learning-center/train-team-use-wolt)
- Jahez POS integration is requested by emailing integration@jahez.net and then managed in an integration portal (third-party description). — [Search snippet: Odoo Jahez connector](https://apps.odoo.com/apps/modules/14.0/easyerps_jahez_sale)

### Inferences
- For Swifora (Palestine), the local equivalents would likely be: a commercial registration or municipal license (رخصة مهن), owner ID, a bank account or IBAN for payouts, a health certificate for food stores, a logo and photos, and the menu. A short in-app or in-person training before activation mirrors Careem's model.

### Gaps
- An official talabat, HungerStation or Jahez document checklist was not found publicly.
- Palestine-specific merchant onboarding practices (for example, from local apps) were not researched in this pass.
