/**
 * WHSTO SOCIAL يعمل تحت مسارين في الوقت نفسه:
 *  - الرسمي: https://www.whsto.com/WHSTO.SOCIAL/… (عبر Cloudflare Worker يمرر المسار إلى Render)
 *  - القديم: https://whsto-2d89.onrender.com/… (يبقى أثناء الانتقال، وتستعمله نسخ التطبيق الحالية)
 * ملفات البناء تُخدم دائماً من ‎/WHSTO.SOCIAL/‎ (موجودة فعلياً على Render)، أما مسارات الصفحات فتتبع العنوان المفتوح.
 */
export const SOCIAL_PREFIX = "/WHSTO.SOCIAL";
const p = typeof location === "undefined" ? "" : location.pathname;
export const ROUTE_BASE = p === SOCIAL_PREFIX || p.startsWith(`${SOCIAL_PREFIX}/`) ? SOCIAL_PREFIX : "";
/** ملف من مجلد public (أيقونات، أصوات، هدايا) */
export const pub = (path: string) => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${path}`;
/** رابط كامل لصفحة داخل الموقع (للمشاركة والنسخ والدفع) */
export const siteUrl = (path: string) => `${location.origin}${ROUTE_BASE}${path}`;
