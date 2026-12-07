# WHSTO

**Connect. Create. Belong.**

WHSTO منصة تواصل اجتماعي متكاملة: منشورات وReels وقصص، رسائل ومكالمات، بث مباشر مع اقتصاد هدايا ومحفظة،
مجتمعات وغرف صوتية، ألعاب ومسابقات، أدوات ذكاء اصطناعي، تحقيق دخل للمبدعين، إعلانات، ولوحة إدارة كاملة بصلاحيات وسجل تدقيق غير قابل للتعديل.
تدعم العربية (RTL كامل) والإنجليزية والفرنسية.

- الموقع: https://www.whsto.com
- البريد الرسمي: whstoofficial@gmail.com
- الحسابات: ‎@whsto.official‎ على Instagram وTikTok وFacebook

> **مبدأ أساسي:** لا شيء وهمي. لا مدفوعات محاكاة، ولا مستخدمون مزيفون، ولا إحصائيات أو نتائج مختلقة.
> أي ميزة تعتمد على مزوّد خارجي غير مهيأ تُرجع خطأً صريحاً (غالباً `503`) وتظهر في الواجهة كحالة "غير متاح" واضحة.

## بنية المستودع

```
apps/
  api/     خادم Node.js 22 + TypeScript + Fastify 5 + Drizzle ORM + PostgreSQL 16 + Socket.IO
  web/     تطبيق الويب والموقع الرسمي ولوحة الإدارة: React 19 + Vite
  mobile/  تطبيق Android وiOS: Expo SDK 58 + React Native + expo-router
packages/
  i18n/    الترجمات (ar/en/fr) والتنسيق — مشتركة بين الويب والجوال
  icons/   أيقونات SVG مشتركة
brand/     الأيقونة الرسمية (whsto-icon-original.webp) — لا يُعاد تصميمها
docs/      التوثيق (بالعربية)
```

تطبيق الجوال (`apps/mobile`) في **مرحلته الأولى**: الدخول والخلاصة وReels والنشر والرسائل والإشعارات والمحفظة والإعدادات. المكالمات والبث والقصص والمجتمعات وغيرها ما زالت على الويب فقط — التفاصيل في [docs/MOBILE.md](docs/MOBILE.md).

## التشغيل المحلي السريع

المتطلبات: Node 22، pnpm 10، PostgreSQL 16، ‏ffmpeg (لمعالجة الفيديو)، وRedis اختيارياً.

```bash
pnpm install
```

```bash
cp apps/api/.env.example apps/api/.env
```

عدّل `DATABASE_URL` و`JWT_SECRET` و`DATA_ENCRYPTION_KEY` (وفي التطوير يمكن `NODE_ENV=development` و`MAIL_PROVIDER=log`)، ثم:

```bash
pnpm --filter @whsto/api db:migrate
```

```bash
pnpm --filter @whsto/api db:seed
```

```bash
pnpm dev:api
```

```bash
WHSTO_API_URL=http://localhost:4000 pnpm dev:web
```

افتح http://localhost:5173 . ولتشغيل تطبيق الجوال (يحتاج Expo Go أو بناء تطوير، انظر [docs/MOBILE.md](docs/MOBILE.md)):

```bash
EXPO_PUBLIC_API_URL=http://<عنوان-جهازك>:4000 pnpm dev:mobile
```

أول حساب يُسجَّل بالبريد المحدد في `BOOTSTRAP_SUPERADMIN_EMAIL` يصبح `super_admin`.

## الاختبارات

```bash
pnpm --filter @whsto/api test
```

تحتاج الاختبارات قاعدة PostgreSQL حقيقية (لا تستخدم بدائل وهمية). النتائج الفعلية في [docs/TEST_REPORT.md](docs/TEST_REPORT.md).

## التوثيق

| الملف | المحتوى |
|---|---|
| [docs/API.md](docs/API.md) | كل مسارات الواجهة البرمجية (313 مساراً) وأحداث Socket.IO وwebhooks |
| [docs/DATABASE.md](docs/DATABASE.md) | قاعدة البيانات: الجداول والهجرات والضمانات |
| [docs/ADMIN.md](docs/ADMIN.md) | لوحة الإدارة، الأدوار والصلاحيات، سجل التدقيق |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | دليل النشر للإنتاج |
| [docs/MOBILE.md](docs/MOBILE.md) | تطبيق الجوال: البنية، المشتريات، الإشعارات، البناء بـ EAS، وما لم يُنفَّذ |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | تقرير الاختبارات بنتائج حقيقية |
| [docs/PROGRESS.md](docs/PROGRESS.md) | ما أُنجز، وما ينقص، والقيود المعروفة |
| [apps/api/.env.example](apps/api/.env.example) | كل متغيرات البيئة مع شرحها |

## بيانات الاعتماد المطلوبة للتشغيل الكامل

| الخدمة | المتغيرات | ماذا يتعطل بدونها |
|---|---|---|
| SMTP | `SMTP_*`, `MAIL_FROM` | رموز التحقق بالبريد (الخادم لا يقلع في الإنتاج بدون مزود بريد) |
| Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | التحقق بالهاتف |
| Firebase FCM | `FCM_PROJECT_ID`, `GOOGLE_APPLICATION_CREDENTIALS` (+ `google-services.json` في بناء الجوال) | إشعارات Android (الإشعارات داخل التطبيق تعمل) |
| Apple APNs | `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY`, `APNS_PRODUCTION`, `APPLE_BUNDLE_ID` | إشعارات iOS |
| Expo EAS | حساب Expo و`EAS_PROJECT_ID` | بناء تطبيق الجوال وتوقيعه ورفعه للمتاجر |
| Google Sign-In | `GOOGLE_CLIENT_IDS` | تسجيل الدخول بحساب Google |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | شحن الرصيد من الويب وتمويل الإعلانات |
| Google Play | `GOOGLE_PLAY_*`, `GOOGLE_RTDN_TOKEN` | مشتريات Android |
| Apple | `APPLE_*`, `APPLE_ROOT_CA_G3` | مشتريات iOS |
| LiveKit | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | الصوت والفيديو في المكالمات والبث والغرف الصوتية (الدردشة تعمل) |
| Anthropic | `ANTHROPIC_API_KEY` | ميزات الذكاء الاصطناعي |
