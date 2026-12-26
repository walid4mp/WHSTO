import type { FastifyInstance, FastifyReply } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { currencyExponent, LOCALES } from "@whsto/store-api";
import { config } from "../../config.js";
import { withPublic } from "../context.js";
import { publicProducts, publicStore } from "../lib.js";
import * as T from "../schema.js";

/**
 * صفحات صغيرة لمن لا يشغّل JavaScript: معاينة الروابط في تطبيقات المراسلة، ومحركات البحث.
 * الموقع نفسه ثابت، فتحويل هذه الزواحف إلى هنا قرار استضافة (انظر docs/STORE.md).
 */
const P = T.products, S = T.stores, WEB = config.STORE_WEB_URL.replace(/\/$/, "");
const listed = and(eq(S.status, "active"), eq(S.moderation, "ok"), eq(S.marketplaceVisible, true), eq(S.marketplaceStatus, "approved"));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
type Text = Record<string, string | undefined>;
/** لغة النص المعروض: المطلوبة ثم الأساسية ثم أي لغة كُتبت */
const lang = (t: Text, ...want: Array<string | undefined>) => [...want, ...LOCALES].find((l): l is string => !!l && !!t[l]?.trim());
const cut = (s: string, n: number) => { const x = s.replace(/\s+/g, " ").trim(), c = [...x]; return c.length > n ? `${c.slice(0, n - 1).join("").trimEnd()}…` : x; };

type Page = { path: string; title: string; about: string; image: string | null; lang: string; type: "website" | "product"; index: boolean; data: object };
function send(reply: FastifyReply, p: Page) {
  const url = WEB + p.path, meta = (k: string, v: string, a = "property") => `<meta ${a}="${k}" content="${esc(v)}">`;
  return reply.type("text/html; charset=utf-8").header("cache-control", "public, max-age=300").send(`<!doctype html><html lang="${esc(p.lang)}" dir="${p.lang === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(p.title)}</title>
${[meta("description", p.about, "name"), ...(p.index ? [] : [meta("robots", "noindex", "name")]), meta("og:site_name", "WHSTO STORE"), meta("og:type", p.type), meta("og:title", p.title), meta("og:description", p.about), meta("og:url", url), ...(p.image ? [meta("og:image", p.image)] : []), meta("twitter:card", p.image ? "summary_large_image" : "summary", "name")].join("\n")}
<link rel="canonical" href="${esc(url)}"><script type="application/ld+json">${JSON.stringify(p.data).replace(/</g, "\\u003c")}</script></head>
<body><h1>${esc(p.title)}</h1>${p.image ? `<img src="${esc(p.image)}" alt="${esc(p.title)}">` : ""}<p>${esc(p.about)}</p><a href="${esc(url)}">WHSTO STORE</a></body></html>`);
}
const gone = (reply: FastifyReply) => reply.code(404).type("text/html; charset=utf-8").send(`<!doctype html><html><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>WHSTO STORE</title></head><body><a href="${esc(WEB)}">WHSTO STORE</a></body></html>`);
const zLang = z.object({ lang: z.enum(LOCALES).optional().catch(undefined) });

export default async function previewRoutes(app: FastifyInstance) {
  app.get<{ Params: { slug: string } }>("/preview/s/:slug", async (req, reply) => {
    const slug = z.string().regex(/^[a-z0-9-]{1,64}$/).safeParse(req.params.slug); if (!slug.success) return gone(reply);
    const s = await withPublic(async ({ tx }) => (await tx.select({ s: S }).from(T.storeSlugs).innerJoin(S, eq(S.id, T.storeSlugs.storeId)).where(and(eq(T.storeSlugs.slug, slug.data), eq(S.status, "active"))))[0]?.s);
    if (!s) return gone(reply);
    const v = publicStore(s), l = lang(v.description, zLang.parse(req.query).lang, v.defaultLocale), about = cut((l && v.description[l as keyof typeof v.description]) || v.name, 200), image = v.coverUrl ?? v.logoUrl;
    return send(reply, { path: `/s/${v.slug}`, title: v.name, about, image, lang: l ?? v.defaultLocale, type: "website", index: s.marketplaceVisible && s.marketplaceStatus === "approved" && s.moderation === "ok", data: { "@context": "https://schema.org", "@type": "Store", name: v.name, url: `${WEB}/s/${v.slug}`, ...(image ? { image } : {}), address: { "@type": "PostalAddress", addressCountry: v.country } } });
  });
  app.get<{ Params: { id: string } }>("/preview/p/:id", async (req, reply) => {
    const id = z.uuid().safeParse(req.params.id); if (!id.success) return gone(reply);
    const r = await withPublic(async ({ tx }) => {
      const [x] = await tx.select({ p: P, s: S }).from(P).innerJoin(S, eq(S.id, P.storeId)).where(and(eq(P.id, id.data), eq(P.status, "active"), eq(P.moderation, "ok"), eq(S.status, "active")));
      return x && { p: (await publicProducts(tx, [x]))[0]!, s: x.s };
    });
    if (!r) return gone(reply);
    const { p, s } = r, l = lang(p.title, zLang.parse(req.query).lang, s.defaultLocale) as keyof typeof p.title | undefined, title = (l && p.title[l]) || s.name, dl = lang(p.description, l, s.defaultLocale) as keyof typeof p.description | undefined, url = `${WEB}/p/${p.id}`;
    const amount = (n: number, c: string) => (n / 10 ** currencyExponent(c)).toFixed(currencyExponent(c));
    return send(reply, {
      path: `/p/${p.id}`, title: `${title} | ${s.name}`, about: cut((dl && p.description[dl]) || `${title}، ${s.name}`, 200), image: p.images[0]?.url ?? null, lang: l ?? s.defaultLocale, type: "product",
      index: s.marketplaceVisible && s.marketplaceStatus === "approved" && s.moderation === "ok",
      data: { "@context": "https://schema.org", "@type": "Product", name: title, url, ...(dl ? { description: cut(p.description[dl]!, 1000) } : {}), ...(p.images.length ? { image: p.images.map((i) => i.url) } : {}),
        offers: p.variants.map((v) => ({ "@type": "Offer", url, price: amount(v.price.amount, v.price.currency), priceCurrency: v.price.currency, availability: `https://schema.org/${v.inStock ? "InStock" : "OutOfStock"}`, seller: { "@type": "Organization", name: s.name } })) },
    });
  });
  /** ما وافقت الإدارة على ظهوره في السوق فقط */
  app.get("/sitemap.xml", async (_req, reply) => {
    const { stores, products } = await withPublic(async ({ tx }) => ({
      stores: await tx.select({ slug: S.slug, at: S.updatedAt }).from(S).where(listed).orderBy(desc(S.createdAt)).limit(10_000),
      products: await tx.select({ id: P.id, at: P.updatedAt }).from(P).innerJoin(S, eq(S.id, P.storeId)).where(and(listed, eq(P.status, "active"), eq(P.moderation, "ok"))).orderBy(desc(P.createdAt)).limit(39_000),
    }));
    const row = (path: string, at?: Date) => `<url><loc>${esc(WEB + path)}</loc>${at ? `<lastmod>${at.toISOString()}</lastmod>` : ""}</url>`;
    return reply.type("application/xml; charset=utf-8").header("cache-control", "public, max-age=3600").send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[row("/"), ...stores.map((s) => row(`/s/${s.slug}`, s.at)), ...products.map((p) => row(`/p/${p.id}`, p.at))].join("\n")}</urlset>`);
  });
}
