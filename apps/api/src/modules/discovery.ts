/**
 * الهوية والاكتشاف للمستخدم: الدول، صور WHSTO، الجنس، طلبات تغيير الدولة،
 * «أصدقاء قد تعرفهم»، ومزامنة جهات الاتصال الاختيارية.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { me, optionalAuth, requireAuth } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { AppError, badRequest, conflict, notFound } from "../lib/errors.js";
import { notify } from "../lib/notify.js";
import { audit } from "../lib/audit.js";
import { GENDERS, countryList, countryName, detectCountry, isCountry, pickAvatar, statusAssets } from "../lib/identity.js";
import { publicSelf } from "./auth.js";

const U = schema.users, A = schema.avatarAssets, CCR = schema.countryChangeRequests, S = schema.userSettings;
const GENDER_COOLDOWN_DAYS = 30;

// ───────── جهات الاتصال: بصمة HMAC لا يمكن عكسها دون مفتاح الخادم ─────────
const contactKey = crypto.createHash("sha256").update(`${config.JWT_SECRET}:contacts:v1`).digest();
export const phoneHash = (e164: string) => crypto.createHmac("sha256", contactKey).update(e164).digest("hex");
export function normalizePhone(raw: string, country: string | null): string | null {
  const s = raw.trim().replace(/^00/, "+");
  const p = parsePhoneNumberFromString(s, (country ?? undefined) as CountryCode | undefined);
  return p?.isValid() ? p.number : null;
}
/** عند تأكيد رقم هاتف جديد: من لديه هذا الرقم في جهات اتصاله المتزامنة يحصل على اقتراح */
export async function matchNewPhone(userId: string, phone: string) {
  const owners = (await db.execute(sql`
    SELECT ch.user_id AS id FROM contact_hashes ch JOIN user_settings s ON s.user_id = ch.user_id AND s.contacts_sync
    WHERE ch.hash = ${phoneHash(phone)} AND ch.user_id <> ${userId}`)).rows as Array<{ id: string }>;
  for (const o of owners) {
    const ins = await db.insert(schema.contactMatches).values({ userId: o.id, matchId: userId }).onConflictDoNothing().returning();
    if (ins.length) await notifySuggestion(o.id, "contact_joined", userId);
  }
  return owners.length;
}
async function notifySuggestion(userId: string, type: "contact_joined" | "friend_suggestion", actorId: string) {
  const [s] = await db.select({ on: S.suggestNotifications }).from(S).where(eq(S.userId, userId));
  if (s && !s.on) return;
  await notify({ userId, type, actorId, entityType: "user", entityId: actorId });
}

