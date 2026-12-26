import nodemailer, { type Transporter } from "nodemailer";
import { config, isProd } from "../config.js";
import { db, schema } from "../db/index.js";
import { AppError } from "./errors.js";

type Locale = "ar" | "en" | "fr";
type Rendered = { subject: string; text: string; html: string };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const page = (loc: Locale, body: string) =>
  `<!doctype html><html lang="${loc}" dir="${loc === "ar" ? "rtl" : "ltr"}"><body style="margin:0;padding:24px;background:#f4f4f7;font-family:Arial,Helvetica,sans-serif;color:#111">` +
  `<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">${body}` +
  `<p style="margin-top:28px;color:#888;font-size:12px">WHSTO — Connect. Create. Belong.</p></div></body></html>`;
const codeBox = (code: string) => `<p style="font-size:32px;letter-spacing:8px;font-weight:bold;text-align:center;margin:24px 0" dir="ltr">${esc(code)}</p>`;

const templates: Record<string, Record<Locale, (d: Record<string, string>) => Rendered>> = {
  otp: {
    ar: (d) => ({ subject: `رمز التحقق من WHSTO: ${d.code}`, text: `رمز التحقق الخاص بك هو ${d.code}\nصالح لمدة 10 دقائق. إذا لم تطلب هذا الرمز فتجاهل الرسالة.\n\nWHSTO — Connect. Create. Belong.`,
      html: page("ar", `<p>رمز التحقق الخاص بك:</p>${codeBox(d.code)}<p>صالح لمدة 10 دقائق. إذا لم تطلب هذا الرمز فتجاهل الرسالة.</p>`) }),
    en: (d) => ({ subject: `Your WHSTO code: ${d.code}`, text: `Your verification code is ${d.code}\nIt expires in 10 minutes. If you didn't request it, ignore this email.\n\nWHSTO — Connect. Create. Belong.`,
      html: page("en", `<p>Your verification code:</p>${codeBox(d.code)}<p>It expires in 10 minutes. If you didn't request it, ignore this email.</p>`) }),
    fr: (d) => ({ subject: `Votre code WHSTO : ${d.code}`, text: `Votre code de vérification est ${d.code}\nIl expire dans 10 minutes. Si vous ne l'avez pas demandé, ignorez cet e-mail.\n\nWHSTO — Connect. Create. Belong.`,
      html: page("fr", `<p>Votre code de vérification :</p>${codeBox(d.code)}<p>Il expire dans 10 minutes. Si vous ne l'avez pas demandé, ignorez cet e-mail.</p>`) }),
  },
  support_received: {
    ar: (d) => ({ subject: `استلمنا طلبك #${d.ref}`, text: `مرحباً ${d.name}،\nاستلمنا طلب الدعم «${d.subject}» برقم ${d.ref}.${d.priority === "1" ? "\nأنت موثّق: طلبك في قائمة الأولوية وسنرد عليك عبر هذا البريد." : "\nسنرد عليك عبر هذا البريد."}`,
      html: page("ar", `<p>مرحباً ${esc(d.name)}،</p><p>استلمنا طلب الدعم «<b>${esc(d.subject)}</b>» برقم <b dir="ltr">#${esc(d.ref)}</b>.</p><p>${d.priority === "1" ? "أنت موثّق: طلبك في قائمة الأولوية وسنرد عليك عبر هذا البريد." : "سنرد عليك عبر هذا البريد."}</p>`) }),
    en: (d) => ({ subject: `We received your request #${d.ref}`, text: `Hi ${d.name},\nWe received your support request "${d.subject}" (#${d.ref}).${d.priority === "1" ? "\nYou're verified: your request is in the priority queue and we'll reply to this email." : "\nWe'll reply to this email."}`,
      html: page("en", `<p>Hi ${esc(d.name)},</p><p>We received your support request "<b>${esc(d.subject)}</b>" (<b>#${esc(d.ref)}</b>).</p><p>${d.priority === "1" ? "You're verified: your request is in the priority queue and we'll reply to this email." : "We'll reply to this email."}</p>`) }),
    fr: (d) => ({ subject: `Nous avons reçu votre demande #${d.ref}`, text: `Bonjour ${d.name},\nNous avons reçu votre demande « ${d.subject} » (#${d.ref}).${d.priority === "1" ? "\nVous êtes vérifié : votre demande est prioritaire et nous répondrons à cet e-mail." : "\nNous répondrons à cet e-mail."}`,
      html: page("fr", `<p>Bonjour ${esc(d.name)},</p><p>Nous avons reçu votre demande « <b>${esc(d.subject)}</b> » (<b>#${esc(d.ref)}</b>).</p><p>${d.priority === "1" ? "Vous êtes vérifié : votre demande est prioritaire et nous répondrons à cet e-mail." : "Nous répondrons à cet e-mail."}</p>`) }),
  },
  support_reply: {
    ar: (d) => ({ subject: `رد على طلبك #${d.ref}: ${d.subject}`, text: `${d.reply}\n\n— فريق دعم WHSTO`, html: page("ar", `<p style="white-space:pre-wrap">${esc(d.reply)}</p><p>— فريق دعم WHSTO</p>`) }),
    en: (d) => ({ subject: `Reply to your request #${d.ref}: ${d.subject}`, text: `${d.reply}\n\n— WHSTO Support`, html: page("en", `<p style="white-space:pre-wrap">${esc(d.reply)}</p><p>— WHSTO Support</p>`) }),
    fr: (d) => ({ subject: `Réponse à votre demande #${d.ref} : ${d.subject}`, text: `${d.reply}\n\n— Support WHSTO`, html: page("fr", `<p style="white-space:pre-wrap">${esc(d.reply)}</p><p>— Support WHSTO</p>`) }),
  },
  support_team: {
    ar: (d) => ({ subject: `[أولوية] طلب دعم #${d.ref} من @${d.username}`, text: `من: @${d.username} (${d.type})\nالموضوع: ${d.subject}\n\n${d.body}\n\nالرد من لوحة الإدارة ← الدعم.`, html: page("ar", `<p>من: <b>@${esc(d.username)}</b> (${esc(d.type)})</p><p>الموضوع: <b>${esc(d.subject)}</b></p><p style="white-space:pre-wrap">${esc(d.body)}</p><p>الرد من لوحة الإدارة ← الدعم.</p>`) }),
    en: (d) => ({ subject: `[Priority] Support #${d.ref} from @${d.username}`, text: `From: @${d.username} (${d.type})\nSubject: ${d.subject}\n\n${d.body}`, html: page("en", `<p>From: <b>@${esc(d.username)}</b> (${esc(d.type)})</p><p>Subject: <b>${esc(d.subject)}</b></p><p style="white-space:pre-wrap">${esc(d.body)}</p>`) }),
    fr: (d) => ({ subject: `[Priorité] Support #${d.ref} de @${d.username}`, text: `De : @${d.username} (${d.type})\nObjet : ${d.subject}\n\n${d.body}`, html: page("fr", `<p>De : <b>@${esc(d.username)}</b> (${esc(d.type)})</p><p>Objet : <b>${esc(d.subject)}</b></p><p style="white-space:pre-wrap">${esc(d.body)}</p>`) }),
  },
  security_alert: {
    ar: (d) => ({ subject: "تنبيه أمني من WHSTO", text: `تم رصد نشاط على حسابك: ${d.event}\nإذا لم تكن أنت، غيّر كلمة المرور فوراً.`,
      html: page("ar", `<p>تم رصد نشاط على حسابك: <b>${esc(d.event)}</b></p><p>إذا لم تكن أنت، غيّر كلمة المرور فوراً.</p>`) }),
    en: (d) => ({ subject: "WHSTO security alert", text: `Activity detected on your account: ${d.event}\nIf this wasn't you, change your password immediately.`,
      html: page("en", `<p>Activity detected on your account: <b>${esc(d.event)}</b></p><p>If this wasn't you, change your password immediately.</p>`) }),
    fr: (d) => ({ subject: "Alerte de sécurité WHSTO", text: `Activité détectée sur votre compte : ${d.event}\nSi ce n'était pas vous, changez votre mot de passe immédiatement.`,
      html: page("fr", `<p>Activité détectée sur votre compte : <b>${esc(d.event)}</b></p><p>Si ce n'était pas vous, changez votre mot de passe immédiatement.</p>`) }),
  },
};

