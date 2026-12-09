import { ApiError } from "./api";
/** مدة بالثواني بصيغة دقائق:ثوانٍ (3:00) */
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
/** يحول خطأ الخادم إلى رسالة مفهومة باللغة الحالية */
export function errorText(e: unknown, t: (k: string, vars?: Record<string, string | number>) => string): string {
  if (e instanceof ApiError) {
    if (e.code === "network_error") return t("common.networkError");
    if (e.code === "timeout") return t("errors.timeout");
    // تفاصيل الخادم (مهلة إعادة الإرسال، حد الحجم أو المدة) تُعرض داخل الرسالة
    const d = (e.details ?? {}) as { retryAfterSec?: number; maxMb?: number; sizeMb?: number; maxSec?: number; durationSec?: number };
    const vars = { s: Math.max(1, Math.ceil(d.retryAfterSec ?? 60)), maxMb: d.maxMb ?? 200, max: mmss(d.maxSec ?? 180), dur: mmss(d.durationSec ?? 0) };
    // مدة المقطع نفسه تظهر مع الحد حين نعرفها، حتى يعرف المستخدم كم يقص
    const code = e.code === "media_too_long" && typeof d.durationSec === "number" ? "media_too_long_dur" : e.code;
    for (const k of [`auth.errors.${code}`, `errors.${code}`]) { const v = t(k, vars); if (v !== k) return v; }
    if (e.status === 413) return t("errors.file_too_large", vars);
    if (e.status >= 502 && e.status <= 504) return t("errors.server_unavailable");
    if (e.status >= 500) return t("errors.internal_error");
    if (e.status === 403) return t("errors.forbidden");
    if (e.status === 404) return t("errors.not_found");
    if (e.status === 401) return t("errors.unauthorized");
  }
  return t("common.error");
}
