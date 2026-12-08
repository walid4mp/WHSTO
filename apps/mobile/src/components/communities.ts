/** أنواع المجتمعات المشتركة بين شاشات التطبيق (نفس بيانات صفحات /communities و/c/:id في الويب) */
export type Community = { id: string; name: string; slug: string; description?: string | null; iconUrl: string | null; isPrivate: boolean; memberCount: number };
export type ChannelType = "text" | "voice" | "video" | "stage" | "announcement";
export type Channel = { id: string; name: string; type: ChannelType; topic: string | null; category: string | null; voice: string[] };
export type CommunityDetail = { community: Community; channels?: Channel[]; membership: { status: string | null; isOwner?: boolean; permissions?: string[] } | null };
export type ChannelMsg = { id: string; body: string | null; createdAt: string; author: { id: string; username: string; displayName: string; avatarUrl: string | null } };
export const channelIcon = (t: ChannelType) => (t === "text" ? "hash" : t === "announcement" ? "megaphone" : t === "video" ? "video" : t === "stage" ? "live" : "mic");
export const isVoiceChannel = (t: ChannelType) => t === "voice" || t === "video" || t === "stage";
