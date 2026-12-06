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
  });
}

/** آخر رسالة لكل عنوان — متاحة فقط في بيئة التطوير/الاختبار عبر مزوّد log */
export const devOutbox = new Map<string, { subject: string; text: string }>();

export async function sendMail(to: string, template: keyof typeof templates, data: Record<string, string>, locale: string = "ar") {
  const loc = (["ar", "en", "fr"].includes(locale) ? locale : "ar") as Locale;
  const { subject, text } = templates[template][loc](data);
  let status = "sent", error: string | null = null;
  if (transport) {
    try { await transport.sendMail({ from: config.MAIL_FROM, to, subject, text }); }
    catch (e) { status = "failed"; error = (e as Error).message; }
  } else {
    if (isProd) throw new Error("MAIL_PROVIDER=log is not allowed in production");
    status = "logged";
    devOutbox.set(to.toLowerCase(), { subject, text });
    if (config.NODE_ENV === "development") console.log(`[mail:log] → ${to} | ${subject}`);
  }
  await db.insert(schema.outboundEmails).values({ to, subject: template === "otp" ? "otp" : subject, template, provider: config.MAIL_PROVIDER, status, error });
  if (status === "failed") throw new Error("mail_delivery_failed");
}
