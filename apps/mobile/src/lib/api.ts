/** عميل API للجوال: رموز في التخزين الآمن، تجديد استباقي قبل انتهاء الرمز ومرة عند 401، ولا خروج إلا برفض حقيقي من الخادم */
import { API_URL } from "./config";
import { store } from "./storage";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
const K_ACCESS = "whsto.access", K_REFRESH = "whsto.refresh", K_EXP = "whsto.accessExp";
let access: string | null = null, refreshTok: string | null = null;
/** وقت انتهاء رمز الوصول بساعة الجهاز (0 = غير معروف) */
let accessExp = 0;
const logoutListeners = new Set<() => void>();

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function b64urlDecode(s: string) {
  let bits = 0, val = 0, out = "";
  for (const ch of s) {
    const i = B64URL.indexOf(ch === "+" ? "-" : ch === "/" ? "_" : ch);
    if (i < 0) continue;
    val = (val << 6) | i; bits += 6;
    if (bits >= 8) { bits -= 8; out += String.fromCharCode((val >> bits) & 0xff); val &= (1 << bits) - 1; }
  }
  return out;
}
/** مدة صلاحية الرمز (exp - iat) تُضاف إلى ساعة الجهاز، فلا يؤثر اختلاف الساعة بين الهاتف والخادم */
export function accessLifetimeMs(jwt: string) {
  try {
    const p = JSON.parse(b64urlDecode(jwt.split(".")[1] ?? ""));
    if (typeof p.exp === "number" && typeof p.iat === "number" && p.exp > p.iat) return (p.exp - p.iat) * 1000;
  } catch { /* رمز غير قابل للقراءة: نعتمد على رد 401 */ }
  return 0;
}

export const tokens = {
  async load() {
    access = await store.get(K_ACCESS); refreshTok = await store.get(K_REFRESH);
    accessExp = Number(await store.get(K_EXP)) || 0;
  },
  get access() { return access; },
  get hasSession() { return !!(access || refreshTok); },
  async set(a: string, r?: string) {
    access = a;
    const life = accessLifetimeMs(a);
    accessExp = life ? Date.now() + life : 0;
    await store.set(K_ACCESS, a); await store.set(K_EXP, String(accessExp));
    if (r) { refreshTok = r; await store.set(K_REFRESH, r); }
  },
  async clear() { access = null; refreshTok = null; accessExp = 0; await store.del(K_ACCESS); await store.del(K_REFRESH); await store.del(K_EXP); },
  onLogout(fn: () => void) { logoutListeners.add(fn); return () => { logoutListeners.delete(fn); }; },
};

/**
 * نتيجة تجديد الجلسة:
 *  ok: رمز جديد. invalid: الخادم رفض الجلسة (400/401/403) فتُمسح.
 *  transient: شبكة مقطوعة أو الخادم يستيقظ أو 429/5xx، فتبقى الجلسة كما هي ونعيد المحاولة لاحقاً.
 */
