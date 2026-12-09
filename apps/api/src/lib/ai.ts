import Anthropic from "@anthropic-ai/sdk";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";
import { badRequest, tooMany, unavailable } from "./errors.js";

/**
 * بوابة الذكاء الاصطناعي في WHSTO.
 * - المزوّد الأساسي Google Gemini (GEMINI_API_KEY)، وClaude اختياري (ANTHROPIC_API_KEY).
 * - المفاتيح على الخادم فقط ولا تُرسل للعملاء ولا تُسجَّل.
 * - نموذج Gemini يُختار من قائمة النماذج المتاحة فعلاً للمفتاح (models.list)، أو GEMINI_MODEL إن وُجد فيها.
 * - الإعدادات (التفعيل، الحد اليومي، الطول) لكل ميزة من جدول ai_settings عبر لوحة الإدارة.
 * - كل استدعاء يُسجَّل في ai_usage مع الرموز والزمن والحالة.
 */
export const AI_FEATURES = ["assistant", "caption", "hashtags", "translate", "writing", "support", "moderation", "creator_insights", "search"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];
export type AiProvider = "gemini" | "anthropic";
export type AiMessage = { role: "user" | "assistant"; content: string };

const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";
/** يعني: اختيار نموذج Gemini تلقائياً من النماذج المتاحة */
export const AUTO_MODEL = "auto";
// أسعار تقديرية بالدولار لكل مليون رمز (للمراقبة فقط) — أسعار Gemini تختلف حسب الخطة فتُترك صفراً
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
const LANG_NAMES: Record<string, string> = { ar: "Arabic", en: "English", fr: "French" };

