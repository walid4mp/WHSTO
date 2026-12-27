import { and, eq, sql } from "drizzle-orm";
import { can, type StorePermission, type StoreRole } from "@whsto/store-api";
import { db, type Tx } from "../db/index.js";
import { conflict, forbidden, notFound } from "../lib/errors.js";
import { emitToUser } from "../lib/realtime.js";
import { pushToPhone } from "./push.js";
import * as T from "./schema.js";

/**
 * الطريق الوحيد إلى جداول المتجر. كل دالة تفتح معاملة وتضبط سياقها، وسياسات القاعدة تخفي ما عداه.
 * - withPublic: زائر، المنشور فقط    - withUser: بيانات المستخدم نفسه
 * - withStore: متجر واحد بعد فحص العضوية والصلاحية    - withPlatform: لوحة الإدارة (بعد requirePermission)
 */
export type Scope = { tx: Tx; userId: string | null; after: Array<() => void> };
/**
 * دور القاعدة الذي يخضع للعزل. على Neon يتصل الخادم بدور يملك BYPASSRLS فيتجاوز السياسات، لذا تنتقل المعاملة إلى دور
 * مقيّد حتى نهايتها. إن كان دور الاتصال خاضعاً أصلاً فلا تغيير، وإن غاب الدور المقيّد فشلت المعاملة بدل أن تعمل بلا عزل.
 */
export const STORE_ROLE = "whsto_store";
export const enterRole = (tx: Tx) => tx.execute(sql`SELECT set_config('role', ${STORE_ROLE}, true) FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)`);
/** للمعاملات المشتركة مع WHSTO: يعيد دور الاتصال بعد انتهاء عمل المتجر */
export const leaveRole = (tx: Tx) => tx.execute(sql`SELECT set_config('role', 'none', true)`);
/** بلا أي سياق: يُثبت أن السياسات تخفي كل شيء */
export const withoutContext = <R>(fn: (tx: Tx) => Promise<R>) => db.transaction(async (tx) => { await enterRole(tx); return fn(tx); });
async function run<R>(ctx: { user?: string; guest?: string; platform?: boolean; system?: boolean }, fn: (s: Scope) => Promise<R>): Promise<R> {
  const after: Array<() => void> = [];
  const r = await db.transaction(async (tx) => {
    await enterRole(tx);
    await tx.execute(sql`SELECT set_config('store.user_id', ${ctx.user ?? ""}, true), set_config('store.store_id', '', true), set_config('store.platform', ${ctx.platform ? "on" : ""}, true), set_config('store.guest_key', ${ctx.guest ?? ""}, true), set_config('store.system', ${ctx.system ? "on" : ""}, true)`);
    return fn({ tx, userId: ctx.user ?? null, after });
  });
  for (const f of after) f(); // بعد الحفظ فقط: لا إشعار لحظي لعملية أُلغيت
  return r;
}
export const withPublic = <R>(fn: (s: Scope) => Promise<R>) => run({}, fn);
export const withUser = <R>(user: string, fn: (s: Scope) => Promise<R>) => run({ user }, fn);
/** زبون بلا حساب: يرى طلبات مفتاحه وحدها. guest بصمة المفتاح لا المفتاح نفسه */
export const withGuest = <R>(guest: string, fn: (s: Scope) => Promise<R>) => run({ guest }, fn);
export const asGuest = (tx: Tx, guest: string) => tx.execute(sql`SELECT set_config('store.guest_key', ${guest}, true), set_config('store.store_id', '', true)`);
export const withPlatform = <R>(user: string, fn: (s: Scope) => Promise<R>) => run({ user, platform: true }, fn);

/** عمل النظام في متجر واحد بلا مستخدم (تأكيد دفعة من المزود) */
export const withStoreSystem = <R>(storeId: string, fn: (s: Scope) => Promise<R>) => run({}, async (s) => { await enterStore(s.tx, storeId); return fn(s); });
/** قراءة النظام عبر المتاجر (المهام الدورية) */
export const withSystem = <R>(fn: (s: Scope) => Promise<R>) => run({ platform: true, system: true }, fn);

export type StoreScope = Scope & { store: typeof T.stores.$inferSelect; role: StoreRole; userId: string };
export const enterStore = (tx: Tx, storeId: string) => tx.execute(sql`SELECT set_config('store.store_id', ${storeId}, true)`);

export function withStore<R>(user: string, storeId: string, perm: StorePermission, fn: (s: StoreScope) => Promise<R>) {
  return withUser(user, async (s) => {
    const [m] = await s.tx.select({ role: T.members.role }).from(T.members).where(and(eq(T.members.storeId, storeId), eq(T.members.userId, user), eq(T.members.status, "active")));
    // غير العضو يرى الرد نفسه سواء وُجد المتجر أم لا
    if (!m) throw notFound("store_not_found");
    if (!can(m.role, perm)) throw forbidden("missing_store_permission", perm);
    await enterStore(s.tx, storeId);
    const write = !perm.endsWith(".read");
    // القفل يمنع سباق كتابة مع إيقاف المتجر أو إغلاقه
    const base = s.tx.select().from(T.stores).where(eq(T.stores.id, storeId));
    const [store] = write ? await base.for("update") : await base;
    // قد يكون العضو أُزيل أو تغيّر دوره أثناء انتظار القفل
    if (write) {
      const [now] = await s.tx.select({ role: T.members.role }).from(T.members).where(eq(T.members.userId, user));
      if (!now) throw notFound("store_not_found");
      if (!can(now.role, perm)) throw forbidden("missing_store_permission", perm);
      m.role = now.role;
    }
    // الطلبات القائمة تُنجز أو تُلغى حتى لو أُوقف المتجر، فلا يعلق زبون
    if (perm === "orders.write") return fn({ ...s, store, role: m.role, userId: user });
    if (write && store.moderation === "suspended") throw forbidden("store_suspended");
    if (write && store.status === "closed") throw conflict("store_closed");
    return fn({ ...s, store, role: m.role, userId: user });
  });
}
export const leaveStore = (tx: Tx) => tx.execute(sql`SELECT set_config('store.store_id', '', true)`);
/** خطوة داخل سياق متجر يقررها النظام لا البائع (مثل الموافقة التلقائية) */
export async function asPlatform<R>(tx: Tx, fn: () => Promise<R>) {
  await tx.execute(sql`SELECT set_config('store.platform', 'on', true)`);
  const r = await fn();
  await tx.execute(sql`SELECT set_config('store.platform', '', true)`);
  return r;
}

export async function log(s: Scope, storeId: string, action: string, targetId?: string, meta: Record<string, unknown> = {}) {
  // قرارات الإدارة تظهر للبائع دون هوية المشرف (هويته في سجل تدقيق WHSTO)
  await s.tx.insert(T.activity).values({ storeId, actorId: action.startsWith("platform.") ? null : s.userId, action, targetId, meta });
}
export async function notifyStoreUser(s: Scope, n: { /** null: زبون بلا حساب، لا أحد يُبلَّغ */ userId: string | null; storeId: string; type: string; data?: Record<string, unknown> }) {
  const { userId } = n;
  if (!userId) return;
  await s.tx.insert(T.notifications).values({ ...n, userId, data: n.data ?? {} });
  s.after.push(() => { emitToUser(userId, "store:notification", { type: n.type, storeId: n.storeId }); pushToPhone(userId, n); });
}
