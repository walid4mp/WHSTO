/**
 * عقود WHSTO STORE المشتركة بين الخادم والموقع وتطبيق Android/iOS.
 * كل مسار معرّف مرة واحدة في `endpoints`: الخادم يسجّله ويتحقق منه، والعميل يستدعيه بالأنواع نفسها.
 * بلا استيراد محلي عمداً (وبيانات البلديات ملف مستقل: ‎@whsto/store-api/dz): يعمل كما هو في Vite وMetro وNode دون إعداد لامتدادات الاستيراد.
 */
import { z } from "zod";

// ───────────────────────── المال ─────────────────────────
/** عدد المنازل العشرية للعملة (0 للين، 2 للدينار الجزائري، 3 للدينار التونسي) */
export const currencyExponent = (currency: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

const TAG: Record<string, string> = { ar: "ar-MA", fr: "fr-FR", en: "en-US" };
/** المبلغ بأصغر وحدة للعملة، ويُقسم حسب منازلها الفعلية لا على 100 دائماً */
export const formatMoney = (m: Money, locale: string = "ar") =>
  new Intl.NumberFormat(TAG[locale] ?? locale, { style: "currency", currency: m.currency, /* 3.200 لا 3.200,00 */ trailingZeroDisplay: "stripIfInteger" } as Intl.NumberFormatOptions).format(m.amount / 10 ** currencyExponent(m.currency));

/** يحوّل ما يكتبه البائع ("12.50") إلى أصغر وحدة دون أعشار عائمة. يعيد null إن كان غير صالح */
export function parseMoney(input: string, currency: string): number | null {
  const s = input.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[٫,]/g, ".");
  const m = /^(\d{1,13})(?:\.(\d*))?$/.exec(s);
  const exp = currencyExponent(currency);
  if (!m || (m[2] ?? "").length > exp) return null;
  const n = Number(m[1] + (m[2] ?? "").padEnd(exp, "0"));
  return n <= MAX_MINOR ? n : null;
}
const MAX_MINOR = 1_000_000_000_000;

// ───────────────────────── أنواع أساسية ─────────────────────────
export const LOCALES = ["ar", "en", "fr"] as const;
const zId = z.uuid();
const zDate = z.iso.datetime();
const zMinor = z.number().int().min(0).max(MAX_MINOR);
/** رموز الدول المقبولة، مطابقة لقائمة WHSTO (يتحقق اختبار الخادم من التطابق) */
export const COUNTRIES: readonly string[] = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW".split(" ");
export const zCurrency = z.string().regex(/^[A-Z]{3}$/, "currency_iso4217");
export const zCountry = z.string().regex(/^[A-Z]{2}$/, "country_iso3166");
export const zMoney = z.object({ amount: zMinor, currency: zCurrency });
export type Money = z.infer<typeof zMoney>;

const NO_NUL = /^[^\u0000]*$/; // Postgres لا يخزن المحرف الصفري
const text = (max: number) => z.string().trim().min(1).max(max).regex(NO_NUL);
/** نص بلغة واحدة على الأقل. لا HTML: الواجهات تعرضه نصاً */
const i18nText = (max: number) => z.object({ ar: text(max).optional(), en: text(max).optional(), fr: text(max).optional() }).strict();
const i18nRequired = (max: number) => i18nText(max).refine((v) => Object.values(v).some(Boolean), "one_language_required");
const zSlug = z.string().trim().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/, "slug_format").refine((s) => !s.includes("--"), "slug_format");
const page = { cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(50).default(20) };
const list = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });
const zOk = z.object({ ok: z.literal(true) });
const zReason = z.string().trim().min(5).max(500).regex(NO_NUL);

// ───────────────────────── الأدوار ─────────────────────────
export const STORE_ROLES = ["owner", "manager", "catalog", "orders", "analyst"] as const;
export type StoreRole = (typeof STORE_ROLES)[number];
export const STORE_PERMISSIONS = [
  "store.read", "store.update", "store.publish", "store.close", "store.money", "members.read", "members.manage",
  "products.read", "products.write", "inventory.write", "activity.read", "orders.read", "orders.write",
] as const;
export type StorePermission = (typeof STORE_PERMISSIONS)[number];
export const ROLE_PERMISSIONS: Record<StoreRole, readonly StorePermission[]> = {
  owner: STORE_PERMISSIONS,
  manager: STORE_PERMISSIONS.filter((p) => p !== "store.close" && p !== "store.money"),
  catalog: ["store.read", "products.read", "products.write", "inventory.write"],
  orders: ["store.read", "products.read", "inventory.write", "orders.read", "orders.write"],
  analyst: ["store.read", "products.read"],
};
export const can = (role: StoreRole, p: StorePermission) => ROLE_PERMISSIONS[role].includes(p);
const zAssignable = z.enum(["manager", "catalog", "orders", "analyst"]);

