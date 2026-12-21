/**
 * تخزين ملفات SVGA على الجهاز: الملف الأصلي في Paths.cache/gifts، وصوره وصوته تُفك مرة واحدة إلى مجلد خاص بالهدية
 * حتى يعرضها expo-image ويشغّلها expo-audio من القرص مباشرة، ولا تُحمَّل من الشبكة مرة ثانية.
 */
import { Directory, File, Paths } from "expo-file-system";

const root = () => { const d = new Directory(Paths.cache, "gifts"); if (!d.exists) d.create({ intermediates: true, idempotent: true }); return d; };

export async function readCached(name: string): Promise<Uint8Array | null> {
  try { const f = new File(root(), name); return f.exists ? await f.bytes() : null; } catch { return null; }
}
export async function writeCached(name: string, bytes: Uint8Array) {
  try { const f = new File(root(), name); if (f.exists) f.delete(); f.create(); f.write(bytes); } catch { /* الذاكرة المؤقتة اختيارية */ }
}
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "audio/mpeg": "mp3" };
export async function materialize(dir: string, items: Array<{ key: string; bytes: Uint8Array; mime: string }>): Promise<Record<string, string>> {
  const d = new Directory(root(), dir);
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  const out: Record<string, string> = {};
  for (const it of items) {
    const f = new File(d, `${it.key.replace(/[^a-zA-Z0-9_-]/g, "_")}.${EXT[it.mime] ?? "bin"}`);
    if (!f.exists || f.size !== it.bytes.length) { if (f.exists) f.delete(); f.create(); f.write(it.bytes); }
    out[it.key] = f.uri;
  }
  return out;
}
