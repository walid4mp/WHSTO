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

const api = process.env.WHSTO_API_URL ?? "http://localhost:4000";
export default defineConfig({
  plugins: [react(), spaFallback()],
  server: { port: 5173, proxy: { "/v1": api, "/realtime": { target: api, ws: true }, "/health": api } },
  build: { target: "es2022", sourcemap: true, chunkSizeWarningLimit: 900 },
});
