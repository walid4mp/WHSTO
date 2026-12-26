# تطبيق الجوال — WHSTO (Android وiOS)

التطبيق في `apps/mobile`، مبني بـ **Expo SDK 58** (React Native 0.88، React 19.3) مع **expo-router** للتنقل،
ويستخدم نفس الـ API الذي يستخدمه الويب. لا توجد فيه بيانات أو نتائج مزيفة: كل شاشة تقرأ من الخادم الحقيقي،
وما لا يتوفر على المنصة الحالية يظهر كرسالة واضحة بدل زر وهمي.

## 1. البنية

```
apps/mobile/
  app.json / app.config.ts   هوية التطبيق (com.whsto.app)، الأيقونة الرسمية، الإضافات، متغيرات البناء
  eas.json                   ملفات بناء EAS: development / preview / production
  assets/                    الأيقونة الرسمية كما هي (icon.png) ونسخها المشتقة: adaptive-foreground وsplash وfavicon
  src/app/                   الشاشات (مسارات expo-router)
  src/components/            مكونات الواجهة: ui.tsx، Post، Feed، Profile، UserSearch، Icon
  src/lib/                   api، auth، i18n، realtime، iap، push، storage، theme…
packages/
  i18n/   @whsto/i18n  — الترجمات (ar/en/fr) والتنسيق، مشتركة بين الويب والجوال
  icons/  @whsto/icons — مسارات الأيقونات SVG، مشتركة بين الويب والجوال
```

الملفات ذات اللاحقة `.native.ts` (مثل `iap.native.ts` و`push.native.ts`) تعمل على Android وiOS فقط؛
نظيراتها بلا لاحقة هي نسخ الويب (معاينة المتصفح) وتعلن صراحةً أن الميزة غير متاحة هناك.

## 2. الشاشات المنجزة في هذه المرحلة

| القسم | الشاشات |
|---|---|
| الدخول | ترحيب مع اختيار اللغة، تسجيل الدخول (مع المصادقة الثنائية)، إنشاء حساب (تحقق من العمر والموافقة على الشروط)، استعادة كلمة المرور، تأكيد البريد/الهاتف |
| التبويبات | الرئيسية (المتابَعون / لك / الرائج)، Reels بملء الشاشة، إنشاء (منشور / Reel / استطلاع مع رفع صور وفيديو)، الرسائل، حسابي |
| المحتوى | تفاصيل المنشور والتعليقات، ملفات المستخدمين مع المتابعة، البحث، تعديل الملف الشخصي |
| الرسائل | محادثة فورية عبر Socket.IO (كتابة، ردود، وسائط، حذف)، محادثة جديدة بالبحث، عدّاد غير المقروء في التبويب |
| أخرى | الإشعارات، المحفظة مع الشحن من المتجر، الإعدادات (اللغة، الخصوصية، تفضيلات الإشعارات، الجلسات، الصفحات القانونية، الخروج، **حذف الحساب من داخل التطبيق** كما تشترط Apple) |

- **RTL:** الاتجاه يتبع اللغة فوراً دون إعادة تشغيل التطبيق؛ أيقونات الأسهم والإرسال تنعكس في العربية.
- **التأكيد قبل الحذف:** حذف منشور أو حذف الحساب يطلب تأكيداً صريحاً.

## 3. المشتريات داخل التطبيق

- المكتبة: `expo-iap` (Google Play Billing وStoreKit 2).
- معرّفات المنتجات تأتي من الخادم (`googleProductId` و`appleProductId` لكل باقة، تُضبط من لوحة الإدارة).
- **الرصيد لا يُضاف من الجهاز أبداً.** بعد الشراء يُرسل التطبيق الإيصال إلى الخادم:
  - Android: ‏`POST /v1/wallet/recharge/google` مع `productId` و`purchaseToken`.
  - iOS: ‏`POST /v1/wallet/recharge/apple` مع `transactionId`.
- لا تُنهى المعاملة (`finishTransaction`) إلا بعد تأكيد الخادم. إن انقطع الاتصال تُعاد محاولة المشتريات المعلقة عند فتح المحفظة.
- في معاينة الويب تظهر رسالة توجّه المستخدم إلى محفظة الموقع (Stripe).

## 4. الإشعارات

- يطلب التطبيق الإذن بعد تسجيل الدخول، وينشئ قناة Android باسم `default`، ويسجّل رمز الجهاز الأصلي عبر `POST /v1/me/push-tokens`.
- عند الخروج يحذف الرمز عبر `DELETE /v1/me/push-tokens` حتى لا تصل إشعارات الحساب إلى جهاز لم يعد مسجّلاً فيه.
- الخادم يرسل إلى Android عبر **FCM HTTP v1** وإلى iOS **مباشرة عبر APNs** (HTTP/2 مع JWT بتوقيع ES256).
  نص الإشعار بلغة المستخدم ولا يكشف محتوى الرسائل الخاصة.
- الضغط على الإشعار يفتح الشاشة المناسبة: المنشور، أو المحادثة، أو المحفظة (للهدايا والشحن)، وإلا قائمة الإشعارات.
- تفضيلات الإشعارات في الإعدادات تحترمها جهة الخادم (اختبار آلي يتحقق من ذلك).