/** "WHSTO <no-reply@whsto.com>" ← { name, email } */
export function parseFrom(from: string): { name?: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].replace(/^"|"$/g, "") || undefined, email: m[2].trim() } : { email: from.trim() };
}

/** طلب HTTPS لمزوّد البريد (Resend أو Brevo) — دالة صافية قابلة للاختبار */
export function buildHttpMailRequest(provider: "resend" | "brevo", fromHeader: string, to: string, subject: string, text: string, key: string, html?: string): { url: string; init: RequestInit } {
  if (provider === "resend") {
    return { url: "https://api.resend.com/emails", init: {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromHeader, to: [to], subject, text, ...(html ? { html } : {}) }),
    } };
  }
  const from = parseFrom(fromHeader);
  return { url: "https://api.brevo.com/v3/smtp/email", init: {
    method: "POST", headers: { "api-key": key, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ sender: { name: from.name ?? "WHSTO", email: from.email }, to: [{ email: to }], subject, textContent: text, ...(html ? { htmlContent: html } : {}) }),
  } };
}

// ── مسارات الإرسال ──
// واجهات HTTPS أولاً (المنفذ 443 لا تحجبه الاستضافة)، ثم SMTP على المنفذ المضبوط، ثم المنفذ البديل 2525:
// خطط Render المجانية تحجب 25 و465 و587، وBrevo وأغلب مزودي SMTP يقبلون 2525.
export type MailRoute = { id: string; kind: "resend" | "brevo" | "smtp"; port?: number };
const ALT_SMTP_PORT = 2525;

