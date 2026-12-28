/**
 * WHSTO SOCIAL على https://www.whsto.com/WHSTO.SOCIAL
 *
 * الصفحة الرئيسية whsto.com تبقى على GitHub Pages كما هي. هذا الـ Worker يعمل فقط على المسارات
 * ‎/WHSTO.SOCIAL*‎ (حسب Routes في wrangler.toml) ويخدم ملفات الموقع من Cloudflare نفسها (ربط ASSETS)،
 * أو يمررها إلى موقع WHSTO SOCIAL على Render إن لم يكن الربط موجوداً. لا يتأثر أي مسار آخر في whsto.com.
 *  - النطاق المعتمد: www.whsto.com (whsto.com/WHSTO.SOCIAL… يُحوَّل إليه بـ 301 حتى تبقى الجلسة في نطاق واحد).
 *  - أي كتابة أخرى للاسم (whsto.social، Whsto.Social…) تُحوَّل إلى ‎/WHSTO.SOCIAL‎.
 *  - ملفات البناء (‎/WHSTO.SOCIAL/assets/…‎ بأسماء مُجزّأة) تُخزَّن طويلاً، وصفحة التطبيق لا تُخزَّن حتى يظهر كل تحديث فوراً.
 * لا أسرار هنا: الخادم (API) على نطاقه الخاص ويتعامل معه المتصفح مباشرة.
 */
const PREFIX = "/WHSTO.SOCIAL";

/**
 * Android App Links: https://www.whsto.com/.well-known/assetlinks.json
 * GitHub Pages (خلف www) يحوّل كل شيء إلى whsto.com بـ 301، وأندرويد لا يتبع التحويل عند التحقق،
 * لذا يخدم الـ Worker هذا الملف مباشرة. البصمة هي SHA-256 لشهادة توقيع APK من EAS (مأخوذة من ملف APK موقّع فعلياً).
 * عند النشر على Google Play تضاف بصمة "App signing key" من Play Console في ANDROID_CERT_SHA256 (مفصولة بفواصل).
 * apple-app-site-association غير مُفعّل بعد: يحتاج Apple Team ID ولا نخترعه.
 */
const ANDROID_PACKAGE = "com.whsto.app";
const ANDROID_CERTS = "3E:A4:ED:F4:6B:1F:23:B4:6A:97:87:AB:1D:4E:E2:9E:4B:7A:FA:27:4B:1F:4F:10:0D:45:58:50:A6:88:AB:11";

function assetLinks(env) {
  const certs = (env.ANDROID_CERT_SHA256 || ANDROID_CERTS).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const body = [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: certs } }];
  return new Response(JSON.stringify(body, null, 2) + "\n", { headers: { "content-type": "application/json", "cache-control": "public, max-age=3600", "x-whsto-social": "1" } });
}

/**
 * يخدم ملفات البناء من apps/web/dist (المجلد WHSTO.SOCIAL داخله). مسارات الصفحات بلا امتداد تعيد صفحة التطبيق بحالة 200.
 * ملفات assets بأسماء مُجزّأة تُخزَّن سنة، وصفحة التطبيق لا تُخزَّن حتى يظهر كل تحديث فوراً.
 */
async function serveAsset(request, env, url, path) {
  const isPage = !/\.[a-z0-9]{2,12}$/i.test(path);
  let res = await env.ASSETS.fetch(new Request(new URL(path + url.search, url.origin), request));
  // صفحة مجلد (مثل /WHSTO.SOCIAL/) أو مسار داخل التطبيق: صفحة التطبيق
  if (isPage && (res.status === 404 || res.status === 307 || res.status === 308 || path.endsWith("/"))) {
    res = await env.ASSETS.fetch(new Request(new URL(PREFIX + "/index.html", url.origin), request));
    if (res.status >= 300 && res.status < 400) res = await env.ASSETS.fetch(new Request(new URL(PREFIX + "/", url.origin), request));
  }
  const out = new Response(res.body, res);
  const isAsset = path.startsWith(PREFIX + "/assets/") && /-[A-Za-z0-9_-]{8}\.(js|css|woff2?|png|svg|jpg|webp|mp3)$/.test(path);
  const html = (out.headers.get("content-type") || "").includes("text/html");
  if (res.ok) out.headers.set("cache-control", isAsset ? "public, max-age=31536000, immutable" : html ? "no-cache" : "public, max-age=3600");
  out.headers.set("x-whsto-social", "2");
  return out;
}

export default {
  async fetch(request, env) {
    const upstream = (env.UPSTREAM || "https://whsto-2d89.onrender.com").replace(/\/$/, "");
    const canonical = env.CANONICAL_HOST || "www.whsto.com";
    const url = new URL(request.url);
    if (url.pathname === "/.well-known/assetlinks.json" && (request.method === "GET" || request.method === "HEAD")) return assetLinks(env);
    const lower = url.pathname.toLowerCase();
    if (lower !== PREFIX.toLowerCase() && !lower.startsWith(PREFIX.toLowerCase() + "/")) return fetch(request); // ليس لنا
    let path = PREFIX + url.pathname.slice(PREFIX.length);
    if (path === PREFIX) path = PREFIX + "/";
    // CANONICAL_HOST = "*" (للاختبار المحلي فقط) يُبقي النطاق كما هو
    const host = canonical === "*" ? url.host : canonical;
    if (url.host !== host || path !== url.pathname) return Response.redirect(`${url.protocol}//${host}${path}${url.search}`, 301);
    // ملفات الموقع على Cloudflare نفسها (Workers Static Assets): لا اعتماد على Render للواجهة.
    // بلا ربط ASSETS (نسخة قديمة) نعود إلى تمرير الطلب إلى Render كما كان.
    if (env.ASSETS && (request.method === "GET" || request.method === "HEAD")) return serveAsset(request, env, url, path);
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
