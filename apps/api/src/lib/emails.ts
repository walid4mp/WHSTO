import { eq } from "drizzle-orm";
import { config } from "../config.js";
import { db, schema } from "../db/index.js";

/**
 * قوالب البريد: تصميم واحد بهوية WHSTO (متجاوب، RTL للعربية) ونصوص لكل لغة تُعدَّل من لوحة الإدارة.
 * - رسائل الأمان (رموز، كلمة المرور، تغيير البريد، دخول جديد، تنبيهات، حالة الحساب) لا يمكن إيقافها.
 * - كل الروابط HTTPS على whsto.com فقط.
 * - كل النصوص (الافتراضية والمعدّلة من الإدارة) تُهرَّب: لا HTML خام من أي مصدر.
 */
export type Locale = "ar" | "en" | "fr";
export type Rendered = { subject: string; text: string; html: string };
export type Sender = "security" | "official";
type Texts = { subject: string; heading: string; body: string; cta?: string; note?: string };
type Def = { sender: Sender; locked: boolean; code?: boolean; path?: string; sample: Record<string, string>; texts: Record<Locale, Texts> };

const SECURITY_NOTE: Record<Locale, string> = {
  ar: "لن يطلب منك فريق WHSTO كلمة المرور أو رمز التحقق أبداً. إذا لم تقم بهذا الإجراء فغيّر كلمة المرور فوراً.",
  en: "WHSTO will never ask for your password or verification code. If this wasn't you, change your password right away.",
  fr: "WHSTO ne vous demandera jamais votre mot de passe ni votre code. Si ce n'était pas vous, changez votre mot de passe immédiatement.",
};

