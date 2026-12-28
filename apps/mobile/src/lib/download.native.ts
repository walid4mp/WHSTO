import { File, Paths } from "expo-file-system";
import * as MediaLibrary from "expo-media-library";
import { api, abs } from "./api";

export type DownloadItem = { kind: "image" | "video"; url: string; mime: string; filename: string };
export class DownloadDenied extends Error { constructor() { super("download_denied"); } }

/**
 * تنزيل وسائط منشور إلى معرض الصور في الهاتف.
 * الخادم يقرر الأهلية (المالك أو منشور يسمح بالتنزيل) ويعطي روابط الملفات؛ لا يُحتسب التنزيل مشاهدة.
 * الحفظ في المعرض لا يحتاج إذناً على Android 13+، ويطلب إذن الكتابة فقط على الإصدارات الأقدم (لا وصول لقراءة الصور).
 */
type DlResp = { items: DownloadItem[]; mix?: "ready" | "preparing"; watermark?: boolean };
export type DlStatus = "preparing" | "watermark" | "fallback";
/** نسخة الفيديو بالعلامة المائية ما زالت تُجهَّز بعد الانتظار: يعيد المستخدم المحاولة بعد قليل (تبقى محفوظة في الخادم) */
export class DownloadPreparing extends Error { constructor() { super("download_preparing"); } }
/**
 * الخادم يجهّز في الخلفية نسخة التنزيل: ريلز بموسيقى (دمج الصوت)، أو فيديو بعلامة WHSTO المائية لمن لا يملك ميزة التنزيل بلا علامة.
 * نعيد السؤال بفواصل متزايدة (طلبات قليلة) حتى تجهز. المشترك يأخذ المقطع الأصلي إن طال دمج الموسيقى،
 * أما نسخة العلامة فلا بديل لها: بعد نحو 3 دقائق نطلب منه المحاولة لاحقاً.
 */
async function resolveDownload(postId: string, signal?: AbortSignal, onStatus?: (s: DlStatus) => void): Promise<DownloadItem[]> {
  let r = await api<DlResp>(`/posts/${postId}/download`, { method: "POST", signal: signal as never });
  if (r.mix !== "preparing") return r.items;
  onStatus?.(r.watermark ? "watermark" : "preparing");
  const waits = r.watermark ? [3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 15000, 15000, 15000, 15000, 15000, 15000, 15000] : [3000, 4000, 5000, 6000, 8000, 9000, 10000];
  for (const ms of waits) {
    await new Promise<void>((res, rej) => {
      const tm = setTimeout(res, ms);
      signal?.addEventListener("abort", () => { clearTimeout(tm); rej(new DOMException("aborted", "AbortError")); }, { once: true });
    });
    r = await api<DlResp>(`/posts/${postId}/download`, { method: "POST", signal: signal as never });
    if (r.mix !== "preparing") return r.items;
  }
  if (r.watermark) throw new DownloadPreparing();
  onStatus?.("fallback");
  return r.items;
}

export async function downloadPost(postId: string, onProgress: (p: number) => void, signal?: AbortSignal, onStatus?: (s: DlStatus) => void): Promise<number> {
  const perm = await MediaLibrary.requestPermissionsAsync(true);
  if (!perm.granted) throw new DownloadDenied();
  const r = { items: await resolveDownload(postId, signal, onStatus) };
  const n = r.items.length;
  for (let i = 0; i < n; i++) {
    const it = r.items[i];
    const dest = new File(Paths.cache, it.filename);
    if (dest.exists) dest.delete();
    const f = await File.downloadFileAsync(abs(it.url)!, dest, {
      idempotent: true, signal,
      onProgress: ({ bytesWritten, totalBytes }) => onProgress((i + (totalBytes > 0 ? bytesWritten / totalBytes : 0)) / n),
    });
    try { await MediaLibrary.saveToLibraryAsync(f.uri); }
    finally { try { f.delete(); } catch { /* نسخة مؤقتة فقط */ } }
    onProgress((i + 1) / n);
  }
  return n;
}
