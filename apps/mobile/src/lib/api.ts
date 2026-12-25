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
type Opts = { method?: string; body?: unknown; form?: FormData; query?: Q; signal?: AbortSignal; timeoutMs?: number; onProgress?: (fraction: number) => void; headers?: Record<string, string> };
/** آخر مرة رد فيها الخادم (لنعرف هل هو مستيقظ قبل رفع ملف كبير) */
let lastOkAt = 0;

/**
 * إرسال FormData عبر XMLHttpRequest وليس fetch:
 * في Expo SDK 58 يصبح fetch العام هو expo/fetch، وهو لا يدعم أجزاء FormData الخاصة بـ React Native
 * ({ uri, name, type }) فيرمي "Unsupported FormDataPart implementation" قبل أن يغادر الطلب الهاتف
 * (وكان التطبيق يعرضه كـ«تعذّر الاتصال بالخادم»). XMLHttpRequest يمر عبر شبكة React Native الأصلية
 * التي تقرأ الملف من القرص مباشرة دون تحميله في الذاكرة، وتعطي نسبة التقدم وتدعم الإلغاء.
 */
function xhrSend(url: string, form: FormData, headers: Record<string, string>, o: { onProgress?: (f: number) => void; signal?: AbortSignal }) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false, sentAll = false, lastActivity = Date.now();
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true; clearInterval(watch); o.signal?.removeEventListener("abort", onAbort); fn();
    };
    const onAbort = () => { finish(() => reject(new ApiError(0, "upload_cancelled", "cancelled"))); xhr.abort(); };
    // مراقبة التوقف بدل مهلة ثابتة: الملف الكبير على شبكة بطيئة يحتاج وقتاً، لكن التوقف التام 90 ثانية يعني انقطاعاً
    const watch = setInterval(() => {
      if (Date.now() - lastActivity > (sentAll ? 120_000 : 90_000)) { finish(() => reject(new ApiError(0, "timeout", "network"))); xhr.abort(); }
    }, 3000);
    xhr.open("POST", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      lastActivity = Date.now();
      if (e.lengthComputable && e.total > 0) {
        if (e.loaded >= e.total) sentAll = true;
        o.onProgress?.(Math.min(1, e.loaded / e.total));
      }
    };
    xhr.onload = () => finish(() => resolve({ status: xhr.status, text: xhr.responseText ?? "" }));
    xhr.onerror = () => finish(() => reject(new ApiError(0, "network_error", "network")));
    xhr.ontimeout = () => finish(() => reject(new ApiError(0, "timeout", "network")));
    xhr.onabort = () => finish(() => reject(new ApiError(0, "upload_cancelled", "cancelled")));
    if (o.signal?.aborted) { onAbort(); return; }
    o.signal?.addEventListener("abort", onAbort);
    xhr.send(form);
  });
}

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
  if (o.headers) Object.assign(headers, o.headers);
  let res: { status: number; text: string };
  if (o.form) {
    try {
      res = await xhrSend(`${API_URL}/v1${path}${qs}`, o.form, headers, { onProgress: o.onProgress, signal: o.signal });
    } catch (e) {
      if (e instanceof ApiError && e.status === 0 && e.code !== "upload_cancelled") offline = true;
      throw e;
    }
  } else {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? DEFAULT_TIMEOUT);
    const onAbort = () => ctl.abort();
    o.signal?.addEventListener("abort", onAbort);
    try {
      const r = await fetch(`${API_URL}/v1${path}${qs}`, { method: o.method ?? (o.body !== undefined ? "POST" : "GET"), headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined, signal: ctl.signal });
      res = { status: r.status, text: await r.text() };
    } catch (e) {
      if (o.signal?.aborted) throw e;
      offline = true;
      throw new ApiError(0, ctl.signal.aborted ? "timeout" : "network_error", "network");
    } finally { clearTimeout(timer); o.signal?.removeEventListener("abort", onAbort); }
  }
  if (res.status < 500) lastOkAt = Date.now();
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
  const text = res.text;
  let data: any = null;
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }
  if (res.status < 200 || res.status >= 300) {
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? (res.status === 429 ? "rate_limited" : "error"), err.message ?? String(res.status), err.details);
  }
  return data as T;
}

