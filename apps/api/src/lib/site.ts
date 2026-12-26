import { config } from "../config.js";

/** رابط صفحة داخل موقع WHSTO SOCIAL الرسمي (https://www.whsto.com/WHSTO.SOCIAL/…) */
export const webUrl = (path: string) => `${config.PUBLIC_WEB_URL.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;

const PREFIX = "/WHSTO.SOCIAL";
const SITE_HOSTS = new Set(["whsto.com", "www.whsto.com"]);

/**
 * روابط قديمة مثل https://www.whsto.com/wallet كانت تُحفظ دون المسار ‎/WHSTO.SOCIAL‎،
 * وهذه تفتح الصفحة الرئيسية للعلامة (GitHub Pages) فتعطي 404. نصححها عند القراءة دون تعديل البيانات المخزنة.
 * أي رابط آخر (نطاق مختلف أو مسار صحيح أصلاً) يبقى كما هو.
 */
export function officialWebLink(u: string): string {
  try {
    const url = new URL(u);
    if (url.protocol !== "https:" || !SITE_HOSTS.has(url.hostname)) return u;
    const p = url.pathname;
    if (p === "/" || p.toLowerCase() === PREFIX.toLowerCase() || p.toLowerCase().startsWith(`${PREFIX.toLowerCase()}/`)) return u;
    return webUrl(p) + url.search + url.hash;
  } catch {
    return u;
  }
}
