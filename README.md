# Swifora — سويفورا

<div dir="rtl">

## نبذة عن التطبيق

**سويفورا** منصة توصيل تجمع الزبائن والسائقين في فلسطين. يطلب الزبون ما يحتاجه، فيصل الطلب إلى السائقين في منطقته، ويرسل كل سائق عرض سعر. يختار الزبون العرض المناسب ويتابع الطلب حتى يصل.

المنصة من ثلاثة أجزاء:

- **تطبيق جوال** (Flutter) للزبائن والسائقين، لأندرويد و iOS.
- **خادم** (Node.js و MongoDB) يدير الحسابات والطلبات والعروض والعمولات والإشعارات والتحديثات الفورية.
- **لوحة تحكم** على الويب لفريق الإدارة، على `https://api.swifora.com/admin`.

| | القيمة |
|---|---|
| اسم التطبيق | Swifora |
| المعرّف (Android و iOS) | `com.swifora.app` |
| الإصدار الحالي | `1.0.5+3006` (في `pubspec.yaml`) |
| الخادم الحي | `https://api.swifora.com` |
| الخادم التجريبي | `https://api.swifora.com:8443`، وتطبيقه «سويفورا تجريبي» `com.swifora.app.staging` |

## الخدمات

| الخدمة | الوصف |
|---|---|
| طلب منتج | شراء منتج وتوصيله إلى الزبون |
| توصيل أشخاص | نقل الأشخاص من مكان إلى آخر |
| نقل بضاعة | نقل البضائع والأغراض |

## الميزات

### للزبون

- إنشاء حساب بالبريد الإلكتروني، أو الدخول بحساب Google. يُطلب رقم الهاتف والمنطقة مع أول طلب فقط.
- إنشاء طلب لأي من الخدمات الثلاث، مع العنوان ورقم التواصل.
- استلام عروض أسعار من السائقين وقبول المناسب منها.
- متابعة الطلب على الخريطة حتى التسليم، ومحادثة مع السائق داخل الطلب (نص وصور).
- تقييم السائق بعد انتهاء الطلب، وتقديم بلاغ عن طلب أو عن حساب.
- إشعارات فورية بكل تغيير في الطلب، ومحادثة مع فريق الدعم، حتى دون تسجيل الدخول.
- إرسال اقتراحات وملاحظات عن التطبيق، وقراءة سياسة الخصوصية وشروط الاستخدام كما يكتبها الفريق.
- طلب حذف الحساب من داخل التطبيق، مع إمكانية التراجع ما دام قيد المراجعة.

### للسائق

- التسجيل كسائق من التطبيق، ويبقى الحساب قيد المراجعة حتى يفعّله فريق الإدارة. مستندات التحقق (الهوية ورخصة القيادة) يضيفها الفريق من لوحة التحكم.
- استلام الطلبات الجديدة في منطقته ومحافظته فور إنشائها، واختيارياً استلام طلبات محافظته وهو في محافظة أخرى (يُجمع الموقع كل 10 دقائق، حتى والتطبيق مغلق).
- إرسال عروض الأسعار ومتابعة الطلبات المقبولة وعمليات التوصيل النشطة، وقائمة بالطلبات التي رفضها.
- إرجاع طلب لا يستطيع توصيله مع ذكر السبب: قبل بدء التوصيل يعود الطلب مفتوحاً لعروض سائقين آخرين، وبعده يصل بلاغ للفريق ليقرر.
- متابعة عمولة المنصة وفواتيرها. تُحتسب العمولة عند قبول العرض، ويُثبَت الدفع برمز من 8 أرقام يعطيه الفريق للسائق.
- تقييم الزبون بعد انتهاء الطلب، وتقرير بالطلبات والعروض السابقة.
- طلب حذف الحساب، ويتحقق الفريق أولاً من عدم وجود عمولة غير مدفوعة.

### لفريق الإدارة (لوحة التحكم)

