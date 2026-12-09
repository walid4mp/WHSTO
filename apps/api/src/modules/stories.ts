import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { userCard } from "../lib/social.js";
import { notify } from "../lib/notify.js";
import { mediaView } from "./media.js";
import { sendDirectMessage } from "./messages.js";
import { moderateText } from "../lib/moderation.js";
import { purgeLater } from "../lib/media-cleanup.js";

const S = schema.stories;

/** شرط SQL لرؤية القصة */
export function canViewStorySql(viewer: string) {
  return sql`(
    ${S.authorId} = ${viewer} OR (
      NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${S.authorId} AND b.blocked_id = ${viewer}) OR (b.blocker_id = ${viewer} AND b.blocked_id = ${S.authorId}))
      AND (
        (${S.audience} = 'public' AND (NOT (SELECT is_private FROM users WHERE id = ${S.authorId}) OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewer} AND f.followee_id = ${S.authorId} AND f.status='accepted')))
        OR (${S.audience} = 'followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewer} AND f.followee_id = ${S.authorId} AND f.status='accepted'))
        OR (${S.audience} = 'friends' AND EXISTS (SELECT 1 FROM friendships fr WHERE fr.status='accepted' AND ((fr.user_a = ${viewer} AND fr.user_b = ${S.authorId}) OR (fr.user_b = ${viewer} AND fr.user_a = ${S.authorId}))))
        OR (${S.audience} = 'close_friends' AND EXISTS (SELECT 1 FROM close_friends cf WHERE cf.user_id = ${S.authorId} AND cf.friend_id = ${viewer}))
        OR (${S.audience} = 'private' AND ${S.customAudience} ? ${viewer})
      )
    )
  )`;
}

async function loadStory(id: string, viewer: string, allowExpiredForAuthor = false) {
  const [s] = await db.select().from(S).where(and(eq(S.id, id), isNull(S.deletedAt), canViewStorySql(viewer)));
  if (!s) throw notFound("story_not_found");
  if (s.expiresAt < new Date() && !(allowExpiredForAuthor && s.authorId === viewer)) throw notFound("story_expired");
  return s;
}

const stickerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("poll"), question: z.string().max(100), options: z.array(z.string().max(40)).min(2).max(4), x: z.number(), y: z.number() }),
  z.object({ type: z.literal("question"), prompt: z.string().max(100), x: z.number(), y: z.number() }),
  z.object({ type: z.literal("mention"), userId: z.string().uuid(), x: z.number(), y: z.number() }),
  z.object({ type: z.literal("hashtag"), tag: z.string().max(60), x: z.number(), y: z.number() }),
  z.object({ type: z.literal("sticker"), stickerId: z.string().uuid(), x: z.number(), y: z.number(), scale: z.number().default(1) }),
  z.object({ type: z.literal("link"), url: z.string().url(), x: z.number(), y: z.number() }),
]);

