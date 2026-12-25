/**
 * مسارات الذكاء الاصطناعي في المراسلة — جاهزة لربط مزوّد مستقبلي دون تعديل نظام المراسلة.
 * لا مزوّد مسجّل الآن: /ai/chat/capabilities يعيد كل الميزات false، وبقية المسارات تعيد 503 ai_unavailable.
 * لا تُخزَّن أي نتيجة، ولا تُرسل أي رسالة تلقائياً (الردود المقترحة يرسلها المستخدم بنفسه إن شاء).
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { AppError } from "../lib/errors.js";
import { mediaView } from "./media.js";
import { db, schema } from "../db/index.js";
import { eq } from "drizzle-orm";
import { aiSafeContext, aiSafeMessage, chatAiCapabilities, getChatAiProvider, hasFeature, type ChatAiFeature, type ChatAiProvider } from "../lib/chatAi/index.js";

const RL = { rateLimit: { max: 20, timeWindow: "1 minute" } };
const LOCALES = ["ar", "en", "fr"] as const;
const ctxBody = z.object({ limit: z.number().int().min(1).max(200).optional(), locale: z.enum(LOCALES).optional() });

function need(f: ChatAiFeature): ChatAiProvider {
  const p = getChatAiProvider();
  if (!p || !hasFeature(f)) throw new AppError(503, "ai_unavailable");
  return p;
}
/** نص المزوّد يُقصّ ويُنظّف قبل إعادته؛ المزوّد لا يُوثق به أكثر من أي مدخل خارجي */
const clean = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const body = (req: FastifyRequest) => req.body ?? {};

export default async function chatAiRoutes(app: FastifyInstance) {
  app.get("/ai/chat/capabilities", { preHandler: requireAuth }, async () => chatAiCapabilities());

  app.post("/conversations/:id/ai/summary", { preHandler: requireAuth, config: RL }, async (req) => {
    const p = need("summary");
    const { id } = parse(idParam, req.params);
    const o = parse(ctxBody, body(req));
    const ctx = await aiSafeContext(req, me(req).id, id, o);
    const r = await p.summarize!(ctx);
    return { summary: clean(r?.summary, 4000), basedOn: ctx.messages.length };
  });

  app.post("/conversations/:id/ai/smart-replies", { preHandler: requireAuth, config: RL }, async (req) => {
    const p = need("smartReplies");
    const { id } = parse(idParam, req.params);
    const o = parse(ctxBody.extend({ max: z.number().int().min(1).max(5).default(3) }), body(req));
    const ctx = await aiSafeContext(req, me(req).id, id, { limit: o.limit ?? 30, locale: o.locale });
    const r = await p.suggestReplies!(ctx, { max: o.max });
    return { replies: (Array.isArray(r?.replies) ? r.replies : []).map((x) => clean(x, 300)).filter(Boolean).slice(0, o.max) };
  });

  app.post("/conversations/:id/ai/extract", { preHandler: requireAuth, config: RL }, async (req) => {
    const p = need("extract");
    const { id } = parse(idParam, req.params);
    const o = parse(ctxBody, body(req));
    const ctx = await aiSafeContext(req, me(req).id, id, o);
    const ids = new Set(ctx.messages.map((m) => m.id));
    const r = await p.extract!(ctx);
    // روابط الرسائل مقبولة فقط إن كانت من السياق المُمرَّر
    const ref = (mid: unknown) => (typeof mid === "string" && ids.has(mid) ? mid : undefined);
    return {
      tasks: (Array.isArray(r?.tasks) ? r.tasks : []).slice(0, 50).map((x) => ({ text: clean(x?.text, 500), messageId: ref(x?.messageId), due: typeof x?.due === "string" ? x.due.slice(0, 40) : null })).filter((x) => x.text),
      highlights: (Array.isArray(r?.highlights) ? r.highlights : []).slice(0, 50).map((x) => ({ text: clean(x?.text, 500), messageId: ref(x?.messageId) })).filter((x) => x.text),
    };
  });

  app.post("/conversations/:id/ai/search", { preHandler: requireAuth, config: RL }, async (req) => {
    const p = need("searchAssist");
    const { id } = parse(idParam, req.params);
    const o = parse(ctxBody.extend({ query: z.string().trim().min(2).max(300) }), body(req));
    const ctx = await aiSafeContext(req, me(req).id, id, { limit: o.limit ?? 200, locale: o.locale });
    const ids = new Set(ctx.messages.map((m) => m.id));
    const r = await p.searchAssist!(ctx, o.query);
    return { messageIds: [...new Set((Array.isArray(r?.messageIds) ? r.messageIds : []).filter((x) => typeof x === "string" && ids.has(x)))].slice(0, 50) };
  });

  app.post("/messages/:id/ai/translate", { preHandler: requireAuth, config: RL }, async (req) => {
    const p = need("translate");
    const { id } = parse(idParam, req.params);
    const o = parse(z.object({ target: z.enum(LOCALES) }), body(req));
    const m = await aiSafeMessage(req, me(req).id, id);
    if (!m.body?.trim()) throw new AppError(400, "ai_not_allowed");
    const r = await p.translate!({ text: m.body, target: o.target, source: null });
    return { messageId: id, target: o.target, text: clean(r?.text, 8000), source: typeof r?.source === "string" ? r.source.slice(0, 10) : null };
  });

  app.post("/messages/:id/ai/transcribe", { preHandler: requireAuth, config: RL }, async (req) => {
    const p = need("transcribe");
    const { id } = parse(idParam, req.params);
    const o = parse(z.object({ locale: z.enum(LOCALES).optional() }), body(req));
    const m = await aiSafeMessage(req, me(req).id, id, ["audio"]);
    const [md] = m.mediaId ? await db.select().from(schema.media).where(eq(schema.media.id, m.mediaId)) : [];
    // رابط موقّع قصير العمر للملف الصوتي فقط، يُعطى للمزوّد وقت الطلب ولا يُخزَّن
    const v = md && md.status === "ready" ? mediaView(md, { ttlSec: 300, noStore: true }) : null;
    const audioUrl = v ? (v.urls.audio ?? Object.values(v.urls)[0]) : null;
    if (!md || !audioUrl) throw new AppError(400, "ai_not_allowed");
    const r = await p.transcribe!({ audioUrl, mimeType: md.mime ?? null, durationMs: (m.meta as { durationMs?: number }).durationMs ?? md.durationMs ?? null, locale: o.locale ?? "ar" });
    return { messageId: id, text: clean(r?.text, 8000), language: typeof r?.language === "string" ? r.language.slice(0, 10) : null };
  });
}
