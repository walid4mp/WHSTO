import type { ImagePickerAsset } from "expo-image-picker";
import { Platform } from "react-native";
import { createStoreClient, StoreApiError } from "@whsto/store-api";
import { API_URL } from "./config";
import { kv } from "./storage";

const K_A = "whsto.store.access", K_R = "whsto.store.refresh";
/** الخادم قد يحتاج نحو دقيقة ليستيقظ */
const TIMEOUT = 75_000;
let access: string | null = null, refresh: string | null = null, onEnd = () => {};
export const session = {
  get access() { return access; },
  async load() { [access, refresh] = await Promise.all([kv.get(K_A), kv.get(K_R)]); return !!access; },
  async set(a: string, r: string) { access = a; refresh = r; await Promise.all([kv.set(K_A, a), kv.set(K_R, r)]); },
  async clear() { access = null; refresh = null; await Promise.all([kv.del(K_A), kv.del(K_R)]); },
  onEnd(f: () => void) { onEnd = f; },
};
async function timed(url: string, init: RequestInit) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } catch { throw new StoreApiError(0, ctl.signal.aborted ? "timeout" : "network_error", "request failed"); } finally { clearTimeout(timer); }
}
let running: Promise<string | null> | null = null;
/** رمز التجديد يُستعمل مرة واحدة، فكل الطلبات تنتظر تجديداً واحداً */
export function renew(stale: string | null = access): Promise<string | null> {
  if (access && access !== stale) return Promise.resolve(access);
  running ??= (async () => {
    const rt = refresh;
    if (!rt) { await session.clear(); onEnd(); return null; }
    const r = await timed(`${API_URL}/v1/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: rt }) });
    // انقطاع أو ضغط على الخادم لا يعني انتهاء الجلسة
    if (r.status === 429 || r.status >= 500) throw new StoreApiError(0, "network_error", "refresh failed");
    if (refresh !== rt) return access; // خرج أو دخل بحساب آخر أثناء الانتظار
    if (!r.ok) { await session.clear(); onEnd(); return null; }
    const j = await r.json() as { accessToken: string; refreshToken: string };
    await session.set(j.accessToken, j.refreshToken);
    return j.accessToken;
  })().finally(() => { running = null; });
  return running;
}
export const store = createStoreClient({ baseUrl: API_URL, getToken: () => access, onUnauthorized: () => renew(), timeoutMs: TIMEOUT });

const fail = (status: number, j: unknown) => { const e = (j as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error; return new StoreApiError(status, e?.code ?? "error", e?.message ?? "", e?.details); };
/** خدمات WHSTO المشتركة خارج المتجر: الحساب والصور */
export async function whsto<T>(path: string, o: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const send = (t: string | null) => timed(`${API_URL}/v1${path}`, { method: o.method ?? (o.body !== undefined ? "POST" : "GET"), body: o.body !== undefined ? JSON.stringify(o.body) : undefined, headers: { ...(o.body !== undefined ? { "content-type": "application/json" } : {}), ...(t ? { authorization: `Bearer ${t}` } : {}) } });
  const token = o.auth === false ? null : access;
  let r = await send(token);
  if (r.status === 401 && token) { const t = await renew(token); if (t) r = await send(t); }
  const j: unknown = await r.json().catch(() => null);
  if (!r.ok) throw fail(r.status, j);
  return j as T;
}

type M = { media: { id: string; status: string; urls: Record<string, string> } };
/** XMLHttpRequest لا fetch: في SDK 58 لا يقبل fetch ملفات React Native داخل FormData */
const sendFile = (form: FormData, token: string | null) => new Promise<{ status: number; json: unknown }>((ok, no) => {
  const x = new XMLHttpRequest(); x.open("POST", `${API_URL}/v1/media?purpose=product`); x.timeout = 180_000; if (token) x.setRequestHeader("authorization", `Bearer ${token}`);
  x.onload = () => { let json: unknown = null; try { json = JSON.parse(x.responseText); } catch { /* رد غير JSON */ } ok({ status: x.status, json }); };
  x.onerror = () => no(new StoreApiError(0, "network_error", "upload failed")); x.ontimeout = () => no(new StoreApiError(0, "timeout", "upload failed"));
  x.send(form);
});
/** يرفع صورة وينتظر تجهيزها */
export async function uploadImage(a: ImagePickerAsset): Promise<{ mediaId: string; url: string }> {
  const type = a.mimeType ?? "image/jpeg", name = a.fileName?.replace(/[^\w.-]+/g, "_") || `photo.${type.split("/")[1]}`;
  const form = () => { const f = new FormData(); if (Platform.OS === "web" && a.file) f.append("file", a.file as unknown as Blob); else f.append("file", { uri: a.uri, name, type } as unknown as Blob); return f; };
  const token = access; let r = await sendFile(form(), token);
  if (r.status === 401) { const t = await renew(token); if (t) r = await sendFile(form(), t); }
  if (r.status >= 300) throw fail(r.status, r.json);
  let { media } = r.json as M;
  for (let i = 0; media.status !== "ready"; i++) {
    if (media.status === "failed" || i > 60) throw new StoreApiError(400, "media_failed", "processing failed");
    await new Promise((f) => setTimeout(f, Math.min(300 + i * 100, 1500)));
    ({ media } = await whsto<M>(`/media/${media.id}`));
  }
  return { mediaId: media.id, url: media.urls.md ?? media.urls.lg };
}
