import { api, abs } from "./api";

export type DownloadItem = { kind: "image" | "video"; url: string; mime: string; filename: string };
export class DownloadDenied extends Error { constructor() { super("download_denied"); } }

/** نسخة الويب: يُجلب الملف ثم يُحفظ عبر المتصفح (الخادم يقرر الأهلية ولا يحتسبه مشاهدة) */
export async function downloadPost(postId: string, onProgress: (p: number) => void, signal?: AbortSignal): Promise<number> {
  const r = await api<{ items: DownloadItem[] }>(`/posts/${postId}/download`, { method: "POST" });
  const n = r.items.length;
  for (let i = 0; i < n; i++) {
    const it = r.items[i];
    const res = await fetch(abs(it.url)!, { signal });
    if (!res.ok) throw new Error(`download_${res.status}`);
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href; a.download = it.filename; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    onProgress((i + 1) / n);
  }
  return n;
}
