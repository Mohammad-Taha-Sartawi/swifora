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

## Driver and customer cards — approved 2026-12-04

```text
Date: 2026-12-04
Screen ID and source path: driver card and customer card (search results on the drivers and users pages), swifora_backend/src/public/js/main.js renderDriverResultFromDB / renderUserResultFromDB and the account card helpers, src/public/css/style.css (.acct-*)
Dark reference: assets/approved/admin/account-card-2026-12-04.html (dark switch)
Day reference: assets/approved/admin/account-card-2026-12-04.html (day switch)
Owner decision: APPROVED
Notes on what is approved: header (initials, name and verified badge, id and join date, state chips, phone and email with copy); the most used buttons in one row with مراسلة as the primary; key figures (orders, reports, commission due); one section per subject with its own buttons (البيانات الشخصية، المال والعمولة، البلاغات، إدارة الحساب); deletion alone in a danger zone at the bottom. Every existing field and button kept. The money section and figure are left out without dashboard.money.
Behavior changes requiring separate product/API approval: none (the driver answer also carries its join date).
```

## Driver documents window — approved 2026-12-04

```text
Date: 2026-12-04
Screen ID and source path: driver documents window (الوثائق on the driver card), swifora_backend/src/views/admin/partials/modals.ejs #documentsModal, src/public/js/main.js renderDriverDocuments / uploadDriverDocument / deleteDriverDocument, src/public/css/style.css (.ddoc-*)
Dark reference: assets/approved/admin/driver-documents-2026-12-04.html (dark switch)
Day reference: assets/approved/admin/driver-documents-2026-12-04.html (day switch)
Owner decision: APPROVED
Notes on what is approved: completion chip at the top; one row per document (small picture or PDF icon, kind, description, type/size/date/who added it, عرض / تنزيل / حذف); empty state; "إضافة وثيقة" section (kind from a list, optional description, file JPG/PNG/PDF up to 5 MB, رفع الوثيقة); delete asks first and says it cannot be undone. Applicants' documents (pending registrations) stay view-only as before. As everywhere in the dashboard, the upload and delete controls stay visible to an account without drivers.documentsManage and are refused on click.
Behavior changes requiring separate product/API approval: owner decided 2026-12-04 — staff upload from the dashboard (not the driver app), pictures and PDF, kind from a list plus a description; new permission drivers.documentsManage.
```

## Deleted accounts page — approved 2026-12-04

```text
Date: 2026-12-04
Screen ID and source path: deleted accounts page (حسابات محذوفة, menu group الدعم والتواصل after طلبات حذف الحسابات), swifora_backend/src/views/admin/index.ejs #deleted-accounts, partials/modals.ejs, src/public/js/main.js, src/public/css/style.css (.dacc-*)
Dark reference: assets/approved/admin/deleted-accounts-2026-12-04.html (dark switch)
Day reference: assets/approved/admin/deleted-accounts-2026-12-04.html (day switch)
Owner decision: APPROVED
Notes on what is approved: two tabs (customers, drivers) with counts and the usual search box; one row per account (initials, name, id, phone, email, when and how it was deleted and by whom, "purged in N days" chip, التفاصيل / استرجاع / حذف نهائي); empty state; a read-only details window (personal data, documents with view/download, orders, commission at deletion, support chat, ratings and reports, restore and delete-now at the bottom); restore and delete-now confirmations. The money section is left out without dashboard.money; buttons stay visible and are refused on click without permission.
Behavior changes requiring separate product/API approval: owner decided 2026-12-04 — every account deletion moves the account here for 3 months, then it is purged with nothing left on the server; staff may view, restore (if the email/phone are free) and delete now; the person may sign up again meanwhile; new permissions to view and to restore/delete; after the purge orders, commission payments and driver invoices stay without identity; the app's deletion text says data is kept 3 months.
```

## Layout A, one page per subject — approved 2026-12-09

```text
Date: 2026-12-09
Screen ID and source path: the dashboard shell and menu, swifora_backend/src/views/admin/index.ejs, partials/sidebar.ejs, src/public/css/style.css, src/public/js/main.js
Dark reference: assets/approved/admin/dashboard-layout-a-2026-12-09.html (moon/sun switch)
Day reference: the same file, day switch
Owner decision: APPROVED (chose layout A of three, 2026-12-09)
Notes on what is approved:
- The menu has 8 subjects instead of 27 pages: الرئيسية، الطلبات والمال، السائقون، الزبائن، المتاجر، الدعم، الإعدادات، الموظفون. Each subject has its name and a one-line description.
- Each subject is one page: a title and description, the subject's sections as tabs, and a line under the tabs saying what the open section is for. Names are plain and say what the section does; the owner asked that every name be clear.
- Yellow counts show waiting work, on the tabs and summed on the subject. The home page has نظرة عامة، بانتظار قرارك (the old follow-up page) and المسجّلون حسب المنطقة (the old areas page). The "every service" grid is dropped, because the menu now does that job.
- إضافة سائق is a button on السائقون that opens a side panel.
- The personal settings move to the حسابي menu in the top bar: password, two-step sign-in, time format and sign-out. The alerts bell (alerts on this device) stays its own button next to حسابي, as before, because it shows a count. الإعدادات keeps العمولة والاشتراك، الإعلانات في التطبيق and الشروط والخصوصية.
- On phones the menu is a drawer and the bottom bar stays. Every existing field, button and permission rule is kept.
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
