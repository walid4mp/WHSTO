import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, me } from "../lib/auth.js";
import { parse } from "../lib/validate.js";
import { decodeCursor, encodeCursor, pageQuery } from "../lib/pagination.js";
import { userCard } from "../lib/social.js";
import { NOTIF_CATEGORY, unreadCount } from "../lib/notify.js";
import { emitToUser } from "../lib/realtime.js";

const N = schema.notifications;
export default async function notificationRoutes(app: FastifyInstance) {
  app.get("/notifications", { preHandler: requireAuth }, async (req) => {
    const q = parse(pageQuery.extend({ unread: z.enum(["true", "false"]).optional(), category: z.string().max(24).optional() }), req.query);
    const c = decodeCursor(q.cursor);
    const types = q.category ? Object.entries(NOTIF_CATEGORY).filter(([, v]) => v === q.category).map(([k]) => k) : null;
    const rows = await db.select({ n: N, actor: userCard }).from(N).leftJoin(schema.users, eq(schema.users.id, N.actorId))
      .where(and(eq(N.userId, me(req).id), q.unread === "true" ? isNull(N.readAt) : undefined, types ? inArray(N.type, types.length ? types : ["__"]) : undefined,
        c ? or(lt(N.createdAt, c.date), and(eq(N.createdAt, c.date), lt(N.id, c.id))) : undefined))
      .orderBy(desc(N.createdAt), desc(N.id)).limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];
    return { items: items.map((r) => ({ ...r.n, actor: r.actor?.id ? r.actor : null })), nextCursor: rows.length > q.limit && last ? encodeCursor(last.n.createdAt, last.n.id) : null };
  });
  app.get("/notifications/unread-count", { preHandler: requireAuth }, async (req) => {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(N).where(and(eq(N.userId, me(req).id), isNull(N.readAt)));
    return { count: r.n };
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
