/**
 * مدير تشغيل موحّد لكل مقاطع الفيديو في التطبيق:
 * - مشغّل واحد فقط يعمل في أي لحظة؛ بدء أي مقطع يوقف ما سواه (والصوت معه).
 * - إيقاف كل شيء عند انتقال التطبيق إلى الخلفية أو قفل الهاتف أو وصول مكالمة أو فتح الكاميرا.
 * - تفضيل كتم الصوت محفوظ بين الشاشات والجلسات، ولا يُلغى الكتم إلا بنقرة من المستخدم.
 */
import { createContext, useContext, useEffect, useState } from "react";
import { AppState } from "react-native";
import type { VideoPlayer } from "expo-video";
import { store } from "./storage";

const players = new Map<string, VideoPlayer>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

let seq = 0;
/** أسباب الإيقاف المؤقت الجارية: background | call | camera ... (التشغيل التلقائي معطّل ما دام أحدها قائماً) */
const holds = new Set<string>();

const safePause = (p: VideoPlayer) => { try { p.pause(); } catch { /* مشغّل محرَّر */ } };

/** يسجّل مشغّلاً لدى المدير؛ يعيد دالة إلغاء التسجيل */
export function registerPlayer(player: VideoPlayer): () => void {
  const id = `p${++seq}`;
  players.set(id, player);
  const sub = player.addListener("playingChange", ({ isPlaying }) => { if (isPlaying) claim(id); });
  return () => { sub.remove(); players.delete(id); };
}

/** يجعل المشغّل المعطى هو الوحيد العامل */
function claim(id: string) {
  for (const [k, p] of players) if (k !== id) safePause(p);
}

export function pauseAllVideos() { for (const p of players.values()) safePause(p); }

/** إيقاف مؤقت لسبب ما (مكالمة، كاميرا، الخلفية): يوقف كل ما يعمل الآن، ويمنع التشغيل التلقائي في الخلاصة حتى يُرفع */
export function holdPlayback(reason: string) { holds.add(reason); pauseAllVideos(); emit(); }
export function releasePlayback(reason: string) { if (holds.delete(reason)) emit(); }
export const playbackHeld = () => holds.size > 0;
export function usePlaybackHeld() {
  const [held, setHeld] = useState(playbackHeld());
  useEffect(() => { const f = () => setHeld(playbackHeld()); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  return held;
}

/** يُبقي التشغيل موقوفاً ما دامت الشاشة المستدعية معروضة (الكاميرا، التسجيل) */
export function useHoldPlayback(reason: string, on = true) {
  useEffect(() => { if (!on) return; holdPlayback(reason); return () => releasePlayback(reason); }, [reason, on]);
}

AppState.addEventListener("change", (s) => { if (s === "active") releasePlayback("background"); else holdPlayback("background"); });

// ── الكتم: افتراضياً مكتوم، ويحفظ اختيار المستخدم ──
const MUTE_KEY = "whsto.videoMuted";
let muted = true;
const muteSubs = new Set<(m: boolean) => void>();
void store.get(MUTE_KEY).then((v) => { if (v === "0") { muted = false; muteSubs.forEach((f) => f(muted)); } }).catch(() => {});
export function setVideoMuted(v: boolean) { muted = v; muteSubs.forEach((f) => f(v)); void store.set(MUTE_KEY, v ? "1" : "0").catch(() => {}); }
export function useVideoMuted(): [boolean, (v: boolean) => void] {
  const [m, setM] = useState(muted);
  useEffect(() => { muteSubs.add(setM); setM(muted); return () => { muteSubs.delete(setM); }; }, []);
  return [m, setVideoMuted];
}

// ── الخلاصة: المقطع النشط (منشور:وسيط) يحدده التمرير؛ غيره يُعرض كصورة غلاف بلا مشغّل ──
export type FeedPlay = { active: string | null; setActive: (key: string | null) => void };
export const FeedPlayCtx = createContext<FeedPlay | null>(null);
/** معرّف المنشور الذي يحتوي الوسائط (تضعه الخلاصة حول كل بطاقة) */
export const PostSlotCtx = createContext<string | null>(null);
export const useFeedPlay = () => useContext(FeedPlayCtx);
export const usePostSlot = () => useContext(PostSlotCtx);