// ───────────────────────── الكيانات ─────────────────────────
export const THEMES = ["classic", "minimal", "bold"] as const;
export const zTheme = z.object({ template: z.enum(THEMES), accent: z.string().regex(/^#[0-9a-f]{6}$/i).optional() }).strict();
export const zLat = z.coerce.number().min(-90).max(90), zLng = z.coerce.number().min(-180).max(180);
/** رمز بلدية جزائرية، ورمز منطقة: ولاية (1–69) أو بلدية (من 101) */
const zCommune = z.number().int().min(101).max(9999), zZone = z.number().int().min(1).max(9999);
/** exact=false: مركز البلدية، لا مكان المحل نفسه */
const zLocation = z.object({ commune: z.number().int().nullable(), lat: z.number(), lng: z.number(), exact: z.boolean(), note: z.string().nullable() });
export type StoreLocation = z.infer<typeof zLocation>;
/** المتوسط برقم عشري واحد، وnull بلا أي تقييم. من مشترين وصلهم الطلب فقط */
const zRating = z.object({ average: z.number().nullable(), count: z.number().int() });
export type Rating = z.infer<typeof zRating>;
export const zPublicStore = z.object({
  id: zId, slug: z.string(), name: z.string(), description: i18nText(2000), country: zCountry, currency: zCurrency,
  defaultLocale: z.enum(LOCALES), logoUrl: z.string().nullable(), coverUrl: z.string().nullable(), theme: zTheme, location: zLocation.nullable(), createdAt: zDate, rating: zRating,
});
export type PublicStore = z.infer<typeof zPublicStore>;
export const zMerchantStore = zPublicStore.extend({
  status: z.enum(["draft", "active", "paused", "closed"]),
  moderation: z.enum(["ok", "restricted", "suspended"]), moderationReason: z.string().nullable(),
  marketplaceVisible: z.boolean(), marketplaceStatus: z.enum(["none", "pending", "approved", "rejected"]), /** زر المتجر في ملف صاحبه على WHSTO SOCIAL */ showOnProfile: z.boolean(),
  contactEmail: z.string().nullable(), contactPhone: z.string().nullable(), updatedAt: zDate, /** انتهى الاشتراك: مختفٍ عن الزبائن حتى يجدده البائع */ planLocked: z.boolean(), planUntil: zDate.nullable(),
  role: z.enum(STORE_ROLES), permissions: z.array(z.enum(STORE_PERMISSIONS)),
});
export type MerchantStore = z.infer<typeof zMerchantStore>;
const zMember = z.object({
  userId: zId, username: z.string(), displayName: z.string(), avatarUrl: z.string().nullable(),
  role: z.enum(STORE_ROLES), status: z.enum(["invited", "active"]), createdAt: zDate,
});
const zInvite = z.object({ storeId: zId, storeName: z.string(), role: z.enum(STORE_ROLES), createdAt: zDate });

const zOptions = z.record(text(40), text(60)).refine((o) => Object.keys(o).length <= 3, "max_3_options");
export const zPublicVariant = z.object({ id: zId, options: z.record(z.string(), z.string()), price: zMoney, compareAt: zMoney.nullable(), inStock: z.boolean() });
export const zPublicProduct = z.object({
  id: zId, title: i18nText(200), description: i18nText(10_000), categoryId: zId.nullable(), type: z.enum(["physical"]),
  images: z.array(z.object({ mediaId: zId, url: z.string() })), variants: z.array(zPublicVariant), createdAt: zDate, rating: zRating, /** قطع وصلت إلى زبائن */ sold: z.number().int(),
  /** acceptsOrders: للمتجر طريقة توصيل واحدة على الأقل */
  store: z.object({ id: zId, slug: z.string(), name: z.string(), /** لون لافتة المتجر إن اختاره */ accent: z.string().nullable(), acceptsOrders: z.boolean(), location: zLocation.nullable(), rating: zRating }),
});
export type PublicProduct = z.infer<typeof zPublicProduct>;
export const zMerchantVariant = z.object({
  id: zId, sku: z.string().nullable(), options: z.record(z.string(), z.string()), price: zMoney, compareAt: zMoney.nullable(),
  stock: z.number().int(), trackStock: z.boolean(), weightG: z.number().int().nullable(), active: z.boolean(),
});
export const zMerchantProduct = z.object({
  id: zId, status: z.enum(["draft", "active", "archived"]), moderation: z.enum(["ok", "removed"]), moderationReason: z.string().nullable(),
  type: z.enum(["physical"]), title: i18nText(200), description: i18nText(10_000), categoryId: zId.nullable(),
  images: z.array(z.object({ mediaId: zId, url: z.string() })), variants: z.array(zMerchantVariant), createdAt: zDate, updatedAt: zDate,
});
export type MerchantProduct = z.infer<typeof zMerchantProduct>;
const zCategory = z.object({ id: zId, parentId: zId.nullable(), slug: z.string(), name: i18nText(80), sort: z.number().int(), active: z.boolean() });
/** count: المنتجات المعروضة في السوق. image: صورة أحدثها */
const zPublicCategory = zCategory.extend({ count: z.number().int(), image: z.string().nullable() });
export type PublicCategory = z.infer<typeof zPublicCategory>;
const zMovement = z.object({
  id: zId, variantId: zId, delta: z.number().int(), reason: z.enum(["initial", "restock", "correction", "damage", "return", "order", "cancel"]),
  note: z.string().nullable(), actorId: zId.nullable(), createdAt: zDate,
});
const zAddress = z.object({
  id: zId, label: z.string().nullable(), recipient: z.string(), phone: z.string(), country: zCountry, region: z.string().nullable(), city: z.string(),
  postalCode: z.string().nullable(), line1: z.string(), line2: z.string().nullable(), commune: z.number().int().nullable(), isDefault: z.boolean(),
});
export type Address = z.infer<typeof zAddress>;
const zShopper = z.object({ userId: zId, country: zCountry.nullable(), currency: zCurrency.nullable(), marketingOptIn: z.boolean(), /** «هل وصلك طلبك؟» و«قيّم البائع» */ reminders: z.boolean(), /** تخفيض أو توفر منتج في المفضلة */ favAlerts: z.boolean() });
const zNotification = z.object({ id: zId, type: z.string(), storeId: zId.nullable(), data: z.record(z.string(), z.unknown()), readAt: zDate.nullable(), createdAt: zDate });
const zActivity = z.object({ id: zId, actorId: zId.nullable(), action: z.string(), targetId: z.string().nullable(), meta: z.record(z.string(), z.unknown()), createdAt: zDate });
export const zStoreSettings = z.object({
  openRegistration: z.boolean(), maxStoresPerOwner: z.number().int().min(0).max(100), maxProductsPerStore: z.number().int().min(0).max(1_000_000),
  maxVariantsPerProduct: z.number().int().min(1).max(200), maxImagesPerProduct: z.number().int().min(0).max(30), marketplaceRequiresReview: z.boolean(),
  /** يبدأ العمل بالباقات: شهر مجاني ثم اشتراك */ subscriptions: z.boolean(), /** كيف يحوّل البائع ثمن الباقة (رقم الحساب والاسم) */ payInfo: z.string().trim().max(1000).regex(NO_NUL),
});
export type StoreSettings = z.infer<typeof zStoreSettings>;
const zAdminStore = zMerchantStore.omit({ role: true, permissions: true }).extend({ ownerId: zId });
export type AdminStore = z.infer<typeof zAdminStore>;
const zAdminStoreDetail = zAdminStore.extend({
  owner: z.object({ id: zId, username: z.string(), displayName: z.string(), avatarUrl: z.string().nullable(), verifiedType: z.string().nullable() }),
  products: z.number().int(), members: z.number().int(), activity: z.array(zActivity.omit({ actorId: true })),
});
const zAdminProduct = zMerchantProduct.extend({ store: z.object({ id: zId, slug: z.string(), name: z.string(), ownerId: zId }) });
export type AdminProduct = z.infer<typeof zAdminProduct>;
export type Category = z.infer<typeof zCategory>;

// ───────────────────────── باقات البائعين ─────────────────────────
export const PLAN_FEATURES = ["coupons", "onlinePay", "carriers", "stats"] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];
/** الشهر 30 يوماً، والسنة 365 */
export const PLAN_MONTHS = [1, 3, 12] as const;
export const planDays = (months: number) => (months === 12 ? 365 : months * 30);
const zMonths = z.union([z.literal(1), z.literal(3), z.literal(12)]);
const planLimits = { maxProducts: z.number().int().min(1).max(1_000_000), maxMembers: z.number().int().min(1).max(50), coupons: z.boolean(), onlinePay: z.boolean(), carriers: z.boolean(), stats: z.boolean() };
const zPlan = z.object({ id: zId, name: i18nText(60), trial: z.boolean(), /** مدة التجربة */ days: z.number().int(), /** ثمن الشهر. null: لم يُحدَّد فلا تُباع */ price: zMoney.nullable(), ...planLimits });
export type Plan = z.infer<typeof zPlan>;
const zAdminPlan = zPlan.extend({ active: z.boolean(), stores: z.number().int() });
export type AdminPlan = z.infer<typeof zAdminPlan>;
const zPlanRequest = z.object({ id: zId, plan: z.object({ id: zId, name: i18nText(60) }), months: z.number().int(), amount: zMoney, reference: z.string(), status: z.enum(["pending", "approved", "rejected"]), reply: z.string().nullable(), createdAt: zDate });
export type PlanRequest = z.infer<typeof zPlanRequest>;
const zAdminPlanRequest = zPlanRequest.extend({ store: z.object({ id: zId, slug: z.string(), name: z.string() }), user: z.object({ username: z.string(), displayName: z.string() }).nullable() });
export type AdminPlanRequest = z.infer<typeof zAdminPlanRequest>;
const zStorePlan = z.object({
  /** false: لم تبدأ الاشتراكات، وكل الميزات مفتوحة */ enabled: z.boolean(),
  current: z.object({ plan: zPlan, until: zDate, locked: z.boolean() }).nullable(), usage: z.object({ products: z.number().int(), members: z.number().int() }),
  plans: z.array(zPlan), payInfo: z.string(), requests: z.array(zPlanRequest),
});
export type StorePlan = z.infer<typeof zStorePlan>;
const zPeriod = z.object({ orders: z.number().int(), sales: z.number().int(), units: z.number().int(), cancelled: z.number().int() });
const zStats = z.object({ currency: zCurrency, now: zPeriod, /** المدة نفسها قبلها */ before: zPeriod, daily: z.array(z.object({ day: z.string(), orders: z.number().int(), sales: z.number().int() })), top: z.array(z.object({ productId: zId, title: i18nText(200), units: z.number().int(), sales: z.number().int() })) });
export type StoreStats = z.infer<typeof zStats>;

// ───────────────────────── السلة والطلبات ─────────────────────────
export const ORDER_STATUSES = ["placed", "confirmed", "shipped", "delivered", "cancelled", "returned"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** ما يستطيع البائع نقل الطلب إليه من كل حالة. القاعدة تفرض القائمة نفسها */
export const ORDER_NEXT: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ["confirmed", "cancelled"], confirmed: ["shipped", "delivered", "cancelled"], shipped: ["delivered", "returned"], delivered: ["returned"], cancelled: [], returned: [],
};
export const isOpenOrder = (s: OrderStatus) => s === "placed" || s === "confirmed" || s === "shipped";
/** cod: نقداً عند الاستلام. online: إلى حساب البائع مباشرة لدى مزود الدفع */
export const PAYMENT_METHODS = ["cod", "online"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export type PaymentStatus = "unpaid" | "paid" | "refunded";
type OrderState = { status: OrderStatus; paymentMethod: PaymentMethod; paymentStatus: PaymentStatus };
/** طلب إلكتروني لم يُدفع بعد: لا يُجهَّز، ويلغيه النظام إن طال */
export const awaitsPayment = (o: OrderState) => o.paymentMethod === "online" && o.paymentStatus === "unpaid" && o.status === "placed";
export const nextSteps = (o: OrderState): readonly OrderStatus[] => (awaitsPayment(o) ? ["cancelled"] : ORDER_NEXT[o.status]);
/** ما يسجله البائع عن المال الآن. دفع الطلب الإلكتروني يؤكده المزود وحده */
export const moneyStep = (o: OrderState): "paid" | "refunded" | null =>
  o.paymentStatus === "paid" ? (o.status === "returned" || (o.status === "cancelled" && o.paymentMethod === "online") ? "refunded" : null) : o.paymentStatus === "unpaid" && o.paymentMethod === "cod" && o.status === "delivered" ? "paid" : null;
/** الزبون يلغي ما لم يُشحن */
export const customerCanCancel = (s: OrderStatus) => s === "placed" || s === "confirmed";
export const MAX_QTY = 99, MAX_CART_LINES = 50;
const zTotal = z.object({ amount: z.number().int().min(0), currency: zCurrency });
const zDays = z.number().int().min(0).max(365).nullable();
/** home: إلى باب الزبون. desk: يستلمه من مكتب شركة التوصيل. pickup: من المحل */
export const RATE_KINDS = ["home", "desk", "pickup"] as const;
export type RateKind = (typeof RATE_KINDS)[number];
const zKind = z.enum(RATE_KINDS);
const zRate = z.object({ id: zId, name: z.string(), kind: zKind, countries: z.array(zCountry), /** فارغة: كل البلد */ zones: z.array(z.number().int()), price: zMoney, freeOver: zMoney.nullable(), minDays: zDays, maxDays: zDays, active: z.boolean() });
export type ShippingRate = z.infer<typeof zRate>;
/** كما يراها الزائر في صفحة المتجر والمنتج */
const zPublicRate = zRate.omit({ active: true });
export type PublicRate = z.infer<typeof zPublicRate>;
export type Destination = { country: string; wilaya?: number | null; commune?: number | null };
const reach = (r: { countries: readonly string[]; zones: readonly number[] }, d: Destination) =>
  !r.countries.length ? 1 : !r.countries.includes(d.country) ? 0 : !r.zones.length ? 2 : d.commune && r.zones.includes(d.commune) ? 4 : d.wilaya && r.zones.includes(d.wilaya) ? 3 : 0;
/** طرق متجر تصل إلى وجهة. الأدق يفوز ضمن كل نوع: بلدية، ثم ولاية، ثم بلد، ثم كل مكان. فارغة: لا يبيع هناك */
export const ratesFor = <R extends { kind: RateKind; countries: readonly string[]; zones: readonly number[] }>(rates: readonly R[], d: Destination): R[] =>
  rates.filter((r) => { const n = reach(r, d); return n > 0 && !rates.some((x) => x.kind === r.kind && reach(x, d) > n); });
export const zRateInput = z.object({
  name: text(80), kind: zKind.default("home"), countries: z.array(zCountry).max(250), zones: z.array(zZone).max(1600).default([]), price: zMinor, freeOver: zMinor.min(1).nullable().default(null), minDays: zDays.default(null), maxDays: zDays.default(null), active: z.boolean().default(true),
}).strict().refine((r) => (r.minDays === null) === (r.maxDays === null) && (r.minDays ?? 0) <= (r.maxDays ?? 0), "days_range")
  .refine((r) => !r.zones.length || (r.countries.length === 1 && r.countries[0] === "DZ"), "zones_need_dz");
// ───────────────────────── القسائم ─────────────────────────
/** بلا فرق بين الأحرف الكبيرة والصغيرة والمسافات والشرطات: تُكتب من صورة أو تُملى */
export const zCouponCode = z.string().max(60).transform((s) => s.replace(/[\s-]/g, "").toUpperCase()).pipe(z.string().regex(/^[A-Z0-9]{3,24}$/, "coupon_format"));
const zCouponTerms = z.object({ code: z.string(), /** أحدهما فقط */ percent: z.number().int().nullable(), amount: zMoney.nullable(), /** أقل مجموع للمنتجات. 0: بلا حد */ min: zMoney });
const zCoupon = zCouponTerms.extend({ id: zId, maxUses: z.number().int().nullable(), used: z.number().int(), endsAt: zDate.nullable(), active: z.boolean(), createdAt: zDate });
export type CouponTerms = z.infer<typeof zCouponTerms>;
export type Coupon = z.infer<typeof zCoupon>;
/** الخصم من المنتجات لا من التوصيل، ويُقرّب إلى وحدة كاملة لأن الدفع نقداً. 0: المجموع أقل من حد القسيمة */
export function discountOf(c: CouponTerms, subtotal: number, currency: string) {
  if (subtotal < c.min.amount) return 0;
  const unit = 10 ** currencyExponent(currency), raw = c.percent !== null ? Math.floor((subtotal * c.percent) / 100) : Math.min(c.amount!.amount, subtotal);
  return raw - (raw % unit);
}
const zCart = z.object({
  count: z.number().int(),
  stores: z.array(z.object({
    store: z.object({ id: zId, slug: z.string(), name: z.string() }),
    items: z.array(z.object({
      variantId: zId, productId: zId, title: i18nText(200), options: z.record(z.string(), z.string()), image: z.string().nullable(), price: zMoney, qty: z.number().int(),
      /** gone: لم يعد معروضاً. short: المتوفر أقل من المطلوب (available) */
      state: z.enum(["ok", "gone", "short"]), available: z.number().int().nullable(),
    })),
    subtotal: zTotal,
    /** طرق التوصيل إلى الدولة المطلوبة مع سعرها النهائي. null: لم تُحدَّد دولة */
    rates: z.array(z.object({ id: zId, name: z.string(), kind: zKind, price: zMoney, minDays: zDays, maxDays: zDays })).nullable(),
    /** test: حساب البائع التجريبي، ولا يظهر إلا لفريق المتجر */
    online: z.enum(["live", "test"]).nullable(),
  })),
});
export type Cart = z.infer<typeof zCart>;
const zOrderLine = z.object({ id: zId, productId: zId, title: i18nText(200), options: z.record(z.string(), z.string()), image: z.string().nullable(), price: zMoney, qty: z.number().int() });
const zOrderHead = z.object({
  id: zId, number: z.string(), status: z.enum(ORDER_STATUSES), paymentMethod: z.enum(PAYMENT_METHODS), paymentStatus: z.enum(["unpaid", "paid", "refunded"]), total: zTotal, count: z.number().int(), createdAt: zDate, updatedAt: zDate,
  store: z.object({ id: zId, name: z.string() }), items: z.array(zOrderLine),
});
export const zOrder = zOrderHead.extend({
  subtotal: zTotal, /** من قسيمة المتجر */ discount: zTotal, coupon: z.string().nullable(), shippingPrice: zTotal, shipping: z.object({ name: z.string(), kind: zKind.default("home"), minDays: zDays, maxDays: zDays }),
  /** null بعد حذف الزبون حسابه */
  address: z.object({ recipient: z.string(), phone: z.string(), country: zCountry, region: z.string().nullable(), city: z.string(), postalCode: z.string().nullable(), line1: z.string(), line2: z.string().nullable(), commune: z.number().int().nullable().default(null) }).nullable(),
  note: z.string().nullable(), tracking: z.object({ carrier: z.string(), number: z.string(), url: z.string().nullable() }).nullable(),
  events: z.array(z.object({ id: zId, type: z.enum([...ORDER_STATUSES, "paid", "refunded"]), by: z.enum(["customer", "seller", "system"]), note: z.string().nullable(), createdAt: zDate })),
  /** اشترى بلا حساب: لا محادثة معه ولا إشعارات، والتواصل بالهاتف */
  guest: z.boolean(),
  /** آخر محاولة دفع إلكتروني كانت في الوضع التجريبي: لم يُدفع مال حقيقي */
  testPayment: z.boolean(),
  /** للبائع فقط: الطرد لدى شركة التوصيل. unknown: انقطع الرد فلا نعرف هل أُنشئ */
  parcel: z.object({ provider: z.enum(["yalidine", "zrexpress"]), status: z.enum(["sending", "created", "unknown"]), label: z.string().nullable(), state: z.string().nullable(), checkedAt: zDate }).nullable(),
});
export type Order = z.infer<typeof zOrder>;
export const MAX_STARS = 5;
const zStars = z.number().int().min(1).max(MAX_STARS);
/** رأي الزبون في هذا الطلب. productId=null: رأيه في المتجر */
const zMyReview = z.object({ id: zId, productId: zId.nullable(), rating: zStars, body: z.string().nullable(), reply: z.string().nullable() });
export type MyReview = z.infer<typeof zMyReview>;
export const zReview = z.object({ id: zId, rating: zStars, body: z.string().nullable(), /** الاسم الأول وحرف: لا يُكشف الاسم الكامل */ author: z.string(), reply: z.string().nullable(), repliedAt: zDate.nullable(), createdAt: zDate });
export type Review = z.infer<typeof zReview>;
const zProductRef = z.object({ id: zId, title: i18nText(200) }).nullable();
const zMerchantReview = zReview.extend({ product: zProductRef, orderId: zId, hidden: z.boolean() });
export type MerchantReview = z.infer<typeof zMerchantReview>;
const zAdminReview = zReview.extend({ product: zProductRef, hidden: z.boolean(), hiddenReason: z.string().nullable(), store: z.object({ id: zId, name: z.string(), ownerId: zId }), user: z.object({ id: zId, username: z.string(), displayName: z.string() }) });
export type AdminReview = z.infer<typeof zAdminReview>;
const zShopperOrder = zOrder.extend({ reviews: z.array(zMyReview),  contact: z.object({ email: z.string().nullable(), phone: z.string().nullable() }), slug: z.string().nullable() });
export type ShopperOrder = z.infer<typeof zShopperOrder>;
const zMerchantHead = zOrderHead.extend({ recipient: z.string().nullable(), city: z.string().nullable() });

// ── حسابات البائع لدى مزودي الدفع والتوصيل ──
export const CARRIER_IDS = ["yalidine", "zrexpress"] as const;
export type CarrierId = (typeof CARRIER_IDS)[number];
export const PROVIDERS = ["chargily", ...CARRIER_IDS] as const;
export type ProviderId = (typeof PROVIDERS)[number];
const zConnection = z.object({ provider: z.enum(PROVIDERS), /** آخر أحرف المفتاح، ليعرفه البائع. المفتاح نفسه لا يعود أبداً */ hint: z.string(), live: z.boolean(), active: z.boolean(), wilaya: z.number().int().nullable(), updatedAt: zDate });
export type Connection = z.infer<typeof zConnection>;
const zKey = z.string().trim().min(8).max(300).regex(/^[\x21-\x7e]+$/, "key_format");
export const zConnectionInput = z.object({
  /** key: المفتاح السري. id: رقم الحساب المرافق له (Yalidine: API ID، وZR Express: Clé). بلا key تُعدَّل الإعدادات وحدها */
  key: zKey.optional(), id: z.string().trim().min(1).max(300).regex(/^[\x21-\x7e]+$/, "key_format").optional(), active: z.boolean().default(true),
  /** ولاية الإرسال، لشركات التوصيل */ wilaya: z.number().int().min(1).max(69).nullable().default(null),
}).strict();

export const REPORT_REASONS = ["counterfeit", "prohibited", "misleading", "order_problem", "other"] as const;
const zCase = z.object({
  id: zId, kind: z.enum(["report", "appeal"]), reason: z.enum([...REPORT_REASONS, "appeal"]), details: z.string(), status: z.enum(["open", "accepted", "rejected"]), reply: z.string().nullable(), createdAt: zDate,
  store: z.object({ id: zId, name: z.string(), ownerId: zId }), product: z.object({ id: zId, title: i18nText(200) }).nullable(), orderNumber: z.string().nullable(), user: z.object({ id: zId, username: z.string(), displayName: z.string() }),
});
export type StoreCase = z.infer<typeof zCase>;

// ───────────────────────── المدخلات ─────────────────────────
const storeFields = {
  name: z.string().trim().min(2).max(80).regex(NO_NUL), description: i18nText(2000), country: zCountry, defaultLocale: z.enum(LOCALES), theme: zTheme,
  contactEmail: z.email().max(254).nullable(), contactPhone: z.string().regex(/^\+[1-9]\d{6,14}$/, "phone_e164").nullable(),
};
export const zCreateStore = z.object({
  slug: zSlug, name: storeFields.name, country: zCountry, currency: zCurrency, description: storeFields.description.default({}),
  defaultLocale: z.enum(LOCALES).default("ar"), theme: zTheme.default({ template: "classic" }), marketplaceVisible: z.boolean().default(false), showOnProfile: z.boolean().default(true),
}).strict();
export const zUpdateStore = z.object({
  ...storeFields, slug: zSlug, currency: zCurrency, logoMediaId: zId.nullable(), coverMediaId: zId.nullable(), marketplaceVisible: z.boolean(), showOnProfile: z.boolean(),
  /** موقع المحل. بلا إحداثيات: مركز البلدية. null يحذفه */
  location: z.object({ commune: zCommune.nullable().default(null), lat: z.number().min(-90).max(90).nullable().default(null), lng: z.number().min(-180).max(180).nullable().default(null), note: text(200).nullable().default(null) }).strict()
    .refine((l) => (l.lat === null) === (l.lng === null) && (l.commune !== null || l.lat !== null), "location_incomplete").nullable(),
}).partial().strict();

const variantFields = {
  sku: text(64).nullable(), options: zOptions, price: zMinor, compareAt: zMinor.nullable(),
  trackStock: z.boolean(), weightG: z.number().int().min(0).max(10_000_000).nullable(),
};
export const zCreateVariant = z.object({
  sku: variantFields.sku.default(null), options: zOptions.default({}), price: zMinor, compareAt: variantFields.compareAt.default(null),
  trackStock: z.boolean().default(true), weightG: variantFields.weightG.default(null), initialStock: z.number().int().min(0).max(1_000_000).default(0),
}).strict();
export const zUpdateVariant = z.object({ ...variantFields, active: z.boolean() }).partial().strict();
export const zCreateProduct = z.object({
  type: z.enum(["physical"]).default("physical"), title: i18nRequired(200), description: i18nText(10_000).default({}),
  categoryId: zId.nullable().default(null), mediaIds: z.array(zId).max(30).default([]), variants: z.array(zCreateVariant).min(1).max(200),
}).strict();
export const zUpdateProduct = z.object({
  title: i18nRequired(200), description: i18nText(10_000), categoryId: zId.nullable(), mediaIds: z.array(zId).max(30), status: z.enum(["draft", "active", "archived"]),
}).partial().strict();
export const zAddressInput = z.object({
  label: text(40).nullable().default(null), recipient: text(100), phone: z.string().regex(/^\+[1-9]\d{6,14}$/, "phone_e164"), country: zCountry,
  /** في الجزائر تُختار البلدية، ومنها يملأ الخادم المدينة والولاية. في غيرها تُكتب المدينة */
  commune: zCommune.nullable().default(null), region: text(100).nullable().default(null), city: text(100).nullable().default(null), postalCode: text(20).nullable().default(null), line1: text(200),
  line2: text(200).nullable().default(null), isDefault: z.boolean().default(false),
}).strict().refine((a) => (a.country === "DZ" ? a.commune !== null : a.commune === null && a.city !== null), "place_required");

/** الاسم والهاتف والبلدية تكفي؛ الحي أو الشارع اختياري */
export const zGuestContact = z.object({
  recipient: text(100), phone: z.string().regex(/^\+[1-9]\d{6,14}$/, "phone_e164"), country: zCountry, commune: zCommune.nullable().default(null), city: text(100).nullable().default(null), line1: text(200).nullable().default(null),
}).strict().refine((a) => (a.country === "DZ" ? a.commune !== null : a.commune === null && a.city !== null), "place_required");
export type GuestContact = z.input<typeof zGuestContact>;

// ───────────────────────── المحادثات ─────────────────────────
const zBy = z.enum(["customer", "seller"]);
const zMessage = z.object({ id: zId, by: zBy, body: z.string(), product: z.object({ id: zId, title: i18nText(200), image: z.string().nullable() }).nullable(), createdAt: zDate });
export type ChatMessage = z.infer<typeof zMessage>;
const zChat = z.object({
  id: zId, store: z.object({ id: zId, slug: z.string(), name: z.string(), logoUrl: z.string().nullable() }), customer: z.object({ displayName: z.string(), avatarUrl: z.string().nullable() }),
  last: z.object({ by: zBy, text: z.string(), at: zDate }), unread: z.boolean(), blocked: z.boolean(), /** آخر ما قرأه الطرف الآخر */ seenAt: zDate.nullable(),
});
export type Chat = z.infer<typeof zChat>;

// ───────────────────────── المسارات ─────────────────────────
type Shape = z.ZodType | undefined;
export type Endpoint<P extends Shape = Shape, Q extends Shape = Shape, B extends Shape = Shape, R extends z.ZodType = z.ZodType> = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; path: string;
  /** public: بلا حساب. user: حساب. verified: حساب مؤكد. غيرها: صلاحية إدارية */
  access: "public" | "user" | "verified" | "admin";
  params?: P; query?: Q; body?: B; response: R;
};
const ep = <R extends z.ZodType, P extends Shape = undefined, Q extends Shape = undefined, B extends Shape = undefined>(e: Endpoint<P, Q, B, R>) => e;

const S = z.object({ storeId: zId });
const SP = z.object({ storeId: zId, productId: zId });
const SV = z.object({ storeId: zId, variantId: zId });
const SM = z.object({ storeId: zId, userId: zId });
const ID = z.object({ id: zId });
const SC = z.object({ storeId: zId, chatId: zId });
const near = { lat: zLat.optional(), lng: zLng.optional() };
/** مع الإحداثيات: الأقرب أولاً، والمتاجر التي حددت موقعها فقط */
const both = (x: { lat?: number; lng?: number }) => (x.lat === undefined) === (x.lng === undefined);
const zSend = z.object({ body: text(2000), productId: zId.optional() }).strict();
const q = z.string().trim().max(100).regex(NO_NUL).optional();
const oneStore = z.object({ store: zMerchantStore });
const oneProduct = z.object({ product: zMerchantProduct });
const SO = z.object({ storeId: zId, orderId: zId });
const oneOrder = z.object({ order: zOrder });
const mineOrder = z.object({ order: zShopperOrder });
/** ترتيب المنتجات. بلا ترتيب ومع الإحداثيات: الأقرب أولاً */
export const SORTS = ["new", "sold", "rating", "cheap", "dear"] as const;
export type Sort = (typeof SORTS)[number];
const flag = z.enum(["1"]).optional();
const filters = { q, categoryId: zId.optional(), sort: z.enum(SORTS).optional(), /** بأصغر وحدة للعملة */ minPrice: z.coerce.number().int().min(0).max(MAX_MINOR).optional(), maxPrice: z.coerce.number().int().min(0).max(MAX_MINOR).optional(), /** المخفّض فقط */ sale: flag, /** المتوفر فقط */ stock: flag, stars: z.coerce.number().int().min(1).max(MAX_STARS).optional() };
const zSummary = z.object({ average: z.number().nullable(), count: z.number().int(), /** عدد كل درجة: من نجمة إلى خمس */ stars: z.array(z.number().int()).length(MAX_STARS) });
const reviewList = list(zReview).extend({ summary: zSummary });
/** مفتاح سري يولّده جهاز الزبون لكل شراء بلا حساب ويحتفظ به: به وحده يرى طلبه ويلغيه */
const zGuestKey = zId;
const zGuestKeys = z.array(zGuestKey).min(1).max(20);
const zGuestItems = z.array(z.object({ variantId: zId, qty: z.number().int().min(1).max(MAX_QTY) }).strict()).max(MAX_CART_LINES);
const guestOrder = z.object({ order: zShopperOrder });
const zNote = z.string().trim().max(500).regex(NO_NUL).optional();
const zDetails = z.string().trim().min(10).max(1000).regex(NO_NUL);

export const STORE_PREFIX = "/v1/store";
export const endpoints = {
  // عام
  config: ep({ method: "GET", path: "/config", access: "public", response: z.object({ /** عنوان موقع المتجر */ webUrl: z.string(), openRegistration: z.boolean(), themes: z.array(z.string()), roles: z.record(z.string(), z.array(z.string())) }) }),
  /** متاجر المستخدم كما تظهر في ملفه على WHSTO SOCIAL */
  ownerStores: ep({ method: "GET", path: "/owners/:userId/stores", access: "public", params: z.object({ userId: zId }), response: z.object({ items: z.array(z.object({ id: zId, slug: z.string(), name: z.string(), logoUrl: z.string().nullable() })) }) }),
  /** الانتقال من WHSTO SOCIAL إلى المتجر بالحساب نفسه: رمز لمرة واحدة، ثم فتحه بعد أن يؤكد الزائر أنه صاحبه */
  handoff: ep({ method: "POST", path: "/me/handoff", access: "user", response: z.object({ code: z.string() }) }),
  openHandoff: ep({ method: "POST", path: "/handoff", access: "public", body: z.object({ code: z.string().min(20).max(1000), confirm: z.boolean().default(false) }).strict(), response: z.object({ user: z.object({ id: zId, username: z.string(), displayName: z.string() }), session: z.object({ accessToken: z.string(), refreshToken: z.string() }).nullable() }) }),
  categories: ep({ method: "GET", path: "/categories", access: "public", response: z.object({ items: z.array(zPublicCategory) }) }),
  storeBySlug: ep({ method: "GET", path: "/stores/:slug", access: "public", params: z.object({ slug: z.string().toLowerCase().max(48) }), response: z.object({ store: zPublicStore, /** الرابط الحالي إن كان المطلوب رابطاً قديماً */ movedTo: z.string().nullable(), products: z.number().int(), delivery: z.array(zPublicRate) }) }),
  storeProducts: ep({ method: "GET", path: "/stores/:slug/products", access: "public", params: z.object({ slug: z.string().toLowerCase().max(48) }), query: z.object({ ...page, ...filters }), response: list(zPublicProduct) }),
  product: ep({ method: "GET", path: "/products/:id", access: "public", params: ID, response: z.object({ product: zPublicProduct, delivery: z.array(zPublicRate) }) }),
  marketplaceProducts: ep({ method: "GET", path: "/marketplace/products", access: "public", query: z.object({ ...page, ...near, ...filters, country: zCountry.optional(), currency: zCurrency.optional() }).refine(both, "location_incomplete")
    // أسعار بعملات مختلفة لا تُقارن
    .refine((x) => x.currency || !(x.minPrice !== undefined || x.maxPrice !== undefined || x.sort === "cheap" || x.sort === "dear"), "currency_required"), response: list(zPublicProduct) }),
  productReviews: ep({ method: "GET", path: "/products/:id/reviews", access: "public", params: ID, query: z.object(page), response: reviewList }),
  storeReviews: ep({ method: "GET", path: "/stores/:slug/reviews", access: "public", params: z.object({ slug: z.string().toLowerCase().max(48) }), query: z.object(page), response: reviewList }),

  /** شروط قسيمة سارية. «مرة لكل زبون» والحد الأقصى يُفحصان عند الشراء */
  checkCoupon: ep({ method: "POST", path: "/coupons/check", access: "public", body: z.object({ storeId: zId, code: zCouponCode }).strict(), response: z.object({ coupon: zCouponTerms }) }),

  // الشراء بلا حساب: السلة على الجهاز، والدفع عند الاستلام فقط
  guestCart: ep({ method: "POST", path: "/guest/cart", access: "public", body: z.object({ items: zGuestItems, country: zCountry.optional(), commune: zCommune.optional() }).strict(), response: z.object({ cart: zCart, /** لم تعد معروضة: يزيلها الجهاز من سلته */ missing: z.array(zId) }) }),
  /** إعادة الإرسال بالمفتاح نفسه تعيد الطلبات نفسها */
  guestCheckout: ep({ method: "POST", path: "/guest/checkout", access: "public", body: z.object({
    key: zGuestKey, contact: zGuestContact, items: zGuestItems.min(1), stores: z.array(z.object({ storeId: zId, rateId: zId, total: z.number().int().min(0), note: zNote, coupon: zCouponCode.optional() }).strict()).min(1).max(MAX_CART_LINES),
  }).strict(), response: z.object({ orders: z.array(z.object({ id: zId, number: z.string(), storeName: z.string() })) }) }),
  /** المفاتيح في الجسم لا في الرابط، فلا تظهر في السجلات */
  guestOrders: ep({ method: "POST", path: "/guest/orders", access: "public", body: z.object({ keys: zGuestKeys }).strict(), response: z.object({ items: z.array(zShopperOrder.extend({ key: zGuestKey })) }) }),
  guestCancel: ep({ method: "POST", path: "/guest/orders/:id/cancel", access: "public", params: ID, body: z.object({ key: zGuestKey }).strict(), response: guestOrder }),
  guestReceive: ep({ method: "POST", path: "/guest/orders/:id/received", access: "public", params: ID, body: z.object({ key: zGuestKey }).strict(), response: guestOrder }),
  marketplaceStores: ep({ method: "GET", path: "/marketplace/stores", access: "public", query: z.object({ ...page, ...near, q, country: zCountry.optional() }).refine(both, "location_incomplete"), response: list(zPublicStore) }),

  /** الأسعار لمن يفكر في فتح متجر. enabled=false: لم تبدأ الاشتراكات */
  plans: ep({ method: "GET", path: "/plans", access: "public", response: z.object({ enabled: z.boolean(), items: z.array(zPlan) }) }),

  // المتسوق
  shopper: ep({ method: "GET", path: "/me", access: "user", response: z.object({ shopper: zShopper }) }),
  updateShopper: ep({ method: "PATCH", path: "/me", access: "user", body: z.object({ country: zCountry.nullable(), currency: zCurrency.nullable(), marketingOptIn: z.boolean(), reminders: z.boolean(), favAlerts: z.boolean() }).partial().strict(), response: z.object({ shopper: zShopper }) }),
  addresses: ep({ method: "GET", path: "/me/addresses", access: "user", response: z.object({ items: z.array(zAddress) }) }),
  createAddress: ep({ method: "POST", path: "/me/addresses", access: "user", body: zAddressInput, response: z.object({ address: zAddress }) }),
  updateAddress: ep({ method: "PUT", path: "/me/addresses/:id", access: "user", params: ID, body: zAddressInput, response: z.object({ address: zAddress }) }),
  deleteAddress: ep({ method: "DELETE", path: "/me/addresses/:id", access: "user", params: ID, response: zOk }),
  notifications: ep({ method: "GET", path: "/me/notifications", access: "user", query: z.object(page), response: list(zNotification).extend({ unread: z.number().int() }) }),
  readNotifications: ep({ method: "POST", path: "/me/notifications/read", access: "user", body: z.object({ ids: z.array(zId).max(100).optional() }).strict(), response: zOk }),
  invites: ep({ method: "GET", path: "/me/invites", access: "user", response: z.object({ items: z.array(zInvite) }) }),
  acceptInvite: ep({ method: "POST", path: "/me/invites/:storeId/accept", access: "verified", params: S, response: zOk }),
  leaveStore: ep({ method: "DELETE", path: "/me/invites/:storeId", access: "user", params: S, response: zOk }),

  cart: ep({ method: "GET", path: "/me/cart", access: "user", query: z.object({ country: zCountry.optional(), commune: z.coerce.number().int().optional() }), response: z.object({ cart: zCart }) }),
  addToCart: ep({ method: "POST", path: "/me/cart/items", access: "user", body: z.object({ variantId: zId, qty: z.number().int().min(1).max(MAX_QTY).default(1) }).strict(), response: z.object({ count: z.number().int() }) }),
  /** الكمية النهائية لا الزيادة. 0 يزيل الصنف */
  setCartItem: ep({ method: "PUT", path: "/me/cart/items/:variantId", access: "user", params: z.object({ variantId: zId }), body: z.object({ qty: z.number().int().min(0).max(MAX_QTY) }).strict(), response: z.object({ count: z.number().int() }) }),
  /** checkoutId يولّده العميل مرة لكل شراء: إعادة الإرسال تعيد الطلبات نفسها. total ما رآه الزبون، فإن تغيّر لا يُنشأ شيء */
  checkout: ep({ method: "POST", path: "/me/checkout", access: "verified", body: z.object({
    checkoutId: zId, addressId: zId, stores: z.array(z.object({ storeId: zId, rateId: zId, total: z.number().int().min(0), note: zNote, coupon: zCouponCode.optional(), payment: z.enum(PAYMENT_METHODS).default("cod") }).strict()).min(1).max(MAX_CART_LINES),
  }).strict(), response: z.object({ orders: z.array(z.object({ id: zId, number: z.string(), storeName: z.string() })) }) }),
  orders: ep({ method: "GET", path: "/me/orders", access: "user", query: z.object(page), response: list(zOrderHead) }),
  order: ep({ method: "GET", path: "/me/orders/:id", access: "user", params: ID, response: mineOrder }),
  cancelOrder: ep({ method: "POST", path: "/me/orders/:id/cancel", access: "user", params: ID, response: mineOrder }),
  /** يفتح صفحة الدفع لدى المزود. url=null: تبيّن أن الطلب دُفع */
  payOrder: ep({ method: "POST", path: "/me/orders/:id/pay", access: "user", params: ID, body: z.object({ locale: z.enum(LOCALES).default("ar") }).strict(), response: z.object({ url: z.string().nullable() }) }),
  /** يسأل المزود عن الدفعة بعد العودة من صفحته */
  checkPayment: ep({ method: "POST", path: "/me/orders/:id/pay/check", access: "user", params: ID, response: mineOrder }),
  receiveOrder: ep({ method: "POST", path: "/me/orders/:id/received", access: "user", params: ID, response: mineOrder }),
  /** ينقل طلبات اشتراها هذا الجهاز بلا حساب إلى حسابه */
  claimOrders: ep({ method: "POST", path: "/me/orders/claim", access: "user", body: z.object({ keys: zGuestKeys }).strict(), response: z.object({ claimed: z.number().int() }) }),
  /** رأي المشتري بعد وصول الطلب. الإرسال مرة أخرى يعدّل الرأي السابق */
  saveReview: ep({ method: "PUT", path: "/me/reviews", access: "user", body: z.object({ orderId: zId, productId: zId.nullable(), rating: zStars, body: z.string().trim().max(1000).regex(NO_NUL).optional() }).strict(), response: z.object({ review: zMyReview }) }),
  deleteReview: ep({ method: "DELETE", path: "/me/reviews/:id", access: "user", params: ID, response: zOk }),
  /** جهاز يستقبل إشعارات المتجر (رمز FCM الأصلي) */
  favorites: ep({ method: "GET", path: "/me/favorites", access: "user", response: z.object({ items: z.array(zPublicProduct) }) }),
  /** كل المحفوظ، ومنه ما أوقف بائعه عرضه: لتلوين القلوب في كل الصفحات */
  favoriteIds: ep({ method: "GET", path: "/me/favorites/ids", access: "user", response: z.object({ ids: z.array(zId) }) }),
  addFavorite: ep({ method: "PUT", path: "/me/favorites/:id", access: "user", params: ID, response: zOk }),
  removeFavorite: ep({ method: "DELETE", path: "/me/favorites/:id", access: "user", params: ID, response: zOk }),
  savePush: ep({ method: "PUT", path: "/me/push", access: "user", body: z.object({ token: z.string().min(20).max(512).regex(/^[\x21-\x7e]+$/), locale: z.enum(LOCALES).default("ar") }).strict(), response: zOk }),
  removePush: ep({ method: "POST", path: "/me/push/remove", access: "user", body: z.object({ token: z.string().min(20).max(512) }).strict(), response: zOk }),
  report: ep({ method: "POST", path: "/me/reports", access: "verified", body: z.object({ storeId: zId, productId: zId.optional(), orderId: zId.optional(), reason: z.enum(REPORT_REASONS), details: zDetails }).strict(), response: zOk }),

  // محادثة الزبون مع متجر: واحدة لكل متجر، يعرّفها المتجر نفسه
  chats: ep({ method: "GET", path: "/me/chats", access: "user", query: z.object(page), response: list(zChat) }),
  chatUnread: ep({ method: "GET", path: "/me/chats/unread", access: "user", response: z.object({ count: z.number().int() }) }),
  chat: ep({ method: "GET", path: "/me/chats/:storeId", access: "user", params: S, query: z.object(page), response: list(zMessage).extend({ store: zChat.shape.store, /** null: لم تبدأ بعد */ chat: zChat.nullable() }) }),
  sendChat: ep({ method: "POST", path: "/me/chats/:storeId", access: "verified", params: S, body: zSend, response: z.object({ message: zMessage }) }),
  readChat: ep({ method: "POST", path: "/me/chats/:storeId/read", access: "user", params: S, response: zOk }),

  // البائع
  myStores: ep({ method: "GET", path: "/merchant/stores", access: "user", response: z.object({ items: z.array(zMerchantStore) }) }),
  createStore: ep({ method: "POST", path: "/merchant/stores", access: "verified", body: zCreateStore, response: oneStore }),
  merchantStore: ep({ method: "GET", path: "/merchant/:storeId", access: "user", params: S, response: oneStore }),
  updateStore: ep({ method: "PATCH", path: "/merchant/:storeId", access: "verified", params: S, body: zUpdateStore, response: oneStore }),
  setStoreStatus: ep({ method: "POST", path: "/merchant/:storeId/status", access: "verified", params: S, body: z.object({ status: z.enum(["active", "paused", "closed"]) }).strict(), response: oneStore }),
  members: ep({ method: "GET", path: "/merchant/:storeId/members", access: "user", params: S, response: z.object({ items: z.array(zMember) }) }),
  inviteMember: ep({ method: "POST", path: "/merchant/:storeId/members", access: "verified", params: S, body: z.object({ username: z.string().trim().min(3).max(32), role: zAssignable }).strict(), response: zOk }),
  updateMember: ep({ method: "PATCH", path: "/merchant/:storeId/members/:userId", access: "verified", params: SM, body: z.object({ role: zAssignable }).strict(), response: zOk }),
  removeMember: ep({ method: "DELETE", path: "/merchant/:storeId/members/:userId", access: "verified", params: SM, response: zOk }),
  activity: ep({ method: "GET", path: "/merchant/:storeId/activity", access: "user", params: S, query: z.object(page), response: list(zActivity) }),
  merchantProducts: ep({ method: "GET", path: "/merchant/:storeId/products", access: "user", params: S, query: z.object({ ...page, q, status: z.enum(["draft", "active", "archived"]).optional() }), response: list(zMerchantProduct) }),
  createProduct: ep({ method: "POST", path: "/merchant/:storeId/products", access: "verified", params: S, body: zCreateProduct, response: oneProduct }),
  merchantProduct: ep({ method: "GET", path: "/merchant/:storeId/products/:productId", access: "user", params: SP, response: oneProduct }),
  updateProduct: ep({ method: "PATCH", path: "/merchant/:storeId/products/:productId", access: "verified", params: SP, body: zUpdateProduct, response: oneProduct }),
  createVariant: ep({ method: "POST", path: "/merchant/:storeId/products/:productId/variants", access: "verified", params: SP, body: zCreateVariant, response: oneProduct }),
  updateVariant: ep({ method: "PATCH", path: "/merchant/:storeId/variants/:variantId", access: "verified", params: SV, body: zUpdateVariant, response: oneProduct }),
  adjustStock: ep({ method: "POST", path: "/merchant/:storeId/variants/:variantId/stock", access: "verified", params: SV, body: z.object({ delta: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, "nonzero"), reason: z.enum(["restock", "correction", "damage", "return"]), note: text(300).optional() }).strict(), response: z.object({ stock: z.number().int() }) }),
  stockMovements: ep({ method: "GET", path: "/merchant/:storeId/variants/:variantId/stock", access: "user", params: SV, query: z.object(page), response: list(zMovement) }),

  shippingRates: ep({ method: "GET", path: "/merchant/:storeId/shipping", access: "user", params: S, response: z.object({ items: z.array(zRate) }) }),
  createRate: ep({ method: "POST", path: "/merchant/:storeId/shipping", access: "verified", params: S, body: zRateInput, response: z.object({ rate: zRate }) }),
  updateRate: ep({ method: "PUT", path: "/merchant/:storeId/shipping/:rateId", access: "verified", params: z.object({ storeId: zId, rateId: zId }), body: zRateInput, response: z.object({ rate: zRate }) }),
  deleteRate: ep({ method: "DELETE", path: "/merchant/:storeId/shipping/:rateId", access: "verified", params: z.object({ storeId: zId, rateId: zId }), response: zOk }),
  coupons: ep({ method: "GET", path: "/merchant/:storeId/coupons", access: "user", params: S, response: z.object({ items: z.array(zCoupon) }) }),
  createCoupon: ep({ method: "POST", path: "/merchant/:storeId/coupons", access: "verified", params: S, body: z.object({
    code: zCouponCode, percent: z.number().int().min(1).max(90).nullable().default(null), amount: zMinor.min(1).nullable().default(null), min: zMinor.default(0), maxUses: z.number().int().min(1).max(1_000_000).nullable().default(null), endsAt: zDate.nullable().default(null),
  }).strict().refine((c) => (c.percent === null) !== (c.amount === null), "coupon_value"), response: z.object({ coupon: zCoupon }) }),
  /** الخصم والرمز لا يتغيران بعد نشر القسيمة: تُوقف ويُصنع غيرها */
  setCoupon: ep({ method: "PUT", path: "/merchant/:storeId/coupons/:couponId", access: "verified", params: z.object({ storeId: zId, couponId: zId }), body: z.object({ active: z.boolean() }).strict(), response: z.object({ coupon: zCoupon }) }),
  merchantOrders: ep({ method: "GET", path: "/merchant/:storeId/orders", access: "user", params: S, query: z.object({ ...page, q, status: z.enum(ORDER_STATUSES).optional() }), response: list(zMerchantHead).extend({ waiting: z.number().int() }) }),
  merchantOrder: ep({ method: "GET", path: "/merchant/:storeId/orders/:orderId", access: "user", params: SO, response: oneOrder }),
  moveOrder: ep({ method: "POST", path: "/merchant/:storeId/orders/:orderId/status", access: "verified", params: SO, body: z.object({
    status: z.enum(["confirmed", "shipped", "delivered", "cancelled", "returned"]), /** إلزامية عند الإلغاء */ note: zNote,
    tracking: z.object({ carrier: text(60), number: text(80), url: z.url({ protocol: /^https$/ }).max(500).nullable().default(null) }).strict().optional(), /** عند الإرجاع فقط */ restock: z.boolean().default(true),
  }).strict(), response: oneOrder }),
  connections: ep({ method: "GET", path: "/merchant/:storeId/connections", access: "user", params: S, response: z.object({ items: z.array(zConnection) }) }),
  saveConnection: ep({ method: "PUT", path: "/merchant/:storeId/connections/:provider", access: "verified", params: S.extend({ provider: z.enum(PROVIDERS) }), body: zConnectionInput, response: z.object({ connection: zConnection }) }),
  deleteConnection: ep({ method: "DELETE", path: "/merchant/:storeId/connections/:provider", access: "verified", params: S.extend({ provider: z.enum(PROVIDERS) }), response: zOk }),
  /** يسجّل الطرد لدى الشركة ويصير الطلب «في الطريق». again: بعد أن يتأكد البائع أن محاولة انقطعت لم تُنشئ طرداً */
  sendParcel: ep({ method: "POST", path: "/merchant/:storeId/orders/:orderId/parcel", access: "verified", params: SO, body: z.object({ provider: z.enum(CARRIER_IDS), office: text(20).optional(), again: z.boolean().default(false) }).strict(), response: oneOrder }),
  parcelOffices: ep({ method: "GET", path: "/merchant/:storeId/orders/:orderId/parcel/offices", access: "user", params: SO, response: z.object({ items: z.array(z.object({ id: z.string(), name: z.string() })) }) }),
  refreshParcel: ep({ method: "POST", path: "/merchant/:storeId/orders/:orderId/parcel/refresh", access: "user", params: SO, response: oneOrder }),
  /** تسجيل ما حدث خارج WHSTO: قبض المبلغ عند التسليم، أو رده بعد الإرجاع. لا ينقل مالاً */
  recordPayment: ep({ method: "POST", path: "/merchant/:storeId/orders/:orderId/payment", access: "verified", params: SO, body: z.object({ status: z.enum(["paid", "refunded"]) }).strict(), response: oneOrder }),
  merchantReviews: ep({ method: "GET", path: "/merchant/:storeId/reviews", access: "user", params: S, query: z.object({ ...page, stars: z.coerce.number().int().min(1).max(MAX_STARS).optional() }), response: list(zMerchantReview).extend({ summary: zSummary }) }),
  /** null يحذف الرد */
  replyReview: ep({ method: "POST", path: "/merchant/:storeId/reviews/:reviewId/reply", access: "verified", params: S.extend({ reviewId: zId }), body: z.object({ reply: text(1000).nullable() }).strict(), response: z.object({ review: zMerchantReview }) }),
  merchantChats: ep({ method: "GET", path: "/merchant/:storeId/chats", access: "user", params: S, query: z.object(page), response: list(zChat).extend({ unread: z.number().int() }) }),
  merchantChat: ep({ method: "GET", path: "/merchant/:storeId/chats/:chatId", access: "user", params: SC, query: z.object(page), response: list(zMessage).extend({ chat: zChat }) }),
  replyChat: ep({ method: "POST", path: "/merchant/:storeId/chats/:chatId", access: "verified", params: SC, body: zSend, response: z.object({ message: zMessage }) }),
  readMerchantChat: ep({ method: "POST", path: "/merchant/:storeId/chats/:chatId/read", access: "user", params: SC, response: zOk }),
  blockChat: ep({ method: "POST", path: "/merchant/:storeId/chats/:chatId/block", access: "verified", params: SC, body: z.object({ blocked: z.boolean() }).strict(), response: z.object({ chat: zChat }) }),
  storePlan: ep({ method: "GET", path: "/merchant/:storeId/plan", access: "user", params: S, response: zStorePlan }),
  /** يبلّغ عن تحويل دفعه خارج WHSTO. لا يتغير شيء حتى تتأكد الإدارة من وصول المال. total ما رآه البائع */
  requestPlan: ep({ method: "POST", path: "/merchant/:storeId/plan", access: "verified", params: S, body: z.object({ planId: zId, months: zMonths, total: zMinor, reference: z.string().trim().min(3).max(80).regex(NO_NUL) }).strict(), response: zStorePlan }),
  storeStats: ep({ method: "GET", path: "/merchant/:storeId/stats", access: "user", params: S, query: z.object({ days: z.coerce.number().int().refine((d) => d === 7 || d === 30 || d === 90).default(30) }), response: zStats }),
  appeal: ep({ method: "POST", path: "/merchant/:storeId/appeals", access: "verified", params: S, body: z.object({ productId: zId.optional(), details: zDetails }).strict(), response: zOk }),

  // لوحة الإدارة
  adminOverview: ep({ method: "GET", path: "/admin/overview", access: "admin", response: z.object({ pendingStores: z.number().int(), openCases: z.number().int(), planRequests: z.number().int() }) }),
  /** بلا اسم الزبون وعنوانه */
  adminOrders: ep({ method: "GET", path: "/admin/orders", access: "admin", query: z.object({ ...page, q, storeId: zId.optional(), status: z.enum(ORDER_STATUSES).optional() }), response: list(zOrderHead) }),
  adminCases: ep({ method: "GET", path: "/admin/cases", access: "admin", query: z.object({ ...page, status: z.enum(["open", "accepted", "rejected"]).optional(), kind: z.enum(["report", "appeal"]).optional() }), response: list(zCase) }),
  adminResolveCase: ep({ method: "POST", path: "/admin/cases/:id/resolve", access: "admin", params: ID, body: z.object({ status: z.enum(["accepted", "rejected"]), reply: zReason }).strict(), response: zOk }),
  adminStores: ep({ method: "GET", path: "/admin/stores", access: "admin", query: z.object({ ...page, q, moderation: z.enum(["ok", "restricted", "suspended"]).optional(), marketplaceStatus: z.enum(["none", "pending", "approved", "rejected"]).optional() }), response: list(zAdminStore) }),
  adminStore: ep({ method: "GET", path: "/admin/stores/:storeId", access: "admin", params: S, response: z.object({ store: zAdminStoreDetail }) }),
  adminProducts: ep({ method: "GET", path: "/admin/products", access: "admin", query: z.object({ ...page, q, storeId: zId.optional(), status: z.enum(["draft", "active", "archived"]).optional(), moderation: z.enum(["ok", "removed"]).optional() }), response: list(zAdminProduct) }),
  /** كل التصنيفات، والمخفية منها أيضاً */
  adminCategories: ep({ method: "GET", path: "/admin/categories", access: "admin", response: z.object({ items: z.array(zCategory) }) }),
  adminModerateStore: ep({ method: "POST", path: "/admin/stores/:storeId/moderation", access: "admin", params: S, body: z.object({ moderation: z.enum(["ok", "restricted", "suspended"]), reason: zReason }).strict(), response: z.object({ store: zAdminStore }) }),
  adminReviewMarketplace: ep({ method: "POST", path: "/admin/stores/:storeId/marketplace", access: "admin", params: S, body: z.object({ decision: z.enum(["approved", "rejected"]), reason: zReason }).strict(), response: z.object({ store: zAdminStore }) }),
  adminModerateProduct: ep({ method: "POST", path: "/admin/products/:id/moderation", access: "admin", params: ID, body: z.object({ moderation: z.enum(["ok", "removed"]), reason: zReason }).strict(), response: zOk }),
  adminReviews: ep({ method: "GET", path: "/admin/reviews", access: "admin", query: z.object({ ...page, storeId: zId.optional(), hidden: flag }), response: list(zAdminReview) }),
  adminHideReview: ep({ method: "POST", path: "/admin/reviews/:id/moderation", access: "admin", params: ID, body: z.object({ hidden: z.boolean(), reason: zReason }).strict(), response: zOk }),
  adminCreateCategory: ep({ method: "POST", path: "/admin/categories", access: "admin", body: z.object({ slug: zSlug, name: i18nRequired(80), parentId: zId.nullable().default(null), sort: z.number().int().min(0).max(10_000).default(0) }).strict(), response: z.object({ category: zCategory }) }),
  adminUpdateCategory: ep({ method: "PATCH", path: "/admin/categories/:id", access: "admin", params: ID, body: z.object({ name: i18nRequired(80), sort: z.number().int().min(0).max(10_000), active: z.boolean() }).partial().strict(), response: z.object({ category: zCategory }) }),
  adminPlans: ep({ method: "GET", path: "/admin/plans", access: "admin", response: z.object({ items: z.array(zAdminPlan) }) }),
  adminUpdatePlan: ep({ method: "PATCH", path: "/admin/plans/:id", access: "admin", params: ID, body: z.object({ name: i18nRequired(60), price: zMinor.min(1).nullable(), days: z.number().int().min(1).max(366), active: z.boolean(), ...planLimits }).partial().strict(), response: z.object({ plan: zAdminPlan }) }),
  adminPlanRequests: ep({ method: "GET", path: "/admin/plan-requests", access: "admin", query: z.object({ ...page, status: z.enum(["pending", "approved", "rejected"]).optional() }), response: list(zAdminPlanRequest) }),
  /** القبول يعني أن المبلغ وصل فعلاً. السبب إلزامي عند الرفض */
  adminDecidePlan: ep({ method: "POST", path: "/admin/plan-requests/:id", access: "admin", params: ID, body: z.object({ status: z.enum(["approved", "rejected"]), reply: zReason.optional() }).strict().refine((b) => b.status === "approved" || !!b.reply, "reason_required"), response: zOk }),
  /** هدية أو تمديد بلا دفع */
  adminGrantPlan: ep({ method: "POST", path: "/admin/stores/:storeId/plan", access: "admin", params: S, body: z.object({ planId: zId, months: zMonths, reason: zReason }).strict(), response: z.object({ store: zAdminStore }) }),
  adminSettings: ep({ method: "GET", path: "/admin/settings", access: "admin", response: z.object({ settings: zStoreSettings }) }),
  adminUpdateSettings: ep({ method: "PATCH", path: "/admin/settings", access: "admin", body: zStoreSettings.partial().strict(), response: z.object({ settings: zStoreSettings }) }),
};

// ───────────────────────── العميل (موقع + تطبيق) ─────────────────────────
type In<T> = T extends z.ZodType ? z.input<T> : never;
type Arg<K extends string, T> = T extends z.ZodType ? (Record<string, never> extends z.input<T> ? { [k in K]?: In<T> } : { [k in K]: In<T> }) : unknown;
export type CallArgs<E> = E extends Endpoint<infer P, infer Q, infer B, z.ZodType> ? Arg<"params", P> & Arg<"query", Q> & Arg<"body", B> : never;
export type Result<E extends Endpoint> = z.output<E["response"]>;

export class StoreApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export type StoreClientOptions = {
  baseUrl: string;
  /** رمز دخول WHSTO نفسه (‎/v1/auth/login): حساب واحد للشبكة والمتجر */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /** يُستدعى عند 401 مرة واحدة: يجدد الرمز عبر ‎/v1/auth/refresh ويعيد الجديد أو null */
  onUnauthorized?: () => Promise<string | null>;
  fetch?: typeof fetch; timeoutMs?: number;
};
export function createStoreClient(o: StoreClientOptions) {
  const f = o.fetch ?? fetch, base = o.baseUrl.replace(/\/$/, "") + STORE_PREFIX;
  async function send(e: Endpoint, a: { params?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown }, token: string | null | undefined) {
    const path = e.path.replace(/:(\w+)/g, (_, k: string) => encodeURIComponent(String(a.params?.[k])));
    const qs = Object.entries(a.query ?? {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? 20_000);
    try {
      return await f(`${base}${path}${qs ? `?${qs}` : ""}`, {
        method: e.method, signal: ctl.signal, body: e.body ? JSON.stringify(a.body ?? {}) : undefined,
        headers: { ...(e.body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      });
    } catch { throw new StoreApiError(0, ctl.signal.aborted ? "timeout" : "network_error", "request failed"); } finally { clearTimeout(timer); }
  }
  return {
    async call<E extends Endpoint>(e: E, args: CallArgs<E>): Promise<Result<E>> {
      const a = args as Parameters<typeof send>[1];
      const token = e.access === "public" ? null : await o.getToken?.();
      let r = await send(e, a, token);
      if (r.status === 401 && e.access !== "public" && o.onUnauthorized) { const t = await o.onUnauthorized(); if (t) r = await send(e, a, t); }
      const j = await r.json().catch(() => null) as { error?: { code?: string; message?: string; details?: unknown } } | null;
      if (!r.ok) throw new StoreApiError(r.status, j?.error?.code ?? "error", j?.error?.message ?? r.statusText, j?.error?.details);
      return j as Result<E>;
    },
  };
}
export type StoreClient = ReturnType<typeof createStoreClient>;
