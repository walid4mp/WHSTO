/** Gemini كمزوّد أساسي: اختيار النموذج من القائمة المتاحة، شكل الطلب، سياق المحادثة، والأخطاء */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => { Object.assign(process.env, { GEMINI_API_KEY: "test-gemini-key", ANTHROPIC_API_KEY: "" }); });

import { api, makeUser } from "./helpers.js";
import { pickGeminiModel, rankGeminiModels } from "../src/lib/ai.js";

afterEach(() => vi.unstubAllGlobals());

type Call = { url: string; method: string; headers: Record<string, string>; body: any };
function stubGemini(reply: (call: Call, n: number) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(init.body as string) : null };
    calls.push(call);
    if (url.includes("/models?")) return new Response(JSON.stringify({ models: [
      { name: "models/gemini-2.0-flash-001", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-9.9-flash-preview-01-2027", supportedGenerationMethods: ["generateContent"] },
      { name: "models/gemini-3.5-flash", supportedGenerationMethods: ["generateContent", "countTokens"] },
      { name: "models/gemini-3.5-flash-image", supportedGenerationMethods: ["generateContent"] },
      { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
    ] }), { status: 200 });
    return reply(call, calls.filter((c) => c.url.includes(":generateContent")).length);
  }));
  return calls;
}
const ok = (text: string) => new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 5 }, modelVersion: "gemini-3.5-flash" }), { status: 200 });

describe("Gemini", () => {
  it("اختيار النموذج: GEMINI_MODEL إن كان متاحاً، وإلا أحدث Flash مستقر، مع استبعاد الصور والتجريبي", () => {
    const ids = ["gemini-2.0-flash-001", "gemini-2.5-flash", "gemini-3.5-flash", "gemini-3.5-flash-image", "gemini-9.9-flash-preview-01-2027", "gemini-3.5-pro", "gemini-2.5-flash-lite"];
    expect(pickGeminiModel(ids)).toBe("gemini-3.5-flash");
    expect(pickGeminiModel(ids, "gemini-3.5-pro")).toBe("gemini-3.5-pro");
    expect(pickGeminiModel(ids, "gemini-does-not-exist")).toBe("gemini-3.5-flash");
    expect(pickGeminiModel(["gemini-3-flash-preview", "gemini-2.5-pro"])).toBe("gemini-3-flash-preview");
    expect(pickGeminiModel(["gemini-flash-latest", "gemini-2.5-pro"])).toBe("gemini-flash-latest");
    expect(pickGeminiModel(["text-embedding-004"])).toBeNull();
    expect(rankGeminiModels(ids).slice(0, 5)).toEqual(["gemini-3.5-flash", "gemini-2.5-flash", "gemini-2.0-flash-001", "gemini-2.5-flash-lite", "gemini-9.9-flash-preview-01-2027"]);
  });

  it("المحادثة: الطلب يحمل المفتاح في الترويسة فقط، تعليمات النظام، ودور model للسياق السابق", async () => {
    const u = await makeUser();
    const calls = stubGemini((_c, n) => ok(n === 1 ? "مرحباً! كيف أساعدك؟" : "Paris est la capitale de la France."));
    const st = await api("GET", "/ai/status", { token: u.token });
    expect(st.body).toMatchObject({ configured: true, provider: "gemini" });

    const r1 = await api("POST", "/ai/chat", { token: u.token, body: { message: "مرحبا" } });
    expect(r1.status).toBe(200);
    expect(r1.body.reply).toBe("مرحباً! كيف أساعدك؟");
    const g1 = calls.find((c) => c.url.includes(":generateContent"))!;
    expect(g1.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent");
    expect(g1.url).not.toContain("test-gemini-key");
    expect(g1.headers["x-goog-api-key"]).toBe("test-gemini-key");
    expect(g1.body.systemInstruction.parts[0].text).toContain("WHSTO AI");
    expect(g1.body.systemInstruction.parts[0].text).toContain("Arabic"); // لغة المستخدم
    expect(g1.body.contents).toEqual([{ role: "user", parts: [{ text: "مرحبا" }] }]);
    expect(g1.body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });

    const r2 = await api("POST", "/ai/chat", { token: u.token, body: { conversationId: r1.body.conversationId, message: "Quelle est la capitale de la France ?" } });
    expect(r2.status).toBe(200);
    const g2 = calls.filter((c) => c.url.includes(":generateContent"))[1];
    expect(g2.body.contents.map((c: { role: string }) => c.role)).toEqual(["user", "model", "user"]);
    expect(g2.body.contents[1].parts[0].text).toBe("مرحباً! كيف أساعدك؟");
    const conv = await api("GET", `/ai/conversations/${r1.body.conversationId}`, { token: u.token });
    expect(conv.body.conversation.messages).toHaveLength(4);
  });

  it("الأخطاء: حد المزوّد 429، حظر السلامة 400، وتوقف مؤقت 503 يُعاد مرة ثم ينجح", async () => {
    const u = await makeUser();
    stubGemini(() => new Response(JSON.stringify({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "quota" } }), { status: 429 }));
    const a = await api("POST", "/ai/caption", { token: u.token, body: { description: "غروب الشمس على البحر" } });
    expect(a.status).toBe(429);
    expect(a.body.error.code).toBe("ai_provider_rate_limited");

    stubGemini(() => new Response(JSON.stringify({ promptFeedback: { blockReason: "SAFETY" }, candidates: [] }), { status: 200 }));
    const b = await api("POST", "/ai/caption", { token: u.token, body: { description: "نص للاختبار" } });
    expect(b.status).toBe(400);
    expect(b.body.error.code).toBe("ai_refused");

    // النموذج الأول مضغوط (503) → يُجرَّب البديل التالي تلقائياً
    const calls = stubGemini((_c, n) => n === 1 ? new Response(JSON.stringify({ error: { code: 503, status: "UNAVAILABLE", message: "overloaded" } }), { status: 503 }) : ok("غروب ذهبي ✨"));
    const c = await api("POST", "/ai/caption", { token: u.token, body: { description: "غروب" } });
    expect(c.status).toBe(200);
    expect(c.body.caption).toBe("غروب ذهبي ✨");
    const gen = calls.filter((x) => x.url.includes(":generateContent")).map((x) => x.url.split("/models/")[1].split(":")[0]);
    expect(gen).toEqual(["gemini-3.5-flash", "gemini-2.0-flash-001"]);

    stubGemini(() => new Response(JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid", details: [{ reason: "API_KEY_INVALID" }] } }), { status: 400 }));
    const d = await api("POST", "/ai/caption", { token: u.token, body: { description: "غروب" } });
    expect(d.status).toBe(503);
    expect(d.body.error.code).toBe("ai_provider_auth");
  });
});
