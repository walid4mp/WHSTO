/**
 * فتح القصة أو البث من أي صورة شخصية. الصورة في components/ui لا تستورد العارض مباشرة (يعتمد العارض على ui)،
 * فتمرّر الطلب إلى مضيف واحد مركّب داخل التخطيط (AvatarOpenHost).
 */
export type AvatarOpenRequest = { kind: "story"; userId: string } | { kind: "live"; path: string };
let host: ((r: AvatarOpenRequest) => void) | null = null;
export function setAvatarOpenHost(h: typeof host) { host = h; return () => { if (host === h) host = null; }; }
export function hasAvatarOpenHost() { return !!host; }
export function requestAvatarOpen(r: AvatarOpenRequest) { if (!host) return false; host(r); return true; }