export default async function storyRoutes(app: FastifyInstance) {
  app.post("/stories", { preHandler: requireVerified, config: { rateLimit: { max: 100, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({
      type: z.enum(["image", "video", "text"]), mediaId: z.string().uuid().optional(), text: z.string().max(500).optional(),
      background: z.string().max(64).optional(), musicTitle: z.string().max(120).optional(),
      audience: z.enum(["public", "followers", "friends", "close_friends", "private"]).default("followers"),
      customAudience: z.array(z.string().uuid()).max(500).optional(), stickers: z.array(stickerSchema).max(10).default([]), allowReplies: z.boolean().default(true),
      clientKey: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
    }), req.body);
    const uid = me(req).id;
    // إعادة إرسال القصة نفسها (نقرتان أو انقطاع بعد الحفظ): نعيد القصة المحفوظة بدل نسخة ثانية
    const prior = async () => {
      if (b.clientKey) { const [d] = await db.select().from(S).where(and(eq(S.authorId, uid), eq(S.clientKey, b.clientKey))); if (d) return d; }
      if (b.mediaId) { const [d] = await db.select().from(S).where(and(eq(S.authorId, uid), eq(S.mediaId, b.mediaId), isNull(S.deletedAt))); if (d) return d; }
      return null;
    };
    const dup = await prior();
    if (dup) return { story: dup, duplicate: true };
    if (b.type === "text" && !b.text?.trim()) throw badRequest("text_required");
    if (b.type !== "text") {
      if (!b.mediaId) throw badRequest("media_required");
      const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.mediaId), eq(schema.media.ownerId, uid)));
      if (!m || m.status !== "ready" || m.kind !== b.type || m.isPrivate) throw badRequest("invalid_media");
    }
    if (b.audience === "private" && !b.customAudience?.length) throw badRequest("custom_audience_required");
    if (b.text && (await moderateText(b.text)).blocked) throw badRequest("content_policy_violation");
    let s: typeof S.$inferSelect;
    try {
      [s] = await db.insert(S).values({ ...b, authorId: uid, expiresAt: new Date(Date.now() + 24 * 3600_000) }).returning();
    } catch (e) {
      const code = (e as { cause?: { code?: string }; code?: string }).cause?.code ?? (e as { code?: string }).code;
      const again = code === "23505" ? await prior() : null;
      if (again) return { story: again, duplicate: true };
      throw e;
    }
    for (const st of b.stickers) if (st.type === "mention") await notify({ userId: st.userId, type: "mention", actorId: uid, entityType: "story", entityId: s.id });
    return { story: s };
  });

  /** شريط القصص: مجمعة حسب المؤلف، غير المشاهدة أولاً */
  app.get("/stories/feed", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await db.select({ s: S, author: userCard, seen: sql<boolean>`EXISTS (SELECT 1 FROM story_views v WHERE v.story_id = ${S.id} AND v.viewer_id = ${uid})`, m: schema.media })
      .from(S).innerJoin(schema.users, eq(schema.users.id, S.authorId)).leftJoin(schema.media, eq(schema.media.id, S.mediaId))
      .where(and(isNull(S.deletedAt), gt(S.expiresAt, new Date()), eq(schema.users.status, "active"), canViewStorySql(uid),
        sql`(${S.authorId} = ${uid} OR ${S.authorId} IN (SELECT followee_id FROM follows WHERE follower_id = ${uid} AND status='accepted') OR ${S.authorId} IN (SELECT CASE WHEN user_a = ${uid} THEN user_b ELSE user_a END FROM friendships WHERE (user_a = ${uid} OR user_b = ${uid}) AND status='accepted'))`,
        sql`NOT EXISTS (SELECT 1 FROM mutes m WHERE m.user_id = ${uid} AND m.muted_id = ${S.authorId})`))
      .orderBy(S.createdAt).limit(1000);
    const groups = new Map<string, { author: typeof rows[0]["author"]; stories: unknown[]; hasUnseen: boolean; latest: Date; isSelf: boolean }>();
    for (const r of rows) {
      const g = groups.get(r.author.id) ?? { author: r.author, stories: [], hasUnseen: false, latest: r.s.createdAt, isSelf: r.author.id === uid };
      g.stories.push({ ...r.s, customAudience: undefined, media: r.m ? mediaView(r.m) : null, seen: r.seen });
      g.hasUnseen ||= !r.seen; g.latest = r.s.createdAt;
      groups.set(r.author.id, g);
    }
    return { items: [...groups.values()].sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || Number(b.hasUnseen) - Number(a.hasUnseen) || b.latest.getTime() - a.latest.getTime()) };
  });

  app.post("/stories/:id/view", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const s = await loadStory(id, me(req).id);
    if (s.authorId === me(req).id) return { ok: true };
    const ins = await db.insert(schema.storyViews).values({ storyId: id, viewerId: me(req).id }).onConflictDoNothing().returning();
    if (ins.length) await db.update(S).set({ viewCount: sql`${S.viewCount} + 1` }).where(eq(S.id, id));
    return { ok: true };
  });
  app.post("/stories/:id/react", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { reaction } = parse(z.object({ reaction: z.string().min(1).max(16) }), req.body);
    const s = await loadStory(id, me(req).id);
    await db.insert(schema.storyViews).values({ storyId: id, viewerId: me(req).id, reaction }).onConflictDoUpdate({ target: [schema.storyViews.storyId, schema.storyViews.viewerId], set: { reaction } });
    await notify({ userId: s.authorId, type: "story_reaction", actorId: me(req).id, entityType: "story", entityId: id, data: { reaction } });
    return { ok: true };
  });
  app.post("/stories/:id/reply", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(1000) }), req.body);
    const s = await loadStory(id, me(req).id);
    if (!s.allowReplies) throw forbidden("replies_disabled");
    if (s.authorId === me(req).id) throw badRequest("cannot_reply_own_story");
    const msg = await sendDirectMessage(me(req).id, s.authorId, { kind: "story_reply", body, meta: { storyId: id } });
    await notify({ userId: s.authorId, type: "story_reply", actorId: me(req).id, entityType: "story", entityId: id });
    return { message: msg };
  });
  app.post("/stories/:id/interact", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ stickerIndex: z.number().int().min(0).max(9), value: z.string().trim().min(1).max(500) }), req.body);
    const s = await loadStory(id, me(req).id);
    const st = s.stickers?.[b.stickerIndex] as { type?: string; options?: string[] } | undefined;
    if (!st || (st.type !== "poll" && st.type !== "question")) throw badRequest("invalid_sticker");
    if (st.type === "poll" && !st.options?.includes(b.value)) throw badRequest("invalid_option");
    if (st.type === "poll") {
      const [already] = await db.select({ x: sql`1` }).from(schema.storyInteractions).where(and(eq(schema.storyInteractions.storyId, id), eq(schema.storyInteractions.userId, me(req).id), eq(schema.storyInteractions.stickerIndex, b.stickerIndex)));
      if (already) throw badRequest("already_voted");
    }
    await db.insert(schema.storyInteractions).values({ storyId: id, userId: me(req).id, stickerIndex: b.stickerIndex, kind: st.type === "poll" ? "poll_vote" : "answer", value: b.value });
    const results = st.type === "poll" ? (await db.execute(sql`SELECT value, count(*)::int AS n FROM story_interactions WHERE story_id = ${id} AND sticker_index = ${b.stickerIndex} GROUP BY value`)).rows : null;
    return { ok: true, results };
  });

  // للمؤلف: المشاهدون والتفاعلات والتحليلات
  app.get("/stories/:id/insights", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [s] = await db.select().from(S).where(and(eq(S.id, id), eq(S.authorId, me(req).id)));
    if (!s) throw notFound();
    const viewers = await db.select({ ...userCard, reaction: schema.storyViews.reaction, viewedAt: schema.storyViews.createdAt }).from(schema.storyViews)
      .innerJoin(schema.users, eq(schema.users.id, schema.storyViews.viewerId)).where(eq(schema.storyViews.storyId, id)).orderBy(desc(schema.storyViews.createdAt)).limit(1000);
    const interactions = await db.select({ ...userCard, stickerIndex: schema.storyInteractions.stickerIndex, kind: schema.storyInteractions.kind, value: schema.storyInteractions.value })
      .from(schema.storyInteractions).innerJoin(schema.users, eq(schema.users.id, schema.storyInteractions.userId)).where(eq(schema.storyInteractions.storyId, id));
    const [{ replies }] = (await db.execute(sql`SELECT count(*)::int AS replies FROM messages WHERE kind = 'story_reply' AND meta->>'storyId' = ${id}`)).rows as Array<{ replies: number }>;
    return { viewCount: s.viewCount, reactions: viewers.filter((v) => v.reaction).length, replies, viewers, interactions };
  });

  app.delete("/stories/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await db.update(S).set({ deletedAt: new Date() }).where(and(eq(S.id, id), eq(S.authorId, me(req).id), isNull(S.deletedAt))).returning();
    if (!r.length) throw notFound();
    // الملف يُحذف من التخزين في الخلفية (القصص المنتهية لا تُحذف: الأرشيف والقصص المميزة)
    purgeLater([r[0].mediaId], "story_deleted");
    return { ok: true };
  });
  app.get("/me/stories/archive", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ s: S, m: schema.media }).from(S).leftJoin(schema.media, eq(schema.media.id, S.mediaId))
      .where(and(eq(S.authorId, me(req).id), isNull(S.deletedAt))).orderBy(desc(S.createdAt)).limit(200);
    return { items: rows.map((r) => ({ ...r.s, media: r.m ? mediaView(r.m) : null })) };
  });

  // الأبرز (Highlights): تبقى ظاهرة بعد انتهاء القصة
  app.post("/highlights", { preHandler: requireVerified }, async (req) => {
    const b = parse(z.object({ title: z.string().trim().min(1).max(40), storyIds: z.array(z.string().uuid()).min(1).max(100) }), req.body);
    const own = await db.select({ id: S.id, mediaId: S.mediaId }).from(S).where(and(inArray(S.id, b.storyIds), eq(S.authorId, me(req).id), isNull(S.deletedAt)));
    if (own.length !== b.storyIds.length) throw badRequest("invalid_stories");
    const [h] = await db.insert(schema.storyHighlights).values({ userId: me(req).id, title: b.title }).returning();
    await db.insert(schema.storyHighlightItems).values(b.storyIds.map((storyId, i) => ({ highlightId: h.id, storyId, position: i })));
    return { highlight: h };
  });
  app.get("/users/:id/highlights", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const hs = await db.select().from(schema.storyHighlights).where(eq(schema.storyHighlights.userId, id)).orderBy(desc(schema.storyHighlights.createdAt));
    if (!hs.length) return { items: [] };
    // تُطبّق قواعد الجمهور الأصلية للقصة حتى في الأبرز
    const items = await db.select({ hid: schema.storyHighlightItems.highlightId, pos: schema.storyHighlightItems.position, s: S, m: schema.media })
      .from(schema.storyHighlightItems).innerJoin(S, eq(S.id, schema.storyHighlightItems.storyId)).leftJoin(schema.media, eq(schema.media.id, S.mediaId))
      .where(and(inArray(schema.storyHighlightItems.highlightId, hs.map((h) => h.id)), isNull(S.deletedAt), canViewStorySql(me(req).id)));
    return { items: hs.map((h) => ({ ...h, stories: items.filter((i) => i.hid === h.id).sort((a, b) => a.pos - b.pos).map((i) => ({ ...i.s, customAudience: undefined, media: i.m ? mediaView(i.m) : null })) })).filter((h) => h.stories.length) };
  });
  app.delete("/highlights/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.storyHighlights).where(and(eq(schema.storyHighlights.id, id), eq(schema.storyHighlights.userId, me(req).id)));
    return { ok: true };
  });
}