export const EMAILS: Record<string, Def> = {
  welcome: { sender: "official", locked: false, path: "/home", sample: { name: "Sara" }, texts: {
    ar: { subject: "مرحباً بك في WHSTO", heading: "أهلاً {name}، يسعدنا انضمامك!", body: "حسابك جاهز الآن. أكمل ملفك الشخصي، تابع من يهمك، وشارك أول منشور لك.\n\nنتمنى لك وقتاً ممتعاً مع مجتمع WHSTO.", cta: "ابدأ الآن" },
    en: { subject: "Welcome to WHSTO", heading: "Hi {name}, glad you're here!", body: "Your account is ready. Complete your profile, follow people you care about and share your first post.\n\nEnjoy the WHSTO community.", cta: "Get started" },
    fr: { subject: "Bienvenue sur WHSTO", heading: "Bonjour {name}, ravi de vous voir !", body: "Votre compte est prêt. Complétez votre profil, suivez les personnes qui comptent pour vous et publiez votre premier post.\n\nBonne découverte de la communauté WHSTO.", cta: "Commencer" } } },
  verify_email: { sender: "security", locked: true, code: true, sample: { code: "482913" }, texts: {
    ar: { subject: "تأكيد بريدك الإلكتروني في WHSTO", heading: "أكّد بريدك الإلكتروني", body: "استخدم هذا الرمز لتأكيد بريدك الإلكتروني. صالح لمدة 10 دقائق.", note: "إذا لم تنشئ حساباً في WHSTO فتجاهل هذه الرسالة." },
    en: { subject: "Confirm your WHSTO email", heading: "Confirm your email", body: "Use this code to confirm your email address. It expires in 10 minutes.", note: "If you didn't create a WHSTO account, ignore this email." },
    fr: { subject: "Confirmez votre e-mail WHSTO", heading: "Confirmez votre e-mail", body: "Utilisez ce code pour confirmer votre adresse e-mail. Il expire dans 10 minutes.", note: "Si vous n'avez pas créé de compte WHSTO, ignorez cet e-mail." } } },
  otp: { sender: "security", locked: true, code: true, sample: { code: "482913" }, texts: {
    ar: { subject: "رمز التحقق من WHSTO", heading: "رمز التحقق", body: "رمز التحقق الخاص بك صالح لمدة 10 دقائق. لا تشاركه مع أي شخص.", note: "إذا لم تطلب هذا الرمز فتجاهل الرسالة." },
    en: { subject: "Your WHSTO verification code", heading: "Verification code", body: "Your code expires in 10 minutes. Don't share it with anyone.", note: "If you didn't request this code, ignore this email." },
    fr: { subject: "Votre code de vérification WHSTO", heading: "Code de vérification", body: "Votre code expire dans 10 minutes. Ne le partagez avec personne.", note: "Si vous n'avez pas demandé ce code, ignorez cet e-mail." } } },
  password_reset: { sender: "security", locked: true, code: true, sample: { code: "482913" }, texts: {
    ar: { subject: "إعادة تعيين كلمة المرور في WHSTO", heading: "إعادة تعيين كلمة المرور", body: "طلبتَ إعادة تعيين كلمة المرور. أدخل هذا الرمز في التطبيق أو الموقع لاختيار كلمة مرور جديدة. صالح لمدة 10 دقائق.", note: "إذا لم تطلب ذلك فتجاهل الرسالة؛ كلمة مرورك الحالية لم تتغير." },
    en: { subject: "Reset your WHSTO password", heading: "Reset your password", body: "You asked to reset your password. Enter this code in the app or on the website to choose a new one. It expires in 10 minutes.", note: "If you didn't ask for this, ignore this email; your password hasn't changed." },
    fr: { subject: "Réinitialiser votre mot de passe WHSTO", heading: "Réinitialiser le mot de passe", body: "Vous avez demandé à réinitialiser votre mot de passe. Saisissez ce code dans l'application ou sur le site pour en choisir un nouveau. Il expire dans 10 minutes.", note: "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail ; votre mot de passe n'a pas changé." } } },
  password_changed: { sender: "security", locked: true, path: "/settings", sample: { time: "2026-12-27 10:30 UTC" }, texts: {
    ar: { subject: "تم تغيير كلمة مرور حسابك", heading: "تم تغيير كلمة المرور", body: "تم تغيير كلمة مرور حسابك في WHSTO بتاريخ {time}، وتم تسجيل الخروج من الأجهزة الأخرى.", cta: "مراجعة الأمان" },
    en: { subject: "Your password was changed", heading: "Password changed", body: "Your WHSTO password was changed on {time}, and other devices were signed out.", cta: "Review security" },
    fr: { subject: "Votre mot de passe a été modifié", heading: "Mot de passe modifié", body: "Votre mot de passe WHSTO a été modifié le {time} et les autres appareils ont été déconnectés.", cta: "Vérifier la sécurité" } } },
  email_changed: { sender: "security", locked: true, path: "/settings", sample: { email: "n***@example.com", time: "2026-12-27 10:30 UTC" }, texts: {
    ar: { subject: "تم تغيير البريد الإلكتروني لحسابك", heading: "تغيّر بريدك الإلكتروني", body: "تم تغيير البريد الإلكتروني لحسابك في WHSTO إلى {email} بتاريخ {time}. لن تصل رسائل الحساب إلى هذا العنوان بعد الآن.", cta: "مراجعة الأمان" },
    en: { subject: "Your account email was changed", heading: "Your email changed", body: "The email on your WHSTO account was changed to {email} on {time}. Account emails will no longer be sent to this address.", cta: "Review security" },
    fr: { subject: "L'e-mail de votre compte a été modifié", heading: "Votre e-mail a changé", body: "L'e-mail de votre compte WHSTO a été remplacé par {email} le {time}. Les e-mails du compte ne seront plus envoyés à cette adresse.", cta: "Vérifier la sécurité" } } },
  new_login: { sender: "security", locked: true, path: "/settings", sample: { device: "Chrome · Windows", ip: "102.12.x.x", time: "2026-12-27 10:30 UTC" }, texts: {
    ar: { subject: "تسجيل دخول جديد إلى حسابك", heading: "تسجيل دخول من جهاز جديد", body: "تم تسجيل الدخول إلى حسابك من جهاز لم نره من قبل.\n\nالجهاز: {device}\nالعنوان: {ip}\nالوقت: {time}\n\nإن كنت أنت فلا حاجة لأي إجراء.", cta: "إدارة الأجهزة" },
    en: { subject: "New sign-in to your account", heading: "Sign-in from a new device", body: "Your account was signed in from a device we haven't seen before.\n\nDevice: {device}\nAddress: {ip}\nTime: {time}\n\nIf this was you, no action is needed.", cta: "Manage devices" },
    fr: { subject: "Nouvelle connexion à votre compte", heading: "Connexion depuis un nouvel appareil", body: "Votre compte a été connecté depuis un appareil inconnu.\n\nAppareil : {device}\nAdresse : {ip}\nHeure : {time}\n\nSi c'était vous, aucune action n'est nécessaire.", cta: "Gérer les appareils" } } },
  security_alert: { sender: "security", locked: true, path: "/settings", sample: { event: "two-step verification turned off" }, texts: {
    ar: { subject: "تنبيه أمني من WHSTO", heading: "نشاط مهم على حسابك", body: "تم رصد نشاط على حسابك: {event}", cta: "مراجعة الأمان" },
    en: { subject: "WHSTO security alert", heading: "Important activity on your account", body: "Activity detected on your account: {event}", cta: "Review security" },
    fr: { subject: "Alerte de sécurité WHSTO", heading: "Activité importante sur votre compte", body: "Activité détectée sur votre compte : {event}", cta: "Vérifier la sécurité" } } },
  activity: { sender: "official", locked: false, path: "/notifications", sample: { name: "Sara", summary: "You have 5 new notifications" }, texts: {
    ar: { subject: "نشاط جديد في WHSTO", heading: "مرحباً {name}", body: "{summary}", cta: "فتح الإشعارات" },
    en: { subject: "New activity on WHSTO", heading: "Hi {name}", body: "{summary}", cta: "Open notifications" },
    fr: { subject: "Nouvelle activité sur WHSTO", heading: "Bonjour {name}", body: "{summary}", cta: "Ouvrir les notifications" } } },
  admin_message: { sender: "official", locked: false, sample: { name: "Sara", message: "Thanks for being part of WHSTO." }, texts: {
    ar: { subject: "رسالة من فريق WHSTO", heading: "مرحباً {name}", body: "{message}\n\n— فريق WHSTO" },
    en: { subject: "A message from the WHSTO team", heading: "Hi {name}", body: "{message}\n\n— The WHSTO team" },
    fr: { subject: "Un message de l'équipe WHSTO", heading: "Bonjour {name}", body: "{message}\n\n— L'équipe WHSTO" } } },
  suspended: { sender: "official", locked: true, sample: { reason: "Repeated spam", until: "2027-01-03" }, texts: {
    ar: { subject: "تم تقييد حسابك في WHSTO", heading: "حسابك موقوف مؤقتاً", body: "تم إيقاف حسابك بسبب: {reason}\nينتهي الإيقاف في: {until}\n\nإذا كنت تعتقد أن هذا خطأ يمكنك التواصل مع الدعم بالرد على هذه الرسالة من صفحة المساعدة." },
    en: { subject: "Your WHSTO account was restricted", heading: "Your account is suspended", body: "Your account was suspended for: {reason}\nThe suspension ends on: {until}\n\nIf you think this is a mistake, contact support from the help page." },
    fr: { subject: "Votre compte WHSTO a été restreint", heading: "Votre compte est suspendu", body: "Votre compte a été suspendu pour : {reason}\nFin de la suspension : {until}\n\nSi vous pensez qu'il s'agit d'une erreur, contactez le support depuis la page d'aide." } } },
  reactivated: { sender: "official", locked: true, path: "/home", sample: { name: "Sara" }, texts: {
    ar: { subject: "تمت إعادة تفعيل حسابك في WHSTO", heading: "مرحباً بعودتك {name}", body: "تمت إعادة تفعيل حسابك ويمكنك استخدامه كالمعتاد. نرجو الالتزام بإرشادات المجتمع.", cta: "فتح WHSTO" },
    en: { subject: "Your WHSTO account is active again", heading: "Welcome back, {name}", body: "Your account has been reactivated and you can use it as usual. Please follow the community guidelines.", cta: "Open WHSTO" },
    fr: { subject: "Votre compte WHSTO est réactivé", heading: "Bon retour, {name}", body: "Votre compte a été réactivé et vous pouvez l'utiliser normalement. Merci de respecter les règles de la communauté.", cta: "Ouvrir WHSTO" } } },
  support_received: { sender: "official", locked: true, sample: { name: "Sara", ref: "A1B2C3", subject: "Login issue", priority: "" }, texts: {
    ar: { subject: "استلمنا طلبك #{ref}", heading: "مرحباً {name}", body: "استلمنا طلب الدعم «{subject}» برقم #{ref}.\n{priorityLine}سنرد عليك عبر هذا البريد." },
    en: { subject: "We received your request #{ref}", heading: "Hi {name}", body: "We received your support request \"{subject}\" (#{ref}).\n{priorityLine}We'll reply to this email." },
    fr: { subject: "Nous avons reçu votre demande #{ref}", heading: "Bonjour {name}", body: "Nous avons reçu votre demande « {subject} » (#{ref}).\n{priorityLine}Nous répondrons à cet e-mail." } } },
  support_reply: { sender: "official", locked: true, sample: { ref: "A1B2C3", subject: "Login issue", reply: "We fixed it, please try again." }, texts: {
    ar: { subject: "رد على طلبك #{ref}: {subject}", heading: "رد فريق الدعم", body: "{reply}\n\n— فريق دعم WHSTO" },
    en: { subject: "Reply to your request #{ref}: {subject}", heading: "Support replied", body: "{reply}\n\n— WHSTO Support" },
    fr: { subject: "Réponse à votre demande #{ref} : {subject}", heading: "Réponse du support", body: "{reply}\n\n— Support WHSTO" } } },
  support_team: { sender: "official", locked: true, sample: { ref: "A1B2C3", username: "sara", type: "pro", subject: "Login issue", body: "I can't sign in." }, texts: {
    ar: { subject: "[أولوية] طلب دعم #{ref} من @{username}", heading: "طلب دعم ذو أولوية", body: "من: @{username} ({type})\nالموضوع: {subject}\n\n{body}\n\nالرد من لوحة الإدارة ← الدعم." },
    en: { subject: "[Priority] Support #{ref} from @{username}", heading: "Priority support request", body: "From: @{username} ({type})\nSubject: {subject}\n\n{body}" },
    fr: { subject: "[Priorité] Support #{ref} de @{username}", heading: "Demande de support prioritaire", body: "De : @{username} ({type})\nObjet : {subject}\n\n{body}" } } },
};
export type EmailType = keyof typeof EMAILS;
/** قوالب تحمل رمزاً سرياً: لا يُخزَّن موضوعها ولا تُدمج كتكرار */
export const CODE_TEMPLATES = new Set(Object.entries(EMAILS).filter(([, d]) => d.code).map(([k]) => k));

