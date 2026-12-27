/** جداول المتجر كما في drizzle-store/*.sql. الـ SQL هو المرجع (السياسات والمشغّلات)، واختبار يقارن الأعمدة بالقاعدة. */
import { boolean, char, doublePrecision, integer, bigint, jsonb, pgSchema, smallint, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { CarrierId, OrderStatus, PaymentMethod, ProviderId, RateKind, StoreRole } from "@whsto/store-api";

const s = pgSchema("store");
const id = () => uuid("id").primaryKey().defaultRandom();
const at = (n: string) => timestamp(n, { withTimezone: true, precision: 6 });
const now = (n: string) => at(n).notNull().default(sql`store.now_ms()`);
type I18n = { ar?: string; en?: string; fr?: string };
export type Theme = { template: "classic" | "minimal" | "bold"; accent?: string };

export const stores = s.table("stores", {
  id: id(), ownerId: uuid("owner_id").notNull(), slug: varchar("slug", { length: 48 }).notNull(), name: varchar("name", { length: 80 }).notNull(),
  description: jsonb("description").$type<I18n>().notNull().default({}), country: char("country", { length: 2 }).notNull(), currency: char("currency", { length: 3 }).notNull(),
  defaultLocale: varchar("default_locale", { length: 8 }).$type<"ar" | "en" | "fr">().notNull().default("ar"), theme: jsonb("theme").$type<Theme>().notNull().default({ template: "classic" }),
  logoMediaId: uuid("logo_media_id"), coverMediaId: uuid("cover_media_id"), contactEmail: varchar("contact_email", { length: 254 }), contactPhone: varchar("contact_phone", { length: 20 }),
  status: varchar("status", { length: 12 }).$type<"draft" | "active" | "paused" | "closed">().notNull().default("draft"),
  moderation: varchar("moderation", { length: 12 }).$type<"ok" | "restricted" | "suspended">().notNull().default("ok"), moderationReason: varchar("moderation_reason", { length: 500 }),
  marketplaceVisible: boolean("marketplace_visible").notNull().default(false),
  marketplaceStatus: varchar("marketplace_status", { length: 12 }).$type<"none" | "pending" | "approved" | "rejected">().notNull().default("none"),
  searchText: text("search_text").notNull().default(""), createdAt: now("created_at"), updatedAt: now("updated_at"),
  commune: integer("commune"), lat: doublePrecision("lat"), lng: doublePrecision("lng"), pinned: boolean("pinned").notNull().default(false), placeNote: varchar("place_note", { length: 200 }),
  ratingSum: integer("rating_sum").notNull().default(0), ratingCount: integer("rating_count").notNull().default(0),
  planId: uuid("plan_id"), planUntil: at("plan_until"), planLocked: boolean("plan_locked").notNull().default(false),
  showOnProfile: boolean("show_on_profile").notNull().default(true),
});
export const storeSlugs = s.table("store_slugs", { slug: varchar("slug", { length: 48 }).primaryKey(), storeId: uuid("store_id").notNull(), createdAt: now("created_at") });
export const members = s.table("members", {
  storeId: uuid("store_id").notNull(), userId: uuid("user_id").notNull(), role: varchar("role", { length: 12 }).$type<StoreRole>().notNull(),
  status: varchar("status", { length: 12 }).$type<"invited" | "active">().notNull().default("invited"), invitedBy: uuid("invited_by"), createdAt: now("created_at"),
});
export const categories = s.table("categories", {
  id: id(), parentId: uuid("parent_id"), slug: varchar("slug", { length: 48 }).notNull(), name: jsonb("name").$type<I18n>().notNull(),
  sort: integer("sort").notNull().default(0), active: boolean("active").notNull().default(true), createdAt: now("created_at"),
});
export const products = s.table("products", {
  id: id(), storeId: uuid("store_id").notNull(), categoryId: uuid("category_id"), productType: varchar("product_type", { length: 12 }).$type<"physical">().notNull().default("physical"),
  status: varchar("status", { length: 12 }).$type<"draft" | "active" | "archived">().notNull().default("draft"),
  moderation: varchar("moderation", { length: 12 }).$type<"ok" | "removed">().notNull().default("ok"), moderationReason: varchar("moderation_reason", { length: 500 }),
  title: jsonb("title").$type<I18n>().notNull(), description: jsonb("description").$type<I18n>().notNull().default({}), searchText: text("search_text").notNull().default(""),
  createdAt: now("created_at"), updatedAt: now("updated_at"), sold: integer("sold").notNull().default(0), ratingSum: integer("rating_sum").notNull().default(0), ratingCount: integer("rating_count").notNull().default(0),
});
export const variants = s.table("product_variants", {
  id: id(), storeId: uuid("store_id").notNull(), productId: uuid("product_id").notNull(), sku: varchar("sku", { length: 64 }),
  options: jsonb("options").$type<Record<string, string>>().notNull().default({}), priceMinor: bigint("price_minor", { mode: "number" }).notNull(), compareAtMinor: bigint("compare_at_minor", { mode: "number" }),
  stock: integer("stock").notNull().default(0), trackStock: boolean("track_stock").notNull().default(true), weightG: integer("weight_g"),
  active: boolean("active").notNull().default(true), position: integer("position").notNull().default(0), createdAt: now("created_at"),
});
export const productMedia = s.table("product_media", { storeId: uuid("store_id").notNull(), productId: uuid("product_id").notNull(), mediaId: uuid("media_id").notNull(), position: smallint("position").notNull() });
export const movements = s.table("inventory_movements", {
  id: id(), storeId: uuid("store_id").notNull(), variantId: uuid("variant_id").notNull(), delta: integer("delta").notNull(),
  reason: varchar("reason", { length: 12 }).$type<"initial" | "restock" | "correction" | "damage" | "return" | "order" | "cancel">().notNull(), note: varchar("note", { length: 300 }), actorId: uuid("actor_id"), createdAt: now("created_at"),
});
export const customers = s.table("customers", {
  userId: uuid("user_id").primaryKey(), country: char("country", { length: 2 }), currency: char("currency", { length: 3 }), marketingOptIn: boolean("marketing_opt_in").notNull().default(false), createdAt: now("created_at"),
  reminders: boolean("reminders").notNull().default(true), favAlerts: boolean("fav_alerts").notNull().default(true),
});
export const addresses = s.table("addresses", {
  id: id(), userId: uuid("user_id").notNull(), label: varchar("label", { length: 40 }), recipient: varchar("recipient", { length: 100 }).notNull(), phone: varchar("phone", { length: 20 }).notNull(),
  country: char("country", { length: 2 }).notNull(), region: varchar("region", { length: 100 }), city: varchar("city", { length: 100 }).notNull(), postalCode: varchar("postal_code", { length: 20 }),
  line1: varchar("line1", { length: 200 }).notNull(), line2: varchar("line2", { length: 200 }), isDefault: boolean("is_default").notNull().default(false), createdAt: now("created_at"), commune: integer("commune"),
});
export const notifications = s.table("notifications", {
  id: id(), userId: uuid("user_id").notNull(), storeId: uuid("store_id"), type: varchar("type", { length: 48 }).notNull(), data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}), readAt: at("read_at"), createdAt: now("created_at"),
});
export const activity = s.table("activity", {
  id: id(), storeId: uuid("store_id").notNull(), actorId: uuid("actor_id"), action: varchar("action", { length: 64 }).notNull(), targetId: varchar("target_id", { length: 64 }), meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}), createdAt: now("created_at"),
});
export const settings = s.table("settings", { key: varchar("key", { length: 48 }).primaryKey(), value: jsonb("value").$type<Record<string, unknown>>().notNull(), updatedBy: uuid("updated_by"), updatedAt: at("updated_at").notNull().defaultNow() });

