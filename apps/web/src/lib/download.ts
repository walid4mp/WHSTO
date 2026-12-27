import { api, absUrl } from "./api";

export type DownloadItem = { kind: "image" | "video"; url: string; mime: string; filename: string };

/**
 * تنزيل وسائط منشور: الخادم يقرر الأهلية (صاحب المنشور أو سماحه بالتنزيل) ويعطي الروابط، ولا يُحتسب التنزيل مشاهدة.
 * كل ملف يُجلب مع نسبة تقدم حقيقية ثم يُحفظ عبر المتصفح. الإلغاء يوقف الجلب فوراً.
 */
type DlResp = { items: DownloadItem[]; mix?: "ready" | "preparing" };
/**
 * ريلز بموسيقى: الخادم يجهّز نسخة تدمج الفيديو والموسيقى في الخلفية. نعيد السؤال بفواصل متزايدة (طلبات قليلة)
 * حتى تجهز، وإن لم تجهز خلال قرابة 45 ثانية نكتفي بالمقطع الأصلي الذي أعاده الخادم.
 */
async function resolveDownload(postId: string, signal?: AbortSignal, onStatus?: (s: "preparing" | "fallback") => void): Promise<DownloadItem[]> {
  let r = await api<DlResp>(`/posts/${postId}/download`, { method: "POST", signal: signal as never });
  if (r.mix !== "preparing") return r.items;
  onStatus?.("preparing");
  for (const ms of [3000, 4000, 5000, 6000, 8000, 9000, 10000]) {
    await new Promise<void>((res, rej) => {
      const tm = setTimeout(res, ms);
      signal?.addEventListener("abort", () => { clearTimeout(tm); rej(new DOMException("aborted", "AbortError")); }, { once: true });
    });
    r = await api<DlResp>(`/posts/${postId}/download`, { method: "POST", signal: signal as never });
    if (r.mix !== "preparing") return r.items;
  }
  onStatus?.("fallback");
  return r.items;
}

export async function downloadPost(postId: string, onProgress: (p: number) => void, signal?: AbortSignal, onStatus?: (s: "preparing" | "fallback") => void): Promise<number> {
  const r = { items: await resolveDownload(postId, signal, onStatus) };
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
