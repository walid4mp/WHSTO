import { config } from "../config.js";
import { badRequest } from "./errors.js";

const originOf = (u: string) => { try { const o = new URL(u.trim()).origin; return o === "null" ? null : o; } catch { return null; } };
const allowed = new Set(["https://www.whsto.com", ...config.WEB_ORIGINS.split(",")].map(originOf).filter((o): o is string => !!o));

/** عناوين العودة بعد الدفع: مطابقة النطاق كاملاً (البروتوكول والمضيف والمنفذ)، لا بداية النص */
export function assertSiteUrls(...urls: string[]) {
  if (!urls.every((u) => allowed.has(originOf(u) ?? ""))) throw badRequest("invalid_redirect");
}
