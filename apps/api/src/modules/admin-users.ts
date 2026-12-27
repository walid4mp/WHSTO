import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, count, desc, eq, ilike, inArray, isNull, lt, or, sql, sum } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { can, invalidateGrants, NON_GRANTABLE, PERMISSIONS, requirePermission, type Permission } from "../lib/rbac.js";
import { adminAudit } from "../lib/audit.js";
import { userCard } from "../lib/social.js";
import { likeEscape } from "../lib/validate.js";
import { removeContent, restoreContent } from "./admin-moderation.js";

/**
 * الملف الإداري للحساب: الأرقام الحقيقية منفصلة عن التعديلات الإدارية، نشاط الحساب، تعديل البيانات المسموح بها،
 * إعادة حساب العدادات من مصادرها (تصحيح الأخطاء والبيانات المهاجرة)، والصلاحيات الخاصة المؤقتة.
 * وكذلك إدارة المحتوى (المنشورات، الريلز، القصص، التعليقات، المجموعات) والوسوم. كل إجراء يُسجَّل في سجل التدقيق.
 */
const U = schema.users, P = schema.posts, A = schema.auditLogs;
export const levelFor = (xp: number) => Math.floor(Math.sqrt(Math.max(xp, 0) / 100)) + 1;

/** لا يستطيع أحد المساس بحساب المدير العام إلا مدير عام، ولا يعدّل مدير حسابه هو بهذه الأدوات */
async function target(req: import("fastify").FastifyRequest, id: string) {
  const [u] = await db.select().from(U).where(eq(U.id, id));
  if (!u || u.status === "deleted") throw notFound();
  if (u.adminRole === "super_admin" && me(req).adminRole !== "super_admin") throw forbidden("cannot_target_super_admin");
  return u;
}

