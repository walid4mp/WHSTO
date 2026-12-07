import nodemailer from "nodemailer";
import { config, isProd } from "../config.js";
import { db, schema } from "../db/index.js";

type Locale = "ar" | "en" | "fr";
const templates: Record<string, Record<Locale, (d: Record<string, string>) => { subject: string; text: string }>> = {
  otp: {
    ar: (d) => ({ subject: `رمز التحقق من WHSTO: ${d.code}`, text: `رمز التحقق الخاص بك هو ${d.code}\nصالح لمدة 10 دقائق. إذا لم تطلب هذا الرمز فتجاهل الرسالة.\n\nWHSTO — Connect. Create. Belong.` }),
    en: (d) => ({ subject: `Your WHSTO code: ${d.code}`, text: `Your verification code is ${d.code}\nIt expires in 10 minutes. If you didn't request it, ignore this email.\n\nWHSTO — Connect. Create. Belong.` }),
    fr: (d) => ({ subject: `Votre code WHSTO : ${d.code}`, text: `Votre code de vérification est ${d.code}\nIl expire dans 10 minutes. Si vous ne l'avez pas demandé, ignorez cet e-mail.\n\nWHSTO — Connect. Create. Belong.` }),
  },
  security_alert: {
    ar: (d) => ({ subject: "تنبيه أمني من WHSTO", text: `تم رصد نشاط على حسابك: ${d.event}\nإذا لم تكن أنت، غيّر كلمة المرور فوراً.` }),
    en: (d) => ({ subject: "WHSTO security alert", text: `Activity detected on your account: ${d.event}\nIf this wasn't you, change your password immediately.` }),
    fr: (d) => ({ subject: "Alerte de sécurité WHSTO", text: `Activité détectée sur votre compte : ${d.event}\nSi ce n'était pas vous, changez votre mot de passe immédiatement.` }),
  },
};

let transport: ReturnType<typeof nodemailer.createTransport> | null = null;
if (config.MAIL_PROVIDER === "smtp") {
  transport = nodemailer.createTransport({
    host: config.SMTP_HOST, port: config.SMTP_PORT, secure: config.SMTP_PORT === 465,
    auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
}

/** "WHSTO <no-reply@whsto.com>" ← { name, email } */
export function parseFrom(from: string): { name?: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].replace(/^"|"$/g, "") || undefined, email: m[2].trim() } : { email: from.trim() };
}

/** طلب HTTPS لمزوّد البريد (Resend أو Brevo) — دالة صافية قابلة للاختبار */
export function buildHttpMailRequest(provider: "resend" | "brevo", fromHeader: string, to: string, subject: string, text: string, key: string): { url: string; init: RequestInit } {
  if (provider === "resend") {
    return { url: "https://api.resend.com/emails", init: {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromHeader, to: [to], subject, text }),
    } };
  }
  const from = parseFrom(fromHeader);
  return { url: "https://api.brevo.com/v3/smtp/email", init: {
    method: "POST", headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ sender: { name: from.name ?? "WHSTO", email: from.email }, to: [{ email: to }], subject, textContent: text }),
  } };
}

/** إرسال عبر واجهات HTTPS (تعمل حيث تُحجب منافذ SMTP، مثل خطط Render المجانية) */
async function sendViaHttp(to: string, subject: string, text: string) {
  const provider = config.MAIL_PROVIDER as "resend" | "brevo";
  const key = (provider === "resend" ? config.RESEND_API_KEY : config.BREVO_API_KEY) ?? "";
  const { url, init } = buildHttpMailRequest(provider, config.MAIL_FROM, to, subject, text, key);
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${provider} ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
}

/** آخر رسالة لكل عنوان — متاحة فقط في بيئة التطوير/الاختبار عبر مزوّد log */
export const devOutbox = new Map<string, { subject: string; text: string }>();

export async function sendMail(to: string, template: keyof typeof templates, data: Record<string, string>, locale: string = "ar") {
  const loc = (["ar", "en", "fr"].includes(locale) ? locale : "ar") as Locale;
  const { subject, text } = templates[template][loc](data);
  let status = "sent", error: string | null = null;
  if (transport || config.MAIL_PROVIDER === "resend" || config.MAIL_PROVIDER === "brevo") {
    try {
      if (transport) await transport.sendMail({ from: config.MAIL_FROM, to, subject, text });
      else await sendViaHttp(to, subject, text);
    } catch (e) { status = "failed"; error = (e as Error).message.slice(0, 500); console.error(`[mail] ${config.MAIL_PROVIDER} delivery failed: ${error}`); }
  } else {
    if (isProd) throw new Error("MAIL_PROVIDER=log is not allowed in production");
    status = "logged";
    devOutbox.set(to.toLowerCase(), { subject, text });
    if (config.NODE_ENV === "development") console.log(`[mail:log] → ${to} | ${subject}`);
  }
  await db.insert(schema.outboundEmails).values({ to, subject: template === "otp" ? "otp" : subject, template, provider: config.MAIL_PROVIDER, status, error });
  if (status === "failed") throw new Error("mail_delivery_failed");
}
