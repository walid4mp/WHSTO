import { MESSAGE_TONES } from "../lib/tones.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { AppError, badRequest, forbidden, notFound, tooMany } from "../lib/errors.js";
import { areFriends, isBlockedEither, isFollowing, pair, userCard } from "../lib/social.js";
import { assertUnlocked } from "../lib/chatLock.js";
import { notify } from "../lib/notify.js";
import { emitToUser, isForeground, isOnline, isViewing, onPresence, onSocket } from "../lib/realtime.js";
import { presenceFor } from "../lib/presence.js";
import { social } from "../lib/social-settings.js";
import { decodeCursor, encodeCursor } from "../lib/pagination.js";
import { mediaView } from "./media.js";
import { moderateText } from "../lib/moderation.js";
import { purgeLater } from "../lib/media-cleanup.js";
import { storyPreviews } from "../lib/stories.js";
import { postPreviews } from "../lib/posts.js";
import { notLimited } from "../lib/safety.js";

const CV = schema.conversations, CM = schema.conversationMembers, MS = schema.messages;
const EDIT_WINDOW_MS = 15 * 60_000;

export async function memberOf(conversationId: string, userId: string) {
  const [m] = await db.select().from(CM).where(and(eq(CM.conversationId, conversationId), eq(CM.userId, userId), isNull(CM.leftAt)));
  return m;
}
export async function requireMember(conversationId: string, userId: string) {
  const m = await memberOf(conversationId, userId);
  if (!m) throw notFound("conversation_not_found");
  return m;
}
export async function activeMemberIds(conversationId: string) {
  return (await db.select({ id: CM.userId }).from(CM).where(and(eq(CM.conversationId, conversationId), isNull(CM.leftAt)))).map((r) => r.id);
}

/** هل يسمح المستلم بالرسائل من المرسل؟ */
async function canMessage(from: string, to: string) {
  if (await isBlockedEither(from, to)) return { ok: false, request: false };
  const [s] = await db.select({ m: schema.userSettings.messagesFrom }).from(schema.userSettings).where(eq(schema.userSettings.userId, to));
  const pref = s?.m ?? "everyone";
  const follows = await isFollowing(to, from);
  if (pref === "none") return { ok: false, request: false };
  if (pref === "following" && !follows) return { ok: false, request: false };
  if (pref === "friends" && !(await areFriends(from, to))) return { ok: false, request: false };
  // من قيّده المستلم: تصل رسائله كطلب دائماً
  const { isRestrictedBy } = await import("../lib/safety.js");
  if (await isRestrictedBy(to, from)) return { ok: true, request: true };
  // من لا يتابعه المستلم: تصل كطلب مراسلة
  return { ok: true, request: !follows && !(await areFriends(from, to)) };
}

