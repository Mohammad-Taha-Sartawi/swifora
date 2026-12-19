# قبل النشر على متجر آبل: الخطوات اللي بإيدك

كُتب يوم 12/12/2026. المشروع جاهز من ناحية الكود. فاضل اللي لازم ينعمل على جهاز ماك، ومن لوحة آبل (App Store Connect)، ومن لوحة فايربيس.

**جاهز بالمشروع:**
- رسائل طلب الأذونات صارت بالعربي والإنجليزي، والآيفون بيعرضها حسب لغة التلفون.
- ملف الخصوصية اللي بتطلبه آبل (`ios/Runner/PrivacyInfo.xcprivacy`).
- التطبيق معلَن إنه بيستعمل الاتصال الآمن العادي (HTTPS) بس، فآبل ما رح تسألك عن التشفير مع كل رفع.
- الدخول بآبل، والدخول بجوجل على الآيفون، وحذف الحساب من التطبيق، وهو شرط عند آبل.

---

## ١. تجهيز البناء على الماك

1. نزّل المشروع على الماك، وتأكد إنه عليه Xcode وFlutter.
2. بمجلد المشروع شغّل:
   ```
   flutter pub get
   cd ios && pod install && cd ..
   ```
3. افتح `ios/Runner.xcworkspace` بـ Xcode، وتأكد إن «Signing & Capabilities» مختار فيه فريقك.
4. اعمل الخطوات اللي بملف `docs/apple-sign-in-setup.md`، عشان يشتغل الدخول بآبل.
5. **الإشعارات:** ارفع مفتاح APNs لفايربيس، زي ما مكتوب بملف `docs/notifications/FIREBASE_SETUP.md`.
6. ابني نسخة الإصدار بنفس الإعدادات اللي بنستعملها (`--dart-define-from-file`)، وارفعها من Xcode بـ «Product ← Archive ← Distribute».

---

## ٢. تقارير الأعطال (كراشلتكس)

- فعّل Crashlytics بلوحة فايربيس لتطبيق الآيفون، زي ما عملت لأندرويد.
- عشان يكون العطل مفهوم (اسم الملف والسطر)، فايربيس بيحتاج «ملفات الرموز» (dSYM) لكل نسخة. افتح Crashlytics بلوحة فايربيس، واتبع تعليمات «رفع ملفات dSYM» اللي بتعطيك إياها هناك. أسهل طريقة هي إضافة خطوة رفع تلقائي بـ Xcode.
- إذا ما رفعتهم، الأعطال بتوصل بس بتكون صعبة القراءة.

---

## ٣. نص للمراجعين (App Review Information ← Notes)

آبل بتسأل ليش التطبيق بيستعمل الموقع بالخلفية. الصق هالنص (بالإنجليزي، لأن المراجعين بقروه):

```
Swifora is a delivery app with three roles: customer, driver and store.
Background location is used only by drivers, in two cases:
1) During an active delivery, so the customer can follow the driver on the map while the driver uses Apple Maps or Google Maps for directions. It stops when the delivery ends, and iOS shows the blue location indicator while it runs.
2) Optionally, a driver can turn on "Receive orders while I am in other governorates" from their home screen, after an in-app explanation. The app then shares the driver's location about every 10 minutes so orders from the governorate they are in reach them. It can be turned off at any time.
Customers and stores never share their location in the background.
Accounts can be deleted from the app: Account > Delete account.
```

**حسابات تجربة للمراجع:** اعمل على الخادم الحقيقي ٣ حسابات تجربة، زبون وسائق ومتجر. اكتب بريد وكلمة مرور كل واحد بنفس الخانة، تحت «Sign-in information». ولما تخلص المراجعة، جمّدهم أو احذفهم من اللوحة.

---

## ٤. «خصوصية التطبيق» (App Privacy) بـ App Store Connect

آبل بتسألك هناك نفس الأسئلة اللي بملف الخصوصية. اختار:
- **البيانات المجموعة، وكلها مرتبطة بالحساب، ولغرض «App Functionality» بس:**
  - الاسم
  - البريد
  - رقم التلفون
  - الموقع الدقيق
  - الصور (وثائق السائق وصور المحادثة)
  - محتوى المستخدم (نص الطلبات والمحادثات)
  - معرّف المستخدم
- **غير مرتبطة بالحساب:** بيانات الأعطال (Crash Data).
- **التتبّع (Tracking):** لا.

إذا تغيّر إشي بالتطبيق بعدين، لازم يتغيّر بالمكانين: ملف `PrivacyInfo.xcprivacy` وهاي الصفحة.
