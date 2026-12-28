import { webUrl } from "../lib/site.js";
import { mixVariant, requestMix, type MixEdit } from "../lib/reel-mix.js";
import { publicMediaUrl, signedMediaUrl } from "../lib/storage.js";
import { getSetting, regionCountries, RECO_DEFAULTS } from "../lib/identity.js";
import type { FeedScope } from "../db/schema.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql, ne } from "drizzle-orm";
import { hasBenefitSql, userHasBenefit } from "../lib/verification.js";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, optionalAuth, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound, unavailable } from "../lib/errors.js";
import { requestWatermark, wmFailed, wmVariant } from "../lib/watermark.js";
import { userHasPlanBenefit } from "../lib/plans.js";
import { canViewPostSql, isBlockedEither, addXp, userCard } from "../lib/social.js";
import { attachTags, hydratePosts, type PostRow } from "../lib/posts.js";
import { notify } from "../lib/notify.js";
import { commentMentionsMap, resolveMentions } from "../lib/mentions.js";
import { social } from "../lib/social-settings.js";
import { reelEditSchema, type ReelEdit } from "../lib/editor.js";
import { decodeCursor, encodeCursor, pageQuery } from "../lib/pagination.js";
import { hasPermission } from "../lib/rbac.js";
import { injectSponsored } from "../lib/ads.js";
import { moderateText } from "../lib/moderation.js";
import { purgeLater } from "../lib/media-cleanup.js";
import { makeReelCover } from "../lib/reel-cover.js";
import { sendDirectMessage, sendMessage } from "./messages.js";
import { mediaView } from "./media.js";
import type { AppError } from "../lib/errors.js";
import { notLimited } from "../lib/safety.js";
import { isRestrictedBy } from "../lib/safety.js";
import { areFriends, isFollowing } from "../lib/social.js";

/** إعداد صاحب المنشور «من يعلّق»: everyone|followers|following|friends|none */
async function canComment(owner: string, actor: string) {
  const [s] = await db.select({ v: schema.userSettings.commentsFrom }).from(schema.userSettings).where(eq(schema.userSettings.userId, owner));
  const v = s?.v ?? "everyone";
  if (v === "everyone") return true;
  if (v === "none") return false;
  if (v === "followers") return isFollowing(actor, owner);
  if (v === "following") return isFollowing(owner, actor);
  return areFriends(owner, actor);
}

const P = schema.posts, C = schema.comments, R = schema.reactions;
const MAX_PINNED = 3;
const REACTIONS = ["like", "love", "haha", "wow", "sad", "angry", "fire", "clap"] as const;

const createSchema = z.object({
  type: z.enum(["text", "photo", "video", "poll", "reel"]),
  body: z.string().max(5000).default(""),
  mediaIds: z.array(z.string().uuid()).max(10).default([]),
  altTexts: z.array(z.string().max(300)).max(10).optional(),
  visibility: z.enum(["public", "followers", "friends", "close_friends", "private"]).default("public"),
  poll: z.object({ question: z.string().trim().min(1).max(300), options: z.array(z.string().trim().min(1).max(100)).min(2).max(6), durationHours: z.number().int().min(1).max(168).default(24), multiple: z.boolean().default(false) }).optional(),
  quoteOfId: z.string().uuid().optional(),
  communityId: z.string().uuid().optional(),
  status: z.enum(["published", "draft", "scheduled"]).default("published"),
  scheduledAt: z.string().datetime().optional(),
  allowComments: z.boolean().default(true),
  allowDownload: z.boolean().default(true),
  allowDuet: z.boolean().default(true),
  audioTitle: z.string().max(120).optional(),
  captionsVtt: z.string().max(100_000).optional(),
  coverMediaId: z.string().uuid().optional(),
  location: z.string().max(120).optional(),
  isSensitive: z.boolean().default(false),
  /** تحرير الريلز (نفس صيغة محرر القصص) */
  edit: reelEditSchema.optional(),
  /** نشر من مسودة: تُحذف المسودة بعد النشر */
  draftId: z.string().uuid().optional(),
  /** رابط قابل للنقر على الريلز/الفيديو: لأصحاب ميزة التوثيق videoLinks فقط */
  link: z.object({ url: z.string().trim().max(500), label: z.string().trim().max(40).optional() }).nullable().optional(),
  /** مفتاح المسودة من العميل: يمنع تكرار المنشور عند النقر مرتين أو إعادة المحاولة بعد انقطاع */
  clientKey: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
});

/** يتحقق من الرابط: https فقط، بلا بيانات دخول في العنوان، ونص آمن؛ ويشترط ميزة videoLinks */
async function checkPostLink(uid: string, type: string, link: { url: string; label?: string } | null | undefined) {
  if (link === undefined) return undefined;
  if (link === null || !link.url) return { linkUrl: null, linkLabel: null };
  if (type !== "reel" && type !== "video") throw badRequest("link_video_only");
  if (!(await userHasBenefit(uid, "videoLinks"))) throw forbidden("verification_required");
  let u: URL;
  try { u = new URL(link.url); } catch { throw badRequest("invalid_link"); }
  if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) throw badRequest("invalid_link");
  const label = link.label?.trim() || null;
  if ((await moderateText(`${u.hostname} ${label ?? ""}`, uid)).blocked) throw badRequest("content_policy_violation");
  return { linkUrl: u.toString(), linkLabel: label };
}

export async function loadVisiblePost(id: string, viewerId: string | null) {
  const [p] = await db.select().from(P).where(and(eq(P.id, id), isNull(P.deletedAt),
    or(eq(P.status, "published"), viewerId ? eq(P.authorId, viewerId) : sql`false`), canViewPostSql(viewerId)));
  if (!p) throw notFound("post_not_found");
  return p;
}

export async function publishSideEffects(p: PostRow) {
  void import("../lib/ai.js").then((m) => m.aiModerateAsync("post", p.id, p.body));
  await db.update(schema.users).set({ postCount: sql`${schema.users.postCount} + 1` }).where(eq(schema.users.id, p.authorId));
  const mentioned = await attachTags(p.id, p.authorId, p.body);
  for (const uid of mentioned) await notify({ userId: uid, type: "mention", actorId: p.authorId, entityType: "post", entityId: p.id });
  await addXp(p.authorId, p.type === "reel" ? 15 : 10, "post_published", p.id);
}

function cursorWhere(q: { cursor?: string }, col = P.publishedAt) {
  const c = decodeCursor(q.cursor);
  return c ? or(lt(col, c.date), and(eq(col, c.date), lt(P.id, c.id))) : undefined;
}
function pageOut<T extends PostRow>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { rows: items, nextCursor: rows.length > limit && last ? encodeCursor(last.publishedAt ?? last.createdAt, last.id) : null };
}
/** الحسابات المكتومة (منشوراتها) والمنشورات المخفية أو «غير مهتم» لا تظهر للمشاهد */
const mutedSql = (viewer: string) => sql`(NOT EXISTS (SELECT 1 FROM mutes m WHERE m.user_id = ${viewer} AND m.muted_id = ${P.authorId} AND m.mute_posts)
  AND NOT EXISTS (SELECT 1 FROM not_interested ni WHERE ni.user_id = ${viewer} AND ni.post_id = ${P.id}))`;

/** يتحقق من تحرير الريلز مقابل إعدادات الإدارة والملف نفسه، ويثبّت ما يأتي من الخادم (اسم المُشار إليه، مصدر الموسيقى) */
async function validateReelEdit(e: ReelEdit, uid: string, durSec: number) {
  const ed = await social("social.reelEditor"), mc = await social("social.music"), sc = await social("social.stickers");
  const off = (on: boolean, used: boolean) => { if (used && !on) throw forbidden("feature_disabled"); };
  off(ed.text, e.overlays.some((o) => o.type === "text"));
  off(ed.stickers, e.stickers.length > 0 || e.overlays.some((o) => o.type === "emoji"));
  off(ed.drawing, e.drawing.length > 0);
  off(ed.filters, e.filter !== "none" || e.effect !== "none");
  off(ed.speed, e.speed !== 1);
  off(ed.trim, e.trimStart !== undefined || e.trimEnd !== undefined);
  off(ed.music, !!e.music);
  for (const st of e.stickers) {
    const allowed: Record<string, boolean> = { poll: sc.poll, question: sc.question, mention: sc.mention, location: sc.location, gif: sc.gif, whsto: sc.whsto, sticker: sc.whsto, hashtag: true, link: true };
    off(allowed[st.type] !== false, true);
  }
  if (e.trimStart !== undefined || e.trimEnd !== undefined) {
    const st = e.trimStart ?? 0, en = e.trimEnd ?? durSec;
    if (en - st < 1 || (durSec > 0 && en > durSec + 0.5)) throw badRequest("invalid_trim");
  }
  const texts = e.overlays.map((o) => o.text).concat(e.stickers.flatMap((s) => (s.type === "poll" ? [s.question, ...s.options] : s.type === "question" ? [s.prompt] : s.type === "location" ? [s.name] : [])));
  if (texts.length && (await moderateText(texts.join("\n"), uid)).blocked) throw badRequest("content_policy_violation");
  for (const st of e.stickers) if (st.type === "mention") {
    const [u] = await db.select({ username: schema.users.username }).from(schema.users).where(and(eq(schema.users.id, st.userId), eq(schema.users.status, "active")));
    if (!u || (await isBlockedEither(uid, st.userId))) throw badRequest("invalid_sticker");
    st.username = u.username;
  }
  let musicTrackId: string | null = null;
  if (e.music) {
    const clipMax = mc.maxClipSec;
    if (e.music.trackId) {
      if (!mc.library) throw forbidden("feature_disabled");
      const [t] = await db.select().from(schema.musicTracks).where(and(eq(schema.musicTracks.id, e.music.trackId), eq(schema.musicTracks.active, true)));
      if (!t) throw badRequest("invalid_music");
      if (t.durationMs && e.music.start > t.durationMs / 1000 - 1) throw badRequest("invalid_music_start");
      musicTrackId = t.id;
    } else {
      if (!mc.userUpload) throw forbidden("feature_disabled");
      const [a] = await db.select().from(schema.media).where(and(eq(schema.media.id, e.music.mediaId!), eq(schema.media.ownerId, uid)));
      if (!a || a.kind !== "audio" || a.status !== "ready" || a.isPrivate) throw badRequest("invalid_music");
      if (a.durationMs && e.music.start > a.durationMs / 1000 - 1) throw badRequest("invalid_music_start");
    }
    if (e.music.end !== undefined && e.music.end - e.music.start > clipMax + 0.5) throw badRequest("music_clip_too_long", undefined, { maxSec: clipMax });
  }
  return { edit: e as unknown as Record<string, unknown>, musicTrackId };
}