- مراجعة تسجيل السائقين، وإضافة مستنداتهم، وتفعيل الحسابات أو إيقافها.
- متابعة الطلبات والعروض، وإلغاء الطلب أو إكماله أو إعادة إرساله للسائقين.
- إدارة العمولات: إعداداتها، وفواتير السائقين، وكشوف الحسابات، ورموز تأكيد الدفع.
- إدارة المحافظات والمناطق، والإعلانات مع إحصاءات المشاهدة والنقر، والرسائل الجماعية للزبائن أو السائقين.
- الرد على محادثات الدعم، ومعالجة البلاغات، وقراءة الاقتراحات، وتعديل سياسة الخصوصية وشروط الاستخدام.
- مراجعة طلبات حذف الحسابات. الحسابات المحذوفة تبقى في أرشيف ثلاثة أشهر ثم تُمسح، وتبقى سجلاتها المالية دون بيانات شخصية.
- حسابات للموظفين بصلاحيات مفصّلة لكل قسم. الموظف الجديد يبدأ بصلاحيات أحدث موظف، وأرباح المنصة لا تظهر إلا لمن له صلاحية `dashboard.money`.
- مصادقة ثنائية بتطبيق مصادقة مع 8 رموز استرداد، وتنبيه عند الدخول من جهاز جديد، وسجل لكل إجراء إداري.
- تحديث فوري للصفحات والعدّادات دون إعادة تحميل، وإشعارات المتصفح للموظفين.

### عامة

- واجهة بالعربية (من اليمين لليسار) والإنجليزية، ومظهر نهاري وليلي.
- حماية الحسابات: كلمات سر مشفّرة، وجلسات موقّعة يمكن إنهاؤها من الخادم، وحدّ لعدد المحاولات، وحماية لوحة التحكم من الهجمات الشائعة.
- استعادة كلمة السر عبر البريد الإلكتروني، وكلمة سر مؤقتة يغيّرها صاحبها عند أول دخول.

## التقنيات المستخدمة

| الجزء | التقنيات |
|---|---|
| التطبيق | Flutter و Dart، وإدارة الحالة بـ BLoC، و Dio للاتصال بالخادم، و Socket.IO للتحديثات الفورية، و flutter_map للخرائط، و Geolocator للموقع |
| الإشعارات | Firebase Cloud Messaging (مشروع Firebase: `swiforaa`)، و Web Push لموظفي اللوحة |
| تسجيل الدخول | JWT، و Google Sign-In، و TOTP للوحة التحكم |
| الخادم | Node.js 24 و Express، و MongoDB 8 عبر Mongoose، و Socket.IO |
| قاعدة البيانات | MongoDB على الخادم نفسه، replica set من عقدة واحدة (`rs0`) لأن الخادم يستعمل المعاملات و change streams |
| لوحة التحكم | صفحات EJS مع JavaScript، وجلسات محفوظة في MongoDB |
| الحماية | Helmet، و express-rate-limit، و bcrypt، وحماية CSRF |
| البريد | Nodemailer |
| الاختبارات | flutter_test، و node:test مع Supertest و MongoDB Memory Server |
| الاستضافة | خادم VPS لدى InterServer (Linux)، مع systemd و Nginx |

## هيكل المشروع

```
lib/                 كود التطبيق (الشاشات، BLoC، الخدمات، الواجهات)
test/                اختبارات التطبيق
assets/              الشعار والصور
android/ ios/        إعدادات المنصات
tool/                سكربت بناء نسخة الإصدار
swifora_backend/     الخادم ولوحة التحكم
  src/routes/        واجهات API وصفحات لوحة التحكم
  src/models/        نماذج قاعدة البيانات
  src/scripts/       أدوات الإدارة والنسخ الاحتياطي
  test/              اختبارات الوحدة
  integration/       اختبارات التكامل
deployment/          النشر على الخادم: systemd و Nginx و MongoDB والنسخ الاحتياطي والخادم التجريبي والبريد
docs/                وثائق إضافية (Firebase، و Google، و Google Play، والحماية، والتصميم)
.github/workflows/   رفع التطبيق إلى Google Play
```

## طريقة التشغيل

### المتطلبات

- Flutter 3.47 أو أحدث
- Node.js 24
- MongoDB بوضع replica set (المعاملات تحتاجه)

### تشغيل الخادم

```bash
cd swifora_backend
cp .env.example .env      # ثم املأ القيم المطلوبة
npm ci
ADMIN_EMAIL=... ADMIN_FULL_NAME=... ADMIN_PASSWORD=... npm run admin:bootstrap
npm run dev
```

يعمل الخادم على المنفذ 3000، ولوحة التحكم على `http://localhost:3000/admin`. قائمة المحافظات والمناطق تُحمَّل تلقائياً عند التشغيل.

أهم الإعدادات في ملف `.env`:

| الإعداد | الاستخدام |
|---|---|
| `MONGODB_URI` | عنوان قاعدة البيانات، مثل `mongodb://127.0.0.1:27017/stars_delivery?replicaSet=rs0` |
| `JWT_SECRET` و `SESSION_SECRET` | مفاتيح توقيع الجلسات |
| `SMTP_*` | إرسال البريد (استعادة كلمة السر وتنبيهات الأمان) |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | الإشعارات الفورية |
| `GOOGLE_OAUTH_CLIENT_IDS` | تسجيل الدخول بحساب Google |

