import type { FastifyBaseLogger } from "fastify";
import { and, asc, count, desc, eq, lt, sql } from "drizzle-orm";
import type { Tx } from "../db/index.js";
import { config } from "../config.js";
import { decrypt } from "../lib/crypto.js";
import { AppError, conflict, notFound } from "../lib/errors.js";
import { enterStore, log, notifyStoreUser, withStoreSystem, withSystem, withUser } from "./context.js";
import { Chargily, ProviderError, type Checkout, type Cred } from "./providers.js";
import { move, notifyTeam } from "./orders.js";
import { hasFeature } from "./plans.js";
import * as T from "./schema.js";

/**
 * الدفع الإلكتروني إلى حساب البائع لدى Chargily. WHSTO لا يقبض ولا يحوّل: يفتح صفحة الدفع، ثم يسأل المزود هل دُفعت.
 * مصدر الحقيقة سؤال المزود بمفتاح البائع. الإشعار (webhook) وعودة الزبون يحرّكان السؤال فقط ولا يُصدَّقان وحدهما.
 */
const C = T.connections, PAY = T.payments, O = T.orders;
export type Payment = typeof PAY.$inferSelect;
export const credOf = (c: { secret: string }): Cred => JSON.parse(decrypt(c.secret)) as Cred;
export const connection = async (tx: Tx, storeId: string, provider: typeof C.$inferSelect.provider) => (await tx.select().from(C).where(and(eq(C.storeId, storeId), eq(C.provider, provider))))[0];
export const providerFailed = (e: unknown): never => {
  if (!(e instanceof ProviderError)) throw e;
  throw new AppError(502, e.kind === "auth" ? "provider_key_rejected" : e.kind === "refused" ? "provider_refused" : "provider_unreachable", undefined, e.message ? { message: e.message } : undefined);
};

/** هل يقبل المتجر الدفع الإلكتروني من هذا الزبون؟ (داخل سياق المتجر) الحساب التجريبي لفريق المتجر وحده، كي لا يُشحن طلب لم يُدفع حقاً */
export async function onlineFor(tx: Tx, store: { id: string; currency: string }, userId: string): Promise<"live" | "test" | null> {
  if (store.currency !== "DZD") return null;
  const c = await connection(tx, store.id, "chargily");
  if (!c?.active || !await hasFeature(tx, store.id, "onlinePay")) return null;
  if (c.live) return "live";
  return (await tx.select({ id: T.members.userId }).from(T.members).where(and(eq(T.members.storeId, store.id), eq(T.members.userId, userId), eq(T.members.status, "active")))).length ? "test" : null;
}
/** داخل سياق المتجر: محاولات قد تُدفع بالمفتاح الحالي، فلا يُحذف ولا يُبدَّل قبل أن تنتهي */
export const hasPending = async (tx: Tx, storeId: string) => (await tx.select({ n: count() }).from(PAY).where(and(eq(PAY.storeId, storeId), eq(PAY.status, "pending"))))[0].n > 0;

