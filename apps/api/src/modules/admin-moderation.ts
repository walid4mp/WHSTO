import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { hasPermission, requirePermission } from "../lib/rbac.js";
import { adminAudit } from "../lib/audit.js";
import { notify } from "../lib/notify.js";
import { sendMail } from "../lib/mailer.js";
import { userCard } from "../lib/social.js";
import { mediaView } from "./media.js";

/**
 * مركز البلاغات: البلاغات مجمّعة حسب المحتوى (حالة واحدة لكل هدف)، تفاصيل كاملة، القرار، سجل الإجراءات، والاستئنافات.
 * كل قرار يُسجَّل في moderation_actions (لصاحب الحساب) وفي سجل التدقيق (للإدارة).
 */
const U = schema.users, R = schema.reports, MA = schema.moderationActions;
const ACTIONS = ["dismiss", "remove_content", "warn_user", "limit_user", "suspend_user", "ban_user"] as const;
type Action = (typeof ACTIONS)[number];
const ACTION_KIND: Record<Exclude<Action, "dismiss">, string> = { remove_content: "remove_content", warn_user: "warn", limit_user: "limit", suspend_user: "suspend", ban_user: "ban" };

async function revokeSessions(userId: string) {
  await db.update(schema.sessions).set({ revokedAt: new Date() }).where(and(eq(schema.sessions.userId, userId), isNull(schema.sessions.revokedAt)));
}

/** إزالة المحتوى المبلَّغ عنه (قابلة للاستعادة عند قبول الاستئناف ما أمكن) */
export async function removeContent(type: string, id: string, note: string, snapshot: Record<string, unknown>, actorId: string) {
  const S = schema;
  switch (type) {
    case "post": await db.update(S.posts).set({ status: "removed", removedReason: note }).where(eq(S.posts.id, id)); return;
    case "comment": await db.update(S.comments).set({ status: "removed" }).where(eq(S.comments.id, id)); return;
    case "story": await db.update(S.stories).set({ deletedAt: new Date() }).where(eq(S.stories.id, id)); return;
    case "message": await db.update(S.messages).set({ deletedAt: new Date() }).where(eq(S.messages.id, id)); return;
    case "channel_message": await db.update(S.channelMessages).set({ deletedAt: new Date() }).where(eq(S.channelMessages.id, id)); return;
    case "campaign": case "ad": await db.update(S.campaigns).set({ status: "paused" }).where(eq(S.campaigns.id, id)); return;
    case "game_message": await db.update(S.gameRoomMessages).set({ deletedAt: new Date(), body: null }).where(eq(S.gameRoomMessages.id, id)); return;
    case "game_room": {
      const [gr] = await db.select().from(S.gameRooms).where(eq(S.gameRooms.id, id));
      if (gr && gr.status !== "closed") { const { closeRoom } = await import("../lib/game-rooms.js"); await closeRoom(gr, "admin_report", actorId); }
      return;
    }
    case "live": { const { endLive } = await import("./live.js"); await endLive(id).catch(() => {}); return; }
    case "user": {
      // صورة شخصية مخالفة: تُزال؛ نبذة مخالفة: تُفرّغ. اسم المستخدم المخالف يُعالج بإيقاف/تحذير
      if (snapshot.aspect === "avatar") await db.update(U).set({ avatarUrl: null, avatarAssetId: null }).where(eq(U.id, id));
      else if (snapshot.aspect === "profile") await db.update(U).set({ bio: "" }).where(eq(U.id, id));
      else throw badRequest("unsupported_target");
      return;
    }
    default: throw badRequest("unsupported_target");
  }
}
export async function restoreContent(type: string, id: string, snapshot: Record<string, unknown>) {
  const S = schema;
  switch (type) {
    case "post": await db.update(S.posts).set({ status: "published", removedReason: null }).where(eq(S.posts.id, id)); return;
    case "comment": await db.update(S.comments).set({ status: "visible" }).where(eq(S.comments.id, id)); return;
    case "story": await db.update(S.stories).set({ deletedAt: null }).where(eq(S.stories.id, id)); return;
    case "message": await db.update(S.messages).set({ deletedAt: null }).where(eq(S.messages.id, id)); return;
    case "channel_message": await db.update(S.channelMessages).set({ deletedAt: null }).where(eq(S.channelMessages.id, id)); return;
    case "user":
      if (snapshot.aspect === "avatar" && typeof snapshot.avatarUrl === "string") await db.update(U).set({ avatarUrl: snapshot.avatarUrl }).where(eq(U.id, id));
      if (snapshot.aspect === "profile" && typeof snapshot.bio === "string") await db.update(U).set({ bio: snapshot.bio }).where(eq(U.id, id));
      return;
    default: return; // غرف الألعاب والبث المنتهي ورسائل الألعاب لا تُستعاد
  }
}

