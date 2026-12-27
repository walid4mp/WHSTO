import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { onAccountDelete } from "../lib/account-hooks.js";
import { withoutContext } from "./context.js";
import { pendingMigrations } from "./migrate.js";
import { checkStoreAccount } from "./account.js";
import publicRoutes from "./routes/public.js";
import previewRoutes from "./routes/preview.js";
import shopperRoutes from "./routes/shopper.js";
import merchantRoutes from "./routes/merchant.js";
import catalogRoutes from "./routes/catalog.js";
import orderRoutes from "./routes/orders.js";
import chatRoutes from "./routes/chat.js";
import connectRoutes from "./routes/connect.js";
import { sweepPayments } from "./payments.js";
import { config } from "../config.js";
import reviewRoutes from "./routes/reviews.js";
import couponRoutes from "./routes/coupons.js";
import adminRoutes from "./routes/admin.js";

/** WHSTO STORE داخل خادم WHSTO. يُحمَّل فقط مع STORE_ENABLED=true، ولا يُسجّل شيئاً إن لم تُطبَّق هجراته */
export async function storeModule(app: FastifyInstance) {
  const pending = await pendingMigrations();
  if (pending.length) { app.log.error({ pending }, "store: disabled — run store:migrate up"); return; }

  // عزل المتاجر يعتمد على RLS، ودور superuser أو BYPASSRLS يتجاوزه بصمت
  const bypass = await withoutContext(async (tx) => {
    return ((await tx.execute(sql`SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`)).rows as Array<{ bypass: boolean }>)[0]?.bypass;
  }).catch(() => true);
  if (bypass !== false) { app.log.error("store: disabled — database role bypasses row level security"); return; }

  onAccountDelete("store", checkStoreAccount);
  for (const r of [publicRoutes, previewRoutes, shopperRoutes, merchantRoutes, catalogRoutes, orderRoutes, chatRoutes, connectRoutes, reviewRoutes, couponRoutes, adminRoutes]) await app.register(r);
  if (config.NODE_ENV === "test") return;
  // دورة واحدة في كل خادم. تكرارها بين الخوادم آمن: كل تغيير تحت قفل الطلب
  let busy = false;
  const t = setInterval(() => { if (busy) return; busy = true; void sweepPayments(app.log).catch((err) => app.log.error({ err }, "store: payment sweep failed")).finally(() => { busy = false; }); }, 60_000);
  t.unref();
  app.addHook("onClose", async () => clearInterval(t));
}
