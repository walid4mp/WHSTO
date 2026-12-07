import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, inArray, isNull, lte, gte, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { parse } from "../lib/validate.js";
import { notFound } from "../lib/errors.js";

/** واجهات عامة للموقع الرسمي والتطبيقات — محتوى تديره الإدارة */
const PUBLIC_KEYS = ["brand", "contact", "social", "apps", "seo", "home"];

export default async function siteRoutes(app: FastifyInstance) {
  app.get("/site/config", async (_req, reply) => {
    reply.header("cache-control", "public, max-age=60");
    const rows = await db.select().from(schema.siteSettings).where(inArray(schema.siteSettings.key, PUBLIC_KEYS));
    const cfg: Record<string, unknown> = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    // الافتراضي الآمن: لا روابط تحميل حتى تُنشر التطبيقات فعلاً
    const apps = (cfg.apps ?? {}) as { android?: { published?: boolean; url?: string }; ios?: { published?: boolean; url?: string } };
    cfg.apps = { android: apps.android?.published && apps.android.url ? apps.android : { published: false }, ios: apps.ios?.published && apps.ios.url ? apps.ios : { published: false } };
    const flags = await db.select({ key: schema.featureFlags.key, enabled: schema.featureFlags.enabled }).from(schema.featureFlags);
    return { ...cfg, flags: Object.fromEntries(flags.map((f) => [f.key, f.enabled])) };
  });
  app.get("/site/pages/:slug", async (req, reply) => {
    const { slug } = parse(z.object({ slug: z.string().regex(/^[a-z0-9-]{2,64}$/) }), req.params);
    const { locale } = parse(z.object({ locale: z.enum(["ar", "en", "fr"]).default("ar") }), req.query);
    const rows = await db.select().from(schema.sitePages).where(and(eq(schema.sitePages.slug, slug), eq(schema.sitePages.published, true)));
    const page = rows.find((r) => r.locale === locale) ?? rows.find((r) => r.locale === "en") ?? rows[0];
    if (!page) throw notFound();
    reply.header("cache-control", "public, max-age=60");
    return { page: { slug: page.slug, locale: page.locale, title: page.title, body: page.body, updatedAt: page.updatedAt } };
  });
  app.get("/site/announcements", async (req) => {
    const { placement } = parse(z.object({ placement: z.enum(["app", "site"]).default("site") }), req.query);
    const A = schema.announcements;
    const now = new Date();
    return { items: await db.select({ id: A.id, title: A.title, body: A.body, placement: A.placement }).from(A).where(and(eq(A.active, true), inArray(A.placement, [placement, "both"]), or(isNull(A.startsAt), lte(A.startsAt, now)), or(isNull(A.endsAt), gte(A.endsAt, now)))).orderBy(sql`${A.createdAt} DESC`).limit(5) };
  });
}
