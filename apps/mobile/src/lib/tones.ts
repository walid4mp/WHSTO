/**
 * نغمات WHSTO في التطبيق: رنين المكالمات، نغمة انتظار المتصل، تنبيه الرسائل، ونغمات حالة المكالمة.
 * الملفات نفسها المستخدمة في الموقع (أصلية، مولدة بـ tools/sounds/synth.py) ومضمنة في التطبيق.
 * التفضيلات من /me/settings وتتبع المستخدم على كل أجهزته.
 */
import { Platform, Vibration } from "react-native";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { api } from "./api";
import { store } from "./storage";
import { customTone, loadCustomTones } from "./customTones";

export const RINGTONES = ["whsto", "classic", "chime", "pulse", "silent"] as const;
export const MESSAGE_TONES = ["pop", "ding", "bubble", "none"] as const;
export const NOTIFICATION_TONES = ["glass", "bell", "spark", "none"] as const;
export type Ringtone = (typeof RINGTONES)[number];
export type MessageTone = (typeof MESSAGE_TONES)[number];
export type NotificationTone = (typeof NOTIFICATION_TONES)[number];
export type TonePrefs = { ringtone: Ringtone; messageTone: MessageTone; notificationTone: NotificationTone; vibrate: boolean };

/* eslint-disable @typescript-eslint/no-require-imports */
const FILES: Record<string, number> = {
  "ring-whsto": require("../../assets/sounds/ring-whsto.mp3"),
  "ring-classic": require("../../assets/sounds/ring-classic.mp3"),
  "ring-chime": require("../../assets/sounds/ring-chime.mp3"),
  "ring-pulse": require("../../assets/sounds/ring-pulse.mp3"),
  "msg-pop": require("../../assets/sounds/msg-pop.mp3"),
  "msg-ding": require("../../assets/sounds/msg-ding.mp3"),
  "msg-bubble": require("../../assets/sounds/msg-bubble.mp3"),
  "notif-glass": require("../../assets/sounds/notif-glass.mp3"),
  "notif-bell": require("../../assets/sounds/notif-bell.mp3"),
  "notif-spark": require("../../assets/sounds/notif-spark.mp3"),
  "call-ringback": require("../../assets/sounds/call-ringback.mp3"),
  "call-end": require("../../assets/sounds/call-end.mp3"),
  "call-busy": require("../../assets/sounds/call-busy.mp3"),
  "call-connect": require("../../assets/sounds/call-connect.mp3"),
  "game-tile": require("../../assets/sounds/game-tile.mp3"),
  "game-draw": require("../../assets/sounds/game-draw.mp3"),
  "game-dice": require("../../assets/sounds/game-dice.mp3"),
  "game-step": require("../../assets/sounds/game-step.mp3"),
  "game-capture": require("../../assets/sounds/game-capture.mp3"),
  "game-home": require("../../assets/sounds/game-home.mp3"),
};
/* eslint-enable @typescript-eslint/no-require-imports */

let prefs: TonePrefs = { ringtone: "whsto", messageTone: "pop", notificationTone: "glass", vibrate: true };
let loaded: Promise<void> | null = null;

export function loadTonePrefs(force = false) {
  if (!loaded || force) {
    void loadCustomTones();
    loaded = api<{ settings: Partial<TonePrefs> }>("/me/settings").then((r) => { prefs = { ...prefs, ...pick(r.settings) }; }, () => { loaded = null; });
  }
  return loaded;
}
function pick(s: Partial<TonePrefs>): Partial<TonePrefs> {
  const out: Partial<TonePrefs> = {};
  if (s.ringtone && (RINGTONES as readonly string[]).includes(s.ringtone)) out.ringtone = s.ringtone;
  if (s.messageTone && (MESSAGE_TONES as readonly string[]).includes(s.messageTone)) out.messageTone = s.messageTone;
  if (s.notificationTone && (NOTIFICATION_TONES as readonly string[]).includes(s.notificationTone)) out.notificationTone = s.notificationTone;
  if (typeof s.vibrate === "boolean") out.vibrate = s.vibrate;
  return out;
}
export function setTonePrefs(p: Partial<TonePrefs>) { prefs = { ...prefs, ...pick(p) }; }
export function tonePrefs() { return prefs; }

type Handle = { stop: () => void };
const none: Handle = { stop: () => {} };
let modeSet = false;

