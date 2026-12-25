import { useEffect, useSyncExternalStore } from "react";
import { getSocket } from "./realtime";

/**
 * مخزن حالات الصور الشخصية (متصل، قصة، مباشر) المشترك لكل الصفحة.
 * كل صورة تُسجّل اهتمامها بمعرّف المستخدم (بعدّاد مراجع)، والمخزن يرسل قائمة واحدة مجمّعة عبر اتصال Socket الوحيد
 * (avatars:watch) بعد مهلة قصيرة، ويستقبل التحديثات مجمّعة (avatars:update). لا اشتراك منفصل لكل صورة.
 * الخادم هو المرجع: بعد إعادة الاتصال تُرسل القائمة من جديد فتعود لقطة كاملة.
 */
export type AvatarLive = { kind: "video" | "audio"; id: string; role: "host" | "speaker" };
export type AvatarStatus = { userId: string; online: boolean | null; story: { total: number; unseen: number } | null; live: AvatarLive | null };

const statuses = new Map<string, AvatarStatus>();
const interest = new Map<string, number>();
const listeners = new Map<string, Set<() => void>>();
const storyListeners = new Set<(s: AvatarStatus, prev: AvatarStatus | undefined) => void>();
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let bound: ReturnType<typeof getSocket> = null;
let lastSent = "";

function apply(items: AvatarStatus[]) {
  for (const s of items) {
    if (!s?.userId) continue;
    const prev = statuses.get(s.userId);
    if (prev && JSON.stringify(prev) === JSON.stringify(s)) continue;
    statuses.set(s.userId, s);
    for (const l of listeners.get(s.userId) ?? []) l();
    if (JSON.stringify(prev?.story ?? null) !== JSON.stringify(s.story)) for (const l of storyListeners) l(s, prev);
  }
}

function bind() {
  const s = getSocket();
  if (!s || s === bound) return s;
  bound = s;
  s.on("avatars:update", (p: { items: AvatarStatus[] }) => apply(p?.items ?? []));
  // بعد انقطاع الشبكة: لقطة كاملة من الخادم
  s.on("connect", () => { lastSent = ""; schedule(0); });
  return s;
}

function send() {
  syncTimer = null;
  const s = bind();
  if (!s?.connected) return;
  const ids = [...interest.keys()].sort();
  const key = ids.join(",");
  if (key === lastSent) return;
  lastSent = key;
  s.emit("avatars:watch", { ids }, (r: { items: AvatarStatus[] }) => apply(r?.items ?? []));
}
function schedule(ms = 80) {
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(send, ms);
}

function retain(id: string) {
  const n = interest.get(id) ?? 0;
  interest.set(id, n + 1);
  if (!n) schedule();
}
function release(id: string) {
  const n = (interest.get(id) ?? 1) - 1;
  if (n > 0) { interest.set(id, n); return; }
  interest.delete(id);
  // نبقي آخر حالة معروفة (تظهر فوراً إن عادت الصورة) ونصغّر قائمة المتابعة بعد مهلة أطول
  schedule(1500);
}

/** حالة مستخدم واحد. undefined حتى تصل أول إجابة من الخادم */
export function useAvatarStatus(userId: string | null | undefined): AvatarStatus | undefined {
  useEffect(() => {
    if (!userId) return;
    retain(userId);
    return () => release(userId);
  }, [userId]);
  return useSyncExternalStore(
    (cb) => {
      if (!userId) return () => {};
      const set = listeners.get(userId) ?? new Set();
      set.add(cb); listeners.set(userId, set);
      return () => { set.delete(cb); if (!set.size) listeners.delete(userId); };
    },
    () => (userId ? statuses.get(userId) : undefined),
    () => undefined,
  );
}

/** يُبلَّغ عند تغيّر قصص أي مستخدم معروض (لإعادة تحميل شريط القصص فور نشر قصة جديدة) */
export function onStoryStatusChange(cb: (s: AvatarStatus, prev: AvatarStatus | undefined) => void) {
  storyListeners.add(cb);
  return () => { storyListeners.delete(cb); };
}

export const peekAvatarStatus = (userId: string) => statuses.get(userId);