### تشغيل التطبيق

```bash
flutter pub get
flutter run --dart-define=SWIFORA_SERVER_URL=http://10.0.2.2:3000
```

العنوان `10.0.2.2` يصل من محاكي أندرويد إلى الخادم على جهازك. على هاتف حقيقي استخدم عنوان جهازك في الشبكة.

### الاختبارات

```bash
flutter analyze
flutter test

cd swifora_backend
npm test                  # اختبارات الوحدة
npm run test:integration  # اختبارات التكامل (تشغّل MongoDB مؤقتة)
```

الاختبارات لا تعمل تلقائياً على GitHub، فشغّلها على جهازك قبل كل نشر.

### بناء نسخة الإصدار

```bash
powershell -ExecutionPolicy Bypass -File tool/build-release.ps1
```

يحتوي ملف `swifora-defines.json` على عنوان الخادم ومفاتيح Firebase و Google، ويُحفظ خارج المستودع بجانب مجلد المشروع (`..\swifora-defines.json`). يرفض السكربت البناء إذا كان الملف أو أحد مفاتيحه ناقصاً: بدونها يُبنى التطبيق بلا زر Google وبلا إشعارات دون أي خطأ. يرفض البناء أيضاً دون مفتاح التوقيع الرسمي (`android/key.properties`). ارفع رقم البناء في `pubspec.yaml` قبل كل نسخة.

ينتج عن الأمر `build/app/outputs/flutter-apk/app-release.apk` (نحو 70 ميجابايت) يعمل على كل هواتف أندرويد من الإصدار 7 فما فوق، القديمة والحديثة. أضف `-Staging` لبناء التطبيق التجريبي (`swifora-staging.apk`) الذي يتصل بالخادم التجريبي ويُثبَّت بجانب الحقيقي. أجهزة iPhone و iPad تحتاج نسخة iOS تُبنى على جهاز Mac.

### الرفع إلى Google Play

من تبويب Actions على GitHub شغّل **Google Play internal testing** يدوياً: يبني ملف AAB موقّعاً ويرفعه إلى مسار الاختبار الداخلي. يحتاج أسرار بيئة `google-play` المذكورة في أول الملف `.github/workflows/play-internal.yml`. يرفض Google Play رقم بناء استُعمل من قبل.

## الخادم الحي

- الخادم والقاعدة على خادم واحد لدى InterServer. القاعدة لا تُفتح إلا من داخل الخادم.
- النشر بنسخ إصدار من المستودع إلى الخادم وتبديله، مع رجوع تلقائي للإصدار السابق إن لم يعمل الجديد: [deployment/README.md](deployment/README.md).
- نسخة تجريبية على المنفذ 8443، لها قاعدتها ولوحتها وتطبيقها، فلا يصل شيء منها للمستخدمين: [deployment/staging/README.md](deployment/staging/README.md).
- نسخة احتياطية مشفّرة كل ليلة للقاعدة ومستندات السائقين والصور والإعدادات، مع بريد للمالك إن فشلت أو تأخرت: [deployment/backup/README.md](deployment/backup/README.md).

## وثائق إضافية

- [النشر على الخادم](deployment/README.md)
- [قاعدة البيانات على الخادم](deployment/mongodb/README.md)
- [النسخ الاحتياطي والاستعادة](deployment/backup/README.md)
- [الخادم التجريبي](deployment/staging/README.md)
- [بريد swifora.com على الخادم](deployment/mail/README.md) (جاهز، لم يُنشر بعد)
- [إعداد Firebase والإشعارات](docs/notifications/FIREBASE_SETUP.md)
- [إعداد تسجيل الدخول بحساب Google](docs/google-sign-in-setup.md)
- [الموقع في الخلفية ومتطلبات Google Play](docs/play-console/background-location.md)
- [الحماية](docs/security/SECURITY_HARDENING.md)

</div>

---

## About

**Swifora** is a delivery platform that connects customers and drivers in Palestine. A customer places an order, it reaches the drivers in their area, and each driver sends a price offer. The customer picks an offer and follows the order until it arrives.

The platform has three parts:

- **A mobile app** (Flutter) for customers and drivers, on Android and iOS.
- **A server** (Node.js and MongoDB) for accounts, orders, offers, commissions, notifications and live updates.
- **A web dashboard** for the admin team, at `https://api.swifora.com/admin`.

