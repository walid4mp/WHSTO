/** التسجيل الآمن: استئناف حساب غير مؤكد، مهلة إعادة الإرسال، حالة التأكيد، وتأكيد البريد عبر استعادة كلمة المرور */
import { describe, it, expect } from "vitest";
import { sql } from "drizzle-orm";
import { api, lastCode, makeUser, uniq } from "./helpers.js";
import { db } from "../src/db/index.js";
import { devSmsOutbox } from "../src/lib/sms.js";

const body = (o: Record<string, unknown> = {}) => ({ password: "Passw0rd!x", displayName: "Reg", birthDate: "1994-04-04", acceptTerms: true, ...o });

describe("التسجيل الآمن", () => {
  it("حساب غير مؤكد بنفس البريد وكلمة المرور يُستأنف بدل رسالة «موجود مسبقاً»", async () => {
    const email = `r${uniq()}@whsto.test`, username = `r${uniq()}`;
    const first = await api("POST", "/auth/register", { body: body({ email, username }) });
    expect(first.status).toBe(200);
    expect(first.body.verification).toMatchObject({ channel: "email", sent: true, expiresInSec: 600, resendAfterSec: 60 });
    const code1 = lastCode(email);

    // إعادة المحاولة فوراً: نفس الحساب، بلا رمز جديد (المهلة لم تنته) وبلا تكرار
    const again = await api("POST", "/auth/register", { body: body({ email: email.toUpperCase(), username }) });
    expect(again.status).toBe(200);
    expect(again.body.resumed).toBe(true);
    expect(again.body.user.id).toBe(first.body.user.id);
    expect(again.body.verification.sent).toBe(false);
    expect(again.body.verification.resendAfterSec).toBeGreaterThan(0);
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM users WHERE lower(email) = lower(${email})`)).rows as Array<{ n: number }>;
    expect(n).toBe(1);

    // الرمز الأول ما زال صالحاً
    const v = await api("POST", "/auth/verify-contact", { token: again.body.accessToken, body: { code: code1 } });
    expect(v.status).toBe(200);
    // بعد التأكيد: البريد مسجّل فعلاً
    const after = await api("POST", "/auth/register", { body: body({ email, username: `z${uniq()}` }) });
    expect(after.status).toBe(409);
    expect(after.body.error.code).toBe("email_taken");
  });

  it("كلمة مرور مختلفة لحساب غير مؤكد → email_pending_verification (لا يُستولى على الحساب)", async () => {
    const email = `p${uniq()}@whsto.test`;
    expect((await api("POST", "/auth/register", { body: body({ email, username: `p${uniq()}` }) })).status).toBe(200);
    const r = await api("POST", "/auth/register", { body: body({ email, username: `q${uniq()}`, password: "Other0Pass" }) });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("email_pending_verification");
  });

  it("الاستئناف يحدّث اسم المستخدم إن كان متاحاً ويرفض اسماً محجوزاً لغيره", async () => {
    const other = await makeUser();
    const email = `n${uniq()}@whsto.test`;
    expect((await api("POST", "/auth/register", { body: body({ email, username: `n${uniq()}` }) })).status).toBe(200);
    const clash = await api("POST", "/auth/register", { body: body({ email, username: other.username }) });
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe("username_taken");
    const fresh = `m${uniq()}`;
    const ok = await api("POST", "/auth/register", { body: body({ email, username: fresh }) });
    expect(ok.status).toBe(200);
    expect(ok.body.user.username).toBe(fresh);
  });

  it("إعادة الإرسال خلال الدقيقة الأولى → otp_resend_cooldown مع مدة الانتظار، وحالة التأكيد تعرض الرمز الصالح", async () => {
    const email = `c${uniq()}@whsto.test`;
    const r = await api("POST", "/auth/register", { body: body({ email, username: `c${uniq()}` }) });
    const st = await api("GET", "/auth/verification", { token: r.body.accessToken });
    expect(st.body).toMatchObject({ verified: false, channel: "email", target: email, activeCode: true });
    expect(st.body.resendAfterSec).toBeGreaterThan(0);
    const again = await api("POST", "/auth/resend-verification", { token: r.body.accessToken });
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe("otp_resend_cooldown");
    expect(again.body.error.details.retryAfterSec).toBeGreaterThan(0);
    // بعد مرور المهلة (نُرجع وقت الإنشاء دقيقتين) يُرسل رمز جديد ويُبطل السابق
    const old = lastCode(email);
    await db.execute(sql`UPDATE otp_codes SET created_at = created_at - interval '2 minutes' WHERE target = ${email}`);
    const ok = await api("POST", "/auth/resend-verification", { token: r.body.accessToken });
    expect(ok.status).toBe(200);
    expect(ok.body.verification.sent).toBe(true);
    const fresh = lastCode(email);
    if (fresh !== old) {
      const stale = await api("POST", "/auth/verify-contact", { token: r.body.accessToken, body: { code: old } });
      expect(stale.status).toBe(400);
    }
    expect((await api("POST", "/auth/verify-contact", { token: r.body.accessToken, body: { code: fresh } })).status).toBe(200);
    const done = await api("GET", "/auth/verification", { token: r.body.accessToken });
    expect(done.body).toMatchObject({ verified: true, channel: null, activeCode: false });
  });

  it("استعادة كلمة المرور برمز البريد تؤكد البريد غير المؤكد", async () => {
    const email = `f${uniq()}@whsto.test`;
    const reg = await api("POST", "/auth/register", { body: body({ email, username: `f${uniq()}` }) });
    expect(reg.body.user.emailVerified).toBe(false);
    const forgot = await api("POST", "/auth/password/forgot", { body: { identifier: email } });
    expect(forgot.status).toBe(200);
    expect(forgot.body.resendAfterSec).toBe(60);
    const reset = await api("POST", "/auth/password/reset", { body: { identifier: email, code: lastCode(email), newPassword: "Brand0NewPass" } });
    expect(reset.status).toBe(200);
    const login = await api("POST", "/auth/login", { body: { identifier: email, password: "Brand0NewPass" } });
    expect(login.status).toBe(200);
    expect(login.body.user.emailVerified).toBe(true);
    // حساب غير موجود: نفس الرد تماماً (لا يُكشف وجود الحسابات)
    const ghost = await api("POST", "/auth/password/forgot", { body: { identifier: `ghost${uniq()}@whsto.test` } });
    expect(ghost.status).toBe(200);
    expect(ghost.body).toEqual({ ok: true, resendAfterSec: 60 });
  });
  it("من سجّل بالهاتف يؤكد هاتفه دون تحديد القناة، وإعادة الإرسال تذهب للهاتف", async () => {
    const phone = `+2135${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const r = await api("POST", "/auth/register", { body: body({ phone, username: `p${uniq()}` }) });
    expect(r.status).toBe(200);
    expect(r.body.verification).toMatchObject({ channel: "sms", sent: true });
    const st = await api("GET", "/auth/verification", { token: r.body.accessToken });
    expect(st.body).toMatchObject({ verified: false, channel: "phone", activeCode: true });
    const code = devSmsOutbox.get(phone)?.match(/\b(\d{6})\b/)?.[1];
    expect(code).toBeTruthy();
    expect((await api("POST", "/auth/verify-contact", { token: r.body.accessToken, body: { code: "000000" } })).body.error.code).toBe("otp_invalid");
    const v = await api("POST", "/auth/verify-contact", { token: r.body.accessToken, body: { code } });
    expect(v.status).toBe(200);
    const me = await api("GET", "/auth/me", { token: r.body.accessToken });
    expect(me.body.user.phoneVerified).toBe(true);
    expect((await api("POST", "/auth/resend-verification", { token: r.body.accessToken, body: {} })).body.error.code).toBe("nothing_to_verify");
  });
});
