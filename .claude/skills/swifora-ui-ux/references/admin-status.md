# Administration dashboard — v3 shell approved 2026-11-30

```text
Date: 2026-11-30
Screen ID and source path: Admin dashboard v3 shell, swifora_backend/src/views/admin/ (index.ejs, partials/sidebar.ejs, login.ejs), src/public/css/style.css, src/public/js/theme.js
Dark reference: the live dashboard in Dark Mode (default)
Day reference: the live dashboard in Day Mode (app-bar sun/moon switch)
Owner decision: APPROVED (after previewing branch feat/dashboard-redesign)
Notes on what is approved: Android-matched Dark/Day tokens (theme_service.dart values), switch saved per browser; menu folded into groups (orders & finance, drivers, users, support & contact, content & settings); home page sections (needs attention cards fed by the menu badges, accounts, this month's orders, commissions, every service grouped as in the menu); Noto Sans Arabic.
Behavior changes requiring separate product/API approval: none — no API, data or permission change.
```

The approval covers the shell, theme and home page above. Inner pages (tables, forms, dialogs) only took the new tokens; a further layout change to any of them is still a proposal and follows the rules below.

## Earlier status (kept for history)

The Swifora admin dashboard is currently Node/Express server-rendered EJS + vanilla JS and includes orders, drivers, users, commissions, advertisements, settings, broadcasts, reports, support, etc. Supplied screenshots show dense desktop tables and significant mobile-sidebar overlap.

**There is no owner-approved admin redesign yet.** The official Swifora Dark and Day palette may guide *proposals* but is not an approval to replace admin layouts. Do not assume the mobile login's decorative skyline or mobile bottom tab bar belongs in an operations dashboard.

For an admin proposal:
- Preserve data density and transaction safety while increasing readability.
- Use responsive drawer/rail on small screens, tables with explicit responsive strategy, and high-contrast status chips.
- Group filters, search, bulk actions and destructive confirmations; offer safe previews for broadcasts.
- Separate operational alerts from KPI summaries.
- Cover loading, empty, error, pagination, permissions, concurrent edits and success confirmation.
- Show mockups in both Swifora Dark and Day modes and mark them `PROPOSED — NOT APPROVED`.
- After owner approves exact admin screens, add a new approval entry and image references before implementing.

**No admin CSS/HTML redesign merely because this skill is installed.**
