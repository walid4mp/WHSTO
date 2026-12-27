import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { api, lastCode, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { devOutbox } from "../src/lib/mailer.js";
import { EMAILS, renderEmail, safeLink } from "../src/lib/emails.js";
import { getApp } from "./helpers.js";

const mail = (e: string) => devOutbox.get(e.toLowerCase());
/** الرسائل غير الحرجة تُرسل دون انتظار الطلب: ننتظر وصولها إلى صندوق الاختبار */
async function waitMail(e: string, template: string) {
  for (let i = 0; i < 40 && mail(e)?.template !== template; i++) await new Promise((r) => setTimeout(r, 50));
  return mail(e);
}

describe("نظام البريد: القوالب، المرسل، الأمان، لوحة الإدارة", () => {
  it("كل القوالب بثلاث لغات، العربية RTL، الروابط https على whsto.com فقط، والنص مُهرَّب", () => {
    for (const [type, d] of Object.entries(EMAILS)) for (const loc of ["ar", "en", "fr"]) {
      const r = renderEmail(type, loc, { ...d.sample, name: "<b>x</b>" });
      expect(r.subject.length).toBeGreaterThan(3);
      expect(r.html).toContain(loc === "ar" ? 'dir="rtl"' : 'dir="ltr"');
      expect(r.html).not.toContain("<b>x</b>");
      for (const m of r.html.matchAll(/href="([^"]+)"/g)) expect(m[1]).toMatch(/^https:\/\/([a-z0-9-]+\.)?whsto\.com\//);
    }
    expect(safeLink("/settings")).toMatch(/^https:\/\/www\.whsto\.com\//);
    expect(renderEmail("otp", "ar", { code: "123456" }).html).toContain("123456");
    expect(renderEmail("otp", "ar", { code: "123456" }).subject).not.toContain("123456");
  });

  it("التسجيل: رمز التأكيد بقالب تأكيد البريد ومن WHSTO Security، ثم ترحيب من WHSTO Official، والرمز لا يُسجَّل", async () => {
    const u = await makeUser();
    expect(mail(u.email)).toMatchObject({ template: "welcome" });
    expect(mail(u.email)!.from).toMatch(/^WHSTO Official </);
    const rows = await db.select().from(schema.outboundEmails).where(eq(schema.outboundEmails.to, u.email));
    const verify = rows.find((r) => r.template === "verify_email")!;
    expect(verify.subject).toBe("verify_email");
    expect(rows.filter((r) => r.template === "welcome")).toHaveLength(1);
  });

  it("تغيير كلمة المرور يرسل إشعاراً أمنياً، ونسيانها يستخدم قالب إعادة التعيين، والدخول من جهاز جديد يرسل تنبيهاً مرة واحدة", async () => {
    const u = await makeUser();
    expect((await api("POST", "/auth/password/change", { token: u.token, body: { currentPassword: "Passw0rd!x", newPassword: "N3wPassw0rd!x" } })).status).toBe(200);
    expect(await waitMail(u.email, "password_changed")).toMatchObject({ template: "password_changed" });
    expect(mail(u.email)!.from).toMatch(/^WHSTO Security </);
    await api("POST", "/auth/password/forgot", { body: { identifier: u.email } });
    expect(mail(u.email)).toMatchObject({ template: "password_reset" });
    expect(lastCode(u.email)).toMatch(/^\d{6}$/);

    const a = await getApp();
    const login = (ua: string) => a.inject({ method: "POST", url: "/v1/auth/login", headers: { "user-agent": ua, "content-type": "application/json" }, payload: { identifier: u.email, password: "N3wPassw0rd!x" } });
    const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
    expect((await login(ua)).statusCode).toBe(200);
    expect(await waitMail(u.email, "new_login")).toMatchObject({ template: "new_login" });
    expect(mail(u.email)!.text).toContain("Chrome · Windows");
    devOutbox.delete(u.email.toLowerCase());
    expect((await login(ua)).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(mail(u.email)).toBeUndefined(); // نفس الجهاز: لا تنبيه
  });

  it("الإدارة: معاينة، تعديل النص، رسالة تجريبية للمشرف، إيقاف غير الأمني فقط، ورسائل حالة الحساب", async () => {
    const admin = await makeUser(), user = await makeUser();
    await db.update(schema.users).set({ adminRole: "super_admin" }).where(eq(schema.users.id, admin.id));
    expect((await api("GET", "/admin/emails", { token: user.token })).status).toBe(403);
    const list = await api("GET", "/admin/emails", { token: admin.token });
    expect(list.status).toBe(200);
    expect(list.body.from.security).toMatch(/^WHSTO Security </);
    expect(list.body.items.find((x: { type: string }) => x.type === "otp").locked).toBe(true);

    const pv = await api("POST", "/admin/emails/preview", { token: admin.token, body: { type: "welcome", locale: "fr", texts: { heading: "Salut {name} !" } } });
    expect(pv.body.html).toContain("Salut Sara !");
    const save = await api("PUT", "/admin/emails/welcome/ar", { token: admin.token, body: { subject: "أهلاً بك في عائلة WHSTO" } });
    expect(save.status).toBe(200);
    expect(renderEmail("welcome", "ar", {}).subject).not.toBe("أهلاً بك في عائلة WHSTO"); // الافتراضي لم يتغير
    const t = await api("POST", "/admin/emails/test", { token: admin.token, body: { type: "welcome", locale: "ar" } });
    expect(t.body.ok).toBe(true);
    expect(mail(admin.email)!.subject).toBe("أهلاً بك في عائلة WHSTO");

    expect((await api("PUT", "/admin/emails/otp/enabled", { token: admin.token, body: { enabled: false } })).status).toBe(403);
    expect((await api("PUT", "/admin/emails/admin_message/enabled", { token: admin.token, body: { enabled: false } })).status).toBe(200);
    expect((await api("POST", `/admin/users/${user.id}/email`, { token: admin.token, body: { message: "مرحبا" } })).body.via).toBe("disabled");
    await api("PUT", "/admin/emails/admin_message/enabled", { token: admin.token, body: { enabled: true } });
    const am = await api("POST", `/admin/users/${user.id}/email`, { token: admin.token, body: { message: "<script>x</script> مرحبا" } });
    expect(am.body.via).toBe("log");
    expect(mail(user.email)!.html).not.toContain("<script>");
    // التكرار خلال دقيقتين لا يُرسل
    expect((await api("POST", `/admin/users/${user.id}/email`, { token: admin.token, body: { message: "<script>x</script> مرحبا" } })).body.via).toBe("duplicate");

    await api("POST", `/admin/users/${user.id}/status`, { token: admin.token, body: { action: "suspend", reason: "spam test", days: 3 } });
    expect(await waitMail(user.email, "suspended")).toMatchObject({ template: "suspended" });
    expect(mail(user.email)!.text).toContain("spam test");
    await api("POST", `/admin/users/${user.id}/status`, { token: admin.token, body: { action: "restore", reason: "appeal ok" } });
    expect(await waitMail(user.email, "reactivated")).toMatchObject({ template: "reactivated" });
    await api("PUT", "/admin/emails/welcome/ar", { token: admin.token, body: {} });
  });
});
