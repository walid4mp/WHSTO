/**
 * بنك الأسئلة: التصنيفات للاعبين، وبلاغات الأسئلة الخاطئة، واقتراحات الأسئلة من المستخدمين (تذهب للمراجعة)،
 * ولوحة إدارة كاملة: بحث وتصفية، إنشاء وتعديل، مراجعة (اعتماد/رفض/أرشفة)، استيراد جماعي مع كشف التكرار، وإحصاءات.
 * لا يظهر في اللعب إلا المعتمد. كل إجراء إداري يُسجَّل في سجل التدقيق.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { requirePermission } from "../lib/rbac.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { adminAudit } from "../lib/audit.js";
import { userCard } from "../lib/social.js";
import { QUIZ_DIFFICULTIES, QUIZ_LANGS, QUIZ_REPORT_REASONS, QUIZ_STATUSES, QUIZ_TYPES, checkQuestion, type QuestionInput } from "../lib/quiz.js";

const Q = schema.quizQuestions, C = schema.quizCategories, R = schema.quizReports, SEEN = schema.quizSeen;
const loc = z.object({ ar: z.string().max(400).optional(), en: z.string().max(400).optional(), fr: z.string().max(400).optional() });
const slugRe = /^[a-z0-9_-]{1,40}$/;
const questionBody = z.object({
  categoryId: z.string().uuid(), type: z.enum(QUIZ_TYPES), difficulty: z.enum(QUIZ_DIFFICULTIES),
  question: loc, answers: z.array(loc).min(2).max(4), correct: z.number().int().min(0).max(3), explanation: loc.nullable().optional(),
});

function checked(b: QuestionInput) {
  const r = checkQuestion(b);
  if (!r.ok) throw badRequest(r.error);
  return r.v;
}
async function assertCategory(id: string) {
  const [c] = await db.select({ id: C.id }).from(C).where(eq(C.id, id));
  if (!c) throw badRequest("invalid_category");
}
async function dupOf(hash: string, exceptId?: string) {
  const [d] = await db.select({ id: Q.id, status: Q.status }).from(Q).where(eq(Q.hash, hash));
  return d && d.id !== exceptId ? d : null;
}

export default async function quizModule(app: FastifyInstance) {
  // ── للاعبين ──
  /** التصنيفات المتاحة مع عدد الأسئلة المعتمدة (لا يُعرض تصنيف فارغ في اختيار اللعب) */
  app.get("/quiz/categories", { preHandler: requireAuth }, async () => {
    const rows = await db.select({ slug: C.slug, name: C.name, icon: C.icon, count: sql<number>`count(${Q.id})::int`,
      easy: sql<number>`count(${Q.id}) filter (where ${Q.difficulty} = 'easy')::int`,
      medium: sql<number>`count(${Q.id}) filter (where ${Q.difficulty} = 'medium')::int`,
      hard: sql<number>`count(${Q.id}) filter (where ${Q.difficulty} = 'hard')::int` })
      .from(C).leftJoin(Q, and(eq(Q.categoryId, C.id), eq(Q.status, "approved")))
      .where(eq(C.active, true)).groupBy(C.id).orderBy(asc(C.sort), asc(C.slug));
    return { items: rows.filter((r) => r.count > 0) };
  });

  /** بلاغ عن سؤال ظهر للاعب نفسه (إجابة خاطئة، خطأ إملائي، ترجمة...): يذهب إلى مراجعة الإدارة */
  app.post("/quiz/questions/:id/report", { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ reason: z.enum(QUIZ_REPORT_REASONS), note: z.string().trim().max(300).optional() }), req.body);
    const uid = me(req).id;
    const [seen] = await db.select({ q: SEEN.questionId }).from(SEEN).where(and(eq(SEEN.userId, uid), eq(SEEN.questionId, id)));
    if (!seen) throw forbidden("quiz_not_seen");
    const ins = await db.insert(R).values({ questionId: id, userId: uid, reason: b.reason, note: b.note || null }).onConflictDoNothing().returning({ id: R.id });
    if (ins.length) await db.update(Q).set({ openReports: sql`${Q.openReports} + 1` }).where(eq(Q.id, id));
    return { ok: true, duplicate: !ins.length };
  });

  /** اقتراح سؤال من مستخدم: يُحفظ «قيد المراجعة» ولا يظهر في اللعب قبل اعتماده */
  app.post("/quiz/suggestions", { preHandler: requireVerified, config: { rateLimit: { max: 10, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(questionBody.omit({ categoryId: true }).extend({ category: z.string().regex(slugRe) }), req.body);
    const [cat] = await db.select({ id: C.id }).from(C).where(and(eq(C.slug, b.category), eq(C.active, true)));
    if (!cat) throw badRequest("invalid_category");
    const v = checked(b);
    if (await dupOf(v.hash)) throw conflict("quiz_duplicate");
    const [row] = await db.insert(Q).values({ categoryId: cat.id, type: b.type, difficulty: b.difficulty, ...v, status: "pending", source: "user", createdBy: me(req).id }).returning({ id: Q.id });
    return { id: row.id, status: "pending" };
  });
  app.get("/quiz/suggestions/mine", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ id: Q.id, question: Q.question, status: Q.status, reviewNote: Q.reviewNote, createdAt: Q.createdAt, category: C.slug })
      .from(Q).innerJoin(C, eq(C.id, Q.categoryId)).where(and(eq(Q.createdBy, me(req).id), eq(Q.source, "user"))).orderBy(desc(Q.createdAt)).limit(50);
    return { items: rows };
  });

  // ── الإدارة ──
  const guard = { preHandler: requirePermission("quiz.manage") };

  app.get("/admin/quiz/stats", guard, async () => {
    const [t] = await db.select({
      total: sql<number>`count(*)::int`,
      pending: sql<number>`count(*) filter (where ${Q.status} = 'pending')::int`,
      approved: sql<number>`count(*) filter (where ${Q.status} = 'approved')::int`,
      rejected: sql<number>`count(*) filter (where ${Q.status} = 'rejected')::int`,
      archived: sql<number>`count(*) filter (where ${Q.status} = 'archived')::int`,
      reported: sql<number>`count(*) filter (where ${Q.openReports} > 0)::int`,
      userSuggested: sql<number>`count(*) filter (where ${Q.source} = 'user' and ${Q.status} = 'pending')::int`,
      mcq: sql<number>`count(*) filter (where ${Q.type} = 'mcq' and ${Q.status} = 'approved')::int`,
      tf: sql<number>`count(*) filter (where ${Q.type} = 'tf' and ${Q.status} = 'approved')::int`,
      riddle: sql<number>`count(*) filter (where ${Q.type} = 'riddle' and ${Q.status} = 'approved')::int`,
      easy: sql<number>`count(*) filter (where ${Q.difficulty} = 'easy' and ${Q.status} = 'approved')::int`,
      medium: sql<number>`count(*) filter (where ${Q.difficulty} = 'medium' and ${Q.status} = 'approved')::int`,
      hard: sql<number>`count(*) filter (where ${Q.difficulty} = 'hard' and ${Q.status} = 'approved')::int`,
      ar: sql<number>`count(*) filter (where (',' || ${Q.langs} || ',') like '%,ar,%' and ${Q.status} = 'approved')::int`,
      en: sql<number>`count(*) filter (where (',' || ${Q.langs} || ',') like '%,en,%' and ${Q.status} = 'approved')::int`,
      fr: sql<number>`count(*) filter (where (',' || ${Q.langs} || ',') like '%,fr,%' and ${Q.status} = 'approved')::int`,
    }).from(Q);
    const [r] = await db.select({ open: sql<number>`count(*)::int` }).from(R).where(eq(R.status, "open"));
    const byCategory = await db.select({ id: C.id, slug: C.slug, name: C.name, approved: sql<number>`count(${Q.id}) filter (where ${Q.status} = 'approved')::int`, pending: sql<number>`count(${Q.id}) filter (where ${Q.status} = 'pending')::int` })
      .from(C).leftJoin(Q, eq(Q.categoryId, C.id)).groupBy(C.id).orderBy(asc(C.sort), asc(C.slug));
    // أسئلة يخطئ فيها معظم اللاعبين (بعد 20 إجابة على الأقل): مرشحة للتحقق من صحة الإجابة
    const suspicious = await db.select({ id: Q.id, question: Q.question, answered: Q.answeredCount, correct: Q.correctCount })
      .from(Q).where(and(eq(Q.status, "approved"), sql`${Q.answeredCount} >= 20`, sql`${Q.correctCount}::float / ${Q.answeredCount} < 0.15`)).orderBy(asc(sql`${Q.correctCount}::float / ${Q.answeredCount}`)).limit(20);
    return { totals: { ...t, openReports: r.open }, byCategory, suspicious };
  });

  app.get("/admin/quiz/questions", guard, async (req) => {
    const f = parse(z.object({
      id: z.string().uuid().optional(), status: z.enum(QUIZ_STATUSES).optional(), category: z.string().uuid().optional(), difficulty: z.enum(QUIZ_DIFFICULTIES).optional(),
      type: z.enum(QUIZ_TYPES).optional(), lang: z.enum(QUIZ_LANGS).optional(), missingLang: z.enum(QUIZ_LANGS).optional(),
      source: z.enum(["seed", "admin", "user", "import"]).optional(), reported: z.coerce.boolean().optional(), q: z.string().trim().max(80).optional(),
      page: z.coerce.number().int().min(1).max(1000).default(1),
    }), req.query);
    const w: SQL[] = [];
    if (f.id) w.push(eq(Q.id, f.id));
    if (f.status) w.push(eq(Q.status, f.status));
    if (f.category) w.push(eq(Q.categoryId, f.category));
    if (f.difficulty) w.push(eq(Q.difficulty, f.difficulty));
    if (f.type) w.push(eq(Q.type, f.type));
    if (f.source) w.push(eq(Q.source, f.source));
    if (f.lang) w.push(sql`(',' || ${Q.langs} || ',') like ${`%,${f.lang},%`}`);
    if (f.missingLang) w.push(sql`(',' || ${Q.langs} || ',') not like ${`%,${f.missingLang},%`}`);
    if (f.reported) w.push(sql`${Q.openReports} > 0`);
    if (f.q) { const like = `%${f.q.replace(/[\\%_]/g, (m) => "\\" + m)}%`; w.push(or(ilike(sql`${Q.question}->>'ar'`, like), ilike(sql`${Q.question}->>'en'`, like), ilike(sql`${Q.question}->>'fr'`, like))!); }
    const where = w.length ? and(...w) : undefined;
    const size = 50;
    const rows = await db.select({ q: Q, category: { id: C.id, slug: C.slug, name: C.name } }).from(Q).innerJoin(C, eq(C.id, Q.categoryId))
      .where(where).orderBy(f.reported ? desc(Q.openReports) : desc(Q.updatedAt)).limit(size).offset((f.page - 1) * size);
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(Q).where(where);
    return { items: rows.map((r) => ({ ...r.q, category: r.category })), total: n, page: f.page, pageSize: size };
  });

  app.post("/admin/quiz/questions", guard, async (req) => {
    const b = parse(questionBody.extend({ approve: z.boolean().default(false) }), req.body);
    await assertCategory(b.categoryId);
    const v = checked(b);
    const d = await dupOf(v.hash);
    if (d) throw conflict("quiz_duplicate");
    const uid = me(req).id;
    const [row] = await db.insert(Q).values({ categoryId: b.categoryId, type: b.type, difficulty: b.difficulty, ...v, status: b.approve ? "approved" : "pending", source: "admin", createdBy: uid, ...(b.approve ? { reviewedBy: uid, reviewedAt: new Date() } : {}) }).returning();
    await adminAudit(req, "quiz.create", "quiz_question", row.id, { status: row.status });
    return { question: row };
  });

  app.patch("/admin/quiz/questions/:id", guard, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(questionBody, req.body);
    const [cur] = await db.select().from(Q).where(eq(Q.id, id));
    if (!cur) throw notFound();
    await assertCategory(b.categoryId);
    const v = checked(b);
    if (await dupOf(v.hash, id)) throw conflict("quiz_duplicate");
    const [row] = await db.update(Q).set({ categoryId: b.categoryId, type: b.type, difficulty: b.difficulty, ...v, updatedAt: new Date() }).where(eq(Q.id, id)).returning();
    await adminAudit(req, "quiz.update", "quiz_question", id, { question: row.question, answers: row.answers, correct: row.correct }, { question: cur.question, answers: cur.answers, correct: cur.correct });
    return { question: row };
  });

  const decisions = { approve: "approved", reject: "rejected", archive: "archived", restore: "pending" } as const;
  app.post("/admin/quiz/questions/review", guard, async (req) => {
    const b = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(200), decision: z.enum(["approve", "reject", "archive", "restore"]), note: z.string().trim().max(300).optional() }), req.body);
    if (b.decision === "reject" && !b.note) throw badRequest("reason_required");
    const rows = await db.update(Q).set({ status: decisions[b.decision], reviewedBy: me(req).id, reviewedAt: new Date(), reviewNote: b.note || null, updatedAt: new Date() })
      .where(inArray(Q.id, b.ids)).returning({ id: Q.id });
    await adminAudit(req, `quiz.${b.decision}`, "quiz_question", rows.length === 1 ? rows[0].id : undefined, { count: rows.length, ids: rows.map((r) => r.id).slice(0, 50), note: b.note ?? null });
    return { updated: rows.length };
  });

  /**
   * استيراد جماعي (حتى 500 سؤال في الطلب): كل سؤال يُتحقق منه، والمكرر (في البنك أو داخل الملف نفسه) يُتخطى
   * ويُذكر في التقرير. التصنيف بالـ slug. الأسئلة تدخل «قيد المراجعة» إلا إن طُلب اعتمادها مباشرة.
   */
  app.post("/admin/quiz/import", { ...guard, bodyLimit: 4 * 1024 * 1024 }, async (req) => {
    const b = parse(z.object({
      approve: z.boolean().default(false),
      items: z.array(z.object({ category: z.string().regex(slugRe), type: z.enum(QUIZ_TYPES), difficulty: z.enum(QUIZ_DIFFICULTIES), question: loc, answers: z.array(loc).min(2).max(4), correct: z.number().int().min(0).max(3), explanation: loc.nullable().optional() })).min(1).max(500),
    }), req.body);
    const cats = new Map((await db.select({ id: C.id, slug: C.slug }).from(C)).map((c) => [c.slug, c.id]));
    const invalid: Array<{ index: number; error: string }> = [];
    const ok: Array<typeof Q.$inferInsert> = [];
    const hashes = new Set<string>();
    let duplicates = 0;
    const uid = me(req).id;
    b.items.forEach((it, index) => {
      const cat = cats.get(it.category);
      if (!cat) { invalid.push({ index, error: "invalid_category" }); return; }
      const r = checkQuestion(it);
      if (!r.ok) { invalid.push({ index, error: r.error }); return; }
      if (hashes.has(r.v.hash)) { duplicates++; return; }
      hashes.add(r.v.hash);
      ok.push({ categoryId: cat, type: it.type, difficulty: it.difficulty, ...r.v, status: b.approve ? "approved" : "pending", source: "import", createdBy: uid, ...(b.approve ? { reviewedBy: uid, reviewedAt: new Date() } : {}) });
    });
    let inserted = 0;
    for (let i = 0; i < ok.length; i += 100) {
      const res = await db.insert(Q).values(ok.slice(i, i + 100)).onConflictDoNothing({ target: Q.hash }).returning({ id: Q.id });
      inserted += res.length; duplicates += ok.slice(i, i + 100).length - res.length;
    }
    await adminAudit(req, "quiz.import", "quiz_question", undefined, { inserted, duplicates, invalid: invalid.length, approve: b.approve });
    return { inserted, duplicates, invalid };
  });

  app.get("/admin/quiz/reports", guard, async (req) => {
    const f = parse(z.object({ status: z.enum(["open", "fixed", "dismissed"]).default("open"), questionId: z.string().uuid().optional() }), req.query);
    const rows = await db.select({ r: R, user: userCard, question: { id: Q.id, question: Q.question, answers: Q.answers, correct: Q.correct, status: Q.status } })
      .from(R).innerJoin(Q, eq(Q.id, R.questionId)).innerJoin(schema.users, eq(schema.users.id, R.userId))
      .where(and(eq(R.status, f.status), f.questionId ? eq(R.questionId, f.questionId) : undefined)).orderBy(desc(R.createdAt)).limit(100);
    return { items: rows.map((x) => ({ ...x.r, user: x.user, question: x.question })) };
  });
  /** معالجة بلاغات سؤال: fixed (عُدّل السؤال) أو dismissed (السؤال صحيح). تُغلق كل البلاغات المفتوحة عليه */
  app.post("/admin/quiz/questions/:id/reports/resolve", guard, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ action: z.enum(["fixed", "dismissed"]) }), req.body);
    const rows = await db.update(R).set({ status: b.action, resolvedBy: me(req).id, resolvedAt: new Date() }).where(and(eq(R.questionId, id), eq(R.status, "open"))).returning({ id: R.id });
    await db.update(Q).set({ openReports: 0 }).where(eq(Q.id, id));
    await adminAudit(req, "quiz.reports_resolve", "quiz_question", id, { action: b.action, count: rows.length });
    return { resolved: rows.length };
  });

  app.get("/admin/quiz/categories", guard, async () => {
    const rows = await db.select({ c: C, count: sql<number>`count(${Q.id})::int` }).from(C).leftJoin(Q, eq(Q.categoryId, C.id)).groupBy(C.id).orderBy(asc(C.sort), asc(C.slug));
    return { items: rows.map((r) => ({ ...r.c, count: r.count })) };
  });
  const catBody = z.object({ slug: z.string().regex(slugRe), name: loc.refine((n) => !!n.ar?.trim(), "name_required"), icon: z.string().max(16).nullable().optional(), sort: z.number().int().min(0).max(10000).default(0), active: z.boolean().default(true) });
  app.post("/admin/quiz/categories", guard, async (req) => {
    const b = parse(catBody, req.body);
    const [row] = await db.insert(C).values({ ...b, icon: b.icon ?? null }).onConflictDoNothing().returning();
    if (!row) throw conflict("category_exists");
    await adminAudit(req, "quiz.category_create", "quiz_category", row.id, b);
    return { category: row };
  });
  app.patch("/admin/quiz/categories/:id", guard, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(catBody.partial(), req.body);
    const [row] = await db.update(C).set(b).where(eq(C.id, id)).returning();
    if (!row) throw notFound();
    await adminAudit(req, "quiz.category_update", "quiz_category", id, b);
    return { category: row };
  });
}
