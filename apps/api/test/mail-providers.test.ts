/** مزوّدو البريد عبر HTTPS (Resend/Brevo): تُستخدم حيث تُحجب منافذ SMTP (خطط Render المجانية) */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => { Object.assign(process.env, { MAIL_PROVIDER: "resend", RESEND_API_KEY: "re_test_key", MAIL_FROM: "WHSTO <no-reply@whsto.com>" }); });

import { buildHttpMailRequest, parseFrom, sendMail } from "../src/lib/mailer.js";
import { db, schema } from "../src/db/index.js";
import { desc, eq } from "drizzle-orm";

afterEach(() => vi.unstubAllGlobals());

describe("مزوّدو البريد عبر HTTPS", () => {
  it("تحليل عنوان المرسل", () => {
    expect(parseFrom("WHSTO <no-reply@whsto.com>")).toEqual({ name: "WHSTO", email: "no-reply@whsto.com" });
    expect(parseFrom('"WHSTO Team" <a@b.co>')).toEqual({ name: "WHSTO Team", email: "a@b.co" });
    expect(parseFrom("a@b.co")).toEqual({ email: "a@b.co" });
  });

  it("شكل طلب Resend وBrevo", () => {
    const r = buildHttpMailRequest("resend", "WHSTO <no-reply@whsto.com>", "x@y.z", "S", "T", "k1");
    expect(r.url).toBe("https://api.resend.com/emails");
    expect((r.init.headers as Record<string, string>).Authorization).toBe("Bearer k1");
    expect(JSON.parse(r.init.body as string)).toEqual({ from: "WHSTO <no-reply@whsto.com>", to: ["x@y.z"], subject: "S", text: "T" });
    const b = buildHttpMailRequest("brevo", "WHSTO <no-reply@whsto.com>", "x@y.z", "S", "T", "k2");
    expect(b.url).toBe("https://api.brevo.com/v3/smtp/email");
    expect((b.init.headers as Record<string, string>)["api-key"]).toBe("k2");
    expect(JSON.parse(b.init.body as string)).toEqual({ sender: { name: "WHSTO", email: "no-reply@whsto.com" }, to: [{ email: "x@y.z" }], subject: "S", textContent: "T" });
  });

  it("sendMail يرسل عبر Resend ويسجّل النجاح، ويسجّل الفشل برسالة المزوّد ثم يرمي خطأ", async () => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => { calls.push({ url, body: init.body as string }); return new Response(JSON.stringify({ id: "1" }), { status: 200 }); }));
    const to = `ok${Date.now()}@whsto.test`;
    await sendMail(to, "otp", { code: "123456" }, "ar");
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(calls[0].body).text).toContain("123456");
    const [ok] = await db.select().from(schema.outboundEmails).where(eq(schema.outboundEmails.to, to)).orderBy(desc(schema.outboundEmails.createdAt)).limit(1);
    expect(ok.status).toBe("sent");
    expect(ok.provider).toBe("resend");

    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"message":"domain not verified"}', { status: 403 })));
    const to2 = `bad${Date.now()}@whsto.test`;
    await expect(sendMail(to2, "otp", { code: "654321" }, "en")).rejects.toThrow("mail_delivery_failed");
    const [bad] = await db.select().from(schema.outboundEmails).where(eq(schema.outboundEmails.to, to2)).limit(1);
    expect(bad.status).toBe("failed");
    expect(bad.error).toContain("resend 403");
  });
});
