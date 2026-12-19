# إعداد تسجيل الدخول عبر Google

زر «المتابعة باستخدام Google» جاهز في التطبيق والسيرفر، لكنه **لا يظهر للمستخدمين** حتى تضيف معرّفات Google أدناه. لا توجد أسرار هنا: معرّفات عملاء OAuth علنية بطبيعتها.

## 1. في Google Cloud Console (أو Firebase لنفس المشروع)

1. افتح مشروع Firebase الحالي للتطبيق (نفس مشروع الإشعارات) في <https://console.cloud.google.com>.
2. **APIs & Services ← OAuth consent screen:**
   - النوع **External**.
   - اسم التطبيق «Swifora Delivery»، وبريد الدعم، والشعار.
   - رابط سياسة الخصوصية: `https://<عنوان السيرفر>/privacy`
   - رابط شروط الاستخدام: `https://<عنوان السيرفر>/terms`
   - انشر الشاشة (Publish).
3. **Credentials ← Create credentials ← OAuth client ID ← Web application.** سمِّه «Swifora server» وانسخ **Client ID**. هذا هو «معرّف الويب».
4. **أنشئ معرّفاً من نوع Android** (Create credentials ← OAuth client ID ← Android):
   - **Package name:** `com.swifora.app`
   - **SHA-1:** أنشئ عميلاً لكل بصمة توقيع:
     - **للتجربة (debug)، على هذا الجهاز:** `ED:8E:24:FD:4B:4C:2C:21:FB:9D:C5:C0:F0:44:AA:8D:73:81:AE:EE`
     - **لنسخة الإصدار (upload key):** شغّل الأمر التالي مع مسار مفتاحك من `android/key.properties`:
       ```
       keytool -list -v -keystore <مسار المفتاح> -alias <الاسم>
       ```
     - **إذا كان النشر عبر Google Play App Signing:** انسخ SHA-1 من Play Console ← Test and release ← App integrity ← App signing key.

## 2. السيرفر

أضف إلى `/etc/stars-delivery/stars-delivery.env`:

```
GOOGLE_OAUTH_CLIENT_IDS=<معرّف الويب>
```

ثم أعد تشغيل الخدمة. بدون هذا السطر يرفض السيرفر تسجيل الدخول عبر Google برسالة واضحة.

## 3. بناء التطبيق

أضف إلى أمر البناء (مع باقي `--dart-define` الحالية):

```
--dart-define=GOOGLE_SERVER_CLIENT_ID=<معرّف الويب>
```

## 4. iOS (عند إصدار نسخة iOS)

الكود جاهز (الرابط مسجّل في `Info.plist`). باقي خطوتان:

1. في Google Cloud Console أنشئ معرّف OAuth من نوع **iOS**:
   - **Bundle ID:** `com.swifora.app`
   - انسخ **Client ID** و **iOS URL scheme** (هو المعرّف مقلوباً، مثل `com.googleusercontent.apps.1234-abcd`).
2. ضع القيمتين في مكانهما:
   - في `swifora-defines.json`: `"GOOGLE_IOS_CLIENT_ID": "<معرّف iOS>"`
   - في `ios/Flutter/GoogleSignIn.xcconfig` (يكتبه `ios/ci_scripts/ci_post_clone.sh` في Xcode Cloud، أو باليد للبناء المحلي): `GOOGLE_REVERSED_CLIENT_ID = <المعرّف مقلوباً>`

بدون هاتين الخطوتين لا يظهر زر Google على iPhone.

**تذكير:** Apple تشترط زر «المتابعة باستخدام Apple» في أي تطبيق iPhone يعرض الدخول عبر Google. راجع [apple-sign-in-setup.md](apple-sign-in-setup.md).

## كيف يعمل

**المستخدم يختار «زبون» أو «سائق» ثم يضغط الزر:**
- **له حساب بنفس الحساب في Google، أو بنفس البريد (الذي أكّدته Google):** يدخل مباشرة، ويُربط حسابه بـ Google.
- **حسابه بالنوع الآخر:** تظهر رسالة توضح ذلك، مثل «هذا الحساب مسجّل كسائق».
- **سائق طلبه قيد المراجعة:** تظهر رسالة «حسابك قيد المراجعة».

**مستخدم جديد:**
- **الزبون:** يوافق على شروط الاستخدام وسياسة الخصوصية ويدخل مباشرة. رقم الهاتف والمكان يُطلبان مع أول طلب.
- **السائق:** تظهر شاشة «إكمال التسجيل»:
  - الاسم من Google، ويمكن تعديله.
  - البريد من Google، ولا يمكن تعديله.
  - رقم الهاتف والمحافظة والمدينة وخطة العمولة إلزامية.
  - بعدها نافذتا الموافقة، ثم يُرسل طلبه للمراجعة في لوحة التحكم كالتسجيل العادي. عند الموافقة عليه يبقى مربوطاً بـ Google.

**كلمة المرور:** الحسابات المنشأة عبر Google ليس لها كلمة مرور. يمكن لأصحابها تعيين واحدة من «نسيت كلمة المرور».