// ───────── محرك «أصدقاء قد تعرفهم» ─────────
export type SuggestScope = "all" | "local" | "international";
export async function suggestPeople(uid: string, opts: { scope?: SuggestScope; limit?: number; locale?: string } = {}) {
  const limit = Math.min(opts.limit ?? 20, 50);
  const [viewer] = await db.select({ country: U.country, locale: U.locale }).from(U).where(eq(U.id, uid));
  const country = viewer?.country ?? null;
  const scope = opts.scope ?? "all";
  const scopeSql = scope === "local" && country ? sql`AND u.country = ${country}` : scope === "international" && country ? sql`AND u.country IS DISTINCT FROM ${country}` : sql``;
  const rows = (await db.execute(sql`
    WITH my_friends AS (
      SELECT CASE WHEN user_a = ${uid} THEN user_b ELSE user_a END AS id FROM friendships WHERE (user_a = ${uid} OR user_b = ${uid}) AND status = 'accepted'
    ), my_follows AS (SELECT followee_id AS id FROM follows WHERE follower_id = ${uid}),
    me_s AS (SELECT interests FROM user_settings WHERE user_id = ${uid}),
    cand AS (
      SELECT match_id AS id, 10.0 AS score, 'in_your_contacts' AS reason FROM contact_matches WHERE user_id = ${uid}
      UNION ALL
      SELECT CASE WHEN f.user_a = mf.id THEN f.user_b ELSE f.user_a END, 3.0 * count(*), 'mutual_friends'
        FROM my_friends mf JOIN friendships f ON (f.user_a = mf.id OR f.user_b = mf.id) AND f.status = 'accepted' GROUP BY 1
      UNION ALL
      SELECT f2.followee_id, 1.0 * count(*), 'followed_by_people_you_follow'
        FROM follows f1 JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.status = 'accepted'
        WHERE f1.follower_id = ${uid} AND f1.status = 'accepted' GROUP BY 1
      UNION ALL
      SELECT s.user_id, 1.5 + (SELECT count(*) FROM jsonb_array_elements_text(s.interests) i WHERE i IN (SELECT jsonb_array_elements_text(interests) FROM me_s)), 'shared_interests'
        FROM user_settings s WHERE s.interests ?| (SELECT ARRAY(SELECT jsonb_array_elements_text(interests)) FROM me_s)
      UNION ALL
      SELECT r2.user_id, 0.5 * count(DISTINCT p.author_id), 'similar_activity'
        FROM reactions r1 JOIN posts p ON p.id = r1.target_id AND r1.target_type = 'post'
        JOIN posts p2 ON p2.author_id = p.author_id JOIN reactions r2 ON r2.target_id = p2.id AND r2.target_type = 'post'
        WHERE r1.user_id = ${uid} AND r1.created_at > now() - interval '30 days' AND r2.created_at > now() - interval '30 days' AND r2.user_id <> ${uid}
        GROUP BY r2.user_id
      UNION ALL
      ${country ? sql`SELECT id, 0.9, 'same_country' FROM users WHERE country = ${country} AND status = 'active' AND last_seen_at > now() - interval '30 days' AND id <> ${uid}
      UNION ALL` : sql``}
      SELECT id, 0.6, 'speaks_your_language' FROM users WHERE locale = ${viewer?.locale ?? "ar"} AND status = 'active' AND last_seen_at > now() - interval '30 days'
        ${country ? sql`AND country IS DISTINCT FROM ${country}` : sql``} AND id <> ${uid}
      UNION ALL
      SELECT id, 0.1, 'popular' FROM (SELECT id FROM users WHERE status = 'active' ORDER BY follower_count DESC LIMIT 50) p
    ), agg AS (
      SELECT id, sum(score) AS score, (array_agg(reason ORDER BY score DESC))[1] AS reason FROM cand GROUP BY id
    )
    SELECT u.id, u.username, u.display_name AS "displayName", u.avatar_url AS "avatarUrl", u.verified_type AS "verifiedType",
      u.follower_count + u.follower_boost AS "followerCount", u.country, u.is_private AS "isPrivate",
      round(a.score::numeric, 2)::float AS score, a.reason,
      (SELECT count(*)::int FROM my_friends mf JOIN friendships f ON f.status = 'accepted' AND ((f.user_a = mf.id AND f.user_b = u.id) OR (f.user_b = mf.id AND f.user_a = u.id))) AS "mutualCount",
      (SELECT COALESCE(json_agg(json_build_object('id', x.id, 'displayName', x.display_name, 'avatarUrl', x.avatar_url)), '[]') FROM (
        SELECT mu.id, mu.display_name, mu.avatar_url FROM my_friends mf JOIN users mu ON mu.id = mf.id
        JOIN friendships f ON f.status = 'accepted' AND ((f.user_a = mf.id AND f.user_b = u.id) OR (f.user_b = mf.id AND f.user_a = u.id)) LIMIT 3) x) AS mutuals,
      EXISTS (SELECT 1 FROM friendships f WHERE f.user_a = LEAST(${uid}::uuid, u.id) AND f.user_b = GREATEST(${uid}::uuid, u.id) AND f.status = 'pending') AS "friendPending"
    FROM agg a JOIN users u ON u.id = a.id
    WHERE u.id <> ${uid} AND u.status = 'active' ${scopeSql}
      AND u.id NOT IN (SELECT id FROM my_follows) AND u.id NOT IN (SELECT id FROM my_friends)
      AND NOT EXISTS (SELECT 1 FROM suggestion_dismissals d WHERE d.user_id = ${uid} AND d.target_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = u.id AND b.blocked_id = ${uid}) OR (b.blocker_id = ${uid} AND b.blocked_id = u.id))
    ORDER BY a.score DESC, u.follower_count DESC LIMIT ${limit}`)).rows as Array<{ id: string; score: number; country: string | null } & Record<string, unknown>>;
  const loc = opts.locale ?? viewer?.locale ?? "ar";
  return rows.map((r) => ({ ...r, countryName: countryName(r.country, loc) }));
}

