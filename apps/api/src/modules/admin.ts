import type { FastifyInstance } from "fastify";
import { storeGiftAsset, validateGiftAsset } from "../lib/gift-assets.js";
import { z } from "zod";
import { and, desc, eq, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, me } from "../lib/auth.js";
import { parse, idParam, likeEscape } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { hasPermission, permissionsFor, requirePermission, PERMISSIONS } from "../lib/rbac.js";
import { adminAudit } from "../lib/audit.js";
import { applyTx, coinsToDiamonds } from "../lib/wallet.js";
import { config } from "../config.js";
import { notify } from "../lib/notify.js";
import { sendMail } from "../lib/mailer.js";
import { getStripe } from "../lib/payments.js";
import { invalidateModerationCache } from "../lib/moderation.js";
import { AI_FEATURES, aiHealth, defaultProvider } from "../lib/ai.js";
import { mediaView } from "./media.js";
import { BG_KINDS, PERKS, enforceDecor } from "../lib/profile-perks.js";
import { cancelSubscriptionsNow } from "../lib/verification-billing.js";
import { VERIFICATION_ICONS, applyAfter, invalidateVerificationTypes, monthsFromNow, setVerification, verificationType } from "../lib/verification.js";
import { endLive } from "./live.js";
import { endCall } from "./calls.js";
import { userCard } from "../lib/social.js";
import { decodeCursor, encodeCursor } from "../lib/pagination.js";

const U = schema.users;
const zL = z.object({ ar: z.string().max(200), en: z.string().max(200), fr: z.string().max(200) });
const pick = <T extends Record<string, unknown>>(o: T | undefined, keys: (keyof T)[]) => (o ? Object.fromEntries(keys.map((k) => [k, o[k]])) : null);

async function revokeSessions(userId: string) {
  await db.update(schema.sessions).set({ revokedAt: new Date() }).where(and(eq(schema.sessions.userId, userId), isNull(schema.sessions.revokedAt)));
}

