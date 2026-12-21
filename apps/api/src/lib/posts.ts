import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { canViewPostSql, userCard } from "./social.js";
import { mediaView } from "../modules/media.js";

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
  const myReposts = viewerId ? await db.select({ id: P.repostOfId }).from(P).where(and(eq(P.authorId, viewerId), inArray(P.repostOfId, ids), eq(P.status, "published"))) : [];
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
      allowComments: r.allowComments, allowDownload: r.allowDownload, audioTitle: r.audioTitle, captionsVtt: r.captionsVtt,
      location: r.location, isSensitive: r.isSensitive, communityId: r.communityId,
      pinned: !!r.pinnedAt, featured: r.isFeatured,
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
  const mentioned = mentions.length ? await tx.select({ id: schema.users.id }).from(schema.users).where(and(inArray(sql`lower(${schema.users.username})`, mentions), eq(schema.users.status, "active"))) : [];
  const ids = mentioned.map((m) => m.id).filter((id) => id !== authorId);
  if (ids.length) await tx.insert(schema.postMentions).values(ids.map((userId) => ({ postId, userId }))).onConflictDoNothing();
  return ids;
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
