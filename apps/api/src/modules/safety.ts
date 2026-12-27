import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { me, requireAuth, verifyPassword } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "../lib/errors.js";
import { userCard } from "../lib/social.js";
import { REPORT_REASONS, REPORT_TARGETS, basePriority, snapshotTarget } from "../lib/safety.js";

const U = schema.users, RS = schema.restricts, MU = schema.mutes, NI = schema.notInterested, MA = schema.moderationActions;

/** ما يراه صاحب الحساب من قرارات الإشراف عليه (بلا هوية المشرف ولا هوية المبلِّغين) */
const myAction = (a: typeof MA.$inferSelect) => ({
  id: a.id, action: a.action, reason: a.reason, note: a.note, targetType: a.targetType, targetId: a.targetId, until: a.until, createdAt: a.createdAt,
  reversed: !!a.reversedAt, appeal: { status: a.appealStatus, text: a.appealText, at: a.appealedAt, note: a.appealNote, handledAt: a.appealHandledAt },
  canAppeal: a.appealStatus === "none" && !a.reversedAt && a.createdAt.getTime() > Date.now() - 30 * 86400_000,
});

export default async function safetyRoutes(app: FastifyInstance) {
  /* ───────── التقييد ───────── */
  app.post("/users/:id/restrict", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    if (id === uid) throw badRequest("cannot_restrict_self");
    const [u] = await db.select({ id: U.id }).from(U).where(eq(U.id, id));
    if (!u) throw notFound("user_not_found");
    await db.insert(RS).values({ userId: uid, restrictedId: id }).onConflictDoNothing();
    return { ok: true, restricted: true };
  });
  app.delete("/users/:id/restrict", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(RS).where(and(eq(RS.userId, me(req).id), eq(RS.restrictedId, id)));
    return { ok: true, restricted: false };
  });
  app.get("/me/restricted", { preHandler: requireAuth }, async (req) => ({
    items: await db.select({ ...userCard, since: RS.createdAt }).from(RS).innerJoin(U, eq(U.id, RS.restrictedId)).where(eq(RS.userId, me(req).id)).orderBy(desc(RS.createdAt)),
  }));

  /* ───────── الكتم بنطاق: المنشورات و/أو القصص ───────── */
  app.put("/users/:id/mute", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ posts: z.boolean(), stories: z.boolean() }), req.body);
    const uid = me(req).id;
    if (id === uid) throw badRequest("cannot_mute_self");
    if (!b.posts && !b.stories) { await db.delete(MU).where(and(eq(MU.userId, uid), eq(MU.mutedId, id))); return { ok: true, muted: null }; }
    await db.insert(MU).values({ userId: uid, mutedId: id, mutePosts: b.posts, muteStories: b.stories })
      .onConflictDoUpdate({ target: [MU.userId, MU.mutedId], set: { mutePosts: b.posts, muteStories: b.stories } });
    return { ok: true, muted: b };
  });
  app.get("/me/muted", { preHandler: requireAuth }, async (req) => ({
    items: await db.select({ ...userCard, posts: MU.mutePosts, stories: MU.muteStories, since: MU.createdAt }).from(MU).innerJoin(U, eq(U.id, MU.mutedId)).where(eq(MU.userId, me(req).id)).orderBy(desc(MU.createdAt)),
  }));

  /* ───────── إخفاء منشور / غير مهتم (مع التراجع) ───────── */
  app.post("/posts/:id/hide", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [p] = await db.select({ id: schema.posts.id }).from(schema.posts).where(eq(schema.posts.id, id));
    if (!p) throw notFound();
    await db.insert(NI).values({ userId: me(req).id, postId: id, kind: "hidden" }).onConflictDoUpdate({ target: [NI.userId, NI.postId], set: { kind: "hidden" } });
    return { ok: true };
  });
  const undo = async (req: { params: unknown; user?: { id: string } }) => {
    const { id } = parse(idParam, req.params);
    await db.delete(NI).where(and(eq(NI.userId, me(req as never).id), eq(NI.postId, id)));
    return { ok: true };
  };
  app.delete("/posts/:id/hide", { preHandler: requireAuth }, undo);
  app.delete("/posts/:id/not-interested", { preHandler: requireAuth }, undo);
  app.get("/me/hidden-posts", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ postId: NI.postId, kind: NI.kind, at: NI.createdAt, body: schema.posts.body, type: schema.posts.type, author: userCard })
      .from(NI).innerJoin(schema.posts, eq(schema.posts.id, NI.postId)).innerJoin(U, eq(U.id, schema.posts.authorId))
      .where(eq(NI.userId, me(req).id)).orderBy(desc(NI.createdAt)).limit(100);
    return { items: rows.map((r) => ({ ...r, body: r.body.slice(0, 140) })) };
  });

  /* ───────── البلاغات ───────── */
  app.post("/reports", { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({
      targetType: z.enum(REPORT_TARGETS),
      targetId: z.string().uuid(),
      reason: z.enum(REPORT_REASONS),
      details: z.string().max(2000).default(""),
      /** لبلاغ الحساب: الملف كله، أو اسم المستخدم، أو الصورة الشخصية */
      aspect: z.enum(["profile", "username", "avatar"]).optional(),
    }), req.body);
    const uid = me(req).id;
    if (b.targetType === "user" && b.targetId === uid) throw badRequest("cannot_report_self");
    const targetType = b.targetType === "reel" ? "post" : b.targetType;
    // بلاغ واحد مفتوح لكل مبلّغ على نفس الهدف: التكرار يحدّث السبب بدل إنشاء سجل جديد
    const [dup] = await db.select({ id: schema.reports.id }).from(schema.reports)
      .where(and(eq(schema.reports.reporterId, uid), eq(schema.reports.targetType, targetType), eq(schema.reports.targetId, b.targetId), eq(schema.reports.status, "open")));
    if (dup) return { id: dup.id, duplicate: true };
    const snap = await snapshotTarget(b.targetType, b.targetId, uid, b.aspect);
    if (snap.ownerId === uid) throw badRequest("cannot_report_own_content");
    // الأولوية: حسب السبب، وترتفع درجة عند 3 مبلّغين مختلفين أو أكثر على نفس الهدف
    const [{ n, top }] = (await db.execute(sql`SELECT count(DISTINCT reporter_id)::int AS n, coalesce(max(priority), 0)::int AS top FROM reports WHERE target_type = ${targetType} AND target_id = ${b.targetId} AND status = 'open'`)).rows as Array<{ n: number; top: number }>;
    let priority = Math.max(basePriority(b.reason), top);
    if (n === 2) priority = Math.min(3, priority + 1); // المبلّغ الثالث المختلف يرفع الأولوية درجة
    const [r] = await db.insert(schema.reports).values({
      reporterId: uid, targetType, targetId: b.targetId, reason: b.reason, details: b.details, priority, ownerId: snap.ownerId,
      snapshot: { ...snap.snapshot, ...(b.targetType === "reel" ? { kind: "reel" } : {}) },
    }).returning({ id: schema.reports.id });
    // كل البلاغات المفتوحة على الهدف تأخذ أعلى أولوية
    await db.execute(sql`UPDATE reports SET priority = greatest(priority, ${priority}) WHERE target_type = ${targetType} AND target_id = ${b.targetId} AND status = 'open'`);
    return { id: r.id };
  });
  /** بلاغاتي وحالتها (دون كشف القرار التفصيلي أو هوية صاحب المحتوى) */
  app.get("/me/reports", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ id: schema.reports.id, targetType: schema.reports.targetType, reason: schema.reports.reason, status: schema.reports.status, createdAt: schema.reports.createdAt, handledAt: schema.reports.handledAt })
      .from(schema.reports).where(eq(schema.reports.reporterId, me(req).id)).orderBy(desc(schema.reports.createdAt)).limit(50);
    return { items: rows };
  });

  /* ───────── حالة حسابي: القرارات والاستئناف ───────── */
  app.get("/me/moderation", { preHandler: requireAuth }, async (req) => {
    const [u] = await db.select({ limitedUntil: U.limitedUntil, limitedReason: U.limitedReason }).from(U).where(eq(U.id, me(req).id));
    const rows = await db.select().from(MA).where(eq(MA.userId, me(req).id)).orderBy(desc(MA.createdAt)).limit(50);
    const active = u?.limitedUntil && u.limitedUntil.getTime() > Date.now();
    const strikes = rows.filter((r) => !r.reversedAt && r.action !== "limit" && r.createdAt.getTime() > Date.now() - 90 * 86400_000).length;
    return { state: active ? "limited" : strikes ? "warned" : "good", limitedUntil: active ? u!.limitedUntil : null, limitedReason: active ? u!.limitedReason : null, strikes, items: rows.map(myAction) };
  });
  app.post("/me/moderation/:id/appeal", { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: "1 day" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { text } = parse(z.object({ text: z.string().trim().min(10).max(2000) }), req.body);
    const [a] = await db.select().from(MA).where(and(eq(MA.id, id), eq(MA.userId, me(req).id)));
    if (!a) throw notFound();
    if (!myAction(a).canAppeal) throw conflict("appeal_not_allowed");
    await db.update(MA).set({ appealStatus: "pending", appealText: text, appealedAt: new Date() }).where(eq(MA.id, id));
    return { ok: true };
  });
  /**
   * استئناف حساب موقوف أو محظور: لا يستطيع صاحبه تسجيل الدخول، فيثبت ملكيته بكلمة المرور.
   * لا يكشف الرد هل الحساب موجود أو هل كلمة المرور خاطئة (نفس الخطأ).
   */
  app.post("/auth/appeal", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ identifier: z.string().trim().min(3).max(254), password: z.string().min(1).max(200), text: z.string().trim().min(10).max(2000) }), req.body);
    const [u] = await db.select({ id: U.id, hash: U.passwordHash, status: U.status }).from(U)
      .where(sql`lower(${U.email}) = lower(${b.identifier}) OR lower(${U.username}) = lower(${b.identifier})`).limit(1);
    // التحقق يجري حتى لو لم يوجد الحساب (زمن استجابة متقارب)
    const ok = await verifyPassword(u?.hash ?? null, b.password);
    if (!u || !ok) throw unauthorized("invalid_credentials");
    if (u.status !== "suspended" && u.status !== "banned") throw badRequest("account_not_restricted");
    const [a] = await db.select().from(MA).where(and(eq(MA.userId, u.id), inArray(MA.action, ["suspend", "ban"]), isNull(MA.reversedAt))).orderBy(desc(MA.createdAt)).limit(1);
    if (!a) {
      // إيقاف قديم بلا سجل قرار: يُنشأ سجل ليمكن مراجعته
      const [row] = await db.insert(MA).values({ userId: u.id, action: u.status === "banned" ? "ban" : "suspend", note: "", appealStatus: "pending", appealText: b.text, appealedAt: new Date() }).returning({ id: MA.id });
      return { ok: true, id: row.id };
    }
    if (a.appealStatus === "pending") return { ok: true, id: a.id, alreadyPending: true };
    if (a.appealStatus !== "none") throw conflict("appeal_not_allowed");
    await db.update(MA).set({ appealStatus: "pending", appealText: b.text, appealedAt: new Date() }).where(eq(MA.id, a.id));
    return { ok: true, id: a.id };
  });
  void forbidden;
}
