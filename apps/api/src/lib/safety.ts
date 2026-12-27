import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { forbidden, notFound } from "./errors.js";

/**
 * أدوات الأمان المشتركة: التقييد بين المستخدمين، لقطة المحتوى المبلَّغ عنه، أولوية البلاغ، والتقييد الإداري للحساب.
 * كل القرارات تُتخذ في الخادم؛ الواجهات تعرض النتيجة فقط.
 */

/** هل قيّد owner الحسابَ actor؟ (التقييد باتجاه واحد ولا يُخطر الطرف المقيَّد) */
export async function isRestrictedBy(owner: string, actor: string) {
  if (owner === actor) return false;
  const [r] = await db.select({ x: sql`1` }).from(schema.restricts).where(and(eq(schema.restricts.userId, owner), eq(schema.restricts.restrictedId, actor))).limit(1);
  return !!r;
}
/** من بين ids: من قيّدوا المشاهد viewer (لإخفاء حالتهم عنه) */
export async function restrictedViewerBy(viewer: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await db.select({ id: schema.restricts.userId }).from(schema.restricts).where(and(inArray(schema.restricts.userId, ids), eq(schema.restricts.restrictedId, viewer)));
  return new Set(rows.map((r) => r.id));
}

/** أسباب البلاغ وأولويتها الأساسية */
export const REPORT_REASONS = ["spam", "harassment", "threat", "hate", "violence", "nudity", "inappropriate", "self_harm", "misinformation", "scam", "impersonation", "minor_safety", "ip_violation", "other"] as const;
const URGENT = new Set(["minor_safety", "self_harm", "threat", "violence"]);
const IMPORTANT = new Set(["harassment", "hate", "scam", "impersonation", "nudity"]);
export const basePriority = (reason: string) => (URGENT.has(reason) ? 3 : IMPORTANT.has(reason) ? 2 : 1);

export const REPORT_TARGETS = ["user", "post", "reel", "comment", "message", "story", "live", "community", "conversation", "ad", "channel_message", "game_room", "game_message"] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

/**
 * يتحقق أن المبلِّغ يستطيع رؤية الهدف، ويأخذ لقطة صغيرة منه (نص ومعرّفات الوسائط وصاحبه).
 * الرسائل: يجب أن يكون المبلّغ عضواً في المحادثة، وتؤخذ الرسالة المبلَّغ عنها وحدها (سياسة الخصوصية).
 */