export async function getOrCreateDirect(a: string, b: string, type: "direct" | "love" = "direct") {
  if (a === b) throw badRequest("cannot_message_self");
  const [x, y] = pair(a, b);
  const key = `${type === "love" ? "love:" : ""}${x}:${y}`;
  const [existing] = await db.select().from(CV).where(eq(CV.directKey, key));
  if (existing) return { conv: existing, created: false };
  const perm = type === "love" ? { ok: true, request: false } : await canMessage(a, b);
  if (!perm.ok) throw forbidden("messaging_not_allowed");
  // منع الإزعاج: حد للمحادثات الجديدة يومياً
  const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM conversations WHERE created_by = ${a} AND created_at > now() - interval '1 day'`)).rows as Array<{ n: number }>;
  if (n >= 50) throw tooMany("too_many_new_conversations");
  const conv = await db.transaction(async (tx) => {
    const [c] = await tx.insert(CV).values({ type, directKey: key, createdBy: a, theme: type === "love" ? "love" : "default", disappearingSeconds: type === "direct" ? await defaultTtl(a) : null }).onConflictDoNothing().returning();
    if (!c) return (await tx.select().from(CV).where(eq(CV.directKey, key)))[0];
    await tx.insert(CM).values([{ conversationId: c.id, userId: a, role: "member" }, { conversationId: c.id, userId: b, role: "member", isRequest: perm.request }]);
    return c;
  });
  return { conv, created: true };
}

/** مؤقت الرسائل المؤقتة الافتراضي الذي اختاره المستخدم للمحادثات الجديدة */
async function defaultTtl(uid: string) {
  const [s] = await db.select({ d: schema.userSettings.defaultDisappearingSeconds }).from(schema.userSettings).where(eq(schema.userSettings.userId, uid));
  return s?.d ?? null;
}

export type Ephemeral = { viewLimit?: number | null; viewSeconds?: number | null; expireAfterOpenSec?: number | null };
type SendInput = { kind?: (typeof schema.messageKind.enumValues)[number]; body?: string; mediaId?: string; stickerId?: string; replyToId?: string; forwardedFromId?: string; clientId?: string; meta?: Record<string, unknown>;
  /** رسالة محمية تُفتح بعدد مرات أو تنتهي بعد الفتح */
  ephemeral?: Ephemeral;
  /** تنتهي الرسالة بعد هذه المدة من الإرسال (أقصر من مؤقت المحادثة إن وُجد) */
  ttlSec?: number;
  /** رد داخل سلسلة على هذه الرسالة */
  threadRootId?: string;
  /** يُنفَّذ بعد حفظ الرسالة وقبل إرسالها للأعضاء (مثل حفظ حالة المشاركة المباشرة للموقع) */
  afterInsert?: (msg: typeof MS.$inferSelect) => Promise<void> };

/** أنواع الرسائل التي يمكن جعلها محمية (تُفتح بعارض آمن) */
const PROTECTABLE = new Set(["text", "image", "video", "audio", "file"]);
/** رسالة محمية: محتواها لا يُرسل إلا عبر /open */
export const isProtected = (m: { viewLimit: number | null; expireAfterOpenSec: number | null }) => m.viewLimit != null || m.expireAfterOpenSec != null;
/** مدة العرض الافتراضية في كل فتح: النص والصورة 10 ثوانٍ، والفيديو والصوت حسب طولهما (العميل يكمل حتى النهاية) */
const DEFAULT_VIEW_SEC = 10;
/** مدة صلاحية روابط المحتوى المحمي: تكفي للتحميل فقط ولا تصلح للمشاركة */
const PROTECTED_URL_TTL = 120;

/** عرض الموقع: الثابت من meta، والمباشر من آخر نقطة (تُمسح الإحداثيات بعد الانتهاء) */
function locationView(r: typeof MS.$inferSelect, l?: typeof schema.liveLocations.$inferSelect) {
  const m = (r.meta ?? {}) as { live?: boolean; lat?: number; lng?: number; accuracy?: number | null; label?: string | null; durationSec?: number };
  if (!m.live) return { live: false, lat: m.lat ?? null, lng: m.lng ?? null, accuracy: m.accuracy ?? null, label: m.label ?? null };
  const active = !!l && !l.stoppedAt && l.expiresAt > new Date() && l.lat != null;
  return {
    live: true, active, durationSec: m.durationSec ?? null,
    lat: active ? l!.lat : null, lng: active ? l!.lng : null, accuracy: active ? l!.accuracy : null, heading: active ? l!.heading : null,
    updatedAt: l?.updatedAt ?? null, expiresAt: l?.expiresAt ?? null, stoppedAt: l?.stoppedAt ?? null,
    dest: active && l!.destLat != null ? { lat: l!.destLat, lng: l!.destLng, radius: l!.destRadius, label: l!.destLabel, atDest: l!.atDest } : null,
  };
}

/** المستخدمون في وضع «عدم الإزعاج» الآن (حالة لم تنتهِ مدتها) */
export async function dndUsers(ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await db.select({ id: schema.userSettings.userId }).from(schema.userSettings).where(and(inArray(schema.userSettings.userId, ids), eq(schema.userSettings.presenceStatus, "dnd"),
    or(isNull(schema.userSettings.presenceUntil), gt(schema.userSettings.presenceUntil, new Date()))));
  return new Set(rows.map((r) => r.id));
}

/** عرض الاستطلاعات لمشاهد: عدد الأصوات لكل خيار، اختياراته، والمصوّتون إن لم يكن الاستطلاع مجهول الهوية */
export async function pollViews(ids: string[], viewer: string) {
  const out = new Map<string, { question: string; options: Array<{ text: string; votes: number; voters?: string[] }>; multiple: boolean; anonymous: boolean; closesAt: Date | null; closed: boolean; myVotes: number[]; totalVoters: number }>();
  if (!ids.length) return out;
  const [polls, votes] = await Promise.all([
    db.select().from(schema.chatPolls).where(inArray(schema.chatPolls.messageId, ids)),
    db.select().from(schema.chatPollVotes).where(inArray(schema.chatPollVotes.messageId, ids)),
  ]);
  const now = Date.now();
  for (const p of polls) {
    const v = votes.filter((x) => x.messageId === p.messageId);
    out.set(p.messageId, {
      question: p.question, multiple: p.multiple, anonymous: p.anonymous, closesAt: p.closesAt,
      closed: !!p.closedAt || (!!p.closesAt && p.closesAt.getTime() <= now),
      options: p.options.map((text, i) => {
        const ov = v.filter((x) => x.option === i);
        return { text, votes: ov.length, ...(p.anonymous ? {} : { voters: ov.map((x) => x.userId) }) };
      }),
      myVotes: v.filter((x) => x.userId === viewer).map((x) => x.option).sort(),
      totalVoters: new Set(v.map((x) => x.userId)).size,
    });
  }
  return out;
}

/** ملخص السلاسل: عدد الردود وآخر رد وأول المشاركين (للرسائل الأصلية فقط) */
async function threadSummaries(ids: string[]) {
  const out = new Map<string, { count: number; lastAt: Date; participants: string[] }>();
  if (!ids.length) return out;
  const rows = (await db.execute(sql`SELECT thread_root_id AS id, count(*)::int AS n, max(created_at) AS last, (array_agg(DISTINCT sender_id))[1:3] AS who
    FROM messages WHERE thread_root_id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > now()) GROUP BY thread_root_id`)).rows;
  for (const r of rows) out.set(r.id as string, { count: Number(r.n), lastAt: new Date(r.last as string), participants: (r.who as string[]) ?? [] });
  return out;
}

/** المشاركون في سلسلة: صاحب الرسالة الأصلية ومن رد فيها */
async function threadParticipants(rootId: string) {
  const rows = (await db.execute(sql`SELECT sender_id AS id FROM messages WHERE id = ${rootId} UNION SELECT DISTINCT sender_id FROM messages WHERE thread_root_id = ${rootId}`)).rows;
  return new Set(rows.map((r) => r.id as string));
}

export async function hydrateMessages(rows: Array<typeof MS.$inferSelect>, viewer: string) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const mediaIds = rows.map((r) => r.mediaId).filter(Boolean) as string[];
  const stickerIds = rows.map((r) => r.stickerId).filter(Boolean) as string[];
  const replyIds = rows.map((r) => r.replyToId).filter(Boolean) as string[];
  const sharedIds = rows.filter((r) => r.kind === "post_share" && !r.deletedAt).map((r) => sharedPostId(r.meta)).filter(Boolean) as string[];
  const sharedUserIds = rows.filter((r) => r.kind === "profile_share" && !r.deletedAt).map((r) => (r.meta as { userId?: string })?.userId).filter((x): x is string => typeof x === "string");
  const sharedStoryIds = rows.filter((r) => (r.kind === "story_share" || r.kind === "story_reply") && !r.deletedAt).map((r) => sharedStoryId(r.meta)).filter(Boolean) as string[];
  const protIds = rows.filter(isProtected).map((r) => r.id);
  const liveIds = rows.filter((r) => r.kind === "location" && (r.meta as { live?: boolean })?.live).map((r) => r.id);
  const pollIds = rows.filter((r) => r.kind === "poll" && !r.deletedAt).map((r) => r.id);
  const rootIds = rows.filter((r) => !r.threadRootId).map((r) => r.id);
  const [medias, stickers, reacts, replies, senders, shared, sharedStories, views, lives, polls, threads, marks] = await Promise.all([
    mediaIds.length ? db.select().from(schema.media).where(inArray(schema.media.id, mediaIds)) : [],
    stickerIds.length ? db.select().from(schema.stickers).where(inArray(schema.stickers.id, stickerIds)) : [],
    db.select({ messageId: schema.reactions.targetId, userId: schema.reactions.userId, type: schema.reactions.type }).from(schema.reactions).where(and(eq(schema.reactions.targetType, "message"), inArray(schema.reactions.targetId, ids))),
    replyIds.length ? db.select({ id: MS.id, body: MS.body, kind: MS.kind, senderId: MS.senderId, deletedAt: MS.deletedAt, viewLimit: MS.viewLimit, expireAfterOpenSec: MS.expireAfterOpenSec }).from(MS).where(inArray(MS.id, replyIds)) : [],
    db.select(userCard).from(schema.users).where(inArray(schema.users.id, [...new Set(rows.map((r) => r.senderId))])),
    postPreviews(sharedIds, viewer),
    storyPreviews(sharedStoryIds, viewer),
    protIds.length ? db.select().from(schema.messageViews).where(inArray(schema.messageViews.messageId, protIds)) : [],
    liveIds.length ? db.select().from(schema.liveLocations).where(inArray(schema.liveLocations.messageId, liveIds)) : [],
    pollViews(pollIds, viewer),
    threadSummaries(rootIds),
    db.select({ id: schema.messageBookmarks.messageId }).from(schema.messageBookmarks).where(and(eq(schema.messageBookmarks.userId, viewer), inArray(schema.messageBookmarks.messageId, ids))),
  ]);
  const marked = new Set(marks.map((x) => x.id));
  const sharedUsers = sharedUserIds.length ? await db.select(userCard).from(schema.users).where(and(inArray(schema.users.id, sharedUserIds), eq(schema.users.status, "active"))) : [];
  return rows.map((r) => {
    const deleted = !!r.deletedAt;
    const rep = replies.find((x) => x.id === r.replyToId);
    if (isProtected(r)) {
      // المحتوى لا يُرسل هنا أبداً: نوعه وحالة الفتح فقط
      const mv = views.filter((v) => v.messageId === r.id);
      const mineV = mv.find((v) => v.userId === viewer);
      const mk = r.mediaId ? medias.find((x) => x.id === r.mediaId) : undefined;
      const myOpens = mineV?.opens ?? 0;
      return {
        id: r.id, conversationId: r.conversationId, sender: senders.find((s) => s.id === r.senderId), kind: r.kind,
        body: null, media: null, sticker: null, replyTo: null, forwarded: false, meta: {}, clientId: r.clientId,
        ephemeral: {
          viewLimit: r.viewLimit, viewSeconds: r.viewSeconds ?? DEFAULT_VIEW_SEC, expireAfterOpenSec: r.expireAfterOpenSec,
          contentKind: mk ? (mk.kind === "audio" && (r.meta as { voice?: boolean })?.voice ? "voice" : mk.kind) : "text",
          durationMs: mk?.durationMs ?? null,
          myOpens, remaining: r.viewLimit == null ? null : Math.max(0, r.viewLimit - myOpens),
          // المرسل يرى من فتح الرسالة وكم مرة
          ...(r.senderId === viewer ? { openedBy: mv.map((v) => ({ userId: v.userId, opens: v.opens, at: v.lastOpenedAt })) } : {}),
        },
        reactions: reacts.filter((x) => x.messageId === r.id).map(({ userId, type }) => ({ userId, type })),
        pinned: !!r.pinnedAt, editedAt: null, deleted, expiresAt: r.expiresAt, createdAt: r.createdAt,
        mine: r.senderId === viewer, threadRootId: r.threadRootId,
      };
    }
    return {
      id: r.id, conversationId: r.conversationId, sender: senders.find((s) => s.id === r.senderId), kind: r.kind,
      body: deleted ? null : r.body, media: !deleted && r.mediaId ? (() => { const m = medias.find((x) => x.id === r.mediaId); return m ? mediaView(m) : null; })() : null,
      sticker: !deleted && r.stickerId ? stickers.find((s) => s.id === r.stickerId) ?? null : null,
      replyTo: rep ? { id: rep.id, kind: rep.kind, senderId: rep.senderId, body: rep.deletedAt || isProtected(rep) ? null : rep.body?.slice(0, 200), ...(isProtected(rep) ? { protected: true } : {}) } : null,
      forwarded: !!r.forwardedFromId, meta: r.meta, clientId: r.clientId,
      ...(r.kind === "post_share" ? { post: deleted ? null : (() => { const pid = sharedPostId(r.meta); return (pid && shared.get(pid)) ?? { id: pid, unavailable: true }; })() } : {}),
      ...(r.kind === "poll" ? { poll: deleted ? null : polls.get(r.id) ?? null } : {}),
      ...(r.kind === "location" ? { location: deleted ? null : locationView(r, lives.find((l) => l.messageId === r.id)) } : {}),
      ...(r.kind === "profile_share" ? { profile: deleted ? null : sharedUsers.find((u) => u.id === (r.meta as { userId?: string })?.userId) ?? { id: (r.meta as { userId?: string })?.userId, unavailable: true } } : {}),
      ...(r.kind === "story_share" || r.kind === "story_reply" ? { story: deleted ? null : (() => { const sid = sharedStoryId(r.meta); return (sid && sharedStories.get(sid)) ?? { id: sid, unavailable: true }; })() } : {}),
      reactions: reacts.filter((x) => x.messageId === r.id).map(({ userId, type }) => ({ userId, type })),
      pinned: !!r.pinnedAt, editedAt: r.editedAt, deleted, expiresAt: r.expiresAt, createdAt: r.createdAt,
      mine: r.senderId === viewer, threadRootId: r.threadRootId, thread: threads.get(r.id) ?? null, bookmarked: marked.has(r.id),
    };
  });
}

export async function sendMessage(conversationId: string, senderId: string, input: SendInput) {
  const member = await requireMember(conversationId, senderId);
  const [conv] = await db.select().from(CV).where(eq(CV.id, conversationId));
  const members = await activeMemberIds(conversationId);
  if (conv.type !== "group") {
    const other = members.find((m) => m !== senderId);
    if (other && (await isBlockedEither(senderId, other))) throw forbidden("blocked");
    // صاحب الطلب لا يستطيع الإرسال المتكرر قبل قبول الطلب
    const [otherM] = other ? await db.select().from(CM).where(and(eq(CM.conversationId, conversationId), eq(CM.userId, other))) : [];
    if (otherM?.isRequest) {
      const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM messages WHERE conversation_id = ${conversationId} AND sender_id = ${senderId}`)).rows as Array<{ n: number }>;
      if (n >= 3) throw forbidden("message_request_pending");
    }
  }
  if (member.isRequest) await db.update(CM).set({ isRequest: false }).where(and(eq(CM.conversationId, conversationId), eq(CM.userId, senderId)));
  const kind = input.kind ?? (input.mediaId ? "image" : input.stickerId ? "sticker" : "text");
  if (kind === "post_share") input = { ...input, meta: { postId: await shareablePost(sharedPostId(input.meta), senderId) } };
  if (kind === "story_share") {
    // المرسل يجب أن يرى القصة الآن، وصاحبها سمح بمشاركتها (أو هو صاحبها)
    const sid = sharedStoryId(input.meta);
    const [st] = sid ? await db.select({ authorId: schema.stories.authorId, allowShare: schema.stories.allowShare }).from(schema.stories).where(eq(schema.stories.id, sid)) : [];
    if (!sid || !st || !(await storyPreviews([sid], senderId)).has(sid)) throw notFound("story_not_found");
    if (!st.allowShare && st.authorId !== senderId) throw forbidden("story_share_disabled");
    input = { ...input, meta: { storyId: sid } };
  }
  if (kind === "profile_share") {
    const uidShared = (input.meta as { userId?: unknown } | undefined)?.userId;
    const [u] = typeof uidShared === "string" && /^[0-9a-f-]{36}$/i.test(uidShared) ? await db.select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.id, uidShared), eq(schema.users.status, "active"))) : [];
    if (!u || (await isBlockedEither(senderId, u.id))) throw notFound("user_not_found");
    input = { ...input, meta: { userId: u.id } };
  }
  if (["text", "story_reply"].includes(kind) && !input.body?.trim()) throw badRequest("empty_message");
  if (input.body && (await moderateText(input.body)).blocked) throw badRequest("content_policy_violation");
  if (input.mediaId) {
    const [m] = await db.select().from(schema.media).where(eq(schema.media.id, input.mediaId));
    if (!m || (m.ownerId !== senderId && !input.forwardedFromId)) throw badRequest("invalid_media");
    if (m.status === "failed") throw badRequest("media_failed");
    // الرسالة الصوتية يجب أن تحمل ملفاً صوتياً فعلاً؛ ومدتها من الخادم لا من العميل
    if (input.meta?.voice) {
      if (m.kind !== "audio") throw badRequest("audio_required");
      input = { ...input, meta: { ...input.meta, durationMs: m.durationMs ?? 0 } };
    }
  }
  if (input.stickerId) {
    const [st] = await db.select({ packId: schema.stickers.packId, premium: schema.stickerPacks.isPremium }).from(schema.stickers).innerJoin(schema.stickerPacks, eq(schema.stickerPacks.id, schema.stickers.packId)).where(eq(schema.stickers.id, input.stickerId));
    if (!st) throw badRequest("invalid_sticker");
    if (st.premium) {
      const [own] = await db.select({ x: sql`1` }).from(schema.userStickerPacks).where(and(eq(schema.userStickerPacks.userId, senderId), eq(schema.userStickerPacks.packId, st.packId)));
      if (!own) throw forbidden("sticker_pack_not_owned");
    }
    await db.insert(schema.stickerUsage).values({ userId: senderId, stickerId: input.stickerId, uses: 1 })
      .onConflictDoUpdate({ target: [schema.stickerUsage.userId, schema.stickerUsage.stickerId], set: { uses: sql`${schema.stickerUsage.uses} + 1`, lastUsedAt: new Date() } });
  }
  if (input.replyToId) {
    const [rep] = await db.select({ c: MS.conversationId }).from(MS).where(eq(MS.id, input.replyToId));
    if (rep?.c !== conversationId) throw badRequest("invalid_reply");
  }
  if (input.threadRootId) {
    // السلسلة تبدأ من رسالة عادية في المحادثة نفسها، ولا سلاسل داخل السلاسل
    const [root] = await db.select().from(MS).where(eq(MS.id, input.threadRootId));
    if (!root || root.conversationId !== conversationId || root.threadRootId || root.deletedAt || isProtected(root) || ["system", "call"].includes(root.kind)
      || (root.expiresAt && root.expiresAt <= new Date())) throw badRequest("invalid_thread");
    if (input.ephemeral || input.forwardedFromId) throw badRequest("invalid_thread");
  }
  const eph = input.ephemeral;
  const prot = !!eph && (eph.viewLimit != null || eph.expireAfterOpenSec != null);
  if (prot) {
    if (!PROTECTABLE.has(kind) || input.forwardedFromId) throw badRequest("cannot_protect_kind");
    if (kind === "text" && !input.body?.trim()) throw badRequest("empty_message");
  }
  if (input.clientId) {
    const [dup] = await db.select().from(MS).where(and(eq(MS.senderId, senderId), eq(MS.clientId, input.clientId)));
    if (dup) return (await hydrateMessages([dup], senderId))[0];
  }
  const now = new Date();
  // أقرب انتهاء بين مؤقت المحادثة ومؤقت الرسالة (الخادم يحسبه؛ لا يُقبل وقت انتهاء من العميل)
  const ttls = [conv.disappearingSeconds, input.ttlSec].filter((x): x is number => !!x && x > 0);
  const [msg] = await db.insert(MS).values({
    conversationId, senderId, kind, body: input.body?.trim(), mediaId: input.mediaId, stickerId: input.stickerId, replyToId: input.replyToId, threadRootId: input.threadRootId,
    forwardedFromId: input.forwardedFromId, clientId: input.clientId, meta: input.meta ?? {},
    expiresAt: ttls.length ? new Date(now.getTime() + Math.min(...ttls) * 1000) : null,
    ...(prot ? { viewLimit: eph.viewLimit ?? null, viewSeconds: eph.viewSeconds ?? null, expireAfterOpenSec: eph.expireAfterOpenSec ?? null } : {}),
  }).returning();
  if (input.afterInsert) await input.afterInsert(msg);
  // رد السلسلة لا يحرّك المحادثة في القائمة ولا يُحسب غير مقروء فيها؛ يُنبَّه المشاركون في السلسلة فقط
  const inThread = input.threadRootId ? await threadParticipants(input.threadRootId) : null;
  if (!inThread) {
    await db.update(CV).set({ lastMessageAt: now }).where(eq(CV.id, conversationId));
    await db.update(CM).set({ archived: false }).where(and(eq(CM.conversationId, conversationId), ne(CM.userId, senderId), eq(CM.archived, true)));
    await db.update(CM).set({ lastReadAt: now }).where(and(eq(CM.conversationId, conversationId), eq(CM.userId, senderId)));
  }
  // الإرسال يوقف مؤشر «يكتب الآن» لدى الآخرين فوراً
  stopTyping(senderId, conversationId, members);
  // تنبيه المستلم: كتم المحادثة ونغمتها الخاصة لكل عضو (ليشغّل العميل النغمة الصحيحة أو يصمت)
  const prefs = await db.select({ userId: CM.userId, muted: CM.mutedUntil, tone: CM.tone, locked: CM.locked }).from(CM).where(eq(CM.conversationId, conversationId));
  const dnd = await dndUsers(members.filter((m) => m !== senderId));
  for (const uid of members) {
    const [h] = await hydrateMessages([msg], uid);
    const p = prefs.find((x) => x.userId === uid);
    const muted = (!!p?.muted && p.muted > now) || (!!inThread && !inThread.has(uid));
    emitToUser(uid, "message:new", uid === senderId ? h : { ...h, alert: { muted, tone: p?.tone ?? null, locked: !!p?.locked } });
    // إشعار الهاتف لكل من لا يشاهد التطبيق الآن (مغلق أو في الخلفية حتى لو بقي الاتصال اللحظي قائماً)،
    // ولا شيء لمن يقرأ هذه المحادثة نفسها الآن. من التطبيق مفتوح عنده يرى الرسالة فوراً في القائمة.
    if (uid !== senderId && !(await isForeground(uid)) && !(await isViewing(uid, conversationId))) {
      // المحتوى المحمي لا يظهر في الإشعار
      // «عدم الإزعاج»: تصل الرسالة داخل التطبيق دون إشعار هاتف
      if (!muted && !dnd.has(uid)) await notify({ userId: uid, type: "message", actorId: senderId, entityType: "conversation", entityId: conversationId, data: { preview: p?.locked ? "locked" : prot ? "ephemeral" : kind === "text" ? input.body?.slice(0, 80) : kind, ...(kind === "text" && !p?.locked && !prot ? { textPreview: true } : {}), ...(inThread ? { threadRootId: input.threadRootId } : {}) } });
    }
  }
  return (await hydrateMessages([msg], senderId))[0];
}

