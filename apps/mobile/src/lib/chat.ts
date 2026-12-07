/** أدوات المحادثات المشتركة */
export type Conv = { id: string; type: string; title: string | null; avatarUrl: string | null; members: { id: string; displayName: string; username: string; avatarUrl: string | null; online?: boolean }[]; lastMessage: { body: string | null } | null; lastMessageAt: string | null; unread: number };
export const convName = (c: { title: string | null; members: { displayName: string }[] }) => c.title || c.members.map((m) => m.displayName).join("، ") || "—";