export async function snapshotTarget(type: ReportTarget, id: string, reporter: string, aspect?: string): Promise<{ ownerId: string | null; snapshot: Record<string, unknown> }> {
  const S = schema;
  if (type === "user") {
    const [u] = await db.select({ id: S.users.id, username: S.users.username, displayName: S.users.displayName, avatarUrl: S.users.avatarUrl, bio: S.users.bio }).from(S.users).where(eq(S.users.id, id));
    if (!u) throw notFound();
    return { ownerId: u.id, snapshot: { kind: "user", aspect: aspect ?? "profile", username: u.username, displayName: u.displayName, avatarUrl: u.avatarUrl, bio: u.bio?.slice(0, 500) ?? "" } };
  }
  if (type === "post" || type === "reel") {
    const { canViewPostSql } = await import("./social.js");
    const [p] = await db.select({ id: S.posts.id, authorId: S.posts.authorId, body: S.posts.body, type: S.posts.type }).from(S.posts).where(and(eq(S.posts.id, id), isNull(S.posts.deletedAt), canViewPostSql(reporter)));
    if (!p) throw notFound();
    const media = await db.select({ id: S.postMedia.mediaId }).from(S.postMedia).where(eq(S.postMedia.postId, id)).orderBy(S.postMedia.position).limit(4);
    return { ownerId: p.authorId, snapshot: { kind: p.type === "reel" ? "reel" : "post", text: p.body.slice(0, 1000), mediaIds: media.map((m) => m.id) } };
  }
  if (type === "comment") {
    const [c] = await db.select({ authorId: S.comments.authorId, body: S.comments.body, postId: S.comments.postId }).from(S.comments).where(and(eq(S.comments.id, id), isNull(S.comments.deletedAt)));
    if (!c) throw notFound();
    return { ownerId: c.authorId, snapshot: { kind: "comment", text: c.body, postId: c.postId } };
  }
  if (type === "story") {
    const [s] = await db.select({ authorId: S.stories.authorId, text: S.stories.text, mediaId: S.stories.mediaId }).from(S.stories).where(eq(S.stories.id, id));
    if (!s) throw notFound();
    return { ownerId: s.authorId, snapshot: { kind: "story", text: s.text ?? "", mediaIds: s.mediaId ? [s.mediaId] : [] } };
  }
  if (type === "message") {
    const [m] = await db.select({ senderId: S.messages.senderId, body: S.messages.body, conversationId: S.messages.conversationId, mediaId: S.messages.mediaId }).from(S.messages).where(eq(S.messages.id, id));
    if (!m) throw notFound();
    const [mem] = await db.select({ x: sql`1` }).from(S.conversationMembers).where(and(eq(S.conversationMembers.conversationId, m.conversationId), eq(S.conversationMembers.userId, reporter)));
    if (!mem) throw notFound();
    return { ownerId: m.senderId, snapshot: { kind: "message", text: m.body ?? "", conversationId: m.conversationId, mediaIds: m.mediaId ? [m.mediaId] : [] } };
  }
  if (type === "conversation") {
    const [c] = await db.select({ title: S.conversations.title, createdBy: S.conversations.createdBy, type: S.conversations.type, avatarUrl: S.conversations.avatarUrl }).from(S.conversations).where(eq(S.conversations.id, id));
    if (!c) throw notFound();
    const [mem] = await db.select({ x: sql`1` }).from(S.conversationMembers).where(and(eq(S.conversationMembers.conversationId, id), eq(S.conversationMembers.userId, reporter)));
    if (!mem) throw notFound();
    return { ownerId: c.createdBy, snapshot: { kind: "group", title: c.title ?? "", avatarUrl: c.avatarUrl } };
  }
  if (type === "community") {
    const [c] = await db.select({ ownerId: S.communities.ownerId, name: S.communities.name, description: S.communities.description }).from(S.communities).where(eq(S.communities.id, id));
    if (!c) throw notFound();
    return { ownerId: c.ownerId, snapshot: { kind: "community", title: c.name, text: c.description.slice(0, 500) } };
  }
  if (type === "live") {
    const [l] = await db.select({ hostId: S.liveStreams.hostId, title: S.liveStreams.title }).from(S.liveStreams).where(eq(S.liveStreams.id, id));
    if (!l) throw notFound();
    return { ownerId: l.hostId, snapshot: { kind: "live", title: l.title } };
  }
  if (type === "channel_message") {
    const [m] = await db.select({ authorId: S.channelMessages.authorId, body: S.channelMessages.body, mediaId: S.channelMessages.mediaId }).from(S.channelMessages).where(eq(S.channelMessages.id, id));
    if (!m) throw notFound();
    return { ownerId: m.authorId, snapshot: { kind: "channel_message", text: m.body ?? "", mediaIds: m.mediaId ? [m.mediaId] : [] } };
  }
  if (type === "game_room") {
    const [r] = await db.select({ ownerId: S.gameRooms.ownerId, code: S.gameRooms.code }).from(S.gameRooms).where(eq(S.gameRooms.id, id));
    if (!r) throw notFound();
    return { ownerId: r.ownerId, snapshot: { kind: "game_room", title: r.code } };
  }
  if (type === "game_message") {
    const [m] = await db.select({ userId: S.gameRoomMessages.userId, body: S.gameRoomMessages.body }).from(S.gameRoomMessages).where(eq(S.gameRoomMessages.id, id));
    if (!m) throw notFound();
    return { ownerId: m.userId, snapshot: { kind: "game_message", text: m.body ?? "" } };
  }
  // إعلان: صاحب الحملة
  const [c] = await db.select({ id: S.campaigns.id }).from(S.campaigns).where(eq(S.campaigns.id, id)).catch(() => []);
  return { ownerId: null, snapshot: { kind: type, exists: !!c } };
}

/** تقييد إداري فعّال للحساب؟ يمنع النشر والتعليق وبدء محادثات جديدة والبث */
export async function assertNotLimited(userId: string) {
  const [u] = await db.select({ until: schema.users.limitedUntil }).from(schema.users).where(eq(schema.users.id, userId));
  if (u?.until && u.until.getTime() > Date.now()) throw forbidden("account_limited");
}

/** preHandler بعد requireVerified: يرفض الحساب المقيَّد إدارياً بـ account_limited */
export async function notLimited(req: { user?: { id: string } }) {
  if (req.user) await assertNotLimited(req.user.id);
}
