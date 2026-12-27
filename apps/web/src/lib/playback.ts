/**
 * مدير تشغيل موحّد للموقع: كل وسيط مُعلَّم بـ data-media يخضع لقاعدة "واحد فقط يعمل".
 * - بدء تشغيل أي منها يوقف البقية (والصوت معها).
 * - مغادرة الصفحة أو إخفاء التبويب أو وصول مكالمة: يتوقف كل شيء.
 * - الكتم محفوظ بين الصفحات (افتراضياً مكتوم)، ولا يُلغى إلا بنقرة من المستخدم.
 * وسائط المكالمات والبث المباشر لا تحمل data-media فلا تُمس.
 */
import { useEffect, useState } from "react";

const managed = () => Array.from(document.querySelectorAll<HTMLMediaElement>("video[data-media], audio[data-media]"));

export function pauseAllMedia(except?: Element | null) {
  for (const el of managed()) if (el !== except && !el.paused) el.pause();
}

let installed = false;
export function installPlayback() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  // "play" لا ينتشر صعوداً، لذا يُلتقط في مرحلة الالتقاط
  document.addEventListener("play", (e) => { const t = e.target as Element; if (t instanceof HTMLMediaElement && t.hasAttribute("data-media")) pauseAllMedia(t); }, true);
  document.addEventListener("visibilitychange", () => { if (document.hidden) { pauseAllMedia(); setHeld("hidden", true); } else setHeld("hidden", false); });
}

// إيقاف مؤقت عام (مكالمة، تبويب مخفي): يمنع التشغيل التلقائي حتى يُرفع
const holds = new Set<string>();
const subs = new Set<() => void>();
export function setHeld(reason: string, on: boolean) {
  const had = holds.has(reason);
  if (on) { holds.add(reason); pauseAllMedia(); } else holds.delete(reason);
  if (had !== on) subs.forEach((f) => f());
}
export function usePlaybackHeld() {
  const [h, setH] = useState(holds.size > 0);
  useEffect(() => { const f = () => setH(holds.size > 0); subs.add(f); return () => { subs.delete(f); }; }, []);
  return h;
}

// الكتم
const KEY = "whsto.videoMuted";
let muted = (() => { try { return localStorage.getItem(KEY) !== "0"; } catch { return true; } })();
const muteSubs = new Set<(m: boolean) => void>();
export function setVideoMuted(v: boolean) { muted = v; try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* وضع خاص */ } muteSubs.forEach((f) => f(v)); }
export function useVideoMuted(): [boolean, (v: boolean) => void] {
  const [m, setM] = useState(muted);
  useEffect(() => { muteSubs.add(setM); setM(muted); return () => { muteSubs.delete(setM); }; }, []);
  return [m, setVideoMuted];
}
