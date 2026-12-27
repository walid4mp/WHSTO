import { and, eq, gt, isNull, sql as sqlTag } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { emitToUser } from "./realtime.js";

/** أنواع الإشعارات وفئات تفضيلاتها */
export const NOTIF_CATEGORY: Record<string, string> = {
  message: "messages", friend_request: "friends", friend_accept: "friends", follow: "followers", follow_request: "followers",
  like: "likes", comment_like: "likes", repost: "likes", comment: "comments", reply: "comments", mention: "mentions", story_reply: "stories", story_reaction: "stories",
  perk_granted: "rewards", perk_revoked: "rewards",
  friend_suggestion: "suggestions", contact_joined: "suggestions", country_request: "account", creator_application: "account", username_change: "account",
  live_started: "live", gift_received: "gifts", competition: "competitions", reward: "rewards", verification: "verification", support_reply: "security",
  recharge: "recharge", plan_sub: "account", wallet_dispute: "recharge", promotion: "promotions", campaign: "advertising", security: "security", announcement: "announcements",
  moderation: "security", moderation_appeal: "security", report_update: "security",
  relationship: "friends", call_missed: "messages", profile_visit: "visits", room_invite: "live", game_invite: "other",
  live_guest_invite: "live", live_invite: "live", live_battle: "live",
  game_result: "games", game_streak: "games", game_comeback: "games", level_up: "games", game_turn_soon: "games", game_join_accepted: "games",
  game_match_started: "games", game_player_back: "games", game_room_invite: "games", game_room_request: "games", game_partner_request: "games", game_room_owner: "games",
};

/** تبويبات صفحة الإشعارات: كل تبويب يجمع فئات التفضيلات المتقاربة */
export const NOTIF_TABS: Record<string, string[]> = {
  follows: ["followers", "friends", "visits"],
  interactions: ["likes", "comments", "mentions", "stories", "gifts"],
  messages: ["messages"],
  suggestions: ["suggestions"],
};
export const typesOfTab = (tab: string) => Object.entries(NOTIF_CATEGORY).filter(([, c]) => NOTIF_TABS[tab]?.includes(c)).map(([k]) => k);

const DEDUPE_TYPES = new Set(["like", "comment_like", "repost", "follow", "follow_request", "friend_request", "friend_accept", "story_reaction", "relationship", "mention", "friend_suggestion", "contact_joined"]);

export async function notify(n: { userId: string; type: string; actorId?: string | null; entityType?: string; entityId?: string; data?: Record<string, unknown> }) {
  if (n.actorId && n.actorId === n.userId) return;
  // من قيّده المستلم لا تصله منه إشعارات (التقييد لا يُخطر الطرف الآخر)
  if (n.actorId) {
    const { isRestrictedBy } = await import("./safety.js");
    if (await isRestrictedBy(n.userId, n.actorId)) return;
  }
  const [s] = await db.select({ prefs: schema.userSettings.notificationPrefs }).from(schema.userSettings).where(eq(schema.userSettings.userId, n.userId));
  const cat = NOTIF_CATEGORY[n.type] ?? "other";
  if (s?.prefs?.[cat] === false && cat !== "security") return;
  // منع التكرار: أفعال قابلة للتراجع والإعادة (إعجاب ثم إلغاء ثم إعجاب، متابعة...) لا تُشعر مرتين خلال 10 دقائق
  if (n.actorId && DEDUPE_TYPES.has(n.type)) {
    const N = schema.notifications;
    const [dup] = await db.select({ id: N.id }).from(N).where(and(eq(N.userId, n.userId), eq(N.type, n.type), eq(N.actorId, n.actorId),
      n.entityId ? eq(N.entityId, n.entityId) : isNull(N.entityId), gt(N.createdAt, new Date(Date.now() - 10 * 60_000)),
      // إشارة/تفاعل في تعليقين مختلفين ليسا تكراراً
      sqlTag`coalesce(${N.data}->>'commentId', '') = ${String(n.data?.commentId ?? "")}`)).limit(1);
    if (dup) return;
  }
  const [row] = await db.insert(schema.notifications).values({
    userId: n.userId, type: n.type, actorId: n.actorId ?? null, entityType: n.entityType, entityId: n.entityId, data: n.data ?? {},
  }).returning();
  emitToUser(n.userId, "notification", row);
  // العدّاد على كل أجهزة المستخدم المفتوحة
  void unreadCount(n.userId).then((count) => emitToUser(n.userId, "notification:count", { count })).catch(() => {});
  // الإشعارات الفورية للهاتف (FCM/APNs) تُرسل عبر lib/push.ts عند تهيئة المفاتيح
  const { sendPush } = await import("./push.js");
  sendPush(n.userId, row).catch(() => {});
  return row;
}

export async function unreadCount(userId: string) {
  const { sql } = await import("drizzle-orm");
  const N = schema.notifications;
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(N).where(and(eq(N.userId, userId), isNull(N.readAt)));
  return r.n;
}
