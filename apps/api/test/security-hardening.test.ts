import { afterEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../src/db/index.js";
import { buildApp } from "../src/app.js";
import * as walletLib from "../src/lib/wallet.js";
import { api, getApp, lastCode, makeUser, uniq } from "./helpers.js";

const PASSWORD = "Passw0rd!x";
const login = (identifier: string, password: string, headers?: Record<string, string>) =>
  api("POST", "/auth/login", { body: { identifier, password }, headers });

describe("تسجيل الدخول: حد المحاولات لكل حساب", () => {
  it("يوقف التخمين بعد 10 محاولات ولو تغيّر عنوان IP في كل طلب، ويرفض حتى كلمة المرور الصحيحة أثناء التوقف", async () => {
    const u = await makeUser();
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await login(u.email, `wrong-${i}`, { "x-forwarded-for": `198.51.100.${i}` })).status);
    expect(codes).toEqual([...Array(10).fill(401), 429, 429]);
    const right = await login(u.email, PASSWORD, { "x-forwarded-for": "198.51.100.200" });
    expect(right.status).toBe(429);
    expect(right.body.error.code).toBe("too_many_login_attempts");
    expect(right.body.error.details.retryAfterSec).toBeGreaterThan(0);
  });

  it("الحد مشترك بين البريد واسم المستخدم لنفس الحساب", async () => {
    const u = await makeUser();
    for (let i = 0; i < 5; i++) await login(u.email, "wrong");
    for (let i = 0; i < 5; i++) await login(u.username, "wrong");
    expect((await login(u.username, "wrong")).status).toBe(429);
  });

  it("المحاولات المتزامنة لا تتجاوز الحد", async () => {
    const u = await makeUser();
    const r = await Promise.all(Array.from({ length: 25 }, (_, i) => login(u.email, `wrong-${i}`)));
    expect(r.filter((x) => x.status === 401)).toHaveLength(10);
    expect(r.filter((x) => x.status === 429)).toHaveLength(15);
  });

  it("لا يكشف وجود الحساب: بريد غير مسجل يُعامل بالطريقة نفسها", async () => {
    const ghost = `ghost${uniq()}@whsto.test`;
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await login(ghost, "wrong")).status);
    expect(codes).toEqual([...Array(10).fill(401), 429]);
  });

  it("زمن الرد لا يكشف وجود الحساب", async () => {
    const u = await makeUser();
    const time = async (id: string) => { const t = performance.now(); await login(id, "wrong"); return performance.now() - t; };
    await time(`warm${uniq()}@whsto.test`);
    const med = (a: number[]) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const real: number[] = [], ghost: number[] = [];
    for (let i = 0; i < 9; i++) { real.push(await time(u.email)); ghost.push(await time(`g${uniq()}@whsto.test`)); }
    expect(med(ghost)).toBeGreaterThan(med(real) * 0.5);
  });

  it("النجاح يصفّر العدّاد، ولا يترك أثر محاولة فاشلة، ولا يتأثر حساب آخر", async () => {
    const u = await makeUser(), other = await makeUser();
    for (let i = 0; i < 9; i++) await login(u.email, "wrong");
    expect((await login(u.email, PASSWORD)).status).toBe(200);
    for (let i = 0; i < 9; i++) expect((await login(u.email, "wrong")).status).toBe(401);
    expect((await login(u.email, PASSWORD)).status).toBe(200);
    const failed = await db.select().from(schema.securityEvents).where(and(eq(schema.securityEvents.userId, u.id), eq(schema.securityEvents.type, "login_failed")));
    expect(failed).toHaveLength(18);
    for (let i = 0; i < 11; i++) await login(u.email, "wrong");
    expect((await login(other.email, PASSWORD)).status).toBe(200);
  });

  it("استعادة كلمة المرور تفتح الحساب الموقوف لصاحبه", async () => {
    const u = await makeUser();
    for (let i = 0; i < 11; i++) await login(u.email, "wrong");
    expect((await api("POST", "/auth/password/forgot", { body: { identifier: u.email } })).status).toBe(200);
    expect((await api("POST", "/auth/password/reset", { body: { identifier: u.email, code: lastCode(u.email), newPassword: "N3wPassw0rd!" } })).status).toBe(200);
    expect((await login(u.email, "N3wPassw0rd!")).status).toBe(200);
  });

  it("استئناف التسجيل لا يصلح باباً خلفياً لتخمين كلمة المرور", async () => {
    const id = uniq(), email = `p${id}@whsto.test`;
    const reg = (password: string) => api("POST", "/auth/register", { body: { email, password, username: `p${id}`, displayName: "P", birthDate: "1995-05-05", acceptTerms: true } });
    expect((await reg(PASSWORD)).status).toBe(200);
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await reg(`Wr0ng-pass-${i}`)).status);
    expect(codes).toEqual([...Array(10).fill(409), 429]);
  });

  it("رمز التحقق بخطوتين: 10 محاولات خاطئة ثم توقف", async () => {
    const u = await makeUser();
    const setup = await api("POST", "/auth/2fa/setup", { token: u.token, body: { password: PASSWORD } });
    const { generate } = await import("otplib");
    const code = await generate({ secret: setup.body.secret });
    expect((await api("POST", "/auth/2fa/enable", { token: u.token, body: { code } })).status).toBe(200);
    const { mfaToken } = (await login(u.email, PASSWORD)).body;
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await api("POST", "/auth/login/2fa", { body: { mfaToken, code: "WRONG-CODE" } })).status);
    expect(codes).toEqual([...Array(10).fill(401), 429]);
    // إعادة إدخال كلمة المرور الصحيحة لا تصفّر عدّاد الخطوة الثانية
    const again = (await login(u.email, PASSWORD)).body.mfaToken;
    expect((await api("POST", "/auth/login/2fa", { body: { mfaToken: again, code: "WRONG-CODE" } })).status).toBe(429);
  });

  it("رمز استعادة كلمة المرور: المحاولات المتزامنة لا تتجاوز 5", async () => {
    const u = await makeUser();
    await api("POST", "/auth/password/forgot", { body: { identifier: u.email } });
    const good = lastCode(u.email), bad = good === "000000" ? "111111" : "000000";
    const r = await Promise.all(Array.from({ length: 20 }, () => api("POST", "/auth/password/reset", { body: { identifier: u.email, code: bad, newPassword: "N3wPassw0rd!" } })));
    expect(r.filter((x) => x.body.error.code === "otp_invalid")).toHaveLength(5);
    expect(r.filter((x) => x.body.error.code === "otp_too_many_attempts")).toHaveLength(15);
  });
});

