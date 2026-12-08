import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import { AccessToken } from "livekit-server-sdk";
import { eq } from "drizzle-orm";
import { api, makeUser, getApp } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

type U = Awaited<ReturnType<typeof makeUser>>;
const grants = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).video as { room: string; canPublish: boolean; canPublishSources?: string[]; canPublishData: boolean; canSubscribe: boolean };
async function mutual(a: U, b: U) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
}
async function signedWebhook(body: unknown) {
  const raw = JSON.stringify(body);
  const at = new AccessToken("testkey", "testsecret-testsecret-testsecret-01");
  at.sha256 = crypto.createHash("sha256").update(raw).digest("base64");
  const a = await getApp();
  return a.inject({ method: "POST", url: "/v1/rtc/webhook", headers: { "content-type": "application/webhook+json", authorization: await at.toJwt() }, payload: raw });
}
const left = (room: string, identity: string, id = crypto.randomUUID()) => ({ event: "participant_left", id, createdAt: Math.floor(Date.now() / 1000), room: { name: room }, participant: { identity } });

describe("المكالمات: الرنين، التفاصيل، وانقطاع الاتصال", () => {
  it("المتصل به يرى المكالمة الواردة، والتفاصيل للأطراف فقط، وانقطاع أحد الطرفين ينهي المكالمة الثنائية", async () => {
    const a = await makeUser(), b = await makeUser(), outsider = await makeUser();
    await mutual(a, b);
    const conv = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
    const call = await api("POST", "/calls", { token: a.token, body: { conversationId: conv.body.conversation.id, media: "video" } });
    expect(call.status).toBe(200);
    const id = call.body.call.id;
    const room = grants(call.body.rtc.token).room;
    expect(room.startsWith("call_")).toBe(true);

    const incoming = await api("GET", "/calls/active", { token: b.token });
    expect(incoming.body.items).toHaveLength(1);
    expect(incoming.body.items[0]).toMatchObject({ id, status: "ringing", myState: "invited", direction: "incoming", media: "video" });
    expect(incoming.body.items[0].initiator.id).toBe(a.id);
    expect(incoming.body.items[0].roomName).toBeUndefined();

    // المتصل يعيد فتح شاشة المكالمة قبل الرد: تبقى المكالمة في حالة الرنين
    const rejoin = await api("POST", `/calls/${id}/join`, { token: a.token });
    expect(rejoin.body.call.status).toBe("ringing");
    expect(rejoin.body.call.roomName).toBeUndefined();
    expect(call.body.call.roomName).toBeUndefined();
    const d = await api("GET", `/calls/${id}`, { token: b.token });
    expect(d.status).toBe(200);
    expect(d.body.call.roomName).toBeUndefined();
    expect(d.body.me.state).toBe("invited");
    expect(d.body.participants.map((p: { id: string; state: string }) => [p.id, p.state]).sort()).toEqual([[a.id, "joined"], [b.id, "invited"]].sort());
    expect((await api("GET", `/calls/${id}`, { token: outsider.token })).status).toBe(404);

    const j = await api("POST", `/calls/${id}/join`, { token: b.token });
    expect(j.body.call.status).toBe("active");
    expect(grants(j.body.rtc.token).canPublishSources).toEqual(expect.arrayContaining(["camera", "microphone", "screen_share"]));
    expect((await api("GET", "/calls/active", { token: b.token })).body.items[0].myState).toBe("joined");

    // التطبيق أُغلق فجأة عند الطرف الآخر: LiveKit يرسل participant_left بعد فشل إعادة الاتصال
    expect((await signedWebhook(left(room, b.id))).statusCode).toBe(200);
    const after = await api("GET", `/calls/${id}`, { token: a.token });
    expect(after.body.call.status).toBe("ended");
    expect(after.body.participants.find((p: { id: string }) => p.id === b.id).state).toBe("left");
    expect((await api("GET", "/calls/active", { token: a.token })).body.items).toHaveLength(0);
  });

  it("في المكالمة الجماعية يبقى الباقون عند خروج أحدهم، ورفض الجميع ينهي الرنين", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await mutual(a, b); await mutual(a, c); await mutual(b, c);
    const g = await api("POST", "/conversations", { token: a.token, body: { type: "group", userIds: [b.id, c.id], title: "مجموعة المكالمات" } });
    const gid = g.body.conversation.id;
    const call = await api("POST", "/calls", { token: a.token, body: { conversationId: gid, media: "voice" } });
    const id = call.body.call.id, room = grants(call.body.rtc.token).room;
    await api("POST", `/calls/${id}/join`, { token: b.token });
    await api("POST", `/calls/${id}/join`, { token: c.token });
    expect((await signedWebhook(left(room, c.id))).statusCode).toBe(200);
    const d = await api("GET", `/calls/${id}`, { token: a.token });
    expect(d.body.call.status).toBe("active");
    expect(d.body.participants.filter((p: { state: string }) => p.state === "joined")).toHaveLength(2);

    const call2 = await api("POST", "/calls", { token: b.token, body: { conversationId: gid, media: "voice" } });
    expect(call2.body.error.code).toBe("call_in_progress");
    expect(call2.body.error.details.callId).toBe(id); // ليتمكن العميل من الانضمام إلى المكالمة الجارية
    // من خرج يستطيع العودة إلى المكالمة الجماعية الجارية
    expect((await api("POST", `/calls/${id}/join`, { token: c.token })).body.call.status).toBe("active");
    await api("POST", `/calls/${id}/leave`, { token: b.token });
    expect((await api("GET", `/calls/${id}`, { token: a.token })).body.call.status).toBe("active"); // a و c ما زالا فيها
    await api("POST", `/calls/${id}/leave`, { token: c.token });
    expect((await api("GET", `/calls/${id}`, { token: a.token })).body.call.status).toBe("ended");

    const ring = await api("POST", "/calls", { token: b.token, body: { conversationId: gid, media: "video" } });
    const rid = ring.body.call.id;
    await api("POST", `/calls/${rid}/decline`, { token: a.token });
    expect((await api("GET", `/calls/${rid}`, { token: b.token })).body.call.status).toBe("ringing");
    await api("POST", `/calls/${rid}/decline`, { token: c.token });
    expect((await api("GET", `/calls/${rid}`, { token: b.token })).body.call.status).toBe("declined");
  });
});

