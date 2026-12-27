import { limitsFor } from "../lib/plans.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { overlaySchema, stickerSchema, strokeSchema } from "../lib/editor.js";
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
import { attachMusic, canViewStorySql, storyOut } from "../lib/stories.js";
import { sendMessage } from "./messages.js";
import type { AppError } from "../lib/errors.js";
import { notifyAvatar } from "../lib/avatarWatch.js";
import { emitToUser, isOnline } from "../lib/realtime.js";
import { notLimited } from "../lib/safety.js";

/** تلميح للمتابعين والأصدقاء المتصلين بأن شريط القصص تغيّر (بلا تفاصيل): يعيدون جلبه بقواعد الرؤية في الخادم */
async function hintFollowers(authorId: string) {
  const rows = (await db.execute(sql`SELECT follower_id AS id FROM follows WHERE followee_id = ${authorId} AND status = 'accepted'
    UNION SELECT CASE WHEN user_a = ${authorId} THEN user_b ELSE user_a END FROM friendships WHERE (user_a = ${authorId} OR user_b = ${authorId}) AND status = 'accepted' LIMIT 20000`)).rows;
  for (const r of rows) if (isOnline(r.id as string)) emitToUser(r.id as string, "stories:changed", {});
}

export { canViewStorySql };

const S = schema.stories;

async function loadStory(id: string, viewer: string, allowExpiredForAuthor = false) {
  const [s] = await db.select().from(S).where(and(eq(S.id, id), isNull(S.deletedAt), canViewStorySql(viewer)));
  if (!s) throw notFound("story_not_found");
  if (s.expiresAt < new Date() && !(allowExpiredForAuthor && s.authorId === viewer)) throw notFound("story_expired");
  return s;
}

const audienceEnum = z.enum(["public", "followers", "friends", "close_friends", "private"]);
const peopleList = z.array(z.string().uuid()).max(500);