/** يشغّل نغمة مضمنة؛ loop للتكرار حتى الإيقاف. الأخطاء (جهاز بلا صوت مثلاً) لا تكسر الواجهة */
export function playSound(name: string, opts: { loop?: boolean; volume?: number } = {}): Handle {
  const src = FILES[name];
  if (!src) return none;
  return playSource(src, opts);
}
/** يشغّل ملفاً محلياً على الجهاز (نغمة مخصصة اختارها المستخدم) */
export const playUri = (uri: string, opts: { loop?: boolean; volume?: number } = {}): Handle => playSource({ uri }, opts);
function playSource(src: number | { uri: string }, opts: { loop?: boolean; volume?: number }): Handle {
  let p: AudioPlayer | null = null;
  try {
    // النغمات تُسمع حتى في وضع الصامت على iOS (كالرنين)، ولا توقف موسيقى المستخدم للتنبيهات القصيرة
    if (!modeSet) { modeSet = true; setAudioModeAsync({ playsInSilentMode: true }).catch(() => {}); }
    p = createAudioPlayer(src);
    p.loop = !!opts.loop;
    p.volume = opts.volume ?? 0.9;
    p.play();
    if (!opts.loop) {
      const sub = p.addListener("playbackStatusUpdate", (s) => { if (s.didJustFinish) { sub.remove(); try { p?.remove(); } catch { /* */ } p = null; } });
    }
  } catch { return none; }
  return { stop: () => { try { p?.pause(); p?.remove(); } catch { /* أُزيل مسبقاً */ } p = null; } };
}

const vib = (pattern: number | number[], repeat = false) => { if (prefs.vibrate && Platform.OS !== "web") Vibration.vibrate(pattern as number[], repeat); };

/** رنين مكالمة واردة بالنغمة المختارة، مع اهتزاز متكرر إن كان مفعلاً */
export function startRingtone(name: Ringtone = prefs.ringtone): Handle {
  vib([0, 900, 1400], true);
  const c = customTone("ring");
  const h = name === "silent" ? none : c ? playUri(c.uri, { loop: true }) : playSound(`ring-${name}`, { loop: true });
  return { stop: () => { Vibration.cancel(); h.stop(); } };
}
export const startRingback = () => playSound("call-ringback", { loop: true, volume: 0.6 });
export const playCallTone = (k: "end" | "busy" | "connect") => playSound(`call-${k}`, { volume: 0.7 });

/** تنبيه رسالة واردة: نغمة المحادثة الخاصة إن وُجدت، وإلا النغمة العامة */
export function playMessageTone(tone?: MessageTone | null) {
  // نغمة المحادثة الخاصة تتقدم على النغمة المخصصة من الجهاز، وهذه على النغمة العامة
  const c = !tone ? customTone("msg") : null;
  if (c) { vib(60); playUri(c.uri, { volume: 0.7 }); return; }
  const t = tone ?? prefs.messageTone;
  if (t === "none") return;
  vib(60);
  playSound(`msg-${t}`, { volume: 0.7 });
}

/** تنبيه إشعار عام (إعجاب، تعليق، متابعة...) بنغمة مستقلة عن الرسائل والمكالمات */
export function playNotificationTone(tone: NotificationTone = prefs.notificationTone) {
  if (tone === "none") return;
  vib(30);
  playSound(`notif-${tone}`, { volume: 0.6 });
}

/** أصوات الألعاب (وضع قطعة، سحب، نرد، خطوة، أسر، وصول): قابلة للكتم من الطاولة، والاختيار محفوظ على الجهاز */
export type GameSound = "tile" | "draw" | "dice" | "step" | "capture" | "home";
let gameMuted = false;
void store.get("whsto.gameMuted").then((v) => { gameMuted = v === "1"; }, () => {});
export const gameSoundMuted = () => gameMuted;
export function setGameSoundMuted(m: boolean) { gameMuted = m; void store.set("whsto.gameMuted", m ? "1" : "0").catch(() => {}); }
export function playGameSound(k: GameSound) {
  if (gameMuted) return;
  if (k === "capture" || k === "home") vib(k === "capture" ? 40 : [0, 30, 60, 30]);
  playSound(`game-${k}`, { volume: k === "step" ? 0.55 : 0.8 });
}
