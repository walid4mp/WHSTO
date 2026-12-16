/** أدوات المحادثات المشتركة */
export type Conv = { id: string; type: string; title: string | null; avatarUrl: string | null; members: { id: string; displayName: string; username: string; avatarUrl: string | null; online?: boolean }[]; lastMessage: { body: string | null; kind?: string } | null; lastMessageAt: string | null; unread: number };
export const convName = (c: { title: string | null; members: { displayName: string }[] }) => c.title || c.members.map((m) => m.displayName).join("، ") || "—";

/** نص آخر رسالة في قائمة المحادثات: النص إن وُجد، وإلا وصف نوعها (صورة، منشور مُشارك…) */
export function lastPreview(lm: { body: string | null; kind?: string } | null | undefined, t: (k: string) => string): string {
  if (!lm) return "";
  const label = lm.kind ? t(`messages.preview.${lm.kind}`) : "";
  const known = !!lm.kind && label !== `messages.preview.${lm.kind}`;
  if (lm.body) return (lm.kind === "post_share" || lm.kind === "story_share" || lm.kind === "story_reply") && known ? `${label}: ${lm.body}` : lm.body;
  return known ? label : "📎";
}
