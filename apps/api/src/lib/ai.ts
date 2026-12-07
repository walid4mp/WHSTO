import Anthropic from "@anthropic-ai/sdk";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { badRequest, tooMany, unavailable } from "./errors.js";

/**
 * بوابة الذكاء الاصطناعي في WHSTO.
 * - المفاتيح على الخادم فقط (ANTHROPIC_API_KEY).
 * - الإعدادات (النموذج، التفعيل، الحد اليومي) لكل ميزة من جدول ai_settings عبر لوحة الإدارة.
 * - كل استدعاء يُسجَّل في ai_usage مع الرموز والتكلفة التقديرية والزمن والحالة.
 */
export const AI_FEATURES = ["assistant", "caption", "hashtags", "translate", "writing", "support", "moderation", "creator_insights", "search"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

const DEFAULT_MODEL = "claude-opus-5-5";
// أسعار تقديرية بالدولار لكل مليون رمز (للمراقبة فقط) — يمكن تحديثها
const PRICES: Record<string, { in: number; out: number }> = {
  "claude-opus-5-5": { in: 4, out: 20 }, "claude-sonnet-5-5": { in: 2, out: 10 }, "claude-haiku-5-5": { in: 0.1, out: 0.5 },
  "claude-fable-5-2": { in: 8, out: 40 },
};
const DEFAULT_PROMPTS: Record<AiFeature, string> = {
  assistant: "You are WHSTO AI, the helpful assistant inside the WHSTO social network (tagline: Connect. Create. Belong.). Reply in the user's language (Arabic, English or French). Be concise, warm and accurate. Never invent facts about users or the platform.",
  caption: "You write short, engaging social media captions. Reply with the caption only, in the same language as the user's description, max 220 characters, no hashtags.",
  hashtags: "Suggest up to 8 relevant hashtags for the post. Reply with hashtags only, space separated, each starting with #, no explanation.",
  translate: "Translate the user's text into the requested target language. Reply with the translation only. Preserve emojis, mentions and hashtags.",
  writing: "Improve the user's text for clarity and tone as instructed. Reply with the rewritten text only, same language unless told otherwise.",
  support: "You are WHSTO customer support. Help users with account, privacy, safety, wallet and app questions. If an action requires a human (refunds, bans, verification decisions), say that a support ticket will be reviewed by the team and never promise outcomes. Reply in the user's language.",
  moderation: "You are a content safety classifier for a social network. Classify the text. Reply with JSON only: {\"verdict\":\"allow\"|\"review\"|\"block\",\"categories\":[...],\"reason\":\"...\"}. Block only clear violations (credible threats, sexual content involving minors, doxxing, scams). Use review for borderline content.",
  creator_insights: "You are an analytics assistant for creators. You receive real metrics as JSON. Explain them in plain language and give 3 concrete, honest suggestions. Never invent numbers not present in the data. Reply in the user's language.",
  search: "Rewrite the user's natural-language search into a short keyword query (max 6 words) and an optional hashtag. Reply with JSON only: {\"query\":\"...\",\"hashtag\":null|\"...\"}.",
};

let client: Anthropic | null = null;
function anthropic() {
  if (!config.ANTHROPIC_API_KEY) throw unavailable("ai_not_configured", "ANTHROPIC_API_KEY is not set");
  client ??= new Anthropic({ apiKey: config.ANTHROPIC_API_KEY });
  return client;
}
export const aiConfigured = () => !!config.ANTHROPIC_API_KEY;

export async function featureSettings(feature: AiFeature) {
  const [s] = await db.select().from(schema.aiSettings).where(eq(schema.aiSettings.feature, feature));
  return s ?? { feature, provider: "anthropic", model: DEFAULT_MODEL, enabled: true, dailyUserLimit: feature === "moderation" ? 100000 : 50, maxOutputTokens: 1024, systemPrompt: null };
}

async function log(entry: typeof schema.aiUsage.$inferInsert) { await db.insert(schema.aiUsage).values(entry).catch(() => {}); }

export async function runAi(o: { feature: AiFeature; userId: string | null; messages: Anthropic.Beta.BetaMessageParam[]; system?: string; locale?: string }) {
  const s = await featureSettings(o.feature);
  if (!s.enabled) throw unavailable("ai_feature_disabled", o.feature);
  if (s.provider !== "anthropic") throw unavailable("ai_provider_not_supported", s.provider);
  if (o.userId) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.aiUsage).where(and(eq(schema.aiUsage.userId, o.userId), eq(schema.aiUsage.feature, o.feature), gt(schema.aiUsage.createdAt, new Date(Date.now() - 86400_000)), sql`${schema.aiUsage.status} IN ('ok','error')`));
    if (n >= s.dailyUserLimit) {
      await log({ userId: o.userId, feature: o.feature, provider: s.provider, model: s.model, status: "limited" });
      throw tooMany("ai_daily_limit_reached");
    }
  }
  const started = Date.now();
  const system = [s.systemPrompt ?? DEFAULT_PROMPTS[o.feature], o.system].filter(Boolean).join("\n\n");
  try {
    const res = await anthropic().beta.messages.create({
      model: s.model, max_tokens: s.maxOutputTokens, system, messages: o.messages,
      // عند رفض الطلب لأسباب السلامة يُعاد تشغيله تلقائياً على نموذج بديل مناسب
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    });
    const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("").trim();
    const p = PRICES[res.model] ?? PRICES[s.model] ?? { in: 0, out: 0 };
    const cost = Math.round(res.usage.input_tokens * p.in + res.usage.output_tokens * p.out); // micros USD
    const refused = res.stop_reason === "refusal";
    await log({ userId: o.userId, feature: o.feature, provider: "anthropic", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, costMicros: cost, status: refused ? "blocked" : "ok", latencyMs: Date.now() - started });
    if (refused) throw badRequest("ai_refused");
    return { text, model: res.model, usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      await log({ userId: o.userId, feature: o.feature, provider: "anthropic", model: s.model, status: "error", error: `${e.status}: ${e.message}`.slice(0, 500), latencyMs: Date.now() - started });
      if (e instanceof Anthropic.RateLimitError) throw tooMany("ai_provider_rate_limited");
      throw unavailable("ai_provider_error", String(e.status));
    }
    throw e;
  }
}

export function parseJson<T>(text: string): T | null {
  const m = text.match(/\{[\s\S]*\}/);
  try { return m ? (JSON.parse(m[0]) as T) : null; } catch { return null; }
}

/** إشراف بالذكاء الاصطناعي بعد النشر (غير متزامن): ينشئ بلاغاً للمراجعة البشرية، ولا يحذف تلقائياً */
export async function aiModerateAsync(targetType: string, targetId: string, text: string) {
  if (!aiConfigured() || text.trim().length < 3) return;
  try {
    const s = await featureSettings("moderation");
    if (!s.enabled) return;
    const r = await runAi({ feature: "moderation", userId: null, messages: [{ role: "user", content: text.slice(0, 4000) }] });
    const v = parseJson<{ verdict: string; categories: string[]; reason: string }>(r.text);
    if (v && v.verdict !== "allow") {
      await db.insert(schema.reports).values({ reporterId: null, targetType, targetId, reason: "other", details: `[AI ${v.verdict}] ${v.categories?.join(",")}: ${v.reason}`.slice(0, 2000) });
    }
  } catch { /* لا يعطل النشر */ }
}
