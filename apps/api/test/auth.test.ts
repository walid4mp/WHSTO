import { describe, it, expect } from "vitest";
import { generate } from "otplib";
import { sql } from "drizzle-orm";
import { api, lastCode, makeUser, uniq } from "./helpers.js";
import { db } from "../src/db/index.js";

describe("المصادقة", () => {
  it("التسجيل يرفض القاصرين أقل من 13 عاماً", async () => {
    const r = await api("POST", "/auth/register", { body: { email: `k${uniq()}@whsto.test`, password: "Passw0rd!x", username: `k${uniq()}`, displayName: "Kid", birthDate: "2020-01-01", acceptTerms: true } });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("age_requirement");
  });

  it("التسجيل + OTP + تسجيل الدخول + تجديد الرمز", async () => {
    const u = await makeUser();
    const me = await api("GET", "/auth/me", { token: u.token });
    expect(me.body.user.emailVerified).toBe(true);
    const login = await api("POST", "/auth/login", { body: { identifier: u.email, password: "Passw0rd!x" } });
    expect(login.status).toBe(200);
    const bad = await api("POST", "/auth/login", { body: { identifier: u.email, password: "wrong-pass1" } });
    expect(bad.status).toBe(401);
    const ref = await api("POST", "/auth/refresh", { body: { refreshToken: login.body.refreshToken } });
    expect(ref.status).toBe(200);
    // ضاع الرد (شبكة ضعيفة): الرمز السابق مقبول خلال دقيقتين ويُصدر رمزاً جديداً، فلا يُطرد المستخدم
    const lost = await api("POST", "/auth/refresh", { body: { refreshToken: login.body.refreshToken } });
    expect(lost.status).toBe(200);
    expect((await api("GET", "/auth/me", { token: lost.body.accessToken })).status).toBe(200);
    // الرمز الأحدث يعمل، وبعد استخدامه يموت الرمز الأقدم فوراً
    const next = await api("POST", "/auth/refresh", { body: { refreshToken: lost.body.refreshToken } });
    expect(next.status).toBe(200);
    expect((await api("POST", "/auth/refresh", { body: { refreshToken: login.body.refreshToken } })).status).toBe(401);
    // بعد انتهاء مهلة السماح: الرمز السابق مرفوض
    await db.execute(sql`UPDATE sessions SET rotated_at = now() - interval '3 minutes' WHERE prev_refresh_token_hash IS NOT NULL`);
    expect((await api("POST", "/auth/refresh", { body: { refreshToken: lost.body.refreshToken } })).status).toBe(401);
    expect((await api("POST", "/auth/refresh", { body: { refreshToken: next.body.refreshToken } })).status).toBe(200);
  });

  it("رفض اسم مستخدم مكرر وبريد مكرر", async () => {
    const u = await makeUser();
    const r = await api("POST", "/auth/register", { body: { email: `x${uniq()}@whsto.test`, password: "Passw0rd!x", username: u.username.toUpperCase(), displayName: "X", birthDate: "1990-01-01", acceptTerms: true } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("username_taken");
  });

  it("OTP خاطئ يزيد المحاولات ثم يُقفل", async () => {
    const email = `o${uniq()}@whsto.test`;
    const r = await api("POST", "/auth/register", { body: { email, password: "Passw0rd!x", username: `o${uniq()}`, displayName: "O", birthDate: "1990-01-01", acceptTerms: true } });
    const right = lastCode(email);
    const wrong = right === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const v = await api("POST", "/auth/verify-contact", { token: r.body.accessToken, body: { code: wrong } });
      expect(v.body.error.code).toBe("otp_invalid");
    }
    const v = await api("POST", "/auth/verify-contact", { token: r.body.accessToken, body: { code: right } });
    expect(v.status).toBe(429);
  });

  it("نسيت كلمة المرور → إعادة التعيين تلغي كل الجلسات", async () => {
    const u = await makeUser();
    await api("POST", "/auth/password/forgot", { body: { identifier: u.email } });
    const reset = await api("POST", "/auth/password/reset", { body: { identifier: u.email, code: lastCode(u.email), newPassword: "NewPassw0rd" } });
    expect(reset.status).toBe(200);
    const old = await api("GET", "/auth/me", { token: u.token });
    expect(old.status).toBe(401);
    const login = await api("POST", "/auth/login", { body: { identifier: u.username, password: "NewPassw0rd" } });
    expect(login.status).toBe(200);
  });

  it("المصادقة الثنائية TOTP + رموز الاسترداد", async () => {
    const u = await makeUser();
    const setup = await api("POST", "/auth/2fa/setup", { token: u.token });
    expect(setup.body.otpauthUrl).toContain("otpauth://totp/");
    const en = await api("POST", "/auth/2fa/enable", { token: u.token, body: { code: await generate({ secret: setup.body.secret }) } });
    expect(en.body.recoveryCodes).toHaveLength(10);
    const l1 = await api("POST", "/auth/login", { body: { identifier: u.email, password: "Passw0rd!x" } });
    expect(l1.body.mfaRequired).toBe(true);
    const l2 = await api("POST", "/auth/login/2fa", { body: { mfaToken: l1.body.mfaToken, code: await generate({ secret: setup.body.secret }) } });
    expect(l2.status).toBe(200);
    const l3 = await api("POST", "/auth/login/2fa", { body: { mfaToken: l1.body.mfaToken, code: en.body.recoveryCodes[0] } });
    expect(l3.status).toBe(200);
    const l4 = await api("POST", "/auth/login/2fa", { body: { mfaToken: l1.body.mfaToken, code: en.body.recoveryCodes[0] } });
    expect(l4.status).toBe(401); // رمز الاسترداد يُستخدم مرة واحدة
  });

  it("إدارة الجلسات وتسجيل الخروج من كل الأجهزة", async () => {
    const u = await makeUser();
    const l = await api("POST", "/auth/login", { body: { identifier: u.email, password: "Passw0rd!x", deviceName: "Phone" } });
    const s = await api("GET", "/auth/sessions", { token: u.token });
    expect(s.body.items.length).toBe(2);
    await api("POST", "/auth/logout-all", { token: u.token, body: { keepCurrent: true } });
    expect((await api("GET", "/auth/me", { token: l.body.accessToken })).status).toBe(401);
    expect((await api("GET", "/auth/me", { token: u.token })).status).toBe(200);
  });

  it("تغيير البريد يتطلب OTP على العنوان الجديد", async () => {
    const u = await makeUser();
    const newEmail = `n${uniq()}@whsto.test`;
    expect((await api("POST", "/auth/contact/change", { token: u.token, body: { email: newEmail, password: "Passw0rd!x" } })).status).toBe(200);
    const c = await api("POST", "/auth/contact/confirm", { token: u.token, body: { email: newEmail, code: lastCode(newEmail) } });
    expect(c.status).toBe(200);
    expect((await api("GET", "/auth/me", { token: u.token })).body.user.email).toBe(newEmail);
  });

  it("حذف الحساب يُخفي الهوية ويلغي الجلسات", async () => {
    const u = await makeUser();
    await api("POST", "/auth/account/delete/request", { token: u.token });
    const d = await api("POST", "/auth/account/delete", { token: u.token, body: { code: lastCode(u.email), password: "Passw0rd!x" } });
    expect(d.status).toBe(200);
    expect((await api("GET", "/auth/me", { token: u.token })).status).toBe(401);
    expect((await api("POST", "/auth/login", { body: { identifier: u.email, password: "Passw0rd!x" } })).status).toBe(401);
  });
});