/** مفتاح واجهة Brevo: BREVO_API_KEY، أو مفتاح API (يبدأ بـ xkeysib-) وُضع في SMTP_PASS */
export function brevoApiKey(): string | undefined {
  if (config.BREVO_API_KEY) return config.BREVO_API_KEY;
  if (config.SMTP_PASS?.startsWith("xkeysib-")) return config.SMTP_PASS;
  return undefined;
}

export function mailRoutes(): MailRoute[] {
  if (config.MAIL_PROVIDER === "log") return [];
  const resend: MailRoute[] = config.RESEND_API_KEY ? [{ id: "resend", kind: "resend" }] : [];
  const brevo: MailRoute[] = brevoApiKey() ? [{ id: "brevo", kind: "brevo" }] : [];
  const http = config.MAIL_PROVIDER === "resend" ? [...resend, ...brevo] : [...brevo, ...resend];
  const smtp: MailRoute[] = [];
  if (config.SMTP_HOST) {
    smtp.push({ id: `smtp:${config.SMTP_PORT}`, kind: "smtp", port: config.SMTP_PORT });
    if (config.SMTP_PORT !== ALT_SMTP_PORT) smtp.push({ id: `smtp:${ALT_SMTP_PORT}`, kind: "smtp", port: ALT_SMTP_PORT });
  }
  return [...http, ...smtp];
}

/** حالة كل مسار: المسار المعطّل يُتجاوز مؤقتاً حتى لا ينتظر كل طلب مهلة الاتصال من جديد */
const down = new Map<string, { until: number; reason: string }>();
let lastGood: string | null = null;
const DOWN_MS = { network: 15 * 60_000, auth: 30 * 60_000, rejected: 2 * 60_000 } as const;