/** يطبّق جواب المزود على الدفعة والطلب. آمن للتكرار والتزامن: كل شيء تحت قفل الطلب */
async function settle(p: Payment, c: Checkout, warn?: FastifyBaseLogger) {
  if (c.id !== p.ref || c.live !== p.live || c.currency !== p.currency || c.amount * 100 !== p.amountMinor || (c.orderId !== null && c.orderId !== p.orderId)) {
    warn?.error({ paymentId: p.id }, "store: payment does not match the provider's checkout — left unpaid");
    throw new ProviderError("unknown");
  }
  await withStoreSystem(p.storeId, async (s) => {
    const [o] = await s.tx.select().from(O).where(eq(O.id, p.orderId)).for("update");
    const [now] = await s.tx.select().from(PAY).where(eq(PAY.id, p.id)).for("update");
    if (!o || now.status === "paid" || (now.status === "failed" && c.status !== "paid")) return;
    await s.tx.update(PAY).set({ status: c.status, checkedAt: new Date() }).where(eq(PAY.id, p.id));
    if (c.status !== "paid") return;
    if (o.paymentStatus !== "unpaid") { warn?.error({ paymentId: p.id }, "store: order paid twice — seller must refund"); await log(s, o.storeId, "payment.duplicate", o.id, { number: o.number }); await notifyTeam(s, o, "refund_due"); return; }
    await s.tx.update(O).set({ paymentStatus: "paid", updatedAt: new Date() }).where(eq(O.id, o.id));
    await s.tx.insert(T.orderEvents).values({ storeId: o.storeId, orderId: o.id, type: "paid", by: "system" });
    // دُفع بعد الإلغاء: على البائع رد المبلغ
    await notifyTeam(s, o, o.status === "cancelled" ? "refund_due" : "order_paid");
    await notifyStoreUser(s, { userId: o.userId, storeId: o.storeId, type: "order_update", data: { orderId: o.id, number: o.number, storeName: o.storeName, status: "paid_online" } });
  });
}
/** يسأل المزود عن دفعة. close: يغلق صفحتها إن لم تُدفع */
export async function refreshPayment(p: Payment, close = false, warn?: FastifyBaseLogger): Promise<Checkout["status"]> {
  if (!p.ref) { await withStoreSystem(p.storeId, ({ tx }) => tx.update(PAY).set({ status: "failed" }).where(and(eq(PAY.id, p.id), eq(PAY.status, "pending"), sql`${PAY.ref} IS NULL`))); return "failed"; }
  const conn = await withStoreSystem(p.storeId, ({ tx }) => connection(tx, p.storeId, p.provider));
  if (!conn) throw new ProviderError("auth");
  const { key } = credOf(conn);
  let c = await Chargily.get(key, p.ref);
  // الإغلاق قد يسبقه دفع في اللحظة نفسها: نصدّق ما يعيده المزود بعده
  if (close && c.status === "pending") { await Chargily.expire(key, p.ref).catch((e: ProviderError) => { if (e.kind !== "refused") throw e; }); c = await Chargily.get(key, p.ref); }
  await settle(p, c, warn);
  return c.status;
}
const lastOpen = async (tx: Tx, orderId: string) => (await tx.select().from(PAY).where(and(eq(PAY.orderId, orderId), eq(PAY.status, "pending"))).orderBy(desc(PAY.createdAt)).limit(1))[0];

export async function openPayment(userId: string, orderId: string, locale: string, warn: FastifyBaseLogger): Promise<{ url: string | null }> {
  const mine = (tx: Tx) => tx.select().from(O).where(and(eq(O.id, orderId), eq(O.userId, userId)));
  const open = await withUser(userId, async ({ tx }) => { const [o] = await mine(tx); if (!o) throw notFound("order_not_found"); return lastOpen(tx, o.id); });
  if (open && !open.ref && Date.now() - open.createdAt.getTime() < 60_000) throw conflict("payment_opening"); // نقرة ثانية قبل أن ترد الأولى
  if (open) {
    const status = await refreshPayment(open, false, warn).catch(providerFailed);
    if (status === "paid") return { url: null };
    if (status === "pending") return { url: open.url };
  }
  const x = await withUser(userId, async ({ tx }) => {
    const [o] = await mine(tx);
    await enterStore(tx, o.storeId);
    const [s] = await tx.select().from(T.stores).where(eq(T.stores.id, o.storeId)).for("share"), [now] = await tx.select().from(O).where(eq(O.id, o.id)).for("update");
    if (now.paymentStatus === "paid") return null;
    if (now.paymentMethod !== "online" || now.status !== "placed") throw conflict("order_status_changed", undefined, { status: now.status });
    const conn = await connection(tx, s.id, "chargily");
    if (s.moderation === "suspended" || s.status === "closed" || !conn || !await onlineFor(tx, s, userId)) throw conflict("online_payment_off");
    const [p] = await tx.insert(PAY).values({ storeId: s.id, orderId: o.id, amountMinor: o.totalMinor, currency: o.currency, live: conn.live }).onConflictDoNothing().returning();
    if (!p) throw conflict("payment_opening");
    return { p, o, key: credOf(conn).key };
  });
  if (!x) return { url: null };
  const back = `${config.STORE_WEB_URL.replace(/\/$/, "")}/orders/${orderId}?paid=1`, set = (v: Partial<Payment>) => withStoreSystem(x.o.storeId, ({ tx }) => tx.update(PAY).set(v).where(eq(PAY.id, x.p.id)));
  try {
    const c = await Chargily.create(x.key, { amount: x.o.totalMinor / 100, orderId, number: x.o.number, back, webhook: `${config.PUBLIC_API_URL.replace(/\/$/, "")}/v1/store/webhooks/chargily/${x.o.storeId}`, locale });
    if (!c.url || c.live !== x.p.live || c.amount * 100 !== x.o.totalMinor) throw new ProviderError("unknown");
    await set({ ref: c.id, url: c.url });
    return { url: c.url };
  } catch (e) { await set({ status: "failed" }).catch(() => {}); return providerFailed(e); } // لم يصل الزبون رابط، فلا يمكن أن يدفع
}
/** بعد عودة الزبون من صفحة الدفع */
export async function checkPayment(userId: string, orderId: string, warn: FastifyBaseLogger) {
  const p = await withUser(userId, async ({ tx }) => { const [o] = await tx.select().from(O).where(and(eq(O.id, orderId), eq(O.userId, userId))); if (!o) throw notFound("order_not_found"); return lastOpen(tx, o.id); });
  if (p?.ref) await refreshPayment(p, false, warn).catch(providerFailed);
}
/** بعد إلغاء طلب: لا تبقى صفحة دفعه مفتوحة. الفشل يعالجه sweepPayments */
export async function closePayment(storeId: string, orderId: string, warn?: FastifyBaseLogger) {
  const p = await withStoreSystem(storeId, ({ tx }) => lastOpen(tx, orderId));
  if (p) await refreshPayment(p, true, warn).catch(() => {});
}
/** إشعار المزود: توقيع بمفتاح البائع، ثم سؤال المزود نفسه */
export async function webhook(storeId: string, raw: Buffer | undefined, signature: unknown, body: unknown, warn: FastifyBaseLogger) {
  const conn = await withStoreSystem(storeId, ({ tx }) => connection(tx, storeId, "chargily"));
  if (!conn || !raw || !Chargily.signed(credOf(conn).key, raw, signature)) throw new AppError(403, "bad_signature");
  const ref = (body as { data?: { id?: unknown } } | null)?.data?.id;
  if (typeof ref !== "string") return;
  const [p] = await withStoreSystem(storeId, ({ tx }) => tx.select().from(PAY).where(and(eq(PAY.storeId, storeId), eq(PAY.ref, ref))));
  if (p && p.status !== "paid") await refreshPayment(p, false, warn).catch(providerFailed); // غير 2xx: يعيد المزود الإرسال
}

