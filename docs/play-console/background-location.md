# الموقع في الخلفية: سياسة الخصوصية ونموذج Google Play والفيديو

يخص هذا الملف ميزة «استقبال الطلبات أثناء تواجدي في محافظات أخرى» للسائقين،
التي تجمع موقع السائق كل 10 دقائق حتى عندما يكون التطبيق مغلقاً. لهذا يطلب
التطبيق إذن `ACCESS_BACKGROUND_LOCATION` («السماح طوال الوقت»)، وتطلب Google
ثلاثة أشياء قبل قبول النسخة: سياسة خصوصية تذكر ذلك، وتصريحاً في Play Console،
وفيديو قصيراً.

> الخطوات بالترتيب: (1) تحديث سياسة الخصوصية في لوحة التحكم ← (2) نشر الباك إند
> ورفع النسخة إلى Play Console ← (3) تعبئة نموذج الأذونات مع رابط الفيديو ←
> (4) تحديث نموذج أمان البيانات ← (5) إرسال النسخة للمراجعة.

---

## 1. سياسة الخصوصية (تُعدَّل من لوحة التحكم)

سياسة الخصوصية المعروضة الآن للمستخدمين هي النص المحفوظ في لوحة التحكم
(الإعدادات ← سياسة الخصوصية، آخر تعديل 18 نوفمبر 2026)، وليست النص الافتراضي
في الكود. لذلك يجب إضافة التعديلات التالية من لوحة التحكم ثم حفظها.

### أ. في البند «3. البيانات التي قد نجمعها»، الفقرة «ب. بيانات الموقع الجغرافي»

احذف هذا السطر العام:

```
لا ينبغي أن يعمل جمع الموقع في الخلفية إلا إذا كانت هناك حاجة فعلية للخاصية، وبعد توضيحها والحصول على الأذونات المطلوبة.
```

وضع مكانه:

```
- موقع الكابتن في الخلفية: للكباتن الذين يفعّلون خيار «استقبال الطلبات أثناء تواجدي في محافظات أخرى» فقط، يجمع التطبيق الموقع الجغرافي الدقيق للكابتن من خلال خدمة GPS كل 10 دقائق تقريباً، حتى عندما يكون التطبيق مغلقاً أو غير مستخدم.

يُستخدم هذا الموقع حصراً لتحديد المحافظة التي يتواجد فيها الكابتن حالياً، حتى تصله طلبات العملاء المسجلين في محافظته الأصلية أثناء تواجده في محافظة أخرى، ولعرض عدد الكباتن المتواجدين في كل محافظة على عملاء محافظته (عدد فقط، دون إظهار موقع أي كابتن أو هويته). لا يُعرض هذا الموقع على العملاء، ولا يُستخدم للتسويق أو الإعلانات، ولا يُباع أو يُشارك مع أي جهة لهذا الغرض.

لا يبدأ جمع الموقع في الخلفية إلا بعد أن يفعّل الكابتن الخيار بنفسه، ويوافق على رسالة توضح ذلك واستهلاك البطارية، ويمنح التطبيق إذن الموقع «طوال الوقت». ويستطيع الكابتن إيقافه في أي وقت بتعطيل الخيار من الشاشة الرئيسية، أو بسحب إذن الموقع من إعدادات جهازه، فيتوقف الجمع، ويُحذف تحديد المحافظة الحالية المسجل للكابتن لهذا الغرض.
```

### ب. في البند «12. أذونات التطبيق»

استبدل السطر `- الموقع الجغرافي.` بالسطرين:

```
- الموقع الجغرافي أثناء استخدام التطبيق.
- الموقع الجغرافي في الخلفية («السماح طوال الوقت»)، للكباتن الذين يفعّلون خيار استقبال الطلبات أثناء تواجدهم في محافظات أخرى فقط، كما هو موضح في البند 3 (ب).
```

### ج. في أعلى السياسة

غيّر تاريخ آخر تحديث إلى تاريخ الحفظ، مثلاً:

```
تاريخ آخر تحديث: 29 نوفمبر 2026
```

> تحدّث النص الافتراضي في الكود أيضاً بنفس المعنى، لكنه لا يظهر إلا إذا لم
> يُحفظ نص في لوحة التحكم.

---

## 2. نموذج الأذونات في Play Console

المكان: **Play Console ← التطبيق ← Policy and programs ← App content ← Sensitive
app permissions ← Location permissions**. يظهر النموذج بعد رفع نسخة تحتوي إذن
`ACCESS_BACKGROUND_LOCATION`.

Google تراجع النموذج بالإنجليزية، فهذه نصوص جاهزة للنسخ:

**What is the main purpose of your app? / Core functionality**

```
Swifora is a delivery marketplace in Palestine that connects customers who need a delivery with independent drivers ("captains") who make price offers on their orders.
```

**Which feature uses location in the background?**

