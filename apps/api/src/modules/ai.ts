import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { notFound } from "../lib/errors.js";
import { runAi, parseJson, aiConfigured, defaultProvider, AI_FEATURES, featureSettings } from "../lib/ai.js";
import { requireMember } from "./messages.js";

const LANGS = { ar: "Arabic", en: "English", fr: "French", es: "Spanish", de: "German", tr: "Turkish" } as const;
const lim = { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } };

export default async function aiRoutes(app: FastifyInstance) {
  app.get("/ai/status", { preHandler: requireAuth }, async () => {
    const features: Record<string, boolean> = {};
    for (const f of AI_FEATURES) features[f] = aiConfigured() && (await featureSettings(f)).enabled;
    // قدرات غير متوفرة حالياً تُعلن بوضوح بدلاً من محاكاتها
    return { configured: aiConfigured(), provider: defaultProvider(), features, unavailable: { imageGeneration: "requires_image_provider", transcription: "requires_speech_provider" } };
  });

  // المساعد الشخصي مع محادثات محفوظة
  app.get("/ai/conversations", { preHandler: requireAuth }, async (req) => ({
    items: await db.select({ id: schema.aiConversations.id, title: schema.aiConversations.title, updatedAt: schema.aiConversations.updatedAt }).from(schema.aiConversations).where(eq(schema.aiConversations.userId, me(req).id)).orderBy(desc(schema.aiConversations.updatedAt)).limit(50),
  }));
  app.get("/ai/conversations/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [c] = await db.select().from(schema.aiConversations).where(and(eq(schema.aiConversations.id, id), eq(schema.aiConversations.userId, me(req).id)));
    if (!c) throw notFound();
    return { conversation: c };
  });
  app.delete("/ai/conversations/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.aiConversations).where(and(eq(schema.aiConversations.id, id), eq(schema.aiConversations.userId, me(req).id)));
    return { ok: true };
  });
  app.post("/ai/chat", { preHandler: requireVerified, ...lim }, async (req) => {
    const b = parse(z.object({ conversationId: z.string().uuid().optional(), message: z.string().trim().min(1).max(8000), mode: z.enum(["assistant", "support"]).default("assistant") }), req.body);
    const uid = me(req).id;
    let conv = b.conversationId ? (await db.select().from(schema.aiConversations).where(and(eq(schema.aiConversations.id, b.conversationId), eq(schema.aiConversations.userId, uid))))[0] : undefined;
    if (b.conversationId && !conv) throw notFound();
    const history = (conv?.messages ?? []).slice(-30);
    const r = await runAi({ feature: b.mode, userId: uid, locale: me(req).locale, messages: [...history.map((m) => ({ role: m.role, content: m.content })), { role: "user", content: b.message }] });
    const now = new Date().toISOString();
    const msgs = [...(conv?.messages ?? []), { role: "user" as const, content: b.message, at: now }, { role: "assistant" as const, content: r.text, at: now }];
    if (conv) [conv] = await db.update(schema.aiConversations).set({ messages: msgs, updatedAt: new Date() }).where(eq(schema.aiConversations.id, conv.id)).returning();
    else [conv] = await db.insert(schema.aiConversations).values({ userId: uid, title: b.message.slice(0, 80), messages: msgs }).returning();
    return { conversationId: conv.id, reply: r.text };
  });

  // استوديو المحتوى
  app.post("/ai/caption", { preHandler: requireVerified, ...lim }, async (req) => {
    const { description, tone } = parse(z.object({ description: z.string().trim().min(3).max(2000), tone: z.enum(["casual", "professional", "funny", "inspiring", "romantic"]).default("casual") }), req.body);
    const r = await runAi({ feature: "caption", userId: me(req).id, locale: me(req).locale, messages: [{ role: "user", content: `Tone: ${tone}\nPost description: ${description}` }] });
    return { caption: r.text };
  });
  app.post("/ai/hashtags", { preHandler: requireVerified, ...lim }, async (req) => {
    const { text } = parse(z.object({ text: z.string().trim().min(3).max(3000) }), req.body);
    const r = await runAi({ feature: "hashtags", userId: me(req).id, locale: me(req).locale, messages: [{ role: "user", content: text }] });
    return { hashtags: [...new Set((r.text.match(/#[\p{L}\p{N}_]+/gu) ?? []).slice(0, 8))] };
  });
  app.post("/ai/translate", { preHandler: requireVerified, ...lim }, async (req) => {
    const b = parse(z.object({ text: z.string().trim().min(1).max(5000).optional(), messageId: z.string().uuid().optional(), target: z.enum(Object.keys(LANGS) as [keyof typeof LANGS]) }), req.body);
    let text = b.text;
    if (b.messageId) {
      const [m] = await db.select().from(schema.messages).where(eq(schema.messages.id, b.messageId));
      if (!m || m.deletedAt) throw notFound();
      await requireMember(m.conversationId, me(req).id);
      text = m.body ?? "";
    }
    if (!text) throw notFound("nothing_to_translate");
    const r = await runAi({ feature: "translate", userId: me(req).id, locale: me(req).locale, messages: [{ role: "user", content: `Target language: ${LANGS[b.target]}\n\n${text}` }] });
    return { translation: r.text, target: b.target };
  });
  app.post("/ai/writing", { preHandler: requireVerified, ...lim }, async (req) => {
    const b = parse(z.object({ text: z.string().trim().min(1).max(5000), instruction: z.enum(["improve", "shorten", "expand", "formal", "friendly", "fix_grammar"]) }), req.body);
    const r = await runAi({ feature: "writing", userId: me(req).id, locale: me(req).locale, messages: [{ role: "user", content: `Instruction: ${b.instruction}\n\nText:\n${b.text}` }] });
    return { text: r.text };
  });
  app.post("/ai/search", { preHandler: requireAuth, ...lim }, async (req) => {
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(300) }), req.body);
    const r = await runAi({ feature: "search", userId: me(req).id, locale: me(req).locale, messages: [{ role: "user", content: q }] });
    return parseJson<{ query: string; hashtag: string | null }>(r.text) ?? { query: q, hashtag: null };
  });
  // مساعد تحليلات الصانع: يمرر أرقاماً حقيقية من قاعدة البيانات فقط
  app.post("/ai/creator-insights", { preHandler: requireVerified, ...lim }, async (req) => {
    const uid = me(req).id;
    const [stats] = (await db.execute(sql`
      SELECT (SELECT follower_count FROM users WHERE id = ${uid}) AS followers,
        (SELECT count(*)::int FROM follows WHERE followee_id = ${uid} AND created_at > now() - interval '30 days') AS "newFollowers30d",
        (SELECT count(*)::int FROM posts WHERE author_id = ${uid} AND status='published' AND published_at > now() - interval '30 days') AS "posts30d",
        (SELECT coalesce(sum(view_count),0)::int FROM posts WHERE author_id = ${uid} AND published_at > now() - interval '30 days') AS "views30d",
        (SELECT coalesce(sum(like_count),0)::int FROM posts WHERE author_id = ${uid} AND published_at > now() - interval '30 days') AS "likes30d",
        (SELECT coalesce(sum(comment_count),0)::int FROM posts WHERE author_id = ${uid} AND published_at > now() - interval '30 days') AS "comments30d",
        (SELECT coalesce(sum(diamonds_credited),0)::int FROM gift_transactions WHERE receiver_id = ${uid} AND created_at > now() - interval '30 days') AS "giftDiamonds30d"`)).rows;
    const r = await runAi({ feature: "creator_insights", userId: uid, locale: me(req).locale, messages: [{ role: "user", content: `Locale: ${me(req).locale}\nMetrics (last 30 days): ${JSON.stringify(stats)}` }] });
    return { metrics: stats, insights: r.text };
  });
}
