import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** الاستضافة الثابتة تقدّم ‎/404.html للمسارات المباشرة مثل ‎/s/my-shop: نسخة من صفحة التطبيق (كما في موقع WHSTO) */
const spaFallback = (): Plugin => ({
  name: "whsto-spa-404", apply: "build", enforce: "post",
  generateBundle(_, bundle) {
    const index = bundle["index.html"];
    if (index?.type === "asset") this.emitFile({ type: "asset", fileName: "404.html", source: index.source });
  },
});
const api = process.env.WHSTO_API_URL ?? "http://localhost:4000";
const proxy = { "/v1": api };
export default defineConfig({
  plugins: [react(), spaFallback()],
  server: { port: 5174, proxy }, preview: { port: 5174, proxy },
  build: { target: "es2022", sourcemap: true },
});
