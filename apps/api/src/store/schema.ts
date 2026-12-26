/** جداول المتجر كما في drizzle-store/*.sql. الـ SQL هو المرجع (السياسات والمشغّلات)، واختبار يقارن الأعمدة بالقاعدة. */
import { boolean, char, integer, bigint, jsonb, pgSchema, smallint, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { StoreRole } from "@whsto/store-api";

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
  createdAt: now("created_at"), updatedAt: now("updated_at"),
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
  reason: varchar("reason", { length: 12 }).$type<"initial" | "restock" | "correction" | "damage" | "return">().notNull(), note: varchar("note", { length: 300 }), actorId: uuid("actor_id"), createdAt: now("created_at"),
});
export const customers = s.table("customers", {
  userId: uuid("user_id").primaryKey(), country: char("country", { length: 2 }), currency: char("currency", { length: 3 }), marketingOptIn: boolean("marketing_opt_in").notNull().default(false), createdAt: now("created_at"),
});
export const addresses = s.table("addresses", {
  id: id(), userId: uuid("user_id").notNull(), label: varchar("label", { length: 40 }), recipient: varchar("recipient", { length: 100 }).notNull(), phone: varchar("phone", { length: 20 }).notNull(),
  country: char("country", { length: 2 }).notNull(), region: varchar("region", { length: 100 }), city: varchar("city", { length: 100 }).notNull(), postalCode: varchar("postal_code", { length: 20 }),
  line1: varchar("line1", { length: 200 }).notNull(), line2: varchar("line2", { length: 200 }), isDefault: boolean("is_default").notNull().default(false), createdAt: now("created_at"),
});
export const notifications = s.table("notifications", {
  id: id(), userId: uuid("user_id").notNull(), storeId: uuid("store_id"), type: varchar("type", { length: 48 }).notNull(), data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}), readAt: at("read_at"), createdAt: now("created_at"),
});
export const activity = s.table("activity", {
  id: id(), storeId: uuid("store_id").notNull(), actorId: uuid("actor_id"), action: varchar("action", { length: 64 }).notNull(), targetId: varchar("target_id", { length: 64 }), meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}), createdAt: now("created_at"),
});
export const settings = s.table("settings", { key: varchar("key", { length: 48 }).primaryKey(), value: jsonb("value").$type<Record<string, unknown>>().notNull(), updatedBy: uuid("updated_by"), updatedAt: at("updated_at").notNull().defaultNow() });