export default async function storyRoutes(app: FastifyInstance) {
  app.post("/stories", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 100, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({
      type: z.enum(["image", "video", "text"]), mediaId: z.string().uuid().optional(), text: z.string().max(500).optional(),
      background: z.string().max(64).optional(), musicTitle: z.string().max(120).optional(),
      audience: audienceEnum.default("followers"),
      customAudience: peopleList.optional(), stickers: z.array(stickerSchema).max(20).default([]), allowReplies: z.boolean().default(true),
      allowShare: z.boolean().default(true), hiddenFrom: peopleList.default([]),
      durationSec: z.number().int().min(3).max(60).default(5),
      overlays: z.array(overlaySchema).max(20).default([]), drawing: z.array(strokeSchema).max(60).default([]),
      videoMuted: z.boolean().default(false), videoVolume: z.number().min(0).max(1).default(1),
      musicMediaId: z.string().uuid().optional(), musicStart: z.number().min(0).max(3600).default(0), musicVolume: z.number().min(0).max(1).default(1),
      trimStart: z.number().min(0).optional(), trimEnd: z.number().positive().optional(),
      clientKey: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
    }), req.body);
    const uid = me(req).id;
    // مدة القصة وعدد الملصقات: الحد الافتراضي 15 ثانية و10 ملصقات، وباقة الاشتراك قد ترفعهما (حتى 60 و20)
    const lim = await limitsFor(uid);
    if (b.durationSec > lim.storyDurationSec) throw badRequest("story_duration_limit", undefined, { max: lim.storyDurationSec });
    if (b.stickers.length > lim.storyStickers) throw badRequest("story_sticker_limit", undefined, { max: lim.storyStickers });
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
      // قص الفيديو: البداية قبل النهاية بثانية على الأقل، وضمن طول المقطع
      if (b.trimStart !== undefined || b.trimEnd !== undefined) {
        if (b.type !== "video") throw badRequest("trim_video_only");
        const len = (m.durationMs ?? 0) / 1000, st = b.trimStart ?? 0, en = b.trimEnd ?? len;
        if (en - st < 1 || (len > 0 && en > len + 0.5)) throw badRequest("invalid_trim");
      }
    } else if (b.trimStart !== undefined || b.trimEnd !== undefined) throw badRequest("trim_video_only");
    // الموسيقى: ملف صوتي رفعه صاحب القصة نفسه وجاهز للتشغيل
    if (b.musicMediaId) {
      const [a] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.musicMediaId), eq(schema.media.ownerId, uid)));
      if (!a || a.kind !== "audio" || a.status !== "ready" || a.isPrivate) throw badRequest("invalid_music");
      if (a.durationMs && b.musicStart > a.durationMs / 1000 - 1) throw badRequest("invalid_music_start");
    }
    // الإشارة: اسم المستخدم يأتي من قاعدة البيانات لا من العميل
    for (const st of b.stickers) if (st.type === "mention") {
      const [u] = await db.select({ username: schema.users.username }).from(schema.users).where(and(eq(schema.users.id, st.userId), eq(schema.users.status, "active")));
      if (!u) throw badRequest("invalid_sticker");
      st.username = u.username;
    }
    b.hiddenFrom = [...new Set(b.hiddenFrom)].filter((x) => x !== uid);
    if (b.overlays.length && (await moderateText(b.overlays.map((o) => o.text).join("\n"))).blocked) throw badRequest("content_policy_violation");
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
    notifyAvatar(s.authorId);
    void hintFollowers(s.authorId).catch(() => {});
    return { story: s };
  });

  /** شريط القصص: مجمعة حسب المؤلف، غير المشاهدة أولاً */
  app.get("/stories/feed", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await db.select({ s: S, author: userCard, seen: sql<boolean>`EXISTS (SELECT 1 FROM story_views v WHERE v.story_id = ${S.id} AND v.viewer_id = ${uid})`, m: schema.media })
      .from(S).innerJoin(schema.users, eq(schema.users.id, S.authorId)).leftJoin(schema.media, eq(schema.media.id, S.mediaId))
      .where(and(isNull(S.deletedAt), gt(S.expiresAt, new Date()), eq(schema.users.status, "active"), canViewStorySql(uid),
        sql`(${S.authorId} = ${uid} OR ${S.authorId} IN (SELECT followee_id FROM follows WHERE follower_id = ${uid} AND status='accepted') OR ${S.authorId} IN (SELECT CASE WHEN user_a = ${uid} THEN user_b ELSE user_a END FROM friendships WHERE (user_a = ${uid} OR user_b = ${uid}) AND status='accepted'))`,
        sql`NOT EXISTS (SELECT 1 FROM mutes m WHERE m.user_id = ${uid} AND m.muted_id = ${S.authorId} AND m.mute_stories)`))
      .orderBy(S.createdAt).limit(1000);
    const groups = new Map<string, { author: typeof rows[0]["author"]; stories: unknown[]; hasUnseen: boolean; latest: Date; isSelf: boolean }>();
    for (const r of rows) {
      const g = groups.get(r.author.id) ?? { author: r.author, stories: [], hasUnseen: false, latest: r.s.createdAt, isSelf: r.author.id === uid };
      g.stories.push({ ...storyOut(r.s, r.m, uid), seen: r.seen });
      g.hasUnseen ||= !r.seen; g.latest = r.s.createdAt;
      groups.set(r.author.id, g);
    }
    const withM = new Map((await attachMusic([...groups.values()].flatMap((g) => g.stories as Array<{ id: string; musicMediaId: string | null }>))).map((x) => [x.id, x]));
    for (const g of groups.values()) g.stories = (g.stories as Array<{ id: string }>).map((x) => withM.get(x.id) ?? x);
    return { items: [...groups.values()].sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || Number(b.hasUnseen) - Number(a.hasUnseen) || b.latest.getTime() - a.latest.getTime()) };
  });

  /** قصص مستخدم واحد النشطة (لفتح العارض من أي صورة شخصية): بقواعد الجمهور والحظر نفسها. الكتم لا يُطبق هنا لأن المستخدم طلبها صراحة */
  app.get("/users/:id/stories", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const { id } = parse(idParam, req.params);
    const rows = await db.select({ s: S, author: userCard, seen: sql<boolean>`EXISTS (SELECT 1 FROM story_views v WHERE v.story_id = ${S.id} AND v.viewer_id = ${uid})`, m: schema.media })
      .from(S).innerJoin(schema.users, eq(schema.users.id, S.authorId)).leftJoin(schema.media, eq(schema.media.id, S.mediaId))
      .where(and(eq(S.authorId, id), isNull(S.deletedAt), gt(S.expiresAt, new Date()), eq(schema.users.status, "active"), canViewStorySql(uid)))
      .orderBy(S.createdAt).limit(100);
    if (!rows.length) return { group: null };
    const stories = await attachMusic(rows.map((r) => ({ ...storyOut(r.s, r.m, uid), seen: r.seen })));
    return { group: { author: rows[0].author, stories, hasUnseen: rows.some((r) => !r.seen), latest: rows[rows.length - 1].s.createdAt, isSelf: id === uid } };
  });

  /** قصة واحدة (لفتح قصة مُشارَكة من محادثة): بنفس قواعد الرؤية، والمنتهية لصاحبها فقط */
  app.get("/stories/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const s = await loadStory(id, uid, true);
    const [r] = await db.select({ author: userCard, m: schema.media, seen: sql<boolean>`EXISTS (SELECT 1 FROM story_views v WHERE v.story_id = ${id} AND v.viewer_id = ${uid})` })
      .from(schema.users).leftJoin(schema.media, eq(schema.media.id, sql`${s.mediaId}`)).where(eq(schema.users.id, s.authorId));
    const [story] = await attachMusic([{ ...storyOut(s, r.m, uid), seen: r.seen }]);
    return { story, author: r.author };
  });

  app.post("/stories/:id/view", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const s = await loadStory(id, me(req).id);
    if (s.authorId === me(req).id) return { ok: true };
    const ins = await db.insert(schema.storyViews).values({ storyId: id, viewerId: me(req).id }).onConflictDoNothing().returning();
    if (ins.length) { await db.update(S).set({ viewCount: sql`${S.viewCount} + 1` }).where(eq(S.id, id)); notifyAvatar(s.authorId, [me(req).id]); }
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
    const b = parse(z.object({ stickerIndex: z.number().int().min(0).max(19), value: z.string().trim().min(1).max(500) }), req.body);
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
    return { viewCount: s.viewCount + (s.viewBoost ?? 0), reactions: viewers.filter((v) => v.reaction).length, replies, viewers, interactions };
  });

  app.delete("/stories/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await db.update(S).set({ deletedAt: new Date() }).where(and(eq(S.id, id), eq(S.authorId, me(req).id), isNull(S.deletedAt))).returning();
    if (!r.length) throw notFound();
    // الملف يُحذف من التخزين في الخلفية (القصص المنتهية لا تُحذف: الأرشيف والقصص المميزة)
    purgeLater([r[0].mediaId], "story_deleted");
    notifyAvatar(r[0].authorId);
    return { ok: true };
  });
  app.get("/me/stories/archive", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ s: S, m: schema.media }).from(S).leftJoin(schema.media, eq(schema.media.id, S.mediaId))
      .where(and(eq(S.authorId, me(req).id), isNull(S.deletedAt))).orderBy(desc(S.createdAt)).limit(200);
    return { items: await attachMusic(rows.map((r) => storyOut(r.s, r.m, me(req).id))) };
  });

  // تعديل إعدادات القصة بعد النشر (الجمهور، الإخفاء، الردود، المشاركة): لصاحبها فقط
  app.patch("/stories/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ audience: audienceEnum, customAudience: peopleList, hiddenFrom: peopleList, allowReplies: z.boolean(), allowShare: z.boolean() }).partial(), req.body);
    const uid = me(req).id;
    const [s] = await db.select().from(S).where(and(eq(S.id, id), eq(S.authorId, uid), isNull(S.deletedAt)));
    if (!s) throw notFound();
    if ((b.audience ?? s.audience) === "private" && !(b.customAudience ?? s.customAudience)?.length) throw badRequest("custom_audience_required");
    if (b.hiddenFrom) b.hiddenFrom = [...new Set(b.hiddenFrom)].filter((x) => x !== uid);
    const [u] = await db.update(S).set(b).where(eq(S.id, id)).returning();
    return { story: storyOut(u, null, uid) };
  });

  /**
   * إرسال القصة إلى محادثات (إن سمح صاحبها بالمشاركة). كل مستلم يرى المعاينة فقط إن كان يحق له مشاهدتها،
   * وقواعد المراسلة المعتادة تُطبَّق لكل مستلم.
   */
  app.post("/stories/:id/send", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      userIds: z.array(z.string().uuid()).max(20).default([]), conversationIds: z.array(z.string().uuid()).max(20).default([]),
      body: z.string().trim().max(1000).optional(), clientKey: z.string().regex(/^[A-Za-z0-9_-]{8,24}$/).optional(),
    }), req.body ?? {});
    const uid = me(req).id;
    const s = await loadStory(id, uid);
    if (!s.allowShare && s.authorId !== uid) throw forbidden("story_share_disabled");
    const users = [...new Set(b.userIds)].filter((u) => u !== uid), convs = [...new Set(b.conversationIds)];
    if (!users.length && !convs.length) throw badRequest("no_recipients");
    const results: Array<{ userId?: string; conversationId?: string; ok: boolean; error?: string }> = [];
    const one = async (target: string, send: (clientId?: string) => Promise<{ conversationId: string }>, key: "userId" | "conversationId") => {
      try { const m = await send(b.clientKey ? `${b.clientKey}:${target}` : undefined); results.push({ [key]: target, conversationId: m.conversationId, ok: true }); }
      catch (e) { results.push({ [key]: target, ok: false, error: (e as AppError).code ?? "send_failed" }); }
    };
    const input = (clientId?: string) => ({ kind: "story_share" as const, body: b.body || undefined, meta: { storyId: id }, clientId });
    for (const u of users) await one(u, (c) => sendDirectMessage(uid, u, input(c)), "userId");
    for (const c of convs) await one(c, (k) => sendMessage(c, uid, input(k)), "conversationId");
    return { sent: results.filter((r) => r.ok).length, results };
  });

  // الأبرز (Highlights): تبقى ظاهرة بعد انتهاء القصة، بعنوان وغلاف وترتيب يختاره صاحبها
  const ownStories = async (uid: string, ids: string[]) => {
    const own = await db.select({ id: S.id }).from(S).where(and(inArray(S.id, ids), eq(S.authorId, uid), isNull(S.deletedAt)));
    if (own.length !== new Set(ids).size) throw badRequest("invalid_stories");
  };
  const coverCheck = async (uid: string, b: { coverMediaId?: string | null; coverStoryId?: string | null }) => {
    if (b.coverMediaId) {
      const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.coverMediaId), eq(schema.media.ownerId, uid)));
      if (!m || m.status !== "ready" || m.kind !== "image") throw badRequest("invalid_cover");
    }
    if (b.coverStoryId) await ownStories(uid, [b.coverStoryId]);
  };
  const H = schema.storyHighlights, HI = schema.storyHighlightItems;
  app.post("/highlights", { preHandler: requireVerified }, async (req) => {
    const b = parse(z.object({ title: z.string().trim().min(1).max(40), storyIds: z.array(z.string().uuid()).min(1).max(100), coverMediaId: z.string().uuid().optional(), coverStoryId: z.string().uuid().optional() }), req.body);
    const uid = me(req).id;
    const ids = [...new Set(b.storyIds)];
    await ownStories(uid, ids);
    await coverCheck(uid, b);
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM story_highlights WHERE user_id = ${uid}`)).rows as Array<{ n: number }>;
    if (n >= 100) throw badRequest("too_many_highlights");
    const [h] = await db.insert(H).values({ userId: uid, title: b.title, coverMediaId: b.coverMediaId, coverStoryId: b.coverStoryId ?? ids[0], position: n }).returning();
    await db.insert(HI).values(ids.map((storyId, i) => ({ highlightId: h.id, storyId, position: i })));
    return { highlight: h };
  });
  app.patch("/highlights/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().trim().min(1).max(40), storyIds: z.array(z.string().uuid()).min(1).max(100), coverMediaId: z.string().uuid().nullable(), coverStoryId: z.string().uuid().nullable() }).partial(), req.body);
    const uid = me(req).id;
    const [h] = await db.select().from(H).where(and(eq(H.id, id), eq(H.userId, uid)));
    if (!h) throw notFound();
    await coverCheck(uid, b);
    const ids = b.storyIds ? [...new Set(b.storyIds)] : null;
    if (ids) await ownStories(uid, ids);
    await db.transaction(async (tx) => {
      const set: Partial<typeof H.$inferInsert> = {};
      if (b.title !== undefined) set.title = b.title;
      if (b.coverMediaId !== undefined) set.coverMediaId = b.coverMediaId;
      if (b.coverStoryId !== undefined) set.coverStoryId = b.coverStoryId;
      // غلاف من قصة أُزيلت من المجموعة يعود لأول قصة فيها
      if (ids && (b.coverStoryId === undefined ? h.coverStoryId : b.coverStoryId) && !ids.includes((b.coverStoryId ?? h.coverStoryId)!)) set.coverStoryId = ids[0];
      if (Object.keys(set).length) await tx.update(H).set(set).where(eq(H.id, id));
      if (ids) {
        await tx.delete(HI).where(eq(HI.highlightId, id));
        await tx.insert(HI).values(ids.map((storyId, i) => ({ highlightId: id, storyId, position: i })));
      }
    });
    const [u] = await db.select().from(H).where(eq(H.id, id));
    return { highlight: u };
  });
  /** ترتيب المجموعات في الملف الشخصي */
  app.put("/me/highlights/order", { preHandler: requireAuth }, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }), req.body);
    const uid = me(req).id;
    const mine = await db.select({ id: H.id }).from(H).where(eq(H.userId, uid));
    const set = new Set(mine.map((x) => x.id));
    if (ids.length !== set.size || !ids.every((x) => set.has(x))) throw badRequest("invalid_order");
    await db.transaction(async (tx) => { for (const [i, hid] of ids.entries()) await tx.update(H).set({ position: i }).where(eq(H.id, hid)); });
    return { ok: true };
  });
  app.get("/users/:id/highlights", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const hs = await db.select({ h: H, cm: schema.media }).from(H).leftJoin(schema.media, eq(schema.media.id, H.coverMediaId)).where(eq(H.userId, id)).orderBy(H.position, desc(H.createdAt));
    if (!hs.length) return { items: [] };
    // تُطبّق قواعد الجمهور الأصلية للقصة حتى في الأبرز
    const items = await db.select({ hid: HI.highlightId, pos: HI.position, s: S, m: schema.media })
      .from(HI).innerJoin(S, eq(S.id, HI.storyId)).leftJoin(schema.media, eq(schema.media.id, S.mediaId))
      .where(and(inArray(HI.highlightId, hs.map((x) => x.h.id)), isNull(S.deletedAt), canViewStorySql(uid)));
    const withM = new Map((await attachMusic(items.map((i) => storyOut(i.s, i.m, uid)))).map((x) => [x.id, x]));
    return {
      items: hs.map(({ h, cm }) => {
        const stories = items.filter((i) => i.hid === h.id).sort((a, b) => a.pos - b.pos).map((i) => withM.get(i.s.id)!);
        const coverStory = stories.find((x) => x.id === h.coverStoryId) ?? stories[0];
        const cover = cm ? mediaView(cm) : coverStory?.media ?? null;
        return { ...h, cover, coverStory: coverStory ? { id: coverStory.id, type: coverStory.type, background: coverStory.background, text: coverStory.text } : null, stories };
      }).filter((h) => h.stories.length || h.userId === uid),
    };
  });
  app.delete("/highlights/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(H).where(and(eq(H.id, id), eq(H.userId, me(req).id)));
    return { ok: true };
  });
}
