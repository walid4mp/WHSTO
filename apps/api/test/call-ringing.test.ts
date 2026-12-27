import { describe, expect, it, vi } from "vitest";

// مهلة رنين قصيرة لهذا الملف فقط (القيم الحقيقية 45 ث و6 ث)
vi.hoisted(() => { process.env.CALL_RING_TIMEOUT_MS = "1600"; process.env.CALL_RING_RETRY_MS = "300"; });
const sent: Array<{ to: string; event: string; data: { callId?: string } }> = [];
vi.mock("../src/lib/realtime.js", async (orig) => {
  const m = await orig<typeof import("../src/lib/realtime.js")>();
  return { ...m, emitToUser: (to: string, event: string, data: { callId?: string }) => { sent.push({ to, event, data }); return m.emitToUser(to, event, data); } };
});

import { api, makeUser } from "./helpers.js";

type U = Awaited<ReturnType<typeof makeUser>>;
async function startCall(a: U, b: U) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
  const conv = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
  const call = await api("POST", "/calls", { token: a.token, body: { conversationId: conv.body.conversation.id, media: "voice" } });
  expect(call.status).toBe(200);
  return call.body.call.id as string;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const count = (to: string, event: string, callId: string) => sent.filter((x) => x.to === to && x.event === event && x.data.callId === callId).length;

describe("حالات المكالمة: جارٍ الاتصال ← يرن الآن ← انتهاء المهلة", () => {
  it("المدعو غير متصل: تُعاد الدعوة دورياً، لا «يرن» أبداً، وتنتهي بـ«تعذّر الوصول»", async () => {
    const a = await makeUser(), b = await makeUser();
    const id = await startCall(a, b);
    const d = await api("GET", `/calls/${id}`, { token: a.token });
    expect(d.body.participants.find((p: { id: string }) => p.id === b.id).ringingAt).toBeNull(); // «جارٍ الاتصال…»
    await wait(1000);
    expect(count(b.id, "call:incoming", id)).toBeGreaterThanOrEqual(3); // الأولى + إعادات
    expect(count(a.id, "call:ringing", id)).toBe(0);
    await wait(1100);
    const end = await api("GET", `/calls/${id}`, { token: a.token });
    expect(end.body.call).toMatchObject({ status: "missed", endReason: "unreachable" });
    const ev = sent.find((x) => x.to === a.id && x.event === "call:ended" && x.data.callId === id);
    expect(ev?.data).toMatchObject({ status: "missed", reason: "unreachable" });
  });

  it("المدعو متصل: تأكيد جهازه يحوّل الحالة إلى «يرن الآن» عند المتصل، وتتوقف الإعادة، وبلا رد تنتهي بـ«لم يتم الرد»", async () => {
    const a = await makeUser(), b = await makeUser(), outsider = await makeUser();
    const id = await startCall(a, b);
    expect((await api("POST", `/calls/${id}/ringing`, { token: outsider.token })).status).toBe(404);
    expect((await api("POST", `/calls/${id}/ringing`, { token: a.token })).body.ringing).toBe(false); // المتصل نفسه لا يرن
    expect((await api("POST", `/calls/${id}/ringing`, { token: b.token })).body.ringing).toBe(true);
    await api("POST", `/calls/${id}/ringing`, { token: b.token }); // تكرار التأكيد لا يكرر الحدث
    expect(count(a.id, "call:ringing", id)).toBe(1);
    const d = await api("GET", `/calls/${id}`, { token: a.token });
    expect(d.body.participants.find((p: { id: string }) => p.id === b.id).ringingAt).toBeTruthy();
    const before = count(b.id, "call:incoming", id);
    await wait(900);
    expect(count(b.id, "call:incoming", id)).toBe(before); // لا إعادة بعد وصول الدعوة
    await wait(1000);
    expect((await api("GET", `/calls/${id}`, { token: a.token })).body.call).toMatchObject({ status: "missed", endReason: "no_answer" });
  });

  it("الرد بعد الرنين يفتح المكالمة، والرفض يُظهر «رُفضت»", async () => {
    const a = await makeUser(), b = await makeUser();
    const id = await startCall(a, b);
    await api("POST", `/calls/${id}/ringing`, { token: b.token });
    expect((await api("POST", `/calls/${id}/join`, { token: b.token })).body.call.status).toBe("active");
    expect((await api("POST", `/calls/${id}/ringing`, { token: b.token })).body.ringing).toBe(false); // بعد الرد لا معنى للرنين
    await api("POST", `/calls/${id}/leave`, { token: b.token, body: {} });

    const c = await makeUser(), d2 = await makeUser();
    const id2 = await startCall(c, d2);
    await api("POST", `/calls/${id2}/ringing`, { token: d2.token });
    await api("POST", `/calls/${id2}/decline`, { token: d2.token, body: {} });
    expect((await api("GET", `/calls/${id2}`, { token: c.token })).body.call).toMatchObject({ status: "declined" });
  });
});