function orderedRoutes(): MailRoute[] {
  const all = mailRoutes();
  const now = Date.now();
  const usable = all.filter((r) => (down.get(r.id)?.until ?? 0) <= now);
  const list = usable.length ? usable : all; // كلها معطلة: نحاول الجميع بدل الاستسلام
  return lastGood ? [...list.filter((r) => r.id === lastGood), ...list.filter((r) => r.id !== lastGood)] : list;
}

/** يزيل أي سر قد يظهر في رسالة خطأ قبل تسجيلها */
function scrub(msg: string): string {
  let s = msg;
  for (const v of [config.SMTP_PASS, config.BREVO_API_KEY, config.RESEND_API_KEY]) if (v && v.length >= 6) s = s.split(v).join("***");
  return s.replace(/\s+/g, " ").slice(0, 300);
}

type MailErr = Error & { code?: string; responseCode?: number; httpStatus?: number };
function failureKind(e: MailErr): keyof typeof DOWN_MS {
  const net = ["ETIMEDOUT", "ECONNECTION", "ESOCKET", "ECONNREFUSED", "ECONNRESET", "ENETUNREACH", "EHOSTUNREACH", "EDNS", "ENOTFOUND", "EAI_AGAIN"];
  if (net.includes(e.code ?? "") || e.name === "TimeoutError" || e.name === "AbortError" || /timeout|timed out|greeting never received|fetch failed/i.test(e.message)) return "network";
  if (e.code === "EAUTH" || e.httpStatus === 401 || e.httpStatus === 403 || e.responseCode === 535) return "auth";
  return "rejected";
}

const transports = new Map<number, Transporter>();
function smtpTransport(port: number): Transporter {
  let t = transports.get(port);
  if (!t) {
    t = nodemailer.createTransport({
      host: config.SMTP_HOST, port, secure: port === 465, requireTLS: port !== 465 && port !== 25,
      auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
      connectionTimeout: 7_000, greetingTimeout: 7_000, socketTimeout: 15_000, dnsTimeout: 5_000,
    });
    transports.set(port, t);
  }
  return t;
}

async function deliver(r: MailRoute, to: string, m: Rendered) {
  if (r.kind === "smtp") {
    await smtpTransport(r.port!).sendMail({ from: config.MAIL_FROM, to, subject: m.subject, text: m.text, html: m.html });
    return;
  }
  const key = (r.kind === "resend" ? config.RESEND_API_KEY : brevoApiKey()) ?? "";
  const { url, init } = buildHttpMailRequest(r.kind, config.MAIL_FROM, to, m.subject, m.text, key, m.html);
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 200);
    throw Object.assign(new Error(`${r.kind} ${res.status}: ${body}`), { httpStatus: res.status });
  }
}

/** آخر رسالة لكل عنوان — متاحة فقط في بيئة التطوير/الاختبار عبر مزوّد log */
export const devOutbox = new Map<string, { subject: string; text: string }>();

async function record(to: string, template: string, subject: string, provider: string, status: string, error: string | null) {
  // لا يُخزَّن رمز التحقق: موضوع رسالة الرمز يُستبدل بكلمة otp
  await db.insert(schema.outboundEmails).values({ to, subject: template === "otp" ? "otp" : subject, template, provider: provider.slice(0, 24), status, error })
    .catch((e) => console.error(`[mail] could not record delivery: ${(e as Error).message}`));
}

/**
 * يرسل رسالة عبر أول مسار ينجح. عند فشل كل المسارات يرمي AppError(503, "mail_delivery_failed")
 * فيحصل المستخدم على رسالة واضحة بدل خطأ داخلي، ولا تُسجَّل الرموز أو كلمات المرور أو المفاتيح.
 */