export default async function adminUserRoutes(app: FastifyInstance) {
  // ── نظرة شاملة على الحساب ──
  app.get("/admin/users/:id/overview", { preHandler: requirePermission("users.view") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [u] = await db.select().from(U).where(eq(U.id, id));
    if (!u) throw notFound();
    const C = schema.comments, MA = schema.moderationActions, G = schema.adminGrants;
    const [views, recentPosts, recentComments, moderation, auditRows, grants, reportsAgainst, reportsBy] = await Promise.all([
      db.select({ real: sum(P.viewCount), boost: sum(P.viewBoost) }).from(P).where(and(eq(P.authorId, id), isNull(P.deletedAt))),
      db.select({ id: P.id, type: P.type, status: P.status, body: P.body, createdAt: P.createdAt, likes: P.likeCount, comments: P.commentCount, views: P.viewCount, viewBoost: P.viewBoost })
        .from(P).where(eq(P.authorId, id)).orderBy(desc(P.createdAt)).limit(12),
      db.select({ id: C.id, postId: C.postId, body: C.body, status: C.status, createdAt: C.createdAt }).from(C).where(eq(C.authorId, id)).orderBy(desc(C.createdAt)).limit(12),
      db.select().from(MA).where(eq(MA.userId, id)).orderBy(desc(MA.createdAt)).limit(30),
      db.select({ a: A, actor: { id: U.id, username: U.username } }).from(A).leftJoin(U, eq(U.id, A.actorId))
        .where(or(and(eq(A.targetType, "user"), eq(A.targetId, id)), eq(A.actorId, id))).orderBy(desc(A.id)).limit(40),
      db.select({ g: G, by: { id: U.id, username: U.username } }).from(G).leftJoin(U, eq(U.id, G.grantedBy)).where(eq(G.userId, id)).orderBy(desc(G.createdAt)).limit(50),
      db.select({ n: count() }).from(schema.reports).where(or(eq(schema.reports.ownerId, id), and(eq(schema.reports.targetType, "user"), eq(schema.reports.targetId, id)))),
      db.select({ n: count() }).from(schema.reports).where(eq(schema.reports.reporterId, id)),
    ]);
    const vr = Number(views[0]?.real ?? 0), vb = Number(views[0]?.boost ?? 0);
    const now = Date.now();
    return {
      stats: {
        followers: { real: u.followerCount, boost: u.followerBoost, shown: u.followerCount + u.followerBoost },
        following: { real: u.followingCount, boost: u.followingBoost, shown: u.followingCount + u.followingBoost },
        posts: { real: u.postCount, boost: u.postBoost, shown: u.postCount + u.postBoost },
        views: { real: vr, boost: vb, shown: vr + vb },
        points: { real: u.xp, boost: u.xpBoost, shown: u.xp + u.xpBoost },
        level: { real: u.level, shown: u.xpBoost ? levelFor(u.xp + u.xpBoost) : u.level },
      },
      state: { status: u.status, statusReason: u.statusReason, suspendedUntil: u.suspendedUntil, limitedUntil: u.limitedUntil, limitedReason: u.limitedReason, verifiedType: u.verifiedType, verifiedUntil: u.verifiedUntil, isVip: u.isVip, vipUntil: u.vipUntil, adminRole: u.adminRole },
      profile: { displayName: u.displayName, bio: u.bio, website: u.website, location: u.location, avatarUrl: u.avatarUrl, coverUrl: u.coverUrl, isPrivate: u.isPrivate },
      activity: { lastSeenAt: u.lastSeenAt, createdAt: u.createdAt, recentPosts: recentPosts.map((p) => ({ ...p, body: (p.body ?? "").slice(0, 160) })), recentComments: recentComments.map((c) => ({ ...c, body: c.body.slice(0, 160) })), reportsAgainst: reportsAgainst[0]?.n ?? 0, reportsBy: reportsBy[0]?.n ?? 0 },
      moderation,
      audit: auditRows.map((r) => ({ ...r.a, id: Number(r.a.id), actor: r.actor, mine: r.a.actorId === id })),
      grants: grants.map((r) => ({ ...r.g, by: r.by, active: !r.g.revokedAt && (!r.g.expiresAt || r.g.expiresAt.getTime() > now) })),
      grantable: u.adminRole ? PERMISSIONS.filter((p) => !NON_GRANTABLE.includes(p)) : [],
    };
  });

  // ── تعديل البيانات المسموح بها (الاسم، النبذة، الموقع الإلكتروني، المكان، الخصوصية، إزالة صورة/غلاف مخالف) ──
  app.patch("/admin/users/:id/profile", { preHandler: requirePermission("users.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      displayName: z.string().trim().min(1).max(60).optional(),
      bio: z.string().max(500).optional(),
      website: z.string().trim().max(200).url().or(z.literal("")).optional(),
      location: z.string().trim().max(80).optional(),
      isPrivate: z.boolean().optional(),
      removeAvatar: z.boolean().optional(),
      removeCover: z.boolean().optional(),
      reason: z.string().trim().min(3).max(500),
    }), req.body);
    const u = await target(req, id);
    const patch: Partial<typeof U.$inferInsert> = {};
    if (b.displayName !== undefined) patch.displayName = b.displayName;
    if (b.bio !== undefined) patch.bio = b.bio;
    if (b.website !== undefined) patch.website = b.website || null;
    if (b.location !== undefined) patch.location = b.location || null;
    if (b.isPrivate !== undefined) patch.isPrivate = b.isPrivate;
    if (b.removeAvatar) { patch.avatarUrl = null; patch.avatarAssetId = null; }
    if (b.removeCover) patch.coverUrl = null;
    if (!Object.keys(patch).length) throw badRequest("nothing_to_change");
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, (u as Record<string, unknown>)[k] ?? null]));
    await db.update(U).set(patch).where(eq(U.id, id));
    await adminAudit(req, "user.profile_edit", "user", id, { ...patch, reason: b.reason }, before);
    return { ok: true };
  });

  // ── إعادة حساب العدادات الحقيقية من مصادرها (لا تمس الزيادات الإدارية) ──
  app.post("/admin/users/:id/recount", { preHandler: requirePermission("stats.adjust") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(300) }), req.body);
    const u = await target(req, id);
    const F = schema.follows;
    const [[fol], [fing], [posts], [xp]] = await Promise.all([
      db.select({ n: count() }).from(F).where(and(eq(F.followeeId, id), eq(F.status, "accepted"))),
      db.select({ n: count() }).from(F).where(and(eq(F.followerId, id), eq(F.status, "accepted"))),
      db.select({ n: count() }).from(P).where(and(eq(P.authorId, id), eq(P.status, "published"), isNull(P.deletedAt))),
      db.select({ n: sum(schema.xpEvents.amount) }).from(schema.xpEvents).where(eq(schema.xpEvents.userId, id)),
    ]);
    const next = { followerCount: fol.n, followingCount: fing.n, postCount: posts.n, xp: Math.max(Number(xp.n ?? 0), 0) };
    const after = { ...next, level: levelFor(next.xp) };
    const before = { followerCount: u.followerCount, followingCount: u.followingCount, postCount: u.postCount, xp: u.xp, level: u.level };
    await db.update(U).set(after).where(eq(U.id, id));
    const changed = Object.keys(after).filter((k) => (after as Record<string, number>)[k] !== (before as Record<string, number>)[k]);
    await adminAudit(req, "stats.recount", "user", id, { ...after, changed, reason }, before);
    return { before, after, changed };
  });

  // ── صلاحيات خاصة مؤقتة لموظف (فوق صلاحيات دوره) ──
  app.post("/admin/users/:id/grants", { preHandler: requirePermission("users.roles") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ permission: z.enum(PERMISSIONS), days: z.number().int().min(1).max(365).optional(), reason: z.string().trim().min(3).max(500) }), req.body);
    if (id === me(req).id) throw forbidden("cannot_target_self");
    const u = await target(req, id);
    if (!u.adminRole) throw badRequest("not_staff");
    if (NON_GRANTABLE.includes(b.permission as Permission)) throw forbidden("not_grantable");
    if (await can({ id: u.id, adminRole: u.adminRole }, b.permission)) throw badRequest("already_has_permission");
    const expiresAt = b.days ? new Date(Date.now() + b.days * 86400_000) : null;
    const [g] = await db.insert(schema.adminGrants).values({ userId: id, permission: b.permission, expiresAt, reason: b.reason, grantedBy: me(req).id }).returning();
    invalidateGrants(id);
    await adminAudit(req, "grant.add", "user", id, { permission: b.permission, expiresAt, reason: b.reason, grantId: g.id }, null);
    return { grant: g };
  });
  app.delete("/admin/users/:id/grants/:gid", { preHandler: requirePermission("users.roles") }, async (req) => {
    const { id, gid } = parse(z.object({ id: z.string().uuid(), gid: z.string().uuid() }), req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body ?? {});
    const G = schema.adminGrants;
    const [g] = await db.select().from(G).where(and(eq(G.id, gid), eq(G.userId, id)));
    if (!g) throw notFound();
    if (g.revokedAt) return { ok: true };
    await db.update(G).set({ revokedAt: new Date(), revokedBy: me(req).id }).where(eq(G.id, gid));
    invalidateGrants(id);
    await adminAudit(req, "grant.revoke", "user", id, { permission: g.permission, grantId: gid, reason }, { expiresAt: g.expiresAt });
    return { ok: true };
  });

  // ── إدارة المحتوى ──
  const contentQuery = z.object({
    type: z.enum(["post", "reel", "story", "comment", "community"]).default("post"),
    q: z.string().trim().max(100).optional(),
    status: z.enum(["all", "active", "removed"]).default("all"),
    author: z.string().trim().max(60).optional(),
    before: z.string().datetime().optional(),
  });
  app.get("/admin/content", { preHandler: requirePermission("content.view") }, async (req) => {
    const q = parse(contentQuery, req.query);
    const like = q.q ? `%${likeEscape(q.q)}%` : null;
    const before = q.before ? new Date(q.before) : null;
    let authorId: string | null = null;
    if (q.author) {
      const [a] = await db.select({ id: U.id }).from(U).where(/^[0-9a-f-]{36}$/.test(q.author) ? eq(U.id, q.author) : eq(sql`lower(${U.username})`, q.author.replace(/^@/, "").toLowerCase()));
      if (!a) return { items: [], nextBefore: null };
      authorId = a.id;
    }
    type Row = { id: string; type: string; status: string; text: string; ownerId: string; createdAt: Date; stats: Record<string, number> };
    let rows: Row[] = [];
    if (q.type === "post" || q.type === "reel") {
      const r = await db.select().from(P).where(and(q.type === "reel" ? eq(P.type, "reel") : sql`${P.type} <> 'reel'`, isNull(P.deletedAt),
        q.status === "removed" ? eq(P.status, "removed") : q.status === "active" ? eq(P.status, "published") : inArray(P.status, ["published", "removed"]),
        like ? ilike(P.body, like) : undefined, authorId ? eq(P.authorId, authorId) : undefined, before ? lt(P.createdAt, before) : undefined)).orderBy(desc(P.createdAt)).limit(51);
      rows = r.map((p) => ({ id: p.id, type: p.type, status: p.status === "published" ? "active" : p.status, text: p.body ?? "", ownerId: p.authorId, createdAt: p.createdAt, stats: { likes: p.likeCount, comments: p.commentCount, views: p.viewCount, featured: p.isFeatured ? 1 : 0 } }));
    } else if (q.type === "story") {
      const S = schema.stories;
      const r = await db.select().from(S).where(and(q.status === "removed" ? sql`${S.deletedAt} IS NOT NULL` : q.status === "active" ? isNull(S.deletedAt) : undefined,
        authorId ? eq(S.authorId, authorId) : undefined, before ? lt(S.createdAt, before) : undefined)).orderBy(desc(S.createdAt)).limit(51);
      rows = r.map((s) => ({ id: s.id, type: "story", status: s.deletedAt ? "removed" : "active", text: s.text ?? "", ownerId: s.authorId, createdAt: s.createdAt, stats: { views: s.viewCount } }));
    } else if (q.type === "comment") {
      const C = schema.comments;
      const r = await db.select().from(C).where(and(q.status === "removed" ? eq(C.status, "removed") : q.status === "active" ? eq(C.status, "visible") : undefined,
        like ? ilike(C.body, like) : undefined, authorId ? eq(C.authorId, authorId) : undefined, before ? lt(C.createdAt, before) : undefined)).orderBy(desc(C.createdAt)).limit(51);
      rows = r.map((c) => ({ id: c.id, type: "comment", status: c.status === "visible" ? "active" : "removed", text: c.body, ownerId: c.authorId, createdAt: c.createdAt, stats: { likes: c.likeCount }, postId: c.postId } as Row));
    } else {
      const CO = schema.communities;
      const r = await db.select().from(CO).where(and(q.status === "removed" ? eq(CO.status, "suspended") : q.status === "active" ? eq(CO.status, "active") : undefined,
        like ? or(ilike(CO.name, like), ilike(CO.slug, like)) : undefined, authorId ? eq(CO.ownerId, authorId) : undefined, before ? lt(CO.createdAt, before) : undefined)).orderBy(desc(CO.createdAt)).limit(51);
      rows = r.map((c) => ({ id: c.id, type: "community", status: c.status === "active" ? "active" : "removed", text: `${c.name} (/${c.slug})`, ownerId: c.ownerId, createdAt: c.createdAt, stats: { members: c.memberCount } }));
    }
    const page = rows.slice(0, 50);
    const ownerIds = [...new Set(page.map((r) => r.ownerId))];
    const owners = ownerIds.length ? await db.select(userCard).from(U).where(inArray(U.id, ownerIds)) : [];
    const ids = page.map((r) => r.id);
    const rep = ids.length ? await db.select({ id: schema.reports.targetId, n: count() }).from(schema.reports).where(and(inArray(schema.reports.targetId, ids), eq(schema.reports.status, "open"))).groupBy(schema.reports.targetId) : [];
    const repMap = new Map(rep.map((r) => [r.id, r.n]));
    return {
      items: page.map((r) => ({ ...r, text: r.text.slice(0, 200), owner: owners.find((o) => o.id === r.ownerId) ?? null, openReports: repMap.get(r.id) ?? 0 })),
      nextBefore: rows.length > 50 ? page[page.length - 1].createdAt.toISOString() : null,
    };
  });

  app.post("/admin/content/:type/:id/:action", { preHandler: requirePermission("content.moderate") }, async (req) => {
    const p = parse(z.object({ type: z.enum(["post", "reel", "story", "comment", "community"]), id: z.string().uuid(), action: z.enum(["remove", "restore"]) }), req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(1000) }), req.body);
    const type = p.type === "reel" ? "post" : p.type;
    if (type === "community") {
      const CO = schema.communities;
      const [c] = await db.select({ status: CO.status }).from(CO).where(eq(CO.id, p.id));
      if (!c) throw notFound();
      const status = p.action === "remove" ? "suspended" : "active";
      await db.update(CO).set({ status }).where(eq(CO.id, p.id));
      await adminAudit(req, `community.${p.action}`, "community", p.id, { status, reason }, c);
      return { ok: true };
    }
    const exists = await (async () => {
      switch (type) {
        case "post": return (await db.select({ s: P.status }).from(P).where(eq(P.id, p.id)))[0];
        case "story": return (await db.select({ s: schema.stories.deletedAt }).from(schema.stories).where(eq(schema.stories.id, p.id)))[0];
        default: return (await db.select({ s: schema.comments.status }).from(schema.comments).where(eq(schema.comments.id, p.id)))[0];
      }
    })();
    if (!exists) throw notFound();
    if (p.action === "remove") await removeContent(type, p.id, reason, {}, me(req).id);
    else await restoreContent(type, p.id, {});
    await adminAudit(req, `${type}.${p.action}`, type, p.id, { reason }, { state: exists.s });
    return { ok: true };
  });

  // ── الوسوم: البحث وحجب/فك حجب وسم (الوسم المحجوب يختفي من الرائج وصفحة الوسم) ──
  app.get("/admin/hashtags", { preHandler: requirePermission("content.view") }, async (req) => {
    const q = parse(z.object({ q: z.string().trim().max(100).optional(), blocked: z.enum(["1", "0"]).optional() }), req.query);
    const H = schema.hashtags;
    const items = await db.select().from(H).where(and(q.q ? ilike(H.tag, `%${likeEscape(q.q.replace(/^#/, "").toLowerCase())}%`) : undefined, q.blocked ? eq(H.isBlocked, q.blocked === "1") : undefined))
      .orderBy(desc(H.postCount)).limit(100);
    return { items };
  });
  app.post("/admin/hashtags/:id", { preHandler: requirePermission("content.moderate") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ blocked: z.boolean(), reason: z.string().trim().min(3).max(500) }), req.body);
    const H = schema.hashtags;
    const [h] = await db.select().from(H).where(eq(H.id, id));
    if (!h) throw notFound();
    await db.update(H).set({ isBlocked: b.blocked }).where(eq(H.id, id));
    await adminAudit(req, b.blocked ? "hashtag.block" : "hashtag.unblock", "hashtag", id, { tag: h.tag, isBlocked: b.blocked, reason: b.reason }, { isBlocked: h.isBlocked });
    return { ok: true };
  });
}
