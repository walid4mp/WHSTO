import { sql } from "drizzle-orm";
import type { Tx } from "../db/index.js";

/** خدمات أخرى تشترك في حساب WHSTO وقد تعترض على حذفه ما دامت تعمل */
type Check = (tx: Tx, userId: string) => Promise<void>;
const checks = new Map<string, Check>();
export const onAccountDelete = (name: string, check: Check) => { checks.set(name, check); };
export async function checkAccountDelete(tx: Tx, userId: string) { for (const c of checks.values()) await c(tx, userId); }

/** المحو يتبع وجود البيانات لا تشغيل الخدمة: متجر فُعّل ثم عُطّل ما زالت عناوين زبائنه محفوظة */
export async function eraseAccountData(tx: Tx, userId: string) {
  const [r] = (await tx.execute(sql`SELECT to_regclass('store.orders') IS NOT NULL AS store`)).rows as Array<{ store: boolean }>;
  if (r.store) await (await import("../store/account.js")).eraseStoreAccount(tx, userId);
}
