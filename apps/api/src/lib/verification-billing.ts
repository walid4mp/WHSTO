import type Stripe from "stripe";
import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { applyAfter, setVerification } from "./verification.js";
import { getStripe } from "./payments.js";

/**
 * اشتراك التوثيق بالبطاقة عبر Stripe: بيانات البطاقة تُدخل في صفحة Stripe ولا تمر بخادمنا.
 * الشارة تتبع حالة الاشتراك من الأحداث الموقّعة: تجربة أو مدفوع = فعّال حتى نهاية الفترة + مهلة، وملغى = تُسحب.
 */
const VS = schema.verificationSubscriptions, U = schema.users;
/** مهلة بعد نهاية الفترة ريثما يصل حدث التجديد أو تُعاد محاولة الخصم */
const GRACE_MS = 2 * 86400_000;
const DEAD = ["canceled", "unpaid", "incomplete_expired"];
export const yearlyCents = (monthly: number) => monthly * 10;

export const currentSubscription = async (userId: string) =>
  (await db.select().from(VS).where(and(eq(VS.userId, userId), notInArray(VS.status, [...DEAD, "incomplete"]))).orderBy(desc(VS.createdAt)).limit(1))[0] ?? null;
export const hadSubscription = async (userId: string) => (await db.select({ id: VS.id }).from(VS).where(eq(VS.userId, userId)).limit(1)).length > 0;

export async function syncVerificationSubscription(s: Stripe.Subscription, eventAt: Date) {
  const userId = s.metadata?.userId, typeKey = s.metadata?.verificationType;
  if (!userId || !typeKey) return; // ليس اشتراك توثيق
  const item = s.items?.data?.[0];
  const end = item?.current_period_end ?? (s as unknown as { current_period_end?: number }).current_period_end;
  const row = {
    typeKey, status: s.status, customerRef: typeof s.customer === "string" ? s.customer : s.customer?.id ?? null,
    interval: item?.price?.recurring?.interval === "year" ? "year" : "month", amountCents: item?.price?.unit_amount ?? 0,
    currentPeriodEnd: end ? new Date(end * 1000) : null, trialEnd: s.trial_end ? new Date(s.trial_end * 1000) : null,
    cancelAtPeriodEnd: s.cancel_at_period_end || !!s.cancel_at, lastEventAt: eventAt, updatedAt: new Date(),
  };
  let cancelNow: string | null = null;
  const out = await db.transaction(async (tx) => {
    const [u] = await tx.select({ t: U.verifiedType, until: U.verifiedUntil, status: U.status }).from(U).where(eq(U.id, userId)).for("update");
    if (!u) { if (!DEAD.includes(s.status)) cancelNow = "no_account"; return null; }
    const [prev] = await tx.select().from(VS).where(and(eq(VS.provider, "stripe"), eq(VS.providerRef, s.id)));
    // أحداث Stripe قد تصل بغير ترتيبها: الأقدم لا يلغي الأحدث، والمنتهي لا يعود
    if (prev && ((prev.lastEventAt && (prev.lastEventAt > eventAt || (s.status === "incomplete" && prev.status !== "incomplete"))) || (DEAD.includes(prev.status) && !DEAD.includes(s.status)))) return null;
    await tx.insert(VS).values({ userId, providerRef: s.id, ...row }).onConflictDoUpdate({ target: [VS.provider, VS.providerRef], set: row });
    if (!DEAD.includes(s.status) && s.status !== "incomplete") {
      // حساب محذوف، أو اشتراك ثانٍ فُتح من نافذتي دفع معاً: لا يُترك يخصم بلا خدمة
      const [first] = await tx.select({ ref: VS.providerRef }).from(VS).where(and(eq(VS.userId, userId), notInArray(VS.status, [...DEAD, "incomplete"]))).orderBy(asc(VS.createdAt)).limit(1);
      if (u.status === "deleted" || u.status === "banned") cancelNow = "account_closed";
      else if (first && first.ref !== s.id) cancelNow = "duplicate";
      if (cancelNow) return null;
    }
    const ours = !!prev && u.t === prev.typeKey && !!u.until; // الشارة الحالية من هذا الاشتراك (ليست دائمة من الإدارة)
    if (["trialing", "active"].includes(s.status) && row.currentPeriodEnd) {
      if (u.t && !ours && (!u.until || u.until > new Date())) return null; // توثيق بالمراجعة لا يُستبدل
      const until = new Date(row.currentPeriodEnd.getTime() + GRACE_MS);
      const same = u.t === typeKey && u.until?.getTime() === until.getTime();
      if (same) return null;
      const r = await setVerification(tx, { userId, typeKey, until, source: "subscription", reason: `stripe:${s.status}` });
      return r && { action: r.action, typeKey, until };
    }
    if (DEAD.includes(s.status) && ours) {
      const r = await setVerification(tx, { userId, typeKey: null, until: null, source: "system", reason: `stripe:${s.status}` });
      return r && { action: r.action, typeKey: null, until: null };
    }
    return null;
  });
  if (cancelNow) {
    console.error(`[verification-billing] cancelling subscription (${cancelNow}) — review for refund: ${s.id}`);
    await getStripe().subscriptions.cancel(s.id);
  }
  // التجديد الشهري التلقائي لا يحتاج إشعاراً؛ التفعيل والتغيير والانتهاء نعم
  if (out && out.action !== "extend") await applyAfter(userId, out.action, out.typeKey, out.until);
}

/** إلغاء فوري لكل اشتراكات الحساب (حذف الحساب أو سحب التوثيق): لا يُخصم من أحد بعد فقدان الخدمة */
export async function cancelSubscriptionsNow(userId: string) {
  const rows = await db.select().from(VS).where(and(eq(VS.userId, userId), inArray(VS.status, ["trialing", "active", "past_due", "incomplete", "paused"])));
  for (const r of rows) await getStripe().subscriptions.cancel(r.providerRef);
  return rows.length;
}
