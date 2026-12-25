import { cpSync, copyFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Render (موقع ثابت) يقدّم ‎/404.html لأي مسار غير موجود. وضع نسخة من صفحة التطبيق هناك يجعل الروابط المباشرة
 * وتحديث الصفحة (/login، ‎/u/…، ‎/p/terms…) تفتح التطبيق بدل «Not Found»، حتى قبل ضبط قاعدة
 * إعادة الكتابة ‎/* → /index.html في لوحة Render (وهي الأفضل لأنها تعيد 200).
 */
const spaFallback = (): Plugin => ({
  name: "whsto-spa-404",
  apply: "build",
  enforce: "post",
  generateBundle(_, bundle) {
    const index = bundle["index.html"];
    if (index?.type === "asset") this.emitFile({ type: "asset", fileName: "404.html", source: index.source });
  },
});

/**
 * WHSTO SOCIAL يُبنى تحت ‎/WHSTO.SOCIAL/‎ ليعمل على https://www.whsto.com/WHSTO.SOCIAL (عبر Cloudflare Worker)،
 * ويبقى الرابط القديم على Render يعمل: نضع في جذر dist نسخة من صفحة التطبيق (تحمّل ملفاتها من ‎/WHSTO.SOCIAL/assets)
 * ونسخة من ملفات public لأن نسخ التطبيق الحالية تطلب الهدايا والملصقات من جذر الموقع القديم.
 */
const SOCIAL_BASE = "/WHSTO.SOCIAL/";
const rootMirror = (): Plugin => ({
  name: "whsto-root-mirror",
  apply: "build",
  closeBundle() {
    const out = resolve(__dirname, "dist", SOCIAL_BASE.slice(1, -1));
    const root = resolve(__dirname, "dist");
    if (!existsSync(resolve(out, "index.html"))) return;
    cpSync(resolve(__dirname, "public"), root, { recursive: true });
    for (const f of ["index.html", "404.html"]) copyFileSync(resolve(out, f), resolve(root, f));
  },
});

const api = process.env.WHSTO_API_URL ?? "http://localhost:4000";
export default defineConfig(({ command }) => ({
  // خادم التطوير على الجذر؛ البادئة للبناء فقط
  base: process.env.WHSTO_BASE ?? (command === "build" ? SOCIAL_BASE : "/"),
  plugins: [react(), spaFallback(), rootMirror()],
  server: { port: 5173, proxy: { "/v1": api, "/realtime": { target: api, ws: true }, "/health": api } },
  build: { outDir: `dist${SOCIAL_BASE.slice(0, -1)}`, emptyOutDir: true, target: "es2022", sourcemap: true, chunkSizeWarningLimit: 900 },
}));
