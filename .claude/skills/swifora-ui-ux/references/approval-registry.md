# Owner approval registry — authoritative (2026-11-14, updated 2026-12-15)

## 2026-12-15 — new app-wide direction APPROVED: «واضح وكبير + هوية سويفورا» (Clear & Large + Swifora identity)

The owner reviewed five redesign directions (artifact https://claude.ai/artifact/VPSwHaEBDTxcd33hM6NJHn), chose direction 5 «واضح وكبير», accepted the recommendation to add Swifora identity, and replied «اعتمده وكمّل» (approve it and continue).

- **Approved as the direction for the whole mobile app** (customer, driver, store), Day and Dark. It supersedes the visual style of the 2026-11-14 references below; their screen *content/structure* rules still apply.
- **Approved screens (both modes):** Customer Home, Customer Order Tracking, Driver Home, Store Orders. Reference HTML: `assets/approved/clear-2026-12-15/chosen-day.html` and `chosen-night.html`.
- **Style rules:** font Almarai; Day bg #FDFDFD / page #EEF2F4, text #0B1C29, secondary #4A5B67, borders #D4DCE1; primary teal #00707A (text-on-white teal #00606A); gold for prices/alerts #8A5410 text, #F2C478 chips, #FBF0DC tint; success #1B6E46 on #E6F3EC. Dark bg #061624, cards #102838, text #F5FAFC, secondary #B3C8D2, borders #2A4A5E, teal #0BCBD0, gold #E9B35B, success #4FE3B5. Base text 18px, secondary 15px, list rows ~64px with thin dividers, buttons 52px tall with 16px labels (owner picked the middle size on 2026-12-15 after comparing 48 / 52 / 58), radius 16–20px, bottom nav 84px with labels and a tinted active pill, Swifora mark at the top of each role's home.
- **Remaining screens: APPROVED the same day** (owner: «كلهم تمام، اعتمدهم»). 28 more screens, each in Day and Dark:
  - Auth: login, sign-up, forgot password, «حسابي» sheet.
  - Customer order: create order, offers, my orders with return code, order chat.
  - Shopping: sections, store page, store order form, price approval.
  - Driver orders: new orders, submit offer, active delivery, delivery-code sheet.
  - Driver money: earnings, earnings history, commission payment, commission plan.
  - Store: home, set price sheet, handover with driver, store hours.
  - Shared: notifications, profile, insurance wallet, store billing.
  - Generator and content: `assets/proposals/clear-2026-12-15/build.js` + `boards.js` (`node build.js boards.js` writes day + night HTML).
  - Not drawn: settings (2 items, follows the same style), invoices, ratings, signup completion, maintenance. Those follow the style but have no picture yet.
- Visual approval only: no backend, flow or feature changes are implied.


**Owner approved** exactly these four mobile screen groups in **both** Dark Mode and Day Mode:

| ID | Screen | Dark reference | Day reference | Approval | Implemented? |
|---|---|---|---|---|---|
| M-LOGIN | Login / Role selection | `assets/approved/login-dark.png` | `assets/approved/login-day.png` | **APPROVED** | Not asserted; check repository |
| M-CUSTOMER-HOME | Customer Home Dashboard | `assets/approved/customer-home-dark.png` | `assets/approved/customer-home-day.png` | **APPROVED** | Not asserted; check repository |
| M-DRIVER-HOME | Driver Dashboard | `assets/approved/driver-home-dark.png` | `assets/approved/driver-home-day.png` | **APPROVED** | Not asserted; check repository |
| M-CREATE-ORDER | Create New Order | `assets/approved/create-order-dark.png` | `assets/approved/create-order-day.png` | **APPROVED** | Not asserted; check repository |

Paths above are relative to the skill directory. They are bundled with the skill.

**Rejected:** Third login theme — glossy violet/purple sci-fi/futuristic theme. Do not use for any screen, icon set or admin design.

**Unapproved / pending:** Every other mobile screen (offers, active orders, notifications, profiles, support, reports, etc.), all dialogs, and all admin dashboard pages/variants. Existing screenshots of these are evidence of the old UI, **not owner approval** of a new design.

**The approval is for visual design direction and UX structure.** It is not a request to deploy, modify backend APIs, add sign-in providers, change auth/security rules, alter order state transitions, or claim screenshot designs are already functional.

**Next approvals:** Collect further screens in groups of three, each with Dark and Day Mode, obtain explicit owner feedback, update this registry and add references **only after approval**. Do not assume approvals from silence.
