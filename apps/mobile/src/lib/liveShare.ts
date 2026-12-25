/**
 * محرك مشاركة الموقع المباشر في التطبيق.
 * - إذن «أثناء الاستخدام» فقط، ولا تتبّع في الخلفية: يتوقف المراقب عند خروج التطبيق للخلفية ويعود عند فتحه.
 * - يرسل تحديثاً كل 10 ثوانٍ على الأقل أو عند التحرك 20 متراً، والخادم يرفض ما هو أسرع من ثانيتين.
 * - يتذكر المشاركات التي بدأت من هذا الجهاز ليستأنفها بعد إعادة فتح التطبيق.
 */
import { AppState, type AppStateStatus } from "react-native";
import * as Location from "expo-location";
import { api } from "./api";
import { distanceM } from "./geo";
import { store } from "./storage";

const KEY = "whsto.liveShares";
type Rec = { id: string; expiresAt: number };
type W = { sub: Location.LocationSubscription | null; last: { lat: number; lng: number; at: number } | null; timer: ReturnType<typeof setTimeout> };
const watchers = new Map<string, W>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const onLiveSharesChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const isSharingHere = (id: string) => watchers.has(id);
export const activeHere = () => [...watchers.keys()];
let appState: AppStateStatus = (AppState.currentState as AppStateStatus | null) ?? "active";

async function load(): Promise<Rec[]> {
  try { return (JSON.parse((await store.get(KEY)) ?? "[]") as Rec[]).filter((r) => r.expiresAt > Date.now()); } catch { return []; }
}
const save = (list: Rec[]) => store.set(KEY, JSON.stringify(list)).catch(() => {});

/** طلب الإذن (أثناء الاستخدام فقط) ثم الموقع الحالي */
export async function getPosition(): Promise<{ lat: number; lng: number; accuracy: number }> {
  const p = await Location.requestForegroundPermissionsAsync();
  if (p.status !== "granted") throw Object.assign(new Error("denied"), { code: 1 });
  try {
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? 0 };
  } catch { throw Object.assign(new Error("unavailable"), { code: 2 }); }
}

async function watch(id: string) {
  const w = watchers.get(id);
  if (!w || w.sub || appState !== "active") return;
  const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 10_000, distanceInterval: 10 }, (p) => {
    const cur = { lat: p.coords.latitude, lng: p.coords.longitude, at: Date.now() };
    const prev = w.last;
    if (prev && cur.at - prev.at < 10_000 && distanceM(prev.lat, prev.lng, cur.lat, cur.lng) < 20) return;
    w.last = cur;
    api(`/locations/${id}/update`, { body: { lat: cur.lat, lng: cur.lng, accuracy: Math.round(p.coords.accuracy ?? 0), ...(p.coords.heading != null && p.coords.heading >= 0 ? { heading: p.coords.heading } : {}) } })
      .catch((e: { status?: number }) => { if (e?.status === 410 || e?.status === 403 || e?.status === 404) void stopLocal(id); });
  }).catch(() => null);
  // أُوقفت المشاركة أثناء انتظار المراقب
  if (!watchers.has(id) || appState !== "active") { sub?.remove(); return; }
  w.sub = sub;
}
function unwatch(id: string) {
  const w = watchers.get(id);
  if (w?.sub) { w.sub.remove(); w.sub = null; }
}

export async function startLocal(id: string, expiresAt: string | number) {
  const exp = new Date(expiresAt).getTime();
  if (exp <= Date.now() || watchers.has(id)) return;
  watchers.set(id, { sub: null, last: null, timer: setTimeout(() => void stopLocal(id), exp - Date.now()) });
  await save([...(await load()).filter((r) => r.id !== id), { id, expiresAt: exp }]);
  void watch(id);
  emit();
}
export async function stopLocal(id: string) {
  const w = watchers.get(id);
  if (!w) return;
  unwatch(id); clearTimeout(w.timer);
  watchers.delete(id);
  await save((await load()).filter((r) => r.id !== id));
  emit();
}
export async function stopShare(id: string) {
  await stopLocal(id);
  await api(`/locations/${id}/stop`, { method: "POST" }).catch(() => {});
}
/** استئناف المشاركات التي بدأت من هذا الجهاز (إن ما زالت نشطة ومع وجود الإذن) */
export async function resumeLocal(active: Array<{ id: string; expiresAt: string }>) {
  const mine = new Set((await load()).map((r) => r.id));
  const todo = active.filter((a) => mine.has(a.id) && !watchers.has(a.id));
  if (!todo.length) return;
  const perm = await Location.getForegroundPermissionsAsync().catch(() => null);
  if (perm?.status !== "granted") return;
  for (const a of todo) await startLocal(a.id, a.expiresAt);
}

AppState.addEventListener("change", (s) => {
  appState = s;
  for (const id of watchers.keys()) { if (s === "active") void watch(id); else unwatch(id); }
});
