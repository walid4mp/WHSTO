/**
 * نغمة مخصصة من ملف على جهاز المستخدم (يختاره بنفسه عبر منتقي الملفات): تُنسخ إلى مجلد التطبيق الخاص
 * ولا تُرفع إلى الخادم. تُستعمل للرنين أو للرسائل، ويمكن حذفها فتعود النغمة المختارة من القائمة.
 */
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { store } from "./storage";

export type CustomKind = "ring" | "msg";
export const CUSTOM_SUPPORTED = true;
export const CUSTOM_TONE_MAX = 3 * 1024 * 1024;
type Rec = { uri: string; name: string };
const cache: Partial<Record<CustomKind, Rec>> = {};
const key = (k: CustomKind) => `whsto.customTone.${k}`;
const dir = () => { const d = new Directory(Paths.document, "tones"); if (!d.exists) d.create({ intermediates: true, idempotent: true }); return d; };

let loaded: Promise<void> | null = null;
export function loadCustomTones() {
  loaded ??= Promise.all((["ring", "msg"] as const).map(async (k) => {
    const raw = await store.get(key(k)).catch(() => null);
    if (!raw) return;
    try { const r = JSON.parse(raw) as Rec; if (new File(r.uri).exists) cache[k] = r; } catch { /* سجل تالف: نتجاهله */ }
  })).then(() => {});
  return loaded;
}
export const customTone = (k: CustomKind): Rec | null => cache[k] ?? null;

export async function pickCustomTone(k: CustomKind): Promise<"ok" | "cancel" | "type" | "size" | "error"> {
  const res = await DocumentPicker.getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true, multiple: false }).catch(() => null);
  if (!res) return "error";
  if (res.canceled || !res.assets?.[0]) return "cancel";
  const a = res.assets[0];
  if (a.mimeType && !a.mimeType.startsWith("audio/")) return "type";
  if ((a.size ?? 0) > CUSTOM_TONE_MAX) return "size";
  try {
    const src = new File(a.uri);
    if (src.size > CUSTOM_TONE_MAX) return "size";
    const ext = (a.name.match(/\.([a-z0-9]{2,4})$/i)?.[1] ?? "mp3").toLowerCase();
    const old = cache[k];
    const dest = new File(dir(), `${k}-${Date.now()}.${ext}`);
    src.copy(dest);
    const rec = { uri: dest.uri, name: a.name.slice(0, 80) };
    await store.set(key(k), JSON.stringify(rec));
    cache[k] = rec;
    if (old) try { new File(old.uri).delete(); } catch { /* */ }
    return "ok";
  } catch { return "error"; }
}
export async function clearCustomTone(k: CustomKind) {
  const r = cache[k];
  delete cache[k];
  await store.del(key(k)).catch(() => {});
  if (r) try { new File(r.uri).delete(); } catch { /* حُذف مسبقاً */ }
}