const providerConfigured = (p: AiProvider) => (p === "gemini" ? !!config.GEMINI_API_KEY : !!config.ANTHROPIC_API_KEY);
/** المزوّد الافتراضي: AI_PROVIDER إن كان مهيأً، ثم Gemini، ثم Claude */
export function defaultProvider(): AiProvider | null {
  if (config.AI_PROVIDER && providerConfigured(config.AI_PROVIDER)) return config.AI_PROVIDER;
  if (config.GEMINI_API_KEY) return "gemini";
  if (config.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}
export const aiConfigured = () => defaultProvider() !== null;

export async function featureSettings(feature: AiFeature) {
  const [s] = await db.select().from(schema.aiSettings).where(eq(schema.aiSettings.feature, feature));
  const p = defaultProvider() ?? "gemini";
  return s ?? { feature, provider: p as string, model: p === "gemini" ? AUTO_MODEL : ANTHROPIC_DEFAULT_MODEL, enabled: true, dailyUserLimit: feature === "moderation" ? 100000 : 50, maxOutputTokens: 1024, systemPrompt: null };
}

async function log(entry: typeof schema.aiUsage.$inferInsert) { await db.insert(schema.aiUsage).values(entry).catch(() => {}); }

// ── Anthropic (اختياري) ──
let client: Anthropic | null = null;
function anthropic() {
  if (!config.ANTHROPIC_API_KEY) throw unavailable("ai_not_configured", "ANTHROPIC_API_KEY is not set");
  client ??= new Anthropic({ apiKey: config.ANTHROPIC_API_KEY });
  return client;
}

// ── Gemini ──
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
type GeminiModelInfo = { id: string; methods: string[]; outputTokenLimit?: number };
let modelsCache: { at: number; models: GeminiModelInfo[] } | null = null;

class GeminiError extends Error {
  constructor(public status: number, public apiStatus: string, message: string) { super(message); }
}

async function geminiFetch(path: string, init: RequestInit & { timeoutMs?: number } = {}) {
  let res: Response;
  try {
    res = await fetch(`${GEMINI_BASE}${path}`, {
      ...init,
      headers: { "x-goog-api-key": config.GEMINI_API_KEY ?? "", "content-type": "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(init.timeoutMs ?? 45_000),
    });
  } catch (e) {
    const name = (e as Error).name;
    throw new GeminiError(name === "TimeoutError" || name === "AbortError" ? 408 : 0, name === "TimeoutError" || name === "AbortError" ? "TIMEOUT" : "NETWORK", (e as Error).message);
  }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* */ }
  if (!res.ok) {
    const err = json?.error ?? {};
    const reason = (err.details ?? []).map((d: { reason?: string }) => d.reason).filter(Boolean).join(",");
    throw new GeminiError(res.status, String(err.status ?? res.status) + (reason ? `/${reason}` : ""), String(err.message ?? text).slice(0, 300));
  }
  return json;
}

/** النماذج المتاحة لهذا المفتاح والتي تدعم generateContent (تُخزَّن 6 ساعات) */
export async function listGeminiModels(force = false): Promise<GeminiModelInfo[]> {
  if (!force && modelsCache && Date.now() - modelsCache.at < 6 * 3600_000) return modelsCache.models;
  const out: GeminiModelInfo[] = [];
  let token: string | undefined;
  for (let page = 0; page < 5; page++) {
    const j = await geminiFetch(`/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`, { method: "GET", timeoutMs: 15_000 });
    for (const m of j?.models ?? []) {
      const id = String(m.name ?? "").replace(/^models\//, "");
      if (id) out.push({ id, methods: m.supportedGenerationMethods ?? [], outputTokenLimit: m.outputTokenLimit });
    }
    token = j?.nextPageToken;
    if (!token) break;
  }
  modelsCache = { at: Date.now(), models: out };
  return out;
}

const EXCLUDE = /(image|tts|audio|live|embed|native|vision|robotics|computer|thinking|exp|learnlm|gemma|aqa|nano|veo|imagen|search|customtools)/i;
/**
 * يرتّب نماذج Gemini النصية المتاحة حسب الأفضلية (دالة صافية قابلة للاختبار):
 * GEMINI_MODEL إن وُجد → Flash مستقر (الأحدث أولاً) → Flash-Lite مستقر → Flash تجريبي → gemini-flash-latest → Pro.
 * يُستخدم الأول، والبقية بدائل تلقائية عند الضغط أو انتهاء المهلة.
 */
export function rankGeminiModels(ids: string[], preferred?: string | null): string[] {
  type C = { id: string; v: number; tier: "flash" | "flash-lite" | "pro"; stable: boolean };
  const cands: C[] = [];
  for (const id of ids) {
    const m = id.match(/^gemini-(\d+(?:\.\d+)?)-(flash-lite|flash|pro)(?:-(.+))?$/);
    if (!m) continue;
    const suffix = m[3] ?? "";
    if (suffix && EXCLUDE.test(suffix)) continue;
    const stable = !suffix || /^\d{3}$/.test(suffix); // gemini-2.5-flash أو gemini-2.0-flash-001
    if (!stable && !/^preview(?:-[\d-]+)?$/.test(suffix)) continue;
    cands.push({ id, v: parseFloat(m[1]), tier: m[2] as C["tier"], stable });
  }
  const group = (tier: C["tier"], stable: boolean) =>
    cands.filter((c) => c.tier === tier && c.stable === stable).sort((a, b) => b.v - a.v || a.id.length - b.id.length).map((c) => c.id);
  const out = [
    ...(preferred && preferred !== AUTO_MODEL && ids.includes(preferred) ? [preferred] : []),
    ...group("flash", true), ...group("flash-lite", true), ...group("flash", false),
    ...(ids.includes("gemini-flash-latest") ? ["gemini-flash-latest"] : []),
    ...group("pro", true), ...group("flash-lite", false), ...group("pro", false),
  ];
  if (!out.length) { const any = ids.find((i) => /^gemini-.*flash/.test(i) && !EXCLUDE.test(i)); if (any) out.push(any); }
  return [...new Set(out)];
}
export const pickGeminiModel = (ids: string[], preferred?: string | null) => rankGeminiModels(ids, preferred)[0] ?? null;

/** نموذج مضغوط أو بطيء يُتجاوز مؤقتاً فلا ينتظر كل طلب مهلته من جديد */
const modelDown = new Map<string, number>();
export async function geminiCandidates(requested?: string | null, force = false): Promise<string[]> {
  const want = requested && requested !== AUTO_MODEL && !requested.startsWith("claude") ? requested : config.GEMINI_MODEL ?? null;
  const models = (await listGeminiModels(force)).filter((m) => m.methods.includes("generateContent"));
  const ranked = rankGeminiModels(models.map((m) => m.id), want);
  if (!ranked.length) throw unavailable("ai_model_unavailable", "No Gemini text model is available for this key");
  if (want && ranked[0] !== want) console.warn(`[ai] requested Gemini model "${want}" is not available; using "${ranked[0]}"`);
  const now = Date.now();
  const up = ranked.filter((id) => (modelDown.get(id) ?? 0) <= now);
  return up.length ? [...up, ...ranked.filter((id) => !up.includes(id))] : ranked;
}
export async function resolveGeminiModel(requested?: string | null, force = false): Promise<string> {
  return (await geminiCandidates(requested, force))[0];
}

/** إعداد "التفكير": يُقلَّل لسرعة الرد وكلفته، مع هامش للطول حتى لا يأتي الرد فارغاً */
function thinkingFor(model: string): { thinkingConfig?: Record<string, unknown>; headroom: number } {
  if (/^gemini-2\.5-flash/.test(model)) return { thinkingConfig: { thinkingBudget: 0 }, headroom: 0 };
  if (/^gemini-2\.5-pro/.test(model)) return { thinkingConfig: { thinkingBudget: 128 }, headroom: 512 };
  if (/^gemini-([3-9]|\d{2,})/.test(model)) return { thinkingConfig: { thinkingLevel: "low" }, headroom: 3072 };
  return { headroom: 2048 };
}

const BLOCK_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION", "IMAGE_SAFETY", "OTHER"]);
type GenResult = { text: string; model: string; input: number; output: number; blocked: boolean; finish?: string };

async function geminiGenerate(model: string, system: string, messages: AiMessage[], maxOutputTokens: number, timeoutMs = 25_000): Promise<GenResult> {
  const t = thinkingFor(model);
  const body = (withThinking: boolean) => JSON.stringify({
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: maxOutputTokens + (withThinking ? t.headroom : 2048), ...(withThinking && t.thinkingConfig ? { thinkingConfig: t.thinkingConfig } : {}) },
  });
  let j: any;
  try {
    j = await geminiFetch(`/models/${encodeURIComponent(model)}:generateContent`, { method: "POST", body: body(true), timeoutMs });
  } catch (e) {
    // نموذج لا يقبل إعداد التفكير المرسل: نعيد المحاولة بدونه
    if (e instanceof GeminiError && e.status === 400 && /thinking/i.test(e.message) && t.thinkingConfig) j = await geminiFetch(`/models/${encodeURIComponent(model)}:generateContent`, { method: "POST", body: body(false), timeoutMs });
    else throw e;
  }
  const cand = j?.candidates?.[0];
  const text = (cand?.content?.parts ?? []).filter((p: { text?: string; thought?: boolean }) => typeof p.text === "string" && !p.thought).map((p: { text: string }) => p.text).join("").trim();
  const finish: string | undefined = cand?.finishReason;
  const blocked = !!j?.promptFeedback?.blockReason || (!text && !!finish && BLOCK_REASONS.has(finish));
  const u = j?.usageMetadata ?? {};
  return { text, model: j?.modelVersion ?? model, input: u.promptTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0), blocked, finish };
}

