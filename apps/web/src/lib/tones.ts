/**
 * نغمات WHSTO على الموقع: رنين المكالمات، نغمة انتظار المتصل، تنبيه الرسائل، ونغمات حالة المكالمة.
 * الملفات أصلية مُركّبة (tools/sounds/synth.py) ومخدومة من /sounds. التفضيلات من /me/settings.
 */
import { api } from "./api";
import { pub } from "./base";

export const RINGTONES = ["whsto", "classic", "chime", "pulse", "silent"] as const;
export const MESSAGE_TONES = ["pop", "ding", "bubble", "none"] as const;
export const NOTIFICATION_TONES = ["glass", "bell", "spark", "none"] as const;
export type Ringtone = (typeof RINGTONES)[number];
export type MessageTone = (typeof MESSAGE_TONES)[number];
export type NotificationTone = (typeof NOTIFICATION_TONES)[number];
export type TonePrefs = { ringtone: Ringtone; messageTone: MessageTone; notificationTone: NotificationTone; vibrate: boolean };

let prefs: TonePrefs = { ringtone: "whsto", messageTone: "pop", notificationTone: "glass", vibrate: true };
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
  if (s.notificationTone && (NOTIFICATION_TONES as readonly string[]).includes(s.notificationTone)) out.notificationTone = s.notificationTone;
  if (typeof s.vibrate === "boolean") out.vibrate = s.vibrate;
  return out;
}
export function setTonePrefs(p: Partial<TonePrefs>) { prefs = { ...prefs, ...pick(p) }; }
export function tonePrefs() { return prefs; }

type Handle = { stop: () => void };
const none: Handle = { stop: () => {} };

/** يشغّل ملف نغمة؛ loop للتكرار حتى الإيقاف. المتصفح قد يمنع الصوت قبل أي تفاعل: نتجاهل ذلك بهدوء */
export function playSound(name: string, opts: { loop?: boolean; volume?: number } = {}): Handle {
  return playUrl(pub(`/sounds/${name}.mp3`), opts);
}
function playUrl(url: string, opts: { loop?: boolean; volume?: number } = {}): Handle {
  if (typeof Audio === "undefined") return none;
  const a = new Audio(url);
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
  const custom = customUrls.ring;
  const h = name === "silent" ? none : custom ? playUrl(custom, { loop: true }) : playSound(`ring-${name}`, { loop: true });
  return { stop: () => { clearInterval(iv); h.stop(); if (typeof navigator !== "undefined" && "vibrate" in navigator) try { navigator.vibrate(0); } catch { /* */ } } };
}
/** نغمة انتظار المتصل أثناء الرنين عند الطرف الآخر */
export const startRingback = () => playSound("call-ringback", { loop: true, volume: 0.6 });
export const playCallTone = (k: "end" | "busy" | "connect") => playSound(`call-${k}`, { volume: 0.7 });

/** تنبيه رسالة واردة: نغمة المحادثة الخاصة إن وُجدت، وإلا النغمة العامة */
export function playMessageTone(tone?: MessageTone | null) {
  // نغمة المحادثة الخاصة تتقدم على النغمة المخصصة من الجهاز، وهذه على النغمة العامة
  if (!tone && customUrls.msg) { vibrate(80); playUrl(customUrls.msg, { volume: 0.7 }); return; }
  const t = tone ?? prefs.messageTone;
  if (t === "none") return;
  vibrate(80);
  playSound(`msg-${t}`, { volume: 0.7 });
}

/** تنبيه إشعار عام (إعجاب، تعليق، متابعة...) بنغمة مستقلة عن الرسائل والمكالمات */
export function playNotificationTone(tone: NotificationTone = prefs.notificationTone) {
  if (tone === "none") return;
  vibrate(40);
  playSound(`notif-${tone}`, { volume: 0.6 });
}

/**
 * نغمة مخصصة من ملف على جهاز المستخدم: تُحفظ في المتصفح فقط (IndexedDB) ولا تُرفع إلى الخادم.
 * تُستعمل للرنين أو للرسائل، ويمكن حذفها في أي وقت فتعود النغمة المختارة من القائمة.
 */
export type CustomKind = "ring" | "msg";
export const CUSTOM_TONE_MAX = 3 * 1024 * 1024;
const customUrls: Partial<Record<CustomKind, string>> = {};
const customNames: Partial<Record<CustomKind, string>> = {};
const DB = "whsto-tones", ST = "custom";
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    if (typeof indexedDB === "undefined") { rej(new Error("no-idb")); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db();
  return new Promise<T>((res, rej) => { const q = fn(d.transaction(ST, mode).objectStore(ST)); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error); });
}
function setUrl(kind: CustomKind, rec: { blob: Blob; name: string } | null) {
  if (customUrls[kind]) URL.revokeObjectURL(customUrls[kind]!);
  if (rec) { customUrls[kind] = URL.createObjectURL(rec.blob); customNames[kind] = rec.name; } else { delete customUrls[kind]; delete customNames[kind]; }
}
let customLoaded: Promise<void> | null = null;
export function loadCustomTones() {
  customLoaded ??= Promise.all((["ring", "msg"] as const).map(async (k) => {
    const rec = await idb<{ blob: Blob; name: string } | undefined>("readonly", (s) => s.get(k)).catch(() => undefined);
    if (rec?.blob) setUrl(k, rec);
  })).then(() => {});
  return customLoaded;
}
export const customToneName = (kind: CustomKind) => customNames[kind] ?? null;
/** يحفظ ملفاً صوتياً اختاره المستخدم بنفسه؛ يرفض غير الصوت والملفات الكبيرة */
export async function setCustomTone(kind: CustomKind, file: File): Promise<"ok" | "type" | "size" | "error"> {
  if (!file.type.startsWith("audio/")) return "type";
  if (file.size > CUSTOM_TONE_MAX) return "size";
  try {
    const rec = { blob: file.slice(0, file.size, file.type), name: file.name.slice(0, 80) };
    await idb("readwrite", (s) => s.put(rec, kind));
    setUrl(kind, rec);
    return "ok";
  } catch { return "error"; }
}
export async function clearCustomTone(kind: CustomKind) {
  await idb("readwrite", (s) => s.delete(kind)).catch(() => {});
  setUrl(kind, null);
}
export function previewCustomTone(kind: CustomKind): Handle { const u = customUrls[kind]; return u ? playUrl(u, { volume: 0.8 }) : none; }

/** أصوات الألعاب (وضع قطعة، سحب، نرد، خطوة، أسر، وصول): قابلة للكتم من الطاولة، والاختيار محفوظ في المتصفح */
export type GameSound = "tile" | "draw" | "dice" | "step" | "capture" | "home";
const GM = "whsto.gameMuted";
export const gameSoundMuted = () => { try { return localStorage.getItem(GM) === "1"; } catch { return false; } };
export function setGameSoundMuted(m: boolean) { try { localStorage.setItem(GM, m ? "1" : "0"); } catch { /* تخزين معطل */ } }
export function playGameSound(k: GameSound) {
  if (gameSoundMuted()) return;
  playSound(`game-${k}`, { volume: k === "step" ? 0.55 : 0.8 });
}
