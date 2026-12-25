/**
 * محرك مشاركة الموقع المباشر في المتصفح.
 * - يعمل فقط والصفحة ظاهرة (يتوقف مؤقتاً عند إخفائها): لا تتبّع في الخلفية.
 * - يرسل تحديثاً كل 10 ثوانٍ على الأقل أو عند التحرك 20 متراً، والخادم يرفض ما هو أسرع من ثانيتين.
 * - يتذكر المشاركات التي بدأت من هذا المتصفح فقط ليستأنفها بعد إعادة التحميل.
 */
import { api } from "./api";
import { distanceM } from "./geo";

const KEY = "whsto.liveShares";
type Rec = { id: string; expiresAt: number };
const watchers = new Map<string, { watch: number | null; last: { lat: number; lng: number; at: number } | null; timer: number }>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const onLiveSharesChange = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

function load(): Rec[] {
  try { return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as Rec[]).filter((r) => r.expiresAt > Date.now()); } catch { return []; }
}
function save(list: Rec[]) { localStorage.setItem(KEY, JSON.stringify(list)); }
export const isSharingHere = (id: string) => watchers.has(id);
export const activeHere = () => [...watchers.keys()];

export function getPosition(): Promise<GeolocationPosition> {
  return new Promise((res, rej) => {
    if (!("geolocation" in navigator)) return rej(Object.assign(new Error("unavailable"), { code: 2 }));
    navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  });
}

function watch(id: string) {
  const w = watchers.get(id);
  if (!w || w.watch != null || document.hidden) return;
  w.watch = navigator.geolocation.watchPosition((p) => {
    const cur = { lat: p.coords.latitude, lng: p.coords.longitude, at: Date.now() };
    const prev = w.last;
    if (prev && cur.at - prev.at < 10_000 && distanceM(prev.lat, prev.lng, cur.lat, cur.lng) < 20) return;
    w.last = cur;
    api(`/locations/${id}/update`, { body: { lat: cur.lat, lng: cur.lng, accuracy: Math.round(p.coords.accuracy), ...(p.coords.heading != null && !Number.isNaN(p.coords.heading) ? { heading: p.coords.heading } : {}) } })
      .catch((e: { status?: number }) => { if (e?.status === 410 || e?.status === 403 || e?.status === 404) stopLocal(id); });
  }, () => { /* خطأ مؤقت: نكمل عند التحديث التالي */ }, { enableHighAccuracy: true, maximumAge: 5000 });
}
function unwatch(id: string) {
  const w = watchers.get(id);
  if (w?.watch != null) { navigator.geolocation.clearWatch(w.watch); w.watch = null; }
}

/** بدء متابعة مشاركة (بعد إنشائها على الخادم) */
export function startLocal(id: string, expiresAt: string | number) {
  const exp = new Date(expiresAt).getTime();
  if (exp <= Date.now() || watchers.has(id)) return;
  const timer = window.setTimeout(() => stopLocal(id), exp - Date.now());
  watchers.set(id, { watch: null, last: null, timer });
  save([...load().filter((r) => r.id !== id), { id, expiresAt: exp }]);
  watch(id);
  emit();
}
/** إيقاف المتابعة محلياً فقط (الخادم أنهى المشاركة أو انتهت مدتها) */
export function stopLocal(id: string) {
  const w = watchers.get(id);
  if (!w) return;
  unwatch(id); clearTimeout(w.timer);
  watchers.delete(id);
  save(load().filter((r) => r.id !== id));
  emit();
}
/** إيقاف المشاركة لدى الجميع */
export async function stopShare(id: string) {
  stopLocal(id);
  await api(`/locations/${id}/stop`, { method: "POST" }).catch(() => {});
}
/** استئناف المشاركات التي بدأت من هذا المتصفح (إن كانت ما تزال نشطة على الخادم) */
export function resumeLocal(active: Array<{ id: string; expiresAt: string }>) {
  const mine = new Set(load().map((r) => r.id));
  for (const a of active) if (mine.has(a.id)) startLocal(a.id, a.expiresAt);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    for (const id of watchers.keys()) (document.hidden ? unwatch : watch)(id);
  });
}
