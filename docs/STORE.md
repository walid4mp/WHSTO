# WHSTO STORE

متجر متعدد البائعين داخل خادم WHSTO وقاعدته. الجاهز: الأساس (1أ) وواجهة الموقع وشاشات الإدارة. لا سلة أو طلبات أو شحن أو مدفوعات بعد.

## البنية

| الجزء | المكان |
|---|---|
| العقود والعميل المشترك (موقع + تطبيق + خادم) | `packages/store-api` |
| الخادم `/v1/store` | `apps/api/src/store` |
| الموقع (للمتسوق والبائع) | `apps/store-web` |
| الهجرات (مخطط `store`) | `apps/api/drizzle-store` |
| الاختبارات | `apps/api/test/store*.test.ts` |

- الحسابات هي حسابات WHSTO نفسها (`/v1/auth`)، والصور عبر `/v1/media?purpose=product`، وصلاحيات الإدارة في `lib/rbac.ts`، وسجل التدقيق سجل WHSTO.
- كل مسار معرّف مرة واحدة في `endpoints`. الخادم يتحقق من المدخلات ويمرر الرد عبر العقد، فلا يخرج حقل غير معلن.

```ts
import { createStoreClient, endpoints } from "@whsto/store-api";
const store = createStoreClient({ baseUrl: "https://api.whsto.com", getToken, onUnauthorized: refresh });
const { items } = await store.call(endpoints.marketplaceProducts, { query: { q: "قميص" } });
```

## التشغيل

```bash
pnpm --filter @whsto/api store:migrate status   # من المصدر
pnpm --filter @whsto/api store:migrate up
# من البناء (الإنتاج):
cd apps/api && node --conditions=whsto-dist dist/store/migrate.js up
```

ثم `STORE_ENABLED=true`. القيمة الافتراضية `false`: لا تُسجَّل مسارات المتجر أصلاً. الهجرات لا تعمل عند الإقلاع. إن فُعّل المتجر بلا هجرات، أو كان دور القاعدة يتجاوز RLS، يُسجَّل خطأ ويبقى المتجر مغلقاً وتعمل بقية WHSTO.

الرجوع: `STORE_ENABLED=false` يكفي عادة. `store:migrate down` يحذف المخطط، ويرفض إن وُجد متجر أو متسوق إلا مع `--with-data`.

## الموقع `apps/store-web`

```bash
pnpm --filter @whsto/store-web dev      # http://localhost:5174، ويمرر ‎/v1 إلى WHSTO_API_URL (الافتراضي localhost:4000)
pnpm --filter @whsto/store-web test
VITE_API_URL=https://api.whsto.com pnpm --filter @whsto/store-web build   # dist/ ثابت، مع 404.html للروابط المباشرة
```

- المتسوق: السوق والبحث والتصفية، صفحة المتجر `/s/:slug`، صفحة المنتج `/p/:id`، الحساب والعناوين، الإشعارات والدعوات.
- البائع: `/sell`، فتح متجر، المنتجات والأنواع والصور، المخزون، شكل الواجهة، الفريق، السجل.
- الدخول بحساب WHSTO، لكن بجلسة مستقلة عن www.whsto.com: لا يوجد دخول موحد تلقائي بعد.
- النصوص في `src/lib/strings.ts` بثلاث لغات، ورموز أخطاء الخادم فيه بصيغة `err.<code>`. اختبار يكشف أي رمز بلا رسالة.
- `Shopfront` هو شكل المتجر في السوق والمعاينة وصفحة المتجر. لونه وقالبه من `theme`، ولون الكتابة يُحسب ليبقى مقروءاً.
- قبل النشر: أضف نطاق الموقع إلى `WEB_ORIGINS`.

## عزل البائعين

ثلاث طبقات مستقلة:

1. **الكود**: `withStore(user, storeId, permission)` يفحص العضوية والدور. غير العضو يتلقى `store_not_found` سواء وُجد المتجر أم لا.
2. **RLS بوضع FORCE** على كل جدول: السياق يُضبط داخل المعاملة. داخل متجر لا يظهر غيره. بلا سياق لا يظهر إلا المنشور.
3. **قيود ومشغّلات**: مفاتيح مركبة `(store_id, …)`، ومالك ثابت، وحالة الإدارة لا تتغير إلا من سياق الإدارة، والمخزون لا يتغير إلا بحركة مسجلة.

لا تستعلم عن جداول `store` خارج `withPublic / withUser / withStore / withPlatform`.

## الأدوار

| الدور | الصلاحيات |
|---|---|
| owner | كل شيء، ووحده يغلق المتجر (نهائياً) ويعيّن المدير |
| manager | كل شيء عدا الإغلاق وإدارة المديرين |
| catalog | المنتجات والمخزون |
| orders | قراءة المنتجات، وتعديل المخزون |
| analyst | قراءة فقط |

إدارة المنصة: `store.view` و`store.moderate` و`store.categories`، و`store.settings` لـ super_admin وحده. لا يقرر مشرف في متجر يملكه.

الشاشات في لوحة WHSTO نفسها: `/admin/store` (`apps/web/src/pages/admin/StoreAdmin.tsx`، تُحمَّل عند فتح القسم فقط): طلبات السوق، المتاجر، المنتجات، التصنيفات، الإعدادات. تستدعي عقود `@whsto/store-api` بجلسة WHSTO. ويُخفي `GET /v1/admin/me` صلاحيات `store.*` ما دام المتجر معطّلاً، فلا يظهر القسم.

## قواعد

- المبالغ أعداد صحيحة بأصغر وحدة للعملة. استعمل `formatMoney` و`parseMoney` لا القسمة على 100.
- عملة المتجر تُقفل بعد أول منتج.
- المنتجات مادية فقط الآن. الرقمية تحتاج توسيع قيد `product_type` والعقد.
- الظهور في السوق: طلب البائع ثم موافقة الإدارة (يمكن إلغاء شرط المراجعة من الإعدادات).
- الزائر يرى «متوفر» لا الكمية.
- حذف حساب WHSTO يُرفض مع متجر مفتوح، ثم يمحو ملف المتسوق وعناوينه وعضوياته.

## لم يُبنَ بعد

نشر `store.whsto.com`، معاينة الروابط ومحركات البحث (الموقع يُرسم في المتصفح)، تطبيق `com.whsto.store`، السلة والطلبات والشحن، المحفظة والمدفوعات، الإشعارات الفورية للهاتف، نقل الملكية، والاعتراض على قرارات الإدارة.
