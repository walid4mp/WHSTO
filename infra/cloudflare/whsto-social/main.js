/**
 * نقطة الدخول المنشورة: worker.js نفسه، مع ربط ASSETS يقرأ ملفات الموقع المضمّنة في السكربت (site.generated.js).
 * المسارات في الخريطة نسبية إلى ‎/WHSTO.SOCIAL‎.
 */
import worker from "./worker.js";
import SITE from "./site.generated.js";

const PREFIX = "/WHSTO.SOCIAL";
const ASSETS = {
  async fetch(request) {
    const p = new URL(request.url).pathname;
    const f = p.startsWith(PREFIX + "/") ? SITE[p.slice(PREFIX.length)] : undefined;
    if (!f) return new Response("Not found", { status: 404 });
    return new Response(request.method === "HEAD" ? null : f.body, { headers: { "content-type": f.type } });
  },
};

export default {
  fetch(request, env, ctx) { return worker.fetch(request, { ...env, ASSETS }, ctx); },
};