| | Value |
|---|---|
| App name | Swifora |
| ID (Android and iOS) | `com.swifora.app` |
| Current version | `1.0.5+3006` (in `pubspec.yaml`) |
| Live server | `https://api.swifora.com` |
| Staging server | `https://api.swifora.com:8443`, with its own app «سويفورا تجريبي», `com.swifora.app.staging` |

## Services

| Service | Description |
|---|---|
| Product order | Buy a product and deliver it to the customer |
| People transport | Take people from one place to another |
| Goods transport | Move goods and belongings |

## Features

### Customers

- Sign up with email, or with a Google account. Phone and area are asked only with the first order.
- Create an order for any of the three services, with the address and a contact number.
- Receive price offers from drivers and accept the right one.
- Follow the order on the map until it is delivered, and chat with the driver inside the order (text and pictures).
- Rate the driver after the order, and report an order or an account.
- Push notifications for every order change, and a chat with the support team, even without signing in.
- Send suggestions about the app, and read the privacy policy and terms of use as the team writes them.
- Request account deletion in the app, and withdraw it while it is under review.

### Drivers

- Sign up as a driver in the app; the account waits for the team to activate it. The verification documents (ID and driving licence) are added by the team in the dashboard.
- Receive new orders in their area and governorate as soon as they are created, and optionally orders from their governorate while in another one (location collected every 10 minutes, even with the app closed).
- Send price offers, follow accepted orders and active deliveries, and see the orders they turned down.
- Hand back an order they cannot deliver, with a reason: before the delivery starts it goes back open for other drivers' offers; after that the team gets a report and decides.
- Follow the platform commission and its invoices. Commission is counted when an offer is accepted; a payment is confirmed with an 8-digit code the team gives the driver.
- Rate the customer after the order, and a report of past orders and offers.
- Request account deletion; the team first checks for unpaid commission.

### Admins (dashboard)

- Review driver sign-ups, add their documents, and activate or suspend accounts.
- Follow orders and offers; cancel, complete or resend an order to drivers.
- Commissions: settings, driver invoices, account statements and payment confirmation codes.
- Governorates and areas, ads with view and tap statistics, broadcast messages to customers or drivers.
- Support chats, reports, suggestions, and editing the privacy policy and terms of use.
- Account deletion requests. Deleted accounts stay in an archive for three months and are then purged; their financial records are kept without personal data.
- Staff accounts with detailed permissions per section. A new staff account starts with the newest staff account's permissions; platform earnings show only with the `dashboard.money` permission.
- Two-factor sign-in with an authenticator app and 8 recovery codes, an alert on sign-in from a new device, and a log of every admin action.
- Pages and counters update live without reloading, and browser notifications for staff.

### General

- Arabic (right-to-left) and English interface, day and dark themes.
- Account security: hashed passwords, signed sessions the server can end, rate limits, and dashboard protection against common attacks.
- Password recovery by email, and temporary passwords that must be changed at the first sign-in.

## Technology

| Part | Technology |
|---|---|
| App | Flutter and Dart, BLoC for state, Dio for the API, Socket.IO for live updates, flutter_map for maps, Geolocator for location |
| Notifications | Firebase Cloud Messaging (Firebase project `swiforaa`), Web Push for dashboard staff |
| Sign-in | JWT, Google Sign-In, TOTP for the dashboard |
| Server | Node.js 24 and Express, MongoDB 8 with Mongoose, Socket.IO |
| Database | MongoDB on the server itself, a one-node replica set (`rs0`), as the server uses transactions and change streams |
| Dashboard | EJS pages with JavaScript, sessions stored in MongoDB |
| Security | Helmet, express-rate-limit, bcrypt, CSRF protection |
| Email | Nodemailer |
| Tests | flutter_test; node:test with Supertest and MongoDB Memory Server |
| Hosting | An InterServer VPS (Linux), with systemd and Nginx |

## Project structure

```
lib/                 App code (screens, BLoC, services, widgets)
test/                App tests
assets/              Logo and images
android/ ios/        Platform settings
tool/                Release build script
swifora_backend/     Server and dashboard
  src/routes/        API endpoints and dashboard pages
  src/models/        Database models
  src/scripts/       Admin and backup tools
  test/              Unit tests
  integration/       Integration tests
deployment/          Server deployment: systemd, Nginx, MongoDB, backups, staging, mail
docs/                Further documentation (Firebase, Google, Google Play, security, design)
.github/workflows/   Upload to Google Play
```

## Getting started

### Requirements

- Flutter 3.47 or newer
- Node.js 24
- MongoDB running as a replica set (transactions need it)

### Run the server

```bash
cd swifora_backend
cp .env.example .env      # then fill in the required values
npm ci
ADMIN_EMAIL=... ADMIN_FULL_NAME=... ADMIN_PASSWORD=... npm run admin:bootstrap
npm run dev
```