export default async function discoveryRoutes(app: FastifyInstance) {
  // ── الدول والكشف ──
  app.get("/countries", async (req, reply) => {
    const { locale } = parse(z.object({ locale: z.string().max(5).default("ar") }), req.query);
    reply.header("cache-control", "public, max-age=86400");
    return { items: countryList(locale) };
  });
  app.get("/geo/detect", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const { deviceRegion } = parse(z.object({ deviceRegion: z.string().max(2).optional() }), req.query);
    return detectCountry(req, deviceRegion);
  });

  // ── مكتبة الصور وصور الحالات ──
  app.get("/avatars/library", { preHandler: optionalAuth }, async (req) => {
    const { category } = parse(z.object({ category: z.enum(["male", "female", "neutral"]).optional() }), req.query);
    const rows = await db.select({ id: A.id, url: A.url, category: A.category }).from(A)
      .where(and(eq(A.kind, "avatar"), eq(A.active, true), category ? eq(A.category, category) : undefined)).orderBy(A.category, A.sort, A.createdAt);
    return { items: rows };
  });
  app.get("/account-status-assets", async (_req, reply) => {
    reply.header("cache-control", "public, max-age=600");
    return { items: await statusAssets() };
  });

  const setAvatar = async (uid: string, asset: { id: string; url: string }, extra: Partial<typeof U.$inferInsert> = {}) => {
    const [u] = await db.update(U).set({ avatarUrl: asset.url, avatarAssetId: asset.id, avatarAnimUrl: null, updatedAt: new Date(), ...extra }).where(eq(U.id, uid)).returning();
    return { user: publicSelf(u) };
  };
  app.post("/me/avatar/library", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { assetId } = parse(z.object({ assetId: z.string().uuid() }), req.body);
    const [a] = await db.select().from(A).where(and(eq(A.id, assetId), eq(A.kind, "avatar"), eq(A.active, true)));
    if (!a) throw notFound("avatar_not_found");
    await db.update(A).set({ usageCount: sql`${A.usageCount} + 1` }).where(eq(A.id, a.id));
    return setAvatar(me(req).id, a);
  });
  app.post("/me/avatar/random", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    const a = await pickAvatar(u.gender, undefined, u.avatarAssetId);
    if (!a) throw notFound("avatar_library_empty");
    return setAvatar(u.id, a);
  });
  /** حذف الصورة الشخصية والعودة إلى صورة WHSTO الافتراضية للحساب */
  app.delete("/me/avatar", { preHandler: requireAuth }, async (req) => {
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    let [a] = u.avatarAssetId ? await db.select().from(A).where(and(eq(A.id, u.avatarAssetId), eq(A.active, true))) : [];
    if (!a) {
      const p = await pickAvatar(u.gender);
      if (!p) { const [nu] = await db.update(U).set({ avatarUrl: null, avatarAnimUrl: null, updatedAt: new Date() }).where(eq(U.id, u.id)).returning(); return { user: publicSelf(nu) }; }
      [a] = await db.select().from(A).where(eq(A.id, p.id));
    }
    return setAvatar(u.id, a);
  });

  // ── الجنس: اختيار المستخدم فقط، تعديل مرة كل 30 يوماً ──
  app.patch("/me/gender", { preHandler: requireAuth }, async (req) => {
    const { gender } = parse(z.object({ gender: z.enum(GENDERS) }), req.body);
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (u.gender === gender) return { user: publicSelf(u) };
    if (u.gender && u.genderChangedAt && Date.now() - u.genderChangedAt.getTime() < GENDER_COOLDOWN_DAYS * 86400_000) {
      throw new AppError(429, "gender_change_cooldown", undefined, { nextAt: new Date(u.genderChangedAt.getTime() + GENDER_COOLDOWN_DAYS * 86400_000).toISOString() });
    }
    const patch: Partial<typeof U.$inferInsert> = { gender, genderChangedAt: u.gender ? new Date() : null, updatedAt: new Date() };
    // ما زال يستخدم صورة WHSTO الافتراضية: تُستبدل بصورة من فئة الجنس الجديد
    const [cur] = u.avatarAssetId ? await db.select().from(A).where(eq(A.id, u.avatarAssetId)) : [];
    if (!u.avatarUrl || (cur && cur.url === u.avatarUrl)) {
      const a = await pickAvatar(gender);
      if (a) Object.assign(patch, { avatarUrl: a.url, avatarAssetId: a.id });
    }
    const [nu] = await db.update(U).set(patch).where(eq(U.id, u.id)).returning();
    return { user: publicSelf(nu) };
  });

  // ── الدولة الأساسية ──
  app.get("/me/country", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const [u] = await db.select({ country: U.country, source: U.countrySource, locale: U.locale }).from(U).where(eq(U.id, uid));
    const requests = await db.select().from(CCR).where(eq(CCR.userId, uid)).orderBy(desc(CCR.createdAt)).limit(10);
    return { country: u.country, source: u.source, name: countryName(u.country, u.locale), requests };
  });
  /** حسابات قديمة بلا دولة: تُكتشف مرة واحدة من الشبكة أو منطقة الجهاز (لا يختارها المستخدم) */
  app.post("/me/country/detect", { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const { deviceRegion } = parse(z.object({ deviceRegion: z.string().max(2).optional() }), req.body ?? {});
    const [u] = await db.select().from(U).where(eq(U.id, me(req).id));
    if (u.country) return { country: u.country, source: u.countrySource, changed: false };
    const geo = detectCountry(req, deviceRegion);
    if (!geo.country) return { country: null, source: null, changed: false };
    await db.update(U).set({ country: geo.country, countrySource: geo.source }).where(and(eq(U.id, u.id), sql`${U.country} IS NULL`));
    return { country: geo.country, source: geo.source, changed: true };
  });
  app.post("/me/country-requests", { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({ toCountry: z.string().length(2).transform((s) => s.toUpperCase()), reason: z.string().trim().min(10).max(1000) }), req.body);
    if (!isCountry(b.toCountry)) throw badRequest("invalid_country");
    const [u] = await db.select({ country: U.country }).from(U).where(eq(U.id, me(req).id));
    if (u.country === b.toCountry) throw badRequest("same_country");
    try {
      const [r] = await db.insert(CCR).values({ userId: me(req).id, fromCountry: u.country, toCountry: b.toCountry, reason: b.reason }).returning();
      await audit({ actorId: me(req).id, action: "country.request", targetType: "user", targetId: me(req).id, after: { to: b.toCountry, from: u.country }, ip: req.ip });
      return { request: r };
    } catch (e) {
      if ((e as { cause?: { code?: string } }).cause?.code === "23505") throw conflict("request_pending");
      throw e;
    }
  });
  app.delete("/me/country-requests/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [r] = await db.update(CCR).set({ status: "cancelled", decidedAt: new Date() }).where(and(eq(CCR.id, id), eq(CCR.userId, me(req).id), eq(CCR.status, "pending"))).returning();
    if (!r) throw notFound();
    return { request: r };
  });

  // ── أصدقاء قد تعرفهم ──
  app.get("/suggestions/people", { preHandler: requireAuth }, async (req) => {
    const q = parse(z.object({ scope: z.enum(["all", "local", "international"]).default("all"), limit: z.coerce.number().int().min(1).max(50).default(20), locale: z.string().max(5).optional() }), req.query);
    return { items: await suggestPeople(me(req).id, q) };
  });
  app.post("/suggestions/:id/dismiss", { preHandler: requireAuth, config: { rateLimit: { max: 300, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    if (id === me(req).id) throw badRequest("invalid_target");
    await db.insert(schema.suggestionDismissals).values({ userId: me(req).id, targetId: id }).onConflictDoNothing();
    return { ok: true };
  });

  // ── مزامنة جهات الاتصال (بموافقة صريحة فقط) ──
  app.get("/me/contacts", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const [s] = await db.select({ on: S.contactsSync, at: S.contactsSyncedAt }).from(S).where(eq(S.userId, uid));
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM contact_matches WHERE user_id = ${uid}`)).rows as Array<{ n: number }>;
    const [{ h }] = (await db.execute(sql`SELECT count(*)::int AS h FROM contact_hashes WHERE user_id = ${uid}`)).rows as Array<{ h: number }>;
    return { enabled: !!s?.on, syncedAt: s?.at ?? null, matches: n, stored: h };
  });
  app.post("/me/contacts/sync", { preHandler: requireAuth, bodyLimit: 512 * 1024, config: { rateLimit: { max: 6, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ consent: z.literal(true), phones: z.array(z.string().max(40)).max(3000) }), req.body);
    const uid = me(req).id;
    const [u] = await db.select({ country: U.country, phone: U.phone }).from(U).where(eq(U.id, uid));
    const numbers = [...new Set(b.phones.map((p) => normalizePhone(p, u.country)).filter((p): p is string => !!p && p !== u.phone))];
    const hashes = numbers.map(phoneHash);
    // الأرقام نفسها لا تُحفظ: تُطابق مباشرة ثم تُحفظ بصماتها فقط لمطابقة من ينضم لاحقاً
    const matched = numbers.length ? (await db.execute(sql`
      SELECT id FROM users WHERE phone = ANY(${sql.param(numbers)}::text[]) AND phone_verified_at IS NOT NULL AND status = 'active' AND id <> ${uid}`)).rows as Array<{ id: string }> : [];
    await db.transaction(async (tx) => {
      await tx.delete(schema.contactHashes).where(eq(schema.contactHashes.userId, uid));
      for (let i = 0; i < hashes.length; i += 500) {
        await tx.insert(schema.contactHashes).values(hashes.slice(i, i + 500).map((hash) => ({ userId: uid, hash }))).onConflictDoNothing();
      }
      if (matched.length) await tx.insert(schema.contactMatches).values(matched.map((m) => ({ userId: uid, matchId: m.id }))).onConflictDoNothing();
      await tx.update(S).set({ contactsSync: true, contactsSyncedAt: new Date() }).where(eq(S.userId, uid));
    });
    return { received: b.phones.length, valid: numbers.length, matches: matched.length };
  });
  /** إيقاف المزامنة وحذف كل بياناتها */
  app.delete("/me/contacts", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    await db.transaction(async (tx) => {
      await tx.delete(schema.contactHashes).where(eq(schema.contactHashes.userId, uid));
      await tx.delete(schema.contactMatches).where(eq(schema.contactMatches.userId, uid));
      await tx.update(S).set({ contactsSync: false, contactsSyncedAt: null }).where(eq(S.userId, uid));
    });
    return { ok: true };
  });
}

/** مهمة دورية: إشعار باقتراح جديد قوي، مرة كل 3 أيام على الأكثر لكل مستخدم، لمن فعّل الإشعارات */
export async function notifyFriendSuggestions(max = 100) {
  const users = (await db.execute(sql`
    SELECT u.id FROM users u JOIN user_settings s ON s.user_id = u.id AND s.suggest_notifications
    WHERE u.status = 'active' AND u.last_seen_at > now() - interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.type IN ('friend_suggestion','contact_joined') AND n.created_at > now() - interval '3 days')
    ORDER BY random() LIMIT ${max}`)).rows as Array<{ id: string }>;
  let sent = 0;
  for (const u of users) {
    const [top] = await suggestPeople(u.id, { limit: 5 }).then((r) => r.filter((x) => x.score >= 2.5));
    if (!top) continue;
    const [prev] = (await db.execute(sql`SELECT 1 FROM notifications WHERE user_id = ${u.id} AND type = 'friend_suggestion' AND entity_id = ${top.id} LIMIT 1`)).rows;
    if (prev) continue;
    await notifySuggestion(u.id, "friend_suggestion", top.id);
    sent++;
  }
  return sent;
}

