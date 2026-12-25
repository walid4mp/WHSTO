/**
 * نغمات WHSTO على الموقع: رنين المكالمات، نغمة انتظار المتصل، تنبيه الرسائل، ونغمات حالة المكالمة.
 * الملفات أصلية مُركّبة (tools/sounds/synth.py) ومخدومة من /sounds. التفضيلات من /me/settings.
 */
import { api } from "./api";
import { pub } from "./base";

export const RINGTONES = ["whsto", "classic", "chime", "pulse", "silent"] as const;
export const MESSAGE_TONES = ["pop", "ding", "bubble", "none"] as const;
export type Ringtone = (typeof RINGTONES)[number];
export type MessageTone = (typeof MESSAGE_TONES)[number];
export type TonePrefs = { ringtone: Ringtone; messageTone: MessageTone; vibrate: boolean };

let prefs: TonePrefs = { ringtone: "whsto", messageTone: "pop", vibrate: true };
let loaded: Promise<void> | null = null;

/** يحمّل تفضيلات الأصوات مرة واحدة بعد تسجيل الدخول */
export function loadTonePrefs(force = false) {
  if (!loaded || force) {
    loaded = api<{ settings: Partial<TonePrefs> }>("/me/settings").then((r) => {
      prefs = { ...prefs, ...pick(r.settings) };
    }, () => { loaded = null; });
  }
  return loaded;
}
function pick(s: Partial<TonePrefs>): Partial<TonePrefs> {
  const out: Partial<TonePrefs> = {};
  if (s.ringtone && (RINGTONES as readonly string[]).includes(s.ringtone)) out.ringtone = s.ringtone;
  if (s.messageTone && (MESSAGE_TONES as readonly string[]).includes(s.messageTone)) out.messageTone = s.messageTone;
  if (typeof s.vibrate === "boolean") out.vibrate = s.vibrate;
  return out;
}
export function setTonePrefs(p: Partial<TonePrefs>) { prefs = { ...prefs, ...pick(p) }; }
export function tonePrefs() { return prefs; }

type Handle = { stop: () => void };
const none: Handle = { stop: () => {} };

/** يشغّل ملف نغمة؛ loop للتكرار حتى الإيقاف. المتصفح قد يمنع الصوت قبل أي تفاعل: نتجاهل ذلك بهدوء */
export function playSound(name: string, opts: { loop?: boolean; volume?: number } = {}): Handle {
  if (typeof Audio === "undefined") return none;
  const a = new Audio(pub(`/sounds/${name}.mp3`));
  a.loop = !!opts.loop;
  a.volume = opts.volume ?? 0.9;
  a.play().catch(() => {});
  return { stop: () => { a.pause(); a.currentTime = 0; a.src = ""; } };
}

function vibrate(pattern: number | number[]) {
  if (prefs.vibrate && typeof navigator !== "undefined" && "vibrate" in navigator) { try { navigator.vibrate(pattern); } catch { /* غير مدعوم */ } }
}

/** رنين مكالمة واردة بالنغمة المختارة (مع اهتزاز متكرر إن كان مفعّلاً) */
export function startRingtone(name: Ringtone = prefs.ringtone): Handle {
  vibrate([600, 400, 600]);
  const iv = setInterval(() => vibrate([600, 400, 600]), 3000);
  const h = name === "silent" ? none : playSound(`ring-${name}`, { loop: true });
  return { stop: () => { clearInterval(iv); h.stop(); if (typeof navigator !== "undefined" && "vibrate" in navigator) try { navigator.vibrate(0); } catch { /* */ } } };
}
/** نغمة انتظار المتصل أثناء الرنين عند الطرف الآخر */
export const startRingback = () => playSound("call-ringback", { loop: true, volume: 0.6 });
export const playCallTone = (k: "end" | "busy" | "connect") => playSound(`call-${k}`, { volume: 0.7 });

/** تنبيه رسالة واردة: نغمة المحادثة الخاصة إن وُجدت، وإلا النغمة العامة */
export function playMessageTone(tone?: MessageTone | null) {
  const t = tone ?? prefs.messageTone;
  if (t === "none") return;
  vibrate(80);
  playSound(`msg-${t}`, { volume: 0.7 });
}

/** أصوات الألعاب (وضع قطعة، سحب، نرد، خطوة، أسر، وصول): قابلة للكتم من الطاولة، والاختيار محفوظ في المتصفح */
export type GameSound = "tile" | "draw" | "dice" | "step" | "capture" | "home";
const GM = "whsto.gameMuted";
export const gameSoundMuted = () => { try { return localStorage.getItem(GM) === "1"; } catch { return false; } };
export function setGameSoundMuted(m: boolean) { try { localStorage.setItem(GM, m ? "1" : "0"); } catch { /* تخزين معطل */ } }
export function playGameSound(k: GameSound) {
  if (gameSoundMuted()) return;
  playSound(`game-${k}`, { volume: k === "step" ? 0.55 : 0.8 });
}
