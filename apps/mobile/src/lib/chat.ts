/** أدوات المحادثات المشتركة (مطابقة لـ apps/web/src/lib/chat.ts) */
export type ConvMember = { id: string; displayName: string; username: string; avatarUrl: string | null; online?: boolean; verifiedType?: string | null };
export type LastMsg = { body: string | null; kind?: string; deleted?: boolean; voice?: boolean; durationMs?: number | null; senderId?: string; ephemeral?: boolean; expiresAt?: string | null; live?: boolean };
export type Conv = { id: string; type: string; title: string | null; avatarUrl: string | null; members: ConvMember[]; lastMessage: LastMsg | null; lastMessageAt: string | null; unread: number; pinned?: boolean; archived?: boolean; mutedUntil?: string | null; isRequest?: boolean; locked?: boolean };
export const isMuted = (c: { mutedUntil?: string | null }) => !!c.mutedUntil && new Date(c.mutedUntil).getTime() > Date.now();
export const convName = (c: { title: string | null; members: { displayName: string }[] }) => c.title || c.members.map((m) => m.displayName).join("، ") || "—";

/** نص آخر رسالة في قائمة المحادثات: النص إن وُجد، وإلا وصف نوعها (صورة، رسالة صوتية، منشور مُشارك…) */
export function lastPreview(lm: LastMsg | null | undefined, t: (k: string) => string): string {
  if (!lm) return "";
  if (lm.deleted) return t("messages.deleted");
  // رسالة انتهت مدتها منذ آخر تحديث للقائمة: لا يبقى نصها ظاهراً
  if (lm.expiresAt && new Date(lm.expiresAt).getTime() <= Date.now()) return "";
  if ((lm as { locked?: boolean }).locked) return t("messages.preview.locked");
  if (lm.ephemeral) return t("messages.preview.ephemeral");
  // رسائل النظام: وصف مترجم بدل الرمز الداخلي
  if (lm.kind === "system") {
    const b = lm.body ?? "";
    if (b === "screenshot") return t("messages.preview.screenshot");
    if (b === "loc_arrived" || b === "loc_left") return t("messages.preview.locAlert");
    if (b === "group_created") return t("chat.groupCreated");
    return "";
  }
  if (lm.kind === "location") return t(lm.live ? "messages.preview.liveLocation" : "messages.preview.location");
  if (lm.voice) { const s = Math.round((lm.durationMs ?? 0) / 1000); return `🎤 ${t("chat.voice")} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
  const label = lm.kind ? t(`messages.preview.${lm.kind}`) : "";
  const known = !!lm.kind && label !== `messages.preview.${lm.kind}`;
  if (lm.body) return (lm.kind === "post_share" || lm.kind === "story_share" || lm.kind === "story_reply" || lm.kind === "poll") && known ? `${label}: ${lm.body}` : lm.body;
  return known ? label : "📎";
}
