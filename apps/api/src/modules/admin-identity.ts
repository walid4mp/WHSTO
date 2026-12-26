/**
 * لوحة الإدارة — الهوية والاكتشاف: مكتبة صور البروفايل وصور الحالات، طلبات تغيير الدولة،
 * الإحصائيات حسب الدولة والانتشار، إعدادات التوصيات، استوديو المبدعين وشروطه، ووضع المحفظة في التطبيق.
 * كل إجراء يُسجَّل في سجل التدقيق.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { requirePermission } from "../lib/rbac.js";
import { adminAudit } from "../lib/audit.js";
import { notify } from "../lib/notify.js";
import { storeGiftAsset, validateGiftAsset } from "../lib/gift-assets.js";
import { ACCOUNT_STATES, RECO_DEFAULTS, WALLET_MOBILE_DEFAULTS, countryName, getSetting, isCountry } from "../lib/identity.js";
import { CREATOR_RULE_DEFAULTS, creatorRules, eligibility } from "./creator.js";

const A = schema.avatarAssets, CCR = schema.countryChangeRequests, U = schema.users, CA = schema.creatorApplications, CP = schema.creatorProfiles;

async function putSetting(req: Parameters<typeof adminAudit>[0], key: string, value: Record<string, unknown>) {
  const [before] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, key));
  await db.insert(schema.siteSettings).values({ key, value, updatedBy: me(req).id })
    .onConflictDoUpdate({ target: schema.siteSettings.key, set: { value, updatedBy: me(req).id, updatedAt: new Date() } });
  await adminAudit(req, "setting.update", "setting", key, value, before?.value);
}
const userCardSql = (alias: string) => sql.raw(`json_build_object('id', ${alias}.id, 'username', ${alias}.username, 'displayName', ${alias}.display_name, 'avatarUrl', ${alias}.avatar_url, 'country', ${alias}.country, 'verifiedType', ${alias}.verified_type)`);

export default async function adminIdentityRoutes(app: FastifyInstance) {
  // ───────── مكتبة صور البروفايل وصور حالات الحساب ─────────
  app.get("/admin/avatars", { preHandler: requirePermission("identity.manage") }, async (req) => {
    const q = parse(z.object({ kind: z.enum(["avatar", "status"]).default("avatar") }), req.query);
    const items = await db.select().from(A).where(eq(A.kind, q.kind)).orderBy(A.category, A.sort, A.createdAt);
    const [{ users }] = (await db.execute(sql`SELECT count(*)::int AS users FROM users WHERE avatar_asset_id IS NOT NULL`)).rows as Array<{ users: number }>;
    return { items, usersWithDefault: users, states: ACCOUNT_STATES };
  });
  /** رفع صورة جديدة للمكتبة (PNG/WebP/JPEG حتى 1MB، يُفحص المحتوى الفعلي للملف) */
  app.post("/admin/avatars", { preHandler: requirePermission("identity.manage"), config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const q = parse(z.object({ kind: z.enum(["avatar", "status"]), category: z.string().max(24) }), req.query);
    if (q.kind === "avatar" && !["male", "female", "neutral"].includes(q.category)) throw badRequest("invalid_category");
    if (q.kind === "status" && !(ACCOUNT_STATES as readonly string[]).includes(q.category)) throw badRequest("invalid_category");
    const file = await req.file();
    if (!file) throw badRequest("no_file");
    const buf = await file.toBuffer();
    const v = validateGiftAsset("icon", new Uint8Array(buf));
    const rel = await storeGiftAsset(buf, v.ext);
    const url = `${config.PUBLIC_API_URL.replace(/\/$/, "")}${rel}`;
    const [row] = await db.insert(A).values({ kind: q.kind, category: q.category, key: `upload:${rel.split("/").pop()}`, url, sort: 1000 }).returning();
    await adminAudit(req, "avatar_asset.upload", "avatar_asset", row.id, { kind: q.kind, category: q.category, bytes: buf.length });
    return { asset: row };
  });
  app.patch("/admin/avatars/:id", { preHandler: requirePermission("identity.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ active: z.boolean(), category: z.string().max(24), sort: z.number().int().min(0).max(100000) }).partial(), req.body);
    const [before] = await db.select().from(A).where(eq(A.id, id));
    if (!before) throw notFound();
    if (b.category && before.kind === "avatar" && !["male", "female", "neutral"].includes(b.category)) throw badRequest("invalid_category");
    if (b.category && before.kind === "status" && !(ACCOUNT_STATES as readonly string[]).includes(b.category)) throw badRequest("invalid_category");
    const [row] = await db.update(A).set(b).where(eq(A.id, id)).returning();
    await adminAudit(req, "avatar_asset.update", "avatar_asset", id, b, { active: before.active, category: before.category, sort: before.sort });
    return { asset: row };
  });
  /** حسابات قديمة بلا صورة: تُمنح صورة WHSTO افتراضية (حسب الجنس إن وُجد) — لا يمس من لديه صورة */
  app.post("/admin/avatars/backfill", { preHandler: requirePermission("identity.manage"), config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (req) => {
    const { limit } = parse(z.object({ limit: z.number().int().min(1).max(5000).default(1000) }), req.body ?? {});
    const { pickAvatar } = await import("../lib/identity.js");
    const rows = await db.select({ id: U.id, gender: U.gender }).from(U).where(and(sql`${U.avatarUrl} IS NULL`, eq(U.status, "active"))).limit(limit);
    let n = 0;
    for (const r of rows) {
      const a = await pickAvatar(r.gender);
      if (!a) break;
      const up = await db.update(U).set({ avatarUrl: a.url, avatarAssetId: a.id }).where(and(eq(U.id, r.id), sql`${U.avatarUrl} IS NULL`)).returning({ id: U.id });
      n += up.length;
    }
    await adminAudit(req, "avatar_asset.backfill", "users", undefined, { assigned: n });
    return { assigned: n, remaining: Math.max(0, rows.length - n) };
  });

  // ───────── طلبات تغيير الدولة ─────────
  app.get("/admin/country-requests", { preHandler: requirePermission("country.review") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["pending", "approved", "rejected", "cancelled", "all"]).default("pending"), locale: z.string().max(5).default("ar") }), req.query);
    const rows = (await db.execute(sql`
      SELECT r.*, ${userCardSql("u")} AS "user", u.country_source AS "countrySource", u.created_at AS "userCreatedAt",
        (SELECT count(*)::int FROM country_change_requests x WHERE x.user_id = r.user_id) AS "requestCount",
        ${userCardSql("rv")} AS reviewer
      FROM country_change_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users rv ON rv.id = r.reviewer_id
      ${q.status === "all" ? sql`` : sql`WHERE r.status = ${q.status}`}
      ORDER BY r.created_at DESC LIMIT 200`)).rows as Array<Record<string, unknown> & { from_country: string | null; to_country: string }>;
    return { items: rows.map((r) => ({ ...r, fromName: countryName(r.from_country, q.locale), toName: countryName(r.to_country, q.locale) })) };
  });
  app.post("/admin/country-requests/:id/decide", { preHandler: requirePermission("country.review") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ approve: z.boolean(), note: z.string().trim().min(3).max(1000) }), req.body);
    const out = await db.transaction(async (tx) => {
      const [r] = await tx.update(CCR).set({ status: b.approve ? "approved" : "rejected", reviewerId: me(req).id, reviewNote: b.note, decidedAt: new Date() })
        .where(and(eq(CCR.id, id), eq(CCR.status, "pending"))).returning();
      if (!r) throw conflict("not_pending");
      if (b.approve) await tx.update(U).set({ country: r.toCountry, countrySource: "admin", updatedAt: new Date() }).where(eq(U.id, r.userId));
      await adminAudit(req, b.approve ? "country.approve" : "country.reject", "user", r.userId, { to: r.toCountry, note: b.note }, { country: r.fromCountry }, tx);
      return r;
    });
    await notify({ userId: out.userId, type: "country_request", entityType: "country_request", entityId: out.id, data: { status: out.status, to: out.toCountry } });
    return { request: out };
  });
  /** تعديل مباشر من الإدارة (مثلاً حساب بلا دولة) — مسجل مع السبب */
  app.post("/admin/users/:id/country", { preHandler: requirePermission("users.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ country: z.string().length(2).transform((s) => s.toUpperCase()), reason: z.string().trim().min(3).max(500) }), req.body);
    if (!isCountry(b.country)) throw badRequest("invalid_country");
    const [before] = await db.select({ country: U.country }).from(U).where(eq(U.id, id));
    if (!before) throw notFound();
    await db.update(U).set({ country: b.country, countrySource: "admin" }).where(eq(U.id, id));
    await adminAudit(req, "country.set", "user", id, { country: b.country, reason: b.reason }, before);
    return { ok: true };
  });

  // ───────── الإحصائيات: المستخدمون حسب الدولة وانتشار المحتوى ─────────
  app.get("/admin/identity/stats", { preHandler: requirePermission("dashboard.view") }, async (req) => {
    const { locale, days } = parse(z.object({ locale: z.string().max(5).default("ar"), days: z.coerce.number().int().min(1).max(90).default(30) }), req.query);
    const q = async (s: ReturnType<typeof sql>) => (await db.execute(s)).rows as Array<Record<string, unknown>>;
    const [byCountry, genders, sources, reach, crossBorder, suggestions] = await Promise.all([
      q(sql`SELECT country, count(*)::int AS users, count(*) FILTER (WHERE created_at > now() - make_interval(days => ${days}))::int AS "newUsers",
            count(*) FILTER (WHERE last_seen_at > now() - interval '7 days')::int AS active
          FROM users WHERE status = 'active' GROUP BY country ORDER BY users DESC LIMIT 60`),
      q(sql`SELECT COALESCE(gender, 'not_set') AS gender, count(*)::int AS n FROM users WHERE status = 'active' GROUP BY 1`),
      q(sql`SELECT COALESCE(country_source, 'none') AS source, count(*)::int AS n FROM users WHERE status = 'active' GROUP BY 1`),
      // المشاهدات: نفس دولة الناشر، المنطقة/الدول الأخرى، أو غير معروفة
      q(sql`SELECT
            count(*) FILTER (WHERE a.country IS NOT NULL AND a.country = v.country)::int AS local,
            count(*) FILTER (WHERE a.country IS NOT NULL AND v.country IS NOT NULL AND a.country <> v.country)::int AS international,
            count(*) FILTER (WHERE a.country IS NULL OR v.country IS NULL)::int AS unknown
          FROM post_views pv JOIN posts p ON p.id = pv.post_id JOIN users a ON a.id = p.author_id JOIN users v ON v.id = pv.user_id
          WHERE pv.updated_at > now() - make_interval(days => ${days})`),
      q(sql`SELECT a.country AS "from", v.country AS "to", count(*)::int AS views
          FROM post_views pv JOIN posts p ON p.id = pv.post_id JOIN users a ON a.id = p.author_id JOIN users v ON v.id = pv.user_id
          WHERE pv.updated_at > now() - make_interval(days => ${days}) AND a.country IS NOT NULL AND v.country IS NOT NULL AND a.country <> v.country
          GROUP BY 1, 2 ORDER BY views DESC LIMIT 20`),
      q(sql`SELECT (SELECT count(*)::int FROM suggestion_dismissals) AS dismissals,
            (SELECT count(*)::int FROM user_settings WHERE contacts_sync) AS "contactSyncUsers",
            (SELECT count(*)::int FROM contact_matches) AS "contactMatches",
            (SELECT count(*)::int FROM notifications WHERE type IN ('friend_suggestion','contact_joined') AND created_at > now() - make_interval(days => ${days})) AS "suggestionNotifications",
            (SELECT count(*)::int FROM user_settings WHERE NOT suggest_notifications) AS "notificationsOff"`),
    ]);
    const name = (c: unknown) => countryName(c as string | null, locale);
    return {
      days, byCountry: byCountry.map((r) => ({ ...r, name: name(r.country) })), genders, sources, reach: reach[0],
      crossBorder: crossBorder.map((r) => ({ ...r, fromName: name(r.from), toName: name(r.to) })), suggestions: suggestions[0],
    };
  });

  // ───────── إعدادات خوارزمية التوصيات ─────────
  app.get("/admin/reco/settings", { preHandler: requirePermission("reco.manage") }, async () => ({ weights: await getSetting("reco.weights", RECO_DEFAULTS), defaults: RECO_DEFAULTS }));
  app.put("/admin/reco/settings", { preHandler: requirePermission("reco.manage") }, async (req) => {
    const w = parse(z.object({
      local: z.number().min(1).max(5), regional: z.number().min(1).max(5), language: z.number().min(1).max(5),
      newCreator: z.number().min(1).max(3), newCreatorDays: z.number().int().min(0).max(90),
    }), req.body);
    await putSetting(req, "reco.weights", w);
    return { weights: w };
  });

  // ───────── استوديو المبدعين ─────────
  app.get("/admin/creator/rules", { preHandler: requirePermission("creators.manage") }, async () => ({ rules: await creatorRules(), defaults: CREATOR_RULE_DEFAULTS }));
  app.put("/admin/creator/rules", { preHandler: requirePermission("creators.manage") }, async (req) => {
    const num = (max: number) => z.object({ enabled: z.boolean(), value: z.number().int().min(0).max(max) });
    const r = parse(z.object({
      autoApprove: z.boolean(),
      minFollowers: num(100_000_000), minViews: num(2_000_000_000), minMonthlyViews: num(2_000_000_000).default(CREATOR_RULE_DEFAULTS.minMonthlyViews), minAccountAgeDays: num(3650), minPosts: num(100_000), minRecentPosts: num(10_000),
      verifiedContact: z.object({ enabled: z.boolean() }), goodStanding: z.object({ enabled: z.boolean() }),
      countries: z.object({ enabled: z.boolean(), value: z.array(z.string().length(2).transform((s) => s.toUpperCase())).max(250) }),
      extra: z.object({ enabled: z.boolean(), text: z.string().max(500) }),
    }), req.body);
    if (r.countries.value.some((c) => !isCountry(c))) throw badRequest("invalid_country");
    await putSetting(req, "creator.rules", r);
    return { rules: r };
  });

  app.get("/admin/creator/applications", { preHandler: requirePermission("creators.manage") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["new", "in_review", "approved", "rejected", "needs_info", "withdrawn", "open", "all"]).default("open") }), req.query);
    const where = q.status === "all" ? sql`` : q.status === "open" ? sql`WHERE a.status IN ('new','in_review','needs_info')` : sql`WHERE a.status = ${q.status}`;
    const rows = (await db.execute(sql`
      SELECT a.id, a.status, a.category, a.display_name AS "displayName", a.country, a.follower_count AS "followerCount", a.view_count::bigint AS "viewCount",
        a.auto_decided AS "autoDecided", a.created_at AS "createdAt", a.decided_at AS "decidedAt", ${userCardSql("u")} AS "user"
      FROM creator_applications a JOIN users u ON u.id = a.user_id ${where} ORDER BY a.created_at DESC LIMIT 200`)).rows;
    const [counts] = (await db.execute(sql`SELECT
        count(*) FILTER (WHERE status = 'new')::int AS new, count(*) FILTER (WHERE status = 'in_review')::int AS in_review,
        count(*) FILTER (WHERE status = 'needs_info')::int AS needs_info, count(*) FILTER (WHERE status = 'approved')::int AS approved,
        count(*) FILTER (WHERE status = 'rejected')::int AS rejected FROM creator_applications`)).rows;
    return { items: rows, counts };
  });
  app.get("/admin/creator/applications/:id", { preHandler: requirePermission("creators.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [a] = await db.select().from(CA).where(eq(CA.id, id));
    if (!a) throw notFound();
    const [user] = (await db.execute(sql`SELECT u.id, u.username, u.display_name AS "displayName", u.avatar_url AS "avatarUrl", u.country, u.status,
      u.follower_count AS "followerCount", u.post_count AS "postCount", u.created_at AS "createdAt", u.verified_type AS "verifiedType",
      u.email_verified_at IS NOT NULL OR u.phone_verified_at IS NOT NULL AS "contactVerified" FROM users u WHERE u.id = ${a.userId}`)).rows;
    const [current, posts, history, membership, reports] = await Promise.all([
      eligibility(a.userId),
      db.execute(sql`SELECT id, type, left(body, 120) AS body, view_count AS views, like_count AS likes, created_at AS "createdAt" FROM posts WHERE author_id = ${a.userId} AND status = 'published' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 8`).then((r) => r.rows),
      db.select({ id: CA.id, status: CA.status, createdAt: CA.createdAt, decisionReason: CA.decisionReason }).from(CA).where(eq(CA.userId, a.userId)).orderBy(desc(CA.createdAt)).limit(10),
      db.select().from(CP).where(eq(CP.userId, a.userId)).then((r) => r[0] ?? null),
      db.execute(sql`SELECT reason, status, created_at AS "createdAt" FROM reports WHERE target_type = 'user' AND target_id = ${a.userId} ORDER BY created_at DESC LIMIT 10`).then((r) => r.rows),
    ]);
    return { application: a, user, current, posts, history, membership, reports };
  });
  app.post("/admin/creator/applications/:id/decide", { preHandler: requirePermission("creators.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ action: z.enum(["in_review", "approve", "reject", "needs_info"]), reason: z.string().trim().max(1000).optional(), infoRequest: z.string().trim().min(5).max(1000).optional() }), req.body);
    if ((b.action === "reject" || b.action === "approve") && !(b.reason && b.reason.length >= 3)) throw badRequest("reason_required");
    if (b.action === "needs_info" && !b.infoRequest) throw badRequest("info_request_required");
    const status = { in_review: "in_review", approve: "approved", reject: "rejected", needs_info: "needs_info" }[b.action];
    const out = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(CA).where(eq(CA.id, id)).for("update");
      if (!before) throw notFound();
      if (!["new", "in_review", "needs_info"].includes(before.status)) throw conflict("application_closed");
      const final = b.action === "approve" || b.action === "reject";
      const [a] = await tx.update(CA).set({
        status, reviewerId: me(req).id, updatedAt: new Date(),
        ...(b.reason ? { decisionReason: b.reason } : {}), ...(b.infoRequest ? { infoRequest: b.infoRequest } : {}), ...(final ? { decidedAt: new Date() } : {}),
      }).where(eq(CA.id, id)).returning();
      // لا تُمنح العضوية إلا بعد تسجيل قرار القبول في الطلب
      if (b.action === "approve") {
        await tx.insert(CP).values({ userId: a.userId, category: a.category, status: "active", applicationId: a.id, decidedBy: me(req).id, decidedAt: new Date() })
          .onConflictDoUpdate({ target: CP.userId, set: { status: "active", category: a.category, applicationId: a.id, decidedBy: me(req).id, decidedAt: new Date() } });
      }
      await adminAudit(req, `creator_application.${b.action}`, "creator_application", id, { status, reason: b.reason, infoRequest: b.infoRequest }, { status: before.status }, tx);
      return a;
    });
    if (b.action !== "in_review") await notify({ userId: out.userId, type: "creator_application", entityType: "creator_application", entityId: out.id, data: { status: out.status } });
    return { application: out };
  });
  app.post("/admin/creator/applications/:id/note", { preHandler: requirePermission("creators.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { note } = parse(z.object({ note: z.string().trim().max(2000) }), req.body);
    const [a] = await db.update(CA).set({ adminNote: note, updatedAt: new Date() }).where(eq(CA.id, id)).returning();
    if (!a) throw notFound();
    await adminAudit(req, "creator_application.note", "creator_application", id, { note });
    return { application: a };
  });
  /** الأعضاء: تعليق/إلغاء/إعادة تفعيل العضوية */
  app.get("/admin/creator/members", { preHandler: requirePermission("creators.manage") }, async () => ({
    items: (await db.execute(sql`SELECT cp.user_id AS "userId", cp.status, cp.category, cp.created_at AS "createdAt", cp.decided_at AS "decidedAt", cp.kyc_status AS "kycStatus", cp.payout_eligible AS "payoutEligible",
      ${userCardSql("u")} AS "user", u.follower_count AS "followerCount" FROM creator_profiles cp JOIN users u ON u.id = cp.user_id ORDER BY cp.created_at DESC LIMIT 300`)).rows,
  }));
  /** تعيين مبدع مباشرة من الإدارة بتجاوز الشروط: بسبب مسجَّل، ويُغلق أي طلب مفتوح لنفس الحساب */
  app.post("/admin/creator/grant", { preHandler: requirePermission("creators.manage") }, async (req) => {
    const b = parse(z.object({ username: z.string().trim().min(1).max(64).transform((s) => s.replace(/^@/, "")), category: z.string().trim().min(2).max(40).default("general"), reason: z.string().trim().min(3).max(500) }), req.body);
    const [u] = await db.select({ id: U.id, status: U.status }).from(U).where(sql`lower(${U.username}) = lower(${b.username})`);
    if (!u) throw notFound("user_not_found");
    if (u.status !== "active") throw conflict("account_not_active");
    const cp = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(CP).where(eq(CP.userId, u.id)).for("update");
      if (before?.status === "active") throw conflict("already_creator");
      const set = { status: "active", category: b.category, decidedBy: me(req).id, decidedAt: new Date() };
      const [row] = await tx.insert(CP).values({ userId: u.id, ...set }).onConflictDoUpdate({ target: CP.userId, set }).returning();
      await tx.update(CA).set({ status: "approved", reviewerId: me(req).id, decisionReason: b.reason, decidedAt: new Date(), updatedAt: new Date() }).where(and(eq(CA.userId, u.id), inArray(CA.status, ["new", "in_review", "needs_info"])));
      await adminAudit(req, "creator.grant", "user", u.id, { category: b.category, reason: b.reason, bypassedRules: true }, { status: before?.status ?? null }, tx);
      return row;
    });
    await notify({ userId: u.id, type: "creator_application", entityType: "creator_membership", entityId: u.id, data: { status: "active" } });
    return { membership: cp };
  });
  app.post("/admin/creator/members/:id", { preHandler: requirePermission("creators.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ status: z.enum(["active", "suspended", "revoked"]), reason: z.string().trim().min(3).max(500) }), req.body);
    const [before] = await db.select().from(CP).where(eq(CP.userId, id));
    if (!before) throw notFound();
    const [cp] = await db.update(CP).set({ status: b.status, decidedBy: me(req).id, decidedAt: new Date() }).where(eq(CP.userId, id)).returning();
    await adminAudit(req, `creator.${b.status}`, "user", id, b, { status: before.status });
    await notify({ userId: id, type: "creator_application", entityType: "creator_membership", entityId: id, data: { status: b.status } });
    return { membership: cp };
  });

  // ───────── وضع المحفظة في تطبيق الهاتف ─────────
  app.get("/admin/wallet/mobile", { preHandler: requirePermission("finance.view") }, async () => ({ settings: await getSetting("wallet.mobile", WALLET_MOBILE_DEFAULTS) }));
  app.put("/admin/wallet/mobile", { preHandler: requirePermission("finance.manage") }, async (req) => {
    const b = parse(z.object({ mode: z.enum(["web_link", "iap", "view_only"]), webUrl: z.string().url().max(300).refine((u) => u.startsWith("https://"), "https_required") }), req.body);
    await putSetting(req, "wallet.mobile", b);
    return { settings: b };
  });

  // سجل إجراءات هذه الأقسام (يُعرض أيضاً في سجل التدقيق العام)
  app.get("/admin/identity/audit", { preHandler: requirePermission("audit.view") }, async () => ({
    items: await db.select().from(schema.auditLogs).where(inArray(sql`split_part(${schema.auditLogs.action}, '.', 1)`, ["country", "avatar_asset", "creator_application", "creator", "setting"]))
      .orderBy(desc(schema.auditLogs.createdAt)).limit(100),
  }));
}
