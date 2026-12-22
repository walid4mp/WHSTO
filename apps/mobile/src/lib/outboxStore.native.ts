import { File, Paths } from "expo-file-system";
/** صندوق الصادر في ملف داخل مجلد التطبيق (لا يُحذف مع الذاكرة المؤقتة، ولا يغادر الجهاز) */
const file = () => new File(Paths.document, "whsto-outbox.json");
export async function readOutbox(): Promise<string | null> {
  try { const f = file(); return f.exists ? await f.text() : null; } catch { return null; }
}
export async function writeOutbox(v: string) {
  try { const f = file(); if (!f.exists) f.create(); f.write(v); } catch { /* يبقى في الذاكرة على الأقل */ }
}
