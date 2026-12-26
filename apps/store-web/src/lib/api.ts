import { createStoreClient, StoreApiError } from "@whsto/store-api";

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "";
const K_A = "whsto.store.access", K_R = "whsto.store.refresh";
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
export const session = {
  get access() { return get(K_A); }, get refresh() { return get(K_R); },
  set(a: string, r: string) { localStorage.setItem(K_A, a); localStorage.setItem(K_R, r); },
  clear() { localStorage.removeItem(K_A); localStorage.removeItem(K_R); },
};
const ended = () => { session.clear(); window.dispatchEvent(new Event("store:signed-out")); };

let running: Promise<string | null> | null = null;
/** رمز التجديد يُستعمل مرة واحدة: طلب واحد في التبويب، وقفل بين التبويبات */
export function renew(stale: string | null = session.access): Promise<string | null> {
  running ??= (async () => {
    const run = async () => {
      if (session.access && session.access !== stale) return session.access; // جدّده تبويب آخر
      const rt = session.refresh;
      if (!rt) { if (session.access) ended(); return null; }
      const r = await fetch(`${BASE}/v1/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: rt }) }).catch(() => null);
      // انقطاع أو ضغط على الخادم لا يعني انتهاء الجلسة
      if (!r || r.status === 429 || r.status >= 500) throw new StoreApiError(0, "network_error", "refresh failed");
      if (!r.ok) { if (session.refresh !== rt) return session.access; ended(); return null; }
      const j = await r.json() as { accessToken: string; refreshToken: string };
      session.set(j.accessToken, j.refreshToken);
      return j.accessToken;
    };
    try { return navigator.locks ? await navigator.locks.request("whsto-store-refresh", run) : await run(); } finally { running = null; }
  })();
  return running;
}

export const store = createStoreClient({ baseUrl: BASE, getToken: () => session.access, onUnauthorized: () => renew() });

/** خدمات WHSTO المشتركة خارج المتجر: الحساب ورفع الصور */
export async function whsto<T>(path: string, o: { method?: string; body?: unknown; form?: FormData; auth?: boolean } = {}): Promise<T> {
  const send = (t: string | null) => fetch(`${BASE}/v1${path}`, {
    method: o.method ?? (o.body !== undefined || o.form ? "POST" : "GET"), body: o.form ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined),
    headers: { ...(o.body !== undefined ? { "content-type": "application/json" } : {}), ...(t ? { authorization: `Bearer ${t}` } : {}) },
  }).catch(() => { throw new StoreApiError(0, "network_error", "request failed"); });
  const token = o.auth === false ? null : session.access;
  let r = await send(token);
  if (r.status === 401 && token) { const t = await renew(token); if (t) r = await send(t); }
  const j = await r.json().catch(() => null) as { error?: { code?: string; message?: string; details?: unknown } } | null;
  if (!r.ok) throw new StoreApiError(r.status, j?.error?.code ?? "error", j?.error?.message ?? "", j?.error?.details);
  return j as T;
}

export type Image = { mediaId: string; url: string };
/** يرفع صورة وينتظر تجهيزها */
export async function uploadImage(file: File): Promise<Image> {
  const form = new FormData(); form.append("file", file);
  type M = { media: { id: string; status: string; urls: Record<string, string> } };
  let { media } = await whsto<M>("/media?purpose=product", { form });
  for (let i = 0; media.status !== "ready"; i++) {
    if (media.status === "failed" || i > 60) throw new StoreApiError(400, "media_failed", "processing failed");
    await new Promise((r) => setTimeout(r, Math.min(300 + i * 100, 1500)));
    ({ media } = await whsto<M>(`/media/${media.id}`));
  }
  return { mediaId: media.id, url: media.urls.md ?? media.urls.lg };
}