/** قرار على كل البلاغات المفتوحة لهدف واحد */
export async function resolveCase(req: FastifyRequest, targetType: string, targetId: string, b: { action: Action; note: string; days?: number }) {
  const open = await db.select().from(R).where(and(eq(R.targetType, targetType), eq(R.targetId, targetId), eq(R.status, "open"))).orderBy(desc(R.priority), desc(R.createdAt));
  if (!open.length) throw conflict("already_handled");
  const role = me(req).adminRole;
  if (b.action === "remove_content" && !hasPermission(role, "content.moderate")) throw forbidden();
  if ((b.action === "suspend_user" || b.action === "ban_user" || b.action === "limit_user") && !hasPermission(role, "users.ban")) throw forbidden();
  const snapshot = (open.find((r) => Object.keys(r.snapshot ?? {}).length)?.snapshot ?? {}) as Record<string, unknown>;
  let ownerId: string | null = targetType === "user" ? targetId : open.find((r) => r.ownerId)?.ownerId ?? null;
  if (!ownerId && targetType === "post") ownerId = (await db.select({ a: schema.posts.authorId }).from(schema.posts).where(eq(schema.posts.id, targetId)))[0]?.a ?? null;
  if (ownerId === me(req).id && b.action !== "dismiss") throw forbidden("cannot_target_self");
  const [owner] = ownerId ? await db.select().from(U).where(eq(U.id, ownerId)) : [];
  if (owner?.adminRole === "super_admin" && role !== "super_admin" && b.action !== "dismiss") throw forbidden("cannot_target_super_admin");

  if (b.action === "remove_content") await removeContent(targetType, targetId, b.note, snapshot, me(req).id);
  let until: Date | null = null;
  if (owner && (b.action === "limit_user" || b.action === "suspend_user" || b.action === "ban_user")) {
    if (b.action === "limit_user") {
      until = new Date(Date.now() + (b.days ?? 7) * 86400_000);
      await db.update(U).set({ limitedUntil: until, limitedReason: b.note }).where(eq(U.id, owner.id));
    } else {
      until = b.action === "suspend_user" ? new Date(Date.now() + (b.days ?? 7) * 86400_000) : null;
      await db.update(U).set(b.action === "ban_user" ? { status: "banned", statusReason: b.note, suspendedUntil: null } : { status: "suspended", statusReason: b.note, suspendedUntil: until }).where(eq(U.id, owner.id));
      await revokeSessions(owner.id);
      if (owner.email) sendMail(owner.email, "suspended", { reason: b.note, until: until ? until.toISOString().slice(0, 10) : "—" }, owner.locale).catch(() => {});
    }
  }
  let actionId: string | null = null;
  if (owner && b.action !== "dismiss") {
    const [row] = await db.insert(MA).values({ userId: owner.id, reportId: open[0].id, targetType, targetId, action: ACTION_KIND[b.action], reason: open[0].reason, note: b.note, until, byId: me(req).id }).returning({ id: MA.id });
    actionId = row.id;
    await notify({ userId: owner.id, type: "moderation", entityType: targetType, entityId: targetId, data: { action: b.action, note: b.note, actionId } });
  }
  await db.update(R).set({ status: b.action === "dismiss" ? "dismissed" : "actioned", handledBy: me(req).id, resolution: `${b.action}: ${b.note}`, handledAt: new Date() })
    .where(and(eq(R.targetType, targetType), eq(R.targetId, targetId), eq(R.status, "open")));
  // المبلّغون: «راجعنا بلاغك» دون تفاصيل عن صاحب المحتوى أو العقوبة
  const reporters = [...new Set(open.map((r) => r.reporterId).filter((x): x is string => !!x))];
  for (const rid of reporters) await notify({ userId: rid, type: "report_update", data: { outcome: b.action === "dismiss" ? "no_violation" : "action_taken", targetType } }).catch(() => {});
  await adminAudit(req, `report.${b.action}`, targetType, targetId, { note: b.note, days: b.days, reports: open.length, actionId });
  return { ok: true, actionId, closed: open.length };
}

