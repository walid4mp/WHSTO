/**
 * يولّد site.generated.js: خريطة لكل ملفات الموقع المبني (apps/web/dist/WHSTO.SOCIAL) تُضمَّن داخل الـ Worker نفسه.
 * (رفع ملفات Workers Static Assets يحتاج مفتاح رفع مؤقتاً منفصلاً؛ تضمينها في السكربت يكفي ما دام الموقع مضغوطاً أقل من 3MB.)
 * الاستعمال: ابنِ الموقع أولاً (VITE_API_URL=https://api.whsto.com pnpm --filter @whsto/web build) ثم node build-site.mjs ثم wrangler deploy.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../apps/web/dist/WHSTO.SOCIAL");
if (!fs.existsSync(path.join(root, "index.html"))) throw new Error(`build the site first: ${root}/index.html is missing`);
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json", webmanifest: "application/manifest+json",
  txt: "text/plain; charset=utf-8", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", wav: "audio/wav", svga: "application/octet-stream", lottie: "application/json" };
const TEXT = new Set(["html", "js", "css", "json", "webmanifest", "txt", "svg", "lottie"]);
// نسخة داخل مجلد الـ Worker (site/) حتى تطابقها قواعد الوحدات في wrangler.toml
const site = path.join(here, "site");
fs.rmSync(site, { recursive: true, force: true });
fs.cpSync(root, site, { recursive: true, filter: (f) => !f.endsWith(".map") });
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (!e.name.endsWith(".map")) files.push(p); } })(site);
let imports = "", entries = "", total = 0;
files.sort().forEach((f, i) => {
  const rel = "/" + path.relative(site, f).split(path.sep).join("/");
  const ext = path.extname(f).slice(1).toLowerCase();
  const spec = path.relative(here, f).split(path.sep).join("/");
  imports += `import f${i} from ${JSON.stringify((spec.startsWith(".") ? "" : "./") + spec)};\n`;
  entries += `  ${JSON.stringify(rel)}: { body: f${i}, type: ${JSON.stringify(TYPES[ext] ?? "application/octet-stream")} },\n`;
  total += fs.statSync(f).size;
  if (!TEXT.has(ext) && !TYPES[ext]) console.warn("unknown type:", rel);
});
fs.writeFileSync(path.join(here, "site.generated.js"), `// مولَّد بواسطة build-site.mjs — لا تعدّله يدوياً\n${imports}\nexport default {\n${entries}};\n`);
console.log(`site.generated.js: ${files.length} files, ${(total / 1e6).toFixed(1)} MB raw`);
