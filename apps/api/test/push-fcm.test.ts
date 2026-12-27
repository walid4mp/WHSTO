/** إشعارات Android عبر Firebase Admin: القناة، التجميع، حذف الرموز الميتة، ومنع التكرار */
import { describe, expect, it, vi } from "vitest";
import type { Message } from "firebase-admin/messaging";

const sent: Message[] = [];
vi.mock("../src/lib/firebase.js", () => ({
  messaging: () => ({
    sendEach: vi.fn(async (msgs: Message[]) => {
      sent.push(...msgs);
      return { responses: msgs.map((m) => ("token" in m && m.token.startsWith("dead-")) ? { success: false, error: { code: "messaging/registration-token-not-registered" } } : { success: true }) };
    }),
  }),
  fcmHealth: async () => ({ configured: true, ok: true }),
  firebaseInfo: () => null,
}));

import { eq } from "drizzle-orm";
import { api, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { androidChannel, buildAndroidMessage } from "../src/lib/push.js";

const until = async (fn: () => boolean | Promise<boolean>, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
};
const sentTo = (token: string) => sent.filter((m) => "token" in m && m.token === token);

describe("FCM", () => {
  it("رسالة Android: قناة المكالمات بمهلة 30 ثانية، والرسائل مجمّعة حسب المحادثة", () => {
    const call = buildAndroidMessage("t", { type: "call_incoming", entityId: "c1" }, { title: "WHSTO", body: "x" }, { type: "call_incoming" });
    expect(call.android).toMatchObject({ priority: "high", ttl: 30_000, notification: { channelId: "calls", tag: "call:c1" } });
    const msg = buildAndroidMessage("t", { id: "n1", type: "message", entityId: "conv1" }, { title: "WHSTO", body: "x" }, {});
    expect(msg.android?.notification).toMatchObject({ channelId: "messages", tag: "conv:conv1" });
    expect(androidChannel("like")).toBe("social");
    expect(androidChannel("announcement")).toBe("default");
  });

  it("متابعة → إشعار بلغة المستلم إلى كل أجهزته، حذف الرمز الميت، ولا تكرار عند إلغاء المتابعة وإعادتها", async () => {
    const a = await makeUser(), b = await makeUser();
    const good = `good-${uniq()}-token`, dead = `dead-${uniq()}-token`;
    for (const token of [good, dead]) expect((await api("POST", "/me/push-tokens", { token: b.token, body: { token, platform: "android" } })).status).toBe(200);

    expect((await api("POST", `/users/${a.id}/follow`, { token: b.token })).status).toBe(200); // ب يتابع أ: لا يخص هذا الاختبار
    expect((await api("POST", `/users/${b.id}/follow`, { token: a.token })).status).toBe(200);
    expect(await until(() => sentTo(good).length === 1 && sentTo(dead).length === 1)).toBe(true);
    const m = sentTo(good)[0] as Message & { notification: { body: string } };
    expect(m.notification.body).toContain("بدأ متابعتك");
    expect(m.data).toMatchObject({ type: "follow", entityType: "user" });
    expect(m.data.actorUsername).toMatch(/\w+/);
    expect(m.android?.notification?.channelId).toBe("social");
    expect(await until(async () => (await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.token, dead))).length === 0)).toBe(true);
    expect((await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.token, good))).length).toBe(1);

    await api("DELETE", `/users/${b.id}/follow`, { token: a.token });
    await api("POST", `/users/${b.id}/follow`, { token: a.token });
    await new Promise((r) => setTimeout(r, 400));
    expect(sentTo(good).length).toBe(1);
  });

  it("رسالة لمستخدم غير متصل → إشعار على قناة الرسائل مجمّع حسب المحادثة ولا يكشف نص الرسالة", async () => {
    const a = await makeUser(), b = await makeUser();
    const token = `good-${uniq()}-msg`;
    await api("POST", "/me/push-tokens", { token: b.token, body: { token, platform: "android" } });
    const c = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
    expect(c.status).toBe(200);
    const r = await api("POST", `/conversations/${c.body.conversation.id}/messages`, { token: a.token, body: { body: "سر خاص جداً" } });
    expect(r.status).toBe(200);
    expect(await until(() => sentTo(token).length === 1)).toBe(true);
    const m = sentTo(token)[0] as Message & { notification: { body: string } };
    expect(m.android?.notification).toMatchObject({ channelId: "messages", tag: `conv:${c.body.conversation.id}` });
    expect(m.data).toMatchObject({ type: "message", entityType: "conversation", entityId: c.body.conversation.id });
    expect(JSON.stringify(m)).not.toContain("سر خاص جداً");

    // المستلم فعّل «معاينة الرسائل»: يظهر اسم المرسل والنص (والمحادثة نفسها تستبدل الإشعار السابق)
    expect((await api("PATCH", "/me/settings", { token: b.token, body: { pushPreviews: true } })).status).toBe(200);
    await api("POST", `/conversations/${c.body.conversation.id}/messages`, { token: a.token, body: { body: "مرحبا بالمعاينة" } });
    expect(await until(() => sentTo(token).length === 2)).toBe(true);
    const m2 = sentTo(token)[1] as Message & { notification: { title: string; body: string } };
    expect(m2.notification.body).toBe("مرحبا بالمعاينة");
    expect(m2.notification.title).not.toBe("WHSTO");
  });
});
