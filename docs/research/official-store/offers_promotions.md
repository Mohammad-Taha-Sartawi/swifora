# Store offers, discounts and promotions in delivery marketplace apps (research notes, 2026-12-15)

Source-quality note: several official merchant pages (DoorDash help center, Deliveroo Hub/help, talabat vendor terms) returned HTTP 403 to the fetch tool. Findings marked "(search summary)" come from search-engine summaries of those official pages, not a full read, so treat exact wording as unverified. The Uber Eats pages (UK blog, May 2025 offers update) and the Wolt self-serve campaign terms (Germany) were read in full.

## 1. Promotion types merchants can create

### Takeaway
Big platforms converge on the same self-serve set: % off whole menu/basket, % off selected items or categories, fixed amount off the basket, free delivery, buy-one-get-one, free item with minimum spend, "spend more, save more" tiers, new-customer (first-order) discounts, happy hour / time windows, and loyalty mechanics (Wolt stamp cards). Promo codes are mostly platform-run, not store-run. Bundles/combos are mostly built as menu items, with platforms (Uber) only now adding "smart combos".

### Cited Findings
- Uber Eats UK lists item-level offers (Buy One Get One Free, % off item or category, Free Item with a minimum basket) and basket-level offers (% off basket, £ off basket, £0 delivery fee with a minimum basket). Item-level and basket-level offers can be combined, and several can run at once. Their example combines a BOGO for all customers with 30% off the basket for new customers. — [Uber blog: Running offers on Uber Eats](https://www.uber.com/gb/en/blog/running-offers-on-uber-eats)
- Uber Eats May 2025 update: Happy hour, Buy 1 get a free item, BOGO, Free item, Storewide discount, Free delivery, Spend more save more, always-on campaigns (up to one year), and platform "high-impact events" such as Member Days and a BOGO Week. Enterprise merchants can customise freebies on sides and modifiers, mix-and-match, and size-specific deals. Listed as "coming soon": seasonal promotions, Top Offers callouts, time-limited coupons, curated pricing, pick-up-only offers, and smart combos. — [Uber Eats Merchants: Offers updates May 2025](https://merchants.ubereats.com/gb/en/resources/articles/product-highlights/offers-updates-may-2025)
- Uber Eats Manager describes "Spend more, save more" as setting a minimum spend so customers save on their order. — [Uber Eats Merchants (search summary)](https://merchants.ubereats.com/au/en/resources/articles/product-highlights/offers-updates-may-2025)
- DoorDash: item promotions (BOGO, discounted items), order discounts with a minimum subtotal, free delivery, and Happy Hour. Campaigns are grouped as "New Customer Growth" and "Attract All Customers". The new-customer first-order discount has been offered at 15%, 20% or 25%, plus a first-order $0 delivery fee. — [DoorDash: How to Use Promotions (search summary)](https://help.doordash.com/en-us/merchants/article/getting-started-with-doordash-promotions); [DoorDash Happy Hour help](https://help.doordash.com/en-us/merchants/article/happy-hour-discount-on-doordash)
- DoorDash lapsed-customer ("win back") discount targets customers who haven't ordered in over 45 days. — [DoorDash Promotions learning center (search summary)](https://merchants.doordash.com/en-ca/learning-center/restaurant-promotions)
- On DoorDash's separate Commerce Platform (own-website ordering), a "Winback Promo" is commonly $5 off, no minimum subtotal, one redemption per customer. — [DoorDash online-ordering support: Winback promo](https://intercom.help/online-ordering-support/en/articles/16418263-winback-promo)
- Deliveroo Marketer: basket discount (% off the whole menu with a minimum spend), item discount on up to 10 menu items, free delivery, free item with selected purchases, and BOGO on specific items. Deliveroo says offers with a low minimum order value and a high % discount perform best. — [Deliveroo help 3151896 (search summary)](https://help.deliveroo.com/articles/3151896); [Deliveroo UAE marketing page (search summary)](https://restaurants.deliveroo.com/en-ae/marketing)
- Wolt self-serve campaigns (Germany terms): Free Delivery, Order Value discounts (can apply to the whole venue selection), Item "Buy X Get Y", Stampcards (loyalty: the merchant funds a credit reward usable only at its own venues, plus a completion fee, billed only when completed and claimed; users have 30 days to claim), and "Fire Deals" (time-limited basket discounts for new/eligible users where Wolt sets the % and decides who sees them, when, and for how long). — [Wolt Merchant Portal terms for self-serve campaigns](https://merchant.wolt.com/en/deu/campaigns/merchant-terms-and-conditions)
- Wolt positions "Wolt Promo" (discounts/bundles/meal deals) for price-sensitive customers and bigger orders, alongside Wolt Ads and Wolt+. — [Wolt: Choosing the right marketing offers](https://merchant.wolt.com/en/est/learning-center/choose-best-wolt-marketing-offers)
- Careem Food's partner FAQ says partners can add discounts and promotions. Careem Plus members get discounts at partners carrying a "Careem Plus" badge (DineOut), e.g. 15% off at some Riyadh restaurants. — [Careem Food Partner FAQs (search summary)](https://www.careem.com/en-AE/food-partner-faqs/); [Careem help: Careem Plus DineOut discount](https://help.careem.com/hc/en-us/articles/15507797420435-How-can-I-avail-the-Careem-Plus-discount-on-DineOut); [Careem blog Riyadh](https://blog.careem.com/posts/how-to-dine-out-in-riyadh-without-breaking-the-bank)
- talabat UAE restaurant terms: the vendor "may offer special discounts" to customers ordering through talabat and must notify talabat at least 72 hours before the offer starts. This suggests offers are submitted to and published by talabat, not instantly self-served. — [talabat vendor terms UAE (search summary)](https://www.talabat.com/page/vendor/terms/restaurants/uae)
- Promo codes in practice are platform-issued: e.g. Deliveroo's new-customer codes ("15% off first order over £20 excl. fees", "50% off first order over £15, max discount £12"). — [Deliveroo T&C PDF hello15](https://a.storyblok.com/f/62776/x/8ee5c495cf/15-off-new-customer-first-order-over-20-excl-fees-with-code_-hello15.pdf); [Deliveroo T&C PDF hello50](https://a.storyblok.com/f/62776/x/2ea5c2d57d/50-off-new-customer-first-order-over-15-excl-fees-upto-max-discount-12-with-code_-hello50.pdf)
- Subscription-linked offers: Deliveroo Plus examples like "FREE Margherita Pizza (worth £12.50) when Plus members spend £30" (Zizzi); Uber One member-exclusive offers. — [Deliveroo Plus Month of More](https://deliveroo.co.uk/more/news-articles/plus-month-of-more); [Uber Eats May 2025 update](https://merchants.ubereats.com/gb/en/resources/articles/product-highlights/offers-updates-may-2025)

### Inferences
- A sensible minimum set for Swifora stores: (1) % off whole store, (2) % off selected items/category, (3) fixed amount off with minimum spend, (4) free delivery above X, (5) free item / BOGO, (6) first-order discount, all with a schedule. Stamp-card loyalty and promo codes are a later phase.
- Platform-wide events (BOGO Week, Member Days, Fire Deals) are platform-curated campaigns that merchants opt into. This is a useful model for Swifora to run seasonal campaigns (Ramadan, Eid) that stores join.

### Gaps
- No official talabat, HungerStation, Jahez or Keeta merchant help page describing their self-serve offer menu was found. These portals are behind login.
- Bundles/combos: no platform documents a "bundle" promotion type beyond Uber's planned "smart combos" and Wolt's mention of meal deals. Combos are typically built as menu items.

## 2. Rules and controls (schedule, minimum order, caps, limits, audience, budget)

### Takeaway
Standard knobs are: participating stores, audience (new / existing / lapsed / all / subscribers), schedule (dates, days, hours; "always-on" up to a year on Uber), minimum subtotal, maximum discount cap, and a weekly or total budget. Per-customer redemption caps are less common in self-serve tools and are often reserved for account-managed merchants.

### Cited Findings
- Uber Eats setup (Marketing > Create): choose offer type, then participating stores, audience (new customers or all), a custom schedule, and a budget. Minimum basket applies to Free Item and £0 Delivery Fee offers. — [Uber blog](https://www.uber.com/gb/en/blog/running-offers-on-uber-eats)
- Uber Eats: always-on campaigns up to one year. Redemption limits are available for BOGO and Free Item only via an account manager, with caps for more types "planned", as are "smarter stacking rules". Audiences include new, repeat/regular, previous customers (via account manager), and Uber One members. — [Uber Eats May 2025 update](https://merchants.ubereats.com/gb/en/resources/articles/product-highlights/offers-updates-may-2025)
- DoorDash: depending on type, set % or $ off, a minimum order subtotal, and a maximum discount amount. Target new, existing, lapsed or all customers. Choose specific days and times. Budget is "No cap on average weekly budget" (every eligible customer can redeem) or "Set your average weekly budget" (limits redemptions). DoorDash recommends no cap. — [DoorDash help (search summary)](https://help.doordash.com/en-us/merchants/article/getting-started-with-doordash-promotions)
- Wolt: merchants can set a maximum budget for Free Delivery, Buy X Get Y and Order Value campaigns, but "Wolt may exceed the budget at your cost" to honour an order placed as the budget runs out (clause 2.6). Wolt may also create campaigns for a merchant and change existing ones, including duration (1.5), and may reject or remove a campaign at any time (6.2). — [Wolt self-serve terms](https://merchant.wolt.com/en/deu/campaigns/merchant-terms-and-conditions)
- Wolt: discounts do not apply to service or surcharge fees (2.4). Free delivery covers only the delivery fee; Wolt can still charge service/surcharge fees (2.2). — [Wolt self-serve terms](https://merchant.wolt.com/en/deu/campaigns/merchant-terms-and-conditions)
- Deliveroo: merchants choose timings and which customers see the offer; item discounts are limited to up to 10 items. — [Deliveroo help (search summary)](https://help.deliveroo.com/articles/3151896)
- talabat UAE: 72-hour advance notice before an offer starts. — [talabat vendor terms UAE (search summary)](https://www.talabat.com/page/vendor/terms/restaurants/uae)
- Platform codes typically state "excl. fees", a minimum order and a max discount (e.g. 50% off, min £15, max £12, new customers only). — [Deliveroo hello50 T&C](https://a.storyblok.com/f/62776/x/2ea5c2d57d/50-off-new-customer-first-order-over-15-excl-fees-upto-max-discount-12-with-code_-hello50.pdf)

### Inferences
- For Swifora: every offer record needs `start_at`, `end_at`, optional `days_of_week` + `hours` window, `min_subtotal`, `max_discount`, `audience` (all/new-to-store/lapsed N days), `budget` (total or weekly; stop when exhausted), optional `per_customer_limit`, and admin approval/override. Discounts should apply to item subtotal only, never to Swifora's service fee.
- Wolt's "budget can be exceeded at your cost" shows a race-condition reality. Swifora should decide explicitly whether the last order that crosses the budget is honoured.

### Gaps
- No official source confirmed self-serve per-customer redemption limits on DoorDash Marketplace or Deliveroo.

## 3. Who funds the discount, and effect on commission

### Takeaway
Store-created offers are merchant-funded. Platforms add their own funded layers (subscription perks, boosts, new-user codes). Commission treatment differs: Uber and DoorDash charge commission on the post-discount amount, while Wolt charges commission on the full pre-discount price. talabat's UAE terms reportedly define the commission base as the value before any discount. DoorDash also adds a per-order marketing fee on promoted orders; Uber says it charges no extra per-offer fee.

### Cited Findings
- Uber Eats UK: "You will pay no additional fees to Uber per offer or redemption." BOGO/Free Item costs the merchant only the food cost of the free item; % off, £ off and £0 delivery fee offers cost the discount amount, deducted automatically from payout. "Uber service fee will be calculated on the post-promo amount." — [Uber blog](https://www.uber.com/gb/en/blog/running-offers-on-uber-eats)
- Uber Eats: extra Uber-funded savings on selected offers for enterprise/account-managed merchants. — [Uber Eats May 2025 update](https://merchants.ubereats.com/gb/en/resources/articles/product-highlights/offers-updates-may-2025)
- DoorDash cost per promoted order = customer discount ($ or % off) + DoorDash Marketing Fee. The merchant pays only for confirmed orders placed through the promotion. The fee rate is shown only in the campaign setup. — [DoorDash Promotions product page (search summary)](https://merchants.doordash.com/en-us/products/promotions)
- DoorDash: "Your commission rate is applied to the order subtotal, less free items / discounts" (stated on a free-trial promotion page; may not cover all campaign types). — [DoorDash marketing page (search summary)](https://merchants.doordash.com/en-au/products/marketing)
- DoorDash may "boost" some % promotions with its own funding (raising the % and max discount); the merchant's fees stay the same whether or not boosted. — [DoorDash help (search summary)](https://help.doordash.com/en-us/merchants/article/getting-started-with-doordash-promotions)
- DoorDash US tax treatment depends on funder: a merchant-funded "$10 off subtotal" is taxed on the post-discount subtotal; DoorDash-funded fixed-amount promotions are taxed on the pre-discount subtotal. — [DoorDash US Promotion Tax](https://help.doordash.com/en-us/merchants/article/us-promotion-tax)
- Wolt: merchant pays users' delivery fees under Free Delivery and funds Order Value / Buy X Get Y discounts. In self-serve campaigns, the Wolt commission "will be calculated from the full price of sold products... before the campaign discount is applied, and not the discounted price". Fees are deducted from payouts, possibly during a campaign. — [Wolt self-serve terms](https://merchant.wolt.com/en/deu/campaigns/merchant-terms-and-conditions); [Wolt search summary of terms](https://explore.wolt.com/en/deu/campaigns/merchant-terms-and-conditions)
- Wolt marketplace addendum: Wolt may run its own promotional discounts for users and "shall bear the costs". "Price" is defined after merchant-funded discounts. — [Wolt Product Addendum - Marketplace (search summary)](https://merchant.wolt.com/en/aut/marketplace-product-addendum)
- Deliveroo (Singapore page): Marketer is free to use; the merchant covers the discount "against the total value of a customer's order" and Deliveroo "also take[s] commission on the order". — [Deliveroo marketing (search summary)](https://restaurants.deliveroo.com/en-sg/marketing)
- talabat UAE terms reportedly define "Total Order Value" as the order value before any discount provided by either party. — [talabat vendor terms UAE (search summary)](https://www.talabat.com/page/vendor/terms/restaurants/uae). Note: the search summary interpreted this as excluding vendor discounts from the commission base, but "before any discount" more naturally means commission on the pre-discount value (Wolt-style). Unverified because the page returned 403.
- Third-party funded (Middle East): bank/card offers on talabat (e.g. ahlibank: discount "absorbed by the Bank", auto-applied by card BIN at checkout). — [IBS Intelligence: ahlibank x talabat](https://ibsintelligence.com/ibsi-news/ahlibank-partners-with-talabat-app-to-provide-customers-discounts)
- Commission context: talabat typical commission 15–35% (blog, not official); talabat Digital Growth Program offered 5.3% commission + AED 8.40 delivery fee per order to qualifying members. Jahez commission is ~15–25% (vendor blog; treat cautiously). — [Apptunix blog](https://apptunix.com/blog/talabat-business-model); [Hospitality News](https://www.hospitalitynewsmag.com/?p=24492); [OyeLabs](https://oyelabs.com/jahez-business-model/)
- Saudi market: GAC-monitored study found discounts of 20–30% on meal prices versus competing apps. HungerStation and Keeta charge a 2% service fee capped at SAR 2. — [Argaam](https://www.argaam.com/en/article/articledetail/id/1875921)

### Inferences
- Swifora needs a `funded_by` field (store / swifora / shared with split %) on every offer, and must decide the commission base. Post-discount (Uber/DoorDash) is the more store-friendly choice and the simpler message ("we take commission on what the customer actually paid"). Pre-discount (Wolt, possibly talabat) protects Swifora's revenue.
- The ledger should record original price, discount amount, funder, and the commission base per order so store statements are auditable.

### Gaps
- DoorDash's marketing fee percentage and Deliveroo/talabat exact commission-on-discount rules could not be verified from full pages.

## 4. How offers are shown to customers

### Takeaway
Offers surface in five places: a badge/tag on the store card ("20% off", "Free delivery", "Top Offer"), offers carousels and filters on home and search, the store page header and item-level badges with original vs discounted price, a dedicated offers hub (Uber planned), and checkout or push/off-app messages. Paid ads are a separate product, usually priced per order.

### Cited Findings
- Uber Eats: themed carousels, clearer badges, improved filtering, bold red designs. Offers appear in the home feed, "Top Offer" badges, carousels, shopfront and menu, filters and search. Items with strong deals get more prominent placement; Uber One exclusives get premium placement. Planned: high-visibility placement at app open, a dedicated offers hub, checkout visibility, one-click redemption, savings reminders. Item-level campaigns show each customer the item they are most likely to order. — [Uber Eats May 2025 update](https://merchants.ubereats.com/gb/en/resources/articles/product-highlights/offers-updates-may-2025)
- Uber Eats: stores with offers get a differentiated storefront, can rank higher in the feed, and may be featured in dedicated carousels or out-of-app communications. Offers can run alongside ads. — [Uber blog](https://www.uber.com/gb/en/blog/running-offers-on-uber-eats)
- Careem: 3 partner banners on the food page rotate every Monday. Banner spaces are paid, with strict brand eligibility criteria. Careem Plus partners carry a badge. — [Careem Food Partner FAQs (search summary)](https://www.careem.com/en-AE/food-partner-faqs/); [Careem help](https://help.careem.com/hc/en-us/articles/15507797420435-How-can-I-avail-the-Careem-Plus-discount-on-DineOut)
- Wolt Ads: banners, product recommendations and off-app campaigns. Priced per order, not per click: the bid is the max paid per order generated, Wolt sets a floor bid, attribution is 7 days post-click, weekly budget split daily (daily spend can reach up to 2x the daily budget). — [Wolt self-serve terms](https://merchant.wolt.com/en/deu/campaigns/merchant-terms-and-conditions)
- Wolt Promo: discounts shown to customers comparing venues; merchant pays only when an order uses the promo. Wolt+ partners are "highlighted" to members, who "80% of the time choose Wolt+ partners first". — [Wolt: choosing offers](https://merchant.wolt.com/en/est/learning-center/choose-best-wolt-marketing-offers)
- talabat DineOut deals apply automatically with no codes needed when the bill is entered. — [Zawya: talabat DineOut deals](https://www.zawya.com/en/press-release/companies-news/talabat-launches-dineout-deals-in-the-uae-ucxa44zv)

### Inferences
- For Swifora: show one short badge on the store card (the best active offer), an "Offers" strip/section on home, a store-page banner listing active offers with conditions ("min 50₪, until 11 PM"), strike-through original price beside the discounted price on discounted items, and the discount line at checkout. Push notifications should stay platform-controlled to avoid spam.

### Gaps
- No official source found describing exact strike-through rendering rules (e.g. whether % basket offers show item strike-throughs) for any platform. Strike-through display for item discounts is common in apps but was not documented in the pages read.
- No official talabat/HungerStation documentation on offer badges or an offers tab was retrievable.

## 5. Minimum order value, small-order fees, and delivery-fee rules

### Takeaway
The store sets a minimum order value (MOV). If the basket is below it, the platform either blocks checkout or charges a small-order fee equal to the gap (Deliveroo, Just Eat). Uber UK instead uses a flat platform small-order fee. Delivery fees are generally platform-set; stores influence them only by funding free/discounted delivery offers.

### Cited Findings
- Deliveroo: a fee is added when the order total is below the merchant's MOV, e.g. £10 minimum and £6 basket gives a £4 fee. Merchants adjust MOV in Hub. Customers can still order; adding items removes the fee. — [Deliveroo: making sense of receipts (search summary)](https://help.deliveroo.com/en/articles/6251360-making-sense-of-receipts-marketplace-partners); [Deliveroo FAQ](https://deliveroo.co.uk/faq)
- Deliveroo merchant terms: each delivery order must meet the applicable MOV, or Deliveroo may charge customers an additional fee. — [Deliveroo merchant terms (search summary)](https://merchants.deliveroo.com/legal/terms)
- Uber Eats UK: no merchant-set minimum fee on restaurant orders; the service fee includes a £0.99 small-order fee if the subtotal is under £10. — [Uber: understanding fees](https://www.uber.com/gb/en/blog/understanding-fees-and-arrival-time/)
- Just Eat: a small order fee applies when the total does not meet the business's minimum order value. — [Just Eat: Small Order Fee](https://justeatukpoc.zendesk.com/hc/en-us/articles/21138337634333-Small-Order-Fee)
- Wolt+: merchants pay only for completed Wolt+ orders, with "minimal order value and delivery range" applied. — [Wolt+ for Merchants (search summary)](https://merchant.wolt.com/en/cze/solution/wolt-plus)
- Free-delivery offers are merchant-funded (Uber £0 Delivery Fee with minimum basket; Wolt Free Delivery where the merchant pays users' delivery fees; DoorDash first-order $0 delivery fee). — [Uber blog](https://www.uber.com/gb/en/blog/running-offers-on-uber-eats); [Wolt terms](https://merchant.wolt.com/en/deu/campaigns/merchant-terms-and-conditions)

### Inferences
- Swifora: let each store set a MOV (with an admin floor/ceiling). Decide between "block below MOV" and "small-order fee = gap". Keep the delivery fee Swifora-set and let stores fund "free delivery above X" as an offer. Offer min-spend checks should run against the item subtotal excluding fees.

### Gaps
- DoorDash's current small-order fee rules were not found.

## 6. Abuse controls and reporting

### Takeaway
Controls are mainly budget caps, audience eligibility (new / lapsed computed by the platform), min subtotal + max discount, platform review/removal rights, and account-level redemption caps. Reporting dashboards show redemptions, orders, sales, cost and new customers, with holdout-based uplift claims.

### Cited Findings
- Uber Eats Manager: all offers in one view, real-time performance monitoring, a "Rerun" button for top performers, built-in metrics and recommendations, external promotion IDs to link results across platforms. Older guidance: performance metrics sent one week after the offer ends. Planned: clearer ROI tracking and automatic budget shifting between ads and offers. — [Uber Eats May 2025 update](https://merchants.ubereats.com/gb/en/resources/articles/product-highlights/offers-updates-may-2025); [Uber blog](https://www.uber.com/gb/en/blog/running-offers-on-uber-eats)
- Uber-reported results (vendor claims): +23% orders and +15% sales from discounts in a global holdout study (2–30 June 2025); up to 2x orders for well-structured offers (2023 SMB holdout testing); +34% first-time customers. — [Uber Eats May 2025 update](https://merchants.ubereats.com/gb/en/resources/articles/product-highlights/offers-updates-may-2025)
- Wolt: campaign data via the Portal, usable only for planning and evaluating campaigns; retargeting, building user profiles or identifying users is prohibited. Wolt may reject or remove campaigns at any time. Fees accruing after a cancellation request but before removal may still be charged. — [Wolt self-serve terms](https://merchant.wolt.com/en/deu/campaigns/merchant-terms-and-conditions)
- DoorDash: budget-based limiting of redemptions, and the cost estimate is shown at setup. — [DoorDash help (search summary)](https://help.doordash.com/en-us/merchants/article/getting-started-with-doordash-promotions)
- Regulatory angle (Saudi): GAC is monitoring anti-competitive pricing practices among delivery apps. — [Argaam](https://www.argaam.com/en/article/articledetail/id/1875921)

### Inferences
- Swifora abuse controls: compute "new customer" server-side (first completed order on Swifora or at the store, tied to verified phone); one first-order discount per phone/device; never let the discounted item price fall below a floor (e.g. not below 0, or max %); block stores from inflating the base price right before a "discount" (keep a price-history check, like the "fake strike-through" problem regulators target); admin can pause any offer; and cancelled/refunded orders release budget.
- Store dashboard minimum: per offer — orders, redemptions, gross sales, discount cost, new customers, average basket, and the offer's commission impact.

### Gaps
- No official source detailed fraud/abuse rules (multi-account, price inflation before discount) on any platform. The inferences above are design suggestions, not documented platform practice.
- No published per-customer usage limits or fraud stats for Middle East platforms were found.
