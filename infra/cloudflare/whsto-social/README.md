# WHSTO SOCIAL على https://www.whsto.com/WHSTO.SOCIAL

## البنية

| المسار | من يخدمه |
|---|---|
| `whsto.com/…` (الصفحة الرئيسية وكل صفحاتها) | GitHub Pages كما هو، دون أي تغيير |
| `www.whsto.com/WHSTO.SOCIAL/…` | Cloudflare Worker يخدم ملفات الموقع المضمّنة فيه مباشرة (`main.js` + `site.generated.js`)، دون الاعتماد على Render |
| `whsto.com/WHSTO.SOCIAL/…` | تحويل 301 إلى `www.whsto.com/WHSTO.SOCIAL/…` (نطاق واحد للجلسة) |
| الخادم (API والوقت الحقيقي) | `whsto-api-new.onrender.com` مباشرة (CORS يسمح مسبقاً بـ whsto.com وwww.whsto.com) |

- موقع WHSTO SOCIAL يُبنى تحت `/WHSTO.SOCIAL/` (`apps/web/vite.config.ts`)، مع نسخة في جذر `dist` حتى يبقى الرابط القديم
  `https://whsto-2d89.onrender.com` يعمل أثناء الانتقال، ونسخ التطبيق الحالية (APK) تجد الهدايا والملصقات في مكانها.
- الـ Worker يعيد صفحات التطبيق بحالة 200 (Render يعيدها حالياً بـ 404)، ويخزّن ملفات البناء طويلاً، ولا يخزّن صفحة التطبيق.
- لا توجد أسرار في هذا المجلد.

## تحديث الموقع (النشر المعتاد)

الموقع نفسه (ملفات البناء) مضمّن داخل الـ Worker، فكل تحديث للواجهة يحتاج إعادة نشر الـ Worker:

```
VITE_API_URL=https://api.whsto.com pnpm --filter @whsto/web build
cd infra/cloudflare/whsto-social && node build-site.mjs && npx wrangler deploy
```

- `build-site.mjs` ينسخ `apps/web/dist/WHSTO.SOCIAL` (بلا ملفات ‎.map) إلى `site/` ويولّد `site.generated.js` (كلاهما غير محفوظ في git).
- الحد المجاني لحجم الـ Worker مضغوطاً 3MB، والموقع الآن نحو 2.1MB. إن تجاوزه يوماً فالبديل Workers Static Assets
  (قسم `[assets]` في wrangler.toml) أو Cloudflare Pages، ويحتاجان مفتاحاً بصلاحية رفع الملفات.
- الرجوع إلى Render: انشر `worker.js` وحده (`main = "worker.js"`)؛ بلا ربط ASSETS يمرّر الطلبات إلى `UPSTREAM` كما كان.

## خطوات الإعداد (مرة واحدة، من حسابك)

1. **أنشئ حساب Cloudflare** (الخطة المجانية) ثم **Add a domain** ← `whsto.com`.
2. **راجع سجلات DNS التي استوردها Cloudflare** قبل أي شيء، وقارنها بصفحة DNS في GoDaddy:
   - `A  @  185.199.108.153` و`.109` و`.110` و`.111` (GitHub Pages) ← **DNS only** حتى تبقى الصفحة الرئيسية وتجديد شهادتها على GitHub كما هي.
   - `CNAME  www  walid4mp.github.io` ← **Proxied** (السحابة البرتقالية)، فالـ Worker لا يعمل إلا على سجل Proxied.
   - **سجلات البريد كلها DNS only ودون تعديل في محتواها**: MX (ImprovMX)، TXT (SPF وbrevo-code وgoogle-site-verification)،
     `_dmarc`، وCNAME لـ `brevo1._domainkey` و`brevo2._domainkey` و`mail` (Brevo) و`_domainconnect`.
     Cloudflare يستورد بعض هذه الـ CNAME بحالة Proxied افتراضياً، وهذا يكسر توقيع DKIM: يجب تحويلها إلى DNS only.
3. **SSL/TLS ← Overview ← Full** (وليس Flexible، لتجنب حلقة تحويل مع GitHub Pages).
4. **في GoDaddy**: Domain ← DNS ← Nameservers ← **Change** ← "I'll use my own nameservers"، وضع الخادمين اللذين أعطاك
   إياهما Cloudflare مكان `NS05.DOMAINCONTROL.COM` و`NS06.DOMAINCONTROL.COM`. التفعيل يأخذ من دقائق إلى 24 ساعة.
5. **انشر الـ Worker** بإحدى الطريقتين:
   - **من الطرفية**: داخل هذا المجلد `npx wrangler login` ثم `npx wrangler deploy` (يقرأ `wrangler.toml`: الاسم والمسارات والمتغيرات).
   - **من لوحة Cloudflare**: Workers & Pages ← Create ← Worker باسم `whsto-social` ← الصق محتوى `worker.js` ← Deploy.
     ثم Settings ← Variables: `UPSTREAM = https://whsto-2d89.onrender.com` و`CANONICAL_HOST = www.whsto.com`.
     ثم Settings ← Domains & Routes ← Add route لكل من `www.whsto.com/WHSTO.SOCIAL*` و`www.whsto.com/whsto.social*` (Zone: whsto.com).
     (مسارات `whsto.com/…` لا تعمل ما دام سجل `@` بحالة DNS only، وهذا مقصود لترك الصفحة الرئيسية على GitHub Pages.)
6. افتح `https://www.whsto.com/WHSTO.SOCIAL/login` وتأكد أن الصفحة الرئيسية `https://whsto.com` لم تتغير.

## الرجوع (Rollback)

- حذف مسارات الـ Worker من Cloudflare يعيد `whsto.com/WHSTO.SOCIAL` إلى GitHub Pages فوراً، والرابط القديم على Render يبقى يعمل.
- إرجاع Nameservers في GoDaddy إلى `NS05/NS06.DOMAINCONTROL.COM` يعيد الوضع كما كان تماماً.

## الاختبار المحلي

`worker.js` يعمل في Node مباشرة (واجهات fetch قياسية). مع `UPSTREAM` محلي و`CANONICAL_HOST="*"` يُختبر أمام نسخة مبنية من
`apps/web/dist` تُخدم كما يخدمها Render.