export const rates = s.table("shipping_rates", {
  id: id(), storeId: uuid("store_id").notNull(), name: varchar("name", { length: 80 }).notNull(), countries: text("countries").array().notNull().default([]),
  priceMinor: bigint("price_minor", { mode: "number" }).notNull(), freeOverMinor: bigint("free_over_minor", { mode: "number" }),
  minDays: smallint("min_days"), maxDays: smallint("max_days"), active: boolean("active").notNull().default(true), createdAt: now("created_at"),
  kind: varchar("kind", { length: 8 }).$type<RateKind>().notNull().default("home"), zones: integer("zones").array().notNull().default([]),
});
export const cartItems = s.table("cart_items", { userId: uuid("user_id").notNull(), storeId: uuid("store_id").notNull(), variantId: uuid("variant_id").notNull(), qty: integer("qty").notNull(), createdAt: now("created_at") });
export type OrderAddress = { recipient: string; phone: string; country: string; region: string | null; city: string; postalCode: string | null; line1: string; line2: string | null; /** غائبة في الطلبات الأقدم */ commune?: number | null };
export const orders = s.table("orders", {
  id: id(), number: varchar("number", { length: 12 }).notNull(), checkoutId: uuid("checkout_id").notNull(), /** null: اشترى بلا حساب، وguestKey بصمة مفتاحه */ userId: uuid("user_id"), guestKey: char("guest_key", { length: 64 }), storeId: uuid("store_id").notNull(),
  storeName: varchar("store_name", { length: 80 }).notNull(), status: varchar("status", { length: 12 }).$type<OrderStatus>().notNull().default("placed"),
  paymentMethod: varchar("payment_method", { length: 12 }).$type<PaymentMethod>().notNull().default("cod"), paymentStatus: varchar("payment_status", { length: 12 }).$type<"unpaid" | "paid" | "refunded">().notNull().default("unpaid"),
  currency: char("currency", { length: 3 }).notNull(), subtotalMinor: bigint("subtotal_minor", { mode: "number" }).notNull(), shippingMinor: bigint("shipping_minor", { mode: "number" }).notNull(), totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
  discountMinor: bigint("discount_minor", { mode: "number" }).notNull().default(0), couponId: uuid("coupon_id"), couponCode: varchar("coupon_code", { length: 24 }),
  shipping: jsonb("shipping").$type<{ name: string; kind?: RateKind; minDays: number | null; maxDays: number | null }>().notNull(), address: jsonb("address").$type<OrderAddress | Record<string, never>>().notNull(),
  note: varchar("note", { length: 500 }), tracking: jsonb("tracking").$type<{ carrier: string; number: string; url: string | null }>(), searchText: text("search_text").notNull().default(""), createdAt: now("created_at"), updatedAt: now("updated_at"),
});
export const orderItems = s.table("order_items", {
  id: id(), storeId: uuid("store_id").notNull(), orderId: uuid("order_id").notNull(), productId: uuid("product_id").notNull(), variantId: uuid("variant_id").notNull(),
  title: jsonb("title").$type<I18n>().notNull(), options: jsonb("options").$type<Record<string, string>>().notNull().default({}), sku: varchar("sku", { length: 64 }), mediaId: uuid("media_id"),
  priceMinor: bigint("price_minor", { mode: "number" }).notNull(), qty: integer("qty").notNull(), stockTaken: boolean("stock_taken").notNull(), position: smallint("position").notNull().default(0),
});
export const orderEvents = s.table("order_events", {
  id: id(), storeId: uuid("store_id").notNull(), orderId: uuid("order_id").notNull(), type: varchar("type", { length: 12 }).$type<OrderStatus | "paid" | "refunded">().notNull(),
  by: varchar("by", { length: 8 }).$type<"customer" | "seller" | "system">().notNull(), actorId: uuid("actor_id"), note: varchar("note", { length: 500 }), createdAt: now("created_at"),
});
export const cases = s.table("cases", {
  id: id(), kind: varchar("kind", { length: 8 }).$type<"report" | "appeal">().notNull(), userId: uuid("user_id").notNull(), storeId: uuid("store_id").notNull(), productId: uuid("product_id"), orderId: uuid("order_id"),
  reason: varchar("reason", { length: 16 }).$type<"counterfeit" | "prohibited" | "misleading" | "order_problem" | "other" | "appeal">().notNull(), details: varchar("details", { length: 1000 }).notNull(),
  status: varchar("status", { length: 8 }).$type<"open" | "accepted" | "rejected">().notNull().default("open"), reply: varchar("reply", { length: 500 }), createdAt: now("created_at"), resolvedAt: at("resolved_at"),
});