export default async function adminRoutes(app: FastifyInstance) {
  app.get("/admin/me", { preHandler: requireAuth }, async (req) => {
    const role = me(req).adminRole;
    if (!role) throw forbidden("not_admin");
    // المتجر معطّل على هذا الخادم؟ لا يظهر قسمه في لوحة الإدارة
    const store = app.hasRoute({ method: "GET", url: "/v1/store/admin/stores" });
    return { role, permissions: permissionsFor(role).filter((p) => store || !p.startsWith("store.")) };
  });

  // ── لوحة المعلومات: أرقام حقيقية فقط ──
  app.get("/admin/dashboard", { preHandler: requirePermission("dashboard.view") }, async (req) => {
    const r = (await db.execute(sql`SELECT
      (SELECT count(*) FROM users WHERE status <> 'deleted')::int AS "totalUsers",
      (SELECT count(*) FROM users WHERE created_at > now() - interval '1 day')::int AS "newUsers24h",
      (SELECT count(*) FROM users WHERE created_at > now() - interval '7 days')::int AS "newUsers7d",
      (SELECT count(*) FROM users WHERE last_seen_at > now() - interval '1 day')::int AS "activeUsers24h",
      (SELECT count(*) FROM posts WHERE created_at > now() - interval '1 day' AND status = 'published')::int AS "posts24h",
      (SELECT count(*) FROM reports WHERE status = 'open')::int AS "openReports",
      (SELECT count(*) FROM live_streams WHERE status = 'live')::int AS "liveNow",
      (SELECT count(*) FROM verification_requests WHERE status = 'pending')::int AS "pendingVerifications",
      (SELECT count(*) FROM payout_requests WHERE status = 'requested')::int AS "pendingPayouts",
      (SELECT count(*) FROM campaigns WHERE status = 'pending_review')::int AS "pendingCampaigns",
      (SELECT count(*) FROM voice_rooms WHERE status = 'open')::int AS "voiceRoomsOpen",
      (SELECT count(*) FROM calls WHERE status IN ('ringing','active'))::int AS "callsActive",
      (SELECT count(*) FROM calls WHERE created_at > now() - interval '1 day')::int AS "calls24h",
      (SELECT count(*) FROM game_sessions WHERE status IN ('waiting','playing'))::int AS "gamesActive",
      (SELECT count(*) FROM game_sessions WHERE created_at > now() - interval '1 day')::int AS "games24h",
      (SELECT count(*) FROM gift_transactions WHERE created_at > now() - interval '1 day')::int AS "gifts24h",
      (SELECT coalesce(sum(coins_spent),0) FROM gift_transactions WHERE created_at > now() - interval '1 day')::bigint AS "giftCoins24h"`)).rows[0];
    const canFinance = hasPermission(me(req).adminRole, "finance.view");
    const finance = canFinance ? (await db.execute(sql`SELECT currency, count(*)::int AS payments, sum(amount_cents)::bigint AS "grossCents" FROM payments WHERE status = 'succeeded' AND created_at > now() - interval '30 days' GROUP BY currency`)).rows : null;
    const ai = hasPermission(me(req).adminRole, "ai.view") ? (await db.execute(sql`SELECT count(*)::int AS requests, COALESCE(sum(cost_micros),0)::bigint AS "costMicros" FROM ai_usage WHERE created_at > now() - interval '30 days'`)).rows[0] : null;
    const signups = (await db.execute(sql`SELECT created_at::date::text AS day, count(*)::int AS n FROM users WHERE created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`)).rows;
    return { stats: r, revenue30d: finance, ai30d: ai, signups30d: signups };
  });

  // ── المستخدمون ──
  app.get("/admin/users", { preHandler: requirePermission("users.view") }, async (req) => {
    const q = parse(z.object({ q: z.string().trim().max(100).optional(), status: z.enum(["active", "suspended", "banned", "deleted"]).optional(), role: z.string().max(32).optional(), cursor: z.string().optional() }), req.query);
    const c = decodeCursor(q.cursor);
    const raw = q.q?.trim(); const s = raw ? likeEscape(raw) : raw;
    const rows = await db.select({ id: U.id, username: U.username, displayName: U.displayName, email: U.email, phone: U.phone, status: U.status, adminRole: U.adminRole, verifiedType: U.verifiedType, isVip: U.isVip, followerCount: U.followerCount, createdAt: U.createdAt, lastSeenAt: U.lastSeenAt })
      .from(U).where(and(q.status ? eq(U.status, q.status) : undefined, q.role ? eq(U.adminRole, q.role as "admin") : undefined,
        s ? or(ilike(U.username, `%${s}%`), ilike(U.displayName, `%${s}%`), ilike(U.email, `%${s}%`), ilike(U.phone, `%${s}%`), raw && /^[0-9a-f-]{36}$/.test(raw) ? eq(U.id, raw) : undefined) : undefined,
        c ? or(lt(U.createdAt, c.date), and(eq(U.createdAt, c.date), lt(U.id, c.id))) : undefined))
      .orderBy(desc(U.createdAt), desc(U.id)).limit(51);
    const items = rows.slice(0, 50);
    const last = items[items.length - 1];
    return { items, nextCursor: rows.length > 50 && last ? encodeCursor(last.createdAt, last.id) : null };
  });
  app.get("/admin/users/:id", { preHandler: requirePermission("users.view") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [u] = await db.select().from(U).where(eq(U.id, id));
    if (!u) throw notFound();
    const { passwordHash: _p, totpSecretEnc: _t, recoveryCodesHash: _r, ...safe } = u;
    const [sessions, reports, security] = await Promise.all([
      db.select({ id: schema.sessions.id, device: schema.sessions.deviceName, ip: schema.sessions.ip, lastUsedAt: schema.sessions.lastUsedAt, createdAt: schema.sessions.createdAt }).from(schema.sessions).where(and(eq(schema.sessions.userId, id), isNull(schema.sessions.revokedAt))).limit(50),
      db.select().from(schema.reports).where(and(eq(schema.reports.targetType, "user"), eq(schema.reports.targetId, id))).orderBy(desc(schema.reports.createdAt)).limit(50),
      db.select().from(schema.securityEvents).where(eq(schema.securityEvents.userId, id)).orderBy(desc(schema.securityEvents.createdAt)).limit(50),
    ]);
    const wallet = hasPermission(me(req).adminRole, "finance.view") ? (await db.select().from(schema.wallets).where(eq(schema.wallets.userId, id)))[0] ?? null : undefined;
    return { user: safe, sessions, reports, securityEvents: security, wallet };
  });
  app.post("/admin/users/:id/status", { preHandler: requirePermission("users.ban") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ action: z.enum(["suspend", "ban", "restore"]), reason: z.string().trim().min(3).max(1000), days: z.number().int().min(1).max(365).optional() }), req.body);
    const [before] = await db.select().from(U).where(eq(U.id, id));
    if (!before || before.status === "deleted") throw notFound();
    if (id === me(req).id) throw forbidden("cannot_target_self");
    if (before.adminRole === "super_admin" && me(req).adminRole !== "super_admin") throw forbidden("cannot_target_super_admin");
    const patch = b.action === "restore" ? { status: "active" as const, statusReason: null, suspendedUntil: null }
      : b.action === "ban" ? { status: "banned" as const, statusReason: b.reason, suspendedUntil: null }
      : { status: "suspended" as const, statusReason: b.reason, suspendedUntil: new Date(Date.now() + (b.days ?? 7) * 86400_000) };
    await db.update(U).set(patch).where(eq(U.id, id));
    if (b.action !== "restore") await revokeSessions(id);
    await adminAudit(req, `user.${b.action}`, "user", id, { ...patch, reason: b.reason }, pick(before, ["status", "statusReason", "suspendedUntil"]));
    // إبلاغ صاحب الحساب بالبريد (حالة الحساب رسالة إلزامية لا تُوقف من الإعدادات)
    if (before.email) {
      const until = "suspendedUntil" in patch && patch.suspendedUntil ? patch.suspendedUntil.toISOString().slice(0, 10) : b.action === "ban" ? "—" : "";
      if (b.action === "restore" && before.status !== "active") sendMail(before.email, "reactivated", { name: before.displayName }, before.locale).catch(() => {});
      else if (b.action !== "restore") sendMail(before.email, "suspended", { reason: b.reason, until }, before.locale).catch(() => {});
    }
    return { ok: true };
  });
  app.post("/admin/users/:id/role", { preHandler: requirePermission("users.roles") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { role } = parse(z.object({ role: z.enum(schema.adminRole.enumValues).nullable() }), req.body);
    if (id === me(req).id) throw forbidden("cannot_change_own_role");
    const [before] = await db.select({ adminRole: U.adminRole, email: U.email }).from(U).where(eq(U.id, id));
    if (!before) throw notFound();
    if ((role === "super_admin" || before.adminRole === "super_admin") && me(req).adminRole !== "super_admin") throw forbidden();
    await db.update(U).set({ adminRole: role }).where(eq(U.id, id));
    await revokeSessions(id); // إعادة تسجيل الدخول لتطبيق الصلاحيات الجديدة
    await adminAudit(req, "user.role", "user", id, { adminRole: role }, { adminRole: before.adminRole });
    return { ok: true };
  });
  app.post("/admin/users/:id/vip", { preHandler: requirePermission("users.vip") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { isVip, days } = parse(z.object({ isVip: z.boolean(), days: z.number().int().min(1).max(3650).optional() }), req.body);
    const [before] = await db.select({ isVip: U.isVip, vipUntil: U.vipUntil }).from(U).where(eq(U.id, id));
    if (!before) throw notFound();
    const after = { isVip, vipUntil: isVip && days ? new Date(Date.now() + days * 86400_000) : null };
    await db.update(U).set(after).where(eq(U.id, id));
    await adminAudit(req, "user.vip", "user", id, after, before);
    return { ok: true };
  });
  /* ───────── صلاحيات الزينة المتحركة: منح وسحب (مؤقت أو دائم) ───────── */
  const PP = schema.profilePerks;
  const perkRow = (r: typeof PP.$inferSelect, by?: Map<string, string>) => ({
    id: r.id, userId: r.userId, perk: r.perk, kinds: r.kinds, expiresAt: r.expiresAt, note: r.note, createdAt: r.createdAt,
    revokedAt: r.revokedAt, grantedBy: r.grantedBy ? by?.get(r.grantedBy) ?? null : null, revokedBy: r.revokedBy ? by?.get(r.revokedBy) ?? null : null,
    active: !r.revokedAt && (!r.expiresAt || r.expiresAt > new Date()),
  });
  const adminNames = async (rows: Array<typeof PP.$inferSelect>) => {
    const ids = [...new Set(rows.flatMap((r) => [r.grantedBy, r.revokedBy]).filter((x): x is string => !!x))];
    const l = ids.length ? await db.select({ id: U.id, username: U.username }).from(U).where(inArray(U.id, ids)) : [];
    return new Map(l.map((x) => [x.id, x.username]));
  };
  app.get("/admin/users/:id/perks", { preHandler: requirePermission("users.view") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const rows = await db.select().from(PP).where(eq(PP.userId, id)).orderBy(desc(PP.createdAt));
    const by = await adminNames(rows);
    const [u] = await db.select({ avatarAnimUrl: U.avatarAnimUrl, profileBg: U.profileBg }).from(U).where(eq(U.id, id));
    if (!u) throw notFound();
    return { items: rows.map((r) => perkRow(r, by)), current: u, kinds: BG_KINDS, perks: PERKS };
  });
  app.get("/admin/perks", { preHandler: requirePermission("users.view") }, async (req) => {
    const q = parse(z.object({ active: z.enum(["true", "false"]).default("true") }), req.query);
    const where = q.active === "true" ? and(isNull(PP.revokedAt), or(isNull(PP.expiresAt), sql`${PP.expiresAt} > now()`)) : undefined;
    const rows = await db.select({ p: PP, user: userCard }).from(PP).innerJoin(U, eq(U.id, PP.userId)).where(where).orderBy(desc(PP.createdAt)).limit(200);
    const by = await adminNames(rows.map((r) => r.p));
    return { items: rows.map((r) => ({ ...perkRow(r.p, by), user: r.user })) };
  });
  app.post("/admin/users/:id/perks", { preHandler: requirePermission("users.perks") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      perk: z.enum(PERKS), kinds: z.array(z.enum(BG_KINDS)).max(BG_KINDS.length).default([]),
      days: z.number().int().min(1).max(3650).nullable().default(null), note: z.string().trim().max(300).optional(),
    }), req.body);
    const [u] = await db.select({ id: U.id }).from(U).where(eq(U.id, id));
    if (!u) throw notFound();
    if (b.perk === "animated_background" && !b.kinds.length) throw badRequest("kinds_required");
    const [row] = await db.insert(PP).values({
      userId: id, perk: b.perk, kinds: b.perk === "animated_background" ? [...new Set(b.kinds)] : [],
      expiresAt: b.days ? new Date(Date.now() + b.days * 86400_000) : null, note: b.note, grantedBy: me(req).id,
    }).returning();
    await adminAudit(req, "user.perk_grant", "user", id, { perkId: row.id, perk: row.perk, kinds: row.kinds, expiresAt: row.expiresAt });
    await notify({ userId: id, type: "perk_granted", entityType: "user", entityId: id, data: { perk: row.perk, kinds: row.kinds, expiresAt: row.expiresAt } }).catch(() => {});
    return { perk: perkRow(row) };
  });
  app.delete("/admin/perks/:id", { preHandler: requirePermission("users.perks") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [row] = await db.update(PP).set({ revokedAt: new Date(), revokedBy: me(req).id }).where(and(eq(PP.id, id), isNull(PP.revokedAt))).returning();
    if (!row) throw notFound();
    // السحب فوري: ما لم يعد مسموحاً يُزال من الملف الشخصي الآن
    await enforceDecor(row.userId);
    await adminAudit(req, "user.perk_revoke", "user", row.userId, { perkId: row.id, perk: row.perk });
    await notify({ userId: row.userId, type: "perk_revoked", entityType: "user", entityId: row.userId, data: { perk: row.perk } }).catch(() => {});
    return { perk: perkRow(row) };
  });
  app.post("/admin/users/:id/revoke-sessions", { preHandler: requirePermission("users.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await revokeSessions(id);
    await adminAudit(req, "user.revoke_sessions", "user", id);
    return { ok: true };
  });

  // ── البلاغات والمحتوى ──
  app.get("/admin/reports", { preHandler: requirePermission("reports.handle") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["open", "actioned", "dismissed"]).default("open"), targetType: z.string().max(24).optional() }), req.query);
    const rows = await db.select({ r: schema.reports, reporter: userCard }).from(schema.reports).leftJoin(U, eq(U.id, schema.reports.reporterId))
      .where(and(eq(schema.reports.status, q.status), q.targetType ? eq(schema.reports.targetType, q.targetType) : undefined)).orderBy(desc(schema.reports.createdAt)).limit(100);
    // تجميع البلاغات حسب الهدف لتسهيل الأولوية
    const counts = await db.execute(sql`SELECT target_type AS "targetType", target_id AS "targetId", count(*)::int AS n FROM reports WHERE status = 'open' GROUP BY 1, 2 ORDER BY n DESC LIMIT 50`);
    return { items: rows.map((r) => ({ ...r.r, reporter: r.reporter?.id ? r.reporter : { automated: true } })), hotTargets: counts.rows };
  });
  app.post("/admin/reports/:id/resolve", { preHandler: requirePermission("reports.handle") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ action: z.enum(["dismiss", "remove_content", "warn_user", "suspend_user", "ban_user"]), note: z.string().trim().min(3).max(1000) }), req.body);
    const [r] = await db.select().from(schema.reports).where(eq(schema.reports.id, id));
    if (!r) throw notFound();
    if (r.status !== "open") throw conflict("already_handled");
    const role = me(req).adminRole;
    if (b.action === "remove_content" && !hasPermission(role, "content.moderate")) throw forbidden();
    if ((b.action === "suspend_user" || b.action === "ban_user") && !hasPermission(role, "users.ban")) throw forbidden();
    let ownerId: string | null = r.targetType === "user" ? r.targetId : null;
    if (b.action === "remove_content") {
      if (r.targetType === "post") { const [p] = await db.update(schema.posts).set({ status: "removed", removedReason: b.note }).where(eq(schema.posts.id, r.targetId)).returning(); ownerId = p?.authorId ?? null; }
      else if (r.targetType === "comment") { const [c] = await db.update(schema.comments).set({ status: "removed" }).where(eq(schema.comments.id, r.targetId)).returning(); ownerId = c?.authorId ?? null; }
      else if (r.targetType === "story") { const [s] = await db.update(schema.stories).set({ deletedAt: new Date() }).where(eq(schema.stories.id, r.targetId)).returning(); ownerId = s?.authorId ?? null; }
      else if (r.targetType === "campaign") await db.update(schema.campaigns).set({ status: "paused" }).where(eq(schema.campaigns.id, r.targetId));
      else if (r.targetType === "game_room") {
        // غرفة لعب مخالفة: تُغلق نهائياً (تبقى بياناتها وسجلها للمراجعة)
        const [gr] = await db.select().from(schema.gameRooms).where(eq(schema.gameRooms.id, r.targetId));
        if (gr && gr.status !== "closed") { const { closeRoom } = await import("../lib/game-rooms.js"); await closeRoom(gr, "admin_report", me(req).id); }
        ownerId = gr?.ownerId ?? null;
      } else if (r.targetType === "game_message") {
        const [m] = await db.update(schema.gameRoomMessages).set({ deletedAt: new Date(), body: null }).where(eq(schema.gameRoomMessages.id, r.targetId)).returning();
        ownerId = m?.userId ?? null;
      }
      else throw badRequest("unsupported_target");
    }
    if ((b.action === "suspend_user" || b.action === "ban_user") && ownerId) {
      await db.update(U).set(b.action === "ban_user" ? { status: "banned", statusReason: b.note } : { status: "suspended", statusReason: b.note, suspendedUntil: new Date(Date.now() + 7 * 86400_000) }).where(eq(U.id, ownerId));
      await revokeSessions(ownerId);
    }
    if (ownerId && b.action !== "dismiss") await notify({ userId: ownerId, type: "moderation", entityType: r.targetType, entityId: r.targetId, data: { action: b.action, note: b.note } });
    // إغلاق كل البلاغات المفتوحة على نفس الهدف
    await db.update(schema.reports).set({ status: b.action === "dismiss" ? "dismissed" : "actioned", handledBy: me(req).id, resolution: `${b.action}: ${b.note}`, handledAt: new Date() })
      .where(and(eq(schema.reports.targetType, r.targetType), eq(schema.reports.targetId, r.targetId), eq(schema.reports.status, "open")));
    await adminAudit(req, `report.${b.action}`, r.targetType, r.targetId, { note: b.note, reportId: id });
    return { ok: true };
  });
  app.post("/admin/posts/:id/:action", { preHandler: requirePermission("content.moderate") }, async (req) => {
    const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(["remove", "restore", "feature", "unfeature"]) }), req.params);
    const { reason } = parse(z.object({ reason: z.string().max(1000).optional() }), req.body ?? {});
    if ((action === "feature" || action === "unfeature") && !hasPermission(me(req).adminRole, "content.feature")) throw forbidden();
    if (action === "remove" && !reason) throw badRequest("reason_required");
    const [before] = await db.select({ status: schema.posts.status, isFeatured: schema.posts.isFeatured }).from(schema.posts).where(eq(schema.posts.id, id));
    if (!before) throw notFound();
    const patch = action === "remove" ? { status: "removed" as const, removedReason: reason } : action === "restore" ? { status: "published" as const, removedReason: null } : { isFeatured: action === "feature" };
    await db.update(schema.posts).set(patch).where(eq(schema.posts.id, id));
    await adminAudit(req, `post.${action}`, "post", id, patch, before);
    return { ok: true };
  });

  // ── مراقبة البث المباشر ──
  app.get("/admin/live", { preHandler: requirePermission("live.monitor") }, async () => ({
    items: await db.select({ l: schema.liveStreams, host: userCard }).from(schema.liveStreams).innerJoin(U, eq(U.id, schema.liveStreams.hostId)).where(eq(schema.liveStreams.status, "live")).orderBy(desc(schema.liveStreams.startedAt)),
  }));
  app.post("/admin/live/:id/end", { preHandler: requirePermission("live.moderate") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
    await endLive(id, "moderation");
    await adminAudit(req, "live.end", "live", id, { reason });
    return { ok: true };
  });

  // ── المكالمات: بيانات وصفية فقط (لا يُسجَّل محتوى المكالمات) ──
  app.get("/admin/calls", { preHandler: requirePermission("live.monitor") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["active", "all"]).default("active") }), req.query);
    const CL = schema.calls;
    const rows = await db.select({
      c: { id: CL.id, media: CL.media, status: CL.status, createdAt: CL.createdAt, startedAt: CL.startedAt, endedAt: CL.endedAt, conversationId: CL.conversationId },
      initiator: userCard,
      invited: sql<number>`(SELECT count(*)::int FROM call_participants p WHERE p.call_id = ${CL.id})`,
      inCall: sql<number>`(SELECT count(*)::int FROM call_participants p WHERE p.call_id = ${CL.id} AND p.state = 'joined' AND p.left_at IS NULL)`,
    }).from(CL).innerJoin(U, eq(U.id, CL.initiatorId))
      .where(q.status === "active" ? inArray(CL.status, ["ringing", "active"]) : undefined).orderBy(desc(CL.createdAt)).limit(100);
    return { items: rows.map((r) => ({ ...r.c, initiator: r.initiator, invited: r.invited, inCall: r.inCall,
      durationSec: r.c.startedAt ? Math.round(((r.c.endedAt ?? new Date()).getTime() - r.c.startedAt.getTime()) / 1000) : 0 })) };
  });
  app.post("/admin/calls/:id/end", { preHandler: requirePermission("live.moderate") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
    const [c] = await db.select({ id: schema.calls.id }).from(schema.calls).where(eq(schema.calls.id, id));
    if (!c) throw notFound();
    await endCall(id, "ended");
    await adminAudit(req, "call.end", "call", id, { reason });
    return { ok: true };
  });

  // ── جلسات الألعاب ──
  // كل دور يملك live.monitor يملك games.monitor أيضاً؛ ويضاف مدير المحتوى المسؤول عن الألعاب
  app.get("/admin/games/sessions", { preHandler: requirePermission("games.monitor") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["waiting", "playing", "finished", "abandoned"]).optional(), kind: z.enum(["friend", "voice", "room", "match", "ai", "solo"]).optional() }), req.query);
    const GS = schema.gameSessions;
    const rows = await db.select({
      s: { id: GS.id, status: GS.status, kind: GS.kind, rated: GS.rated, roomId: GS.roomId, aiSeats: GS.aiSeats, createdAt: GS.createdAt, startedAt: GS.startedAt, finishedAt: GS.finishedAt, winnerId: GS.winnerId, voiceRoomId: GS.voiceRoomId, conversationId: GS.conversationId },
      game: { slug: schema.games.slug, name: schema.games.name },
      host: userCard,
      players: sql<{ id: string; displayName: string }[]>`(SELECT coalesce(json_agg(json_build_object('id', u.id, 'displayName', u.display_name) ORDER BY gp.seat), '[]'::json) FROM game_players gp JOIN users u ON u.id = gp.user_id WHERE gp.session_id = ${GS.id})`,
    }).from(GS).innerJoin(schema.games, eq(schema.games.id, GS.gameId)).innerJoin(U, eq(U.id, GS.hostId))
      .where(and(q.status ? eq(GS.status, q.status) : undefined, q.kind ? eq(GS.kind, q.kind) : undefined)).orderBy(desc(GS.createdAt)).limit(100);
    return { items: rows.map((r) => ({ ...r.s, game: r.game, host: r.host, players: r.players })) };
  });

  // ── المالية ──
  app.get("/admin/finance/packages", { preHandler: requirePermission("finance.view") }, async () => ({ items: await db.select().from(schema.rechargePackages).orderBy(schema.rechargePackages.sort) }));
  const zPkg = z.object({ sku: z.string().regex(/^[a-z0-9_.]{2,64}$/), coins: z.number().int().positive(), bonusCoins: z.number().int().min(0).default(0), priceCents: z.number().int().positive(), currency: z.string().length(3).toUpperCase().default("USD"), googleProductId: z.string().max(100).nullable().optional(), appleProductId: z.string().max(100).nullable().optional(), active: z.boolean().default(true), sort: z.number().int().default(0) });
  app.post("/admin/finance/packages", { preHandler: requirePermission("finance.manage") }, async (req) => {
    const b = parse(zPkg, req.body);
    const [p] = await db.insert(schema.rechargePackages).values(b).returning();
    await adminAudit(req, "package.create", "package", p.id, b);
    return { package: p };
  });
  app.patch("/admin/finance/packages/:id", { preHandler: requirePermission("finance.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(zPkg.partial(), req.body);
    const [before] = await db.select().from(schema.rechargePackages).where(eq(schema.rechargePackages.id, id));
    if (!before) throw notFound();
    const [p] = await db.update(schema.rechargePackages).set(b).where(eq(schema.rechargePackages.id, id)).returning();
    await adminAudit(req, "package.update", "package", id, b, before);
    return { package: p };
  });
  const zGift = z.object({
    slug: z.string().regex(/^[a-z0-9_-]{2,48}$/), name: zL, category: z.string().max(24).default("classic"), priceCoins: z.number().int().min(1).max(1_000_000),
    iconUrl: z.string().max(500), animationUrl: z.string().max(500).nullable().optional(), animFormat: z.enum(["svga", "none"]).default("none"),
    soundUrl: z.string().max(500).nullable().optional(), fullscreen: z.boolean().default(false), durationMs: z.number().int().min(300).max(20_000).nullable().optional(),
    rarity: z.string().max(16).default("common"), active: z.boolean().default(true), sort: z.number().int().default(0),
    availableFrom: z.string().datetime().nullable().optional(), availableUntil: z.string().datetime().nullable().optional(),
    source: z.string().regex(/^[a-z0-9_-]{2,24}$/).default("whsto"), licenseNote: z.string().max(500).nullable().optional(),
  });
  const giftVals = (b: Partial<z.infer<typeof zGift>>) => ({ ...b, availableFrom: b.availableFrom ? new Date(b.availableFrom) : b.availableFrom === null ? null : undefined, availableUntil: b.availableUntil ? new Date(b.availableUntil) : b.availableUntil === null ? null : undefined });
  /** هدية SVGA تحتاج ملف حركة؛ والتفعيل يتطلب أيقونة */
  const checkGift = (g: { animFormat?: string; animationUrl?: string | null; iconUrl?: string }) => {
    if (g.animFormat === "svga" && !g.animationUrl) throw badRequest("animation_required");
    if (g.iconUrl !== undefined && !g.iconUrl.trim()) throw badRequest("icon_required");
  };
  app.get("/admin/gifts", { preHandler: requirePermission("gifts.manage") }, async (req) => {
    const q = parse(z.object({ archived: z.enum(["true", "false"]).default("false") }), req.query);
    const rows = await db.select().from(schema.gifts).where(q.archived === "true" ? sql`${schema.gifts.archivedAt} IS NOT NULL` : isNull(schema.gifts.archivedAt)).orderBy(schema.gifts.sort, schema.gifts.priceCoins);
    const usage = (await db.execute(sql`SELECT gift_id AS "giftId", count(*)::int AS sends, coalesce(sum(quantity),0)::int AS quantity, coalesce(sum(coins_spent),0)::bigint AS coins FROM gift_transactions WHERE created_at > now() - interval '30 days' GROUP BY gift_id`)).rows as { giftId: string; sends: number; quantity: number; coins: string | number }[];
    const by = new Map(usage.map((u) => [u.giftId, u]));
    return { items: rows.map((g) => ({ ...g, sends30d: by.get(g.id)?.sends ?? 0, quantity30d: by.get(g.id)?.quantity ?? 0, coins30d: Number(by.get(g.id)?.coins ?? 0) })) };
  });
  app.post("/admin/gifts", { preHandler: requirePermission("gifts.manage") }, async (req) => {
    const b = parse(zGift, req.body); checkGift(b);
    const [g] = await db.insert(schema.gifts).values({ ...(giftVals(b) as typeof schema.gifts.$inferInsert), animationUrl: b.animationUrl ?? null, soundUrl: b.soundUrl ?? null, durationMs: b.durationMs ?? null, licenseNote: b.licenseNote ?? null,
      availableFrom: b.availableFrom ? new Date(b.availableFrom) : null, availableUntil: b.availableUntil ? new Date(b.availableUntil) : null,
      diamondsValue: coinsToDiamonds(b.priceCoins, config.DIAMONDS_PER_COIN_PERCENT) }).returning();
    await adminAudit(req, "gift.create", "gift", g.id, b);
    return { gift: g };
  });
  app.patch("/admin/gifts/:id", { preHandler: requirePermission("gifts.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    // الحقول غير المرسلة تبقى كما هي: لا نطبّق القيم الافتراضية في التعديل الجزئي (وإلا فُعّلت الهدية أو فقدت حركتها)
    const sent = new Set(Object.keys((req.body ?? {}) as object));
    const b = Object.fromEntries(Object.entries(parse(zGift.partial(), req.body)).filter(([k]) => sent.has(k))) as Partial<z.infer<typeof zGift>>;
    const [before] = await db.select().from(schema.gifts).where(eq(schema.gifts.id, id));
    if (!before) throw notFound();
    checkGift({ animFormat: b.animFormat ?? before.animFormat, animationUrl: b.animationUrl !== undefined ? b.animationUrl : before.animationUrl, iconUrl: b.iconUrl });
    if (b.active && before.archivedAt) throw badRequest("gift_archived");
    const [g] = await db.update(schema.gifts).set({ ...giftVals(b), updatedAt: new Date(), ...(b.priceCoins ? { diamondsValue: coinsToDiamonds(b.priceCoins, config.DIAMONDS_PER_COIN_PERCENT) } : {}) }).where(eq(schema.gifts.id, id)).returning();
    await adminAudit(req, "gift.update", "gift", id, b, before);
    return { gift: g };
  });
  /** حذف هدية: إن ارتبطت بمعاملات تُؤرشف (تختفي من المتجر ويبقى السجل المالي سليماً)، وإلا تُحذف نهائياً */
  app.delete("/admin/gifts/:id", { preHandler: requirePermission("gifts.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [before] = await db.select().from(schema.gifts).where(eq(schema.gifts.id, id));
    if (!before) throw notFound();
    const [used] = await db.select({ x: sql`1` }).from(schema.giftTransactions).where(eq(schema.giftTransactions.giftId, id)).limit(1);
    if (used) await db.update(schema.gifts).set({ archivedAt: new Date(), active: false, updatedAt: new Date() }).where(eq(schema.gifts.id, id));
    else await db.delete(schema.gifts).where(eq(schema.gifts.id, id));
    await adminAudit(req, used ? "gift.archive" : "gift.delete", "gift", id, {}, before);
    return { ok: true, archived: !!used };
  });
  app.post("/admin/gifts/:id/restore", { preHandler: requirePermission("gifts.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [g] = await db.update(schema.gifts).set({ archivedAt: null, updatedAt: new Date() }).where(eq(schema.gifts.id, id)).returning();
    if (!g) throw notFound();
    await adminAudit(req, "gift.restore", "gift", id, {});
    return { gift: g };
  });
  /** ترتيب الهدايا في المتجر حسب القائمة المرسلة */
  app.put("/admin/gifts/order", { preHandler: requirePermission("gifts.manage") }, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }), req.body);
    await db.transaction(async (tx) => { for (const [i, gid] of ids.entries()) await tx.update(schema.gifts).set({ sort: (i + 1) * 10 }).where(eq(schema.gifts.id, gid)); });
    await adminAudit(req, "gift.reorder", "gift", ids[0], { count: ids.length });
    return { ok: true };
  });
  /** رفع أصل هدية (أيقونة/حركة SVGA/صوت) بعد فحص محتواه الفعلي */
  app.post("/admin/gifts/assets", { preHandler: requirePermission("gifts.manage"), config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { kind } = parse(z.object({ kind: z.enum(["icon", "animation", "sound"]) }), req.query);
    const file = await req.file();
    if (!file) throw badRequest("no_file");
    const buf = await file.toBuffer();
    const v = validateGiftAsset(kind, new Uint8Array(buf));
    const url = await storeGiftAsset(buf, v.ext);
    await adminAudit(req, "gift.asset_upload", "gift", undefined, { kind, bytes: buf.length, url });
    return { url, ...v.meta };
  });
  /** سجل عمليات الإرسال والاستلام مع السياق */
  app.get("/admin/gifts/transactions", { preHandler: requirePermission("gifts.manage") }, async (req) => {
    const q = parse(z.object({ giftId: z.string().uuid().optional(), userId: z.string().uuid().optional(), context: z.enum(["live", "voice", "game", "chat", "post", "story", "profile"]).optional(), cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }), req.query);
    const GT = schema.giftTransactions, G = schema.gifts, U = schema.users;
    // شروط السياق ثابتة (لا مدخلات من المستخدم داخلها)
    const ctx: Record<string, string> = {
      live: "t.live_id IS NOT NULL", voice: "t.voice_room_id IS NOT NULL", game: "t.game_room_id IS NOT NULL", chat: "t.conversation_id IS NOT NULL",
      post: "t.post_id IS NOT NULL", story: "t.story_id IS NOT NULL",
      profile: "t.live_id IS NULL AND t.voice_room_id IS NULL AND t.game_room_id IS NULL AND t.conversation_id IS NULL AND t.post_id IS NULL AND t.story_id IS NULL",
    };
    const cur = q.cursor ? decodeCursor(q.cursor) : null;
    const rows = (await db.execute(sql`
      SELECT t.id, t.quantity, t.coins_spent::bigint AS coins, t.diamonds_credited::bigint AS diamonds, t.created_at AS "createdAt",
        t.live_id AS "liveId", t.voice_room_id AS "voiceRoomId", t.game_room_id AS "gameRoomId", t.conversation_id AS "conversationId", t.post_id AS "postId", t.story_id AS "storyId",
        json_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'iconUrl', g.icon_url, 'rarity', g.rarity) AS gift,
        json_build_object('id', s.id, 'username', s.username, 'displayName', s.display_name) AS sender,
        json_build_object('id', r.id, 'username', r.username, 'displayName', r.display_name) AS receiver
      FROM ${GT} t JOIN ${G} g ON g.id = t.gift_id JOIN ${U} s ON s.id = t.sender_id JOIN ${U} r ON r.id = t.receiver_id
      WHERE ${and(q.giftId ? sql`t.gift_id = ${q.giftId}` : undefined, q.userId ? sql`(t.sender_id = ${q.userId} OR t.receiver_id = ${q.userId})` : undefined,
        q.context ? sql.raw(ctx[q.context]) : undefined,
        cur ? sql`(t.created_at, t.id) < (${cur.date.toISOString()}::timestamptz, ${cur.id}::uuid)` : undefined) ?? sql`true`}
      ORDER BY t.created_at DESC, t.id DESC LIMIT ${q.limit + 1}`)).rows as Array<{ id: string; createdAt: string; coins: string; diamonds: string }>;
    const more = rows.length > q.limit; const items = rows.slice(0, q.limit).map((r) => ({ ...r, coins: Number(r.coins), diamonds: Number(r.diamonds) }));
    const last = items.at(-1);
    return { items, nextCursor: more && last ? encodeCursor(new Date(last.createdAt), last.id) : null };
  });
  app.get("/admin/finance/payments", { preHandler: requirePermission("finance.view") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["pending", "succeeded", "failed", "refunded"]).optional(), provider: z.enum(["stripe", "google_play", "apple"]).optional(), userId: z.string().uuid().optional() }), req.query);
    return { items: await db.select().from(schema.payments).where(and(q.status ? eq(schema.payments.status, q.status) : undefined, q.provider ? eq(schema.payments.provider, q.provider) : undefined, q.userId ? eq(schema.payments.userId, q.userId) : undefined)).orderBy(desc(schema.payments.createdAt)).limit(200) };
  });
  /** استرداد عبر Stripe؛ متاجر Google/Apple تُسترد من لوحاتها وتصل عبر الإشعارات */
  app.post("/admin/finance/payments/:id/refund", { preHandler: requirePermission("finance.refund") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reason } = parse(z.object({ reason: z.string().trim().min(3).max(500) }), req.body);
    const [p] = await db.select().from(schema.payments).where(eq(schema.payments.id, id));
    if (!p || p.status !== "succeeded") throw badRequest("not_refundable");
    if (p.provider !== "stripe") throw badRequest("refund_in_store_console");
    const pi = (p.raw as { paymentIntent?: string }).paymentIntent;
    if (!pi) throw badRequest("missing_payment_intent");
    await getStripe().refunds.create({ payment_intent: pi, reason: "requested_by_customer", metadata: { paymentId: p.id } }, { idempotencyKey: `admin_refund:${p.id}` });
    await adminAudit(req, "payment.refund_requested", "payment", id, { reason });
    return { ok: true, note: "wallet_adjusted_when_stripe_confirms_via_webhook" };
  });
  app.post("/admin/finance/wallets/:userId/adjust", { preHandler: requirePermission("finance.manage") }, async (req) => {
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.params);
    const b = parse(z.object({ currency: z.enum(["coins", "promo_coins", "diamonds"]), amount: z.number().int().refine((v) => v !== 0).refine((v) => Math.abs(v) <= 10_000_000), reason: z.string().trim().min(5).max(500), idempotencyKey: z.string().min(8).max(100) }), req.body);
    const r = await db.transaction((tx) => applyTx(tx, { userId, currency: b.currency, amount: b.amount, type: "admin_adjust", refType: "admin", refId: me(req).id, idempotencyKey: b.idempotencyKey, note: b.reason, allowFrozen: true }));
    if (!r.replay) await adminAudit(req, "wallet.adjust", "user", userId, { currency: b.currency, amount: b.amount, reason: b.reason, txId: r.tx.id });
    return { tx: r.tx };
  });
  app.post("/admin/finance/wallets/:userId/freeze", { preHandler: requirePermission("finance.manage") }, async (req) => {
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.params);
    const { frozen, reason } = parse(z.object({ frozen: z.boolean(), reason: z.string().trim().min(3).max(500) }), req.body);
    await db.update(schema.wallets).set({ frozen }).where(eq(schema.wallets.userId, userId));
    await adminAudit(req, frozen ? "wallet.freeze" : "wallet.unfreeze", "user", userId, { reason });
    return { ok: true };
  });
  /** مطابقة: رصيد كل محفظة يجب أن يساوي مجموع دفتر الحركات، وكل دفعة ناجحة لها حركة شحن */
  app.get("/admin/finance/reconciliation", { preHandler: requirePermission("finance.view") }, async () => {
    const mismatched = await db.execute(sql`
      SELECT w.user_id AS "userId", w.coins, w.promo_coins AS "promoCoins", w.diamonds,
        COALESCE(sum(t.amount) FILTER (WHERE t.currency = 'coins'), 0)::bigint AS "ledgerCoins",
        COALESCE(sum(t.amount) FILTER (WHERE t.currency = 'promo_coins'), 0)::bigint AS "ledgerPromo",
        COALESCE(sum(t.amount) FILTER (WHERE t.currency = 'diamonds'), 0)::bigint AS "ledgerDiamonds"
      FROM wallets w LEFT JOIN wallet_transactions t ON t.user_id = w.user_id GROUP BY w.user_id
      HAVING w.coins <> COALESCE(sum(t.amount) FILTER (WHERE t.currency = 'coins'), 0)
        OR w.promo_coins <> COALESCE(sum(t.amount) FILTER (WHERE t.currency = 'promo_coins'), 0)
        OR w.diamonds <> COALESCE(sum(t.amount) FILTER (WHERE t.currency = 'diamonds'), 0) LIMIT 100`);
    const uncredited = await db.execute(sql`SELECT p.id, p.user_id AS "userId", p.provider, p.amount_cents AS "amountCents" FROM payments p WHERE p.status = 'succeeded' AND p.campaign_id IS NULL AND NOT EXISTS (SELECT 1 FROM wallet_transactions t WHERE t.ref_type = 'payment' AND t.ref_id = p.id AND t.type = 'recharge') LIMIT 100`);
    const totals = (await db.execute(sql`SELECT COALESCE(sum(coins),0)::bigint AS coins, COALESCE(sum(promo_coins),0)::bigint AS "promoCoins", COALESCE(sum(diamonds),0)::bigint AS diamonds, count(*) FILTER (WHERE frozen)::int AS frozen FROM wallets`)).rows[0];
    return { ok: mismatched.rows.length === 0 && uncredited.rows.length === 0, walletMismatches: mismatched.rows, paymentsWithoutCredit: uncredited.rows, totals };
  });
  app.get("/admin/payouts", { preHandler: requirePermission("payouts.manage") }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(["requested", "approved", "paid", "rejected"]).default("requested") }), req.query);
    return { items: await db.select({ p: schema.payoutRequests, user: userCard }).from(schema.payoutRequests).innerJoin(U, eq(U.id, schema.payoutRequests.userId)).where(eq(schema.payoutRequests.status, status)).orderBy(schema.payoutRequests.createdAt).limit(200) };
  });
  app.post("/admin/payouts/:id/:action", { preHandler: requirePermission("payouts.manage") }, async (req) => {
    const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(["approve", "reject", "mark_paid"]) }), req.params);
    const { reason, reference } = parse(z.object({ reason: z.string().max(1000).optional(), reference: z.string().max(200).optional() }), req.body ?? {});
    const out = await db.transaction(async (tx) => {
      const [p] = await tx.select().from(schema.payoutRequests).where(eq(schema.payoutRequests.id, id)).for("update");
      if (!p) throw notFound();
      const from = { approve: ["requested"], reject: ["requested", "approved"], mark_paid: ["approved"] }[action];
      if (!from.includes(p.status)) throw conflict("invalid_state");
      if (action === "reject") {
        if (!reason) throw badRequest("reason_required");
        // إعادة الماس المحجوز إلى المحفظة
        await applyTx(tx, { userId: p.userId, currency: "diamonds", amount: Number(p.diamonds), type: "refund", refType: "payout", refId: p.id, idempotencyKey: `payout_reject:${p.id}`, allowFrozen: true });
      }
      if (action === "mark_paid" && !reference) throw badRequest("reference_required");
      const status = { approve: "approved", reject: "rejected", mark_paid: "paid" }[action];
      const [u] = await tx.update(schema.payoutRequests).set({ status, reviewerId: me(req).id, reason: reason ?? (reference ? `ref:${reference}` : null), decidedAt: new Date() }).where(eq(schema.payoutRequests.id, id)).returning();
      await adminAudit(req, `payout.${action}`, "payout", id, { status, reason, reference }, { status: p.status }, tx);
      return u;
    });
    await notify({ userId: out.userId, type: "payout", entityType: "payout", entityId: id, data: { status: out.status } });
    return { payout: out };
  });
  app.post("/admin/creators/:userId", { preHandler: requirePermission("payouts.manage") }, async (req) => {
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.params);
    const b = parse(z.object({ status: z.enum(["applied", "active", "suspended"]), kycStatus: z.enum(["none", "pending", "verified", "rejected"]), payoutEligible: z.boolean(), reason: z.string().trim().max(500) }).partial(), req.body);
    const { reason, ...set } = b;
    const [before] = await db.select().from(schema.creatorProfiles).where(eq(schema.creatorProfiles.userId, userId));
    if (!before) throw notFound();
    const [cp] = await db.update(schema.creatorProfiles).set(set).where(eq(schema.creatorProfiles.userId, userId)).returning();
    await adminAudit(req, "creator.update", "user", userId, b, pick(before, ["status", "kycStatus", "payoutEligible"]));
    return { creator: cp };
  });

  // ── التوثيق (لا يُمنح أبداً مقابل دفع) ──
  app.get("/admin/verifications", { preHandler: requirePermission("verification.view") }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(schema.verificationStatus.enumValues).default("pending") }), req.query);
    return { items: await db.select({ v: schema.verificationRequests, user: userCard }).from(schema.verificationRequests).innerJoin(U, eq(U.id, schema.verificationRequests.userId)).where(eq(schema.verificationRequests.status, status)).orderBy(schema.verificationRequests.createdAt).limit(200) };
  });
  app.get("/admin/verifications/:id", { preHandler: requirePermission("verification.view") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [v] = await db.select().from(schema.verificationRequests).where(eq(schema.verificationRequests.id, id));
    if (!v) throw notFound();
    const docs = await db.select({ d: schema.verificationDocuments, m: schema.media }).from(schema.verificationDocuments).innerJoin(schema.media, eq(schema.media.id, schema.verificationDocuments.mediaId)).where(eq(schema.verificationDocuments.requestId, id));
    const canSee = hasPermission(me(req).adminRole, "verification.documents");
    // كل اطلاع على الوثائق الحساسة يُسجَّل في سجل التدقيق غير القابل للتعديل
    if (canSee && docs.length) await adminAudit(req, "verification.documents_viewed", "verification", id, { documents: docs.map((d) => d.d.id) });
    return { request: v, documents: docs.map((d) => ({ id: d.d.id, kind: d.d.kind, media: canSee ? mediaView(d.m) : null, restricted: !canSee })) };
  });
  app.post("/admin/verifications/:id/decide", { preHandler: requirePermission("verification.decide") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      decision: z.enum(["approved", "rejected", "needs_info", "revoked"]), reason: z.string().trim().min(3).max(1000),
      // عند القبول: يمكن للمراجع اعتماد نوع غير الذي طلبه المستخدم، ومدة غير المدة الافتراضية للنوع
      type: z.string().max(32).optional(), validMonths: z.number().int().min(1).max(60).nullable().optional(),
    }), req.body);
    const out = await db.transaction(async (tx) => {
      const [v] = await tx.select().from(schema.verificationRequests).where(eq(schema.verificationRequests.id, id)).for("update");
      if (!v) throw notFound();
      const allowed = b.decision === "revoked" ? ["approved"] : ["pending", "needs_info"];
      if (!allowed.includes(v.status)) throw conflict("invalid_state");
      let set: Awaited<ReturnType<typeof setVerification>> = null, typeKey: string | null = null, until: Date | null = null;
      if (b.decision === "approved") {
        const t = await verificationType(b.type ?? v.category);
        if (!t || !t.active) throw badRequest("invalid_verification_type");
        typeKey = t.key; until = monthsFromNow(b.validMonths === undefined ? t.defaultMonths : b.validMonths);
        set = await setVerification(tx, { userId: v.userId, typeKey, until, source: "request", requestId: id, reason: b.reason, actorId: me(req).id });
      }
      if (b.decision === "revoked") set = await setVerification(tx, { userId: v.userId, typeKey: null, until: null, source: "request", requestId: id, reason: b.reason, actorId: me(req).id });
      await tx.update(schema.verificationRequests).set({ status: b.decision, reviewerId: me(req).id, decisionReason: b.reason, decidedAt: new Date(), expiresAt: b.decision === "approved" ? until : null, ...(typeKey ? { category: typeKey } : {}) }).where(eq(schema.verificationRequests.id, id));
      await adminAudit(req, `verification.${b.decision}`, "verification", id, { reason: b.reason, userId: v.userId, type: typeKey, until }, { status: v.status, category: v.category }, tx);
      return { v, set, typeKey, until };
    });
    if (out.set) await applyAfter(out.v.userId, out.set.action, out.typeKey, out.until);
    // قرار الطلب نفسه (رفض أو طلب معلومات) يُبلَّغ مع سببه لأنه موجّه لصاحب الطلب
    if (b.decision === "rejected" || b.decision === "needs_info") await notify({ userId: out.v.userId, type: "verification", entityType: "verification", entityId: id, data: { decision: b.decision, reason: b.reason } });
    return { ok: true };
  });

  /* ───────── أنواع التوثيق ومزاياها (بلا تعديل للكود) ───────── */
  const VT = schema.verificationTypes;
  const i18n = z.object({ ar: z.string().trim().max(400).optional(), en: z.string().trim().max(400).optional(), fr: z.string().trim().max(400).optional() });
  const typeBody = z.object({
    name: i18n, description: i18n.default({}), requirements: i18n.default({}),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/), icon: z.enum(VERIFICATION_ICONS),
    benefits: z.object({ avatarFrame: z.boolean().optional(), animatedAvatar: z.boolean().optional(), backgroundKinds: z.array(z.enum(BG_KINDS)).max(BG_KINDS.length).optional(), searchBoost: z.boolean().optional(),
      reachBoost: z.boolean().optional(), videoLinks: z.boolean().optional(), liveExclusive: z.boolean().optional(), prioritySupport: z.boolean().optional() }).strict(),
    defaultMonths: z.number().int().min(1).max(60).nullable().default(null),
    // سعر الشهر بالعملات للتوثيق المدفوع؛ فارغ = لا يُشترى
    priceCoins: z.number().int().min(1).max(1_000_000).nullable().default(null),
    // سعر الشهر بالسنت الأمريكي (اشتراك بالبطاقة) وأيام التجربة المجانية
    priceCents: z.number().int().min(99).max(100_000).nullable().default(null), trialDays: z.number().int().min(0).max(30).default(0),
    requestable: z.boolean().default(true), active: z.boolean().default(true), sortOrder: z.number().int().min(0).max(10000).default(100),
  });
  app.get("/admin/verification-types", { preHandler: requirePermission("verification.view") }, async () => {
    const counts = await db.execute(sql`SELECT verified_type AS key, count(*)::int AS n FROM users WHERE verified_type IS NOT NULL GROUP BY 1`);
    const m = new Map((counts.rows as Array<{ key: string; n: number }>).map((r) => [r.key, r.n]));
    return { items: (await db.select().from(VT).orderBy(VT.sortOrder, VT.key)).map((t) => ({ ...t, users: m.get(t.key) ?? 0 })), icons: VERIFICATION_ICONS, backgroundKinds: BG_KINDS };
  });
  app.post("/admin/verification-types", { preHandler: requirePermission("verification.types") }, async (req) => {
    const b = parse(typeBody.extend({ key: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/) }), req.body);
    if (!b.name.ar && !b.name.en && !b.name.fr) throw badRequest("name_required");
    const [row] = await db.insert(VT).values({ ...b, benefits: { ...b.benefits, backgroundKinds: [...new Set(b.benefits.backgroundKinds ?? [])] } }).onConflictDoNothing().returning();
    if (!row) throw conflict("type_exists");
    invalidateVerificationTypes();
    await adminAudit(req, "verification.type_create", "verification_type", undefined, row);
    return { type: row };
  });
  app.patch("/admin/verification-types/:key", { preHandler: requirePermission("verification.types") }, async (req) => {
    const { key } = parse(z.object({ key: z.string().max(32) }), req.params);
    const b = parse(typeBody.partial(), req.body);
    const [before] = await db.select().from(VT).where(eq(VT.key, key));
    if (!before) throw notFound();
    const patch = { ...b, ...(b.benefits ? { benefits: { ...b.benefits, backgroundKinds: [...new Set(b.benefits.backgroundKinds ?? [])] } } : {}), updatedAt: new Date() };
    const [row] = await db.update(VT).set(patch).where(eq(VT.key, key)).returning();
    invalidateVerificationTypes();
    await adminAudit(req, "verification.type_update", "verification_type", undefined, { key, ...b }, before);
    // تقليص المزايا أو تعطيل النوع: ما لم يعد مسموحاً يُزال من ملفات حاملي هذا النوع الآن
    if (b.benefits || b.active === false) {
      const holders = await db.select({ id: U.id }).from(U).where(eq(U.verifiedType, key)).limit(5000);
      for (const h of holders) await enforceDecor(h.id);
    }
    return { type: row };
  });

  /* ───────── توثيق حساب مباشرة من الإدارة، وسجله ───────── */
  app.get("/admin/users/:id/verification", { preHandler: requirePermission("verification.view") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [u] = await db.select({ type: U.verifiedType, since: U.verifiedAt, until: U.verifiedUntil }).from(U).where(eq(U.id, id));
    if (!u) throw notFound();
    const VL = schema.verificationLog;
    const log = await db.select().from(VL).where(eq(VL.userId, id)).orderBy(desc(VL.createdAt)).limit(100);
    const ids = [...new Set(log.map((l) => l.actorId).filter((x): x is string => !!x))];
    const names = new Map((ids.length ? await db.select({ id: U.id, username: U.username }).from(U).where(inArray(U.id, ids)) : []).map((x) => [x.id, x.username]));
    const requests = await db.select({ id: schema.verificationRequests.id, category: schema.verificationRequests.category, status: schema.verificationRequests.status, createdAt: schema.verificationRequests.createdAt, decidedAt: schema.verificationRequests.decidedAt }).from(schema.verificationRequests).where(eq(schema.verificationRequests.userId, id)).orderBy(desc(schema.verificationRequests.createdAt)).limit(20);
    return { current: u, log: log.map((l) => ({ ...l, actor: l.actorId ? names.get(l.actorId) ?? null : null })), requests };
  });
  app.put("/admin/users/:id/verification", { preHandler: requirePermission("verification.decide") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ type: z.string().max(32), months: z.number().int().min(1).max(60).nullable(), reason: z.string().trim().min(3).max(1000) }), req.body);
    const t = await verificationType(b.type);
    if (!t || !t.active) throw badRequest("invalid_verification_type");
    const until = monthsFromNow(b.months);
    const out = await db.transaction(async (tx) => {
      const r = await setVerification(tx, { userId: id, typeKey: t.key, until, source: "admin", reason: b.reason, actorId: me(req).id });
      if (!r) throw notFound();
      await adminAudit(req, `verification.${r.action}`, "user", id, { type: t.key, until, reason: b.reason }, { type: r.before.t, until: r.before.until }, tx);
      return r;
    });
    await applyAfter(id, out.action, t.key, until);
    return { ok: true, action: out.action };
  });
  app.delete("/admin/users/:id/verification", { preHandler: requirePermission("verification.decide") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }), req.body);
    await cancelSubscriptionsNow(id); // سحب توثيق مدفوع يوقف الخصم التلقائي أيضاً
    const out = await db.transaction(async (tx) => {
      const r = await setVerification(tx, { userId: id, typeKey: null, until: null, source: "admin", reason: b.reason, actorId: me(req).id });
      if (!r) throw notFound();
      if (r.action === "noop") throw conflict("not_verified");
      await adminAudit(req, "verification.revoke", "user", id, { reason: b.reason }, { type: r.before.t, until: r.before.until }, tx);
      return r;
    });
    await applyAfter(id, out.action, null, null);
    return { ok: true };
  });

  // ── الملصقات ──
  app.get("/admin/sticker-packs", { preHandler: requirePermission("stickers.manage") }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(["draft", "pending", "published", "rejected"]).default("pending") }), req.query);
    return { items: await db.select().from(schema.stickerPacks).where(eq(schema.stickerPacks.status, status)).orderBy(desc(schema.stickerPacks.createdAt)) };
  });
  app.patch("/admin/sticker-packs/:id", { preHandler: requirePermission("stickers.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ status: z.enum(["draft", "pending", "published", "rejected"]), isPremium: z.boolean(), priceCoins: z.number().int().min(0).max(100000), season: z.string().max(24).nullable(), sort: z.number().int() }).partial(), req.body);
    const [before] = await db.select().from(schema.stickerPacks).where(eq(schema.stickerPacks.id, id));
    if (!before) throw notFound();
    const [p] = await db.update(schema.stickerPacks).set(b).where(eq(schema.stickerPacks.id, id)).returning();
    await adminAudit(req, "sticker_pack.update", "sticker_pack", id, b, pick(before, ["status", "isPremium", "priceCoins"]));
    return { pack: p };
  });

  // ── الذكاء الاصطناعي: إعدادات وتكاليف ──
  app.get("/admin/ai/settings", { preHandler: requirePermission("ai.view") }, async () => {
    const rows = await db.select().from(schema.aiSettings);
    return { features: AI_FEATURES, items: rows, provider: defaultProvider(), health: await aiHealth(), keyConfigured: { gemini: !!config.GEMINI_API_KEY, anthropic: !!config.ANTHROPIC_API_KEY, openai: !!process.env.OPENAI_API_KEY } };
  });
  app.put("/admin/ai/settings/:feature", { preHandler: requirePermission("ai.manage") }, async (req) => {
    const { feature } = parse(z.object({ feature: z.enum(AI_FEATURES) }), req.params);
    const b = parse(z.object({ provider: z.enum(["gemini", "anthropic"]), model: z.string().min(3).max(64), enabled: z.boolean(), dailyUserLimit: z.number().int().min(0).max(10000), maxOutputTokens: z.number().int().min(64).max(64000), systemPrompt: z.string().max(8000).nullable() }), req.body);
    const [before] = await db.select().from(schema.aiSettings).where(eq(schema.aiSettings.feature, feature));
    const [s] = await db.insert(schema.aiSettings).values({ feature, ...b }).onConflictDoUpdate({ target: schema.aiSettings.feature, set: { ...b, updatedAt: new Date() } }).returning();
    await adminAudit(req, "ai.settings", "ai_feature", undefined, { feature, ...b }, before ?? null);
    return { setting: s };
  });
  app.get("/admin/ai/usage", { preHandler: requirePermission("ai.view") }, async (req) => {
    const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }), req.query);
    const since = sql`now() - make_interval(days => ${days})`;
    const [byFeature, byDay, errors] = await Promise.all([
      db.execute(sql`SELECT feature, model, count(*)::int AS requests, sum(input_tokens)::bigint AS "inputTokens", sum(output_tokens)::bigint AS "outputTokens", sum(cost_micros)::bigint AS "costMicros", avg(latency_ms)::int AS "avgLatencyMs" FROM ai_usage WHERE created_at > ${since} GROUP BY 1, 2 ORDER BY "costMicros" DESC`),
      db.execute(sql`SELECT created_at::date::text AS day, count(*)::int AS requests, sum(cost_micros)::bigint AS "costMicros" FROM ai_usage WHERE created_at > ${since} GROUP BY 1 ORDER BY 1`),
      db.execute(sql`SELECT status, count(*)::int AS n FROM ai_usage WHERE created_at > ${since} GROUP BY 1`),
    ]);
    return { byFeature: byFeature.rows, byDay: byDay.rows, byStatus: errors.rows };
  });

  // ── إدارة الموقع الرسمي ──
  const SITE_KEYS = ["brand", "contact", "social", "apps", "seo", "moderation", "home", "pricing_notes"] as const;
  app.get("/admin/site/settings", { preHandler: requirePermission("site.manage") }, async () => ({ keys: SITE_KEYS, items: await db.select().from(schema.siteSettings) }));
  app.put("/admin/site/settings/:key", { preHandler: requirePermission("site.manage") }, async (req) => {
    const { key } = parse(z.object({ key: z.enum(SITE_KEYS) }), req.params);
    const value = parse(z.record(z.string(), z.unknown()), req.body);
    if (key === "apps") {
      // لا تُعرض أزرار التحميل إلا لتطبيق منشور فعلاً برابط متجر صالح
      const a = parse(z.object({ android: z.object({ published: z.boolean(), url: z.string().url().startsWith("https://play.google.com/").optional() }).refine((v) => !v.published || v.url, "url_required"), ios: z.object({ published: z.boolean(), url: z.string().url().startsWith("https://apps.apple.com/").optional() }).refine((v) => !v.published || v.url, "url_required") }), value);
      Object.assign(value, a);
    }
    const [before] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, key));
    await db.insert(schema.siteSettings).values({ key, value, updatedBy: me(req).id }).onConflictDoUpdate({ target: schema.siteSettings.key, set: { value, updatedBy: me(req).id, updatedAt: new Date() } });
    if (key === "moderation") invalidateModerationCache();
    await adminAudit(req, "site.settings", "site_setting", undefined, { key, value }, before?.value ?? null);
    return { ok: true };
  });
  app.get("/admin/site/pages", { preHandler: requirePermission("site.manage") }, async () => ({ items: await db.select().from(schema.sitePages).orderBy(schema.sitePages.slug, schema.sitePages.locale) }));
  app.put("/admin/site/pages/:slug/:locale", { preHandler: requirePermission("site.manage") }, async (req) => {
    const { slug, locale } = parse(z.object({ slug: z.string().regex(/^[a-z0-9-]{2,64}$/), locale: z.enum(["ar", "en", "fr"]) }), req.params);
    const b = parse(z.object({ title: z.string().trim().min(1).max(200), body: z.string().max(100_000), published: z.boolean().default(true) }), req.body);
    const [before] = await db.select().from(schema.sitePages).where(and(eq(schema.sitePages.slug, slug), eq(schema.sitePages.locale, locale)));
    await db.insert(schema.sitePages).values({ slug, locale, ...b, updatedBy: me(req).id }).onConflictDoUpdate({ target: [schema.sitePages.slug, schema.sitePages.locale], set: { ...b, updatedBy: me(req).id, updatedAt: new Date() } });
    await adminAudit(req, "site.page", "site_page", undefined, { slug, locale, title: b.title, published: b.published }, before ? { title: before.title, published: before.published } : null);
    return { ok: true };
  });
  const zAnn = z.object({ title: zL, body: z.object({ ar: z.string().max(2000), en: z.string().max(2000), fr: z.string().max(2000) }), placement: z.enum(["app", "site", "both"]).default("both"), active: z.boolean().default(true), startsAt: z.string().datetime().nullable().optional(), endsAt: z.string().datetime().nullable().optional() });
  const annVals = (b: Partial<z.infer<typeof zAnn>>) => ({ ...b, startsAt: b.startsAt ? new Date(b.startsAt) : b.startsAt === null ? null : undefined, endsAt: b.endsAt ? new Date(b.endsAt) : b.endsAt === null ? null : undefined });
  app.get("/admin/announcements", { preHandler: requirePermission("announcements.manage") }, async () => ({ items: await db.select().from(schema.announcements).orderBy(desc(schema.announcements.createdAt)) }));
  app.post("/admin/announcements", { preHandler: requirePermission("announcements.manage") }, async (req) => {
    const b = parse(zAnn, req.body);
    const [a] = await db.insert(schema.announcements).values({ ...annVals(b), title: b.title, body: b.body }).returning();
    await adminAudit(req, "announcement.create", "announcement", a.id, b);
    return { announcement: a };
  });
  app.patch("/admin/announcements/:id", { preHandler: requirePermission("announcements.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(zAnn.partial(), req.body);
    const [a] = await db.update(schema.announcements).set(annVals(b)).where(eq(schema.announcements.id, id)).returning();
    if (!a) throw notFound();
    await adminAudit(req, "announcement.update", "announcement", id, b);
    return { announcement: a };
  });
  app.get("/admin/flags", { preHandler: requirePermission("flags.manage") }, async () => ({ items: await db.select().from(schema.featureFlags).orderBy(schema.featureFlags.key) }));
  app.put("/admin/flags/:key", { preHandler: requirePermission("flags.manage") }, async (req) => {
    const { key } = parse(z.object({ key: z.string().regex(/^[a-z0-9_.]{2,64}$/) }), req.params);
    const b = parse(z.object({ enabled: z.boolean(), description: z.string().max(500).default("") }), req.body);
    const [before] = await db.select().from(schema.featureFlags).where(eq(schema.featureFlags.key, key));
    await db.insert(schema.featureFlags).values({ key, ...b }).onConflictDoUpdate({ target: schema.featureFlags.key, set: { ...b, updatedAt: new Date() } });
    await adminAudit(req, "flag.set", "flag", undefined, { key, ...b }, before ? { enabled: before.enabled } : null);
    return { ok: true };
  });

  // ── سجل التدقيق (قراءة فقط؛ الجدول محمي من التعديل والحذف على مستوى قاعدة البيانات) ──
  app.get("/admin/audit", { preHandler: requirePermission("audit.view") }, async (req) => {
    const q = parse(z.object({ actorId: z.string().uuid().optional(), action: z.string().max(64).optional(), targetId: z.string().max(64).optional(), before: z.coerce.number().int().optional() }), req.query);
    const A = schema.auditLogs;
    const rows = await db.select({ a: A, actor: { id: U.id, username: U.username } }).from(A).leftJoin(U, eq(U.id, A.actorId))
      .where(and(q.actorId ? eq(A.actorId, q.actorId) : undefined, q.action ? ilike(A.action, `${likeEscape(q.action)}%`) : undefined, q.targetId ? eq(A.targetId, q.targetId) : undefined, q.before ? lt(A.id, q.before) : undefined))
      .orderBy(desc(A.id)).limit(101);
    const items = rows.slice(0, 100).map((r) => ({ ...r.a, id: Number(r.a.id), actor: r.actor }));
    return { items, nextBefore: rows.length > 100 ? items[items.length - 1].id : null, permissions: PERMISSIONS.length };
  });

  // ── تعديل الأرقام المعروضة (مدير عام فقط) ──
  // الزيادة تُحفظ منفصلة (follower_boost / view_boost) وتُضاف عند العرض فقط: العدد الحقيقي لا يُمس،
  // ولا تدخل في شروط صانع المحتوى أو الترتيب أو الإحصاءات. كل تعديل يُسجَّل في سجل التدقيق مع السبب، ويمكن التراجع عنه.
  const BOOST = {
    user: { table: U, col: U.followerBoost, real: U.followerCount, key: "followerBoost", label: "followers" },
    post: { table: schema.posts, col: schema.posts.viewBoost, real: schema.posts.viewCount, key: "viewBoost", label: "views" },
    story: { table: schema.stories, col: schema.stories.viewBoost, real: schema.stories.viewCount, key: "viewBoost", label: "views" },
  } as const;
  const boostTarget = z.object({ type: z.enum(["user", "post", "story"]), id: z.string().trim().min(1).max(80) });
  async function findBoost(type: keyof typeof BOOST, ref: string) {
    const b = BOOST[type];
    // المستخدم بالمعرّف أو اسم المستخدم؛ المنشور/القصة بالمعرّف أو برابطهما
    const idm = ref.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
    const where = idm ? eq((b.table as typeof U).id, idm) : type === "user" ? eq(sql`lower(${U.username})`, ref.replace(/^@/, "").toLowerCase()) : undefined;
    if (!where) throw badRequest("invalid_target");
    const [row] = await db.select({ id: (b.table as typeof U).id, real: b.real, boost: b.col }).from(b.table as typeof U).where(where);
    if (!row) throw notFound();
    let title = "";
    if (type === "user") { const [u] = await db.select({ n: U.username }).from(U).where(eq(U.id, row.id)); title = `@${u.n}`; }
    else if (type === "post") { const [p] = await db.select({ b: schema.posts.body, t: schema.posts.type }).from(schema.posts).where(eq(schema.posts.id, row.id)); title = `${p.t}: ${(p.b ?? "").slice(0, 60)}`; }
    else title = "story";
    return { type, id: row.id, metric: b.label, real: row.real, boost: row.boost, shown: row.real + row.boost, title };
  }
  app.get("/admin/boosts/target", { preHandler: requirePermission("stats.adjust") }, async (req) => {
    const q = parse(boostTarget, req.query);
    return { target: await findBoost(q.type, q.id) };
  });
  app.post("/admin/boosts", { preHandler: requirePermission("stats.adjust"), config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const b = parse(boostTarget.extend({ mode: z.enum(["add", "set"]), value: z.number().int().min(-10_000_000).max(10_000_000), reason: z.string().trim().min(3).max(300) }), req.body);
    const before = await findBoost(b.type, b.id);
    const next = b.mode === "add" ? before.boost + b.value : b.value;
    if (next < 0 || next > 100_000_000) throw badRequest("invalid_amount");
    const t = BOOST[b.type];
    await db.update(t.table as typeof U).set({ [t.key]: next } as Record<string, number>).where(eq((t.table as typeof U).id, before.id));
    await adminAudit(req, "stats.adjust", b.type, before.id, { metric: before.metric, boost: next, shown: before.real + next, reason: b.reason }, { boost: before.boost, shown: before.shown });
    return { target: await findBoost(b.type, before.id) };
  });
  app.get("/admin/boosts/log", { preHandler: requirePermission("stats.adjust") }, async () => {
    const A = schema.auditLogs;
    const rows = await db.select({ a: A, actor: { id: U.id, username: U.username } }).from(A).leftJoin(U, eq(U.id, A.actorId)).where(eq(A.action, "stats.adjust")).orderBy(desc(A.id)).limit(100);
    return { items: rows.map((r) => ({ ...r.a, id: Number(r.a.id), actor: r.actor })) };
  });
}