const PRIORITY_LINE: Record<Locale, string> = { ar: "أنت موثّق: طلبك في قائمة الأولوية. ", en: "You're verified: your request is in the priority queue. ", fr: "Vous êtes vérifié : votre demande est prioritaire. " };
const FOOTER: Record<Locale, { tagline: string; why: string; help: string; privacy: string; settings: string }> = {
  ar: { tagline: "WHSTO — تواصل. أبدع. انتمِ.", why: "تلقيت هذه الرسالة لأن لديك حساباً في WHSTO.", help: "المساعدة", privacy: "الخصوصية", settings: "الإعدادات" },
  en: { tagline: "WHSTO — Connect. Create. Belong.", why: "You received this email because you have a WHSTO account.", help: "Help", privacy: "Privacy", settings: "Settings" },
  fr: { tagline: "WHSTO — Connecter. Créer. Appartenir.", why: "Vous recevez cet e-mail car vous avez un compte WHSTO.", help: "Aide", privacy: "Confidentialité", settings: "Paramètres" },
};

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fill = (s: string, d: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => d[k] ?? "");
/** القيم المتغيرة (عنوان IP، تاريخ، بريد) تُعزل اتجاهياً حتى لا تنقلب داخل النص العربي */
const fillIso = (s: string, d: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => (d[k] ? `\u2068${d[k]}\u2069` : d[k] ?? ""));

