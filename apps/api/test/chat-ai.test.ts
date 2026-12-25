import { describe, it, expect, afterEach } from "vitest";
import { api, makeUser } from "./helpers.js";
import { setChatAiProvider, type ChatAiContext, type ChatAiProvider } from "../src/lib/chatAi/index.js";

type U = Awaited<ReturnType<typeof makeUser>>;
async function dm(a: U, b: U) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
  return (await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } })).body.conversation.id as string;
}
const send = async (u: U, cid: string, body: Record<string, unknown>) => (await api("POST", `/conversations/${cid}/messages`, { token: u.token, body: { clientId: crypto.randomUUID(), ...body } })).body.message;

/** مزوّد اختبار فقط: يسجّل ما يصله للتحقق من أن السياق آمن. لا يوجد أي مزوّد في الإنتاج. */
function recorder() {
  const seen: { ctx?: ChatAiContext; translate?: string } = {};
  const p: ChatAiProvider = {
    id: "test-recorder",
    async summarize(ctx) { seen.ctx = ctx; return { summary: `  ${ctx.messages.length} messages  ` }; },
    async suggestReplies(ctx, o) { seen.ctx = ctx; return { replies: ["a", "", "b", "c", "d"].slice(0, o.max + 1) }; },
    async searchAssist(ctx) { seen.ctx = ctx; return { messageIds: [ctx.messages[0]?.id ?? "", "00000000-0000-0000-0000-000000000000"] }; },
    async extract(ctx) { seen.ctx = ctx; return { tasks: [{ text: "t1", messageId: ctx.messages[0]?.id }, { text: "t2", messageId: "forged" }], highlights: [] }; },
    async translate(i) { seen.translate = i.text; return { text: `[${i.target}]` }; },
  };
  return { p, seen };
}

afterEach(() => setChatAiProvider(null));

describe("chat AI interfaces (no provider)", () => {
  it("reports nothing available and every action returns 503 without a provider", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const m = await send(a, cid, { body: "hello" });
    const cap = await api("GET", "/ai/chat/capabilities", { token: a.token });
    expect(cap.status).toBe(200);
    expect(cap.body).toEqual({ available: false, provider: null, features: { summary: false, smartReplies: false, translate: false, transcribe: false, searchAssist: false, extract: false } });
    for (const [url, body] of [[`/conversations/${cid}/ai/summary`, {}], [`/conversations/${cid}/ai/smart-replies`, {}], [`/conversations/${cid}/ai/extract`, {}], [`/conversations/${cid}/ai/search`, { query: "hello" }], [`/messages/${m.id}/ai/translate`, { target: "en" }], [`/messages/${m.id}/ai/transcribe`, {}]] as const) {
      const r = await api("POST", url, { token: a.token, body });
      expect(r.status, url).toBe(503);
      expect(r.body.error.code).toBe("ai_unavailable");
    }
    expect((await api("GET", "/ai/chat/capabilities")).status).toBe(401);
  });
});

