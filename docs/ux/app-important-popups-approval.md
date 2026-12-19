# The red window and the sign-up review window (app)

Approved by the owner on 2026-12-16 («تمام، اشتغل»), from a picture of both
windows.

## 1. The red window: what must not be missed

Before this, these showed as a line at the bottom of the screen, or not at
all. They now show in a red window in the middle of the screen:

- red border, red icon and red title; the reason underneath;
- it does not close by tapping outside or with the back button;
- «موافق» unlocks after a 5-second countdown («موافق (5)» … «موافق (1)»).

Code: `lib/widgets/ui/important_alert.dart` (`showImportantAlert`,
`ImportantAlertHost`).

| Event | Where it shows | How the app learns it |
|---|---|---|
| The team froze the account while the app was open | sign-in screen, with the reason | socket `account_frozen` {title, message} just before the connection closes (`services/accountFreeze.js`), kept in `ImportantNotice` |
| The team deleted the account while the app was open | sign-in screen | socket `account_deleted` |
| Signing in to a frozen account | sign-in screen, with the reason | refusal `ACCOUNT_INACTIVE` + `state: 'frozen'` |
| Signing in to a deleted account | sign-in screen | `state: 'deleted'` |
| Sign-up refused (driver, store) | sign-in screen, with the reason | `SIGNUP_REJECTED` |
| Request to delete the account refused | the home screen (customer, driver, store) | `notification_new` type `account_deletion_declined` |
| Driver stopped for an unpaid commission | driver home | `commission_frozen` |
| Store closed for unpaid dues | store home | `store_billing_frozen` |

Several notices arrive together: they show one after another. The foreground
push of the same notice no longer adds a line at the bottom.

Not covered: a notice that arrived while the app was closed reaches the phone
as a push and waits in the notifications list. It does not pop up when the app
opens. A refused deletion also shows on the account deletion screen.

## 2. After signing up: review from one hour to 24 hours

`_showPendingApproval` in `lib/screens/login_screen.dart`:

- Right after signing up, the title is «تم استلام طلبك، وسيتم مراجعته». When
  signing in while the account waits, the title is «حسابك قيد المراجعة», with
  the server's words.
- Body text:
  - «المراجعة تأخذ من ساعة إلى 24 ساعة.»
  - «سنخبرك بالنتيجة على رقمك ‎0599…‎، وعلى بريدك الإلكتروني إن أدخلته.» The
    number entered is shown. If it is not known, the text says «على الرقم الذي
    أدخلته».
  - Email confirmation, and the push line for drivers and stores, as before.
- Button: «فهمت» after signing up, «حسناً» when signing in.

The store sign-up now returns the phone number it was sent with, so the store
window shows the number.
