import { ApiError } from "./api";
/** يحول خطأ الخادم إلى رسالة مفهومة باللغة الحالية */
export function errorText(e: unknown, t: (k: string) => string): string {
  if (e instanceof ApiError) {
    if (e.code === "network_error") return t("common.networkError");
    if (e.code === "timeout") return t("errors.timeout");
    for (const k of [`auth.errors.${e.code}`, `errors.${e.code}`]) { const v = t(k); if (v !== k) return v; }
    if (e.status === 403) return t("errors.forbidden");
    if (e.status === 404) return t("errors.not_found");
    if (e.status === 401) return t("errors.unauthorized");
  }
  return t("common.error");
}
