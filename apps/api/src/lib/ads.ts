import { and, eq, sql, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { hmac, safeEqual } from "./crypto.js";
import { hydratePosts } from "./posts.js";
import { mediaView } from "../modules/media.js";

const CA = schema.campaigns;
const TOKEN_TTL_MS = 2 * 3600_000;

/** رمز موقّع يربط الظهور بمستخدم وحملة ووقت — يمنع التزوير والتكرار */
export function adToken(campaignId: string, userId: string, placement: string) {
  const ts = Date.now().toString(36);
  const nonce = Math.random().toString(36).slice(2, 10);
  const body = `${campaignId}.${userId}.${placement}.${ts}.${nonce}`;
  return `${ts}.${nonce}.${hmac(body).slice(0, 24)}`;
}
export function verifyAdToken(token: string, campaignId: string, userId: string, placement: string) {
  const [ts, nonce, sig] = token.split(".");
  if (!ts || !nonce || !sig) return false;
  if (Date.now() - parseInt(ts, 36) > TOKEN_TTL_MS) return false;
  return safeEqual(hmac(`${campaignId}.${userId}.${placement}.${ts}.${nonce}`).slice(0, 24), sig);
}

function ageOf(birth: string | null) {
  if (!birth) return null;
  return Math.floor((Date.now() - new Date(birth).getTime()) / (365.25 * 86400_000));
}

/** اختيار الحملات المؤهلة لمستخدم وموضع معين (مزاد CPM بسيط مع حد التكرار) */
export async function eligibleCampaigns(userId: string, placement: string, limit = 2) {
  const [u] = await db.select({ birthDate: schema.users.birthDate, locale: schema.users.locale }).from(schema.users).where(eq(schema.users.id, userId));
  const [s] = await db.select({ interests: schema.userSettings.interests, adPers: schema.userSettings.adPersonalization }).from(schema.userSettings).where(eq(schema.userSettings.userId, userId));
  const rows = await db.select().from(CA).where(and(
    eq(CA.status, "active"), sql`now() BETWEEN ${CA.startsAt} AND ${CA.endsAt}`, sql`${CA.spentMinor} < ${CA.budgetMinor}`,
    sql`${CA.placements} ? ${placement}`, sql`${CA.ownerId} <> ${userId}`,
    sql`NOT EXISTS (SELECT 1 FROM ad_feedback f WHERE f.user_id = ${userId} AND f.campaign_id = ${CA.id})`,
    sql`(SELECT count(*) FROM ad_events e WHERE e.campaign_id = ${CA.id} AND e.user_id = ${userId} AND e.type = 'impression' AND e.day = current_date) < ${CA.frequencyCap}`,
    sql`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${userId} AND b.blocked_id = ${CA.ownerId}) OR (b.blocker_id = ${CA.ownerId} AND b.blocked_id = ${userId}))`,
  )).orderBy(sql`${CA.cpmMinor} DESC`, sql`random()`).limit(20);
  const age = ageOf(u?.birthDate ?? null);
  return rows.filter((c) => {
    const t = c.targeting ?? {};
    if ((t.ageMin || t.ageMax) && age === null) return false;
    if (t.ageMin && age! < t.ageMin) return false;
    if (t.ageMax && age! > t.ageMax) return false;
    // لا استهداف لمن هم دون 18 بالإعلانات التجارية
    if (c.kind === "ad" && (age === null || age < 18)) return false;
    if (t.languages?.length && !t.languages.includes(u?.locale ?? "")) return false;
    // الاستهداف بالاهتمامات فقط بموافقة المستخدم على تخصيص الإعلانات
    if (t.interests?.length) {
      if (!s?.adPers) return false;
      if (!t.interests.some((i) => (s.interests ?? []).includes(i))) return false;
    }
    return true;
  }).slice(0, limit);
}

/** يدمج المحتوى المموّل في الخلاصة بوضوح ("مُموَّل") في المواضع 3 و 11 */
export async function injectSponsored<T extends Record<string, unknown>>(items: T[], userId: string, placement: string, firstPage: boolean): Promise<T[]> {
  if (items.length < 3) return items;
  let camps: Awaited<ReturnType<typeof eligibleCampaigns>>;
  try { camps = await eligibleCampaigns(userId, placement, firstPage ? 2 : 1); } catch { return items; }
  if (!camps.length) return items;
  const postIds = camps.map((c) => c.postId).filter(Boolean) as string[];
  const posts = postIds.length ? await db.select().from(schema.posts).where(and(inArray(schema.posts.id, postIds), eq(schema.posts.status, "published"), sql`${schema.posts.deletedAt} IS NULL`)) : [];
  const hydrated = await hydratePosts(posts, userId);
  const out = [...items];
  let pos = 2;
  for (const c of camps) {
    const sponsored = { campaignId: c.id, kind: c.kind, token: adToken(c.id, userId, placement), placement, label: "sponsored", cta: c.creative?.ctaUrl ? { url: c.creative.ctaUrl, label: c.creative.ctaLabel ?? "learn_more" } : null };
    let entry: Record<string, unknown> | null = null;
    if (c.postId) {
      const p = hydrated.find((h) => h.id === c.postId);
      if (p) entry = { ...p, id: `sp_${c.id}_${p.id}`, postId: p.id, sponsored };
    } else if (c.creative?.headline) {
      let m = null;
      if (c.creative.mediaId) { const [mm] = await db.select().from(schema.media).where(eq(schema.media.id, c.creative.mediaId)); if (mm) m = mediaView(mm); }
      const [adv] = c.advertiserId ? await db.select({ name: schema.advertisers.businessName }).from(schema.advertisers).where(eq(schema.advertisers.id, c.advertiserId)) : [];
      entry = { id: `sp_${c.id}`, type: "ad", body: c.creative.body ?? "", headline: c.creative.headline, media: m ? [m] : [], advertiser: adv?.name, sponsored };
    }
    if (entry && pos <= out.length) { out.splice(pos, 0, entry as T); pos += 9; }
  }
  return out;
}

/** تسجيل حدث إعلاني موثق. يعيد false للأحداث غير الصالحة (مكررة/مزورة/منتهية). */
export async function recordAdEvent(o: { campaignId: string; userId: string; token: string; placement: string; type: (typeof schema.adEventType.enumValues)[number] }) {
  if (!verifyAdToken(o.token, o.campaignId, o.userId, o.placement)) return { ok: false, reason: "invalid_token" };
  const [c] = await db.select().from(CA).where(eq(CA.id, o.campaignId));
  if (!c || c.ownerId === o.userId) return { ok: false, reason: "ineligible" };
  if (o.type !== "impression") {
    // النقرة/التفاعل يتطلب ظهوراً سابقاً بنفس الرمز
    const [imp] = await db.select({ x: sql`1` }).from(schema.adEvents).where(and(eq(schema.adEvents.token, o.token), eq(schema.adEvents.type, "impression")));
    if (!imp) return { ok: false, reason: "no_impression" };
  }
  return db.transaction(async (tx) => {
    // التكلفة: الظهور = CPM/1000، النقرة = CPC إن وُجد
    const costMicros = o.type === "impression" ? c.cpmMinor * 1000 : o.type === "click" ? c.cpcMinor * 1_000_000 : 0;
    const ins = await tx.insert(schema.adEvents).values({
      campaignId: c.id, userId: o.userId, type: o.type, placement: o.placement, costMicros, token: o.token, day: sql`current_date` as unknown as string,
    }).onConflictDoNothing().returning({ id: schema.adEvents.id });
    if (!ins.length) return { ok: false, reason: "duplicate" };
    const isActive = c.status === "active" && c.startsAt <= new Date() && c.endsAt >= new Date();
    if (!isActive) {
      await tx.update(schema.adEvents).set({ valid: false, invalidReason: "inactive", costMicros: 0 }).where(eq(schema.adEvents.id, ins[0].id));
      return { ok: false, reason: "inactive" };
    }
    const firstForUser = o.type === "impression" ? !(await tx.select({ x: sql`1` }).from(schema.adEvents).where(and(eq(schema.adEvents.campaignId, c.id), eq(schema.adEvents.userId, o.userId), eq(schema.adEvents.type, "impression"), sql`${schema.adEvents.id} <> ${ins[0].id}`)).limit(1)).length : false;
    const col = { impression: CA.impressions, click: CA.clicks, video_view: CA.videoViews, profile_visit: CA.profileVisits, engagement: CA.engagements }[o.type];
    const upd = await tx.update(CA).set({
      [{ impression: "impressions", click: "clicks", video_view: "videoViews", profile_visit: "profileVisits", engagement: "engagements" }[o.type]]: sql`${col} + 1`,
      reach: firstForUser ? sql`${CA.reach} + 1` : CA.reach,
      spentMicros: sql`${CA.spentMicros} + ${costMicros}`,
      spentMinor: sql`least(ceil((${CA.spentMicros} + ${costMicros}) / 1000000.0)::bigint, ${CA.budgetMinor})`,
      status: sql`CASE WHEN ceil((${CA.spentMicros} + ${costMicros}) / 1000000.0) >= ${CA.budgetMinor} THEN 'completed'::campaign_status ELSE ${CA.status} END`,
      updatedAt: new Date(),
    }).where(and(eq(CA.id, c.id), eq(CA.status, "active"))).returning({ status: CA.status });
    if (!upd.length) return { ok: false, reason: "inactive" };
    return { ok: true, completed: upd[0].status === "completed" };
  });
}
