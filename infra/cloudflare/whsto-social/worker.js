/**
 * WHSTO SOCIAL على https://www.whsto.com/WHSTO.SOCIAL
 *
 * الصفحة الرئيسية whsto.com تبقى على GitHub Pages كما هي. هذا الـ Worker يعمل فقط على المسارات
 * ‎/WHSTO.SOCIAL*‎ (حسب Routes في wrangler.toml) ويمررها كما هي إلى موقع WHSTO SOCIAL على Render،
 * فلا يتأثر أي مسار آخر في whsto.com.
 *  - النطاق المعتمد: www.whsto.com (whsto.com/WHSTO.SOCIAL… يُحوَّل إليه بـ 301 حتى تبقى الجلسة في نطاق واحد).
 *  - أي كتابة أخرى للاسم (whsto.social، Whsto.Social…) تُحوَّل إلى ‎/WHSTO.SOCIAL‎.
 *  - ملفات البناء (‎/WHSTO.SOCIAL/assets/…‎ بأسماء مُجزّأة) تُخزَّن طويلاً، وصفحة التطبيق لا تُخزَّن حتى يظهر كل تحديث فوراً.
 * لا أسرار هنا: الخادم (API) على نطاقه الخاص ويتعامل معه المتصفح مباشرة.
 */
const PREFIX = "/WHSTO.SOCIAL";

export default {
  async fetch(request, env) {
    const upstream = (env.UPSTREAM || "https://whsto-2d89.onrender.com").replace(/\/$/, "");
    const canonical = env.CANONICAL_HOST || "www.whsto.com";
    const url = new URL(request.url);
    const lower = url.pathname.toLowerCase();
    if (lower !== PREFIX.toLowerCase() && !lower.startsWith(PREFIX.toLowerCase() + "/")) return fetch(request); // ليس لنا
    let path = PREFIX + url.pathname.slice(PREFIX.length);
    if (path === PREFIX) path = PREFIX + "/";
    // CANONICAL_HOST = "*" (للاختبار المحلي فقط) يُبقي النطاق كما هو
    const host = canonical === "*" ? url.host : canonical;
    if (url.host !== host || path !== url.pathname) return Response.redirect(`${url.protocol}//${host}${path}${url.search}`, 301);
    const target = new URL(upstream + path + url.search);
    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.set("x-forwarded-host", url.host);
    const init = { method: request.method, headers, redirect: "manual" };
    if (!["GET", "HEAD"].includes(request.method)) init.body = request.body;
    const res = await fetch(target.toString(), init);
    // Render يعيد صفحة التطبيق (404.html) بحالة 404 لمسارات الصفحات مثل ‎/WHSTO.SOCIAL/home: هي صفحة صحيحة فنعيدها بـ 200.
    // أما الملفات المفقودة فعلاً (بامتداد) فتبقى 404.
    const isPage = !/\.[a-z0-9]{2,5}$/i.test(path);
    const html = (res.headers.get("content-type") || "").includes("text/html");
    const out = new Response(res.body, { status: res.status === 404 && isPage && html ? 200 : res.status, statusText: res.statusText, headers: res.headers });
    const loc = out.headers.get("location");
    if (loc && loc.startsWith(upstream)) out.headers.set("location", url.origin + loc.slice(upstream.length));
    const isAsset = path.startsWith(PREFIX + "/assets/") && /-[A-Za-z0-9_-]{8}\.(js|css|woff2?|png|svg|jpg|webp|mp3)$/.test(path);
    out.headers.set("cache-control", isAsset ? "public, max-age=31536000, immutable" : (out.headers.get("content-type") || "").includes("text/html") ? "no-cache" : "public, max-age=3600");
    out.headers.set("x-whsto-social", "1");
    return out;
  },
};