export async function sendMail(to: string, template: keyof typeof templates, data: Record<string, string>, locale: string = "ar"): Promise<{ via: string }> {
  const loc = (["ar", "en", "fr"].includes(locale) ? locale : "ar") as Locale;
  const m = templates[template][loc](data);
  if (config.MAIL_PROVIDER === "log") {
    if (isProd) throw new AppError(503, "mail_not_configured");
    devOutbox.set(to.toLowerCase(), { subject: m.subject, text: m.text });
    if (config.NODE_ENV === "development") console.log(`[mail:log] → ${to} | ${template}`);
    await record(to, template, m.subject, "log", "logged", null);
    return { via: "log" };
  }
  const routes = orderedRoutes();
  if (!routes.length) throw new AppError(503, "mail_not_configured");
  const errors: string[] = [];
  for (const r of routes) {
    try {
      await deliver(r, to, m);
      down.delete(r.id);
      lastGood = r.id;
      await record(to, template, m.subject, r.id, "sent", errors.length ? errors.join(" | ") : null);
      return { via: r.id };
    } catch (e) {
      const err = e as MailErr;
      const msg = scrub(err.message || String(e));
      const kind = failureKind(err);
      down.set(r.id, { until: Date.now() + DOWN_MS[kind], reason: msg });
      if (lastGood === r.id) lastGood = null;
      errors.push(`${r.id}: ${msg}`);
      console.error(`[mail] ${r.id} delivery failed (${kind}): ${msg}`);
    }
  }
  await record(to, template, m.subject, routes[0].id, "failed", errors.join(" | ").slice(0, 1000));
  throw new AppError(503, "mail_delivery_failed");
}

// ── فحص صحة البريد (بلا أسرار): يُستدعى عند الإقلاع وفي /health/services ──
export type MailRouteHealth = { id: string; ok: boolean; host?: string; latencyMs?: number; error?: string };
let healthCache: { at: number; body: { provider: string; active: string | null; routes: MailRouteHealth[] } } | null = null;
let healthRun: Promise<{ provider: string; active: string | null; routes: MailRouteHealth[] }> | null = null;

async function checkRoute(r: MailRoute): Promise<MailRouteHealth> {
  const t0 = Date.now();
  try {
    if (r.kind === "smtp") {
      await smtpTransport(r.port!).verify();
    } else if (r.kind === "brevo") {
      const res = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": brevoApiKey()!, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw Object.assign(new Error(`brevo ${res.status}: ${(await res.text().catch(() => "")).slice(0, 120)}`), { httpStatus: res.status });
    }
    // Resend: مفاتيح الإرسال المقيّدة لا تملك نقطة فحص، فيُعتمد على نجاح الإرسال الفعلي
    down.delete(r.id);
    return { id: r.id, ok: true, ...(r.kind === "smtp" ? { host: config.SMTP_HOST } : {}), latencyMs: Date.now() - t0 };
  } catch (e) {
    const err = e as MailErr;
    const msg = scrub(err.message || String(e));
    down.set(r.id, { until: Date.now() + DOWN_MS[failureKind(err)], reason: msg });
    return { id: r.id, ok: false, ...(r.kind === "smtp" ? { host: config.SMTP_HOST } : {}), latencyMs: Date.now() - t0, error: msg };
  }
}

export async function mailHealth(maxAgeMs = 5 * 60_000) {
  if (healthCache && Date.now() - healthCache.at < maxAgeMs) return healthCache.body;
  healthRun ??= (async () => {
    const routes = await Promise.all(mailRoutes().map(checkRoute));
    const order = mailRoutes().map((r) => r.id);
    const okIds = routes.filter((r) => r.ok).map((r) => r.id);
    const active = lastGood && okIds.includes(lastGood) ? lastGood : order.find((id) => okIds.includes(id)) ?? null;
    if (active) lastGood = active; // الإرسال التالي يبدأ بالمسار الذي ثبت أنه يعمل
    const body = { provider: config.MAIL_PROVIDER, active, routes };
    healthCache = { at: Date.now(), body };
    return body;
  })().finally(() => { healthRun = null; });
  return healthRun;
}
