import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { emitToUser } from "./realtime.js";

/** أنواع الإشعارات وفئات تفضيلاتها */
export const NOTIF_CATEGORY: Record<string, string> = {
  message: "messages", friend_request: "friends", friend_accept: "friends", follow: "followers", follow_request: "followers",
  like: "likes", comment: "comments", reply: "comments", mention: "mentions", story_reply: "stories", story_reaction: "stories",
  live_started: "live", gift_received: "gifts", competition: "competitions", reward: "rewards", verification: "verification",
  recharge: "recharge", promotion: "promotions", campaign: "advertising", security: "security", announcement: "announcements",
  relationship: "friends", call_missed: "messages", room_invite: "live", game_invite: "other",
  live_guest_invite: "live", live_invite: "live", live_battle: "live",
};

export async function notify(n: { userId: string; type: string; actorId?: string | null; entityType?: string; entityId?: string; data?: Record<string, unknown> }) {
  if (n.actorId && n.actorId === n.userId) return;
  const [s] = await db.select({ prefs: schema.userSettings.notificationPrefs }).from(schema.userSettings).where(eq(schema.userSettings.userId, n.userId));
  const cat = NOTIF_CATEGORY[n.type] ?? "other";
  if (s?.prefs?.[cat] === false && cat !== "security") return;
  const [row] = await db.insert(schema.notifications).values({
    userId: n.userId, type: n.type, actorId: n.actorId ?? null, entityType: n.entityType, entityId: n.entityId, data: n.data ?? {},
  }).returning();
  emitToUser(n.userId, "notification", row);
  // الإشعارات الفورية للهاتف (FCM/APNs) تُرسل عبر lib/push.ts عند تهيئة المفاتيح
  const { sendPush } = await import("./push.js");
  sendPush(n.userId, row).catch(() => {});
  return row;
}
