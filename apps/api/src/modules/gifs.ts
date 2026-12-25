import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { config } from "../config.js";
import { requireAuth } from "../lib/auth.js";
import { parse } from "../lib/validate.js";
import { AppError } from "../lib/errors.js";

/**
 * بحث GIF للمحادثات عبر Giphy أو Tenor (حسب المفتاح المضبوط). المفتاح لا يغادر الخادم أبداً.
 * النتائج تقتصر على روابط media*.giphy.com أو media.tenor.com، وهي نفسها التي يقبلها إرسال رسالة GIF.
 * دون مفتاح: ‎/chat/capabilities‎ يعيد gif=false فتخفي الواجهات الزر، و‎/gifs/*‎ يعيد 503 gif_unavailable.
 */
type Gif = { id: string; url: string; preview: string; width: number; height: number; title: string };
const OK_URL = /^https:\/\/(media\d?\.giphy\.com|media\.tenor\.com)\//;

export function gifProvider(): "giphy" | "tenor" | null {
  return config.GIPHY_API_KEY ? "giphy" : config.TENOR_API_KEY ? "tenor" : null;
}

async function fetchGifs(q: string | null, limit: number, locale: string): Promise<Gif[]> {
  const p = gifProvider();
  if (!p) throw new AppError(503, "gif_unavailable", "GIF provider not configured");
  const lang = locale.slice(0, 2);
  let url: string;
  if (p === "giphy") {
    const base = config.GIF_API_BASE ?? "https://api.giphy.com";
    const qs = new URLSearchParams({ api_key: config.GIPHY_API_KEY!, limit: String(limit), rating: "pg-13", lang });
    if (q) qs.set("q", q);
    url = `${base}/v1/gifs/${q ? "search" : "trending"}?${qs}`;
  } else {
    const base = config.GIF_API_BASE ?? "https://tenor.googleapis.com";
    const qs = new URLSearchParams({ key: config.TENOR_API_KEY!, limit: String(limit), contentfilter: "medium", locale: lang, media_filter: "gif,tinygif" });
    if (q) qs.set("q", q);
    url = `${base}/v2/${q ? "search" : "featured"}?${qs}`;
  }
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new AppError(502, "gif_provider_error", `GIF provider ${r.status}`);
    const j = (await r.json()) as any;
    const out: Gif[] = p === "giphy"
      ? (j.data ?? []).map((g: any) => ({ id: String(g.id), url: g.images?.downsized_medium?.url ?? g.images?.original?.url, preview: g.images?.fixed_width_small?.url ?? g.images?.fixed_width?.url, width: Number(g.images?.fixed_width?.width ?? 200), height: Number(g.images?.fixed_width?.height ?? 200), title: String(g.title ?? "") }))
      : (j.results ?? []).map((g: any) => ({ id: String(g.id), url: g.media_formats?.gif?.url, preview: g.media_formats?.tinygif?.url ?? g.media_formats?.gif?.url, width: Number(g.media_formats?.tinygif?.dims?.[0] ?? 200), height: Number(g.media_formats?.tinygif?.dims?.[1] ?? 200), title: String(g.content_description ?? "") }));
    return out.filter((g) => g.url && OK_URL.test(g.url) && (!g.preview || OK_URL.test(g.preview)));
  } catch (e) {
    if (e instanceof AppError) throw e;
    throw new AppError(502, "gif_provider_error", "GIF provider unreachable");
  } finally { clearTimeout(tm); }
}

export default async function gifRoutes(app: FastifyInstance) {
  /** ما تستطيع واجهة المحادثة عرضه فعلاً على هذا الخادم */
  app.get("/chat/capabilities", { preHandler: requireAuth }, async () => ({ gif: !!gifProvider(), gifProvider: gifProvider() }));
  const q = z.object({ q: z.string().trim().max(80).optional(), limit: z.coerce.number().int().min(1).max(40).default(24), locale: z.string().max(10).default("en") });
  app.get("/gifs/search", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const b = parse(q, req.query);
    return { items: await fetchGifs(b.q || null, b.limit, b.locale) };
  });
}
