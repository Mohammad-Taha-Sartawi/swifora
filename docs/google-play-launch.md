# قبل النشر على متجر جوجل: أربع خطوات بإيد صاحب الحساب

كُتب يوم 12/12/2026. الكود لهالخطوات الأربع جاهز، وفاضل بس اللي بينعمل من لوحة جوجل ومن لوحة فايربيس.

---

## ١. رابط حذف الحساب

جوجل بتطلب رابط بيقدر الشخص يطلب منه حذف حسابه بدون ما يفتح التطبيق.

**الرابط:** `https://api.swifora.com/delete-account`

> الرابط بيشتغل بس بعد ما تنزل هالنسخة من الخادم على الخادم الحقيقي.

**وين بتحطه:** لوحة جوجل للمطوّرين ← التطبيق ← «محتوى التطبيق» (App content) ← «أمان البيانات» (Data safety) ← سؤال حذف الحساب ← الصق الرابط.

**شو بتعمل الصفحة:**
- الشخص بكتب بريده، وبوصله رابط تأكيد صالح ٢٤ ساعة.
- بيضغط «تأكيد طلب الحذف»، فبيوصل الطلب لـ«طلبات حذف الحساب» باللوحة، مكتوب عليه «من صفحة الموقع».
- الفريق بيراجعه زي أي طلب جاي من التطبيق.

ومن التطبيق كمان: «حسابي» ← «حذف الحساب». صار هالإشي موجود للزبون والسائق والمتجر.

---

## ٢. إذن الموقع بالخلفية (للسائق)

التطبيق بيطلب إذن الموقع «طوال الوقت» عشان ميزة واحدة: **«استقبال الطلبات أثناء تواجدي في محافظات أخرى»**.

- السائق بيشغّلها بنفسه من شاشته الرئيسية، وبيوافق قبلها على رسالة بتشرحله شو بصير.
- وهي شغّالة، الخادم بيسأل عن موقع السائق كل ١٠ دقائق برسالة صامتة، حتى لو التطبيق مسكّر، عشان يعرف بأي محافظة هو ويوصّله طلباتها.
- بيقدر يطفّيها بأي وقت.

جوجل بتطلب تصريح لهالإذن، مع فيديو قصير.

**وين:** «محتوى التطبيق» ← «أذونات الموقع» (Location permissions).

**النص اللي بتلصقه** (بالإنجليزي، لأن المراجعين عند جوجل بقروه):

```
Swifora is a delivery app. Drivers can turn on the feature "Receive orders while I am in other governorates" from their home screen. When it is on, the app collects the driver's location in the background, about every 10 minutes and also when the app is closed, so that orders placed in the governorate where the driver is now are sent to them. Without background location the driver would only receive orders from their home governorate. The feature is off by default; the driver turns it on after a prominent in-app disclosure that explains the background collection, and can turn it off at any time from the same screen. The location is used only to match drivers with nearby orders; it is not sold or used for advertising.
```

**الفيديو** (٣٠ ثانية تقريبًا، صوّر شاشة التلفون):
1. افتح التطبيق بحساب سائق.
2. بالشاشة الرئيسية اضغط زر «استقبال الطلبات أثناء تواجدي في محافظات أخرى».
3. خلّي رسالة الموافقة تبيّن بالفيديو، واضغط «أوافق وأسمح بتشغيل GPS».
4. لما التلفون يطلب الإذن، اختار «السماح طوال الوقت».
5. بيّن إن الخيار صار شغّال، وبعدين طفّيه عشان يبيّن إنه بنطفى.

ارفع الفيديو على يوتيوب كـ«غير مدرج»، وحط الرابط بالتصريح.

**إذا ما بدك هالتعب:** بنقدر نشيل الميزة والإذن من التطبيق، بس السائق ساعتها بتوصله بس طلبات محافظته.

---

## ٣. تسجيل أعطال التطبيق (كراشلتكس)

صار التطبيق يبعت أعطاله لخدمة جوجل.
- ببعت بس من نسخ الإصدار على أندرويد وآيفون.
- ما ببعت أي بيانات شخصية.

**المطلوب منك:** لوحة فايربيس ← مشروع سويفورا ← «Crashlytics» ← فعّل الخدمة لتطبيق أندرويد `com.swifora.app` ولتطبيق آيفون.

- أول عطل بيبيّن باللوحة بعد ما نسخة إصدار تقع ويرجع حدا يفتحها.
- النسخة التجريبية `com.swifora.app.staging` ما فيها فايربيس، فما بتبعت إشي.

**بـ«أمان البيانات» عند جوجل** لازم تختار إن التطبيق بيجمع «سجلات الأعطال» و«التشخيص»، لغرض «تحليل الأداء»، وإنها ما بتنشارك مع حدا.
سياسة الخصوصية أصلًا بتذكر «سجلات الأعطال» و«تحليل الأعطال».

---

## ٤. خدمة الموقع بالمقدّمة أثناء التوصيل (Foreground service)

لما السائق يضغط «الطريق للزبون» بينفتح جوجل مابس أو ويز، وتطبيقنا بروح على الخلفية. عشان الزبون يضل يشوف السائق ماشي عالخريطة، صار التطبيق يضل يبعت موقع السائق كل ١٠ ثواني **بس وهو في توصيل** (طلب مقبول أو قيد التوصيل).

- وهي شغّالة، أندرويد بيبيّن إشعار ثابت: «سويفورا تشارك موقعك مع الزبون أثناء التوصيل».
- بتبلش بس والتطبيق مفتوح قدام السائق، وبتوقف لحالها لما التوصيل يخلص (تسلّم، انلغى، رجع الطلب) أو السائق يطلع من حسابه، ومعها بيروح الإشعار.
- ما بتحتاج إذن «طوال الوقت»؛ إذن «أثناء استخدام التطبيق» بكفّي.

جوجل بتسأل عن أي «خدمة بالمقدّمة» (foreground service) بالتطبيق.

**وين:** «محتوى التطبيق» ← «أذونات الخدمات التي تعمل في المقدّمة» (Foreground service permissions) ← اختار النوع **Location**.

**النص اللي بتلصقه:**

```
Swifora is a delivery app. While a driver has a delivery in progress (an order accepted or out for delivery), the app uses a foreground service of type location to keep sending the driver's location to the customer about every 10 seconds, so the customer can follow the delivery on a live map. The driver usually opens turn-by-turn directions in Google Maps or Waze from our app, which puts Swifora in the background; without the foreground service the customer's map would stop moving. The service starts only while the app is open on screen and a delivery is in progress, shows a persistent notification ("Swifora is sharing your location with the customer during the delivery"), and stops by itself, with its notification, as soon as the delivery is completed, cancelled or returned, or the driver signs out. The location is used only for the customer's live tracking of this delivery; it is not sold or used for advertising.
```

**الفيديو** (٢٠ ثانية تقريبًا): بحساب سائق عنده طلب قيد التوصيل، افتح «طلباتي النشطة»، اضغط «الطريق للزبون» واختار جوجل مابس، انزل شريط الإشعارات وبيّن الإشعار، وبعدين ارجع للتطبيق وسلّم الطلب وبيّن إن الإشعار راح.
