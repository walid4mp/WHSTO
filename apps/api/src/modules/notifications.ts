import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, me } from "../lib/auth.js";
import { parse } from "../lib/validate.js";
import { decodeCursor, encodeCursor, pageQuery } from "../lib/pagination.js";
import { userCard } from "../lib/social.js";
import { NOTIF_CATEGORY, NOTIF_TABS, typesOfTab, unreadCount } from "../lib/notify.js";
import { mediaView } from "./media.js";
import { emitToUser } from "../lib/realtime.js";

const N = schema.notifications;
type Row = typeof N.$inferSelect;

/**
 * معاينة الهدف لكل إشعار منشور (نص قصير وصورة مصغّرة) دفعة واحدة، دون كشف منشور لم يعد متاحاً:
 * المحذوف أو غير المنشور لا يُعرض منه شيء.
 */
async function postPreviews(rows: Row[]) {
  const ids = [...new Set(rows.filter((r) => r.entityType === "post" && r.entityId).map((r) => r.entityId!))];
  const out = new Map<string, { text: string | null; thumb: string | null; kind: string | null }>();
  if (!ids.length) return out;
  const P = schema.posts;
  const posts = await db.select({ id: P.id, body: P.body, status: P.status }).from(P).where(inArray(P.id, ids));
  const media = await db.select({ postId: schema.postMedia.postId, position: schema.postMedia.position, m: schema.media })
    .from(schema.postMedia).innerJoin(schema.media, eq(schema.media.id, schema.postMedia.mediaId)).where(inArray(schema.postMedia.postId, ids));
  for (const p of posts) {
    if (p.status !== "published") continue;
    const first = media.filter((x) => x.postId === p.id).sort((a, b) => a.position - b.position)[0];
    const v = first ? mediaView(first.m) : null;
    const thumb = v ? v.urls.thumb ?? v.urls.poster ?? v.urls.small ?? v.urls.medium ?? (v.kind === "image" ? v.urls.original : null) ?? null : null;
    out.set(p.id, { text: p.body ? p.body.slice(0, 90) : null, thumb, kind: v?.kind ?? null });
  }
  return out;
}

export default async function notificationRoutes(app: FastifyInstance) {
  app.get("/notifications", { preHandler: requireAuth }, async (req) => {
    const q = parse(pageQuery.extend({ unread: z.enum(["true", "false"]).optional(), category: z.string().max(24).optional(), tab: z.enum(["all", "follows", "interactions", "messages", "suggestions"]).optional() }), req.query);
    const c = decodeCursor(q.cursor);
    const types = q.category ? Object.entries(NOTIF_CATEGORY).filter(([, v]) => v === q.category).map(([k]) => k) : q.tab && q.tab !== "all" ? typesOfTab(q.tab) : null;
    const rows = await db.select({ n: N, actor: userCard }).from(N).leftJoin(schema.users, eq(schema.users.id, N.actorId))
      .where(and(eq(N.userId, me(req).id), q.unread === "true" ? isNull(N.readAt) : undefined, types ? inArray(N.type, types.length ? types : ["__"]) : undefined,
        c ? or(lt(N.createdAt, c.date), and(eq(N.createdAt, c.date), lt(N.id, c.id))) : undefined))
      .orderBy(desc(N.createdAt), desc(N.id)).limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];
    const prev = await postPreviews(items.map((r) => r.n));
    return { items: items.map((r) => ({ ...r.n, actor: r.actor?.id ? r.actor : null, target: r.n.entityType === "post" && r.n.entityId ? prev.get(r.n.entityId) ?? { gone: true } : null })), nextCursor: rows.length > q.limit && last ? encodeCursor(last.n.createdAt, last.n.id) : null };
  });
  app.get("/notifications/unread-count", { preHandler: requireAuth }, async (req) => {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(N).where(and(eq(N.userId, me(req).id), isNull(N.readAt)));
    return { count: r.n };
  });
  // عدّاد غير المقروء لكل تبويب (شارة التبويب) والإجمالي
  app.get("/notifications/summary", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ type: N.type, n: sql<number>`count(*)::int` }).from(N).where(and(eq(N.userId, me(req).id), isNull(N.readAt))).groupBy(N.type);
    const tabs: Record<string, number> = {};
    for (const t of Object.keys(NOTIF_TABS)) { const ts = new Set(typesOfTab(t)); tabs[t] = rows.filter((r) => ts.has(r.type)).reduce((a, r) => a + r.n, 0); }
    return { total: rows.reduce((a, r) => a + r.n, 0), tabs };
  });
  app.post("/notifications/read", { preHandler: requireAuth }, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(200).optional() }), req.body ?? {});
    await db.update(N).set({ readAt: new Date() }).where(and(eq(N.userId, me(req).id), isNull(N.readAt), ids ? inArray(N.id, ids) : undefined));
    // مزامنة حالة القراءة بين أجهزة المستخدم (هاتف وموقع) دون إعادة تحميل
    const count = await unreadCount(me(req).id);
    emitToUser(me(req).id, "notification:read", { ids: ids ?? null, count });
    return { ok: true, count };
  });
  app.get("/notifications/categories", async () => ({ categories: [...new Set(Object.values(NOTIF_CATEGORY))] }));
}