/** معرّف المنشور المشارك من meta (أو null إن لم يكن صالحاً) */
function sharedStoryId(meta: unknown) {
  const v = (meta as { storyId?: unknown } | null)?.storyId;
  return typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null;
}
function sharedPostId(meta: unknown) {
  const v = (meta as { postId?: unknown } | null)?.postId;
  return typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null;
}

/**
 * المنشور الذي يُشارك فعلاً: إعادة النشر المجردة تُشارك بأصلها، والمرسل يجب أن يرى المنشور الآن.
 * المستلم الذي لا يحق له رؤيته يرى «غير متاح» عند العرض (لا تُكشف أي تفاصيل).
 */
async function shareablePost(postId: string | null, senderId: string) {
  if (!postId) throw badRequest("invalid_post");
  const [row] = await db.select({ id: schema.posts.id, repostOfId: schema.posts.repostOfId, body: schema.posts.body }).from(schema.posts).where(eq(schema.posts.id, postId));
  const target = row?.repostOfId && !row.body ? row.repostOfId : postId;
  if (!(await postPreviews([target], senderId)).has(target)) throw notFound("post_not_found");
  return target;
}

/** يسجل وصول رسائل هذه المحادثات إلى المستخدم ويبلغ المرسلين (مرة لكل رسالة جديدة فقط) */
export async function markDelivered(uid: string, conversationIds: string[]) {
  if (!conversationIds.length) return;
  const now = new Date();
  const upd = await db.update(CM).set({ lastDeliveredAt: now }).where(and(eq(CM.userId, uid), inArray(CM.conversationId, conversationIds), isNull(CM.leftAt),
    sql`EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = ${CM.conversationId} AND m.sender_id <> ${uid} AND m.created_at > coalesce(${CM.lastDeliveredAt}, 'epoch'))`)).returning({ c: CM.conversationId });
  if (!upd.length || !(await social("social.messaging")).deliveryReceipts) return;
  for (const { c } of upd) for (const m of await activeMemberIds(c)) if (m !== uid) emitToUser(m, "message:delivered", { conversationId: c, userId: uid, at: now });
}

