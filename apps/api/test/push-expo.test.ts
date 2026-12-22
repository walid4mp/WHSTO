/** إشعارات عبر Expo Push Service: التوجيه حسب نوع الرمز، القناة والمهلة، حذف الرموز الميتة، الإيصالات، والإشعار التجريبي */
import { describe, expect, it, vi } from "vitest";
import type { Message } from "firebase-admin/messaging";

const fcmSent: Message[] = [];
vi.mock("../src/lib/firebase.js", () => ({
  messaging: () => ({ sendEach: vi.fn(async (msgs: Message[]) => { fcmSent.push(...msgs); return { responses: msgs.map(() => ({ success: true })) }; }) }),
  fcmHealth: async () => ({ configured: true, ok: true }),
  firebaseInfo: () => null,
}));

import { eq } from "drizzle-orm";
import { api, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { buildExpoMessage, sendPush } from "../src/lib/push.js";
import { expoStats, isExpoToken } from "../src/lib/expo-push.js";

/** محاكاة Expo: الرمز الذي يبدأ بـ dead يُرفض فوراً، والذي يبدأ بـ badcred يُقبل ثم يفشل في الإيصال */
type Sent = { to: string; title: string; body: string; channelId: string; ttl: number; data: Record<string, string> };
function fakeExpo() {
  const sent: Sent[] = [];
  const tickets = new Map<string, string>();
  const impl = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.endsWith("/send")) {
      const data = (body as Sent[]).map((m, i) => {
        sent.push(m);
        if (m.to.includes("dead")) return { status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } };
        const id = `tk-${sent.length}-${i}`; tickets.set(id, m.to); return { status: "ok", id };
      });
      return new Response(JSON.stringify({ data }), { status: 200 });
    }
    const data = Object.fromEntries((body.ids as string[]).map((id) => [id, tickets.get(id)!.includes("badcred") ? { status: "error", message: "x", details: { error: "InvalidCredentials" } } : { status: "ok" }]));
    return new Response(JSON.stringify({ data }), { status: 200 });
  }) as unknown as typeof fetch;
  return { sent, impl };
}
const tok = (s: string) => `ExponentPushToken[${s}${uniq()}]`;

describe("Expo Push", () => {
  it("يميّز رمز Expo عن رمز FCM الأصلي، ويبني الرسالة بنفس القناة والمهلة", () => {
    expect(isExpoToken("ExponentPushToken[abc]")).toBe(true);
    expect(isExpoToken("ExpoPushToken[abc]")).toBe(true);
    expect(isExpoToken("fGx1:APA91bH-native-fcm")).toBe(false);
    const call = buildExpoMessage("ExponentPushToken[a]", { type: "call_incoming", entityId: "c1" }, { title: "WHSTO", body: "x" }, { type: "call_incoming" });
    expect(call).toMatchObject({ channelId: "calls", ttl: 30, priority: "high", sound: "default" });
    expect(buildExpoMessage("t", { type: "message" }, { title: "a", body: "b" }, {}).channelId).toBe("messages");
  });

  it("كل رمز يذهب لمساره: Expo لرموز Expo وFCM للرموز الأصلية، والرمز الميت يُحذف، وخطأ الإيصال يُسجَّل", async () => {
    const u = await makeUser();
    const good = tok("good"), dead = tok("dead"), bad = tok("badcred"), native = `native-${uniq()}-fcm-token`;
    for (const [token, platform] of [[good, "android"], [dead, "android"], [bad, "ios"], [native, "android"]] as const)
      await api("POST", "/me/push-tokens", { token: u.token, body: { token, platform } });
    const fx = fakeExpo();
    const before = expoStats().failed;
    const report = await sendPush(u.id, { type: "like", entityType: "post", entityId: "p1" }, { fetchImpl: fx.impl, receiptDelayMs: 0 });
    expect(fx.sent.map((m) => m.to).sort()).toEqual([good, dead, bad].sort());
    expect(fx.sent[0]).toMatchObject({ channelId: "social", data: { type: "like", entityId: "p1" } });
    expect(fcmSent.some((m) => "token" in m && m.token === native)).toBe(true);
    expect(fcmSent.some((m) => "token" in m && m.token.startsWith("ExponentPushToken"))).toBe(false);
    expect(report.filter((r) => r.via === "expo" && r.ok)).toHaveLength(2);
    expect(report.find((r) => r.via === "expo" && !r.ok)?.error).toBe("DeviceNotRegistered");
    const left = (await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.userId, u.id))).map((t) => t.token);
    expect(left).not.toContain(dead);
    expect(left).toEqual(expect.arrayContaining([good, bad, native]));
    expect(expoStats().failed).toBeGreaterThan(before);
    expect(expoStats().lastError?.code).toBe("receipt:InvalidCredentials");
  });

  it("الإشعار التجريبي يصل لأجهزة صاحب الحساب فقط، ولا يكشف الرموز", async () => {
    const a = await makeUser(), b = await makeUser();
    const none = await api("POST", "/me/push-test", { token: a.token, body: {} });
    expect(none.body).toEqual({ devices: 0, results: [] });
    const nat = `native-${uniq()}-fcm-token`;
    await api("POST", "/me/push-tokens", { token: a.token, body: { token: nat, platform: "android" } });
    await api("POST", "/me/push-tokens", { token: b.token, body: { token: `native-${uniq()}-other`, platform: "android" } });
    const n0 = fcmSent.length;
    const r = await api("POST", "/me/push-test", { token: a.token, body: {} });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ devices: 1, results: [{ via: "fcm", ok: true }] });
    expect(fcmSent.slice(n0).map((m) => "token" in m && m.token)).toEqual([nat]);
    expect(fcmSent[fcmSent.length - 1].notification?.body).toContain("إشعار تجريبي");
    const list = await api("GET", "/me/push-tokens", { token: a.token });
    expect(list.body.items).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(nat);
    const later = await api("POST", "/me/push-test", { token: a.token, body: { delaySec: 5 } });
    expect(later.body).toMatchObject({ devices: 1, scheduled: true, delaySec: 5 });
  });
});
