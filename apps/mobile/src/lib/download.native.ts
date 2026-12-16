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
export async function downloadPost(postId: string, onProgress: (p: number) => void, signal?: AbortSignal): Promise<number> {
  const r = await api<{ items: DownloadItem[] }>(`/posts/${postId}/download`, { method: "POST" });
  const perm = await MediaLibrary.requestPermissionsAsync(true);
  if (!perm.granted) throw new DownloadDenied();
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