## 5. التشغيل محلياً

```bash
pnpm install
```

شغّل الخادم أولاً (انظر README)، ثم:

```bash
EXPO_PUBLIC_API_URL=http://<عنوان-جهازك-في-الشبكة>:4000 pnpm dev:mobile
```

> **مهم:** المشتريات والإشعارات الحقيقية **لا تعمل في Expo Go**. تحتاج "بناء تطوير" (development build):

```bash
cd apps/mobile && npx eas build --profile development --platform android
```

أو محلياً إذا كان Android Studio / Xcode مثبتاً:

```bash
pnpm --filter @whsto/mobile android
```

```bash
pnpm --filter @whsto/mobile ios
```

## 6. البناء والنشر (EAS)

| المتغير / الملف | أين يُضبط | الغرض |
|---|---|---|
| `WHSTO_API_URL` | `eas.json` (مضبوط على `https://api.whsto.com`؛ النسخ القديمة تستعمل `https://whsto-api-new.onrender.com` ويبقى يعمل) | عنوان الخادم داخل التطبيق |
| `extra.eas.projectId` و`owner` | `app.json` (ثابتان: المشروع `@whsto/whsto`) | ربط التطبيق بمشروع EAS الموجود — ليس سراً |
| إصدار pnpm وNode | `eas.json` ← `base` (‏pnpm 10.28.0، Node 22.23.5) | مطابقة ملف القفل؛ صورة البناء تحمل pnpm 11 افتراضياً |
| `GOOGLE_SERVICES_JSON` | سر ملف (file secret) في EAS | ملف `google-services.json` من Firebase لإشعارات Android |
| شهادة التوقيع ومفتاح الرفع | EAS Credentials | توقيع AAB لـ Google Play |
| حساب Apple Developer | EAS Credentials | التوقيع وملف التوفير لـ iOS |

نسخة APK للتثبيت المباشر (ملف `preview`):

```bash
cd apps/mobile && npx eas build --profile preview --platform android
```

البناء من GitHub عبر موقع Expo (Build from GitHub):

- المستودع `walid4mp/WHSTO` مربوط بمشروع `@whsto/whsto`.
- **Base directory** يجب أن يكون `apps/mobile`، وهو مضبوط كذلك. إن كان `/` يفشل البناء برسالة `Failed to read "/eas.json"` لأن `eas.json` وapp.json داخل `apps/mobile` لا في جذر المستودع.
- الملف `preview` ينتج **APK** (`android.buildType: "apk"`)، والملف `production` ينتج AAB لمتجر Google Play.
- مفتاح توقيع Android (JKS) محفوظ في EAS Credentials، وليس في المستودع.

نسخة المتاجر:

```bash
cd apps/mobile && npx eas build --profile production --platform all
```

```bash
cd apps/mobile && npx eas submit --profile production --platform all
```

قبل الإرسال إلى المتاجر:
1. أنشئ منتجات الشحن في Google Play Console وApp Store Connect بنفس المعرّفات المضبوطة في لوحة الإدارة.
2. اضبط على الخادم متغيرات `GOOGLE_PLAY_*` و`APPLE_*` و`FCM_*` و`APNS_*` (انظر `apps/api/.env.example`).
3. جرّب الشراء بحسابات الاختبار (License testers في Google وSandbox في Apple) — الرصيد يجب أن يظهر فقط بعد تحقق الخادم.
4. حدّث روابط المتاجر في لوحة الإدارة بعد النشر الفعلي فقط.

## 7. الفحوص

```bash
pnpm --filter @whsto/mobile typecheck
```

```bash
pnpm --filter @whsto/mobile lint
```

```bash
pnpm --filter @whsto/mobile export:check
```

الأمر الأخير يبني حزم Hermes لـ Android وiOS فعلياً (يكشف أخطاء الاستيراد والتجميع دون جهاز).

## 8. ما لم يُنفَّذ بعد في الجوال (بصراحة)

| الميزة | الوضع الحالي | ما يلزم |
|---|---|---|
| المكالمات والبث المباشر والغرف الصوتية | متاحة على الويب فقط | `@livekit/react-native` مع بناء تطوير (لا يعمل في Expo Go) |
| القصص | غير موجودة في الجوال | شاشة عرض وإنشاء القصص |
| المجتمعات، الألعاب، WHSTO Love، الذكاء الاصطناعي، أدوات المبدع والإعلانات | على الويب فقط | شاشات مخصصة للجوال |
| تفعيل المصادقة الثنائية، تغيير كلمة المرور، طلب التوثيق | على الويب (يوجد زر يفتح الإعدادات في الموقع) | شاشات أمان داخل التطبيق |
| تسجيل الدخول بحساب Google | غير موجود في الجوال | `@react-native-google-signin` مع معرّفات عملاء Android/iOS |
| الاختبار على أجهزة حقيقية أو محاكيات | **لم يُجرَ** — هذه البيئة بلا Android SDK ولا Xcode | تشغيل بناء التطوير على جهاز Android وiPhone قبل الإطلاق |
