import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { onAccountDelete } from "../lib/account-hooks.js";
import { db } from "../db/index.js";
import { pendingMigrations } from "./migrate.js";
import { checkStoreAccount } from "./account.js";
import publicRoutes from "./routes/public.js";
import previewRoutes from "./routes/preview.js";
import shopperRoutes from "./routes/shopper.js";
import merchantRoutes from "./routes/merchant.js";
import catalogRoutes from "./routes/catalog.js";
import orderRoutes from "./routes/orders.js";
import adminRoutes from "./routes/admin.js";

/** WHSTO STORE داخل خادم WHSTO. يُحمَّل فقط مع STORE_ENABLED=true، ولا يُسجّل شيئاً إن لم تُطبَّق هجراته */
export async function storeModule(app: FastifyInstance) {
  const pending = await pendingMigrations();
  if (pending.length) { app.log.error({ pending }, "store: disabled — run store:migrate up"); return; }

  // عزل المتاجر يعتمد على RLS، ودور superuser أو BYPASSRLS يتجاوزه بصمت
  const [role] = (await db.execute(sql`SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`)).rows as Array<{ bypass: boolean }>;
  if (role?.bypass !== false) { app.log.error("store: disabled — database role bypasses row level security"); return; }

  onAccountDelete("store", checkStoreAccount);
  for (const r of [publicRoutes, previewRoutes, shopperRoutes, merchantRoutes, catalogRoutes, orderRoutes, adminRoutes]) await app.register(r);
}
