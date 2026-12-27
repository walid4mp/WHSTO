import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { resolveTxt } from "node:dns/promises";
import { db, schema } from "../db/index.js";
import { me } from "../lib/auth.js";
import { parse } from "../lib/validate.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { requirePermission } from "../lib/rbac.js";
import { adminAudit } from "../lib/audit.js";
import { sendMail } from "../lib/mailer.js";
import { EMAILS, emailSettings, fromHeader, invalidateEmailSettings, renderEmail, textsFor, type Locale, type Overrides } from "../lib/emails.js";

const LOCALES: Locale[] = ["ar", "en", "fr"];
const zType = z.string().refine((t) => t in EMAILS, "unknown_template");
const zLocaleE = z.enum(["ar", "en", "fr"]);
const zTexts = z.object({ subject: z.string().max(200), heading: z.string().max(200), body: z.string().max(5000), cta: z.string().max(60), note: z.string().max(600) }).partial();

/** SPF وDKIM وDMARC لنطاق المرسل (قراءة DNS عامة فقط) */
async function txt(name: string) {
  try { return (await resolveTxt(name)).map((r) => r.join("")); } catch { return []; }
}
export async function mailDnsReport(domain: string) {
  const DKIM_SELECTORS = ["brevo1", "brevo2", "mail", "resend", "default", "google", "k1"];
  const [root, dmarc, ...dk] = await Promise.all([txt(domain), txt(`_dmarc.${domain}`), ...DKIM_SELECTORS.map((s) => txt(`${s}._domainkey.${domain}`))]);
  const spf = root.filter((r) => r.toLowerCase().startsWith("v=spf1"));
  const dkim = DKIM_SELECTORS.map((s, i) => ({ selector: s, found: dk[i].some((r) => /v=DKIM1|k=rsa|p=/i.test(r)) })).filter((x) => x.found);
  const dm = dmarc.find((r) => r.toLowerCase().startsWith("v=dmarc1")) ?? null;
  const policy = dm ? /p=(\w+)/i.exec(dm)?.[1]?.toLowerCase() ?? null : null;
  return {
    domain,
    spf: { ok: spf.length === 1, records: spf, includesBrevo: spf.some((r) => /brevo|sendinblue/i.test(r)), multiple: spf.length > 1 },
    dkim: { ok: dkim.length > 0, selectors: dkim.map((d) => d.selector) },
    dmarc: { ok: !!dm, record: dm, policy },
  };
}

export default async function adminEmailRoutes(app: FastifyInstance) {
  const guard = { preHandler: requirePermission("site.manage") };

  app.get("/admin/emails", guard, async () => {
    const st = await emailSettings();
    return {
      from: { security: fromHeader("security"), official: fromHeader("official") },
      items: Object.entries(EMAILS).map(([type, d]) => ({
        type, sender: d.sender, locked: d.locked, enabled: d.locked || !st.disabled.includes(type), hasCode: !!d.code, hasCta: !!d.path,
        texts: Object.fromEntries(LOCALES.map((l) => [l, textsFor(type, l, st.overrides)])),
        defaults: d.texts, customized: Object.fromEntries(LOCALES.map((l) => [l, !!st.overrides[type]?.[l] && Object.keys(st.overrides[type]![l]!).length > 0])),
      })),
    };
  });

  // معاينة HTML ببيانات نموذجية (أو بنصوص غير محفوظة بعد لمعاينة التعديل قبل الحفظ)
  app.post("/admin/emails/preview", guard, async (req) => {
    const b = parse(z.object({ type: zType, locale: zLocaleE, texts: zTexts.optional() }), req.body);
    const st = await emailSettings();
    const ov: Overrides = b.texts ? { ...st.overrides, [b.type]: { ...st.overrides[b.type], [b.locale]: b.texts } } : st.overrides;
    const r = renderEmail(b.type, b.locale, EMAILS[b.type].sample, ov);
    return { subject: r.subject, html: r.html, text: r.text, from: fromHeader(r.sender) };
  });

  app.put("/admin/emails/:type/:locale", guard, async (req) => {
    const { type, locale } = parse(z.object({ type: zType, locale: zLocaleE }), req.params);
    const texts = parse(zTexts, req.body ?? {});
    const st = await emailSettings();
    const clean = Object.fromEntries(Object.entries(texts).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => [k, v!.trim()]));
    // الرموز لا تُحذف من القوالب التي تحملها: الرمز يظهر دائماً في صندوقه الخاص، والنص لا يستطيع إخفاءه
    const next: Overrides = { ...st.overrides, [type]: { ...st.overrides[type], [locale]: clean } };
    await db.insert(schema.siteSettings).values({ key: "email.templates", value: next, updatedBy: me(req).id })
      .onConflictDoUpdate({ target: schema.siteSettings.key, set: { value: next, updatedBy: me(req).id, updatedAt: new Date() } });
    invalidateEmailSettings();
    await adminAudit(req, "email.template", "email", type, { locale, texts: clean }, st.overrides[type]?.[locale] ?? null);
    return { ok: true, texts: textsFor(type, locale, next) };
  });

  app.put("/admin/emails/:type/enabled", guard, async (req) => {
    const { type } = parse(z.object({ type: zType }), req.params);
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    if (EMAILS[type].locked && !enabled) throw forbidden("security_email_locked");
    const st = await emailSettings();
    const types = enabled ? st.disabled.filter((t) => t !== type) : [...new Set([...st.disabled, type])];
    await db.insert(schema.siteSettings).values({ key: "email.disabled", value: { types }, updatedBy: me(req).id })
      .onConflictDoUpdate({ target: schema.siteSettings.key, set: { value: { types }, updatedBy: me(req).id, updatedAt: new Date() } });
    invalidateEmailSettings();
    await adminAudit(req, "email.enabled", "email", type, { enabled }, { enabled: !st.disabled.includes(type) });
    return { ok: true };
  });

  // رسالة تجريبية إلى بريد المشرف نفسه فقط (لا إرسال تجريبي لعناوين أخرى)
  app.post("/admin/emails/test", { ...guard, config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ type: zType, locale: zLocaleE }), req.body);
    const [u] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, me(req).id));
    if (!u?.email) throw badRequest("no_email");
    const r = await sendMail(u.email, b.type, { ...EMAILS[b.type].sample, code: EMAILS[b.type].code ? "000000" : "" }, b.locale, { force: true });
    await adminAudit(req, "email.test", "email", b.type, { locale: b.locale, via: r.via });
    return { ok: true, via: r.via };
  });

  // رسالة إدارية لمستخدم: نوع admin_message بنصه الخاص (يُهرَّب كاملاً)
  app.post("/admin/users/:id/email", { preHandler: requirePermission("users.manage"), config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const b = parse(z.object({ message: z.string().trim().min(3).max(4000) }), req.body);
    const [u] = await db.select({ email: schema.users.email, name: schema.users.displayName, locale: schema.users.locale, status: schema.users.status }).from(schema.users).where(eq(schema.users.id, id));
    if (!u?.email || u.status === "deleted") throw badRequest("no_email");
    const r = await sendMail(u.email, "admin_message", { name: u.name, message: b.message }, u.locale);
    await adminAudit(req, "email.admin_message", "user", id, { via: r.via, length: b.message.length });
    return { ok: true, via: r.via };
  });

  app.get("/admin/emails/dns", guard, async () => {
    const m = /@([^>\s]+)/.exec(fromHeader("security"));
    return mailDnsReport((m?.[1] ?? "whsto.com").toLowerCase());
  });
}
