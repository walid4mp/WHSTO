import type { FastifyInstance } from "fastify";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { conflict } from "../lib/errors.js";
import { onAccountDelete } from "../lib/account-hooks.js";
import { db, type Tx } from "../db/index.js";
import { pendingMigrations } from "./migrate.js";
import { enterStore } from "./context.js";
import * as T from "./schema.js";
import publicRoutes from "./routes/public.js";
import previewRoutes from "./routes/preview.js";
import shopperRoutes from "./routes/shopper.js";
import merchantRoutes from "./routes/merchant.js";
import catalogRoutes from "./routes/catalog.js";
import orderRoutes from "./routes/orders.js";
import adminRoutes from "./routes/admin.js";

const asUser = (tx: Tx, id: string) => tx.execute(sql`SELECT set_config('store.user_id', ${id}, true), set_config('store.store_id', '', true), set_config('store.platform', '', true)`);

/** WHSTO STORE داخل خادم WHSTO. يُحمَّل فقط مع STORE_ENABLED=true، ولا يُسجّل شيئاً إن لم تُطبَّق هجراته */
export async function storeModule(app: FastifyInstance) {
  const pending = await pendingMigrations();
  if (pending.length) { app.log.error({ pending }, "store: disabled — run store:migrate up"); return; }

  // عزل المتاجر يعتمد على RLS، ودور superuser أو BYPASSRLS يتجاوزه بصمت
  const [role] = (await db.execute(sql`SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`)).rows as Array<{ bypass: boolean }>;
  if (role?.bypass !== false) { app.log.error("store: disabled — database role bypasses row level security"); return; }

  onAccountDelete("store", {
    // يغلق المالك متاجره أولاً: لا يبقى متجر منشور بلا صاحب
    async check(tx, userId) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`store:create:${userId}`}, 0))`);
      await asUser(tx, userId);
      const open = await tx.select({ slug: T.stores.slug }).from(T.members).innerJoin(T.stores, eq(T.stores.id, T.members.storeId))
        .where(and(eq(T.members.userId, userId), eq(T.members.role, "owner"), ne(T.stores.status, "closed")));
      if (open.length) throw conflict("close_stores_first", undefined, { stores: open.map((s) => s.slug) });
      // طلب قائم يحتاج عنوانه: يلغيه الزبون قبل الشحن أو يؤكد استلامه بعده
      if ((await tx.select({ id: T.orders.id }).from(T.orders).where(and(eq(T.orders.userId, userId), inArray(T.orders.status, ["placed", "confirmed", "shipped"]))).limit(1)).length) throw conflict("finish_orders_first");
    },
    async erase(tx, userId) {
      await asUser(tx, userId);
      await tx.delete(T.customers).where(eq(T.customers.userId, userId)); // والعناوين والسلة معها
      // الطلبات تبقى للبائع سجلاً بلا اسم ولا عنوان
      await tx.update(T.orders).set({ address: {}, note: null, searchText: sql`lower(${T.orders.number})` }).where(eq(T.orders.userId, userId));
      await tx.delete(T.cases).where(eq(T.cases.userId, userId));
      await tx.delete(T.notifications).where(eq(T.notifications.userId, userId));
      await tx.delete(T.members).where(and(eq(T.members.userId, userId), ne(T.members.role, "owner")));
      // المتاجر المغلقة تبقى للسجل بلا بيانات تواصل شخصية
      for (const o of await tx.select({ id: T.members.storeId }).from(T.members).where(eq(T.members.userId, userId))) {
        await enterStore(tx, o.id);
        await tx.update(T.stores).set({ contactEmail: null, contactPhone: null }).where(eq(T.stores.id, o.id));
        await asUser(tx, userId);
      }
    },
  });
  for (const r of [publicRoutes, previewRoutes, shopperRoutes, merchantRoutes, catalogRoutes, orderRoutes, adminRoutes]) await app.register(r);
}
