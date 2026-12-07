import { describe, expect, it } from "vitest";
import { generateKeyPair, exportPKCS8, jwtVerify, decodeProtectedHeader } from "jose";
import { apnsAuthToken, buildPushContent, fcmTokenIsDead } from "../src/lib/push.js";

describe("إشعارات الهاتف", () => {
  it("FCM: يُحذف الرمز فقط حين يكون الرمز نفسه ميتاً، لا عند خطأ في صيغة الرسالة", () => {
    const fcm = (status: string, message: string, errorCode?: string) => ({ error: { status, message, details: errorCode ? [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode }] : [] } });
    expect(fcmTokenIsDead(404, fcm("NOT_FOUND", "Requested entity was not found.", "UNREGISTERED"))).toBe(true);
    expect(fcmTokenIsDead(400, fcm("INVALID_ARGUMENT", "The registration token is not a valid FCM registration token", "INVALID_ARGUMENT"))).toBe(true);
    // خطأ في الحمولة من جهتنا: يجب ألا يمسح رموز كل المستخدمين
    expect(fcmTokenIsDead(400, fcm("INVALID_ARGUMENT", "Invalid value at 'message.android.priority'", "INVALID_ARGUMENT"))).toBe(false);
    expect(fcmTokenIsDead(401, fcm("UNAUTHENTICATED", "Request had invalid authentication credentials."))).toBe(false);
    expect(fcmTokenIsDead(500, null)).toBe(false);
    expect(fcmTokenIsDead(400, "not json")).toBe(false);
  });

  it("نص الإشعار بلغة المستخدم دون كشف محتوى خاص", () => {
    expect(buildPushContent("message", "ar", "سارة")).toEqual({ title: "WHSTO", body: "سارة أرسل لك رسالة" });
    expect(buildPushContent("like", "fr", "Sam").body).toBe("Sam a aimé votre publication");
    expect(buildPushContent("unknown_type", "en").body).toBe("You have a new notification");
    expect(buildPushContent("follow", null, "X").body).toBe("X بدأ متابعتك");
  });
  it("رمز APNs يُوقَّع بـ ES256 ويحمل معرّف المفتاح والفريق", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
    const pem = await exportPKCS8(privateKey);
    const now = Date.now();
    const token = await apnsAuthToken(pem, "KEY123", "TEAM456", now);
    expect(decodeProtectedHeader(token)).toMatchObject({ alg: "ES256", kid: "KEY123" });
    const { payload } = await jwtVerify(token, publicKey, { issuer: "TEAM456" });
    expect(payload.iat).toBe(Math.floor(now / 1000));
    // يُعاد استخدام الرمز خلال 50 دقيقة
    expect(await apnsAuthToken(pem, "KEY123", "TEAM456", now + 10 * 60_000)).toBe(token);
  });
});

describe("رموز أجهزة الإشعارات", () => {
  it("التسجيل ونقل الرمز لحساب جديد والحذف عند الخروج", async () => {
    const { api, makeUser } = await import("./helpers.js");
    const { db, schema } = await import("../src/db/index.js");
    const { eq } = await import("drizzle-orm");
    const a = await makeUser(), b = await makeUser();
    const token = `tok_${Date.now()}_${"x".repeat(20)}`;
    expect((await api("POST", "/me/push-tokens", { token: a.token, body: { token, platform: "android" } })).status).toBe(200);
    // نفس الجهاز يسجّل دخوله بحساب آخر: ينتقل الرمز ولا يتكرر
    expect((await api("POST", "/me/push-tokens", { token: b.token, body: { token, platform: "ios" } })).status).toBe(200);
    let rows = await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.token, token));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: b.id, platform: "ios" });
    // لا يستطيع حساب آخر حذف رمز ليس له
    await api("DELETE", "/me/push-tokens", { token: a.token, body: { token } });
    expect(await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.token, token))).toHaveLength(1);
    await api("DELETE", "/me/push-tokens", { token: b.token, body: { token } });
    rows = await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.token, token));
    expect(rows).toHaveLength(0);
  });
});

describe("تفضيلات الإشعارات", () => {
  it("إيقاف فئة الإعجابات يمنع إشعار الإعجاب، ومفاتيح الواجهات تطابق فئات الخادم", async () => {
    const { api, makeUser } = await import("./helpers.js");
    const { NOTIF_CATEGORY } = await import("../src/lib/notify.js");
    const { NOTIF_PREFS } = await import("@whsto/i18n");
    const serverCats = new Set(Object.values(NOTIF_CATEGORY));
    for (const p of NOTIF_PREFS) expect(serverCats.has(p.category)).toBe(true);
    const author = await makeUser(), fan = await makeUser();
    expect((await api("PATCH", "/me/settings", { token: author.token, body: { notificationPrefs: { likes: false } } })).status).toBe(200);
    const post = await api("POST", "/posts", { token: author.token, body: { type: "text", body: "hello" } });
    expect((await api("POST", `/posts/${post.body.post.id}/react`, { token: fan.token, body: { type: "like" } })).status).toBe(200);
    const n = await api("GET", "/notifications", { token: author.token });
    expect(n.body.items.filter((x: { type: string }) => x.type === "like")).toHaveLength(0);
  });
});

describe("CORS بين النطاقات", () => {
  it("يسمح للويب على نطاق مختلف بـ PATCH و PUT و DELETE، ويرفض الأصول غير المسموحة", async () => {
    const { getApp } = await import("./helpers.js");
    const { config } = await import("../src/config.js");
    const app = await getApp();
    const origin = config.WEB_ORIGINS.split(",")[0].trim();
    for (const m of ["PATCH", "PUT", "DELETE"]) {
      const r = await app.inject({ method: "OPTIONS", url: "/v1/me/settings", headers: { origin, "access-control-request-method": m, "access-control-request-headers": "authorization,content-type" } });
      expect(r.headers["access-control-allow-origin"]).toBe(origin);
      expect(String(r.headers["access-control-allow-methods"])).toContain(m);
    }
    const bad = await app.inject({ method: "OPTIONS", url: "/v1/me/settings", headers: { origin: "https://evil.example", "access-control-request-method": "PATCH" } });
    expect(bad.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