/** رابط آمن: HTTPS على whsto.com أو نطاقاته الفرعية فقط، وإلا الصفحة الرئيسية */
export function safeLink(path: string | undefined): string {
  const base = config.PUBLIC_WEB_URL.replace(/\/+$/, "");
  const fallback = "https://www.whsto.com/WHSTO.SOCIAL";
  try {
    const u = new URL(base + (path ?? ""));
    if (u.protocol === "https:" && (u.hostname === "whsto.com" || u.hostname.endsWith(".whsto.com"))) return u.toString();
  } catch { /* fallthrough */ }
  return fallback;
}

/** عنوان المرسل حسب النوع: الاسم يتغير، والعنوان واحد (المعرّف في MAIL_FROM أو MAIL_FROM_ADDRESS) */
export function fromHeader(sender: Sender): string {
  const m = /<([^>]+)>/.exec(config.MAIL_FROM);
  const address = (config.MAIL_FROM_ADDRESS ?? (m ? m[1] : config.MAIL_FROM)).trim();
  return `${sender === "security" ? "WHSTO Security" : "WHSTO Official"} <${address}>`;
}

export type Overrides = Record<string, Partial<Record<Locale, Partial<Texts>>>>;
let cache: { at: number; overrides: Overrides; disabled: string[] } | null = null;
export async function emailSettings() {
  if (cache && Date.now() - cache.at < 30_000) return cache;
  const rows = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, "email.templates")).catch(() => []);
  const dis = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, "email.disabled")).catch(() => []);
  const overrides = (rows[0]?.value ?? {}) as Overrides;
  const disabled = Array.isArray((dis[0]?.value as { types?: unknown })?.types) ? ((dis[0]!.value as { types: string[] }).types) : [];
  cache = { at: Date.now(), overrides, disabled };
  return cache;
}
export const invalidateEmailSettings = () => { cache = null; };

