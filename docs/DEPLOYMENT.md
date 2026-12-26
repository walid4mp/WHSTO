# دليل النشر — WHSTO

يشرح هذا الدليل نشر الخادم (`apps/api`) وتطبيق الويب (`apps/web`) في بيئة إنتاج. بناء تطبيق الجوال ونشره في المتاجر موضّح في [MOBILE.md](MOBILE.md).

## 1. المكونات

| المكون | الوصف | ملاحظات |
|---|---|---|
| API | ‏Node.js 22، يستمع على `PORT` (افتراضياً 4000) | يخدم `/v1/*` و`/health` وSocket.IO على المسار `/realtime` |
| الويب | ملفات ثابتة ناتجة عن `vite build` في `apps/web/dist` | تطبيق صفحة واحدة: كل المسارات غير الموجودة تعود إلى `index.html` |
| PostgreSQL 16 | قاعدة البيانات الرئيسية | امتداد `pg_trgm` مطلوب (تنشئه الهجرة 0001) |
| Redis | حدود المعدل المشتركة | اختياري لنسخة واحدة، ضروري لعدة نسخ |
| التخزين | مجلد `STORAGE_DIR` للوسائط | يجب أن يكون قرصاً دائماً ومنسوخاً احتياطياً |
| LiveKit | خادم الوسائط للمكالمات والبث والغرف الصوتية | خدمة منفصلة (ذاتية الاستضافة أو LiveKit Cloud) |
| ffmpeg | تحويل الفيديو إلى H.264 وصور مصغرة | يجب أن يكون في `PATH` على خادم الـ API |

## 2. بناء الإصدار

```bash
pnpm install --frozen-lockfile
```

```bash
pnpm -r typecheck
```

```bash
pnpm --filter @whsto/api build
```

```bash
pnpm --filter @whsto/web build
```

## 3. قاعدة البيانات

1. أنشئ قاعدة ومستخدماً مخصصاً بصلاحيات على قاعدة WHSTO فقط.
2. اضبط `DATABASE_URL` ثم شغّل الهجرات (آمنة للتكرار):

```bash
pnpm --filter @whsto/api db:migrate
```

3. أدخل بيانات الكتالوج الأساسية (هدايا، باقات شحن، إنجازات، ألعاب، ملصقات، صفحات قانونية). لا تنشئ مستخدمين أو أرقاماً وهمية، وآمنة للتكرار:

```bash
pnpm --filter @whsto/api db:seed
```

4. فعّل النسخ الاحتياطي اليومي و PITR. جدولا `audit_logs` و`wallet_transactions` محميان بمشغّلات تمنع التعديل والحذف — لا تعطّلها.

## 4. متغيرات البيئة

انسخ `apps/api/.env.example` واملأه. الخادم **يرفض الإقلاع** في الإنتاج إذا:
- كان `JWT_SECRET` هو القيمة الافتراضية للتطوير.
- كان `DATA_ENCRYPTION_KEY` أصفاراً.
- لم يكن `MAIL_PROVIDER=smtp` مع `SMTP_HOST`.

احفظ الأسرار في مدير أسرار (لا في المستودع ولا في صورة الحاوية).

## 5. تشغيل الـ API

```bash
NODE_ENV=production node apps/api/dist/server.js
```

- يشغّل الخادم مهاماً دورية كل دقيقة (`src/jobs.ts`): نشر المنشورات المجدولة، حذف الرسائل المؤقتة المنتهية، تشغيل المسابقات وإنهاؤها، إغلاق الحملات المنتهية مع استرداد غير المنفق وإلغاء غير المدفوعة بعد 7 أيام، انتهاء التوثيق المؤقت، رفع التعليق المؤقت وانتهاء VIP، إنهاء البث العالق (12 ساعة بلا نشاط)، تذكير ذكرى العلاقات، وتنظيف رموز OTP والجلسات والدعوات المنتهية.
- عند تشغيل عدة نسخ تعمل المهام في نسخة واحدة فقط في كل دورة بفضل `pg_try_advisory_lock`.
- **تحذير التوسع:** Socket.IO يعمل حالياً بنسخة واحدة دون Redis adapter، وحالة الحضور في الغرف الصوتية محفوظة في الذاكرة. شغّل **نسخة واحدة** من الـ API حتى يُضاف `@socket.io/redis-adapter`، أو استخدم توزيع حمل لاصقاً (sticky sessions) مع قبول أن الأحداث لن تعبر بين النسخ.
- فحص الصحة: `GET /health`.

## 6. الوكيل العكسي (مثال nginx)

```nginx
server {
  server_name api.whsto.com;
  client_max_body_size 210m;            # أكبر قليلاً من MAX_UPLOAD_MB
  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
  location /realtime {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
  }
}
server {
  server_name www.whsto.com whsto.com;
  root /srv/whsto/web/dist;
  location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }
  location / { try_files $uri /index.html; }
}
```

إذا كان الويب والـ API على نطاقين مختلفين، أضف أصل الويب إلى `WEB_ORIGINS`. وإذا قُدِّم الويب من نفس النطاق، وجّه `/v1` و`/realtime` و`/health` إلى الـ API (كما يفعل خادم Vite في التطوير).

## 7. ربط المدفوعات

