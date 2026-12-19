# The account page («الشكل 2»): owner approval, 2026-12-16

```text
Date: 2026-12-16
Screen ID and source path: a driver's, customer's and store's page in the dashboard,
  swifora_backend/src/public/js/main.js (renderDriverResultFromDB, renderUserResultFromDB,
  renderStoreFile, accountPage), src/public/js/account-page.js, src/public/css/style.css
Reference: three pictures drawn in the conversation; the owner chose the second
Owner decision: APPROVED («الشكل 2», 2026-12-16), after saying the dashboard was hard to reach
  things in («كتير خطوات»، «ما بعرف وين الإشي»، «صعبة على الجوال»)
```

What the owner asked for, in their words: when they open a driver or any account, they find
everything about it there. If the account wrote to support, they read it from inside its page
without leaving to the support page. The message sent «لكل السائقين / المستخدمين / المتاجر» can
also be sent to this one account, the same way. The other subjects follow the same rule.

What is approved:

- **One page per account, its sections one under the other.** A fixed index at the side jumps
  to each section and shows what waits (open reports, unread support messages). On a phone the
  index is a row of chips at the top.
- **The header.** It has the name, state and contact, and three buttons: مراسلة (to «الدعم»),
  رسالة له وحده (to its section), and تعديل البيانات.
- **The sections, in this order:**
  1. ملخّص
  2. الدعم: its open conversation, read and answered on the page. The full messages load only
     when «افتح المحادثة» is pressed.
  3. الطلبات: its reports and statement.
  4. البلاغات
  5. المال: commission, payments and invoices; a store's account with the platform.
  6. التأمين
  7. رسالة له وحده: the same message as to everyone, with a preview of how it looks in the app,
     and the messages sent to it before.
  8. البيانات: with the driver's documents.
  9. إدارة الحساب: verification, password, email confirmation, سجل الحركات, freeze.
  10. ملاحظات الفريق
  11. الأجهزة والحظر
  12. حذف الحساب: alone, at the bottom.
- **Buttons sit with their subject.** Every button of the old cards is kept, in the section of
  its subject. The old support window opened from the card is replaced by the «الدعم» section.
- **Messages to everyone stay as they are.** The message to one account is added beside them.

Server changes made for it:

- `POST /admin/broadcast/:target/to/:userId`, with the same permission as the message to
  everyone of that kind.
- `GET /admin/broadcast/to/:userId`, with the permission `broadcast.view`.
- A message to one account is kept with `recipientId`, and the archive of messages to everyone
  leaves it out.
- The store's file says whether the store opens by its hours by itself (`autoOpen`).

The skill's registry (`.claude/skills/swifora-ui-ux/references/admin-status.md`) still needs this entry.

## On a phone («الشكل 2» للجوال): owner approval, 2026-12-16

The owner asked for a phone version. Three pictures were drawn: sections that open in place, large tiles, and tabs you swipe. The owner chose the second, large tiles («الشكل 2»).

What is approved, on screens 760px wide or narrower:

- **The header.** It has three large buttons: مراسلة, رسالة له and اتصال. اتصال calls the account's phone. تعديل البيانات moves into the data section.
- **The sections are large tiles,** two per row. Each tile has its icon and name, and a number when something waits in it.
- **A tile opens its section on its own,** and «كل الأقسام» goes back to the tiles. When an action redraws the page, the same section stays open.
- **The bottom bar.** It is الرئيسية، الطلبات، الحسابات، الدعم، المزيد. Each item opens its subject as the side menu does, so الرئيسية opens on بانتظارك.
- **On a computer nothing changes.**
