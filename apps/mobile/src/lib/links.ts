import type { Href } from "expo-router";

export type NotifLike = { type: string; entityType?: string | null; entityId?: string | null; actor?: { username: string } | null };
const FOLLOW_TYPES = ["follow", "follow_request", "friend_request", "friend_accept", "friend_suggestion", "contact_joined", "profile_visit"];

/** وجهة الإشعار داخل التطبيق (نفس منطق صفحة الإشعارات في الويب) — تُستخدم للقائمة ولنقر إشعار الهاتف */
export function notificationHref(n: NotifLike): Href | null {
  const id = n.entityId;
  if (["gift_received", "recharge", "payout", "wallet_dispute"].includes(n.type)) return "/wallet";
  if (n.type === "plan_sub") return { pathname: "/subscriptions", params: { tab: "mine" } };
  if (n.type === "moderation" || n.type === "moderation_appeal") return "/account-status";
  if (n.type === "report_update") return "/safety";
  if (n.entityType === "relationship") return "/love";
  if (n.entityType === "campaign") return "/ads";
  if (n.actor && FOLLOW_TYPES.includes(n.type)) return `/u/${n.actor.username}`;
  if (!id) return null;
  switch (n.entityType) {
    case "post": return `/post/${id}`;
    case "conversation": return `/chat/${id}`;
    case "game_session": return `/games/${id}`;
    case "game_room": return `/games/rooms/${id}`;
    case "voice_room": return `/rooms/${id}`;
    case "call": return `/call/${id}`;
    case "live": return `/live/${id}`;
    case "community": return `/c/${id}`;
    default: return null;
  }
}
