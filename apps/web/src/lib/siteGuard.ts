/**
 * نسخة من الموقع بُنيت دون عنوان للخادم (VITE_API_URL) تطلب الخادم من نطاقها نفسه.
 * إن لم يكن خلف هذا النطاق خادم فعلاً (موقع ثابت قديم أو مكرر مثلاً) فكل الطلبات تفشل ويبدو الموقع قديماً أو معطلاً،
 * فنحوّل الزائر إلى الموقع الرسمي مع الإبقاء على الصفحة المطلوبة.
 * لا يحدث هذا في التطوير ولا على localhost ولا عند ضبط VITE_API_URL، ولا حين يكون الخادم موجوداً
 * لكنه نائم أو متعطل مؤقتاً (502/503): التحويل فقط عند غياب الخادم تماماً (404 أو صفحة HTML بدل JSON).
 */
const OFFICIAL_SITE = ((import.meta.env.VITE_SITE_URL as string | undefined) ?? "https://www.whsto.com/WHSTO.SOCIAL").replace(/\/$/, "");
const OFFICIAL_ORIGIN = new URL(OFFICIAL_SITE).origin;

export function redirectIfNoApi() {
  if (!import.meta.env.PROD || import.meta.env.VITE_API_URL) return;
  const { hostname, origin, pathname, search, hash } = window.location;
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) || origin === OFFICIAL_ORIGIN) return;
  fetch("/health", { cache: "no-store" }).then((r) => {
    const html = (r.headers.get("content-type") ?? "").includes("text/html");
    if (r.status === 404 || (r.ok && html)) window.location.replace(OFFICIAL_SITE + (pathname.replace(/^\/WHSTO\.SOCIAL(?=\/|$)/i, "") || "/") + search + hash);
  }, () => {});
}
