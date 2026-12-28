import { and, eq, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../db/index.js";
import { badRequest, forbidden } from "./errors.js";

const W = schema.wallets, WT = schema.walletTransactions;
type Currency = "coins" | "promo_coins" | "diamonds";
type TxType = (typeof schema.txType.enumValues)[number];
const col = { coins: "coins", promo_coins: "promoCoins", diamonds: "diamonds" } as const;

/**
 * يطبق حركة على المحفظة داخل معاملة قاعدة بيانات:
 * - قفل صف المحفظة (FOR UPDATE) لمنع السباقات
 * - رفض الرصيد السالب (فحص التطبيق + قيد CHECK في قاعدة البيانات)
 * - مفتاح عدم التكرار: إعادة نفس الطلب تعيد الحركة الأصلية دون خصم جديد
 */
/**
 * طلب متزامن بالمفتاح نفسه التزم أولاً بعد أن مرّ فحص التكرار في بداية المعاملة: نرفض المعاملة الحالية كلها
 * (بالرمز 23505 نفسه الذي يُعيد المحاولة عنده المستدعي) بدل تطبيق آثارها الأخرى دون خصم.
 */
export const replayRace = () => Object.assign(new Error("idempotency_race"), { code: "23505" });

export async function applyTx(tx: Tx, o: { userId: string; currency: Currency; amount: number; type: TxType; refType?: string; refId?: string; idempotencyKey?: string; note?: string; allowFrozen?: boolean }) {
  if (!Number.isSafeInteger(o.amount) || o.amount === 0) throw badRequest("invalid_amount");
  if (o.idempotencyKey) {
    const [prev] = await tx.select().from(WT).where(and(eq(WT.userId, o.userId), eq(WT.type, o.type), eq(WT.currency, o.currency), eq(WT.idempotencyKey, o.idempotencyKey)));
    if (prev) return { tx: prev, replay: true };
  }
  await tx.insert(W).values({ userId: o.userId }).onConflictDoNothing();
  const [w] = await tx.select().from(W).where(eq(W.userId, o.userId)).for("update");
  if (w.frozen && o.amount < 0 && !o.allowFrozen) throw forbidden("wallet_frozen");
  const current = w[col[o.currency]];
  const next = current + o.amount;
  if (next < 0) throw badRequest("insufficient_funds");
  await tx.update(W).set({ [col[o.currency]]: next, updatedAt: new Date() }).where(eq(W.userId, o.userId));
  const [row] = await tx.insert(WT).values({
    userId: o.userId, type: o.type, currency: o.currency, amount: o.amount, balanceAfter: next,
    refType: o.refType, refId: o.refId, idempotencyKey: o.idempotencyKey, note: o.note,
  }).returning();
  return { tx: row, replay: false };
}

export async function getWallet(userId: string) {
  await db.insert(W).values({ userId }).onConflictDoNothing();
  const [w] = await db.select().from(W).where(eq(W.userId, userId));
  return w;
}

/** تسجيل دفعة ناجحة وإضافة العملات — آمن ضد التكرار (مفتاح = معرف الدفعة) */
export async function creditPayment(paymentId: string, verifiedRaw: Record<string, unknown>) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.id, paymentId)).for("update");
    if (!p) throw badRequest("payment_not_found");
    if (p.status === "succeeded") return { payment: p, replay: true };
    if (p.status !== "pending") throw badRequest("payment_not_pending");
    const [pkg] = await tx.select().from(schema.rechargePackages).where(eq(schema.rechargePackages.id, p.packageId!));
    const coins = pkg.coins + pkg.bonusCoins;
    await applyTx(tx, { userId: p.userId, currency: "coins", amount: coins, type: "recharge", refType: "payment", refId: p.id, idempotencyKey: `payment:${p.id}`, allowFrozen: true });
    const [u] = await tx.update(schema.payments).set({ status: "succeeded", coinsCredited: coins, verifiedAt: new Date(), raw: verifiedRaw }).where(eq(schema.payments.id, p.id)).returning();
    return { payment: u, replay: false };
  });
}

/** استرداد: خصم العملات المضافة؛ إن كانت قد أُنفقت يُجمَّد الرصيد ويُخصم المتاح ويُسجل للمراجعة */
export async function refundPayment(provider: "stripe" | "google_play" | "apple", providerRef: string, reason: string) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(schema.payments).where(and(eq(schema.payments.provider, provider), eq(schema.payments.providerRef, providerRef))).for("update");
    if (!p || p.status !== "succeeded") return { ok: false };
    await tx.insert(W).values({ userId: p.userId }).onConflictDoNothing();
    const [w] = await tx.select().from(W).where(eq(W.userId, p.userId)).for("update");
    const take = Math.min(w.coins, p.coinsCredited);
    if (take > 0) await applyTx(tx, { userId: p.userId, currency: "coins", amount: -take, type: "refund", refType: "payment", refId: p.id, idempotencyKey: `refund:${p.id}`, note: reason, allowFrozen: true });
    if (take < p.coinsCredited) await tx.update(W).set({ frozen: true }).where(eq(W.userId, p.userId));
    await tx.update(schema.payments).set({ status: "refunded", refundedAt: new Date(), failureReason: reason }).where(eq(schema.payments.id, p.id));
    return { ok: true, shortfall: p.coinsCredited - take };
  });
}

export const coinsToDiamonds = (coins: number, percent: number) => Math.floor((coins * percent) / 100);
export { sql };