describe("عنوان IP خلف الوسيط", () => {
  const ipOf = async (xff: string | undefined, remoteAddress = "10.0.0.7") => {
    const app = await buildApp({ logger: false });
    app.get("/__ip", async (req) => ({ ip: req.ip }));
    try { return (await app.inject({ url: "/__ip", remoteAddress, headers: xff ? { "x-forwarded-for": xff } : {} })).json().ip as string; }
    finally { await app.close(); }
  };
  it("يتجاهل القيمة التي يكتبها العميل ويأخذ ما أضافه الوسيط", async () => {
    expect(await ipOf("1.2.3.4, 203.0.113.9")).toBe("203.0.113.9");
    expect(await ipOf("1.2.3.4, 203.0.113.9, 172.70.1.1, 10.1.2.3")).toBe("203.0.113.9");
    expect(await ipOf("1.2.3.4, 2001:db8::5, 2606:4700::1")).toBe("2001:db8::5");
  });
  it("اتصال مباشر من عنوان عام لا يستطيع انتحال عنوان آخر", async () => {
    expect(await ipOf("1.2.3.4", "203.0.113.50")).toBe("203.0.113.50");
  });
  it("حد الطلبات لكل IP لا يُتجاوز بتغيير X-Forwarded-For", async () => {
    process.env.RATE_LIMIT_IN_TESTS = "1";
    try {
      const app = await buildApp({ logger: false });
      const codes: number[] = [];
      for (let i = 0; i < 25; i++) codes.push((await app.inject({ method: "POST", url: "/v1/auth/login", remoteAddress: "10.0.0.7", headers: { "content-type": "application/json", "x-forwarded-for": `1.1.1.${i}, 203.0.113.77` }, payload: JSON.stringify({ identifier: `x${i}${uniq()}@whsto.test`, password: "x" }) })).statusCode);
      await app.close();
      expect(codes.filter((c) => c === 429)).toHaveLength(5);
    } finally { delete process.env.RATE_LIMIT_IN_TESTS; }
  });
});