function mapGeminiError(e: GeminiError) {
  if (e.status === 429) return tooMany("ai_provider_rate_limited");
  if (e.apiStatus === "TIMEOUT") return unavailable("ai_timeout");
  if (e.status === 401 || e.status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/.test(e.apiStatus)) return unavailable("ai_provider_auth", "Gemini rejected the API key");
  return unavailable("ai_provider_error", String(e.status || e.apiStatus));
}

/** يُشغّل ميزة ذكاء اصطناعي. يرمي أخطاء واضحة: ai_not_configured / ai_feature_disabled / ai_daily_limit_reached / ai_refused / ai_timeout / ai_provider_* */
export async function runAi(o: { feature: AiFeature; userId: string | null; messages: AiMessage[]; system?: string; locale?: string }) {
  const s = await featureSettings(o.feature);
  if (!s.enabled) throw unavailable("ai_feature_disabled", o.feature);
  // المزوّد المحفوظ إن كان مهيأً، وإلا الافتراضي (Gemini) — Claude ليس شرطاً
  const provider: AiProvider | null = (s.provider === "gemini" || s.provider === "anthropic") && providerConfigured(s.provider) ? s.provider : defaultProvider();
  if (!provider) throw unavailable("ai_not_configured", "Set GEMINI_API_KEY (or ANTHROPIC_API_KEY)");
  if (o.userId) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.aiUsage).where(and(eq(schema.aiUsage.userId, o.userId), eq(schema.aiUsage.feature, o.feature), gt(schema.aiUsage.createdAt, new Date(Date.now() - 86400_000)), sql`${schema.aiUsage.status} IN ('ok','error')`));
    if (n >= s.dailyUserLimit) {
      await log({ userId: o.userId, feature: o.feature, provider, model: s.model, status: "limited" });
      throw tooMany("ai_daily_limit_reached");
    }
  }
  const started = Date.now();
  const langHint = o.locale && LANG_NAMES[o.locale] ? `The user's app language is ${LANG_NAMES[o.locale]}; if the user's own message language is unclear, reply in ${LANG_NAMES[o.locale]}.` : "";
  const system = [s.systemPrompt ?? DEFAULT_PROMPTS[o.feature], langHint, o.system].filter(Boolean).join("\n\n");
  const messages = o.messages.filter((m) => m.content.trim()).map((m) => ({ role: m.role, content: m.content.slice(0, 16000) }));

  if (provider === "gemini") {
    const models = await geminiCandidates(s.model).catch((e) => { throw e instanceof GeminiError ? mapGeminiError(e) : e; });
    // النموذج الأول، ثم بديلان عند الضغط (503/500) أو انتهاء المهلة أو حد الحصة (429، فالحصة لكل نموذج)؛ المجموع أقل من 70 ثانية
    const plan = models.slice(0, 3).map((m, i) => ({ model: m, timeoutMs: i === 0 ? 25_000 : 18_000 }));
    let r: GenResult | null = null;
    let last: GeminiError | null = null;
    let used = plan[0].model;
    for (const step of plan) {
      used = step.model;
      try {
        r = await geminiGenerate(step.model, system, messages, s.maxOutputTokens, step.timeoutMs);
        modelDown.delete(step.model);
        break;
      } catch (e) {
        if (!(e instanceof GeminiError)) throw e;
        last = e;
        const overloaded = e.status === 500 || e.status === 503 || e.status === 504 || e.apiStatus === "TIMEOUT" || e.apiStatus === "NETWORK";
        if (e.status === 404) { await listGeminiModels(true).catch(() => {}); continue; } // أُزيل النموذج
        if (overloaded || e.status === 429) {
          modelDown.set(step.model, Date.now() + (e.status === 429 ? 60_000 : 10 * 60_000));
          console.warn(`[ai] Gemini ${step.model} ${e.status || e.apiStatus}; trying the next model`);
          continue;
        }
        break; // مفتاح خاطئ أو طلب مرفوض: لا فائدة من نموذج آخر
      }
    }
    if (!r) {
      const e = last ?? new GeminiError(0, "NETWORK", "no model answered");
      await log({ userId: o.userId, feature: o.feature, provider, model: used, status: "error", error: `${e.status} ${e.apiStatus}: ${e.message}`.slice(0, 500), latencyMs: Date.now() - started });
      throw mapGeminiError(e);
    }
    const res = r;
    await log({ userId: o.userId, feature: o.feature, provider, model: res.model.slice(0, 64), inputTokens: res.input, outputTokens: res.output, costMicros: 0, status: res.blocked ? "blocked" : res.text ? "ok" : "error", error: !res.text && !res.blocked ? `empty (${res.finish ?? "?"})` : null, latencyMs: Date.now() - started });
    if (res.blocked) throw badRequest("ai_refused");
    if (!res.text) throw unavailable("ai_empty_response");
    return { text: res.text, model: res.model, usage: { input: res.input, output: res.output } };
  }

  const model = s.model && s.model !== AUTO_MODEL && !s.model.startsWith("gemini") ? s.model : ANTHROPIC_DEFAULT_MODEL;
  try {
    const res = await anthropic().beta.messages.create({
      model, max_tokens: s.maxOutputTokens, system, messages,
      // عند رفض الطلب لأسباب السلامة يُعاد تشغيله تلقائياً على نموذج بديل مناسب
      betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
    });
    const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("").trim();
    const p = PRICES[res.model] ?? PRICES[model] ?? { in: 0, out: 0 };
    const cost = Math.round(res.usage.input_tokens * p.in + res.usage.output_tokens * p.out); // micros USD
    const refused = res.stop_reason === "refusal";
    await log({ userId: o.userId, feature: o.feature, provider: "anthropic", model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, costMicros: cost, status: refused ? "blocked" : "ok", latencyMs: Date.now() - started });
    if (refused) throw badRequest("ai_refused");
    return { text, model: res.model, usage: { input: res.usage.input_tokens, output: res.usage.output_tokens } };
  } catch (e) {
    if (e instanceof Anthropic.APIError) {
      await log({ userId: o.userId, feature: o.feature, provider: "anthropic", model, status: "error", error: `${e.status}: ${e.message}`.slice(0, 500), latencyMs: Date.now() - started });
      if (e instanceof Anthropic.RateLimitError) throw tooMany("ai_provider_rate_limited");
      throw unavailable("ai_provider_error", String(e.status));
    }
    throw e;
  }
}

/** حالة الذكاء الاصطناعي (بلا أسرار): المزوّد، النموذج المختار فعلاً، وهل يقبل المفتاحُ الطلبات */
let healthCache: { at: number; body: Record<string, unknown> } | null = null;
export async function aiHealth(maxAgeMs = 10 * 60_000) {
  if (healthCache && Date.now() - healthCache.at < maxAgeMs) return healthCache.body;
  const provider = defaultProvider();
  let body: Record<string, unknown>;
  if (provider === "gemini") {
    try {
      const ranked = await geminiCandidates(null, true);
      body = { provider, configured: true, ok: true, model: ranked[0], fallbacks: ranked.slice(1, 3), claudeConfigured: !!config.ANTHROPIC_API_KEY };
    } catch (e) {
      body = { provider, configured: true, ok: false, error: e instanceof GeminiError ? `${e.status} ${e.apiStatus}` : (e as Error).message };
    }
  } else body = { provider, configured: !!provider, ok: !!provider };
  healthCache = { at: Date.now(), body };
  return body;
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