describe("البث المباشر: الضيوف والمشرفون وانقطاع المشاهد", () => {
  it("دعوة ضيف ثم قبوله ينشر بالكاميرا، والمشرف يحظر، ومغادرة المشاهد عبر LiveKit تُحدّث الحضور", async () => {
    const host = await makeUser(), guest = await makeUser(), mod = await makeUser(), viewer = await makeUser();
    const id = (await api("POST", "/live", { token: host.token, body: { title: "بث بضيوف" } })).body.live.id;
    const st = await api("POST", `/live/${id}/start`, { token: host.token });
    const room = grants(st.body.rtc.token).room;
    expect(grants(st.body.rtc.token).canPublish).toBe(true);

    for (const u of [guest, mod, viewer]) expect((await api("POST", `/live/${id}/join`, { token: u.token })).body.role).toBe("viewer");
    const vj = await api("POST", `/live/${id}/join`, { token: viewer.token });
    expect(grants(vj.body.rtc.token).canPublish).toBe(false);
    expect(grants(vj.body.rtc.token).canPublishData).toBe(true);

    // الضيف: لا قبول بلا دعوة، ثم دعوة وقبول برمز ناشر
    expect((await api("POST", `/live/${id}/guest/accept`, { token: guest.token })).body.error.code).toBe("no_invitation");
    expect((await api("POST", `/live/${id}/members/${guest.id}/invite_guest`, { token: viewer.token })).status).toBe(403);
    expect((await api("POST", `/live/${id}/members/${guest.id}/invite_guest`, { token: host.token })).body.role).toBe("invited");
    const acc = await api("POST", `/live/${id}/guest/accept`, { token: guest.token });
    expect(acc.status).toBe(200);
    expect(grants(acc.body.rtc.token)).toMatchObject({ room, canPublish: true });
    expect((await api("GET", `/live/${id}`, { token: guest.token })).body.live.myRole).toBe("guest");

    // المشرف يحظر مشاهداً، ولا يستطيع دعوة ضيوف (للمضيف وحده)
    await api("POST", `/live/${id}/members/${mod.id}/make_moderator`, { token: host.token });
    expect((await api("POST", `/live/${id}/members/${viewer.id}/invite_guest`, { token: mod.token })).status).toBe(403);
    const viewers = await api("GET", `/live/${id}/viewers`, { token: host.token });
    expect(viewers.body.items.map((v: { id: string }) => v.id)).toEqual(expect.arrayContaining([guest.id, mod.id, viewer.id]));

    // مغادرة المشاهد من LiveKit (إغلاق التطبيق) تُسجَّل
    expect((await signedWebhook(left(room, viewer.id))).statusCode).toBe(200);
    const [m] = await db.select().from(schema.liveMembers).where(eq(schema.liveMembers.userId, viewer.id));
    expect(m.leftAt).toBeTruthy();
    expect((await api("GET", `/live/${id}/viewers`, { token: host.token })).body.items.some((v: { id: string }) => v.id === viewer.id)).toBe(false);

    expect((await api("POST", `/live/${id}/members/${viewer.id}/ban`, { token: mod.token })).body.role).toBe("banned");
    expect((await api("POST", `/live/${id}/join`, { token: viewer.token })).body.error.code).toBe("banned_from_live");
    await api("POST", `/live/${id}/end`, { token: host.token });
    expect((await api("GET", `/live/${id}`, { token: host.token })).body.live.status).toBe("ended");
  });
});
