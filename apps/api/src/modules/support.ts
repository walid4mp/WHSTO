import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, me } from "../lib/auth.js";
import { requirePermission } from "../lib/rbac.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, notFound } from "../lib/errors.js";
import { config } from "../config.js";
import { sendMail } from "../lib/mailer.js";
import { moderateText } from "../lib/moderation.js";
import { userHasBenefit } from "../lib/verification.js";
import { notify } from "../lib/notify.js";
import { adminAudit as audit } from "../lib/audit.js";

const SR = schema.supportRequests, U = schema.users;
const ref = (id: string) => id.slice(0, 8).toUpperCase();

/**
 * الدعم عبر البريد: كل مستخدم يرسل طلباً ويتلقى تأكيداً ثم الرد على بريده.
 * أصحاب ميزة التوثيق prioritySupport: طلبهم في قائمة الأولوية ويصل فوراً إلى بريد فريق الدعم (SUPPORT_EMAIL).
 * لا يُسجَّل نص الطلب في السجلات.
 */
export default async function supportRoutes(app: FastifyInstance) {
  app.post("/support/requests", { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ subject: z.string().trim().min(3).max(140), body: z.string().trim().min(10).max(4000) }), req.body);
    const uid = me(req).id;
    if ((await moderateText(`${b.subject} ${b.body}`, uid)).blocked) throw badRequest("content_policy_violation");
    const [u] = await db.select({ email: U.email, emailVerifiedAt: U.emailVerifiedAt, name: U.displayName, username: U.username, locale: U.locale, type: U.verifiedType }).from(U).where(eq(U.id, uid));
    if (!u.email || !u.emailVerifiedAt) throw badRequest("email_required");
    const open = await db.select({ id: SR.id }).from(SR).where(and(eq(SR.userId, uid), eq(SR.status, "open")));
    if (open.length >= 5) throw badRequest("too_many_open_requests");
    const priority = await userHasBenefit(uid, "prioritySupport");
    const [r] = await db.insert(SR).values({ userId: uid, subject: b.subject, body: b.body, priority }).returning();
    // البريد لا يُفشل الطلب: الطلب محفوظ ويظهر في لوحة الإدارة حتى لو تعطل البريد
    const confirmed = await sendMail(u.email, "support_received", { ref: ref(r.id), name: u.name, subject: b.subject, priority: priority ? "1" : "0" }, u.locale).then(() => true, () => false);
    let emailed = false;
    if (priority && config.SUPPORT_EMAIL) {
      emailed = await sendMail(config.SUPPORT_EMAIL, "support_team", { ref: ref(r.id), username: u.username, type: u.type ?? "-", subject: b.subject, body: b.body }, "ar").then(() => true, () => false);
      if (emailed) await db.update(SR).set({ emailed: true }).where(eq(SR.id, r.id));
    }
    return { request: { id: r.id, ref: ref(r.id), subject: r.subject, priority, status: r.status, createdAt: r.createdAt }, confirmationSent: confirmed };
  });

  app.get("/support/requests", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ id: SR.id, subject: SR.subject, body: SR.body, priority: SR.priority, status: SR.status, reply: SR.reply, repliedAt: SR.repliedAt, createdAt: SR.createdAt })
      .from(SR).where(eq(SR.userId, me(req).id)).orderBy(desc(SR.createdAt)).limit(50);
    return { items: rows.map((r) => ({ ...r, ref: ref(r.id) })), priority: await userHasBenefit(me(req).id, "prioritySupport") };
  });

  // لوحة الإدارة: الأولوية أولاً ثم الأقدم
  app.get("/admin/support", { preHandler: requirePermission("reports.handle") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["open", "answered", "closed"]).default("open") }), req.query);
    const rows = await db.select({ r: SR, username: U.username, displayName: U.displayName, verifiedType: U.verifiedType }).from(SR).innerJoin(U, eq(U.id, SR.userId))
      .where(eq(SR.status, q.status)).orderBy(desc(SR.priority), q.status === "open" ? SR.createdAt : desc(SR.createdAt)).limit(200);
    return { items: rows.map(({ r, ...u }) => ({ ...r, ref: ref(r.id), user: u })) };
  });
  app.post("/admin/support/:id/reply", { preHandler: requirePermission("reports.handle") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ reply: z.string().trim().min(2).max(6000), close: z.boolean().default(false) }), req.body);
    const [r] = await db.select({ r: SR, email: U.email, locale: U.locale }).from(SR).innerJoin(U, eq(U.id, SR.userId)).where(eq(SR.id, id));
    if (!r) throw notFound();
    if (!r.email) throw badRequest("email_required");
    await sendMail(r.email, "support_reply", { ref: ref(id), subject: r.r.subject, reply: b.reply }, r.locale);
    await db.update(SR).set({ reply: b.reply, repliedAt: new Date(), repliedBy: me(req).id, status: b.close ? "closed" : "answered" }).where(eq(SR.id, id));
    await notify({ userId: r.r.userId, type: "support_reply", entityType: "support", entityId: id, data: { ref: ref(id) } }).catch(() => {});
    await audit(req, "support.reply", "support_request", id, { close: b.close });
    return { ok: true };
  });
  app.post("/admin/support/:id/status", { preHandler: requirePermission("reports.handle") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { status } = parse(z.object({ status: z.enum(["open", "answered", "closed"]) }), req.body);
    const r = await db.update(SR).set({ status }).where(eq(SR.id, id)).returning({ id: SR.id });
    if (!r.length) throw notFound();
    await audit(req, "support.status", "support_request", id, { status });
    return { ok: true };
  });
}
