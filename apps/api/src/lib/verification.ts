import { and, asc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import type { DBOrTx } from "../db/index.js";
import type { VerificationBenefits } from "../db/schema.js";
import { notify } from "./notify.js";

/**
 * التوثيق المتعدد: الأنواع ومزاياها تديرها الإدارة من جدول verification_types (بلا تعديل للكود).
 * أنواع التوثيق بالمراجعة (رسمي، شخصية عامة...) لا تُشترى أبداً. النوع الذي له سعر (priceCoins) فقط
 * يُشترى بالعملات كاشتراك شهري مسبق الدفع (انظر purchaseVerification)، والإدارة تستطيع سحبه كأي توثيق.
 * كل منح أو تغيير أو تمديد أو سحب أو انتهاء يُسجَّل في verification_log.
 */
const T = schema.verificationTypes, L = schema.verificationLog, U = schema.users;
export type VerificationType = typeof T.$inferSelect;
export const VERIFICATION_ICONS = ["check", "star", "crown", "shield", "building", "mic", "flame", "diamond"] as const;

let cache: { at: number; rows: VerificationType[] } | null = null;
export async function verificationTypes(): Promise<VerificationType[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.rows;
  const rows = await db.select().from(T).orderBy(asc(T.sortOrder), asc(T.key));
  cache = { at: Date.now(), rows };
  return rows;
}
export const invalidateVerificationTypes = () => { cache = null; };
export async function verificationType(key: string | null | undefined) {
  if (!key) return null;
  return (await verificationTypes()).find((t) => t.key === key) ?? null;
}
/** مزايا نوع التوثيق الحالي للحساب؛ النوع المعطّل لا يمنح مزايا (تبقى الشارة لأن التوثيق نفسه قائم) */
export async function benefitsOf(key: string | null | undefined): Promise<VerificationBenefits | null> {
  const t = await verificationType(key);
  return t && t.active ? t.benefits ?? {} : null;
}

/** ما يُعرض للعامة عن نوع: بلا ملاحظات داخلية */
export function publicType(t: VerificationType) {
  return { key: t.key, name: t.name, description: t.description, requirements: t.requirements, color: t.color, icon: t.icon, benefits: t.benefits, requestable: t.requestable && t.active, active: t.active, defaultMonths: t.defaultMonths, priceCoins: t.priceCoins ?? null, purchasable: t.active && (t.priceCoins ?? 0) > 0,
    priceCents: t.active ? t.priceCents ?? null : null, trialDays: t.trialDays };
}

type SetArgs = {
  userId: string; typeKey: string | null; until: Date | null;
  source: "request" | "admin" | "system" | "purchase" | "subscription"; requestId?: string | null; reason?: string | null; actorId?: string | null;
};
/**
 * يغيّر حالة توثيق حساب في معاملة واحدة ويكتب السجل. يعيد الحالة السابقة واللاحقة.
 * لا يُرسل الإشعار ولا يطبّق إزالة الزينة: يتولاها applyAfter بعد نجاح المعاملة.
 */
export async function setVerification(tx: DBOrTx, a: SetArgs) {
  const [u] = await tx.select({ t: U.verifiedType, at: U.verifiedAt, until: U.verifiedUntil }).from(U).where(eq(U.id, a.userId)).for("update");
  if (!u) return null;
  const action = !a.typeKey ? (a.source === "system" ? "expire" : "revoke") : !u.t ? "grant" : u.t !== a.typeKey ? "change" : "extend";
  if (!a.typeKey && !u.t) return { action: "noop" as const, before: u };
  await tx.update(U).set(a.typeKey
    ? { verifiedType: a.typeKey, verifiedAt: action === "extend" ? u.at ?? new Date() : new Date(), verifiedUntil: a.until }
    : { verifiedType: null, verifiedAt: null, verifiedUntil: null }).where(eq(U.id, a.userId));
  await tx.insert(L).values({
    userId: a.userId, action, typeKey: a.typeKey, prevTypeKey: u.t, source: a.source, requestId: a.requestId ?? null,
    reason: a.reason ?? null, expiresAt: a.typeKey ? a.until : null, actorId: a.actorId ?? null,
  });
  return { action, before: u };
}

/** بعد المعاملة: إزالة الزينة التي لم تعد مسموحة، وإشعار صاحب الحساب (بلا السبب الداخلي) */
export async function applyAfter(userId: string, action: string, typeKey: string | null, until: Date | null) {
  const { enforceDecor } = await import("./profile-perks.js");
  if (action === "revoke" || action === "expire" || action === "change") await enforceDecor(userId);
  if (action !== "noop") await notify({ userId, type: "verification", entityType: "user", entityId: userId, data: { action, type: typeKey, until } }).catch(() => {});
}

export const monthsFromNow = (m: number | null | undefined) => (m ? new Date(Date.now() + m * 30 * 86400_000) : null);

/** مهمة دورية: انتهاء التوثيق المؤقت */
export async function sweepExpiredVerifications() {
  const rows = await db.select({ id: U.id, t: U.verifiedType }).from(U).where(and(isNotNull(U.verifiedType), lte(U.verifiedUntil, new Date()))).limit(500);
  for (const r of rows) {
    const out = await db.transaction((tx) => setVerification(tx, { userId: r.id, typeKey: null, until: null, source: "system", reason: "expired" }));
    if (out) await applyAfter(r.id, out.action, null, null);
  }
  return rows.length;
}

/** شرط SQL: الحساب (عمود معرّف المستخدم) يملك الميزة الآن من نوع توثيقه أو من باقة اشتراكه الفعّالة */
export const hasBenefitSql = (userIdCol: unknown, benefit: keyof import("../db/schema.js").VerificationBenefits) => sql`(EXISTS (SELECT 1 FROM users vu JOIN verification_types vt ON vt.key = vu.verified_type
  WHERE vu.id = ${userIdCol} AND vt.active AND (vt.benefits->>${benefit})::boolean IS TRUE AND (vu.verified_until IS NULL OR vu.verified_until > now()))
  OR EXISTS (SELECT 1 FROM users pu JOIN subscription_plans sp ON sp.key = pu.plan_key
  WHERE pu.id = ${userIdCol} AND pu.plan_until > now() AND (sp.benefits->>${benefit})::boolean IS TRUE)
  OR EXISTS (SELECT 1 FROM users ou WHERE ou.id = ${userIdCol} AND ou.admin_role = 'super_admin'))`;

/** هل للحساب الميزة الآن: من نوع توثيقه أو من باقة اشتراكه الفعّالة */
export async function userHasBenefit(userId: string, benefit: keyof import("../db/schema.js").VerificationBenefits) {
  const [u] = await db.select({ t: U.verifiedType, until: U.verifiedUntil }).from(U).where(eq(U.id, userId));
  if (u?.t && !(u.until && u.until <= new Date()) && (await benefitsOf(u.t))?.[benefit]) return true;
  const { userHasPlanBenefit } = await import("./plans.js");
  return userHasPlanBenefit(userId, benefit);
}

export const PURCHASE_MONTHS = [1, 3, 12] as const;