export type MediaRef = { id: string; status: string; kind: string; urls: Record<string, string>; width?: number | null; height?: number | null; durationMs?: number | null; failReason?: string };
export type UploadFile = { uri: string; name: string; type: string };
export type UploadOpts = { onProgress?: (fraction: number) => void; signal?: AbortSignal };
/** ألغى المستخدم الرفع بنفسه: لا يُعرض كخطأ */
export const isCancelled = (e: unknown) => e instanceof ApiError && e.code === "upload_cancelled";

/**
 * خطة Render المجانية تنام بعد ربع ساعة دون طلبات، والاستيقاظ يأخذ 30–60 ثانية.
 * نوقظ الخادم بطلب خفيف قبل إرسال الملف، حتى لا يعلق الرفع (أو يُرسل الملف مرتين) أثناء الإقلاع.
 */
export async function warmUp(signal?: AbortSignal) {
  if (Date.now() - lastOkAt < 120_000) return;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), DEFAULT_TIMEOUT);
  const onAbort = () => ctl.abort();
  signal?.addEventListener("abort", onAbort);
  try {
    const r = await fetch(`${API_URL}/health`, { signal: ctl.signal });
    if (r.status >= 500) throw new ApiError(r.status, "server_unavailable", String(r.status));
    lastOkAt = Date.now(); markOnline();
  } catch (e) {
    if (signal?.aborted) throw new ApiError(0, "upload_cancelled", "cancelled");
    if (e instanceof ApiError) throw e;
    offline = true;
    throw new ApiError(0, ctl.signal.aborted ? "timeout" : "network_error", "network");
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); }
}

/** رفع ملف محلي (uri) مع نسبة التقدم وإمكانية الإلغاء */
export async function uploadUri(file: UploadFile, query: Record<string, string> = {}, o: UploadOpts = {}) {
  await warmUp(o.signal);
  const f = new FormData();
  if (file.uri.startsWith("blob:") || file.uri.startsWith("data:")) {
    const blob = await (await fetch(file.uri)).blob(); // نسخة الويب: الملف من المتصفح
    f.append("file", blob, file.name);
  } else {
    f.append("file", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  }
  return api<{ media: MediaRef }>("/media", { form: f, query, onProgress: o.onProgress, signal: o.signal });
}
/**
 * ينتظر انتهاء معالجة الوسائط في الخادم (إعادة تغليف الفيديو أو تحويله).
 * انقطاع عابر أثناء الانتظار لا يُفشل الرفع: نعيد السؤال حتى المهلة.
 */
export async function waitReady(id: string, timeoutMs = 180_000, signal?: AbortSignal) {
  const t0 = Date.now();
  for (;;) {
    if (signal?.aborted) throw new ApiError(0, "upload_cancelled", "cancelled");
    try {
      const { media } = await api<{ media: MediaRef }>(`/media/${id}`, { signal });
      if (media.status === "ready") return media;
      // failReason: storage_unavailable (مشكلة حفظ في الخادم) أو media_lost (أُعيد تشغيل الخادم) أو media_failed (ملف تعذرت معالجته)
      if (media.status === "failed") throw new ApiError(422, media.failReason ?? "media_failed", "media_failed");
    } catch (e) {
      if (signal?.aborted) throw new ApiError(0, "upload_cancelled", "cancelled");
      if (!isTransientError(e)) throw e;
    }
    if (Date.now() - t0 > timeoutMs) throw new ApiError(408, "media_not_ready", "media_timeout");
    await new Promise((r) => setTimeout(r, 1500));
  }
}
/** روابط الوسائط قد تكون نسبية: نجعلها مطلقة */
// الروابط ذات المخطط (https، file، blob، data، content) تبقى كما هي؛ المسارات النسبية من الخادم تُكمَّل بعنوانه
export const abs = (u?: string | null) => (!u ? undefined : /^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `${API_URL}${u.startsWith("/") ? "" : "/"}${u}`);