type By = "customer" | "seller";
export const chats = s.table("chats", {
  id: id(), storeId: uuid("store_id").notNull(), userId: uuid("user_id").notNull(), lastText: varchar("last_text", { length: 160 }).notNull().default(""), lastBy: varchar("last_by", { length: 8 }).$type<By>().notNull().default("customer"), lastAt: now("last_at"),
  customerReadAt: at("customer_read_at"), sellerReadAt: at("seller_read_at"), blocked: boolean("blocked").notNull().default(false), createdAt: now("created_at"),
});
export const chatMessages = s.table("chat_messages", {
  id: id(), storeId: uuid("store_id").notNull(), chatId: uuid("chat_id").notNull(), by: varchar("by", { length: 8 }).$type<By>().notNull(), actorId: uuid("actor_id"), body: varchar("body", { length: 2000 }).notNull(), productId: uuid("product_id"), createdAt: now("created_at"),
});

export const connections = s.table("connections", {
  storeId: uuid("store_id").notNull(), provider: varchar("provider", { length: 12 }).$type<ProviderId>().notNull(), secret: text("secret").notNull(), hint: varchar("hint", { length: 8 }).notNull(),
  live: boolean("live").notNull().default(true), active: boolean("active").notNull().default(true), wilaya: smallint("wilaya"), createdAt: now("created_at"), updatedAt: now("updated_at"),
});
export const payments = s.table("payments", {
  id: id(), storeId: uuid("store_id").notNull(), orderId: uuid("order_id").notNull(), provider: varchar("provider", { length: 12 }).$type<"chargily">().notNull().default("chargily"), ref: varchar("ref", { length: 80 }), url: text("url"),
  amountMinor: bigint("amount_minor", { mode: "number" }).notNull(), currency: char("currency", { length: 3 }).notNull(), live: boolean("live").notNull(),
  status: varchar("status", { length: 8 }).$type<"pending" | "paid" | "failed">().notNull().default("pending"), createdAt: now("created_at"), checkedAt: now("checked_at"),
});
export const parcels = s.table("parcels", {
  orderId: uuid("order_id").primaryKey(), storeId: uuid("store_id").notNull(), provider: varchar("provider", { length: 12 }).$type<CarrierId>().notNull(),
  status: varchar("status", { length: 8 }).$type<"sending" | "created" | "unknown">().notNull().default("sending"), tracking: varchar("tracking", { length: 80 }), label: text("label"), state: varchar("state", { length: 120 }), createdAt: now("created_at"), checkedAt: now("checked_at"),
});

