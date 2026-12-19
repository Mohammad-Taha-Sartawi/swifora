# How merchants build and manage their catalog in major delivery apps (state as of late 2026)

Research note: several official help centers (Deliveroo help, DoorDash help article pages, DoorDash developer docs, merchants.deliveroo.com) returned HTTP 403 to automated fetching. Where that happened, findings below rely on the search-engine summary of those pages, which is marked "(search summary)". Talabat, HungerStation and Jahez publish almost no public merchant documentation; findings for them are thin and noted as such.

## 1. Catalog structure: menus, categories, items, variants, modifiers, combos

### Takeaway
All major platforms use the same four-level model: **Menu (with its own hours) > Category/section > Item > Modifier group (option group) > Options**. Modifier groups carry min/max rules (required = min ≥ 1), options can carry a price add-on, groups can be nested, and the same option/group can be reused across many items. Sizes are usually modelled as a required single-choice modifier group, not as a separate "variant" entity.

### Cited Findings
- Uber Eats defines four entities: **Item** (anything selectable, incl. a pizza topping), **Modifier Group** (groups items as customization options under a parent item; groups can share the same items), **Category** (groups top-level items into a section like "Appetizers"), **Menu** (groups categories into one view with its own hours, e.g. "Brunch Menu"). A store can have separate menus for delivery and pick-up. — [Uber Eats Menu Integration guide](https://developer.uber.com/docs/eats/guides/menu-integration)
- Uber store hours are computed as the union of all menus' `service_availability` (e.g. breakfast 9–13 + lunch 12–15 = store open 9–15). — [Uber Eats Menu Integration guide](https://developer.uber.com/docs/eats/guides/menu-integration)
- Uber modifier rules in the API (`quantity_info`): `min_permitted` (e.g. "Choose patty" min 1 = required), `max_permitted` (e.g. Sugar max 2), `min_permitted_unique`/`max_permitted_unique` (limits on distinct choices, e.g. "Choose flavor" 1/1 = pick exactly one), `charge_above` (first 2 sauces free, extras cost $1.00 each), `default_quantity`, `refund_under`. — [Uber Eats example menu payloads](https://developer.uber.com/docs/eats/references/api/v2/example-menu-payloads)
- Uber `overrides` let one option have a different price depending on context: e.g. Blueberry base price 5, but 0 when chosen inside the "Choose-flavor" group. — [Uber Eats example menu payloads](https://developer.uber.com/docs/eats/references/api/v2/example-menu-payloads)
- Uber combos: `bundled_items` lists items always included in a combo but not shown/customizable (e.g. fries in a burger combo); shown only for support/refund. Items can also be flagged as sold "individually or only as part of a menu package". — [Uber Eats Menu Integration guide](https://developer.uber.com/docs/eats/guides/menu-integration); [Uber Eats Menu Maker](https://merchants.ubereats.com/gb/en/resources/learning-center/menu-maker)
- Uber Menu Maker UI: "Customisations" group smaller items (toppings, condiments) and link them to larger items; example groups are Size, Toppings, Dressings, Accompaniments. Flow: +Add > Add customisation > enter customer instruction (e.g. "Add toppings") > Edit options > pick existing items > Apply to items. — [Uber Eats Menu Maker](https://merchants.ubereats.com/gb/en/resources/learning-center/menu-maker)
- Uber help pages include "How to nest modifier groups" and "How to set modifier quantities" (max number of options a customer can select). (search summary) — [Uber Eats Menu Maker](https://merchants.ubereats.com/gb/en/resources/learning-center/menu-maker)
- DoorDash Menu Manager has a Modifiers tab; modifiers can also be edited from an item; "nested modifiers" let customers choose in steps for build-your-own items; per-location modifier availability via "Manage Availability". (search summary) — [DoorDash: How to Add Modifiers](https://merchants.doordash.com/en-us/learning-center/modifiers); [DoorDash Menu Management](https://merchants.doordash.com/en-us/products/menu-management)
- Deliveroo Menu API defines modifiers as "variant options for a particular item"; Deliveroo help has articles on "creating new modifications on Menu Manager" and "Menu optimisation: bundles and modifications". (search summary) — [Deliveroo Menu API overview](https://api-docs.deliveroo.com/docs/menu-api-overview); [Deliveroo: bundles and modifications](https://help.deliveroo.com/en/articles/10511398-menu-optimisation-bundles-and-modifications)
- Careem recommends modifiers and upsells (sides, starters, drinks, combo options, dish-specific add-ons), saying menus with relevant upsells have higher average tickets. — [Careem Food Partner FAQs](https://www.careem.com/en-AE/food-partner-faqs/)
- Talabat portal app: "Update your products's prices and variations" (variations = sizes/options). — [talabat portal on App Store](https://apps.apple.com/ee/app/talabat-portal/id6448633451)
- Jahez via Foodics POS: only "menu group" products sync; "Combos and Sub Groups will not be synced" — i.e. combo support on Jahez is limited when using that integration. (search summary) — [Foodics: Jahez](https://help.foodics.com/hc/en-us/articles/7530462943132-Jahez)

### Inferences
- A reasonable Swifora model: Store > (optional) Menus with hours > Categories (sortable) > Items > reusable Option Groups {title, min, max, free-up-to/charge_above optional} > Options {name, price delta, available}. "Required" = min ≥ 1; "single choice" = max 1. Size as a required single-choice group with price per option.
- Combos can be modelled simply as an item with required option groups ("choose drink", "choose side"), which is what most platforms do in practice.

### Gaps
- No public source found on a per-item "special instructions / notes" toggle for merchants (most apps let the customer add free text, but I could not cite a merchant-side switch).
- No numeric limits found (max categories, max options per group, character limits) — the DoorDash menu configuration reference that likely contains them returned 403.

## 2. Item fields

### Takeaway
Core fields everywhere: name, description, photo, price, category. Big platforms add: separate delivery vs pick-up price, tax rate, dietary labels (vegetarian/vegan/gluten-free), calories, temperature, alcohol flags, barcodes (GTIN/PLU/SKU), sold-by-weight units, and a per-order max quantity (grocery). Photo specs differ by platform.

### Cited Findings
- Uber Menu Maker item fields: name, product type, photo, description, price, categories; optional energy values (kcal/kJ), dietary attributes (vegetarian, vegan, gluten-free), temperature (heated/unheated/cold), cuisine type, meal type, protein type; separate **delivery and pick-up prices**; out-of-stock status; whether sold individually or only in a package. — [Uber Eats Menu Maker](https://merchants.ubereats.com/gb/en/resources/learning-center/menu-maker)
- Uber API fields: `price_info.price` (integer minor units, 300 = $3.00), `tax_info.tax_rate` (e.g. 8), `vat_rate_percentage`, `tax_label_info` (e.g. CAT_SNACK, TEMP_HEATED), `dish_info.classifications.dietary_label_info.labels` (VEGETARIAN, VEGAN, GLUTEN_FREE), `nutritional_info` (kilojoules, calories), `product_info` (`gtin`, `plu`, `merchant_id`), `external_data` (merchant's own reference). — [Uber Eats example menu payloads](https://developer.uber.com/docs/eats/references/api/v2/example-menu-payloads)
- Uber alcohol: in alcohol-enabled markets `can_serve_alone` and `alcoholic_items` must be populated. — [Uber Eats Menu Integration guide](https://developer.uber.com/docs/eats/guides/menu-integration)
- Uber image limits (API): under 25 MB, JPG/WEBP/PNG, width and height 320–6000 px; images may take a few hours to process while other changes appear immediately. — [Uber Eats Menu Integration guide](https://developer.uber.com/docs/eats/guides/menu-integration)
- Wolt photo specs: horizontal 2880×1620 px (16:9), no vertical photos; list view shows 16:9, header 3:2 centre crop, item image shown as 1:1 square (dish must fit the centre square); **up to 5 images per item**; no people, text, graphics, borders; must match real item and portion. — [Wolt: add/edit menu photos](https://merchant.wolt.com/en/dnk/learning-center/add-edit-menu-photos)
- Wolt rejects photos that are AI-generated, cropped/partial, vertical, blurry, contain people, or show multiple items; offers an "Improve with AI" button (background, light, shadow, position) but forbids changes that alter the item, ingredients, portion or packaging. — [Wolt: add/edit menu photos](https://merchant.wolt.com/en/dnk/learning-center/add-edit-menu-photos)
- Careem photo specs: hero image min 1 MB, 1125×780 px JPG; item image min 1 MB, 1200×1200 px JPG; Careem partners with GetFlashy for photography (next-day session, 48–72 h delivery). — [Careem Food Partner FAQs](https://www.careem.com/en-AE/food-partner-faqs/)
- Deliveroo supports multiple photos per item in Menu Manager (help article title: "How do I add multiple item photos in Menu Manager"). (search summary) — [Deliveroo help](https://help.deliveroo.com/en/articles/16784713-how-do-i-add-multiple-item-photos-in-menu-manager)
- Delivery Hero (talabat, HungerStation) grocery API: `maximumSalesQuantity` limits units per order; products identified by SKU (barcode supported but "not encouraged"); fields include price, active/inactive status, quantity. — [Delivery Hero Q-Commerce Partner API](https://developers.deliveryhero.com/documentation/qc-API-integration.html)

### Inferences
- Minimum viable item for Swifora: name (AR + optional EN), description, 1+ photo (square-safe crop), price, category, available toggle, optional old/compare price, optional max qty per order, optional unit (piece / kg).

### Gaps
- No source confirmed a "compare-at / old price" field set by merchants on these platforms; discounts are generally run through separate offer/promotion tools (Careem: "Flat discounts are added directly through the vendor portal" — [Careem FAQ](https://www.careem.com/en-AE/food-partner-faqs/)).
- No source found for a per-item preparation-time field; prep time is usually store-level (see busy mode below).
- Allergen fields beyond dietary labels (EU 14 allergens on Deliveroo/Wolt) not verified due to 403s.

## 3. Availability: stock toggles, schedules, hours, pause/busy

### Takeaway
Three layers exist everywhere: (a) item-level out-of-stock with a duration ("sold out today" auto-resets vs indefinitely/hidden), (b) schedule-level availability (menus or items visible only at certain hours/days/date ranges), (c) store-level controls (regular hours, holiday hours, pause new orders, busy mode adding prep time). Grocery platforms add numeric stock that auto-deactivates products.

### Cited Findings
- Uber Eats Orders app: Out of stock items > choose **"Sold out for today"** or **"Sold out indefinitely"**; **Pause** new orders for a chosen duration with a reason; **Busy mode** adds prep time for a chosen duration rather than stopping orders; **Holiday Hours** set per date in advance. (search summary) — [Uber Eats Orders app guide](https://merchants.ubereats.com/gb/en/resources/learning-center/uber-eats-orders-app/); [Uber holiday hours](https://www.uber.com/en-GB/blog/holiday-hours-setup-uem); [Uber automatic pausing](https://www.uber.com/au/en/blog/automatic-pausing-for-merchants)
- Uber menus have days/hours (e.g. breakfast 7–11), with "Add more days and times" for different hours per day. — [Uber Eats Menu Maker](https://merchants.ubereats.com/gb/en/resources/learning-center/menu-maker)
- Uber item-level `visibility_info`: `hours_of_week` (day + time periods) and `start_date`/`end_date` (e.g. visible only 2020-01-01 to 2020-01-31) — useful for seasonal items. Categories cannot have hours; modifiers inherit parent visibility. — [Uber example payloads](https://developer.uber.com/docs/eats/references/api/v2/example-menu-payloads); [Uber Menu Integration guide](https://developer.uber.com/docs/eats/guides/menu-integration)
- DoorDash: temporarily deactivate an item from Menu Manager; a dropdown under the item name sets how long it stays unavailable; can choose which locations are affected. (search summary) — [DoorDash: Manage Item Availability](https://help.doordash.com/en-us/merchants/article/temporarily-deactivate-an-item-out-of-stock-using-menu-editor)
- Deliveroo: Hub > Live Orders > Stock levels > select item > **"Sold out today"**, **"Hide from menu"**, or **"In stock"**; Order Manager stock screen shows an "Out of stock" button listing all unavailable items to restore them. (search summary) — [Deliveroo: Updating your menu](https://help.deliveroo.com/en/articles/2070031-updating-your-menu); [Deliveroo: manage stock in Order Manager](https://help.deliveroo.com/en/articles/16012193-how-to-manage-stock-in-order-manager)
- Careem: mark items unavailable in the partner dashboard menu section; opening hours changed in the dashboard with 24-hour turnaround. — [Careem Food Partner FAQs](https://www.careem.com/en-AE/food-partner-faqs/)
- Talabat portal app: "Easily adjust your store's opening times" (no item availability or busy mode mentioned in the listing). — [talabat portal on App Store](https://apps.apple.com/ee/app/talabat-portal/id6448633451)
- Jahez (via Odoo connector): product availability by day and start/end time; an inactive branch is hidden from customers. (search summary, third-party) — [Odoo Jahez connector](https://apps.odoo.com/apps/modules/14.0/easyerps_jahez_sale)
- Delivery Hero grocery (talabat Mart-style vendors, HungerStation): the API auto-deactivates a product when quantity falls below system thresholds; quantity recalculated on each update. — [Delivery Hero Q-Commerce Partner API](https://developers.deliveryhero.com/documentation/qc-API-integration.html)

### Inferences
- For Swifora, "sold out today" (auto-return next morning) plus "hidden until I re-enable" covers almost all restaurant needs; optional numeric stock is mainly needed for grocery/retail.

### Gaps
- Exact reset time of "sold out today" not documented publicly for any platform.

## 4. How merchants edit: web portal, tablet/app, POS/API, bulk, moderation, photos, languages

### Takeaway
Western platforms (Uber, DoorDash, Deliveroo, Wolt) give merchants self-serve menu editing in a web portal plus quick stock toggles in the order tablet/app, plus POS/API sync. Gulf platforms are more managed: Careem requires helpdesk tickets for menu/image changes (up to 7 working days) and verifies prices; Talabat's app edits prices/variations and hours, with fuller catalog work in the Vendor Portal (Catalog & PIM) or via the account team. Photos are moderated on Deliveroo and Wolt.

### Cited Findings
- Careem: whole-menu changes, menu modifications and image updates via Partner Helpdesk ticket; **up to 7 working days**; price changes verified against other channels; price parity enforced ("We take price parity very seriously") — higher prices than own menu/other platforms can lead to removal. Two logins after go-live: owner and operational staff. — [Careem Food Partner FAQs](https://www.careem.com/en-AE/food-partner-faqs/)
- Talabat UAE restaurant terms: talabat "may give the Subscriber direct access to enable the Subscriber to modify or update the Subscriber's Menu" — otherwise changes go through talabat. (search summary; may be dated) — [talabat vendor terms UAE](https://www.talabat.com/page/vendor/terms/restaurants/uae)
- Delivery Hero Vendor Portal has "Catalog & PIM" applications where items must first be set up; the Assortment API then maintains price/stock/status for talabat (BH, EG, JO, KW, OM, QA, AE) and HungerStation (SA); `/export` downloads full assortment as CSV (intended hourly); bulk endpoint `/product-bulk`; ~60 requests/min limit. — [Delivery Hero Q-Commerce Partner API](https://developers.deliveryhero.com/documentation/qc-API-integration.html)
- Delivery Hero Vendor App (tablet) is for accepting/rejecting orders, not menu edits. (search summary) — [foodpanda integration docs](https://integration.foodpanda.com/en/documentation/)
- Deliveroo: uploaded item photos go to a review team and appear only after approval; a quality check may enhance the image or require replacement. (search summary) — [Deliveroo: item photos](https://help.deliveroo.com/en/articles/6060334-menu-manager-adding-editing-and-removing-item-photos)
- Wolt: Listing Manager (formerly Menu Editor) in the Merchant Portal; batch image upload to a gallery then drag onto items; images may be rejected against guidelines. — [Wolt: add/edit menu photos](https://merchant.wolt.com/en/dnk/learning-center/add-edit-menu-photos)
- Uber: Menu Maker in Uber Eats Manager (web) with "View online" customer preview; API menus overwrite all menus on upload; do not edit in Menu Maker for API-managed stores (sync issues). — [Uber Menu Maker](https://merchants.ubereats.com/gb/en/resources/learning-center/menu-maker); [Uber Menu Integration guide](https://developer.uber.com/docs/eats/guides/menu-integration)
- DoorDash "Menu Assistant" (rolling out, US only) scans menus and suggests fixes: pricing, availability, store hours, missing photos, missing modifiers. Menu Manager manages one or many locations. (search summary) — [DoorDash Menu Assistant](https://help.doordash.com/en-ca/merchants/article/menu-assistant); [DoorDash Menu Management](https://merchants.doordash.com/en-us/products/menu-management)
- Jahez: "Jahez for Owners" app on App Store for owners/operators; third-party analysis says partners upload items, prices and images, customize categories, descriptions and availability times. (search summary, third-party) — [Jahez for Owners](https://apps.apple.com/app/id6756260356); [Zoftware analysis](https://zoftwarehub.com/en-bh/products/jahez/zoftware-analysis)
- POS sync for Gulf apps is common via Foodics (supports Jahez, Talabat, HungerStation). (search summary) — [Foodics: Jahez](https://help.foodics.com/hc/en-us/articles/7530462943132-Jahez); [Foodics wi-Q Connect](https://help.foodics.com/hc/en-us/articles/30127516262556-wi-Q-Connect)

### Inferences
- For a small market like Swifora's, a hybrid fits: stores self-edit items, prices and stock in the store app; new photos (and maybe new items) go through a quick admin approval, similar to Deliveroo/Wolt photo review; price changes need no approval but could be audited.

### Gaps
- No public source confirmed CSV/Excel menu import for restaurant portals of Uber/DoorDash/Talabat (bulk is mainly via POS/API or account-manager onboarding).
- Multi-language (Arabic/English) menu entry: no public merchant doc found for Talabat/Careem/HungerStation on how translations are entered.

## 5. Restaurant menus vs grocery/retail catalogs

### Takeaway
Grocery catalogs are SKU/barcode-driven, sourced from files or APIs (thousands of products), use central product data (brand, size, images from content providers), support weight-based selling with average (par) weight, numeric stock and per-order limits, and need a substitution flow. Restaurant menus are small, hand-built, modifier-heavy.

### Cited Findings
- Uber sold-by-weight: `sold_by_unit` / `priced_by_unit` with `MEASUREMENT_TYPE_WEIGHT` and `WEIGHT_UNIT_TYPE_METRIC_KILOGRAM`; `quantity_constraints` (min 100 g, max 7000 g, increment 100 g); conversion rate between units. — [Uber example payloads](https://developer.uber.com/docs/eats/references/api/v2/example-menu-payloads)
- Instacart: products are either loose by weight (e.g. peppers) or units priced by weight using a **par weight** (average weight) which Instacart may refine from shopper data; par weight can vary by store; fields `min_picked_weight`, `suggested_incremental_weight`, `sold_weight_uom`; no mixing metric and imperial. — [Instacart product quantity types](https://docs.instacart.com/connect/fulfillment_guide/concepts/product_quantity); [Instacart catalog FAQ](https://docs.instacart.com/catalog/get_started/faq)
- Instacart: retailers send an inventory file (SFTP), recommended daily, at least weekly; most changes live within 90 minutes; new products should be sent 3–5 days ahead; name/brand/size set only at creation; national-brand data from Content Service Providers; UPC/PLU codes should not be reused. — [Instacart catalog FAQ](https://docs.instacart.com/catalog/get_started/faq)
- Instacart substitutions: ML-generated replacement list per item; customer picks "Replace with specific item", "Best match", or "Refund this item". (search summary) — [Instacart preference picker](https://docs.instacart.com/storefront/enhance_your_storefront/preference_picker)
- Deliveroo has a dedicated "Item substitutions (grocery partners only)" process. (search summary; page 403) — [Deliveroo substitutions FAQ](https://help.deliveroo.com/en/articles/6404744-faqs-item-substitutions-grocery-partners-only)
- Delivery Hero grocery (talabat, HungerStation): SKU-based, quantity-driven auto-deactivation, `maximumSalesQuantity`, CSV export, 100 MB request cap. — [Delivery Hero Q-Commerce Partner API](https://developers.deliveryhero.com/documentation/qc-API-integration.html)

### Inferences
- For Swifora groceries: a "unit" field (piece / kg / g) with step size (e.g. 0.25 kg) and an "approx. price" note; a customer "if unavailable: call me / replace with similar / remove" choice is the minimal substitution flow.

### Gaps
- Middle East grocery specifics (talabat Mart, Careem Quik) for third-party stores were not found publicly; Quik is largely platform-operated dark stores.