```
"Receive orders while I am in other governorates" (optional, drivers only, off by default).

Drivers normally receive orders from customers registered in their own governorate. When a driver turns this feature on, the app collects the driver's precise location every 10 minutes, even when the app is closed or not in use. The server uses it only to determine which governorate the driver is currently in. When a customer from the driver's home governorate needs a delivery from the governorate where the driver currently is, the order is sent to that driver. Customers of the driver's home governorate also see how many drivers from their governorate are in other governorates right now (a count only; no driver's location or identity is shown).
```

**Why does this feature need background location? (why foreground is not enough)**

```
Orders are created by customers at any time, while drivers are usually driving with the app closed or in the background. To send an order only to the drivers who are in the requested governorate at that moment, the server must know each opted-in driver's current governorate. When an order from another governorate is created, the server wakes the opted-in drivers' apps with a silent push to send a fresh location. With "while using the app" only, a driver whose app is closed could not be located, and the feature could not work.
```

**How do users opt in and out? / Prominent disclosure**

```
The feature is off by default. When a driver turns it on, the app shows an in-app disclosure before any permission request:
"The app will collect your location with GPS every 10 minutes, even when the app is closed or not in use, to use it for receiving orders from customers of your governorate (Salfit) while you are in other governorates. Using the GPS increases your device battery use. By allowing the app to use it, you agree to this."
Only after the driver taps "I agree, allow GPS" does the app request the location permission and then "Allow all the time". If the driver declines, the feature stays off. Turning the feature off (with a confirmation that explains what the driver gives up) stops the collection immediately. Customers are never asked for background location.
```

**Video link**

ضع رابط الفيديو (القسم 3).

---

## 3. سيناريو الفيديو (30 ثانية تقريباً)

ترفع الفيديو على YouTube بخيار «غير مدرج» (Unlisted)، أو على Google Drive بصلاحية
«أي شخص لديه الرابط»، وتضع الرابط في النموذج.

**التحضير**
- هاتف أندرويد 11 أو أحدث، عليه آخر نسخة من التطبيق.
- حساب سائق تجريبي، والخيار **معطّل**، وإذن الموقع للتطبيق مضبوط على
  «اسأل في كل مرة» أو «أثناء الاستخدام فقط» (من إعدادات الهاتف ← التطبيقات ← Swifora ← الأذونات).
- اختر **الإنجليزية** من إعدادات التطبيق، فهي لغة المراجعين.
- شغّل مسجّل الشاشة المدمج في الهاتف.

**المشاهد**

| الثانية | ماذا يظهر | ملاحظة |
|---|---|---|
| 0–4 | فتح التطبيق على الشاشة الرئيسية للسائق | يظهر أنه حساب سائق |
| 4–8 | النزول إلى «Receive orders while I am in other governorates» تحت خيار مستوى المحافظة | المفتاح مطفأ |
| 8–16 | الضغط على المفتاح فتظهر رسالة الموافقة | توقّف 3–4 ثوانٍ ليقرأ المراجع النص كاملاً |
| 16–19 | الضغط على «I agree, allow GPS» | |
| 19–24 | يظهر طلب النظام، ثم صفحة «Allow all the time» | اختر «Allow all the time» |
| 24–28 | العودة إلى التطبيق: المفتاح مفعّل ورسالة «You will get orders…» | |
| 28–32 | (اختياري) الضغط على المفتاح مرة أخرى لإظهار رسالة التعطيل ثم «Cancel» | يوضح أن الإيقاف سهل |

لا تُظهر في الفيديو أرقام هواتف أو بريداً حقيقياً.

---

## 4. نموذج أمان البيانات (Data safety)

المكان: **App content ← Data safety ← Manage**. عدّل قسم الموقع:

| السؤال | الإجابة |
|---|---|
| Location: Approximate location | Collected |
| Location: Precise location | Collected |
| Is this data shared with third parties? | No (لا تُعطى لأي جهة خارجية؛ مزودو الخدمات التقنية مثل الاستضافة والإشعارات لا يُعدّون «مشاركة» في تعريف Google) |
| Is this data processed ephemerally? | No |
| Is collection required or optional? | Optional (يستطيع المستخدم الرفض، والتطبيق يعمل بدون الموقع في الخلفية) |
| Why is this data collected? | App functionality |

وفي الأسئلة العامة: البيانات مشفرة أثناء النقل (Yes، الاتصال عبر HTTPS)، ويستطيع
المستخدم طلب حذف بياناته (Yes، من داخل التطبيق: طلب حذف الحساب).

---

## 5. بعد الإرسال

- المراجعة تأخذ عادة من بضعة أيام إلى أسبوع.
- إذا رفضت Google وطلبت توضيحاً، يأتي السبب في Inbox الخاص بـ Play Console.
  الأسباب المعتادة: فيديو لا يُظهر رسالة الموافقة كاملة، أو سياسة خصوصية لا تذكر
  الموقع في الخلفية.
- إذا كنتم توزعون الـ APK مباشرة فقط (دون Google Play)، فلا يلزم النموذج ولا
  الفيديو، ويبقى تحديث سياسة الخصوصية مطلوباً.