const MIN = 60_000;
/** يلتقط ما فات من الإشعارات، ويغلق صفحات الدفع المتروكة 3 ساعات، ثم يلغي طلباتها فيعود المخزون */
export async function sweepPayments(warn?: FastifyBaseLogger, now = Date.now()) {
  const due = await withSystem(({ tx }) => tx.select({ p: PAY, status: O.status }).from(PAY).innerJoin(O, eq(O.id, PAY.orderId)).where(and(eq(PAY.status, "pending"), lt(PAY.checkedAt, new Date(now - 5 * MIN)))).orderBy(asc(PAY.checkedAt)).limit(20));
  for (const { p, status } of due) {
    const age = now - p.createdAt.getTime();
    try { await refreshPayment(p, status !== "placed" || age > 180 * MIN, warn); } catch (e) {
      if (!(e instanceof ProviderError)) warn?.error({ err: e, paymentId: p.id }, "store: payment check failed");
      // بلا جواب يومين (مفتاح أُلغي لدى المزود): لا يبقى المخزون محجوزاً إلى الأبد
      if (age > 2880 * MIN) warn?.error({ paymentId: p.id }, "store: payment given up without an answer");
      await withStoreSystem(p.storeId, ({ tx }) => tx.update(PAY).set({ checkedAt: new Date(now), ...(age > 2880 * MIN ? { status: "failed" as const } : {}) }).where(and(eq(PAY.id, p.id), eq(PAY.status, "pending"))));
      continue;
    }
    await withStoreSystem(p.storeId, ({ tx }) => tx.update(PAY).set({ checkedAt: new Date(now) }).where(and(eq(PAY.id, p.id), eq(PAY.status, "pending"))));
  }
  const old = await withSystem(({ tx }) => tx.select({ id: O.id, storeId: O.storeId }).from(O).where(and(eq(O.paymentMethod, "online"), eq(O.paymentStatus, "unpaid"), eq(O.status, "placed"), lt(O.createdAt, new Date(now - 180 * MIN)))).orderBy(asc(O.createdAt)).limit(50));
  let n = 0;
  for (const x of old) await withStoreSystem(x.storeId, async (s) => {
    const [o] = await s.tx.select().from(O).where(eq(O.id, x.id)).for("update");
    if (o.status !== "placed" || o.paymentStatus !== "unpaid") return;
    // محاولة ما زالت مفتوحة أو حديثة: قد يكون الزبون يدفع الآن
    if ((await s.tx.select({ id: PAY.id }).from(PAY).where(and(eq(PAY.orderId, o.id), eq(PAY.status, "pending")))).length) return;
    await move(s, o, "cancelled", "system");
    await notifyStoreUser(s, { userId: o.userId, storeId: o.storeId, type: "order_update", data: { orderId: o.id, number: o.number, storeName: o.storeName, status: "unpaid" } });
    n++;
  });
  return n;
}