The server listens on port 3000 and the dashboard is at `http://localhost:3000/admin`. The governorate and area list loads automatically on start.

Main settings in `.env`:

| Setting | Used for |
|---|---|
| `MONGODB_URI` | Database address, e.g. `mongodb://127.0.0.1:27017/stars_delivery?replicaSet=rs0` |
| `JWT_SECRET` and `SESSION_SECRET` | Session signing keys |
| `SMTP_*` | Sending email (password recovery, security alerts) |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Push notifications |
| `GOOGLE_OAUTH_CLIENT_IDS` | Google sign-in |

### Run the app

```bash
flutter pub get
flutter run --dart-define=SWIFORA_SERVER_URL=http://10.0.2.2:3000
```

`10.0.2.2` reaches the server on your computer from the Android emulator. On a real phone, use your computer's network address.

### Tests

```bash
flutter analyze
flutter test

cd swifora_backend
npm test                  # unit tests
npm run test:integration  # integration tests (start a temporary MongoDB)
```

The tests do not run on GitHub; run them on your computer before every release.

### Release build

```bash
powershell -ExecutionPolicy Bypass -File tool/build-release.ps1
```

`swifora-defines.json` holds the server address and the Firebase and Google keys, and is kept outside the repository, next to the project folder (`..\swifora-defines.json`). The script refuses to build when the file or one of its keys is missing: without them Flutter builds an app with no Google button and no notifications, and says nothing. It also refuses to build without the release signing key (`android/key.properties`). Raise the build number in `pubspec.yaml` before every release.

The command builds `build/app/outputs/flutter-apk/app-release.apk` (about 70MB), which runs on every Android phone from Android 7 up, old or new. Add `-Staging` to build the staging app (`swifora-staging.apk`), which talks to the staging server and installs next to the real one. iPhone and iPad need an iOS build, made on a Mac.

### Upload to Google Play

On GitHub, run **Google Play internal testing** by hand from the Actions tab: it builds a signed AAB and uploads it to the internal testing track. It needs the `google-play` environment secrets listed at the top of `.github/workflows/play-internal.yml`. Google Play refuses a build number it has already received.

## The live server

- The backend and the database run on one InterServer server. The database accepts connections from the server itself only.
- A release is copied from the repository to the server and switched in, going back to the previous release automatically if the new one does not come up: [deployment/README.md](deployment/README.md).
- A staging copy answers on port 8443, with its own database, dashboard and app, so nothing done there reaches users: [deployment/staging/README.md](deployment/staging/README.md).
- A nightly encrypted backup of the database, driver documents, uploads and configuration, with an email to the owner when it fails or is late: [deployment/backup/README.md](deployment/backup/README.md).

## Further documentation

- [Server deployment](deployment/README.md)
- [The database on the server](deployment/mongodb/README.md)
- [Backup and restore](deployment/backup/README.md)
- [Staging](deployment/staging/README.md)
- [swifora.com email on the server](deployment/mail/README.md) (prepared, not deployed)
- [Firebase and notifications setup](docs/notifications/FIREBASE_SETUP.md)
- [Google sign-in setup](docs/google-sign-in-setup.md)
- [Background location and Google Play](docs/play-console/background-location.md)
- [Security](docs/security/SECURITY_HARDENING.md)

## Manual backup and restore

Besides the nightly backup, `swifora_backend` has a manual backup of the three data stores: the MongoDB database, the driver documents (`PROVIDER_DOCUMENTS_DIR`) and the uploads (`swifora_backend/uploads`). Write it to an absolute folder outside the repository, and stop the backend first so the database and files match.

```bash
export SWIFORA_BACKUP_ROOT="/absolute/protected/backup/root"
export SWIFORA_BACKUP_QUIESCED="SWIFORA_BACKUP_WRITES_QUIESCED"
npm run ops:backup
```

It creates a timestamped folder with `mongo.archive.gz`, `provider-documents/`, `uploads/` and a `manifest.json` of SHA-256 checksums (no addresses or secrets).

A restore replaces all data. Stop the backend, then:

```bash
export SWIFORA_RESTORE_FROM="/absolute/protected/backup/root/swifora-backup-YYYYMMDDTHHMMSSZ"
export SWIFORA_RESTORE_CONFIRM="RESTORE_SWIFORA_DATA"
npm run ops:restore
```

The archive and files are checked against `manifest.json` first; MongoDB is restored with `--drop`, then the documents and uploads are replaced.

Never put backups, database passwords, `.env` files or driver documents in Git.