export const reviews = s.table("reviews", {
  id: id(), storeId: uuid("store_id").notNull(), productId: uuid("product_id"), orderId: uuid("order_id").notNull(), userId: uuid("user_id").notNull(), rating: smallint("rating").notNull(), body: varchar("body", { length: 1000 }),
  reply: varchar("reply", { length: 1000 }), repliedAt: at("replied_at"), hidden: boolean("hidden").notNull().default(false), hiddenReason: varchar("hidden_reason", { length: 500 }), createdAt: now("created_at"), updatedAt: now("updated_at"),
});
export const coupons = s.table("coupons", {
  id: id(), storeId: uuid("store_id").notNull(), code: varchar("code", { length: 24 }).notNull(), percent: smallint("percent"), amountMinor: bigint("amount_minor", { mode: "number" }), minMinor: bigint("min_minor", { mode: "number" }).notNull().default(0),
  maxUses: integer("max_uses"), used: integer("used").notNull().default(0), endsAt: at("ends_at"), active: boolean("active").notNull().default(true), createdAt: now("created_at"),
});
export const favorites = s.table("favorites", { userId: uuid("user_id").notNull(), productId: uuid("product_id").notNull(), createdAt: now("created_at") });
export const pushTokens = s.table("push_tokens", { token: varchar("token", { length: 512 }).primaryKey(), userId: uuid("user_id").notNull(), locale: varchar("locale", { length: 8 }).$type<"ar" | "en" | "fr">().notNull().default("ar"), createdAt: now("created_at") });

export const plans = s.table("plans", {
  id: id(), name: jsonb("name").$type<I18n>().notNull(), trial: boolean("trial").notNull().default(false), days: smallint("days").notNull().default(30), priceMinor: bigint("price_minor", { mode: "number" }), currency: char("currency", { length: 3 }).notNull().default("DZD"),
  maxProducts: integer("max_products").notNull(), maxMembers: smallint("max_members").notNull(), coupons: boolean("coupons").notNull().default(false), onlinePay: boolean("online_pay").notNull().default(false), carriers: boolean("carriers").notNull().default(false), stats: boolean("stats").notNull().default(false),
  active: boolean("active").notNull().default(true), sort: smallint("sort").notNull().default(0), updatedAt: now("updated_at"),
});
export const planRequests = s.table("plan_requests", {
  id: id(), storeId: uuid("store_id").notNull(), planId: uuid("plan_id").notNull(), months: smallint("months").notNull(), amountMinor: bigint("amount_minor", { mode: "number" }).notNull(), currency: char("currency", { length: 3 }).notNull(), reference: varchar("reference", { length: 80 }).notNull(),
  status: varchar("status", { length: 8 }).$type<"pending" | "approved" | "rejected">().notNull().default("pending"), reply: varchar("reply", { length: 500 }), createdBy: uuid("created_by"), createdAt: now("created_at"), decidedAt: at("decided_at"),
});
export const nudges = s.table("nudges", { key: varchar("key", { length: 120 }).primaryKey(), createdAt: now("created_at") });
