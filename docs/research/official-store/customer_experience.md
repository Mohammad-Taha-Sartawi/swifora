# Customer experience inside a store in delivery marketplace apps (2025-2026)

Research method note: about 22 searches and fetches. Several official help centres (DoorDash consumer help, Deliveroo help, Talabat FAQ, Instacart docs) returned HTTP 403/404 to the fetcher, so some findings rest on search-result snippets of those official pages rather than full-page reads. This is flagged where it matters. Talabat, Jahez and HungerStation have very little public, official documentation of their customer screens.

## 1. Store page layout (header, category tabs, search, popular items, offers)

### Takeaway
Store-page layout itself is barely documented in official help centres; the best-sourced points are about what makes a store page rank and convert (photos and descriptions, ratings, quality badges, unexpected fees as the top deterrent). Header details (cover, logo, ETA, fee, minimum order, open/closed, distance) are industry convention, but I found no official page listing them.

### Cited Findings
- Baymard's food delivery research covers both restaurant brands (Starbucks, Chipotle) and platforms (DoorDash, Uber Eats). Its "Restaurant Lists & Menus" area is about comparing restaurants and menu options through useful attributes, clear thumbnails, filtering and sorting. A separate area covers menu items and customisation, re-ordering and personalisation. Full guidelines (330+) are paywalled — [Baymard Food Delivery UX](https://baymard.com/industries/food-delivery-and-takeout-ux); [Baymard research overview](https://baymard.com/research/online-food-delivery)
- Baymard's 2026 benchmark rates the overall UX of food delivery and takeout sites and apps from "poor" to "mediocre" — [Baymard 2026 benchmark](https://baymard.com/research-articles/food-delivery-and-takeout-ux-benchmark-2026)
- Baymard quantitative study (Nov 2026, 1,113 US online food shoppers): 55% placed their last order within 15 minutes of deciding they wanted food, and 15% in under 5 minutes. Baymard recommends "buy again" in the cart and showing past purchases in search results — [Baymard quantitative UX insights 2026](https://baymard.com/research-articles/food-delivery-and-takeout-quantitative-ux-insights-2026)
- Uber Eats "Top Eats" badge: stores reaching a "Great" success score or higher get a badge next to the store name, and users can filter for Top Eats stores. The score includes operational reliability, ratings and "menu details" (whether items have photos and/or descriptions). Eligibility starts after 90 days on the platform (Poland page) — [Uber Eats Top Eats (GB)](https://merchants.ubereats.com/gb/en/technology/reach-customers/top-eats); [Top Eats (PL)](https://merchants.ubereats.com/pl/en/technology/reach-customers/top-eats)
- Uber Eats store rating shows on the store page only after at least 10 ratings, and it averages ratings from the last 91 days — [Uber Eats ratings and reviews (legal)](https://www.uber.com/ie/en/legal/ratings-and-reviews-on-uber-eats/)
- Careem Food (Nov 2025) lets the customer set a delivery date and time from the restaurant page, before building the order, or at checkout — [Careem blog: Scheduling on Careem Food](https://blog.careem.com/posts/introducing-scheduling-on-careem-food)

### Inferences
- A rating with a minimum-count threshold (Uber uses 10) avoids showing a misleading "5.0 from 1 rating" on new stores. Swifora could show "new" until a threshold is reached.
- Because most customers decide within 15 minutes, the store page needs to show fast-decision cues at the top: ETA, fee, minimum order, open/closed, rating and popular items.
- Tying a quality badge to "items have photos and descriptions" (as Top Eats does) is a lever to get stores to complete their menus.

### Gaps
- No official source found describing the exact store header layout, sticky category tabs, or in-store search on Uber Eats, DoorDash, Talabat, Wolt or Careem. These are visible in the apps but not documented in help centres.
- No official documentation found for a "Popular" or "Most liked" item label on Uber Eats store pages. Search turned up only the store-level Top Eats badge.
- No source on how offers sections inside a store page are structured.

## 2. Item page: photos, description, options and modifiers, quantity, instructions, price updates

### Takeaway
DoorDash's official menu specification is the clearest model: each modifier group has min and max selections (min 0 = optional, min = max = 1 = single-choice radio buttons, no limits = checkboxes). Required groups are sorted to the top of the item page. Customisation is used by a large share of customers.

### Cited Findings
- DoorDash modifiers: merchants set whether a modifier group must be selected and whether multiple options are allowed. Minimum 0 = optional. The maximum can be "No Max" but cannot be lower than the minimum. A separate "Maximum Free" field sets how many options are free before extra options are charged — [DoorDash merchant help: modifier settings (AU)](https://help.doordash.com/en-au/merchants/article/editing-modifier-settings-on-your-menu); [NZ](https://help.doordash.com/en-nz/merchants/article/editing-modifier-settings-on-your-menu)
- DoorDash Marketplace API: `min_num_options` and `max_num_options` enforce required and maximum counts per group, and `min/max_aggregate_options_quantity` handles quantity-based selection (for example "pick 3 sauces, repeats allowed"). min = max = 1 makes radio buttons. If neither is set, the group shows as checkboxes with no requirement and no max. Required modifiers are sorted to the top of the item page — [DoorDash developer: menu configuration reference](https://developer.doordash.com/docs/marketplace/explainers/menu_configuration_reference)
- 1 in 2 shoppers selected add-ons on their last order, 1 in 3 customised it (removed, added or swapped ingredients), and 22% said some add-ons were impulsive — [Baymard 2026 quantitative insights](https://baymard.com/research-articles/food-delivery-and-takeout-quantitative-ux-insights-2026)
- Customisation charges discourage 38% of shoppers (they would likely stop ordering) — [Baymard 2026 quantitative insights](https://baymard.com/research-articles/food-delivery-and-takeout-quantitative-ux-insights-2026)
- Instacart lets customers add per-item instructions from the cart, at checkout, or after ordering until the shopper starts — [Instacart help: replacements](https://Instacart.com/help/section/360007902831/360039162252)

### Inferences
- Swifora's item model should support option groups with: name, required flag, min, max, "max free", per-option price, and optionally per-option quantity. This covers sizes (single required), extras (multi, optional, capped) and "choose N".
- Because customisation charges deter 38%, extra-option prices should be shown on each option and in a live-updating button total (for example "Add 2 — ₪34").

### Gaps
- No official source found describing the live price-update behaviour, photo gallery, or the "special instructions" field on restaurant item pages for Uber Eats, DoorDash or Talabat. Some apps have removed or limited free-text instructions, but I found no source to confirm that.

## 3. Cart: multiple items, edits, notes, minimum order, fees, promo codes, scheduling, one store per cart

### Takeaway
Unexpected fees are the top reason customers stop ordering (54%). Platforms answer this with a small-order fee or a minimum subtotal plus "add X more" messaging, and by showing every fee on checkout before payment. Carts and group orders are normally one store only. Multi-store ordering is a separate, explicit feature (Wolt "Double Order"). Scheduling up to about 7 days ahead is standard, and it arrived in the region via Careem in 2025.

### Cited Findings
- Fees that would likely make shoppers stop ordering: unexpected fees 54%, service fees 48%, customisation charges 38%, delivery fees 37%, small-order fees 32%, taxes 17% — [Baymard 2026 quantitative insights](https://baymard.com/research-articles/food-delivery-and-takeout-quantitative-ux-insights-2026)
- DoorDash: a small-order fee may be charged if the subtotal is below a certain amount, and the amount varies by market. The service fee is a percentage of the subtotal, with a flat minimum on small orders. All fees are visible on the checkout screen before payment. Third-party sources put the threshold at about $8-10 and the fee at about $2 (unofficial) — [DoorDash help: What fees do I pay? (snippet; page 403 to fetcher)](https://help.doordash.com/en-us/consumers/article/what-fees-do-i-pay); [Ridester (third party)](https://www.ridester.com/?p=609431)
- DashPass perks apply only when the order meets the merchant's subtotal minimum, and checkout shows exactly how much more to add — [DoorDash: What is DashPass?](https://help.doordash.com/en-us/consumers/article/what-is-dashpass?ctry=US)
- Wolt group orders must be from one restaurant. The host's payment method is charged, and a split-payment option appeared in some markets in July 2026 — [Wolt Group Order](https://life.wolt.com/en/cyp/howto/group-order); [Wolt split payment](https://wolt.com/de/lux/remich/article/grouporder)
- Wolt "Double Order" lets a customer order from two venues with one delivery fee. It launched first in Helsinki, often with one courier, though some orders may arrive separately — [Wolt Double Order](https://wolt.com/en/fin/ii/article/Multi-venue-ordering_Helsinki)
- Wolt scheduled orders are chosen at checkout, for later the same day or up to 7 days ahead — [Wolt Scheduled Orders](https://life.wolt.com/en/grc/howto/scheduled-orders); [Wolt developer: restaurant order guide](https://developer.wolt.com/docs/orderrestaurantguide)
- Wolt "Saved Basket" feature exists — [Wolt Saved Basket](https://life.wolt.com/en/fin/howto/saved-basket)
- Careem Food launched meal scheduling in November 2025 (Dubai, and Jordan). Customers plan meals hours or days ahead from the restaurant page or at checkout — [Careem blog](https://blog.careem.com/posts/introducing-scheduling-on-careem-food); [Jordan News](https://www.jordannews.jo/Section-113/All/Careem-Food-introduces-the-first-Meal-Scheduling-in-Jordan-47557)

### Inferences
- For Swifora: one store per cart (with a clear "start a new cart?" prompt when switching stores) matches the industry norm. Multi-store ordering should be treated as a later, separate feature.
- Showing the minimum order and the "add ₪X more" gap in the cart, plus every fee before the confirm button, addresses the biggest deterrent (unexpected fees).
- Careem's launch in Jordan makes scheduling a regionally expected feature.

### Gaps
- No official source on promo-code entry UX (where the field sits, stacking rules) for any platform.
- No official source on store-level notes in the cart versus per-item notes for Talabat or Careem.
- Talabat's official FAQ (minimum order, vouchers, cancellations) returned 403 and could not be read.

## 4. Out-of-stock, substitutions, missing items, partial refunds, edits after ordering

### Takeaway
Grocery platforms let the customer pre-set a choice per item: best match, a specific replacement, or refund. Some also allow approving a replacement in real time. Instacart defaults to "best match" and saves preferences. Restaurant-style platforms (Talabat, Deliveroo) instead ask the store to contact the customer. Missing-item refunds are claimed in-app within a time window (Uber: 48 hours), are case by case, and are often charged back to the store.

### Cited Findings
- Instacart replacement options per item: "Best match" (shopper picks, using replacements approved on past orders), "Specific item" (search the catalogue or choose up to 3 suggested replacements), or "Refund". The default is "Replace with best match" if nothing is chosen, changeable until checkout. If the customer chose refund, the shopper may still suggest a replacement, and the customer gets a notification to approve or decline. Instacart refunds or charges any price difference. Preferences carry over to future orders and prompt for review every 30 days. Item instructions can be edited after ordering until the shopper starts. For refunded out-of-stock items, Instacart may check another store, and that new order can be cancelled free — [Instacart help: replacements](https://Instacart.com/help/section/360007902831/360039162252)
- Instacart community page on simplifying the replacements experience for shoppers — [Instacart shopper community](https://company.instacart.com/shopper-community/providing-a-more-straightforward-replacements-experience)
- Uber Eats (merchant side): merchants replace out-of-stock items in the Uber Eats Orders app from their catalogue. If the customer has not set a preferred replacement, the app shows recommended items, or the merchant can search the full menu — [Uber Eats: optimise item replacements](https://www.uber.com/au/en/blog/how-to-optimise-your-item-replacements)
- Uber Eats: stores sometimes remove out-of-stock items, so customers should check the final receipt. For missing items, the customer submits a form within 48 hours to be eligible. Adjustments are case by case, and Uber detects excessive refund requests — [Uber help: wrong or missing items](https://help.uber.com/h/598f96f1-2d4f-4143-90de-dc2fdbf505cf); [Uber help: refunds for missing or incorrect orders](https://help.uber.com/h/9aa57e9b-8bbf-4aa7-91d6-96ca77682dd2); [Uber: order error adjustments](https://www.uber.com/au/en/blog/all-your-order-error-adjustment-questions-answered/)
- Deliveroo grocery: customers can pre-set what happens if items are unavailable: substitute, remove the item, or cancel the whole order. Customers can claim refunds for missing items, cold or damaged items, or very late orders. Missing or unavailable items are usually charged to the partner. Disputes are tracked in a "Refund disputes" tab (from search snippets; pages 403 to fetcher) — [Deliveroo: substitute unavailable items](https://help.deliveroo.com/en/articles/6404722-how-to-substitute-unavailable-items-grocers-retailers); [Deliveroo: why have I been charged for this refund](https://help.deliveroo.com/en/articles/3293907-why-have-i-been-charged-for-this-refund)
- Talabat (rider/store guidance): if the store lacks an item, it should contact the customer to arrange a replacement. If the customer accepts, the order is delivered normally. If not, rider support handles it via Freshchat — [Talabat Huboman help](https://huboman.talabat.com/en/support/solutions/articles/77000476480-i-am-at-the-restaurant-store-but-they-don-t-have-at-least-one-item-)
- Talabat customer reports (anecdotal): customers offered replacement or refund for out-of-stock items, with some refunds to the Talabat Pay wallet that were reportedly not received — [Trustpilot Talabat reviews](https://ie.trustpilot.com/review/talabat.com)
- Careem's help centre lists "amending an order" as a topic (title only seen) — [Careem help: Food](https://help.careem.com/hc/en-us/categories/360004761534-Food)

### Inferences
- A two-tier model fits Swifora: (a) at cart time, a per-order or per-item preference ("call me / replace with similar / remove and refund / cancel order"); (b) at preparation time, the store marks an item unavailable in its app, which triggers an in-app prompt to the customer to approve the replacement or remove it, with a timeout falling back to the preset preference.
- Refunds for missing items should go to the in-app wallet automatically when the store marks the item unavailable before pickup, so no claim is needed. After delivery, use a claim form with a time window (Uber: 48 hours) and charge the cost back to the store.

### Gaps
- No official customer-facing source for Talabat or Careem on how customers approve replacements in-app or how partial refunds are calculated.
- No official source on post-order edits (adding items after placing) for restaurant orders on any platform.

## 5. Tracking stages, cancellation, re-order, favourites, ratings and reviews

### Takeaway
Typical stages are: placed, accepted or confirmed by the store, preparing, courier picked up, on the way, delivered. Cancellation refunds depend on the stage (DoorDash: full refund before the store confirms, partial after confirmation, none once a courier is assigned). Uber Eats ratings are 1-5 stars for the store and thumbs up/down for items. Item ratings and free-text comments are private to the store, and store replies are private too.

### Cited Findings
- Talabat tracking (third-party explainer, not official): order confirmed, then being prepared, then rider picked up, then out for delivery. Live updates start once the restaurant accepts — [Miracuves (vendor blog)](https://miracuves.com/blog/what-is-talabat-app-and-how-does-it-work/)
- Talabat operations: a nearby rider is notified at a time set so that arrival matches the estimated food-ready time — [Khaleej Times](https://www.khaleejtimes.com/business-technology-review/what-happens-after-you-tap-place-order-and-how-orders-are-optimised?amp=1)
- Talabat customers find their orders under "My Orders" — [Talabat Iraq FAQ (snippet)](https://www.talabat.com/iraq/faq?f=1)
- Careem Food: real-time tracking. An older (pre-2025) launch report mentions an interactive map and contacting the captain directly or via customer care — [Careem App Store](https://apps.apple.com/app/id592978487)
- DoorDash cancellation: if the merchant has not confirmed and no Dasher is assigned, full refund. Merchant confirmed but no Dasher, partial refund. Both, no refund. Cancel via Orders, then the order, then Help, then Cancel, and the app shows the refund type before the customer confirms. Refunds are at DoorDash's sole discretion. One third-party source says the full-refund window can be only seconds — [DoorDash help: How do I cancel my order?](https://help.doordash.com/en-us/consumers/article/how-do-i-cancel-my-order); [DoorDash CA](https://help.doordash.com/en-ca/consumers/article/how-do-i-cancel-my-order); [Ridester (third party)](https://www.ridester.com/cancel-doordash-order/)
- Uber Eats ratings: the customer rates the store 1-5 stars after each order. Individual ratings are not visible. The store average shows after at least 10 ratings, over the last 91 days. Dishes get a thumbs up or down, shared only with the restaurant. Free-text comments are private to the restaurant. Customers with repeat orders (for example 3 or more in a year) can post a public "story highlight", reviewed by Uber. Courier ratings are an anonymous thumbs up or down, and a satisfaction rate shows after 10 reviews (last 100) — [Uber Eats ratings and reviews (legal)](https://www.uber.com/ie/en/legal/ratings-and-reviews-on-uber-eats/)
- Uber Eats store replies: merchants reply from the Reviews page of Uber Eats Manager within 7 days. Reviews and replies are private and not seen by other customers. Merchants see an item ranking and item reviews from the last 90 days — [Uber Eats merchants: review responses](https://merchants.ubereats.com/au/en/technology/reach-customers/customer-reviews/); [Uber blog: Messenger and Customer Reviews](https://www.uber.com/gb/en/blog/your-guide-to-messenger-and-customer-reviews-via-uber-eats-manager/)
- Re-order: Baymard recommends "buy again" in the cart and past purchases in search — [Baymard 2026 quantitative insights](https://baymard.com/research-articles/food-delivery-and-takeout-quantitative-ux-insights-2026). No Careem re-order feature documented — [Careem help: Food](https://help.careem.com/hc/en-us/categories/360004761534-Food)

### Inferences
- Swifora tracking for store orders: placed, then store accepted (with ETA), then preparing, then ready for pickup, then driver picked up, then on the way, then delivered. Show a cancel button with the refund outcome stated, depending on the stage, mirroring DoorDash.
- Private item ratings plus a public store rating with a minimum count (Uber model) gives stores feedback without public shaming over single dishes. Private store replies reduce public arguments.

### Gaps
- No official source on photos in reviews for Uber Eats, DoorDash, Talabat or Careem (Uber's legal page does not mention photos).
- No official source documenting favourites (saved stores or items) behaviour.
- No official Talabat or Careem source for exact status labels or cancellation windows.

## 6. Accessibility and RTL/Arabic considerations (Talabat, Careem, Jahez, HungerStation)

### Takeaway
There is no rigorous public case study of Talabat, Jahez or HungerStation screens. Available material is mostly agency content (flip the whole interface, bilingual Arabic and English, Arabic fonts such as Cairo, Noto Naskh Arabic, Almarai) plus one 2024 Saudi academic paper on food app UI layout.

### Cited Findings
- 2024 paper in the Saudi Art and Design Journal (Princess Nourah University) studies UI visual aspects and layout of food delivery apps in Saudi Arabia and Saudi user preferences — [PNU journal PDF](https://pnu.edu.sa/ar/Departments/ScientificSocieties/SaudiArtDesignJournal/Documents/2024/9.pdf)
- Agency RTL case (FoodTrucks, React Native): the first lesson is to mirror the entire interface. The client had a full customer app plus a limited business app — [Fulcrum: right-to-left delivery app](https://fulcrum.rocks/blog/how-to-create-a-right-to-left-delivery-app)
- Build RTL behaviour into components early, to avoid rebuilding finished screens when Arabic labels overflow buttons. Recommended Arabic fonts: Cairo, Noto Naskh Arabic, Almarai (vendor/opinion) — [Good Men Project: Arabic-first UX](https://goodmenproject.com/technology/arabic-first-ux-design-why-saudi-startups-cant-ignore-rtl-interfaces/)
- Talabat's success is partly credited to bilingual Arabic and English UX (vendor marketing) — [Miracuves: Talabat marketing strategy](https://miracuves.com/blog/talabat-app-marketing-strategy/)
- Uber Eats story highlights are not published if they are not in the country's primary language (a language policy relevant to review moderation) — [Uber Eats ratings and reviews (legal)](https://www.uber.com/ie/en/legal/ratings-and-reviews-on-uber-eats/)

### Inferences
- For Swifora: mirror layouts and directional icons (back arrows, carousels, progress steppers) in RTL. Keep numerals and prices consistent (₪ placement). Allow longer Arabic labels without truncating option names. Make sure option groups such as radio buttons and checkboxes have accessible labels and announce "required" and "choose up to N".

### Gaps
- No primary source (official design blog or accessibility statement) from Talabat, Careem, Jahez or HungerStation on RTL or accessibility practices.
- No source on Arabic-specific search within a store (diacritics, Arabic/English item names, transliteration).
