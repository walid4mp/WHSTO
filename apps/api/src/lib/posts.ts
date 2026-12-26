import { staticUrl } from "./identity.js";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { canViewPostSql, userCard } from "./social.js";
import { mediaView } from "../modules/media.js";
import { resolveMentions } from "./mentions.js";

const P = schema.posts;
export type PostRow = typeof P.$inferSelect;

export function extractTags(text: string) {
  const hashtags = [...new Set([...text.matchAll(/(?:^|\s)#([\p{L}\p{N}_]{1,100})/gu)].map((m) => m[1].toLowerCase()))].slice(0, 30);
  const mentions = [...new Set([...text.matchAll(/(?:^|\s)@([a-zA-Z0-9_.]{3,32})/g)].map((m) => m[1].toLowerCase()))].slice(0, 30);
  return { hashtags, mentions };
}

/** يُثري المنشورات بالمؤلف والوسائط والاستطلاع وتفاعل المشاهد */
export async function hydratePosts(rows: PostRow[], viewerId: string | null, extra: Record<string, { reason?: string; sponsored?: unknown }> = {}) {
  if (!rows.length) return [];
  const originals = rows.filter((r) => r.repostOfId || r.quoteOfId).map((r) => (r.repostOfId ?? r.quoteOfId)!);
  // الأصل يُعرض داخل إعادة النشر فقط لمن يحق له رؤيته الآن (حظر، حساب خاص، تغيّر الجمهور بعد إعادة النشر)
  const origRows = originals.length ? await db.select().from(P).where(and(inArray(P.id, originals), eq(P.status, "published"), isNull(P.deletedAt), canViewPostSql(viewerId))) : [];
  const all = [...rows, ...origRows];
  const ids = all.map((r) => r.id);
  const authorIds = [...new Set(all.map((r) => r.authorId))];
  const [authors, pm, polls, opts, myReacts, myMarks, myVotes, myFollows] = await Promise.all([
    db.select(userCard).from(schema.users).where(inArray(schema.users.id, authorIds)),
    db.select({ postId: schema.postMedia.postId, position: schema.postMedia.position, alt: schema.postMedia.altText, m: schema.media })
      .from(schema.postMedia).innerJoin(schema.media, eq(schema.media.id, schema.postMedia.mediaId)).where(inArray(schema.postMedia.postId, ids)),
    db.select().from(schema.polls).where(inArray(schema.polls.postId, ids)),
    db.select().from(schema.pollOptions).where(inArray(schema.pollOptions.postId, ids)),
    viewerId ? db.select().from(schema.reactions).where(and(eq(schema.reactions.userId, viewerId), eq(schema.reactions.targetType, "post"), inArray(schema.reactions.targetId, ids))) : [],
    viewerId ? db.select().from(schema.bookmarks).where(and(eq(schema.bookmarks.userId, viewerId), inArray(schema.bookmarks.postId, ids))) : [],
    viewerId ? db.select().from(schema.pollVotes).where(and(eq(schema.pollVotes.userId, viewerId), inArray(schema.pollVotes.postId, ids))) : [],
    // حالة متابعة المشاهد لكل مؤلف (زر «متابعة» في الريلز والمنشورات): accepted أو pending أو لا شيء
    viewerId ? db.select({ id: schema.follows.followeeId, status: schema.follows.status }).from(schema.follows).where(and(eq(schema.follows.followerId, viewerId), inArray(schema.follows.followeeId, authorIds))) : [],
  ]);
  // الإشارات المخزنة (النص المكتوب ← الحساب الحالي) والموسيقى المستخدمة في الريلز
  const mentionRows = await db.select({ postId: schema.postMentions.postId, handle: schema.postMentions.handle, id: schema.users.id, username: schema.users.username })
    .from(schema.postMentions).innerJoin(schema.users, eq(schema.users.id, schema.postMentions.userId)).where(and(inArray(schema.postMentions.postId, ids), eq(schema.users.status, "active")));
  // الرابط على الفيديو يظهر فقط ما دام توثيق المؤلف يمنح ميزة videoLinks
  const linkAuthors = all.some((r) => r.linkUrl) ? new Set((await db.execute(sql`SELECT u.id FROM users u JOIN verification_types vt ON vt.key = u.verified_type
    WHERE u.id = ANY(${sql.param([...new Set(all.filter((r) => r.linkUrl).map((r) => r.authorId))])}::uuid[]) AND vt.active AND (vt.benefits->>'videoLinks')::boolean IS TRUE
      AND (u.verified_until IS NULL OR u.verified_until > now())`)).rows.map((r) => r.id as string)) : new Set<string>();
  const musicOf = (r: PostRow) => (r.edit as { music?: { trackId?: string; mediaId?: string } } | null)?.music;
  const trackIds = [...new Set(all.map((r) => musicOf(r)?.trackId).filter((x): x is string => !!x))];
  const audioIds = [...new Set(all.map((r) => musicOf(r)?.mediaId).filter((x): x is string => !!x))];
  const tracks = trackIds.length ? await db.select({ t: schema.musicTracks, m: schema.media }).from(schema.musicTracks).leftJoin(schema.media, eq(schema.media.id, schema.musicTracks.mediaId)).where(inArray(schema.musicTracks.id, trackIds)) : [];
  const audios = audioIds.length ? await db.select().from(schema.media).where(inArray(schema.media.id, audioIds)) : [];
  const musicView = (r: PostRow) => {
    const mu = musicOf(r) as { trackId?: string; mediaId?: string; start?: number; end?: number; volume?: number } | undefined;
    if (!mu) return null;
    const t = mu.trackId ? tracks.find((x) => x.t.id === mu.trackId) : null;
    const m = t ? t.m : mu.mediaId ? audios.find((a) => a.id === mu.mediaId) : null;
    const src = t?.t.srcPath ? staticUrl(t.t.srcPath) : null;
    if (!m && !src) return null;
    const v = m ? mediaView(m) : null;
    return { trackId: t?.t.id ?? null, title: t?.t.title ?? null, artist: t?.t.artist ?? null, coverUrl: t?.t.coverUrl ?? null, url: src ?? (v ? v.urls.original ?? Object.values(v.urls)[0] ?? null : null), start: mu.start ?? 0, end: mu.end ?? null, volume: mu.volume ?? 1 };
  };
  const myReposts = viewerId ? await db.select({ id: P.repostOfId }).from(P).where(and(eq(P.authorId, viewerId), inArray(P.repostOfId, ids), eq(P.status, "published"))) : [];
  const creators = authorIds.length ? new Set((await db.select({ id: schema.creatorProfiles.userId }).from(schema.creatorProfiles).where(and(inArray(schema.creatorProfiles.userId, authorIds), eq(schema.creatorProfiles.status, "active")))).map((c) => c.id)) : new Set<string>();
  const am = new Map(authors.map((a) => [a.id, a]));
  const build = (r: PostRow): Record<string, unknown> => {
    const poll = polls.find((p) => p.postId === r.id);
    return {
      id: r.id, type: r.type, body: r.body, visibility: r.visibility, status: r.status, author: am.get(r.authorId),
      media: pm.filter((x) => x.postId === r.id).sort((a, b) => a.position - b.position).map((x) => ({ ...mediaView(x.m), alt: x.alt })),
      poll: poll ? {
        question: poll.question, closesAt: poll.closesAt, multiple: poll.multiple,
        options: opts.filter((o) => o.postId === r.id).sort((a, b) => a.position - b.position).map((o) => ({ id: o.id, text: o.text, votes: o.voteCount })),
        myVotes: myVotes.filter((v) => v.postId === r.id).map((v) => v.optionId),
      } : null,
      counts: { likes: r.likeCount, comments: r.commentCount, reposts: r.repostCount, saves: r.saveCount, shares: r.shareCount, views: r.viewCount + (r.viewBoost ?? 0) },
      viewer: { reaction: myReacts.find((x) => x.targetId === r.id)?.type ?? null, bookmarked: myMarks.some((x) => x.postId === r.id), reposted: myReposts.some((x) => x.id === r.id), follow: myFollows.find((f) => f.id === r.authorId)?.status ?? null },
      giftable: creators.has(r.authorId), allowComments: r.allowComments, allowDownload: r.allowDownload, link: r.linkUrl && linkAuthors.has(r.authorId) ? { url: r.linkUrl, label: r.linkLabel } : null, audioTitle: r.audioTitle, captionsVtt: r.captionsVtt,
      location: r.location, isSensitive: r.isSensitive, communityId: r.communityId,
      pinned: !!r.pinnedAt, featured: r.isFeatured, allowDuet: r.allowDuet, pinnedCommentId: r.pinnedCommentId,
      edit: r.type === "reel" && r.edit && Object.keys(r.edit).length ? r.edit : null, music: r.type === "reel" ? musicView(r) : null,
      mentions: mentionRows.filter((x) => x.postId === r.id).map(({ handle, id, username }) => ({ handle: handle ?? username.toLowerCase(), id, username })),
      publishedAt: r.publishedAt, scheduledAt: r.scheduledAt, createdAt: r.createdAt, updatedAt: r.updatedAt,
    };
  };
  return rows.map((r): Record<string, any> => {
    const o = r.repostOfId ?? r.quoteOfId;
    const orig = o ? origRows.find((x) => x.id === o) : null;
    return { ...build(r), repostOf: r.repostOfId ? (orig ? build(orig) : { unavailable: true }) : null, quoteOf: r.quoteOfId ? (orig ? build(orig) : { unavailable: true }) : null, ...(extra[r.id] ?? {}) };
  });
}

export async function attachTags(postId: string, authorId: string, text: string, tx = db) {
  const { hashtags, mentions } = extractTags(text);
  for (const tag of hashtags) {
    const [h] = await tx.insert(schema.hashtags).values({ tag, postCount: 1 }).onConflictDoUpdate({ target: schema.hashtags.tag, set: { postCount: sql`${schema.hashtags.postCount} + 1` } }).returning();
    await tx.insert(schema.postHashtags).values({ postId, hashtagId: h.id }).onConflictDoNothing();
  }
  void mentions;
  // الإشارات تُخزَّن بمعرّف الحساب والنص المكتوب (لا يُشار إلى محظور أو حساب غير نشط)
  const found = await resolveMentions(text, authorId);
  if (found.length) await tx.insert(schema.postMentions).values(found.map((m) => ({ postId, userId: m.id, handle: m.handle }))).onConflictDoNothing();
  return found.map((m) => m.id);
}

/**
 * معاينة مختصرة لمنشور مُشارَك داخل محادثة، تُبنى لكل مشاهد على حدة:
 * من لا يحق له رؤية المنشور الآن (حذف، حظر، حساب خاص، جمهور محدود) يرى «غير متاح» فقط.
 */
export async function postPreviews(ids: string[], viewerId: string) {
  const out = new Map<string, Record<string, unknown>>();
  const uniq = [...new Set(ids)];
  if (!uniq.length) return out;
  const rows = await db.select().from(P).where(and(inArray(P.id, uniq), eq(P.status, "published"), isNull(P.deletedAt), canViewPostSql(viewerId)));
  for (const h of await hydratePosts(rows, viewerId)) {
    const media = (h.media as Array<Record<string, unknown>>) ?? [];
    out.set(h.id as string, {
      id: h.id, type: h.type, body: String(h.body ?? "").slice(0, 300), author: h.author,
      media: media.slice(0, 1), mediaCount: media.length, counts: { views: h.counts.views, likes: h.counts.likes },
      unavailable: false,
    });
  }
  return out;
}
