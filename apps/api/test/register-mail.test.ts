/** فشل إرسال رمز التحقق لا يترك حساباً يتيماً، والبريد ينتقل تلقائياً إلى المسار التالي */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => { Object.assign(process.env, { MAIL_PROVIDER: "brevo", BREVO_API_KEY: "xkeysib-test-key-000000", RESEND_API_KEY: "", SMTP_HOST: "", MAIL_FROM: "WHSTO <no-reply@whsto.com>" }); });

import { sql } from "drizzle-orm";
import { api, uniq } from "./helpers.js";
import { db } from "../src/db/index.js";

afterEach(() => vi.unstubAllGlobals());
const body = (o: Record<string, unknown>) => ({ password: "Passw0rd!x", displayName: "Mail", birthDate: "1993-03-03", acceptTerms: true, ...o });
const count = async (q: ReturnType<typeof sql>) => ((await db.execute(q)).rows[0] as { n: number }).n;

describe("التسجيل مع مزوّد بريد حقيقي", () => {
  it("فشل الإرسال → 503 mail_delivery_failed، ولا يُنشأ حساب ولا يبقى رمز", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"code":"unauthorized","message":"Key not found"}', { status: 401 })));
    const email = `fail${uniq()}@whsto.test`, username = `fail${uniq()}`;
    const r = await api("POST", "/auth/register", { body: body({ email, username }) });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("mail_delivery_failed");
    expect(await count(sql`SELECT count(*)::int AS n FROM users WHERE lower(email) = lower(${email}) OR lower(username) = lower(${username})`)).toBe(0);
    expect(await count(sql`SELECT count(*)::int AS n FROM otp_codes WHERE target = ${email}`)).toBe(0);
    const rec = (await db.execute(sql`SELECT status, error, subject FROM outbound_emails WHERE "to" = ${email}`)).rows as Array<{ status: string; error: string; subject: string }>;
    expect(rec[0].status).toBe("failed");
    expect(rec[0].subject).toBe("verify_email"); // لا يُخزَّن الرمز: الموضوع يُستبدل باسم القالب
    expect(rec[0].error).not.toContain("xkeysib-test-key-000000"); // ولا المفتاح

    // نفس البيانات بعد عودة البريد: يُنشأ الحساب مرة واحدة دون «اسم المستخدم مستخدم»
    let sent = "";
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { sent = init.body as string; return new Response('{"messageId":"<1@brevo>"}', { status: 201 }); }));
    const ok = await api("POST", "/auth/register", { body: body({ email, username }) });
    expect(ok.status).toBe(200);
    expect(ok.body.verification.sent).toBe(true);
    const payload = JSON.parse(sent);
    expect(payload.to).toEqual([{ email }]);
    expect(payload.htmlContent).toContain("dir=\"rtl\"");
    expect(payload.sender).toEqual({ name: "WHSTO Security", email: "no-reply@whsto.com" });
    const code = payload.textContent.match(/\b(\d{6})\b/)[1];
    expect((await api("POST", "/auth/verify-contact", { token: ok.body.accessToken, body: { code } })).status).toBe(200);
  });

  it("إعادة الإرسال تفشل برسالة واضحة دون استهلاك الحد ودون إبطال الرمز السابق", async () => {
    let sent = "";
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { sent = init.body as string; return new Response("{}", { status: 201 }); }));
    const email = `rs${uniq()}@whsto.test`;
    const reg = await api("POST", "/auth/register", { body: body({ email, username: `rs${uniq()}` }) });
    const first = JSON.parse(sent).textContent.match(/\b(\d{6})\b/)[1];
    await db.execute(sql`UPDATE otp_codes SET created_at = created_at - interval '2 minutes' WHERE target = ${email}`);
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } }); }));
    const r = await api("POST", "/auth/resend-verification", { token: reg.body.accessToken });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("mail_delivery_failed");
    expect(await count(sql`SELECT count(*)::int AS n FROM otp_codes WHERE target = ${email}`)).toBe(1);
    // الرمز الذي وصل سابقاً ما زال يعمل
    expect((await api("POST", "/auth/verify-contact", { token: reg.body.accessToken, body: { code: first } })).status).toBe(200);
  });
});
