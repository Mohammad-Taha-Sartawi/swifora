# Dashboard layout B ("by job"): owner approval, 2026-12-12

The reference page is [dashboard-layout-b-2026-12-12.html](dashboard-layout-b-2026-12-12.html). Use its moon/sun switch to see the dark and day versions.

```text
Date: 2026-12-12
Screen ID and source path: the dashboard menu, tabs, top bar and home, swifora_backend/src/views/admin/index.ejs, partials/sidebar.ejs, src/public/css/style.css, src/public/js/main.js
Dark reference: docs/ux/dashboard-layout-b-2026-12-12.html (moon/sun switch)
Day reference: the same file, day switch
Owner decision: APPROVED («معتمد، طبّقه», 2026-12-12), after saying layout A was still hard to use
```

What is approved:

- **The menu.** It is ordered by job, not by kind of account: الرئيسية، الطلبات، الحسابات، المال، الدعم والبلاغات، الرسائل، الإعدادات، الموظفون. الموظفون is for the owner only.
- **One search box in the top bar.** It finds a driver, customer or store by name, ID, phone or email. It also offers to search the orders for the same text.
- **One tab per job, with a kind switch.** Where the same job exists for drivers, customers and stores, it is one tab with a switch (السائقون / الزبائن / المتاجر). This covers all accounts, join requests, reports and group messages.
- **الرئيسية.** It opens on بانتظارك, one list of what waits for a decision. Its other tabs are أرقام and حسب المنطقة. The 10 attention cards are removed.
- **المال.** It holds driver commission, store accounts, payment confirmation, and the month's commission report with its Excel download.
- **الإعدادات.** Each setting is its own row that opens: maintenance mode, commission, plans and VAT, and company details. The other tabs are تحديث التطبيق، الإعلانات، الشروط والخصوصية and أقسام المتاجر.
- **Nothing is removed.** Every existing field, button, card, window and permission rule is kept. Only the place where each is reached changes.

Behavior changes that need separate product or API approval: none. The only server change is that the dashboard's store list (`GET /admin/stores`) takes a search parameter `?q=`, which the top-bar search uses.

The skill's registry (`.claude/skills/swifora-ui-ux/references/admin-status.md`) still needs this entry. The working session could not edit the `.claude` folder.