describe("chat AI safe context (test provider)", () => {
  it("passes only safe text: no protected, disappearing, deleted, hidden, location or poll messages", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const ok1 = await send(a, cid, { body: "normal one" });
    await send(b, cid, { body: "view once secret", ephemeral: { viewLimit: 1, viewSeconds: 10 } });
    await send(b, cid, { body: "disappearing secret", ttlSec: 3600 });
    const del = await send(a, cid, { body: "deleted secret" });
    await api("DELETE", `/messages/${del.id}`, { token: a.token, query: { for: "everyone" } });
    const hid = await send(b, cid, { body: "hidden for me" });
    await api("DELETE", `/messages/${hid.id}`, { token: a.token, query: { for: "me" } });
    expect((await api("POST", `/conversations/${cid}/location`, { token: a.token, body: { clientId: crypto.randomUUID(), lat: 36.7, lng: 3.05 } })).status).toBe(200);
    const poll = await api("POST", `/conversations/${cid}/poll`, { token: b.token, body: { clientId: crypto.randomUUID(), question: "poll secret?", options: ["x", "y"] } });
    expect(poll.status).toBe(200);
    const ok2 = await send(b, cid, { body: "normal two" });

    const { p, seen } = recorder();
    setChatAiProvider(p);
    const cap = await api("GET", "/ai/chat/capabilities", { token: a.token });
    expect(cap.body).toMatchObject({ available: true, provider: "test-recorder", features: { summary: true, transcribe: false } });

    const r = await api("POST", `/conversations/${cid}/ai/summary`, { token: a.token, body: { locale: "en" } });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ summary: "2 messages", basedOn: 2 });
    expect(seen.ctx!.messages.map((m) => m.text)).toEqual(["normal one", "normal two"]);
    expect(seen.ctx!.messages.map((m) => m.id)).toEqual([ok1.id, ok2.id]);
    expect(seen.ctx!.messages.map((m) => m.mine)).toEqual([true, false]);
    expect(seen.ctx!.locale).toBe("en");
    expect(JSON.stringify(seen.ctx)).not.toMatch(/secret|36\.7/);

    // الترجمة: رسالة عادية فقط
    expect((await api("POST", `/messages/${ok2.id}/ai/translate`, { token: a.token, body: { target: "fr" } })).body).toMatchObject({ text: "[fr]" });
    expect(seen.translate).toBe("normal two");
    expect((await api("POST", `/messages/${hid.id}/ai/translate`, { token: a.token, body: { target: "fr" } })).body.error.code).toBe("ai_not_allowed");
    expect((await api("POST", `/messages/${del.id}/ai/translate`, { token: a.token, body: { target: "fr" } })).body.error.code).toBe("ai_not_allowed");
    // ميزة لم يطبقها المزوّد تبقى غير متاحة
    expect((await api("POST", `/messages/${ok2.id}/ai/transcribe`, { token: a.token, body: {} })).status).toBe(503);
  });

  it("filters provider output: reply limits, only real message ids, trimmed text", async () => {
    const a = await makeUser(), b = await makeUser();
    const cid = await dm(a, b);
    const m1 = await send(a, cid, { body: "buy milk tomorrow" });
    const { p } = recorder();
    setChatAiProvider(p);
    const rep = await api("POST", `/conversations/${cid}/ai/smart-replies`, { token: a.token, body: { max: 2 } });
    expect(rep.body.replies).toEqual(["a", "b"]);
    const s = await api("POST", `/conversations/${cid}/ai/search`, { token: a.token, body: { query: "milk" } });
    expect(s.body.messageIds).toEqual([m1.id]);
    const x = await api("POST", `/conversations/${cid}/ai/extract`, { token: a.token, body: {} });
    expect(x.body.tasks).toEqual([{ text: "t1", messageId: m1.id, due: null }, { text: "t2", due: null }]);
  });

  it("enforces membership, join time and chat lock", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser(), outsider = await makeUser();
    await dm(a, b); await dm(a, c);
    const gid = (await api("POST", "/conversations", { token: a.token, body: { type: "group", title: "g", userIds: [b.id] } })).body.conversation.id as string;
    await send(a, gid, { body: "before join" });
    await new Promise((r) => setTimeout(r, 1200));
    expect((await api("POST", `/conversations/${gid}/members`, { token: a.token, body: { userIds: [c.id] } })).status).toBe(200);
    await send(b, gid, { body: "after join" });
    const { p, seen } = recorder();
    setChatAiProvider(p);

    expect((await api("POST", `/conversations/${gid}/ai/summary`, { token: outsider.token, body: {} })).status).toBe(404);
    await api("POST", `/conversations/${gid}/ai/summary`, { token: c.token, body: {} });
    expect(seen.ctx!.messages.map((m) => m.text)).toEqual(["after join"]);

    // القفل: لا سياق دون رمز فتح صالح
    await api("PUT", "/me/chat-lock", { token: a.token, body: { pin: "5791" } });
    await api("POST", `/conversations/${gid}/lock`, { token: a.token, body: { locked: true } });
    const locked = await api("POST", `/conversations/${gid}/ai/summary`, { token: a.token, body: {} });
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe("conversation_locked");
    const tok = (await api("POST", `/conversations/${gid}/unlock`, { token: a.token, body: { pin: "5791" } })).body.token as string;
    const open = await api("POST", `/conversations/${gid}/ai/summary`, { token: a.token, body: {}, headers: { "x-chat-unlock": tok } });
    expect(open.status).toBe(200);
    // عضو آخر لم يقفلها لا يتأثر
    expect((await api("POST", `/conversations/${gid}/ai/summary`, { token: b.token, body: {} })).status).toBe(200);
  });
});