export async function sendDirectMessage(from: string, to: string, input: SendInput) {
  const { conv } = await getOrCreateDirect(from, to);
  return sendMessage(conv.id, from, input);
}

/** من يكتب الآن (المستخدم:المحادثة → آخر إشارة)؛ لإيقاف المؤشر عند الإرسال أو الانقطاع */
const typingNow = new Map<string, number>();
function stopTyping(uid: string, conversationId: string, members: string[]) {
  if (!typingNow.delete(`${uid}:${conversationId}`)) return;
  for (const m of members) if (m !== uid) emitToUser(m, "typing", { conversationId, userId: uid, typing: false });
}
// تنظيف دوري: إشارة لم تتجدد خلال 10 ثوانٍ تُعدّ منتهية (العميل يوقفها بنفسه بعد 6 ثوانٍ)
setInterval(() => { const old = Date.now() - 10_000; for (const [k, v] of typingNow) if (v < old) typingNow.delete(k); }, 30_000).unref();

export default async function messageRoutes(app: FastifyInstance) {
  // مؤشر الكتابة عبر Socket.IO
  onSocket((socket, uid) => {
    socket.on("typing", async (p: { conversationId?: string; typing?: boolean }) => {
      if (!p?.conversationId || !/^[0-9a-f-]{36}$/.test(p.conversationId)) return;
      if (!(await social("social.presence")).typing) return;
      if (!(await memberOf(p.conversationId, uid))) return;
      const [st] = await db.select({ show: schema.userSettings.showTyping }).from(schema.userSettings).where(eq(schema.userSettings.userId, uid));
      if (st?.show === false) return;
      const on = p.typing !== false;
      const key = `${uid}:${p.conversationId}`;
      if (on) typingNow.set(key, Date.now()); else if (!typingNow.delete(key)) return;
      for (const m of await activeMemberIds(p.conversationId)) if (m !== uid) emitToUser(m, "typing", { conversationId: p.conversationId, userId: uid, typing: on });
    });
    // انقطاع الاتصال يوقف مؤشر الكتابة لدى الآخرين فوراً (لا ينتظرون انتهاء المهلة)
    socket.on("disconnect", () => {
      for (const key of [...typingNow.keys()]) {
        if (!key.startsWith(uid + ":")) continue;
        const cid = key.slice(uid.length + 1);
        void activeMemberIds(cid).then((ms) => stopTyping(uid, cid, ms)).catch(() => {});
      }
    });
  });

  // «وصلت»: يرسلها جهاز المستلم فور استلام رسالة (أو فتح قائمة المحادثات)، ولا تُكتب مع كل حرف أو رسالة أكثر من مرة
  onSocket((socket, uid) => {
    socket.on("message:delivered", async (p: { conversationId?: string }) => {
      if (!p?.conversationId || !/^[0-9a-f-]{36}$/.test(p.conversationId)) return;
      await markDelivered(uid, [p.conversationId]).catch(() => {});
    });
  });
  // تغيّر الاتصال: يُبلَّغ شركاء المحادثات الخاصة فقط، وبما يسمح به كل منهم
  onPresence((uid, on) => {
    void (async () => {
      const partners = (await db.execute(sql`SELECT DISTINCT o.user_id AS id FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id AND c.type <> 'group'
        JOIN conversation_members o ON o.conversation_id = m.conversation_id AND o.user_id <> m.user_id AND o.left_at IS NULL
        WHERE m.user_id = ${uid} AND m.left_at IS NULL LIMIT 500`)).rows.map((r) => r.id as string).filter(isOnline);
      for (const pid of partners) {
        const view = (await presenceFor(pid, [uid])).get(uid);
        if (!view || view.online === null) continue;
        emitToUser(pid, "presence", { userId: uid, online: on, lastSeenAt: on ? null : view.lastSeenAt });
      }
    })().catch(() => {});
  });

  app.post("/conversations", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ type: z.enum(["direct", "group"]), userIds: z.array(z.string().uuid()).min(1).max(255), title: z.string().trim().max(80).optional() }), req.body);
    const uid = me(req).id;
    if (b.type === "direct") {
      if (b.userIds.length !== 1) throw badRequest("direct_requires_one_user");
      const { conv } = await getOrCreateDirect(uid, b.userIds[0]);
      return { conversation: conv };
    }
    const others = [...new Set(b.userIds.filter((x) => x !== uid))];
    if (!others.length) throw badRequest("group_requires_members");
    for (const o of others) {
      const p = await canMessage(uid, o);
      if (!p.ok || p.request) throw forbidden("cannot_add_user", o);
    }
    const ttl = await defaultTtl(uid);
    const conv = await db.transaction(async (tx) => {
      const [c] = await tx.insert(CV).values({ type: "group", title: b.title ?? null, createdBy: uid, disappearingSeconds: ttl }).returning();
      await tx.insert(CM).values([{ conversationId: c.id, userId: uid, role: "owner" }, ...others.map((userId) => ({ conversationId: c.id, userId }))]);
      await tx.insert(MS).values({ conversationId: c.id, senderId: uid, kind: "system", body: "group_created" });
      return c;
    });
    for (const o of others) emitToUser(o, "conversation:new", { id: conv.id });
    return { conversation: conv };
  });

  app.get("/conversations", { preHandler: requireAuth }, async (req) => {
    const q = parse(z.object({ filter: z.enum(["inbox", "archived", "requests"]).default("inbox"), limit: z.coerce.number().min(1).max(100).default(50) }), req.query);
    const uid = me(req).id;
    const rows = await db.execute(sql`
      SELECT c.id, c.type, c.title, c.avatar_url AS "avatarUrl", c.theme, c.last_message_at AS "lastMessageAt", c.disappearing_seconds AS "disappearingSeconds",
        cm.pinned, cm.archived, cm.muted_until AS "mutedUntil", cm.is_request AS "isRequest", cm.locked,
        (SELECT count(*)::int FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> ${uid} AND m.deleted_at IS NULL AND m.thread_root_id IS NULL AND m.created_at > coalesce(cm.last_read_at, 'epoch')) AS unread,
        (SELECT json_build_object('id', m.id, 'kind', m.kind, 'body', CASE WHEN m.deleted_at IS NULL AND m.view_limit IS NULL AND m.expire_after_open_sec IS NULL THEN left(m.body, 120) END, 'ephemeral', m.view_limit IS NOT NULL OR m.expire_after_open_sec IS NOT NULL, 'expiresAt', m.expires_at, 'senderId', m.sender_id, 'createdAt', m.created_at, 'deleted', m.deleted_at IS NOT NULL, 'voice', coalesce((m.meta->>'voice')::boolean, false), 'durationMs', (m.meta->>'durationMs')::int, 'live', coalesce((m.meta->>'live')::boolean, false), 'call', CASE WHEN m.kind = 'call' THEN m.meta END)
          FROM messages m WHERE m.conversation_id = c.id AND m.thread_root_id IS NULL AND (m.expires_at IS NULL OR m.expires_at > now()) AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = m.id AND h.user_id = ${uid}) ORDER BY m.created_at DESC LIMIT 1) AS "lastMessage",
        (SELECT json_agg(json_build_object('id', u.id, 'username', u.username, 'displayName', u.display_name, 'avatarUrl', u.avatar_url, 'verifiedType', u.verified_type))
          FROM conversation_members om JOIN users u ON u.id = om.user_id WHERE om.conversation_id = c.id AND om.user_id <> ${uid} AND om.left_at IS NULL) AS members
      FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id
      WHERE cm.user_id = ${uid} AND cm.left_at IS NULL
        AND ${q.filter === "archived" ? sql`cm.archived` : q.filter === "requests" ? sql`cm.is_request AND NOT cm.archived` : sql`NOT cm.archived AND NOT cm.is_request`}
        AND (c.last_message_at IS NOT NULL OR c.created_by = ${uid})
      ORDER BY cm.pinned DESC, c.last_message_at DESC NULLS LAST LIMIT ${q.limit}`);
    const ids = [...new Set(rows.rows.flatMap((r) => ((r.members as Array<{ id: string }>) ?? []).map((m) => m.id)))];
    const pres = await presenceFor(uid, ids);
    // فتح القائمة يعني أن الرسائل وصلت إلى هذا الجهاز
    void markDelivered(uid, rows.rows.filter((r) => Number(r.unread) > 0).map((r) => r.id as string)).catch(() => {});
    // المحادثة المقفلة: لا معاينة لآخر رسالة (يبقى وقتها للترتيب فقط)
    const masked = rows.rows.map((r) => (r.locked && r.lastMessage ? { ...r, lastMessage: { id: (r.lastMessage as { id: string }).id, createdAt: (r.lastMessage as { createdAt: string }).createdAt, kind: "text", body: null, locked: true } } : r));
    return { items: masked.map((r) => ({ ...r, members: ((r.members as Array<{ id: string }>) ?? []).map((m) => ({ ...m, ...(pres.get(m.id) ?? { online: null, lastSeenAt: null }) })) })) };
  });

  app.get("/conversations/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const mine = await requireMember(id, me(req).id);
    const [c] = await db.select().from(CV).where(eq(CV.id, id));
    const members = await db.select({ ...userCard, role: CM.role, lastReadAt: CM.lastReadAt, lastDeliveredAt: CM.lastDeliveredAt }).from(CM).innerJoin(schema.users, eq(schema.users.id, CM.userId)).where(and(eq(CM.conversationId, id), isNull(CM.leftAt)));
    // إيصالات القراءة تحترم إعدادات الخصوصية
    const settings = await db.select({ userId: schema.userSettings.userId, rr: schema.userSettings.readReceipts }).from(schema.userSettings).where(inArray(schema.userSettings.userId, members.map((m) => m.id)));
    // خلفية صورة خاصة: رابط موقّع مؤقت لصاحبها فقط
    let backgroundUrl: string | null = null;
    if (mine.background?.startsWith("media:")) {
      const [bm] = await db.select().from(schema.media).where(eq(schema.media.id, mine.background.slice(6)));
      if (bm?.status === "ready") { const v = mediaView(bm); backgroundUrl = v.urls.lg ?? v.urls.md ?? Object.values(v.urls)[0] ?? null; }
    }
    const pres = await presenceFor(me(req).id, members.map((m) => m.id));
    const cfg = await social("social.messaging");
    // من قيّدني لا أرى متى قرأ رسائلي
    const { restrictedViewerBy } = await import("../lib/safety.js");
    const hidesFromMe = await restrictedViewerBy(me(req).id, members.map((m) => m.id).filter((x) => x !== me(req).id));
    return { conversation: { ...c, directKey: undefined, me: { ...mine, backgroundUrl }, members: members.map((m) => ({ ...m, ...(pres.get(m.id) ?? { online: null, lastSeenAt: null }),
      lastReadAt: !cfg.readReceipts || hidesFromMe.has(m.id) || settings.find((s) => s.userId === m.id)?.rr === false ? null : m.lastReadAt,
      lastDeliveredAt: cfg.deliveryReceipts ? m.lastDeliveredAt : null })) } };
  });

  app.patch("/conversations/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().trim().max(80).nullable(), theme: z.string().max(32), background: z.string().max(300).nullable(), disappearingSeconds: z.union([z.literal(0), z.number().int().min(30).max(7 * 86400)]).nullable() }).partial(), req.body);
    const m = await requireMember(id, me(req).id);
    const [c] = await db.select().from(CV).where(eq(CV.id, id));
    if (c.type === "group" && b.title !== undefined && !["owner", "admin"].includes(m.role)) throw forbidden();
    const patch = { ...b, disappearingSeconds: b.disappearingSeconds === 0 ? null : b.disappearingSeconds };
    const [u] = await db.update(CV).set(patch).where(eq(CV.id, id)).returning();
    const body = b.disappearingSeconds !== undefined ? `disappearing:${patch.disappearingSeconds ?? 0}` : b.theme ? `theme:${b.theme}` : "updated";
    await sendMessage(id, me(req).id, { kind: "system", body });
    return { conversation: { ...u, directKey: undefined } };
  });

  app.patch("/conversations/:id/me", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      archived: z.boolean(), pinned: z.boolean(), mutedUntil: z.string().datetime().nullable(), acceptRequest: z.literal(true),
      // خلفية خاصة بك لهذه المحادثة: معرف جاهز (preset:/color:/gradient:) أو صورة مرفوعة من وسائطك
      background: z.string().max(300).regex(/^(preset|color|gradient|anim):[a-z0-9#,_-]{1,120}$|^media:[0-9a-f-]{36}$/).nullable(),
      tone: z.enum(MESSAGE_TONES).nullable(),
    }).partial(), req.body);
    await requireMember(id, me(req).id);
    if (b.background?.startsWith("media:")) {
      const [m] = await db.select({ o: schema.media.ownerId, k: schema.media.kind }).from(schema.media).where(eq(schema.media.id, b.background.slice(6)));
      if (!m || m.o !== me(req).id || m.k !== "image") throw badRequest("invalid_media");
    }
    const { acceptRequest, mutedUntil, ...rest } = b;
    await db.update(CM).set({ ...rest, ...(mutedUntil !== undefined ? { mutedUntil: mutedUntil ? new Date(mutedUntil) : null } : {}), ...(acceptRequest ? { isRequest: false } : {}) })
      .where(and(eq(CM.conversationId, id), eq(CM.userId, me(req).id)));
    return { ok: true };
  });

  app.post("/conversations/:id/members", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { userIds } = parse(z.object({ userIds: z.array(z.string().uuid()).min(1).max(50) }), req.body);
    const m = await requireMember(id, me(req).id);
    const [c] = await db.select().from(CV).where(eq(CV.id, id));
    if (c.type !== "group") throw badRequest("not_a_group");
    if (!["owner", "admin"].includes(m.role)) throw forbidden();
    for (const u of userIds) {
      const p = await canMessage(me(req).id, u);
      if (!p.ok || p.request) throw forbidden("cannot_add_user", u);
      await db.insert(CM).values({ conversationId: id, userId: u }).onConflictDoUpdate({ target: [CM.conversationId, CM.userId], set: { leftAt: null, joinedAt: new Date() } });
      emitToUser(u, "conversation:new", { id });
    }
    await sendMessage(id, me(req).id, { kind: "system", body: "members_added", meta: { userIds } });
    return { ok: true };
  });
  app.delete("/conversations/:id/members/:userId", { preHandler: requireAuth }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const m = await requireMember(id, me(req).id);
    const [c] = await db.select().from(CV).where(eq(CV.id, id));
    if (c.type !== "group") throw badRequest("not_a_group");
    if (userId !== me(req).id && !["owner", "admin"].includes(m.role)) throw forbidden();
    await db.update(CM).set({ leftAt: new Date() }).where(and(eq(CM.conversationId, id), eq(CM.userId, userId)));
    await db.insert(MS).values({ conversationId: id, senderId: me(req).id, kind: "system", body: userId === me(req).id ? "member_left" : "member_removed", meta: { userId } });
    return { ok: true };
  });
  app.post("/conversations/:id/members/:userId/role", { preHandler: requireAuth }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { role } = parse(z.object({ role: z.enum(["admin", "member"]) }), req.body);
    const m = await requireMember(id, me(req).id);
    if (m.role !== "owner") throw forbidden();
    await db.update(CM).set({ role }).where(and(eq(CM.conversationId, id), eq(CM.userId, userId), isNull(CM.leftAt)));
    return { ok: true };
  });

  app.get("/conversations/:id/messages", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ cursor: z.string().optional(), limit: z.coerce.number().min(1).max(100).default(40), q: z.string().trim().max(100).optional(), pinned: z.enum(["true"]).optional(),
      /** فلترة حسب النوع: صور وفيديو، صوت، ملفات، روابط، مواقع، استطلاعات */
      type: z.enum(["media", "audio", "file", "link", "location", "poll"]).optional() }), req.query);
    const uid = me(req).id;
    const mem = await requireMember(id, uid);
    await assertUnlocked(req, mem, uid, id);
    const c = decodeCursor(q.cursor);
    const [conv] = await db.select({ t: CV.type }).from(CV).where(eq(CV.id, id));
    // أعضاء المجموعة الجدد لا يرون الرسائل السابقة لانضمامهم
    const since = conv.t === "group" ? new Date(mem.joinedAt.getTime() - 1000) : new Date(0);
    const rows = await db.select().from(MS).where(and(eq(MS.conversationId, id), gt(MS.createdAt, since),
      or(isNull(MS.expiresAt), gt(MS.expiresAt, new Date())),
      sql`NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = ${MS.id} AND h.user_id = ${uid})`,
      q.q ? and(isNull(MS.deletedAt), isNull(MS.viewLimit), isNull(MS.expireAfterOpenSec), sql`lower(${MS.body}) LIKE ${"%" + q.q.toLowerCase().replace(/[%_\\]/g, "") + "%"}`) : undefined,
      q.pinned ? sql`${MS.pinnedAt} IS NOT NULL` : undefined,
      // ردود السلاسل تظهر داخل السلسلة فقط، إلا عند البحث أو الفلترة
      q.q || q.type ? undefined : isNull(MS.threadRootId),
      q.type ? and(isNull(MS.deletedAt), isNull(MS.viewLimit), isNull(MS.expireAfterOpenSec),
        q.type === "media" ? inArray(MS.kind, ["image", "video"]) : q.type === "audio" ? eq(MS.kind, "audio") : q.type === "file" ? eq(MS.kind, "file")
          : q.type === "link" ? sql`${MS.body} ~* 'https?://'` : q.type === "location" ? eq(MS.kind, "location") : eq(MS.kind, "poll")) : undefined,
      c ? or(lt(MS.createdAt, c.date), and(eq(MS.createdAt, c.date), lt(MS.id, c.id))) : undefined))
      .orderBy(desc(MS.createdAt), desc(MS.id)).limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];
    if (!c) void markDelivered(uid, [id]).catch(() => {});
    return { items: await hydrateMessages(items, uid), nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null };
  });

  app.post("/conversations/:id/messages", { preHandler: requireVerified, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      kind: z.enum(["text", "image", "video", "audio", "file", "sticker", "gif", "profile_share"]).optional(), body: z.string().max(4000).optional(),
      /** مشاركة حساب: معرّف الحساب */
      userId: z.string().uuid().optional(),
      mediaId: z.string().uuid().optional(), stickerId: z.string().uuid().optional(), replyToId: z.string().uuid().optional(),
      threadRootId: z.string().uuid().optional(),
      clientId: z.string().max(64).optional(), gifUrl: z.string().url().max(500).optional(),
      /** رسالة صوتية: موجة مختصرة (حتى 64 قيمة 0..100) لعرضها دون تحميل الملف */
      waveform: z.array(z.number().int().min(0).max(100)).max(64).optional(),
      /** رسالة محمية: عدد مرات الفتح لكل مستلم، مدة العرض، والانتهاء بعد أول فتح */
      ephemeral: z.object({
        viewLimit: z.number().int().min(1).max(100).nullable().optional(),
        viewSeconds: z.number().int().min(3).max(300).nullable().optional(),
        expireAfterOpenSec: z.number().int().min(10).max(7 * 86400).nullable().optional(),
      }).optional(),
      /** انتهاء الرسالة بعد الإرسال: من 10 ثوانٍ حتى 7 أيام */
      ttlSec: z.number().int().min(10).max(7 * 86400).optional(),
    }), req.body);
    if (b.kind === "gif") {
      if (!b.gifUrl || !/^https:\/\/(media\d?\.giphy\.com|media\.tenor\.com)\//.test(b.gifUrl)) throw badRequest("invalid_gif");
      return { message: await sendMessage(id, me(req).id, { kind: "gif", meta: { gifUrl: b.gifUrl }, clientId: b.clientId, replyToId: b.replyToId, threadRootId: b.threadRootId }) };
    }
    if (b.kind === "profile_share") {
      if (!b.userId || !(await social("social.messaging")).profileShare) throw badRequest("invalid_profile_share");
      return { message: await sendMessage(id, me(req).id, { kind: "profile_share", meta: { userId: b.userId }, clientId: b.clientId, body: b.body, replyToId: b.replyToId }) };
    }
    const { waveform, userId: _u, ...rest } = b; // eslint-disable-line @typescript-eslint/no-unused-vars
    if (waveform) {
      if (b.kind !== "audio" || !b.mediaId) throw badRequest("invalid_voice");
      // الرسالة الصوتية المحمية: الموجة لا تُرسل (قد تكشف شيئاً عن المحتوى)
      return { message: await sendMessage(id, me(req).id, { ...rest, meta: { voice: true, waveform: b.ephemeral ? [] : waveform } }) };
    }
    return { message: await sendMessage(id, me(req).id, rest) };
  });

  app.post("/conversations/:id/read", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    await requireMember(id, uid);
    const now = new Date();
    await db.update(CM).set({ lastReadAt: now }).where(and(eq(CM.conversationId, id), eq(CM.userId, uid)));
    await markDelivered(uid, [id]);
    if (!(await social("social.messaging")).readReceipts) return { ok: true };
    const [s] = await db.select({ rr: schema.userSettings.readReceipts }).from(schema.userSettings).where(eq(schema.userSettings.userId, uid));
    if (s?.rr !== false) for (const m of await activeMemberIds(id)) if (m !== uid) emitToUser(m, "message:read", { conversationId: id, userId: uid, at: now });
    return { ok: true };
  });

  async function ownMessage(id: string, uid: string) {
    const [m] = await db.select().from(MS).where(eq(MS.id, id));
    if (!m) throw notFound();
    await requireMember(m.conversationId, uid);
    return m;
  }
  const broadcast = async (conversationId: string, event: string, data: unknown) => { for (const u of await activeMemberIds(conversationId)) emitToUser(u, event, data); };

  app.patch("/messages/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(4000) }), req.body);
    const m = await ownMessage(id, me(req).id);
    if (m.senderId !== me(req).id || m.kind !== "text" || m.deletedAt || isProtected(m)) throw forbidden();
    if (Date.now() - m.createdAt.getTime() > EDIT_WINDOW_MS) throw badRequest("edit_window_passed");
    const [u] = await db.update(MS).set({ body, editedAt: new Date() }).where(eq(MS.id, id)).returning();
    const [h] = await hydrateMessages([u], me(req).id);
    await broadcast(m.conversationId, "message:updated", { ...h, mine: undefined });
    return { message: h };
  });
  app.delete("/messages/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { for: scope } = parse(z.object({ for: z.enum(["me", "everyone"]).default("me") }), req.query);
    const m = await ownMessage(id, me(req).id);
    if (scope === "me") { await db.insert(schema.messageHides).values({ messageId: id, userId: me(req).id }).onConflictDoNothing(); return { ok: true }; }
    if (m.senderId !== me(req).id) {
      const mem = await memberOf(m.conversationId, me(req).id);
      if (!mem || !["owner", "admin"].includes(mem.role)) throw forbidden();
    }
    // الموقع: تُمسح إحداثياته مع الرسالة، والمشاركة المباشرة تتوقف فوراً
    await db.update(MS).set({ deletedAt: new Date(), body: null, mediaId: null, ...(m.kind === "location" ? { meta: {} } : {}) }).where(eq(MS.id, id));
    if (m.kind === "location") {
      const stopped = await db.update(schema.liveLocations).set({ stoppedAt: new Date(), lat: null, lng: null, accuracy: null, heading: null, destLat: null, destLng: null, destLabel: null, destRadius: null, atDest: null })
        .where(and(eq(schema.liveLocations.messageId, id), isNull(schema.liveLocations.stoppedAt))).returning({ userId: schema.liveLocations.userId });
      if (stopped.length) await broadcast(m.conversationId, "location:stopped", { messageId: id, conversationId: m.conversationId, userId: stopped[0].userId, reason: "stopped" });
    }
    purgeLater([m.mediaId], "message_deleted");
    await broadcast(m.conversationId, "message:deleted", { id, conversationId: m.conversationId });
    return { ok: true };
  });
  app.post("/messages/:id/forward", { preHandler: requireVerified, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { conversationIds } = parse(z.object({ conversationIds: z.array(z.string().uuid()).min(1).max(5) }), req.body);
    const m = await ownMessage(id, me(req).id);
    // المحتوى المحمي والموقع المباشر لا يُعاد توجيههما
    if (m.deletedAt || m.kind === "system" || isProtected(m) || m.kind === "poll" || (m.kind === "location" && (m.meta as { live?: boolean })?.live)) throw badRequest("cannot_forward");
    const out = [];
    for (const c of conversationIds) out.push(await sendMessage(c, me(req).id, { kind: m.kind, body: m.body ?? undefined, mediaId: m.mediaId ?? undefined, stickerId: m.stickerId ?? undefined, forwardedFromId: m.id, meta: m.kind === "gif" || m.kind === "post_share" || m.kind === "location" ? m.meta : (m.meta as { voice?: boolean } | null)?.voice ? { voice: true, waveform: (m.meta as { waveform?: number[] }).waveform ?? [] } : {} }));
    return { messages: out };
  });
  app.post("/messages/:id/react", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { emoji } = parse(z.object({ emoji: z.string().min(1).max(16) }), req.body);
    const m = await ownMessage(id, me(req).id);
    await db.insert(schema.reactions).values({ userId: me(req).id, targetType: "message", targetId: id, type: emoji })
      .onConflictDoUpdate({ target: [schema.reactions.userId, schema.reactions.targetType, schema.reactions.targetId], set: { type: emoji } });
    await broadcast(m.conversationId, "message:reaction", { id, conversationId: m.conversationId, userId: me(req).id, type: emoji });
    return { ok: true };
  });
  app.delete("/messages/:id/react", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const m = await ownMessage(id, me(req).id);
    await db.delete(schema.reactions).where(and(eq(schema.reactions.userId, me(req).id), eq(schema.reactions.targetType, "message"), eq(schema.reactions.targetId, id)));
    await broadcast(m.conversationId, "message:reaction", { id, conversationId: m.conversationId, userId: me(req).id, type: null });
    return { ok: true };
  });
  app.post("/messages/:id/pin", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { pinned } = parse(z.object({ pinned: z.boolean().default(true) }), req.body ?? {});
    const m = await ownMessage(id, me(req).id);
    await db.update(MS).set({ pinnedAt: pinned ? new Date() : null }).where(eq(MS.id, id));
    await broadcast(m.conversationId, "message:pinned", { id, conversationId: m.conversationId, pinned });
    return { ok: true };
  });

  /**
   * فتح رسالة محمية. العدّاد في الخادم ويُحدَّث ذرّياً: طلبان متزامنان لا يفتحان رسالة «مرة واحدة» مرتين.
   * key: مفتاح يولده العميل لكل محاولة فتح؛ إعادة الطلب نفسه خلال دقيقة (شبكة ضعيفة) تعيد المحتوى دون استهلاك مرة أخرى،
   * وأي مفتاح قديم بعد ذلك يُرفض (لا إعادة تشغيل للطلبات).
   */
  app.post("/messages/:id/open", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { key } = parse(z.object({ key: z.string().min(8).max(64) }), req.body);
    const uid = me(req).id;
    const m = await ownMessage(id, uid);
    if (!isProtected(m)) throw badRequest("not_protected");
    const expired = () => new AppError(410, "message_expired");
    if (m.deletedAt || (m.expiresAt && m.expiresAt <= new Date())) throw expired();
    const [hidden] = await db.select({ x: sql`1` }).from(schema.messageHides).where(and(eq(schema.messageHides.messageId, id), eq(schema.messageHides.userId, uid)));
    if (hidden) throw notFound();
    const [conv] = await db.select({ t: CV.type }).from(CV).where(eq(CV.id, m.conversationId));
    if (conv.t === "group") {
      const mem = await memberOf(m.conversationId, uid);
      if (mem && mem.joinedAt.getTime() - 1000 > m.createdAt.getTime()) throw notFound();
    }
    const MV = schema.messageViews;
    let opens = 0;
    if (m.senderId !== uid) {
      const limit = m.viewLimit ?? 32000;
      const ins = (await db.execute(sql`INSERT INTO message_views (message_id, user_id, opens, first_opened_at, last_opened_at, last_open_key)
        VALUES (${id}, ${uid}, 1, now(), now(), ${key})
        ON CONFLICT (message_id, user_id) DO UPDATE SET opens = message_views.opens + 1, last_opened_at = now(), last_open_key = excluded.last_open_key
        WHERE message_views.opens < ${limit} AND message_views.last_open_key IS DISTINCT FROM excluded.last_open_key
        RETURNING opens`)).rows as Array<{ opens: number }>;
      if (ins.length) {
        opens = Number(ins[0].opens);
        const now = Date.now();
        const mk = m.mediaId ? (await db.select({ d: schema.media.durationMs }).from(schema.media).where(eq(schema.media.id, m.mediaId)))[0] : undefined;
        // مهلة العرض قبل حذف المحتوى: مدة العرض أو طول المقطع، ودقيقة احتياط لإكمال التحميل
        const graceSec = Math.max(m.viewSeconds ?? DEFAULT_VIEW_SEC, Math.ceil((mk?.d ?? 0) / 1000)) + 60;
        let until: Date | null = null;
        if (opens === 1 && m.expireAfterOpenSec) until = new Date(now + m.expireAfterOpenSec * 1000);
        if (m.viewLimit != null && opens >= m.viewLimit) {
          // استنفد كل المستلمين مرات الفتح؟ يُحذف المحتوى بعد انتهاء العرض الحالي
          const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM conversation_members cm WHERE cm.conversation_id = ${m.conversationId} AND cm.left_at IS NULL AND cm.user_id <> ${m.senderId}
            AND NOT EXISTS (SELECT 1 FROM message_views v WHERE v.message_id = ${id} AND v.user_id = cm.user_id AND v.opens >= ${m.viewLimit})`)).rows as Array<{ n: number }>;
          if (Number(n) === 0) { const t = new Date(now + graceSec * 1000); until = until && until < t ? until : t; }
        }
        if (until) await db.update(MS).set({ expiresAt: sql`least(coalesce(${MS.expiresAt}, 'infinity'::timestamptz), ${until.toISOString()}::timestamptz)` }).where(eq(MS.id, id));
        await broadcast(m.conversationId, "message:opened", { id, conversationId: m.conversationId, userId: uid, opens, at: new Date() });
      } else {
        // لا صف جديد: إما الطلب نفسه أُعيد (نعيد المحتوى دون استهلاك) أو انتهت مرات الفتح
        const [v] = await db.select().from(MV).where(and(eq(MV.messageId, id), eq(MV.userId, uid)));
        if (!v || v.lastOpenKey !== key || Date.now() - v.lastOpenedAt.getTime() > 60_000) throw new AppError(410, "view_limit_reached");
        opens = v.opens;
      }
    }
    const [fresh] = await db.select().from(MS).where(eq(MS.id, id));
    const mk = fresh.mediaId ? (await db.select().from(schema.media).where(eq(schema.media.id, fresh.mediaId)))[0] : undefined;
    return {
      id, opens, remaining: m.senderId === uid || m.viewLimit == null ? null : Math.max(0, m.viewLimit - opens),
      viewSeconds: m.viewSeconds ?? DEFAULT_VIEW_SEC, expiresAt: fresh.expiresAt,
      content: {
        kind: m.kind, body: fresh.body,
        media: mk ? mediaView(mk, { ttlSec: PROTECTED_URL_TTL, noStore: true }) : null,
        meta: (fresh.meta as { voice?: boolean })?.voice ? { voice: true, durationMs: (fresh.meta as { durationMs?: number }).durationMs ?? mk?.durationMs ?? 0 } : {},
      },
    };
  });

  /** أبلغ جهاز المستلم عن تصوير الشاشة أثناء عرض رسالة محمية (حيث يدعم النظام الكشف): يُبلَّغ المرسل مرة واحدة */
  app.post("/messages/:id/screenshot", { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const m = await ownMessage(id, uid);
    if (!isProtected(m) || m.senderId === uid) return { ok: true };
    const [seen] = await db.select({ x: sql`1` }).from(MS).where(and(eq(MS.conversationId, m.conversationId), eq(MS.kind, "system"), eq(MS.body, "screenshot"), eq(MS.senderId, uid), sql`${MS.meta}->>'messageId' = ${id}`));
    if (seen) return { ok: true };
    const [note] = await db.insert(MS).values({ conversationId: m.conversationId, senderId: uid, kind: "system", body: "screenshot", meta: { messageId: id, userId: uid } }).returning();
    for (const u of await activeMemberIds(m.conversationId)) emitToUser(u, "message:new", (await hydrateMessages([note], u))[0]);
    return { ok: true };
  });

  /** رسالة يراها المستخدم الآن (عضو نشط، غير محذوفة ولا منتهية ولا مخفية عنه، وليست قبل انضمامه للمجموعة) */
  async function visibleMessage(messageId: string, uid: string) {
    const [m] = await db.select().from(MS).where(eq(MS.id, messageId));
    if (!m) throw notFound("message_not_found");
    const mem = await requireMember(m.conversationId, uid);
    const [conv] = await db.select({ t: CV.type }).from(CV).where(eq(CV.id, m.conversationId));
    const [hidden] = await db.execute(sql`SELECT 1 FROM message_hides WHERE message_id = ${m.id} AND user_id = ${uid}`).then((r) => r.rows);
    if (hidden || (m.expiresAt && m.expiresAt <= new Date()) || (conv.t === "group" && m.createdAt.getTime() < mem.joinedAt.getTime() - 1000)) throw notFound("message_not_found");
    return { m, mem, groupSince: conv.t === "group" ? new Date(mem.joinedAt.getTime() - 1000) : new Date(0) };
  }

  // السلسلة: الرسالة الأصلية وردودها من الأقدم إلى الأحدث
  app.get("/messages/:id/thread", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ cursor: z.string().optional(), limit: z.coerce.number().min(1).max(100).default(50) }), req.query);
    const uid = me(req).id;
    const { m, mem, groupSince } = await visibleMessage(id, uid);
    await assertUnlocked(req, mem, uid, m.conversationId);
    if (m.threadRootId) throw badRequest("invalid_thread");
    const c = decodeCursor(q.cursor);
    const rows = await db.select().from(MS).where(and(eq(MS.threadRootId, id), gt(MS.createdAt, groupSince),
      or(isNull(MS.expiresAt), gt(MS.expiresAt, new Date())),
      sql`NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = ${MS.id} AND h.user_id = ${uid})`,
      c ? or(gt(MS.createdAt, c.date), and(eq(MS.createdAt, c.date), gt(MS.id, c.id))) : undefined))
      .orderBy(MS.createdAt, MS.id).limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];
    const [root] = await hydrateMessages([m], uid);
    return { root, items: await hydrateMessages(items, uid), nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null };
  });

  // حفظ رسالة (إشارة مرجعية خاصة): لا تُحفظ الرسائل المحمية
  app.post("/messages/:id/bookmark", { preHandler: requireAuth, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const { m } = await visibleMessage(id, uid);
    if (m.deletedAt || isProtected(m) || m.kind === "system") throw badRequest("cannot_bookmark");
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM message_bookmarks WHERE user_id = ${uid}`)).rows as Array<{ n: number }>;
    if (n >= 1000) throw badRequest("too_many_bookmarks");
    await db.insert(schema.messageBookmarks).values({ userId: uid, messageId: id }).onConflictDoNothing();
    return { ok: true, bookmarked: true };
  });
  app.delete("/messages/:id/bookmark", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.messageBookmarks).where(and(eq(schema.messageBookmarks.userId, me(req).id), eq(schema.messageBookmarks.messageId, id)));
    return { ok: true, bookmarked: false };
  });
  // الرسائل المحفوظة: ما زال المستخدم يراها فقط (غادر المحادثة أو حُذفت الرسالة = لا تظهر)
  app.get("/me/saved-messages", { preHandler: requireAuth }, async (req) => {
    const q = parse(z.object({ cursor: z.string().optional(), limit: z.coerce.number().min(1).max(100).default(30) }), req.query);
    const uid = me(req).id;
    const c = decodeCursor(q.cursor);
    const MB = schema.messageBookmarks;
    const rows = await db.select({ m: MS, at: MB.createdAt, title: CV.title, type: CV.type, locked: CM.locked }).from(MB)
      .innerJoin(MS, eq(MS.id, MB.messageId)).innerJoin(CV, eq(CV.id, MS.conversationId))
      .innerJoin(CM, and(eq(CM.conversationId, MS.conversationId), eq(CM.userId, uid), isNull(CM.leftAt)))
      .where(and(eq(MB.userId, uid), isNull(MS.deletedAt), isNull(MS.viewLimit), isNull(MS.expireAfterOpenSec), or(isNull(MS.expiresAt), gt(MS.expiresAt, new Date())),
        sql`NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = ${MS.id} AND h.user_id = ${uid})`,
        sql`(${CV.type} <> 'group' OR ${MS.createdAt} >= ${CM.joinedAt} - interval '1 second')`,
        c ? or(lt(MB.createdAt, c.date), and(eq(MB.createdAt, c.date), lt(MB.messageId, c.id))) : undefined))
      .orderBy(desc(MB.createdAt), desc(MB.messageId)).limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const hyd = await hydrateMessages(page.map((r) => r.m), uid);
    const last = page[page.length - 1];
    return {
      // رسالة محفوظة من محادثة مقفلة: تظهر كعنصر مقفل بلا محتوى حتى تُفتح المحادثة
      items: page.map((r, i) => ({ ...(r.locked ? { id: hyd[i].id, conversationId: hyd[i].conversationId, createdAt: hyd[i].createdAt, sender: hyd[i].sender, kind: "text", body: null, media: null, locked: true } : hyd[i]), savedAt: r.at, conversation: { id: r.m.conversationId, type: r.type, title: r.title } })),
      nextCursor: rows.length > q.limit && last ? encodeCursor(last.at, last.m.id) : null,
    };
  });

  app.get("/messages/search", { preHandler: requireAuth }, async (req) => {
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(100) }), req.query);
    const uid = me(req).id;
    const rows = await db.select().from(MS).where(and(isNull(MS.deletedAt), isNull(MS.viewLimit), isNull(MS.expireAfterOpenSec),
      sql`${MS.conversationId} IN (SELECT conversation_id FROM conversation_members WHERE user_id = ${uid} AND left_at IS NULL AND NOT locked)`,
      sql`lower(${MS.body}) LIKE ${"%" + q.toLowerCase().replace(/[%_\\]/g, "") + "%"}`,
      or(isNull(MS.expiresAt), gt(MS.expiresAt, new Date())),
      sql`NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.message_id = ${MS.id} AND h.user_id = ${uid})`)).orderBy(desc(MS.createdAt)).limit(50);
    return { items: await hydrateMessages(rows, uid) };
  });
}