const caseKey = z.object({ type: z.string().min(3).max(24), id: z.string().uuid() });

export default async function adminModerationRoutes(app: FastifyInstance) {
  const view = { preHandler: requirePermission("reports.handle") };

  /** قائمة الحالات: هدف واحد لكل صف مع عدد البلاغات والمبلّغين والأسباب والأولوية */
  app.get("/admin/moderation/cases", view, async (req) => {
    const q = parse(z.object({ status: z.enum(["open", "closed"]).default("open"), priority: z.coerce.number().int().min(1).max(3).optional(), targetType: z.string().max(24).optional(), page: z.coerce.number().int().min(0).default(0) }), req.query);
    const statusSql = q.status === "open" ? sql`status = 'open'` : sql`status IN ('actioned', 'dismissed')`;
    const rows = (await db.execute(sql`
      SELECT target_type AS "targetType", target_id AS "targetId", max(priority)::int AS priority, count(*)::int AS reports,
        count(DISTINCT reporter_id)::int AS reporters, array_agg(DISTINCT reason) AS reasons, min(created_at) AS "firstAt", max(created_at) AS "lastAt",
        (array_agg(owner_id) FILTER (WHERE owner_id IS NOT NULL))[1] AS "ownerId", (array_agg(snapshot ORDER BY created_at DESC))[1] AS snapshot,
        (array_agg(status ORDER BY handled_at DESC NULLS LAST))[1] AS status, max(handled_at) AS "handledAt"
      FROM reports WHERE ${statusSql}
        ${q.targetType ? sql`AND target_type = ${q.targetType}` : sql``}
      GROUP BY 1, 2
      ${q.priority ? sql`HAVING max(priority) >= ${q.priority}` : sql``}
      ORDER BY ${q.status === "open" ? sql`max(priority) DESC, max(created_at) DESC` : sql`max(handled_at) DESC NULLS LAST`}
      LIMIT 50 OFFSET ${q.page * 50}`)).rows as Array<{ ownerId: string | null; snapshot: Record<string, unknown> } & Record<string, unknown>>;
    const ownerIds = [...new Set(rows.map((r) => r.ownerId).filter((x): x is string => !!x))];
    const owners = ownerIds.length ? await db.select({ ...userCard, status: U.status }).from(U).where(inArray(U.id, ownerIds)) : [];
    const [{ open, urgent }] = (await db.execute(sql`SELECT count(DISTINCT (target_type, target_id))::int AS open, count(DISTINCT (target_type, target_id)) FILTER (WHERE priority >= 3)::int AS urgent FROM reports WHERE status = 'open'`)).rows as Array<{ open: number; urgent: number }>;
    const [{ appeals }] = (await db.execute(sql`SELECT count(*)::int AS appeals FROM moderation_actions WHERE appeal_status = 'pending'`)).rows as Array<{ appeals: number }>;
    return {
      counts: { open, urgent, appeals },
      items: rows.map((r) => ({ ...r, snapshot: { ...r.snapshot, mediaIds: undefined, media: Array.isArray(r.snapshot?.mediaIds) ? (r.snapshot.mediaIds as string[]).length : 0 }, owner: owners.find((o) => o.id === r.ownerId) ?? null })),
    };
  });

  /** تفاصيل حالة: البلاغات والمبلّغون، صاحب المحتوى وسجله، المحتوى الحالي ولقطته ووسائطه، وسجل الإجراءات */
  app.get("/admin/moderation/cases/:type/:id", view, async (req) => {
    const { type, id } = parse(caseKey, req.params);
    const reports = await db.select({ r: R, reporter: userCard }).from(R).leftJoin(U, eq(U.id, R.reporterId)).where(and(eq(R.targetType, type), eq(R.targetId, id))).orderBy(desc(R.createdAt)).limit(200);
    if (!reports.length) throw notFound();
    const snapshot = (reports.find((x) => Object.keys(x.r.snapshot ?? {}).length)?.r.snapshot ?? {}) as Record<string, unknown>;
    const ownerId = type === "user" ? id : reports.find((x) => x.r.ownerId)?.r.ownerId ?? null;
    const [owner] = ownerId ? await db.select({ ...userCard, status: U.status, statusReason: U.statusReason, suspendedUntil: U.suspendedUntil, limitedUntil: U.limitedUntil, createdAt: U.createdAt, followerCount: U.followerCount, postCount: U.postCount }).from(U).where(eq(U.id, ownerId)) : [];
    const history = ownerId ? await db.select().from(MA).where(eq(MA.userId, ownerId)).orderBy(desc(MA.createdAt)).limit(20) : [];
    const strikes = history.filter((h) => !h.reversedAt && h.action !== "limit" && h.createdAt.getTime() > Date.now() - 90 * 86400_000).length;
    // وسائط اللقطة: روابط موقّعة قصيرة العمر بلا تخزين مؤقت
    const mediaIds = Array.isArray(snapshot.mediaIds) ? (snapshot.mediaIds as string[]) : [];
    const media = mediaIds.length ? (await db.select().from(schema.media).where(inArray(schema.media.id, mediaIds))).map((m) => mediaView(m, { ttlSec: 900, noStore: true })) : [];
    // الحالة الحالية للمحتوى (موجود، أُزيل، حُذف)
    let current: string = "unknown";
    if (type === "post") { const [p] = await db.select({ s: schema.posts.status, d: schema.posts.deletedAt }).from(schema.posts).where(eq(schema.posts.id, id)); current = !p ? "gone" : p.d ? "deleted" : p.s; }
    else if (type === "comment") { const [c] = await db.select({ s: schema.comments.status, d: schema.comments.deletedAt }).from(schema.comments).where(eq(schema.comments.id, id)); current = !c ? "gone" : c.d ? "deleted" : c.s; }
    else if (type === "story") { const [s] = await db.select({ d: schema.stories.deletedAt }).from(schema.stories).where(eq(schema.stories.id, id)); current = !s ? "gone" : s.d ? "removed" : "visible"; }
    else if (type === "message") { const [m] = await db.select({ d: schema.messages.deletedAt }).from(schema.messages).where(eq(schema.messages.id, id)); current = !m ? "gone" : m.d ? "removed" : "visible"; }
    else if (type === "user") current = owner?.status ?? "gone";
    const log = await db.select({ id: schema.auditLogs.id, action: schema.auditLogs.action, after: schema.auditLogs.after, createdAt: schema.auditLogs.createdAt, actor: userCard })
      .from(schema.auditLogs).leftJoin(U, eq(U.id, schema.auditLogs.actorId))
      .where(and(eq(schema.auditLogs.targetType, type), eq(schema.auditLogs.targetId, id))).orderBy(desc(schema.auditLogs.createdAt)).limit(30);
    return {
      targetType: type, targetId: id, current, snapshot: { ...snapshot, mediaIds: undefined }, media,
      owner: owner ? { ...owner, strikes } : null, ownerHistory: history,
      reports: reports.map((x) => ({ ...x.r, snapshot: undefined, reporter: x.reporter?.id ? x.reporter : { automated: true } })),
      log,
    };
  });

  app.post("/admin/moderation/cases/:type/:id/resolve", view, async (req) => {
    const { type, id } = parse(caseKey, req.params);
    const b = parse(z.object({ action: z.enum(ACTIONS), note: z.string().trim().min(3).max(1000), days: z.number().int().min(1).max(365).optional() }), req.body);
    return resolveCase(req, type, id, b);
  });

  /* ───────── التقييد الإداري المباشر للحساب ───────── */
  app.post("/admin/users/:id/limit", { preHandler: requirePermission("users.ban") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ days: z.number().int().min(1).max(365), reason: z.string().trim().min(3).max(500) }), req.body);
    if (id === me(req).id) throw forbidden("cannot_target_self");
    const [u] = await db.select({ role: U.adminRole }).from(U).where(eq(U.id, id));
    if (!u) throw notFound();
    if (u.role === "super_admin" && me(req).adminRole !== "super_admin") throw forbidden("cannot_target_super_admin");
    const until = new Date(Date.now() + b.days * 86400_000);
    await db.update(U).set({ limitedUntil: until, limitedReason: b.reason }).where(eq(U.id, id));
    const [row] = await db.insert(MA).values({ userId: id, action: "limit", note: b.reason, until, byId: me(req).id }).returning({ id: MA.id });
    await notify({ userId: id, type: "moderation", entityType: "user", entityId: id, data: { action: "limit_user", note: b.reason, actionId: row.id } });
    await adminAudit(req, "user.limit", "user", id, { until, reason: b.reason });
    return { ok: true, until };
  });
  app.delete("/admin/users/:id/limit", { preHandler: requirePermission("users.ban") }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.update(U).set({ limitedUntil: null, limitedReason: null }).where(eq(U.id, id));
    await db.update(MA).set({ reversedAt: new Date() }).where(and(eq(MA.userId, id), eq(MA.action, "limit"), isNull(MA.reversedAt)));
    await adminAudit(req, "user.unlimit", "user", id);
    return { ok: true };
  });

  /* ───────── الاستئنافات ───────── */
  app.get("/admin/moderation/appeals", view, async (req) => {
    const q = parse(z.object({ status: z.enum(["pending", "accepted", "rejected"]).default("pending") }), req.query);
    const rows = await db.select({ a: MA, user: { ...userCard, status: U.status } }).from(MA).innerJoin(U, eq(U.id, MA.userId))
      .where(eq(MA.appealStatus, q.status)).orderBy(q.status === "pending" ? MA.appealedAt : desc(MA.appealHandledAt)).limit(100);
    return { items: rows.map((r) => ({ ...r.a, user: r.user })) };
  });
  app.post("/admin/moderation/appeals/:id", view, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ decision: z.enum(["accept", "reject"]), note: z.string().trim().min(3).max(1000) }), req.body);
    const [a] = await db.select().from(MA).where(eq(MA.id, id));
    if (!a) throw notFound();
    if (a.appealStatus !== "pending") throw conflict("already_handled");
    const role = me(req).adminRole;
    const accountAction = a.action === "limit" || a.action === "suspend" || a.action === "ban";
    if (b.decision === "accept" && accountAction && !hasPermission(role, "users.ban")) throw forbidden();
    if (b.decision === "accept" && a.action === "remove_content" && !hasPermission(role, "content.moderate")) throw forbidden();
    if (b.decision === "accept") {
      if (a.action === "remove_content" && a.targetType && a.targetId) {
        const [rep] = a.reportId ? await db.select({ s: R.snapshot }).from(R).where(eq(R.id, a.reportId)) : [];
        await restoreContent(a.targetType, a.targetId, (rep?.s ?? {}) as Record<string, unknown>);
      }
      const [u] = await db.select().from(U).where(eq(U.id, a.userId));
      if (a.action === "limit") await db.update(U).set({ limitedUntil: null, limitedReason: null }).where(eq(U.id, a.userId));
      if ((a.action === "suspend" || a.action === "ban") && u && (u.status === "suspended" || u.status === "banned")) {
        await db.update(U).set({ status: "active", statusReason: null, suspendedUntil: null }).where(eq(U.id, a.userId));
        if (u.email) sendMail(u.email, "reactivated", { name: u.displayName }, u.locale).catch(() => {});
      }
    }
    await db.update(MA).set({ appealStatus: b.decision === "accept" ? "accepted" : "rejected", appealNote: b.note, appealHandledBy: me(req).id, appealHandledAt: new Date(), ...(b.decision === "accept" ? { reversedAt: new Date() } : {}) }).where(eq(MA.id, id));
    await notify({ userId: a.userId, type: "moderation_appeal", data: { decision: b.decision, note: b.note, actionId: id } }).catch(() => {});
    await adminAudit(req, `appeal.${b.decision}`, "moderation_action", id, { note: b.note, action: a.action, userId: a.userId });
    return { ok: true };
  });
  void or;
}
