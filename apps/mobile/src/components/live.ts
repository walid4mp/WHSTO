/** أنواع البث المباشر المشتركة بين قائمة البثوث وشاشة المشاهدة */
export type LiveHost = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
export type LiveT = { id: string; title: string; status: string; hostId: string; host: LiveHost; viewers: number; likeCount: number; allowGifts: boolean; announcement: string | null; myRole?: string | null; isPrivate: boolean; featured?: boolean; pinnedComment?: LivePinned | null };
export type LivePinned = { id: string; body: string; user: { id: string; username: string; displayName: string } };
export type LiveComment = { id: string; body: string; createdAt: string; user: LiveHost; role?: string; highlight?: boolean };
export type LiveViewer = LiveHost & { role: string };