describe("إعادة التوجيه بعد الدفع", () => {
  const good = "http://localhost:5173/wallet";
  const bad = [
    "https://www.whsto.com.evil.example/x", "https://www.whsto.com@evil.example/", "http://localhost:51730/", "http://localhost.evil.example:5173/",
    "http://www.whsto.com/", "https://www.whsto.com:8443/", "javascript:alert(1)//https://www.whsto.com", "https://evil.example/?u=https://www.whsto.com",
  ];
  it("شحن المحفظة وتمويل الإعلان يرفضان كل عنوان خارج نطاقات الموقع", async () => {
    const u = await makeUser();
    const [pkg] = await db.select().from(schema.rechargePackages).limit(1);
    for (const evil of bad) for (const body of [{ successUrl: evil, cancelUrl: good }, { successUrl: good, cancelUrl: evil }]) {
      const r = await api("POST", "/wallet/recharge/stripe", { token: u.token, body: { packageId: pkg?.id ?? crypto.randomUUID(), ...body } });
      expect([r.status, r.body.error.code], evil).toEqual([400, "invalid_redirect"]);
      const a = await api("POST", `/campaigns/${crypto.randomUUID()}/pay`, { token: u.token, body });
      expect([a.status, a.body.error.code], evil).toEqual([400, "invalid_redirect"]);
    }
  });
  it("العناوين الرسمية ما زالت مقبولة", async () => {
    const u = await makeUser();
    for (const ok of [good, "https://www.whsto.com/WHSTO.SOCIAL/wallet?payment=success", "https://www.whsto.com"]) {
      // تجاوز فحص العنوان ثم توقف عند الباقة/الحملة غير الموجودة: لا اتصال بـ Stripe
      expect((await api("POST", "/wallet/recharge/stripe", { token: u.token, body: { packageId: crypto.randomUUID(), successUrl: ok, cancelUrl: ok } })).body.error.code).toBe("package_not_found");
      expect((await api("POST", `/campaigns/${crypto.randomUUID()}/pay`, { token: u.token, body: { successUrl: ok, cancelUrl: ok } })).status).toBe(404);
    }
  });
});

