/**
 * معاينة الويب: ملفات SVGA تُخزَّن في ذاكرة المتصفح، وصورها وأصواتها روابط blob.
 * (على الجوال يُستخدم svgaFiles.native.ts الذي يكتبها في مجلد الذاكرة المؤقتة)
 */
const mem = new Map<string, Uint8Array>();
export async function readCached(_name: string): Promise<Uint8Array | null> { return mem.get(_name) ?? null; }
export async function writeCached(name: string, bytes: Uint8Array) { mem.set(name, bytes); }
export async function materialize(_dir: string, items: Array<{ key: string; bytes: Uint8Array; mime: string }>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const it of items) out[it.key] = URL.createObjectURL(new Blob([it.bytes as BlobPart], { type: it.mime }));
  return out;
}
