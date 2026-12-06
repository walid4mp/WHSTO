import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { isBlockedEither, pair, userCard } from "../lib/social.js";
import { notify } from "../lib/notify.js";
import { getOrCreateDirect } from "./messages.js";
import { mediaView } from "./media.js";

const RL = schema.relationships;
const ADULT = 18;

async function age(userId: string) {
  const [u] = await db.select({ b: schema.users.birthDate }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u?.b) return null;
  return Math.floor((Date.now() - new Date(u.b).getTime()) / (365.25 * 86400_000));
}
async function myActive(uid: string, statuses = ["active", "pending"]) {
  return db.select().from(RL).where(and(or(eq(RL.userA, uid), eq(RL.userB, uid)), inArray(RL.status, statuses)));
}
async function requireParty(id: string, uid: string) {
  const [r] = await db.select().from(RL).where(eq(RL.id, id));
  if (!r || (r.userA !== uid && r.userB !== uid)) throw notFound();
  return r;
}

/**
 * WHSTO Love: علاقات خاصة بين بالغين بموافقة صريحة من الطرفين.
 * لا يوجد اكتشاف عام/مواعدة. لا تُعرض العلاقة علناً إلا بموافقة الطرفين معاً.
 */
export default async function loveRoutes(app: FastifyInstance) {
  app.get("/love", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await myActive(uid);
    const out = [];
    for (const r of rows) {
      const partnerId = r.userA === uid ? r.userB : r.userA;
      const [partner] = await db.select(userCard).from(schema.users).where(eq(schema.users.id, partnerId));
      const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM love_memories WHERE relationship_id = ${r.id}`)).rows as Array<{ n: number }>;
      out.push({
        id: r.id, status: r.status, since: r.since, partner, incoming: r.status === "pending" && r.requestedBy !== uid,
        conversationId: r.conversationId, memoriesCount: n,
        myPublicConsent: r.userA === uid ? r.publicConsentA : r.publicConsentB,
        partnerPublicConsent: r.userA === uid ? r.publicConsentB : r.publicConsentA,
        daysTogether: r.since ? Math.floor((Date.now() - new Date(r.since).getTime()) / 86400_000) : null,
      });
    }
    return { items: out };
  });

  app.post("/love/requests", { preHandler: requireVerified, config: { rateLimit: { max: 10, timeWindow: "1 day" } } }, async (req) => {
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    const uid = me(req).id;
    if (userId === uid) throw badRequest("invalid");
    const [a1, a2] = [await age(uid), await age(userId)];
    if (a1 === null || a1 < ADULT || a2 === null || a2 < ADULT) throw forbidden("adults_only");
    if (await isBlockedEither(uid, userId)) throw forbidden("blocked");
    // يجب أن تكون هناك معرفة مسبقة (متابعة متبادلة أو صداقة) — لا طلبات من غرباء
    const [mutual] = (await db.execute(sql`SELECT 1 FROM follows a JOIN follows b ON a.follower_id = b.followee_id AND a.followee_id = b.follower_id
      WHERE a.follower_id = ${uid} AND a.followee_id = ${userId} AND a.status='accepted' AND b.status='accepted'
      UNION SELECT 1 FROM friendships WHERE user_a = ${pair(uid, userId)[0]} AND user_b = ${pair(uid, userId)[1]} AND status = 'accepted'`)).rows;
    if (!mutual) throw forbidden("requires_mutual_connection");
    if ((await myActive(uid)).length || (await myActive(userId, ["active"])).length) throw conflict("relationship_exists");
    const [a, b] = pair(uid, userId);
    const [r] = await db.insert(RL).values({ userA: a, userB: b, requestedBy: uid }).returning();
    await notify({ userId, type: "relationship", actorId: uid, entityType: "relationship", entityId: r.id, data: { action: "request" } });
    return { relationship: { id: r.id, status: r.status } };
  });

  app.post("/love/:id/:action", { preHandler: requireVerified }, async (req) => {
    const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(["accept", "decline", "end", "cancel"]) }), req.params);
    const uid = me(req).id;
    const r = await requireParty(id, uid);
    const partner = r.userA === uid ? r.userB : r.userA;
    if (action === "accept") {
      if (r.status !== "pending" || r.requestedBy === uid) throw badRequest("invalid_state");
      const { conv } = await getOrCreateDirect(r.requestedBy, uid, "love");
      await db.update(RL).set({ status: "active", conversationId: conv.id, since: sql`current_date` as unknown as string }).where(eq(RL.id, id));
      await db.delete(RL).where(and(or(eq(RL.userA, uid), eq(RL.userB, uid), eq(RL.userA, partner), eq(RL.userB, partner)), eq(RL.status, "pending"), sql`${RL.id} <> ${id}`));
      await notify({ userId: partner, type: "relationship", actorId: uid, entityType: "relationship", entityId: id, data: { action: "accepted" } });
    } else if (action === "decline" || action === "cancel") {
      if (r.status !== "pending") throw badRequest("invalid_state");
      if (action === "cancel" && r.requestedBy !== uid) throw forbidden();
      await db.update(RL).set({ status: "declined", endedAt: new Date() }).where(eq(RL.id, id));
    } else {
      if (r.status !== "active") throw badRequest("invalid_state");
      // إنهاء أحادي الجانب مسموح دائماً (سلامة)، ويُلغى العرض العام فوراً
      await db.update(RL).set({ status: "ended", endedAt: new Date(), publicConsentA: false, publicConsentB: false }).where(eq(RL.id, id));
      await notify({ userId: partner, type: "relationship", actorId: uid, entityType: "relationship", entityId: id, data: { action: "ended" } });
    }
    return { ok: true };
  });

  app.patch("/love/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), showPublicly: z.boolean() }).partial(), req.body);
    const uid = me(req).id;
    const r = await requireParty(id, uid);
    if (r.status !== "active") throw badRequest("invalid_state");
    if (b.since && new Date(b.since) > new Date()) throw badRequest("invalid_date");
    await db.update(RL).set({ ...(b.since ? { since: b.since } : {}), ...(b.showPublicly !== undefined ? (r.userA === uid ? { publicConsentA: b.showPublicly } : { publicConsentB: b.showPublicly }) : {}) }).where(eq(RL.id, id));
    return { ok: true };
  });

  // الذكريات المشتركة والخط الزمني والألبوم الخاص
  app.get("/love/:id/memories", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await requireParty(id, me(req).id);
    if (r.status !== "active") throw forbidden();
    const rows = await db.select({ m: schema.loveMemories, media: schema.media }).from(schema.loveMemories).leftJoin(schema.media, eq(schema.media.id, schema.loveMemories.mediaId))
      .where(eq(schema.loveMemories.relationshipId, id)).orderBy(desc(schema.loveMemories.happenedOn)).limit(500);
    return { items: rows.map((x) => ({ ...x.m, media: x.media ? mediaView(x.media) : null })) };
  });
  app.post("/love/:id/memories", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().trim().min(1).max(120), note: z.string().max(2000).default(""), mediaId: z.string().uuid().optional(), happenedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), kind: z.enum(["memory", "anniversary", "occasion"]).default("memory"), remind: z.boolean().default(false) }), req.body);
    const r = await requireParty(id, me(req).id);
    if (r.status !== "active") throw forbidden();
    if (b.mediaId) {
      const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.mediaId), eq(schema.media.ownerId, me(req).id)));
      if (!m) throw badRequest("invalid_media");
      if (!m.isPrivate) await db.update(schema.media).set({ isPrivate: true }).where(eq(schema.media.id, m.id));
    }
    const [mem] = await db.insert(schema.loveMemories).values({ ...b, relationshipId: id, authorId: me(req).id }).returning();
    const partner = r.userA === me(req).id ? r.userB : r.userA;
    await notify({ userId: partner, type: "relationship", actorId: me(req).id, entityType: "relationship", entityId: id, data: { action: "memory_added", title: b.title } });
    return { memory: mem };
  });
  app.delete("/love/:id/memories/:memoryId", { preHandler: requireAuth }, async (req) => {
    const { id, memoryId } = parse(z.object({ id: z.string().uuid(), memoryId: z.string().uuid() }), req.params);
    await requireParty(id, me(req).id);
    await db.delete(schema.loveMemories).where(and(eq(schema.loveMemories.id, memoryId), eq(schema.loveMemories.relationshipId, id)));
    return { ok: true };
  });
}