export type RefreshResult = "ok" | "invalid" | "transient";
/** مهلة افتراضية تتسع لاستيقاظ خادم نائم (خطة Render المجانية تحتاج 30–60 ثانية) */
const DEFAULT_TIMEOUT = 75_000;
let refreshing: Promise<RefreshResult> | null = null;
function refresh(): Promise<RefreshResult> {
  if (!refreshTok) return Promise.resolve("invalid");
  refreshing ??= (async (): Promise<RefreshResult> => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), DEFAULT_TIMEOUT);
    try {
      const r = await fetch(`${API_URL}/v1/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: refreshTok }), signal: ctl.signal });
      if (r.status === 400 || r.status === 401 || r.status === 403) { await tokens.clear(); return "invalid"; }
      if (!r.ok) return "transient";
      const j = await r.json();
      await tokens.set(j.accessToken, j.refreshToken);
      return "ok";
    } catch { return "transient"; } finally { clearTimeout(timer); setTimeout(() => (refreshing = null), 0); }
  })();
  return refreshing;
}
const signalLogout = () => logoutListeners.forEach((f) => f());

/** عودة الاتصال بعد انقطاع: الشاشات التي تعثّر تحميلها تعيده تلقائياً */
const reconnectListeners = new Set<() => void>();
let offline = false;
export function onReconnected(fn: () => void) { reconnectListeners.add(fn); return () => { reconnectListeners.delete(fn); }; }
function markOnline() { if (!offline) return; offline = false; setTimeout(() => reconnectListeners.forEach((f) => f()), 0); }
/** خطأ عابر (شبكة، مهلة، ضغط، خادم غير متاح) لا علاقة له بالبيانات نفسها */
export const isTransientError = (e: unknown) => e instanceof ApiError && (e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500);

/** يجدد رمز الوصول قبل انتهائه بنصف دقيقة (أو فوراً مع force) */
export async function ensureAccess(force = false): Promise<RefreshResult> {
  if (!refreshTok) return access ? "ok" : "invalid";
  if (!force && access && (!accessExp || Date.now() < accessExp - 30_000)) return "ok";
  const r = await refresh();
  if (r === "invalid") signalLogout();
  return r;
}

type Q = Record<string, string | number | boolean | undefined | null>;
type Opts = { method?: string; body?: unknown; form?: FormData; query?: Q; signal?: AbortSignal; timeoutMs?: number };
export async function api<T = any>(path: string, o: Opts = {}, retried = false): Promise<T> {
  const authed = !!refreshTok && !path.startsWith("/auth/refresh");
  // عند فتح التطبيق بعد فترة يكون رمز الوصول منتهياً: نجدده أولاً بطلب واحد بدل 401 ثم تجديد ثم إعادة
  if (authed && !retried) {
    const pre = await ensureAccess();
    if (pre === "transient") { offline = true; throw new ApiError(0, "network_error", "network"); }
    if (pre === "invalid") throw new ApiError(401, "unauthorized", "unauthorized");
  }
  const sent = access;
  const entries = Object.entries(o.query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== "");
  const qs = entries.length ? "?" + entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&") : "";
  const headers: Record<string, string> = { accept: "application/json" };
  if (access) headers.authorization = `Bearer ${access}`;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? (o.form ? 10 * 60_000 : DEFAULT_TIMEOUT));
  const onAbort = () => ctl.abort();
  o.signal?.addEventListener("abort", onAbort);
  try {
    res = await fetch(`${API_URL}/v1${path}${qs}`, { method: o.method ?? (o.body !== undefined || o.form ? "POST" : "GET"), headers, body: o.form ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined), signal: ctl.signal });
  } catch (e) {
    if (o.signal?.aborted) throw e;
    offline = true;
    throw new ApiError(0, ctl.signal.aborted ? "timeout" : "network_error", "network");
  } finally { clearTimeout(timer); o.signal?.removeEventListener("abort", onAbort); }
  if (res.status === 401 && !retried && refreshTok && !path.startsWith("/auth/refresh")) {
    // طلب آخر جدّد الرمز أثناء هذا الطلب: نعيد المحاولة بالرمز الجديد دون تجديد إضافي
    if (access && access !== sent) return api<T>(path, o, true);
    const r = await refresh();
    if (r === "ok") return api<T>(path, o, true);
    // انقطاع مؤقت أثناء التجديد ليس تسجيل خروج
    if (r === "transient") { offline = true; throw new ApiError(0, "network_error", "network"); }
    signalLogout();
  }
  if (res.status >= 502 && res.status <= 504) offline = true;
  else if (res.status < 500) markOnline();
  const text = await res.text();
  let data: any = null;
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }
  if (!res.ok) {
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? (res.status === 429 ? "rate_limited" : "error"), err.message ?? String(res.status), err.details);
  }
  return data as T;
}

export type MediaRef = { id: string; status: string; kind: string; urls: Record<string, string>; width?: number | null; height?: number | null; failReason?: string };
/** رفع ملف محلي (uri) — يعمل مع React Native FormData */
export async function uploadUri(file: { uri: string; name: string; type: string }, query: Record<string, string> = {}) {
  const f = new FormData();
  if (file.uri.startsWith("blob:") || file.uri.startsWith("data:")) {
    const blob = await (await fetch(file.uri)).blob(); // معاينة الويب
    f.append("file", blob, file.name);
  } else {
    f.append("file", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  }
  return api<{ media: MediaRef }>("/media", { form: f, query });
}
/** ينتظر انتهاء معالجة الوسائط في الخادم (تحويل الفيديو مثلاً) */
export async function waitReady(id: string, timeoutMs = 180_000) {
  const t0 = Date.now();
  for (;;) {
    const { media } = await api<{ media: MediaRef }>(`/media/${id}`);
    if (media.status === "ready") return media;
    // failReason: storage_unavailable (مشكلة حفظ في الخادم) أو media_failed (ملف تعذرت معالجته)
    if (media.status === "failed") throw new ApiError(422, media.failReason ?? "media_failed", "media_failed");
    if (Date.now() - t0 > timeoutMs) throw new ApiError(408, "media_not_ready", "media_timeout");
    await new Promise((r) => setTimeout(r, 1500));
  }
}
/** روابط الوسائط قد تكون نسبية: نجعلها مطلقة */
export const abs = (u?: string | null) => (!u ? undefined : /^https?:\/\//.test(u) ? u : `${API_URL}${u.startsWith("/") ? "" : "/"}${u}`);
