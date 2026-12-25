/** عميل API: يضيف رمز الوصول ويجدده قبل انتهائه ومرة عند 401، ولا يُخرج المستخدم إلا برفض حقيقي من الخادم */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "";
const K_ACCESS = "whsto.access", K_REFRESH = "whsto.refresh", K_EXP = "whsto.accessExp";

/** مدة صلاحية رمز الوصول (exp - iat) تُضاف إلى ساعة الجهاز، فلا يؤثر اختلاف الساعة بين الجهاز والخادم */
function accessLifetimeMs(jwt: string) {
  try {
    const b = (jwt.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/");
    const p = JSON.parse(atob(b + "=".repeat((4 - (b.length % 4)) % 4)));
    if (typeof p.exp === "number" && typeof p.iat === "number" && p.exp > p.iat) return (p.exp - p.iat) * 1000;
  } catch { /* رمز غير قابل للقراءة: نعتمد على رد 401 */ }
  return 0;
}

export const tokens = {
  get access() { return localStorage.getItem(K_ACCESS); },
  get refresh() { return localStorage.getItem(K_REFRESH); },
  /** وقت انتهاء رمز الوصول بساعة الجهاز (0 = غير معروف) */
  get accessExp() { return Number(localStorage.getItem(K_EXP)) || 0; },
  set(a: string, r?: string) {
    localStorage.setItem(K_ACCESS, a);
    const life = accessLifetimeMs(a);
    localStorage.setItem(K_EXP, String(life ? Date.now() + life : 0));
    if (r) localStorage.setItem(K_REFRESH, r);
  },
  clear() { localStorage.removeItem(K_ACCESS); localStorage.removeItem(K_REFRESH); localStorage.removeItem(K_EXP); },
};

/**
 * نتيجة تجديد الجلسة:
 *  ok: رمز جديد. invalid: الخادم رفض الجلسة (400/401/403) فتُمسح.
 *  transient: شبكة مقطوعة أو الخادم يستيقظ أو 429/5xx، فتبقى الجلسة ونعيد المحاولة لاحقاً.
 */
export type RefreshResult = "ok" | "invalid" | "transient";
let refreshing: Promise<RefreshResult> | null = null;
/** sent: رمز الوصول الذي رُفض. إن تغيّر في التخزين فقد جدّده تبويب آخر أو طلب آخر، فلا نجدده ثانية */
function refresh(sent: string | null): Promise<RefreshResult> {
  refreshing ??= (async (): Promise<RefreshResult> => {
    const run = async (): Promise<RefreshResult> => {
      const rt = tokens.refresh;
      if (!rt) return "invalid";
      if (tokens.access && tokens.access !== sent && Date.now() < tokens.accessExp - 30_000) return "ok";
      try {
        const r = await fetch(`${BASE}/v1/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: rt }) });
        if (r.status === 400 || r.status === 401 || r.status === 403) {
          // تبويب آخر دوّر الرمز في اللحظة نفسها؟ عندها الرمز الجديد في التخزين صالح
          if (tokens.refresh !== rt) return "ok";
          tokens.clear(); return "invalid";
        }
        if (!r.ok) return "transient";
        const j = await r.json();
        tokens.set(j.accessToken, j.refreshToken);
        return "ok";
      } catch { return "transient"; }
    };
    try {
      // قفل بين التبويبات كي لا يدوّر تبويبان الرمز نفسه في آن واحد
      const locks = (navigator as Navigator & { locks?: { request: (name: string, cb: () => Promise<RefreshResult>) => Promise<RefreshResult> } }).locks;
      return locks ? await locks.request("whsto-refresh", run) : await run();
    } finally { setTimeout(() => (refreshing = null), 0); }
  })();
  return refreshing;
}
const signalLogout = () => window.dispatchEvent(new Event("whsto:logout"));

/** عودة الاتصال بعد انقطاع: الصفحات التي تعثّر تحميلها تعيده تلقائياً */
const reconnectListeners = new Set<() => void>();
let offline = false;
export function onReconnected(fn: () => void) { reconnectListeners.add(fn); return () => { reconnectListeners.delete(fn); }; }
function markOnline() { if (!offline) return; offline = false; setTimeout(() => reconnectListeners.forEach((f) => f()), 0); }
/** خطأ عابر (شبكة، ضغط، خادم غير متاح) لا علاقة له بالبيانات نفسها */
export const isTransientError = (e: unknown) => e instanceof ApiError && (e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500);

/** يجدد رمز الوصول قبل انتهائه بنصف دقيقة (أو فوراً مع force) */
export async function ensureAccess(force = false): Promise<RefreshResult> {
  if (!tokens.refresh) return tokens.access ? "ok" : "invalid";
  const exp = tokens.accessExp;
  if (!force && tokens.access && (!exp || Date.now() < exp - 30_000)) return "ok";
  const r = await refresh(force ? tokens.access : null);
  if (r === "invalid") signalLogout();
  return r;
}

type Opts = { method?: string; body?: unknown; form?: FormData; query?: Record<string, string | number | boolean | undefined | null>; signal?: AbortSignal; onProgress?: (fraction: number) => void; headers?: Record<string, string> };

/** رفع FormData عبر XMLHttpRequest: الوحيد الذي يعطي نسبة تقدم الرفع في المتصفح، مع الإلغاء ومراقبة التوقف */
function xhrSend(url: string, form: FormData, headers: Record<string, string>, o: { onProgress?: (f: number) => void; signal?: AbortSignal }) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let settled = false, sentAll = false, lastActivity = Date.now();
    const finish = (fn: () => void) => { if (settled) return; settled = true; clearInterval(watch); o.signal?.removeEventListener("abort", onAbort); fn(); };
    const onAbort = () => { finish(() => reject(new ApiError(0, "upload_cancelled", "cancelled"))); xhr.abort(); };
    // لا تقدم لمدة 90 ثانية أثناء الإرسال (أو دقيقتين بانتظار الرد) = انقطاع
    const watch = setInterval(() => {
      if (Date.now() - lastActivity > (sentAll ? 120_000 : 90_000)) { finish(() => reject(new ApiError(0, "timeout", "network"))); xhr.abort(); }
    }, 3000);
    xhr.open("POST", url);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      lastActivity = Date.now();
      if (e.lengthComputable && e.total > 0) { if (e.loaded >= e.total) sentAll = true; o.onProgress?.(Math.min(1, e.loaded / e.total)); }
    };
    xhr.onload = () => finish(() => resolve({ status: xhr.status, text: xhr.responseText ?? "" }));
    xhr.onerror = () => finish(() => reject(new ApiError(0, "network_error", "network")));
    xhr.onabort = () => finish(() => reject(new ApiError(0, "upload_cancelled", "cancelled")));
    if (o.signal?.aborted) { onAbort(); return; }
    o.signal?.addEventListener("abort", onAbort);
    xhr.send(form);
  });
}

export async function api<T = any>(path: string, o: Opts = {}, retried = false): Promise<T> {
  // بعد غياب يكون رمز الوصول منتهياً: نجدده أولاً بطلب واحد بدل 401 ثم تجديد ثم إعادة
  if (!retried && tokens.refresh && !path.startsWith("/auth/refresh")) {
    const pre = await ensureAccess();
    if (pre === "transient") { offline = true; throw new ApiError(0, "network_error", "network"); }
    if (pre === "invalid") throw new ApiError(401, "unauthorized", "unauthorized");
  }
  const sent = tokens.access;
  const qs = o.query ? "?" + new URLSearchParams(Object.entries(o.query).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)])).toString() : "";
  const headers: Record<string, string> = {};
  if (tokens.access) headers.authorization = `Bearer ${tokens.access}`;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  if (o.headers) Object.assign(headers, o.headers);
  let res: { status: number; statusText: string; text: string };
  if (o.form) {
    try {
      const r = await xhrSend(`${BASE}/v1${path}${qs}`, o.form, headers, { onProgress: o.onProgress, signal: o.signal });
      res = { ...r, statusText: String(r.status) };
    } catch (e) {
      if (e instanceof ApiError && e.code !== "upload_cancelled") offline = true;
      throw e;
    }
  } else {
    try {
      const r = await fetch(`${BASE}/v1${path}${qs}`, { method: o.method ?? (o.body !== undefined ? "POST" : "GET"), headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined, signal: o.signal });
      res = { status: r.status, statusText: r.statusText, text: await r.text() };
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      offline = true;
      throw new ApiError(0, "network_error", "network");
    }
  }
  if (res.status === 401 && !retried && tokens.refresh && !path.startsWith("/auth/refresh")) {
    const r = await refresh(sent);
    if (r === "ok") return api<T>(path, o, true);
    // انقطاع مؤقت أثناء التجديد ليس تسجيل خروج
    if (r === "transient") { offline = true; throw new ApiError(0, "network_error", "network"); }
    signalLogout();
  }
  if (res.status >= 502 && res.status <= 504) offline = true;
  else if (res.status < 500) markOnline();
  const text = res.text;
  const data = text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null;
  if (res.status < 200 || res.status >= 300) {
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? (res.status === 429 ? "rate_limited" : "error"), err.message ?? res.statusText, err.details);
  }
  return data as T;
}
export type MediaRef = { id: string; status: string; kind: string; urls: Record<string, string>; width?: number | null; height?: number | null; durationMs?: number | null; failReason?: string };
/** رفع ملف مع نسبة التقدم وإمكانية الإلغاء */
export const upload = (file: File, query: Record<string, string> = {}, o: { onProgress?: (f: number) => void; signal?: AbortSignal } = {}) => {
  const f = new FormData();
  f.append("file", file);
  return api<{ media: MediaRef }>("/media", { form: f, query, onProgress: o.onProgress, signal: o.signal });
};
/** رابط مطلق لملف من الخادم (روابط الوسائط قد تأتي نسبية في بيئة التطوير) */
export const absUrl = (u?: string | null) => (!u ? null : /^(https?:|blob:|data:)/.test(u) ? u : `${BASE}${u}`);
