/** عميل API: يضيف رمز الوصول، ويجدده تلقائياً مرة واحدة عند 401، ويوحّد الأخطاء */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? "";
const K_ACCESS = "whsto.access", K_REFRESH = "whsto.refresh";

export const tokens = {
  get access() { return localStorage.getItem(K_ACCESS); },
  get refresh() { return localStorage.getItem(K_REFRESH); },
  set(a: string, r?: string) { localStorage.setItem(K_ACCESS, a); if (r) localStorage.setItem(K_REFRESH, r); },
  clear() { localStorage.removeItem(K_ACCESS); localStorage.removeItem(K_REFRESH); },
};

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const rt = tokens.refresh;
  if (!rt) return false;
  refreshing ??= (async () => {
    try {
      const r = await fetch(`${BASE}/v1/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: rt }) });
      if (!r.ok) { tokens.clear(); return false; }
      const j = await r.json();
      tokens.set(j.accessToken, j.refreshToken);
      return true;
    } catch { return false; } finally { setTimeout(() => (refreshing = null), 0); }
  })();
  return refreshing;
}

type Opts = { method?: string; body?: unknown; form?: FormData; query?: Record<string, string | number | boolean | undefined | null>; signal?: AbortSignal };
export async function api<T = any>(path: string, o: Opts = {}, retried = false): Promise<T> {
  const qs = o.query ? "?" + new URLSearchParams(Object.entries(o.query).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)])).toString() : "";
  const headers: Record<string, string> = {};
  if (tokens.access) headers.authorization = `Bearer ${tokens.access}`;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`${BASE}/v1${path}${qs}`, { method: o.method ?? (o.body !== undefined || o.form ? "POST" : "GET"), headers, body: o.form ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined), signal: o.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError(0, "network_error", "network");
  }
  if (res.status === 401 && !retried && tokens.refresh && !path.startsWith("/auth/refresh")) {
    if (await refresh()) return api<T>(path, o, true);
    window.dispatchEvent(new Event("whsto:logout"));
  }
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null;
  if (!res.ok) {
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? (res.status === 429 ? "rate_limited" : "error"), err.message ?? res.statusText, err.details);
  }
  return data as T;
}
export const upload = (file: File, query: Record<string, string> = {}) => {
  const f = new FormData();
  f.append("file", file);
  return api<{ media: { id: string; status: string; kind: string; urls: Record<string, string> } }>("/media", { form: f, query });
};