describe("Webhook الدفع: لا تضيع دفعة عند فشل مؤقت", () => {
  const stripe = new Stripe("sk_test_dummy_for_signature_tests");
  const send = async (event: object) => {
    const payload = JSON.stringify(event);
    return (await getApp()).inject({ method: "POST", url: "/v1/webhooks/stripe", headers: { "content-type": "application/json", "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test_secret" }) }, payload });
  };
  const setup = async () => {
    const u = await makeUser();
    const [pkg] = await db.insert(schema.rechargePackages).values({ sku: `sec_${uniq()}`, coins: 500, bonusCoins: 0, priceCents: 499, currency: "USD" }).returning();
    const ref = `cs_test_${uniq()}`;
    const [p] = await db.insert(schema.payments).values({ userId: u.id, packageId: pkg.id, provider: "stripe", providerRef: ref, amountCents: 499, currency: "USD" }).returning();
    const event = { id: `evt_${uniq()}`, object: "event", type: "checkout.session.completed", data: { object: { id: ref, payment_status: "paid", metadata: { paymentId: p.id }, amount_total: 499, currency: "usd", payment_intent: `pi_${uniq()}` } } };
    const state = async () => ({
      payment: (await db.select().from(schema.payments).where(eq(schema.payments.id, p.id)))[0].status,
      coins: (await db.select().from(schema.wallets).where(eq(schema.wallets.userId, u.id)))[0].coins,
      event: (await db.select().from(schema.webhookEvents).where(eq(schema.webhookEvents.id, `stripe:${event.id}`))).length,
    });
    return { u, p, event, state };
  };
  afterEach(() => vi.restoreAllMocks());

  it("فشل المعالجة ثم إعادة الإرسال: تُضاف العملات مرة واحدة فقط", async () => {
    const { p, event, state } = await setup();
    await db.execute(`CREATE FUNCTION sec_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id = '${p.id}' THEN RAISE EXCEPTION 'simulated outage'; END IF; RETURN NEW; END $$`);
    await db.execute(`CREATE TRIGGER sec_fail BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION sec_fail()`);
    try {
      expect((await send(event)).statusCode).toBe(500);
      expect(await state()).toEqual({ payment: "pending", coins: 0, event: 0 });
    } finally { await db.execute(`DROP TRIGGER sec_fail ON payments`); await db.execute(`DROP FUNCTION sec_fail()`); }
    expect((await send(event)).statusCode).toBe(200);
    expect(await state()).toEqual({ payment: "succeeded", coins: 500, event: 1 });
    expect((await send(event)).json()).toEqual({ received: true, duplicate: true });
    expect(await state()).toEqual({ payment: "succeeded", coins: 500, event: 1 });
  });

  it("10 نسخ متزامنة من الحدث نفسه: رصيد واحد وإشعار واحد", async () => {
    const { u, event, state } = await setup();
    const r = await Promise.all(Array.from({ length: 10 }, () => send(event)));
    expect(r.every((x) => x.statusCode === 200)).toBe(true);
    expect(await state()).toEqual({ payment: "succeeded", coins: 500, event: 1 });
    const n = await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.id), eq(schema.notifications.type, "recharge")));
    expect(n).toHaveLength(1);
  });

  it("استرداد وصل قبل حدث الدفع: لا يبقى رصيد", async () => {
    const { event, state } = await setup();
    const refund = { id: `evt_${uniq()}`, object: "event", type: "charge.refunded", data: { object: { payment_intent: event.data.object.payment_intent, amount_refunded: 499 } } };
    expect((await send(refund)).statusCode).toBe(200);
    expect((await send(event)).statusCode).toBe(200);
    expect(await state()).toEqual({ payment: "refunded", coins: 0, event: 1 });
  });

  it("توقيع مزور لا يُسجَّل ولا يضيف رصيداً", async () => {
    const { event, state } = await setup();
    const r = await (await getApp()).inject({ method: "POST", url: "/v1/webhooks/stripe", headers: { "content-type": "application/json", "stripe-signature": "t=1,v1=bad" }, payload: JSON.stringify(event) });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(await state()).toEqual({ payment: "pending", coins: 0, event: 0 });
  });

  it("إشعار Google Play: فشل ثم إعادة الإرسال ينفذ الاسترداد", async () => {
    const { u, p } = await setup();
    const token = `gp_${uniq()}`;
    await db.update(schema.payments).set({ provider: "google_play", providerRef: token }).where(eq(schema.payments.id, p.id));
    await walletLib.creditPayment(p.id, {});
    process.env.GOOGLE_RTDN_TOKEN = "rtdn-test";
    const payload = { message: { messageId: uniq(), data: Buffer.from(JSON.stringify({ voidedPurchaseNotification: { purchaseToken: token } })).toString("base64") } };
    const push = () => api("POST", "/webhooks/google-play?token=rtdn-test", { body: payload });
    await db.execute(`CREATE FUNCTION sec_fail2() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id = '${p.id}' THEN RAISE EXCEPTION 'simulated outage'; END IF; RETURN NEW; END $$`);
    await db.execute(`CREATE TRIGGER sec_fail2 BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION sec_fail2()`);
    try { expect((await push()).status).toBe(500); }
    finally { await db.execute(`DROP TRIGGER sec_fail2 ON payments`); await db.execute(`DROP FUNCTION sec_fail2()`); }
    expect((await push()).status).toBe(200);
    delete process.env.GOOGLE_RTDN_TOKEN;
    expect((await db.select().from(schema.payments).where(eq(schema.payments.id, p.id)))[0].status).toBe("refunded");
    expect((await db.select().from(schema.wallets).where(eq(schema.wallets.userId, u.id)))[0].coins).toBe(0);
  });
});
