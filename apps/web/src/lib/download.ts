import { api, absUrl } from "./api";

export type DownloadItem = { kind: "image" | "video"; url: string; mime: string; filename: string };

/**
 * تنزيل وسائط منشور: الخادم يقرر الأهلية (صاحب المنشور أو سماحه بالتنزيل) ويعطي الروابط، ولا يُحتسب التنزيل مشاهدة.
 * كل ملف يُجلب مع نسبة تقدم حقيقية ثم يُحفظ عبر المتصفح. الإلغاء يوقف الجلب فوراً.
 */
export async function downloadPost(postId: string, onProgress: (p: number) => void, signal?: AbortSignal): Promise<number> {
  const r = await api<{ items: DownloadItem[] }>(`/posts/${postId}/download`, { method: "POST", signal });
  const n = r.items.length;
  for (let i = 0; i < n; i++) {
    const it = r.items[i];
    const res = await fetch(absUrl(it.url)!, { signal, credentials: "omit" });
    if (!res.ok) throw new Error(`download_${res.status}`);
    const total = Number(res.headers.get("content-length")) || 0;
    let blob: Blob;
    if (res.body && total > 0) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.length;
        onProgress((i + Math.min(1, got / total)) / n);
      }
      blob = new Blob(chunks as BlobPart[], { type: it.mime });
    } else blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href; a.download = it.filename; a.rel = "noopener";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    onProgress((i + 1) / n);
  }
  return n;
}