| المزوّد | عنوان الـ webhook | الإعداد |
|---|---|---|
| Stripe | `https://api.whsto.com/v1/webhooks/stripe` | أحداث `checkout.session.completed` و`checkout.session.async_payment_succeeded` و`checkout.session.async_payment_failed` و`checkout.session.expired` و`charge.refunded`؛ ضع سر التوقيع في `STRIPE_WEBHOOK_SECRET` |
| Google Play | `https://api.whsto.com/v1/webhooks/google-play?token=<GOOGLE_RTDN_TOKEN>` | اشتراك Pub/Sub push لإشعارات RTDN؛ حساب خدمة بصلاحية Android Publisher |
| Apple | `https://api.whsto.com/v1/webhooks/apple` | App Store Server Notifications V2؛ مفتاح App Store Server API و`APPLE_ROOT_CA_G3` |

كل الـ webhooks تُسجَّل في `webhook_events` لمنع المعالجة المكررة، ولا يُضاف رصيد إلا بعد تحقق الخادم من المزوّد.
كل webhook يجب أن يُختبر في بيئة Sandbox أولاً.

## 8. LiveKit

انشر خادم LiveKit (أو استخدم LiveKit Cloud) واضبط `LIVEKIT_URL` و`LIVEKIT_API_KEY` و`LIVEKIT_API_SECRET`.
بدونها تُرجع مسارات المكالمات والغرف الصوتية `503 rtc_not_configured`، ويعمل البث كدردشة فقط مع رسالة واضحة.

## 9. النشر الحالي على Render (ملاحظات مهمة)

| الخدمة | العنوان |
|---|---|
| API (`whsto-api-new`) | https://api.whsto.com (الرسمي) — https://whsto-api-new.onrender.com (للنسخ القديمة، يبقى يعمل) |
| الويب (`WHSTO`) | https://www.whsto.com/WHSTO.SOCIAL (الرسمي عبر Cloudflare Worker) — https://whsto-2d89.onrender.com (المصدر على Render) |
| قاعدة البيانات (`whsto-db`) | Render Postgres — **الخطة المجانية تنتهي في 2027-01-05 وتُحذف القاعدة** ما لم تُرقَّ |

- **البريد:** الخطة المجانية تحجب منافذ SMTP، فتفشل رموز التحقق بخطأ `Connection timeout`. اضبط `MAIL_PROVIDER=resend` مع `RESEND_API_KEY` (أو `brevo` مع `BREVO_API_KEY`)، و`MAIL_FROM` بعنوان من نطاق موثّق لدى المزوّد.
- **الوسائط:** القرص مؤقت ويُمسح عند كل نشر أو إعادة تشغيل. اضبط متغيرات `S3_*` (مثلاً Cloudflare R2) لتُحفظ الصور والفيديو بشكل دائم.
- **ffmpeg:** غير مثبت في بيئة Node على Render؛ يستخدم الخادم النسخة المضمّنة (`ffmpeg-static`) تلقائياً.
- **`PUBLIC_API_URL`:** يُؤخذ تلقائياً من `RENDER_EXTERNAL_URL`؛ اضبطه يدوياً فقط عند ربط نطاق مخصص.
- **النوم:** الخدمة المجانية تنام بعد 15 دقيقة خمول وتحتاج 30–60 ثانية للاستيقاظ؛ تطبيق الجوال يعرض شاشة "جارٍ الاتصال" بدل إخراج المستخدم.

## 10. إشعارات الجوال

| المنصة | المتغيرات | ملاحظات |
|---|---|---|
| Android (FCM HTTP v1) | `FCM_PROJECT_ID`، `GOOGLE_APPLICATION_CREDENTIALS` | حساب خدمة Firebase بصلاحية الإرسال؛ وملف `google-services.json` يُمرَّر لبناء التطبيق عبر `GOOGLE_SERVICES_JSON` |
| iOS (APNs مباشرة) | `APNS_KEY_ID`، `APNS_TEAM_ID`، `APNS_PRIVATE_KEY`، `APNS_PRODUCTION`، و`APPLE_BUNDLE_ID` (‏`com.whsto.app`) | مفتاح ‎.p8‎ واحد يكفي لكل التطبيقات؛ `APNS_PRODUCTION=true` لنسخ App Store وTestFlight |

الرموز التي يرفضها المزوّد نهائياً (FCM ‏`UNREGISTERED` أو رمز تسجيل غير صالح، APNs ‏`410` أو `BadDeviceToken`) تُحذف تلقائياً. أخطاء صيغة الرسالة أو المصادقة **لا** تحذف أي رمز.
بدون هذه المتغيرات تبقى الإشعارات داخل التطبيق تعمل، ولا يُرسل شيء إلى الهواتف.

## 11. قائمة التحقق قبل الإطلاق

- [ ] HTTPS على كل النطاقات، و`PUBLIC_API_URL` و`WEB_ORIGINS` صحيحان.
- [ ] الهجرات والبذور مطبقة، والنسخ الاحتياطي مفعّل.
- [ ] SMTP يعمل (جرّب التسجيل واستلام الرمز).
- [ ] webhooks المدفوعات مجرّبة في Sandbox ثم Production.
- [ ] LiveKit يعمل (مكالمة فيديو بين جهازين).
- [ ] إشعار حقيقي يصل إلى جهاز Android وiPhone (بعد ضبط FCM وAPNs).
- [ ] شراء تجريبي من Google Play وApp Store يضيف الرصيد بعد تحقق الخادم فقط.
- [ ] أول حساب super_admin أُنشئ بالبريد الرسمي، وفُعّلت له المصادقة الثنائية.
- [ ] الصفحات القانونية (الشروط، الخصوصية…) راجعها مختص قانوني وحُدّثت من لوحة الإدارة.
- [ ] روابط المتاجر في لوحة الإدارة تبقى "غير منشور" حتى يُنشر التطبيق فعلاً.