export default async function postRoutes(app: FastifyInstance) {
  // ── إنشاء منشور ──
  app.post("/posts", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(createSchema, req.body);
    const uid = me(req).id;
    // إعادة إرسال المسودة نفسها: نعيد المنشور المحفوظ ولا ننشئ نسخة ثانية
    const existing = async () => {
      if (b.clientKey) {
        const [dup] = await db.select().from(P).where(and(eq(P.authorId, uid), eq(P.clientKey, b.clientKey)));
        if (dup) return dup;
      }
      if (!b.mediaIds.length) return null;
      // الوسائط نفسها مرفقة بمنشور سابق لك (تطبيق أُغلق بعد النشر ثم أُعيد الإرسال)
      const used = await db.select({ postId: schema.postMedia.postId }).from(schema.postMedia).innerJoin(P, eq(P.id, schema.postMedia.postId))
        .where(and(inArray(schema.postMedia.mediaId, b.mediaIds), eq(P.authorId, uid), isNull(P.deletedAt)));
      if (!used.length) return null;
      const ids = [...new Set(used.map((u) => u.postId))];
      const [first] = await db.select().from(P).where(eq(P.id, ids[0]));
      const all = await db.select({ mediaId: schema.postMedia.mediaId }).from(schema.postMedia).where(eq(schema.postMedia.postId, ids[0]));
      if (ids.length === 1 && all.length === b.mediaIds.length && b.mediaIds.every((m) => all.some((a) => a.mediaId === m))) return first;
      throw badRequest("media_already_used");
    };
    const dupOut = async (dup: PostRow) => {
      if (dup.deletedAt) throw conflict("duplicate");
      req.log.info({ postId: dup.id }, "post_create_duplicate_returned");
      const [h] = await hydratePosts([dup], uid);
      return { post: h, duplicate: true };
    };
    const prior = await existing();
    if (prior) return dupOut(prior);
    const mediaRows = b.mediaIds.length ? await db.select().from(schema.media).where(and(inArray(schema.media.id, b.mediaIds), eq(schema.media.ownerId, uid))) : [];
    if (mediaRows.length !== b.mediaIds.length) throw badRequest("invalid_media");
    if (mediaRows.some((m) => m.status !== "ready")) throw badRequest("media_not_ready");
    if (mediaRows.some((m) => m.isPrivate)) throw badRequest("invalid_media");
    const kinds = mediaRows.map((m) => m.kind);
    if (b.type === "text" && (kinds.length || !b.body.trim())) throw badRequest("text_post_requires_body_only");
    if (b.type === "photo" && (!kinds.length || kinds.some((k) => k !== "image"))) throw badRequest("photo_post_requires_images");
    if ((b.type === "video" || b.type === "reel") && (kinds.length !== 1 || kinds[0] !== "video")) throw badRequest("video_post_requires_one_video");
    let edit: Record<string, unknown> = {};
    let musicTrackId: string | null = null;
    if (b.type === "reel") {
      const rc = await social("social.reels");
      if (!rc.enabled) throw forbidden("feature_disabled");
      const durSec = (mediaRows[0].durationMs ?? 0) / 1000;
      const st = b.edit?.trimStart ?? 0, en = b.edit?.trimEnd ?? durSec;
      // المدة المنشورة فعلاً بعد القص والسرعة
      if ((en - st) / (b.edit?.speed ?? 1) > rc.maxDurationSec + 0.5) throw badRequest("reel_too_long", undefined, { maxSec: rc.maxDurationSec });
      if (b.edit) ({ edit, musicTrackId } = await validateReelEdit(b.edit, uid, durSec));
    } else if (b.edit) throw badRequest("edit_reel_only");
    if (b.type === "poll" && (!b.poll || kinds.length)) throw badRequest("poll_required");
    if (b.status === "scheduled") {
      if (!b.scheduledAt || new Date(b.scheduledAt) <= new Date()) throw badRequest("invalid_schedule");
      if (new Date(b.scheduledAt).getTime() > Date.now() + 90 * 86400_000) throw badRequest("invalid_schedule");
    }
    if (b.quoteOfId) await loadVisiblePost(b.quoteOfId, uid);
    if (b.communityId) {
      const [m] = await db.select().from(schema.communityMembers).where(and(eq(schema.communityMembers.communityId, b.communityId), eq(schema.communityMembers.userId, uid), eq(schema.communityMembers.status, "member")));
      if (!m) throw forbidden("not_a_member");
    }
    const mod = await moderateText(b.body + " " + (b.poll?.question ?? ""), uid);
    if (mod.blocked) throw badRequest("content_policy_violation", mod.reason ?? undefined);
    const link = (await checkPostLink(uid, b.type, b.link)) ?? {};
    const now = new Date();
    let post: PostRow;
    try { post = await db.transaction(async (tx) => {
      const [p] = await tx.insert(P).values({
        authorId: uid, clientKey: b.clientKey, type: b.type, body: b.body, visibility: b.visibility, status: b.status,
        scheduledAt: b.scheduledAt ? new Date(b.scheduledAt) : null, publishedAt: b.status === "published" ? now : null,
        quoteOfId: b.quoteOfId, communityId: b.communityId, allowComments: b.allowComments, allowDownload: b.allowDownload,
        allowDuet: b.allowDuet, audioTitle: b.audioTitle, captionsVtt: b.captionsVtt, location: b.location,
        isSensitive: b.isSensitive || mod.sensitive, coverMediaId: b.coverMediaId, edit, musicTrackId, ...link,
      }).returning();
      if (b.mediaIds.length) await tx.insert(schema.postMedia).values(b.mediaIds.map((mediaId, i) => ({ postId: p.id, mediaId, position: i, altText: b.altTexts?.[i] })));
      if (b.poll) {
        await tx.insert(schema.polls).values({ postId: p.id, question: b.poll.question, multiple: b.poll.multiple, closesAt: new Date(now.getTime() + b.poll.durationHours * 3600_000) });
        await tx.insert(schema.pollOptions).values(b.poll.options.map((text, i) => ({ postId: p.id, text, position: i })));
      }
      return p;
    }); } catch (e) {
      // طلبان متزامنان بالمفتاح نفسه: الثاني يصطدم بالفهرس الفريد فنعيد ما حفظه الأول
      const code = (e as { cause?: { code?: string }; code?: string }).cause?.code ?? (e as { code?: string }).code;
      if (code === "23505" && b.clientKey) { const prior2 = await existing(); if (prior2) return dupOut(prior2); }
      throw e;
    }
    if (post.status === "published") await publishSideEffects(post);
    if (b.draftId) await db.delete(schema.postDrafts).where(and(eq(schema.postDrafts.id, b.draftId), eq(schema.postDrafts.userId, uid)));
    if (musicTrackId) await db.update(schema.musicTracks).set({ usageCount: sql`${schema.musicTracks.usageCount} + 1` }).where(eq(schema.musicTracks.id, musicTrackId));
    // غلاف مختار: يُستخرج الإطار في الخلفية (لا يؤخر النشر)
    const coverTime = (edit as { coverTime?: number } | undefined)?.coverTime;
    if (post.type === "reel" && typeof coverTime === "number" && coverTime > 0 && b.mediaIds[0])
      void makeReelCover(b.mediaIds[0], coverTime).catch((e) => req.log.warn({ err: (e as Error).message?.slice(0, 160) }, "reel_cover_failed"));
    // ملصقات الإشارة في الريلز: إشعار من أُشير إليه
    for (const st of (edit.stickers as Array<{ type: string; userId?: string }> | undefined) ?? []) if (st.type === "mention" && st.userId && post.status === "published")
      await notify({ userId: st.userId, type: "mention", actorId: uid, entityType: "post", entityId: post.id });
    const [h] = await hydratePosts([post], uid);
    return { post: h };
  });

  app.get("/posts/:id", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const p = await loadVisiblePost(id, req.user?.id ?? null);
    const [h] = await hydratePosts([p], req.user?.id ?? null);
    return { post: h };
  });

  app.patch("/posts/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ body: z.string().max(5000), allowComments: z.boolean(), allowDownload: z.boolean(), visibility: createSchema.shape.visibility, isSensitive: z.boolean(), publishNow: z.boolean(), link: createSchema.shape.link }).partial(), req.body);
    const [p] = await db.select().from(P).where(and(eq(P.id, id), eq(P.authorId, me(req).id), isNull(P.deletedAt)));
    if (!p) throw notFound();
    // إزالة الرابط مسموحة دائماً؛ إضافته أو تغييره تتطلب الميزة
    const linkSet = b.link === null ? { linkUrl: null, linkLabel: null } : await checkPostLink(me(req).id, p.type, b.link);
    if (b.body !== undefined) {
      const mod = await moderateText(b.body, me(req).id);
      if (mod.blocked) throw badRequest("content_policy_violation");
    }
    const { publishNow, link: _link, ...rest } = b;
    const publish = publishNow && p.status !== "published" && p.status !== "removed";
    const [u] = await db.update(P).set({ ...rest, ...(linkSet ?? {}), updatedAt: new Date(), ...(publish ? { status: "published", publishedAt: new Date(), scheduledAt: null } : {}) }).where(eq(P.id, id)).returning();
    if (publish) await publishSideEffects(u);
    else if (b.body !== undefined && u.status === "published") {
      // تعديل النص: الإشارات الجديدة فقط تُخزَّن وتُشعر، والمحذوفة تُزال
      const found = await resolveMentions(b.body, u.authorId);
      const before = await db.select({ userId: schema.postMentions.userId }).from(schema.postMentions).where(eq(schema.postMentions.postId, id));
      const gone = before.filter((x) => !found.some((f) => f.id === x.userId)).map((x) => x.userId);
      if (gone.length) await db.delete(schema.postMentions).where(and(eq(schema.postMentions.postId, id), inArray(schema.postMentions.userId, gone)));
      for (const f of found.filter((f) => !before.some((x) => x.userId === f.id))) {
        await db.insert(schema.postMentions).values({ postId: id, userId: f.id, handle: f.handle }).onConflictDoNothing();
        await notify({ userId: f.id, type: "mention", actorId: u.authorId, entityType: "post", entityId: id });
      }
    }
    return { post: (await hydratePosts([u], me(req).id))[0] };
  });

  app.delete("/posts/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [p] = await db.select().from(P).where(and(eq(P.id, id), isNull(P.deletedAt)));
    if (!p) throw notFound();
    const isMod = hasPermission(me(req).adminRole, "content.moderate");
    if (p.authorId !== me(req).id && !isMod) throw forbidden();
    await db.update(P).set({ deletedAt: new Date(), status: "removed" }).where(eq(P.id, id));
    if (p.status === "published") await db.update(schema.users).set({ postCount: sql`greatest(${schema.users.postCount} - 1, 0)` }).where(eq(schema.users.id, p.authorId));
    if (p.repostOfId) await db.update(P).set({ repostCount: sql`greatest(${P.repostCount} - 1, 0)` }).where(eq(P.id, p.repostOfId));
    // حذفه صاحبه: نحذف ملفاته من التخزين في الخلفية (ما لم يستخدمها محتوى آخر). حذف المشرف يبقيها للمراجعة.
    if (p.authorId === me(req).id) {
      const pm = await db.select({ id: schema.postMedia.mediaId }).from(schema.postMedia).where(eq(schema.postMedia.postId, id));
      purgeLater([...pm.map((x) => x.id), p.coverMediaId], "post_deleted");
    }
    return { ok: true };
  });

  app.get("/me/drafts", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select().from(P).where(and(eq(P.authorId, me(req).id), inArray(P.status, ["draft", "scheduled"]), isNull(P.deletedAt))).orderBy(desc(P.createdAt)).limit(100);
    return { items: await hydratePosts(rows, me(req).id) };
  });

  // ── الخلاصات ──
  app.get("/feed/following", { preHandler: requireAuth }, async (req) => {
    const q = parse(pageQuery, req.query);
    const uid = me(req).id;
    const rows = await db.select().from(P).where(and(
      eq(P.status, "published"), isNull(P.deletedAt), isNull(P.communityId),
      or(eq(P.authorId, uid), sql`${P.authorId} IN (SELECT followee_id FROM follows WHERE follower_id = ${uid} AND status = 'accepted')`),
      canViewPostSql(uid), mutedSql(uid), cursorWhere(q),
    )).orderBy(desc(P.publishedAt), desc(P.id)).limit(q.limit + 1);
    const { rows: items, nextCursor } = pageOut(rows, q.limit);
    const hydrated = await hydratePosts(items, uid);
    return { items: await injectSponsored(hydrated, uid, "feed", !q.cursor), nextCursor };
  });

  /**
   * خلاصة "لك" المخصصة: درجة = تفاعل موزون / تقادم زمني، مع تعزيز الاهتمامات
   * والحسابات القريبة اجتماعياً، واستبعاد ما شوهد وما وُسم "غير مهتم".
   * إن عطّل المستخدم التخصيص تُعرض الرائجة فقط. كل عنصر يحمل سبب ظهوره.
   */
  async function rankedFeed(req: FastifyRequest, types: Array<PostRow["type"]>) {
    const q = parse(z.object({ limit: z.coerce.number().min(1).max(30).default(15), page: z.coerce.number().min(0).max(50).default(0) }), req.query);
    const uid = req.user?.id ?? null;
    let personalize = !!uid;
    let interests: string[] = [];
    let scope: FeedScope = { local: true, regional: true, global: true, language: true };
    let vc: string | null = null, vl: string | null = null;
    if (uid) {
      const [s] = await db.select().from(schema.userSettings).where(eq(schema.userSettings.userId, uid));
      personalize = s?.personalization !== false;
      interests = s?.interests ?? [];
      if (s?.feedScope) scope = s.feedScope;
      const [v] = await db.select({ country: schema.users.country, locale: schema.users.locale }).from(schema.users).where(eq(schema.users.id, uid));
      vc = v?.country ?? null; vl = v?.locale ?? null;
    }
    // انتشار متعدد المستويات: بلد المشاهد ← الدول القريبة ← العالم. الدولة ترفع الأولوية ولا تمنع الانتشار العالمي.
    const w = await getSetting("reco.weights", RECO_DEFAULTS);
    const region = vc ? regionCountries(vc) : [];
    const regionParam = sql.param(region);
    const geoFactor = vc ? sql`* (CASE WHEN au.country = ${vc} THEN ${w.local}::float WHEN au.country = ANY(${regionParam}::text[]) THEN ${w.regional}::float ELSE 1 END)` : sql``;
    const langFactor = vl && scope.language ? sql`* (CASE WHEN au.locale = ${vl} THEN ${w.language}::float ELSE 1 END)` : sql``;
    // فرصة عادلة للحسابات الجديدة
    const newFactor = sql`* (CASE WHEN au.created_at > now() - make_interval(days => ${w.newCreatorDays}::int) THEN ${w.newCreator}::float ELSE 1 END)`;
    const scopeWhere = vc ? sql`
        ${scope.local ? sql`` : sql`AND au.country IS DISTINCT FROM ${vc}`}
        ${scope.regional ? sql`` : sql`AND NOT (au.country IS NOT NULL AND au.country <> ${vc} AND au.country = ANY(${regionParam}::text[]))`}
        ${scope.global ? sql`` : sql`AND (au.country = ${vc} OR au.country = ANY(${regionParam}::text[]))`}` : sql``;
    // مصفوفة كمعامل واحد (وإلا يفكّها Drizzle إلى قائمة معاملات فتفشل ANY)
    const interestsParam = sql.param(interests);
    const typeList = sql.join(types.map((t) => sql`${t}`), sql`, `);
    const rows = await db.execute(sql`
      SELECT p.id,
        (p.like_count + 2*p.comment_count + 3*p.repost_count + 2*p.save_count + p.share_count*2
          + CASE WHEN p.view_count > 0 THEN 10.0 * (SELECT count(*) FILTER (WHERE completed)::float / greatest(count(*),1) FROM post_views pv WHERE pv.post_id = p.id) ELSE 0 END
          + 1) / power(extract(epoch FROM (now() - p.published_at))/3600 + 2, 1.4)
        * (CASE WHEN p.is_featured THEN 2 ELSE 1 END)
        ${geoFactor} ${langFactor} ${newFactor}
        * (CASE WHEN ${hasBenefitSql(sql`p.author_id`, "reachBoost")} THEN 1.35 ELSE 1 END)
        ${personalize && uid ? sql`
        * (1 + CASE WHEN EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${uid} AND f.followee_id = p.author_id AND f.status='accepted') THEN 1.5 ELSE 0 END
             + CASE WHEN EXISTS (SELECT 1 FROM follows f1 JOIN follows f2 ON f2.follower_id = f1.followee_id WHERE f1.follower_id = ${uid} AND f2.followee_id = p.author_id) THEN 0.5 ELSE 0 END
             + CASE WHEN EXISTS (SELECT 1 FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id WHERE ph.post_id = p.id AND h.tag = ANY(${interestsParam}::text[])) THEN 1 ELSE 0 END
             + CASE WHEN EXISTS (SELECT 1 FROM post_hashtags ph WHERE ph.post_id = p.id AND ph.hashtag_id IN (
                 SELECT ph2.hashtag_id FROM reactions r JOIN post_hashtags ph2 ON ph2.post_id = r.target_id WHERE r.user_id = ${uid} AND r.target_type='post' ORDER BY r.created_at DESC LIMIT 50)) THEN 0.8 ELSE 0 END)` : sql``}
        AS score,
        ${personalize && uid ? sql`CASE
          WHEN EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${uid} AND f.followee_id = p.author_id AND f.status='accepted') THEN 'you_follow_author'
          WHEN EXISTS (SELECT 1 FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id WHERE ph.post_id = p.id AND h.tag = ANY(${interestsParam}::text[])) THEN 'matches_your_interests'
          WHEN EXISTS (SELECT 1 FROM follows f1 JOIN follows f2 ON f2.follower_id = f1.followee_id WHERE f1.follower_id = ${uid} AND f2.followee_id = p.author_id) THEN 'followed_by_people_you_follow'
          ${vc ? sql`WHEN au.country = ${vc} THEN 'popular_in_your_country'` : sql``}
          ELSE 'popular' END` : sql`'popular'`} AS reason
      FROM posts p JOIN users au ON au.id = p.author_id AND au.status = 'active'
      WHERE p.status = 'published' AND p.deleted_at IS NULL AND p.community_id IS NULL AND p.type IN (${typeList})
        AND p.visibility = 'public' AND NOT au.is_private
        AND p.published_at > now() - interval '30 days'
        ${scopeWhere}
        ${uid ? sql`AND p.author_id <> ${uid}
          AND NOT EXISTS (SELECT 1 FROM not_interested ni WHERE ni.user_id = ${uid} AND ni.post_id = p.id)
          AND NOT EXISTS (SELECT 1 FROM mutes m WHERE m.user_id = ${uid} AND m.muted_id = p.author_id AND m.mute_posts)
          -- «غير مهتم» مرتين أو أكثر بمنشورات حساب خلال 30 يوماً: لا تُقترح منشوراته في «لك»
          AND (SELECT count(*) FROM not_interested ni2 JOIN posts p2 ON p2.id = ni2.post_id WHERE ni2.user_id = ${uid} AND ni2.kind = 'not_interested' AND p2.author_id = p.author_id AND ni2.created_at > now() - interval '30 days') < 2
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = p.author_id AND b.blocked_id = ${uid}) OR (b.blocker_id = ${uid} AND b.blocked_id = p.author_id))
          AND NOT (p.is_sensitive AND COALESCE((SELECT sensitive_content_filter FROM user_settings WHERE user_id = ${uid}), true))
          ${personalize ? sql`AND NOT EXISTS (SELECT 1 FROM post_views pv WHERE pv.user_id = ${uid} AND pv.post_id = p.id AND (pv.completed OR pv.updated_at < now() - interval '1 day'))` : sql``}` : sql`AND NOT p.is_sensitive`}
      ORDER BY score DESC, p.published_at DESC
      LIMIT ${q.limit} OFFSET ${q.page * q.limit}`);
    const ids = rows.rows.map((r) => r.id as string);
    const posts = ids.length ? await db.select().from(P).where(inArray(P.id, ids)) : [];
    const ordered = ids.map((id) => posts.find((p) => p.id === id)!).filter(Boolean);
    const extra = Object.fromEntries(rows.rows.map((r) => [r.id as string, { reason: r.reason as string }]));
    const hydrated = await hydratePosts(ordered, uid, extra);
    return { items: uid ? await injectSponsored(hydrated, uid, types.includes("reel") ? "reels" : "explore", q.page === 0) : hydrated, nextPage: ids.length === q.limit ? q.page + 1 : null, personalized: personalize };
  }
  app.get("/feed/discover", { preHandler: optionalAuth }, (req) => rankedFeed(req, ["text", "photo", "video", "poll", "reel"]));
  app.get("/feed/reels", { preHandler: optionalAuth }, (req) => rankedFeed(req, ["reel"]));

  app.get("/feed/trending", { preHandler: optionalAuth }, async (req) => {
    const uid = req.user?.id ?? null;
    const rows = await db.select().from(P).where(and(eq(P.status, "published"), isNull(P.deletedAt), eq(P.visibility, "public"),
      sql`${P.publishedAt} > now() - interval '48 hours'`, canViewPostSql(uid), eq(P.isSensitive, false)))
      .orderBy(desc(sql`${P.likeCount} + 2*${P.commentCount} + 3*${P.repostCount} + ${P.viewCount} / 20`)).limit(30);
    return { items: await hydratePosts(rows, uid) };
  });

  app.get("/users/:id/posts", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(pageQuery.extend({ type: z.enum(["all", "media", "reel", "text", "reposts"]).default("all") }), req.query);
    const uid = req.user?.id ?? null;
    // إعادة النشر المجردة (بلا نص) لها تبويب خاص، ولا تظهر في تبويب النصوص
    const pureRepost = and(isNotNull(P.repostOfId), eq(P.body, ""));
    const typeFilter = q.type === "media" ? inArray(P.type, ["photo", "video"]) : q.type === "reel" ? eq(P.type, "reel")
      : q.type === "text" ? and(inArray(P.type, ["text", "poll"]), sql`NOT ${pureRepost}`) : q.type === "reposts" ? pureRepost
      : isNull(P.pinnedAt); // «الكل»: المثبتة تُعرض مرة واحدة في الأعلى
    const base = and(eq(P.authorId, id), eq(P.status, "published"), isNull(P.deletedAt), isNull(P.communityId), canViewPostSql(uid));
    const rows = await db.select().from(P).where(and(base, typeFilter, cursorWhere(q)))
      .orderBy(desc(P.publishedAt), desc(P.id)).limit(q.limit + 1);
    const { rows: items, nextCursor } = pageOut(rows, q.limit);
    const pinnedRows = q.type === "all" && !q.cursor
      ? await db.select().from(P).where(and(base, isNotNull(P.pinnedAt))).orderBy(desc(P.pinnedAt)).limit(MAX_PINNED) : [];
    return { items: await hydratePosts(items, uid), nextCursor, ...(q.type === "all" && !q.cursor ? { pinned: await hydratePosts(pinnedRows, uid) } : {}) };
  });

  app.get("/hashtags/:tag/posts", { preHandler: optionalAuth }, async (req) => {
    const { tag } = parse(z.object({ tag: z.string().min(1).max(100) }), req.params);
    const q = parse(pageQuery, req.query);
    const uid = req.user?.id ?? null;
    const [h] = await db.select().from(schema.hashtags).where(eq(schema.hashtags.tag, tag.toLowerCase()));
    if (!h || h.isBlocked) return { hashtag: null, items: [], nextCursor: null };
    const rows = await db.select().from(P).where(and(eq(P.status, "published"), isNull(P.deletedAt), canViewPostSql(uid), cursorWhere(q),
      sql`${P.id} IN (SELECT post_id FROM post_hashtags WHERE hashtag_id = ${h.id})`)).orderBy(desc(P.publishedAt), desc(P.id)).limit(q.limit + 1);
    const { rows: items, nextCursor } = pageOut(rows, q.limit);
    return { hashtag: h, items: await hydratePosts(items, uid), nextCursor };
  });

  app.get("/hashtags/trending", async () => {
    const rows = await db.execute(sql`
      SELECT h.tag, count(*)::int AS recent FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id
      WHERE ph.created_at > now() - interval '72 hours' AND NOT h.is_blocked GROUP BY h.tag ORDER BY recent DESC LIMIT 20`);
    return { items: rows.rows };
  });

  app.get("/search/posts", { preHandler: optionalAuth }, async (req) => {
    const q = parse(z.object({ q: z.string().trim().min(1).max(100), type: z.enum(["all", "photo", "video", "reel", "text", "poll"]).default("all"), sort: z.enum(["relevant", "recent", "popular"]).default("relevant"), since: z.enum(["any", "day", "week", "month"]).default("any"), limit: z.coerce.number().min(1).max(50).default(20) }), req.query);
    const uid = req.user?.id ?? null;
    const term = q.q.toLowerCase();
    const interval = { day: "1 day", week: "7 days", month: "30 days", any: null }[q.since];
    const rows = await db.select().from(P).where(and(eq(P.status, "published"), isNull(P.deletedAt), canViewPostSql(uid),
      q.type !== "all" ? eq(P.type, q.type) : undefined,
      interval ? sql`${P.publishedAt} > now() - ${interval}::interval` : undefined,
      term.startsWith("#") ? sql`${P.id} IN (SELECT ph.post_id FROM post_hashtags ph JOIN hashtags h ON h.id = ph.hashtag_id WHERE h.tag = ${term.slice(1)})`
        : sql`lower(${P.body}) LIKE ${"%" + term.replace(/[%_\\]/g, "") + "%"}`))
      .orderBy(q.sort === "recent" ? desc(P.publishedAt) : q.sort === "popular" ? desc(P.likeCount) : desc(sql`similarity(lower(${P.body}), ${term}) + ${P.likeCount} / 1000.0`))
      .limit(q.limit);
    return { items: await hydratePosts(rows, uid) };
  });

  // ── التفاعلات ──
  app.post("/posts/:id/react", { preHandler: requireVerified, config: { rateLimit: { max: 600, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { type } = parse(z.object({ type: z.enum(REACTIONS).default("like") }), req.body ?? {});
    const uid = me(req).id;
    const p = await loadVisiblePost(id, uid);
    const ins = await db.insert(R).values({ userId: uid, targetType: "post", targetId: id, type })
      .onConflictDoUpdate({ target: [R.userId, R.targetType, R.targetId], set: { type } }).returning({ created: sql<boolean>`(xmax = 0)` });
    if (ins[0]?.created) {
      await db.update(P).set({ likeCount: sql`${P.likeCount} + 1` }).where(eq(P.id, id));
      await notify({ userId: p.authorId, type: "like", actorId: uid, entityType: "post", entityId: id, data: { reaction: type } });
    }
    return { ok: true, reaction: type };
  });
  app.delete("/posts/:id/react", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const del = await db.delete(R).where(and(eq(R.userId, me(req).id), eq(R.targetType, "post"), eq(R.targetId, id))).returning();
    if (del.length) await db.update(P).set({ likeCount: sql`greatest(${P.likeCount} - 1, 0)` }).where(eq(P.id, id));
    return { ok: true };
  });
  app.get("/posts/:id/reactions", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await loadVisiblePost(id, req.user?.id ?? null);
    const rows = await db.select({ ...userCard, reaction: R.type }).from(R).innerJoin(schema.users, eq(schema.users.id, R.userId))
      .where(and(eq(R.targetType, "post"), eq(R.targetId, id))).orderBy(desc(R.createdAt)).limit(100);
    return { items: rows };
  });

  app.post("/posts/:id/repost", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const p = await loadVisiblePost(id, uid);
    if (p.visibility !== "public") throw badRequest("cannot_repost_non_public");
    const target = p.repostOfId ?? p.id;
    const [exists] = await db.select({ id: P.id }).from(P).where(and(eq(P.authorId, uid), eq(P.repostOfId, target), eq(P.status, "published"), isNull(P.deletedAt)));
    if (exists) return { ok: true, id: exists.id };
    const [r] = await db.insert(P).values({ authorId: uid, type: "text", repostOfId: target, status: "published", publishedAt: new Date() }).returning();
    await db.update(P).set({ repostCount: sql`${P.repostCount} + 1` }).where(eq(P.id, target));
    await notify({ userId: p.authorId, type: "repost", actorId: uid, entityType: "post", entityId: target, data: { repostId: r.id } });
    return { ok: true, id: r.id };
  });
  app.delete("/posts/:id/repost", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const del = await db.update(P).set({ deletedAt: new Date(), status: "removed" }).where(and(eq(P.authorId, me(req).id), eq(P.repostOfId, id), isNull(P.deletedAt))).returning();
    if (del.length) await db.update(P).set({ repostCount: sql`greatest(${P.repostCount} - 1, 0)` }).where(eq(P.id, id));
    return { ok: true };
  });

  app.post("/posts/:id/bookmark", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { collectionId } = parse(z.object({ collectionId: z.string().uuid().optional() }), req.body ?? {});
    await loadVisiblePost(id, me(req).id);
    if (collectionId) {
      const [c] = await db.select().from(schema.collections).where(and(eq(schema.collections.id, collectionId), eq(schema.collections.userId, me(req).id)));
      if (!c) throw notFound("collection_not_found");
    }
    const ins = await db.insert(schema.bookmarks).values({ userId: me(req).id, postId: id, collectionId }).onConflictDoUpdate({ target: [schema.bookmarks.userId, schema.bookmarks.postId], set: { collectionId: collectionId ?? null } }).returning({ created: sql<boolean>`(xmax = 0)` });
    if (ins[0]?.created) await db.update(P).set({ saveCount: sql`${P.saveCount} + 1` }).where(eq(P.id, id));
    return { ok: true };
  });
  app.delete("/posts/:id/bookmark", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const del = await db.delete(schema.bookmarks).where(and(eq(schema.bookmarks.userId, me(req).id), eq(schema.bookmarks.postId, id))).returning();
    if (del.length) await db.update(P).set({ saveCount: sql`greatest(${P.saveCount} - 1, 0)` }).where(eq(P.id, id));
    return { ok: true };
  });
  app.get("/me/bookmarks", { preHandler: requireAuth }, async (req) => {
    const q = parse(pageQuery.extend({ collectionId: z.string().uuid().optional() }), req.query);
    const uid = me(req).id;
    const c = decodeCursor(q.cursor);
    const rows = await db.select({ p: P, savedAt: schema.bookmarks.createdAt }).from(schema.bookmarks).innerJoin(P, eq(P.id, schema.bookmarks.postId))
      .where(and(eq(schema.bookmarks.userId, uid), q.collectionId ? eq(schema.bookmarks.collectionId, q.collectionId) : undefined, isNull(P.deletedAt), canViewPostSql(uid),
        c ? or(lt(schema.bookmarks.createdAt, c.date), and(eq(schema.bookmarks.createdAt, c.date), lt(P.id, c.id))) : undefined))
      .orderBy(desc(schema.bookmarks.createdAt), desc(P.id)).limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];
    return { items: await hydratePosts(items.map((r) => r.p), uid), nextCursor: rows.length > q.limit && last ? encodeCursor(last.savedAt, last.p.id) : null };
  });
  app.get("/me/collections", { preHandler: requireAuth }, async (req) => ({
    items: await db.select({ id: schema.collections.id, name: schema.collections.name, count: sql<number>`(SELECT count(*)::int FROM bookmarks b WHERE b.collection_id = ${schema.collections.id})` }).from(schema.collections).where(eq(schema.collections.userId, me(req).id)),
  }));
  app.post("/me/collections", { preHandler: requireAuth }, async (req) => {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(60) }), req.body);
    const [c] = await db.insert(schema.collections).values({ userId: me(req).id, name }).returning();
    return { collection: c };
  });
  app.delete("/me/collections/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.collections).where(and(eq(schema.collections.id, id), eq(schema.collections.userId, me(req).id)));
    return { ok: true };
  });

  app.post("/posts/:id/poll/vote", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { optionIds } = parse(z.object({ optionIds: z.array(z.string().uuid()).min(1).max(6) }), req.body);
    const uid = me(req).id;
    await loadVisiblePost(id, uid);
    const [poll] = await db.select().from(schema.polls).where(eq(schema.polls.postId, id));
    if (!poll) throw notFound("poll_not_found");
    if (poll.closesAt && poll.closesAt < new Date()) throw badRequest("poll_closed");
    if (!poll.multiple && optionIds.length > 1) throw badRequest("single_choice_poll");
    const opts = await db.select().from(schema.pollOptions).where(and(eq(schema.pollOptions.postId, id), inArray(schema.pollOptions.id, optionIds)));
    if (opts.length !== optionIds.length) throw badRequest("invalid_option");
    await db.transaction(async (tx) => {
      const [already] = await tx.select().from(schema.pollVotes).where(and(eq(schema.pollVotes.postId, id), eq(schema.pollVotes.userId, uid))).limit(1);
      if (already) throw badRequest("already_voted");
      await tx.insert(schema.pollVotes).values(optionIds.map((optionId) => ({ postId: id, optionId, userId: uid })));
      await tx.update(schema.pollOptions).set({ voteCount: sql`${schema.pollOptions.voteCount} + 1` }).where(inArray(schema.pollOptions.id, optionIds));
    });
    const [h] = await hydratePosts([(await db.select().from(P).where(eq(P.id, id)))[0]], uid);
    return { poll: h.poll };
  });

  // مشاهدات حقيقية فريدة لكل مستخدم مع وقت المشاهدة (لا تضخيم)
  app.post("/posts/:id/view", { preHandler: requireAuth, config: { rateLimit: { max: 2000, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ watchMs: z.number().int().min(0).max(3_600_000).default(0), completed: z.boolean().default(false) }), req.body ?? {});
    const uid = me(req).id;
    const p = await loadVisiblePost(id, uid);
    if (p.authorId === uid) return { ok: true };
    const [m] = await db.select({ d: schema.media.durationMs }).from(schema.postMedia).innerJoin(schema.media, eq(schema.media.id, schema.postMedia.mediaId)).where(eq(schema.postMedia.postId, id)).limit(1);
    const cap = m?.d ? m.d * 3 : 600_000;
    const watch = Math.min(b.watchMs, cap);
    const r = await db.insert(schema.postViews).values({ postId: id, userId: uid, watchMs: watch, completed: b.completed })
      .onConflictDoUpdate({ target: [schema.postViews.postId, schema.postViews.userId], set: {
        watchMs: sql`least(${schema.postViews.watchMs} + ${watch}, ${cap * 5})`, completed: sql`${schema.postViews.completed} OR ${b.completed}`, updatedAt: new Date() } })
      .returning({ created: sql<boolean>`(xmax = 0)` });
    await db.update(P).set({ viewCount: r[0]?.created ? sql`${P.viewCount} + 1` : P.viewCount, watchTimeMs: sql`${P.watchTimeMs} + ${watch}` }).where(eq(P.id, id));
    return { ok: true };
  });
  app.post("/posts/:id/share", { preHandler: requireAuth, config: { rateLimit: { max: 200, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    await loadVisiblePost(id, me(req).id);
    await db.update(P).set({ shareCount: sql`${P.shareCount} + 1` }).where(eq(P.id, id));
    return { ok: true, url: webUrl(`/post/${id}`) };
  });
  app.post("/posts/:id/not-interested", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.insert(schema.notInterested).values({ userId: me(req).id, postId: id }).onConflictDoNothing();
    return { ok: true };
  });

  /**
   * إرسال منشور أو Reel إلى أصدقاء أو مجموعات كمعاينة داخل المحادثة، مع تعليق اختياري.
   * قواعد المراسلة المعتادة تُطبَّق لكل مستلم (الحظر، من يُسمح له بمراسلتي، طلبات المراسلة)،
   * ونتيجة كل مستلم تُعاد على حدة. عدد المشاركات يزيد مرة واحدة لكل عملية إرسال ناجحة.
   */
  app.post("/posts/:id/send", { preHandler: requireVerified, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      userIds: z.array(z.string().uuid()).max(20).default([]),
      conversationIds: z.array(z.string().uuid()).max(20).default([]),
      body: z.string().trim().max(1000).optional(),
      /** مفتاح من العميل: إعادة المحاولة لا تكرر الرسائل */
      clientKey: z.string().regex(/^[A-Za-z0-9_-]{8,24}$/).optional(),
    }), req.body ?? {});
    const uid = me(req).id;
    const users = [...new Set(b.userIds)].filter((u) => u !== uid), convs = [...new Set(b.conversationIds)];
    if (!users.length && !convs.length) throw badRequest("no_recipients");
    const p = await loadVisiblePost(id, uid);
    if (p.status !== "published") throw badRequest("post_not_published");
    const postId = p.repostOfId && !p.body ? (await loadVisiblePost(p.repostOfId, uid)).id : p.id;
    const body = b.body || undefined;
    const results: Array<{ userId?: string; conversationId?: string; ok: boolean; error?: string }> = [];
    let fresh = 0;
    const one = async (target: string, send: (clientId?: string) => Promise<{ conversationId: string }>, key: "userId" | "conversationId") => {
      const clientId = b.clientKey ? `${b.clientKey}:${target}` : undefined;
      try {
        // إعادة محاولة بالمفتاح نفسه تعيد الرسالة السابقة ولا تُحتسب مشاركة جديدة
        const [prior] = clientId ? await db.select({ id: schema.messages.id }).from(schema.messages).where(and(eq(schema.messages.senderId, uid), eq(schema.messages.clientId, clientId))) : [];
        const m = await send(clientId);
        if (!prior) fresh++;
        results.push({ [key]: target, conversationId: m.conversationId, ok: true });
      } catch (e) {
        results.push({ [key]: target, ok: false, error: (e as AppError).code ?? "send_failed" });
      }
    };
    for (const u of users) await one(u, (clientId) => sendDirectMessage(uid, u, { kind: "post_share", body, meta: { postId }, clientId }), "userId");
    for (const c of convs) await one(c, (clientId) => sendMessage(c, uid, { kind: "post_share", body, meta: { postId }, clientId }), "conversationId");
    const sent = results.filter((r) => r.ok).length;
    if (fresh) await db.update(P).set({ shareCount: sql`${P.shareCount} + 1` }).where(eq(P.id, postId));
    return { sent, results };
  });

  /**
   * تنزيل وسائط المنشور إلى الجهاز: يُسمح فقط إذا سمح صاحب المحتوى (أو كان هو صاحبه)،
   * ولمن يحق له رؤية المنشور. التنزيل لا يُحتسب مشاهدة.
   */
  app.post("/posts/:id/download", { preHandler: requireAuth, config: { rateLimit: { max: 150, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const p0 = await loadVisiblePost(id, uid);
    const p = p0.repostOfId && !p0.body ? await loadVisiblePost(p0.repostOfId, uid) : p0;
    if (p.authorId !== uid && !p.allowDownload) throw forbidden("download_not_allowed");
    const rows = await db.select({ position: schema.postMedia.position, m: schema.media }).from(schema.postMedia)
      .innerJoin(schema.media, eq(schema.media.id, schema.postMedia.mediaId)).where(eq(schema.postMedia.postId, p.id));
    const ready = rows.filter((r) => r.m.status === "ready" && (r.m.kind === "video" || r.m.kind === "image")).sort((a, b) => a.position - b.position);
    if (!ready.length) throw badRequest("nothing_to_download");
    const items = ready.map(({ m }, i) => {
      const u = mediaView(m).urls;
      const url = m.kind === "video" ? (u.mp4 ?? u.video ?? u.original) : (u.lg ?? u.original ?? u.md);
      const ext = m.kind === "video" ? "mp4" : (/png/.test(m.mime ?? "") ? "png" : /webp/.test(m.mime ?? "") ? "webp" : "jpg");
      return { kind: m.kind, url, mime: m.kind === "video" ? "video/mp4" : m.mime, filename: `whsto-${p.id.slice(0, 8)}${ready.length > 1 ? `-${i + 1}` : ""}.${ext}` };
    }).filter((x) => !!x.url);
    if (!items.length) throw badRequest("nothing_to_download");
    // ريلز بموسيقى: نسخة واحدة تجمع الفيديو والموسيقى، تُجهَّز في الخلفية (mix: "preparing" حتى تجهز).
    // الفيديو لمن لا يملك ميزة «التنزيل بلا علامة» (ولا هو صاحب المنشور) يُعطى بعلامة WHSTO المائية المتحركة فقط،
    // ولا يُعطى الأصل أبداً بدلها: حتى تجهز النسخة يعيد الخادم الصور فقط مع mix: "preparing".
    const edit = (p.edit ?? {}) as MixEdit;
    const mixed = !!edit.music && ready.length === 1 && ready[0].m.kind === "video";
    const clean = p.authorId === uid || (await userHasPlanBenefit(uid, "noWatermark"));
    const urlOf = (m: typeof ready[number]["m"], v: string) => (m.isPrivate ? signedMediaUrl(m.id, v) : publicMediaUrl(m.id, v));
    let preparing = false, mixFallback = false;
    const out: typeof items = [];
    for (const [i, { m }] of ready.entries()) {
      const it = items[i];
      if (!it) continue;
      if (m.kind !== "video") { out.push(it); continue; }
      const mx = mixed ? mixVariant(edit) : null;
      if (mx && !m.variants?.[mx]) {
        // الموسيقى لم تُدمج بعد: المشترك يأخذ الأصل إن طال الانتظار (كما سبق)، وغيره ينتظر نسخة العلامة
        requestMix(m.id, edit);
        preparing = true;
        if (clean) { out.push(it); mixFallback = true; }
        continue;
      }
      if (clean) { out.push(mx ? { ...it, url: urlOf(m, mx) } : it); continue; }
      const src = mx ?? (m.variants?.mp4 ? "mp4" : m.variants?.video ? "video" : null);
      const srcKey = src ? m.variants![src] : m.storageKey;
      const wv = wmVariant(src ?? "orig");
      if (m.variants?.[wv]) { out.push({ ...it, url: urlOf(m, wv) }); continue; }
      if (wmFailed(m.id, wv)) throw unavailable("download_unavailable");
      requestWatermark(m.id, srcKey, wv);
      preparing = true;
    }
    if (preparing) return { items: mixFallback ? out : out.filter((x) => x.kind !== "video"), mix: "preparing" as const, watermark: !clean };
    return { items: out, ...(mixed ? { mix: "ready" as const } : {}), watermark: !clean };
  });

  /** تثبيت منشور أعلى الملف الشخصي (لصاحبه فقط، حتى 3 منشورات) */
  app.post("/posts/:id/pin", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const [p] = await db.select().from(P).where(and(eq(P.id, id), isNull(P.deletedAt)));
    if (!p || p.authorId !== uid) throw notFound("post_not_found");
    if (p.status !== "published" || p.communityId || (p.repostOfId && !p.body)) throw badRequest("cannot_pin");
    if (p.pinnedAt) return { ok: true, pinnedAt: p.pinnedAt };
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(P)
      .where(and(eq(P.authorId, uid), isNotNull(P.pinnedAt), isNull(P.deletedAt), eq(P.status, "published")));
    if (n >= MAX_PINNED) throw badRequest("pin_limit", undefined, { max: MAX_PINNED });
    const [u] = await db.update(P).set({ pinnedAt: new Date() }).where(eq(P.id, id)).returning({ pinnedAt: P.pinnedAt });
    return { ok: true, pinnedAt: u.pinnedAt };
  });
  app.delete("/posts/:id/pin", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.update(P).set({ pinnedAt: null }).where(and(eq(P.id, id), eq(P.authorId, me(req).id)));
    return { ok: true };
  });

  // تحليلات المحتوى للمؤلف (من بيانات حقيقية فقط)
  app.get("/posts/:id/analytics", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [p] = await db.select().from(P).where(and(eq(P.id, id), eq(P.authorId, me(req).id)));
    if (!p) throw notFound();
    const [m] = await db.select({ d: schema.media.durationMs }).from(schema.postMedia).innerJoin(schema.media, eq(schema.media.id, schema.postMedia.mediaId)).where(eq(schema.postMedia.postId, id)).limit(1);
    const dur = m?.d ?? 0;
    const [agg] = (await db.execute(sql`
      SELECT count(*)::int AS "uniqueViewers", coalesce(avg(watch_ms),0)::int AS "avgWatchMs",
        coalesce(avg(CASE WHEN completed THEN 1 ELSE 0 END),0)::float AS "completionRate",
        count(*) FILTER (WHERE ${dur} > 0 AND watch_ms >= ${dur} * 0.25)::int AS q25,
        count(*) FILTER (WHERE ${dur} > 0 AND watch_ms >= ${dur} * 0.50)::int AS q50,
        count(*) FILTER (WHERE ${dur} > 0 AND watch_ms >= ${dur} * 0.75)::int AS q75
      FROM post_views WHERE post_id = ${id}`)).rows;
    const daily = (await db.execute(sql`SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*)::int AS views FROM post_views WHERE post_id = ${id} GROUP BY 1 ORDER BY 1`)).rows;
    return {
      counts: { likes: p.likeCount, comments: p.commentCount, reposts: p.repostCount, saves: p.saveCount, shares: p.shareCount, views: p.viewCount + (p.viewBoost ?? 0) },
      watchTimeMs: p.watchTimeMs, durationMs: dur, ...agg,
      retention: dur ? [{ at: 0.25, viewers: agg.q25 }, { at: 0.5, viewers: agg.q50 }, { at: 0.75, viewers: agg.q75 }, { at: 1, viewers: Math.round(Number(agg.completionRate) * Number(agg.uniqueViewers)) }] : [],
      daily,
    };
  });

  // ── التعليقات المتداخلة (المنشورات والريلز بالنظام نفسه) ──
  /** يُثري التعليقات بالمؤلف، ملخص التفاعلات، تفاعل المشاهد، والإشارات المخزنة */
  async function hydrateComments(rows: Array<{ c: typeof C.$inferSelect; author: unknown }>, uid: string | null, pinnedId: string | null) {
    const ids = rows.map((r) => r.c.id);
    if (!ids.length) return [];
    const [mine, summary, mentions] = await Promise.all([
      uid ? db.select({ targetId: R.targetId, type: R.type }).from(R).where(and(eq(R.userId, uid), eq(R.targetType, "comment"), inArray(R.targetId, ids))) : [],
      db.select({ targetId: R.targetId, type: R.type, n: sql<number>`count(*)::int` }).from(R).where(and(eq(R.targetType, "comment"), inArray(R.targetId, ids))).groupBy(R.targetId, R.type),
      commentMentionsMap(ids),
    ]);
    return rows.map(({ c, author }) => {
      const my = mine.find((m) => m.targetId === c.id)?.type ?? null;
      return {
        id: c.id, postId: c.postId, body: c.body, parentId: c.parentId, author, likeCount: c.likeCount, replyCount: c.replyCount, createdAt: c.createdAt, editedAt: c.editedAt,
        liked: !!my, myReaction: my, reactions: summary.filter((x) => x.targetId === c.id).sort((a, b) => b.n - a.n).slice(0, 3).map(({ type, n }) => ({ type, count: n })),
        mentions: mentions.get(c.id) ?? [], pinned: c.id === pinnedId, ...(c.restricted ? { restricted: true } : {}),
      };
    });
  }
  const blockFilter = (uid: string | null) => uid ? sql`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${C.authorId} AND b.blocked_id = ${uid}) OR (b.blocker_id = ${uid} AND b.blocked_id = ${C.authorId}))` : undefined;

  app.get("/posts/:id/comments", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(pageQuery.extend({ parentId: z.string().uuid().optional(), sort: z.enum(["new", "top", "old"]).default("new") }), req.query);
    const uid = req.user?.id ?? null;
    const p = await loadVisiblePost(id, uid);
    // تعليقات الحسابات المقيَّدة: يراها كاتبها وصاحب المنشور فقط حتى يوافق عليها
    const restrictedFilter = p.authorId === uid ? undefined : uid ? or(eq(C.restricted, false), eq(C.authorId, uid)) : eq(C.restricted, false);
    const base = and(eq(C.postId, id), q.parentId ? eq(C.parentId, q.parentId) : isNull(C.parentId), eq(C.status, "visible"), isNull(C.deletedAt), blockFilter(uid), restrictedFilter);
    const pinnedId = p.pinnedCommentId;
    // الردود دائماً بترتيب زمني تصاعدي؛ التعليقات الرئيسية: الأحدث أو الأقدم (مؤشر زمني) أو الأكثر تفاعلاً (مؤشر إزاحة)
    if (!q.parentId && q.sort === "top") {
      const offset = q.cursor?.startsWith("o:") ? Math.max(0, Number(q.cursor.slice(2)) || 0) : 0;
      const rows = await db.select({ c: C, author: userCard }).from(C).innerJoin(schema.users, eq(schema.users.id, C.authorId))
        .where(and(base, pinnedId ? ne(C.id, pinnedId) : undefined)).orderBy(desc(sql`${C.likeCount} * 2 + ${C.replyCount}`), desc(C.createdAt), desc(C.id)).limit(q.limit + 1).offset(offset);
      const items = rows.slice(0, q.limit);
      return { items: await hydrateComments(items, uid, pinnedId), nextCursor: rows.length > q.limit ? `o:${offset + q.limit}` : null, pinned: offset === 0 ? await pinnedComment(pinnedId, id, uid) : null };
    }
    const c = decodeCursor(q.cursor);
    const asc = !!q.parentId || q.sort === "old";
    const rows = await db.select({ c: C, author: userCard }).from(C).innerJoin(schema.users, eq(schema.users.id, C.authorId))
      .where(and(base, !q.parentId && pinnedId ? ne(C.id, pinnedId) : undefined,
        c ? (asc ? or(sql`${C.createdAt} > ${c.date}`, and(eq(C.createdAt, c.date), sql`${C.id} > ${c.id}`)) : or(lt(C.createdAt, c.date), and(eq(C.createdAt, c.date), lt(C.id, c.id)))) : undefined))
      .orderBy(...(asc ? [C.createdAt, C.id] : [desc(C.createdAt), desc(C.id)])).limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];
    return {
      items: await hydrateComments(items, uid, pinnedId),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.c.createdAt, last.c.id) : null,
      pinned: !q.parentId && !c ? await pinnedComment(pinnedId, id, uid) : null,
    };
  });
  async function pinnedComment(pinnedId: string | null, postId: string, uid: string | null) {
    if (!pinnedId) return null;
    const rows = await db.select({ c: C, author: userCard }).from(C).innerJoin(schema.users, eq(schema.users.id, C.authorId))
      .where(and(eq(C.id, pinnedId), eq(C.postId, postId), eq(C.status, "visible"), isNull(C.deletedAt), blockFilter(uid)));
    return (await hydrateComments(rows, uid, pinnedId))[0] ?? null;
  }
  /** يخزن إشارات التعليق ويُشعر من أُشير إليه حديثاً فقط (التعديل لا يكرر الإشعار) */
  async function syncCommentMentions(commentId: string, postId: string, body: string, authorId: string, notifyNew: boolean) {
    const found = await resolveMentions(body, authorId);
    const before = await db.select({ userId: schema.commentMentions.userId }).from(schema.commentMentions).where(eq(schema.commentMentions.commentId, commentId));
    const keep = new Set(found.map((f) => f.id));
    const gone = before.filter((b) => !keep.has(b.userId)).map((b) => b.userId);
    if (gone.length) await db.delete(schema.commentMentions).where(and(eq(schema.commentMentions.commentId, commentId), inArray(schema.commentMentions.userId, gone)));
    const fresh = found.filter((f) => !before.some((b) => b.userId === f.id));
    if (fresh.length) await db.insert(schema.commentMentions).values(fresh.map((f) => ({ commentId, userId: f.id, handle: f.handle }))).onConflictDoNothing();
    if (notifyNew && (await social("social.mentions")).notify) {
      for (const f of fresh) {
        // من لا يستطيع رؤية المنشور لا يُشعر (الإشعار يكشف وجوده)
        const ok = await loadVisiblePost(postId, f.id).then(() => true, () => false);
        if (ok) await notify({ userId: f.id, type: "mention", actorId: authorId, entityType: "post", entityId: postId, data: { commentId, inComment: true, preview: body.slice(0, 80) } });
      }
    }
    return found.map((f) => f.id);
  }

  app.post("/posts/:id/comments", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const cfg = await social("social.comments");
    if (!cfg.enabled) throw forbidden("comments_disabled");
    const b = parse(z.object({ body: z.string().trim().min(1).max(Math.min(2000, cfg.maxLength)), parentId: z.string().uuid().optional(), clientKey: z.string().max(64).optional() }), req.body);
    const uid = me(req).id;
    const p = await loadVisiblePost(id, uid);
    if (!p.allowComments && p.authorId !== uid) throw forbidden("comments_disabled");
    // من يعلّق على منشوراتي (إعداد صاحب المنشور)
    if (p.authorId !== uid && !(await canComment(p.authorId, uid))) throw forbidden("comments_restricted");
    const restrictedAuthor = p.authorId !== uid && (await isRestrictedBy(p.authorId, uid));
    const mod = await moderateText(b.body, uid);
    if (mod.blocked) throw badRequest("content_policy_violation");
    let parent: typeof C.$inferSelect | undefined;
    if (b.parentId) {
      [parent] = await db.select().from(C).where(and(eq(C.id, b.parentId), eq(C.postId, id), isNull(C.deletedAt)));
      if (!parent) throw notFound("parent_not_found");
      // الرد على رد: يُحفظ تحت التعليق الرئيسي (مستويان للتنظيم) ويُشار تلقائياً إلى صاحب الرد في الواجهة
      if (parent.parentId) b.parentId = parent.parentId;
    }
    // منع التكرار عند الضغط مرتين أو إعادة الإرسال بعد انقطاع: نفس النص من نفس الشخص خلال 10 ثوانٍ
    const [dup] = await db.select({ c: C, author: userCard }).from(C).innerJoin(schema.users, eq(schema.users.id, C.authorId))
      .where(and(eq(C.postId, id), eq(C.authorId, uid), eq(C.body, b.body), b.parentId ? eq(C.parentId, b.parentId) : isNull(C.parentId), isNull(C.deletedAt), sql`${C.createdAt} > now() - interval '10 seconds'`)).limit(1);
    if (dup) return { comment: (await hydrateComments([dup], uid, p.pinnedCommentId))[0] };
    const [c] = await db.insert(C).values({ postId: id, authorId: uid, body: b.body, parentId: b.parentId, restricted: restrictedAuthor }).returning();
    await db.update(P).set({ commentCount: sql`${P.commentCount} + 1` }).where(eq(P.id, id));
    if (b.parentId) await db.update(C).set({ replyCount: sql`${C.replyCount} + 1` }).where(eq(C.id, b.parentId));
    const mentioned = await syncCommentMentions(c.id, id, b.body, uid, true);
    // صاحب التعليق الأصلي وصاحب الرد المباشر: «ردّ على تعليقك» (أدق من «علّق على منشورك» حتى لو كان صاحب المنشور)
    const replyTargets = new Set<string>();
    if (parent) replyTargets.add(parent.authorId);
    if (parent?.parentId) { const [root] = await db.select({ a: C.authorId }).from(C).where(eq(C.id, parent.parentId)); if (root) replyTargets.add(root.a); }
    // صاحب المنشور: «علّق على منشورك» إلا إن وصله إشعار إشارة أو رد على هذا التعليق نفسه
    if (!mentioned.includes(p.authorId) && !replyTargets.has(p.authorId)) await notify({ userId: p.authorId, type: "comment", actorId: uid, entityType: "post", entityId: id, data: { commentId: c.id, preview: b.body.slice(0, 80), reel: p.type === "reel" } });
    for (const t of replyTargets) if (!mentioned.includes(t)) await notify({ userId: t, type: "reply", actorId: uid, entityType: "post", entityId: id, data: { commentId: c.id, parentId: b.parentId, preview: b.body.slice(0, 80) } });
    const [author] = await db.select(userCard).from(schema.users).where(eq(schema.users.id, uid));
    const [view] = await hydrateComments([{ c, author }], uid, p.pinnedCommentId);
    return { comment: view };
  });
  app.patch("/comments/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
    if ((await moderateText(body, me(req).id)).blocked) throw badRequest("content_policy_violation");
    const r = await db.update(C).set({ body, editedAt: new Date() }).where(and(eq(C.id, id), eq(C.authorId, me(req).id), isNull(C.deletedAt))).returning();
    if (!r.length) throw notFound();
    await syncCommentMentions(id, r[0].postId, body, me(req).id, true);
    const [author] = await db.select(userCard).from(schema.users).where(eq(schema.users.id, me(req).id));
    const [p] = await db.select({ pin: P.pinnedCommentId }).from(P).where(eq(P.id, r[0].postId));
    return { comment: (await hydrateComments([{ c: r[0], author }], me(req).id, p?.pin ?? null))[0] };
  });
  app.delete("/comments/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [c] = await db.select().from(C).where(and(eq(C.id, id), isNull(C.deletedAt)));
    if (!c) throw notFound();
    const [p] = await db.select({ authorId: P.authorId, pin: P.pinnedCommentId }).from(P).where(eq(P.id, c.postId));
    if (c.authorId !== me(req).id && p?.authorId !== me(req).id && !hasPermission(me(req).adminRole, "content.moderate")) throw forbidden();
    // حذف ناعم: يبقى السجل (للمراجعة والبلاغات) ويختفي من العرض والعدادات
    await db.update(C).set({ deletedAt: new Date() }).where(eq(C.id, id));
    const hidden = 1 + (c.parentId ? 0 : (await db.select({ n: sql<number>`count(*)::int` }).from(C).where(and(eq(C.parentId, id), isNull(C.deletedAt))))[0].n);
    await db.update(P).set({ commentCount: sql`greatest(${P.commentCount} - ${hidden}, 0)`, ...(p?.pin === id ? { pinnedCommentId: null } : {}) }).where(eq(P.id, c.postId));
    if (c.parentId) await db.update(C).set({ replyCount: sql`greatest(${C.replyCount} - 1, 0)` }).where(eq(C.id, c.parentId));
    return { ok: true };
  });
  /** موافقة صاحب المنشور على تعليق من حساب مقيَّد: يصبح ظاهراً للجميع */
  app.post("/comments/:id/approve", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [c] = await db.select({ postId: C.postId, restricted: C.restricted }).from(C).where(and(eq(C.id, id), isNull(C.deletedAt)));
    if (!c) throw notFound();
    const [p] = await db.select({ authorId: P.authorId }).from(P).where(eq(P.id, c.postId));
    if (p?.authorId !== me(req).id) throw forbidden();
    await db.update(C).set({ restricted: false }).where(eq(C.id, id));
    return { ok: true };
  });
  /** تثبيت تعليق رئيسي أعلى التعليقات (صاحب المنشور فقط)؛ null يلغي التثبيت */
  app.put("/posts/:id/pinned-comment", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { commentId } = parse(z.object({ commentId: z.string().uuid().nullable() }), req.body);
    if (!(await social("social.comments")).pinning) throw forbidden("feature_disabled");
    const [p] = await db.select({ authorId: P.authorId }).from(P).where(and(eq(P.id, id), isNull(P.deletedAt)));
    if (!p) throw notFound();
    if (p.authorId !== me(req).id) throw forbidden();
    if (commentId) {
      const [c] = await db.select().from(C).where(and(eq(C.id, commentId), eq(C.postId, id), isNull(C.parentId), isNull(C.deletedAt), eq(C.status, "visible")));
      if (!c) throw badRequest("invalid_comment");
    }
    await db.update(P).set({ pinnedCommentId: commentId }).where(eq(P.id, id));
    return { ok: true, pinnedCommentId: commentId };
  });
  /** تفاعل بإيموجي على تعليق (تفاعل واحد لكل شخص، يمكن تغييره) */
  app.post("/comments/:id/react", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { type } = parse(z.object({ type: z.enum(REACTIONS).default("like") }), req.body ?? {});
    if (type !== "like" && !(await social("social.comments")).reactions) throw forbidden("feature_disabled");
    const [c] = await db.select().from(C).where(and(eq(C.id, id), isNull(C.deletedAt)));
    if (!c) throw notFound();
    await loadVisiblePost(c.postId, me(req).id);
    const ins = await db.insert(R).values({ userId: me(req).id, targetType: "comment", targetId: id, type }).onConflictDoNothing().returning();
    if (ins.length) {
      await db.update(C).set({ likeCount: sql`${C.likeCount} + 1` }).where(eq(C.id, id));
      await notify({ userId: c.authorId, type: "comment_like", actorId: me(req).id, entityType: "post", entityId: c.postId, data: { commentId: id, reaction: type } });
    } else await db.update(R).set({ type }).where(and(eq(R.userId, me(req).id), eq(R.targetType, "comment"), eq(R.targetId, id)));
    return { ok: true, reaction: type };
  });
  app.delete("/comments/:id/react", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const del = await db.delete(R).where(and(eq(R.userId, me(req).id), eq(R.targetType, "comment"), eq(R.targetId, id))).returning();
    if (del.length) await db.update(C).set({ likeCount: sql`greatest(${C.likeCount} - 1, 0)` }).where(eq(C.id, id));
    return { ok: true };
  });
  /** اقتراحات الإشارة @: الأصدقاء والمتابَعون أولاً ثم بقية الحسابات، دون المحظورين */
  app.get("/mentions/search", { preHandler: requireAuth }, async (req) => {
    const { q } = parse(z.object({ q: z.string().trim().max(40).default("") }), req.query);
    const uid = me(req).id;
    const term = q.replace(/^@/, "").toLowerCase();
    const esc = term.replace(/[\\%_]/g, (m) => "\\" + m);
    const like = `%${esc}%`;
    const rows = await db.execute(sql`
      SELECT u.id, u.username, u.display_name AS "displayName", u.avatar_url AS "avatarUrl", u.verified_type AS "verifiedType",
        (EXISTS (SELECT 1 FROM friendships f WHERE f.status = 'accepted' AND ((f.user_a = ${uid} AND f.user_b = u.id) OR (f.user_b = ${uid} AND f.user_a = u.id))))::int * 2
        + (EXISTS (SELECT 1 FROM follows fo WHERE fo.follower_id = ${uid} AND fo.followee_id = u.id AND fo.status = 'accepted'))::int AS rel
      FROM users u
      WHERE u.status = 'active' AND u.id <> ${uid}
        AND (${term} = '' OR lower(u.username) LIKE ${like} OR lower(u.display_name) LIKE ${like})
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = u.id AND b.blocked_id = ${uid}) OR (b.blocker_id = ${uid} AND b.blocked_id = u.id))
        AND (${term} <> '' OR EXISTS (SELECT 1 FROM follows fo WHERE fo.follower_id = ${uid} AND fo.followee_id = u.id))
      ORDER BY (lower(u.username) = ${term}) DESC, rel DESC, (lower(u.username) LIKE ${esc + "%"}) DESC, u.follower_count DESC
      LIMIT 8`);
    return { items: rows.rows.map(({ rel: _r, ...u }) => u) }; // eslint-disable-line @typescript-eslint/no-unused-vars
  });
}