export function textsFor(type: string, loc: Locale, overrides: Overrides): Texts {
  const def = EMAILS[type];
  const o = overrides[type]?.[loc] ?? {};
  const pick = (k: keyof Texts) => (typeof o[k] === "string" && o[k]!.trim() ? o[k]! : def.texts[loc][k]);
  return { subject: pick("subject")!, heading: pick("heading")!, body: pick("body")!, cta: pick("cta"), note: pick("note") };
}

/** يبني الرسالة النهائية (نص عادي + HTML متجاوب بهوية WHSTO) */
export function renderEmail(type: string, locale: string, data: Record<string, string>, overrides: Overrides = {}): Rendered & { sender: Sender } {
  const def = EMAILS[type];
  if (!def) throw new Error(`unknown email template ${type}`);
  const loc = (["ar", "en", "fr"].includes(locale) ? locale : "ar") as Locale;
  const d: Record<string, string> = { ...data, priorityLine: data.priority === "1" ? PRIORITY_LINE[loc] : "" };
  const tx = textsFor(type, loc, overrides);
  const rtl = loc === "ar";
  const dir = rtl ? "rtl" : "ltr", align = rtl ? "right" : "left";
  const subject = fill(tx.subject, d).replace(/\s+/g, " ").trim();
  const heading = fill(tx.heading, d);
  const body = (rtl ? fillIso : fill)(tx.body, d);
  const url = def.path ? safeLink(def.path) : null;
  const note = def.sender === "security" ? [tx.note ? fill(tx.note, d) : null, SECURITY_NOTE[loc]].filter(Boolean).join(" ") : tx.note ? fill(tx.note, d) : "";
  const f = FOOTER[loc];
  const paras = body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.7;color:#2b2540">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const code = def.code && d.code ? `<div style="margin:22px 0;text-align:center"><div dir="ltr" style="display:inline-block;padding:14px 22px;border-radius:12px;background:#f3effd;border:1px solid #e1d8fb;font-family:'Courier New',monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#4b2db3">${esc(d.code)}</div></div>` : "";
  const cta = url && tx.cta ? `<div style="margin:24px 0;text-align:center"><a href="${esc(url)}" style="display:inline-block;padding:13px 28px;border-radius:999px;background:#7652d6;background-image:linear-gradient(135deg,#7652d6,#a46cf0);color:#ffffff;text-decoration:none;font-weight:700;font-size:15px">${esc(fill(tx.cta, d))}</a></div>` : "";
  const noteHtml = note ? `<p style="margin:18px 0 0;padding:12px 14px;border-radius:10px;background:#faf7ef;border:1px solid #f0e3bd;font-size:13px;line-height:1.6;color:#6b5a2b">${esc(note)}</p>` : "";
  const link = (p: string, l: string) => `<a href="${esc(safeLink(p))}" style="color:#7652d6;text-decoration:none">${esc(l)}</a>`;
  const html = `<!doctype html><html lang="${loc}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:#f2f0f7;-webkit-text-size-adjust:100%">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(heading)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f0f7"><tr><td align="center" style="padding:24px 12px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;box-shadow:0 6px 24px rgba(60,30,120,.08)">` +
    `<tr><td style="background:#1b1430;background-image:linear-gradient(135deg,#2a1a57,#7652d6);padding:22px 28px" align="${align}" dir="${dir}">` +
    `<span style="font-family:Arial,Helvetica,sans-serif;font-size:26px;font-weight:800;letter-spacing:2px;color:#ffffff">WHST<span style="color:#e5b23a">O</span></span>` +
    `<span style="display:block;margin-top:4px;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#d9ceff">${def.sender === "security" ? "WHSTO Security" : "WHSTO Official"}</span></td></tr>` +
    `<tr><td dir="${dir}" style="padding:28px;font-family:Tahoma,Arial,Helvetica,sans-serif;text-align:${align}">` +
    `<h1 style="margin:0 0 16px;font-size:21px;line-height:1.4;color:#1b1430">${esc(heading)}</h1>${paras}${code}${cta}${noteHtml}</td></tr>` +
    `<tr><td dir="${dir}" style="padding:18px 28px 24px;border-top:1px solid #eeeaf6;font-family:Tahoma,Arial,Helvetica,sans-serif;font-size:12px;line-height:1.7;color:#8a83a0;text-align:${align}">` +
    `<div style="font-weight:700;color:#5b5373">${esc(f.tagline)}</div><div>${esc(f.why)}</div>` +
    `<div style="margin-top:6px">${link("/help", f.help)} · ${link("/privacy", f.privacy)} · ${link("/settings", f.settings)}</div></td></tr>` +
    `</table></td></tr></table></body></html>`;
  const text = [heading, "", body, def.code && d.code ? `\n${d.code}\n` : "", url && tx.cta ? `${fill(tx.cta, d)}: ${url}` : "", note ? `\n${note}` : "", "", f.tagline].filter((x) => x !== "").join("\n");
  return { subject, text, html, sender: def.sender };
}
