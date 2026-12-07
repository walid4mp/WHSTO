import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const api = process.env.WHSTO_API_URL ?? "http://localhost:4000";
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/v1": api, "/realtime": { target: api, ws: true }, "/health": api } },
  build: { target: "es2022", sourcemap: true, chunkSizeWarningLimit: 900 },
});
