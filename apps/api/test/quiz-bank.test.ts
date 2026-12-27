/**
 * بنك الأسئلة: التحقق من السؤال، منع التكرار، البنك المدمج والبذر الآمن، اختيار أسئلة المباراة حسب التصنيف
 * وعدم تكرارها على اللاعب، أسئلة صح/خطأ في اللعب، لوحة الإدارة بالصلاحيات والتدقيق، البلاغات والاقتراحات.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { api, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { checkQuestion, questionHash, recordAnswerStats, pickQuestions } from "../src/lib/quiz.js";
import { QUIZ_CATEGORIES, seedQuestions, seedQuiz } from "../src/lib/quiz-seed/index.js";

type U = Awaited<ReturnType<typeof makeUser>>;
const Q = schema.quizQuestions, C = schema.quizCategories;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tri = (s: string) => ({ ar: `${s} ع`, en: s, fr: `${s} f` });
let admin: U, user: U;

async function makeAdmin(role = "content_manager") {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}
/** تصنيف خاص بالاختبار وأسئلة معتمدة فيه (حتى لا يتأثر ببقية البنك) */
async function category(n: number, type: "mcq" | "tf" = "mcq") {
  const slug = `t_${uniq()}`.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 40);
  const c = (await api("POST", "/admin/quiz/categories", { token: admin.token, body: { slug, name: { ar: "اختبار", en: "Test", fr: "Test" } } })).body.category;
  const items = [...Array(n).keys()].map((i) => ({
    category: slug, type, difficulty: "easy", question: tri(`Q${i} ${slug}`),
    answers: type === "tf" ? [tri("yes"), tri("no")] : [tri(`a${i}`), tri(`b${i}`), tri(`c${i}`), tri(`d${i}`)], correct: i % (type === "tf" ? 2 : 4),
  }));
  if (n) expect((await api("POST", "/admin/quiz/import", { token: admin.token, body: { approve: true, items } })).body.inserted).toBe(n);
  return { slug, id: c.id as string };
}
const solo = (u: U, quiz: Record<string, string>) => api("POST", "/games/quiz/solo", { token: u.token, body: { quiz } });

beforeAll(async () => {
  await db.insert(schema.games).values({ slug: "quiz", name: { ar: "quiz", en: "quiz", fr: "quiz" }, minPlayers: 1, maxPlayers: 8 }).onConflictDoNothing();
  admin = await makeAdmin();
  user = await makeUser();
});

describe("التحقق من السؤال", () => {
  it("يرفض عدد خيارات لا يطابق النوع، والإجابة خارج المدى، والخيارات المكررة، والسؤال الناقص", () => {
    const base = { question: tri("What?"), explanation: null };
    expect(checkQuestion({ ...base, type: "tf", answers: [tri("x"), tri("y"), tri("z")], correct: 0 })).toEqual({ ok: false, error: "quiz_answer_count" });
    expect(checkQuestion({ ...base, type: "mcq", answers: [tri("a"), tri("b")], correct: 0 })).toEqual({ ok: false, error: "quiz_answer_count" });
    expect(checkQuestion({ ...base, type: "tf", answers: [tri("x"), tri("y")], correct: 2 })).toEqual({ ok: false, error: "quiz_correct_range" });
    expect(checkQuestion({ ...base, type: "mcq", answers: [tri("Paris"), tri("paris "), tri("c"), tri("d")], correct: 0 })).toEqual({ ok: false, error: "quiz_duplicate_answers" });
    expect(checkQuestion({ type: "mcq", question: { en: "Q?" }, answers: [{ ar: "أ" }, { ar: "ب" }, { ar: "ج" }, { ar: "د" }], correct: 0 })).toEqual({ ok: false, error: "quiz_incomplete" });
    // «-10» و«10» خياران مختلفان
    expect(checkQuestion({ type: "mcq", question: tri("T?"), answers: [tri("10"), tri("-10"), tri("0"), tri("4")], correct: 2 }).ok).toBe(true);
  });
  it("يحدد اللغات المكتملة فقط، والبصمة لا تتأثر بالمسافات وعلامات الترقيم والهمزات", () => {
    const r = checkQuestion({ type: "mcq", question: { ar: "سؤال؟", en: "Question?" }, answers: [{ ar: "أ", en: "A" }, { ar: "ب", en: "B" }, { ar: "ج" }, { ar: "د", en: "D" }], correct: 1 });
    expect(r.ok && r.v.langs).toBe("ar");
    expect(questionHash({ ar: "ما عاصمة  مصر؟" }, [{ ar: "القاهرة" }], 0)).toBe(questionHash({ ar: "ما عاصمة مصر" }, [{ ar: "القاهره" }], 0));
  });
});

describe("البنك المدمج", () => {
  it("آلاف الأسئلة الصالحة بلا تكرار، بعشرات التصنيفات وثلاثة أنواع وثلاث صعوبات وثلاث لغات", () => {
    const xs = seedQuestions();
    expect(xs.length).toBeGreaterThanOrEqual(3000);
    const cats = new Set(QUIZ_CATEGORIES.map((c) => c.slug));
    expect(cats.size).toBeGreaterThanOrEqual(25);
    const hashes = new Set<string>(), keys = new Set<string>();
    for (const x of xs) {
      expect(cats.has(x.cat), x.key).toBe(true);
      const r = checkQuestion({ type: x.type, question: x.q, answers: x.a, correct: x.c });
      expect(r.ok, x.key).toBe(true);
      if (r.ok) { expect(hashes.has(r.v.hash), x.key).toBe(false); hashes.add(r.v.hash); }
      expect(keys.has(x.key)).toBe(false); keys.add(x.key);
    }
    expect(new Set(xs.map((x) => x.type))).toEqual(new Set(["mcq", "tf", "riddle"]));
    expect(new Set(xs.map((x) => x.d))).toEqual(new Set(["easy", "medium", "hard"]));
    for (const l of ["ar", "en", "fr"] as const) expect(xs.filter((x) => x.q[l]).length).toBeGreaterThan(2900);
    // الإجابة الصحيحة موزعة على المواضع الأربعة (لا يمكن تخمينها من موضعها)
    const pos = [0, 0, 0, 0]; for (const x of xs) if (x.type !== "tf") pos[x.c]++;
    for (const p of pos) expect(p).toBeGreaterThan(300);
  });

  it("البذر لا يكرر، ولا يعيد سؤالاً أرشفته الإدارة أو عدّلته", async () => {
    await seedQuiz();
    const again = await seedQuiz();
    expect(again.inserted).toBe(0);
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(Q).where(eq(Q.source, "seed"));
    expect(n.n).toBeGreaterThanOrEqual(3000);
    const [a, b] = await db.select().from(Q).where(eq(Q.source, "seed")).limit(2);
    await db.update(Q).set({ status: "archived" }).where(eq(Q.id, a.id));
    const edit = await api("PATCH", `/admin/quiz/questions/${b.id}`, { token: admin.token, body: { categoryId: b.categoryId, type: b.type, difficulty: b.difficulty, question: { ...b.question, en: `${b.question.en ?? "Q"} (edited)` }, answers: b.answers, correct: b.correct } });
    expect(edit.status).toBe(200);
    expect((await seedQuiz()).inserted).toBe(0);
    expect((await db.select({ s: Q.status }).from(Q).where(eq(Q.id, a.id)))[0].s).toBe("archived");
    expect(await db.select({ id: Q.id }).from(Q).where(eq(Q.seedKey, b.seedKey!))).toHaveLength(1);
    await db.update(Q).set({ status: "approved" }).where(eq(Q.id, a.id));
  });
});

describe("الأسئلة في اللعب", () => {
  it("المباراة تأخذ أسئلة التصنيف المطلوب فقط، ولا يصل رقم الإجابة الصحيحة قبل الكشف", async () => {
    const { slug } = await category(12);
    const r = await solo(user, { category: slug });
    expect(r.status).toBe(200);
    const s = await db.select({ state: schema.gameSessions.state }).from(schema.gameSessions).where(eq(schema.gameSessions.id, r.body.session.id));
    const qs = (s[0].state as { qs: Array<{ cat: string; id: string }> }).qs;
    expect(qs).toHaveLength(10);
    expect(qs.every((q) => q.cat === slug)).toBe(true);
    const view = r.body.session.state.question;
    expect(view.category).toBe(slug);
    expect(view.c).toBeNull();
    expect(view.a).toHaveLength(4);
    expect(JSON.stringify(r.body.session)).not.toContain('"qs"');
  });

  it("لا يتكرر السؤال على اللاعب قبل أن يرى بقية أسئلة التصنيف", async () => {
    const { slug, id } = await category(12);
    const u = await makeUser();
    const first = await solo(u, { category: slug });
    const firstIds = ((await db.select({ state: schema.gameSessions.state }).from(schema.gameSessions).where(eq(schema.gameSessions.id, first.body.session.id)))[0].state as { qs: Array<{ id: string }> }).qs.map((q) => q.id);
    for (let i = 0; i < 40; i++) { const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.quizSeen).where(eq(schema.quizSeen.userId, u.id)); if (c.n >= 10) break; await sleep(50); }
    const all = (await db.select({ id: Q.id }).from(Q).where(eq(Q.categoryId, id))).map((x) => x.id);
    const unseen = all.filter((x) => !firstIds.includes(x));
    expect(unseen).toHaveLength(2);
    const next = await pickQuestions([u.id], 10, { category: slug });
    expect(next.slice(0, 2).map((q) => q.id).sort()).toEqual([...unseen].sort());
    // لاعب جديد لم يرَ شيئاً: أي ترتيب
    expect((await pickQuestions([(await makeUser()).id], 10, { category: slug })).length).toBe(10);
  });

  it("سؤال صح/خطأ: خياران فقط، والخيار الثالث مرفوض، والإجابة تُقيَّم على الخادم", async () => {
    const { slug } = await category(10, "tf");
    const u = await makeUser();
    const r = await solo(u, { category: slug });
    expect(r.body.session.state.question.type).toBe("tf");
    expect(r.body.session.state.question.a).toHaveLength(2);
    const sid = r.body.session.id;
    await sleep(3100);
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: u.token, body: { action: "answer", choice: 2 } })).body.error.code).toBe("illegal_move");
    const st = (await db.select({ state: schema.gameSessions.state }).from(schema.gameSessions).where(eq(schema.gameSessions.id, sid)))[0].state as { qs: Array<{ c: number }> };
    const ok = await api("POST", `/game-sessions/${sid}/move`, { token: u.token, body: { action: "answer", choice: st.qs[0].c } });
    expect(ok.status).toBe(200);
    expect(ok.body.session.state.question.c).toBe(st.qs[0].c); // كُشفت بعد إجابة اللاعب الوحيد
    expect(ok.body.session.state.scores[0]).toBeGreaterThan(100);
  });

  it("تصنيف أو صعوبة غير صالحة: 400، وتصنيف بلا أسئلة كافية يُكمل من البنك ولا يعطل اللعب", async () => {
    expect((await solo(user, { category: "Bad Slug!" })).status).toBe(400);
    expect((await solo(user, { difficulty: "extreme" })).status).toBe(400);
    const r = await solo(user, { category: "no_such_category_x" });
    expect(r.status).toBe(200);
    expect(r.body.session.state.total).toBe(10);
  });

  it("إحصاءات الإجابة: إجابات البشر فقط تُحتسب", async () => {
    const [q] = await db.insert(Q).values({ categoryId: (await db.select({ id: C.id }).from(C).limit(1))[0].id, type: "tf", question: tri(`stat ${uniq()}`), answers: [tri("t"), tri("f")], correct: 0, langs: "ar,en,fr", status: "approved", hash: uniq() }).returning();
    await recordAnswerStats({ qs: [{ id: q.id, type: "tf", q: q.question, a: q.answers, c: 0 }], answers: [{ "0": { c: 0 }, "1": { c: 1 }, "2": { c: 0 } }] }, [0, 1]);
    const [x] = await db.select().from(Q).where(eq(Q.id, q.id));
    expect([x.answeredCount, x.correctCount]).toEqual([2, 1]);
  });
});

describe("لوحة إدارة الأسئلة", () => {
  it("مغلقة على من لا يملك صلاحية quiz.manage", async () => {
    expect((await api("GET", "/admin/quiz/questions", { token: user.token })).status).toBe(403);
    expect((await api("POST", "/admin/quiz/import", { token: user.token, body: { items: [] } })).status).toBe(403);
    const mod = await makeAdmin("moderator");
    expect((await api("GET", "/admin/quiz/stats", { token: mod.token })).status).toBe(200);
    const fin = await makeAdmin("finance_manager");
    expect((await api("GET", "/admin/quiz/stats", { token: fin.token })).status).toBe(403);
  });

  it("إنشاء قيد المراجعة، منع المكرر، الرفض يحتاج سبباً، الاعتماد يدخل اللعب، وكل ذلك في سجل التدقيق", async () => {
    const [cat] = await db.select({ id: C.id }).from(C).where(eq(C.slug, "general"));
    const body = { categoryId: cat.id, type: "mcq", difficulty: "medium", question: tri(`New ${uniq()}`), answers: [tri("w"), tri("x"), tri("y"), tri("z")], correct: 3 };
    const c = await api("POST", "/admin/quiz/questions", { token: admin.token, body });
    expect(c.status).toBe(200);
    expect(c.body.question.status).toBe("pending");
    expect((await api("POST", "/admin/quiz/questions", { token: admin.token, body })).body.error.code).toBe("quiz_duplicate");
    expect((await api("POST", "/admin/quiz/questions/review", { token: admin.token, body: { ids: [c.body.question.id], decision: "reject" } })).body.error.code).toBe("reason_required");
    expect((await api("POST", "/admin/quiz/questions/review", { token: admin.token, body: { ids: [c.body.question.id], decision: "approve" } })).body.updated).toBe(1);
    const list = await api("GET", "/admin/quiz/questions", { token: admin.token, query: { q: body.question.en, status: "approved" } });
    expect(list.body.items.map((x: { id: string }) => x.id)).toEqual([c.body.question.id]);
    const logs = await db.select({ action: schema.auditLogs.action }).from(schema.auditLogs).where(and(eq(schema.auditLogs.targetId, c.body.question.id), eq(schema.auditLogs.actorId, admin.id)));
    expect(logs.map((l) => l.action).sort()).toEqual(["quiz.approve", "quiz.create"]);
    // إجابة بلا خيارات صحيحة العدد مرفوضة من الخادم
    expect((await api("POST", "/admin/quiz/questions", { token: admin.token, body: { ...body, question: tri(`TF ${uniq()}`), type: "tf" } })).body.error.code).toBe("quiz_answer_count");
  });

  it("الاستيراد الجماعي يتخطى المكرر والتالف ويذكره في التقرير", async () => {
    const slug = "general";
    const one = { category: slug, type: "mcq", difficulty: "easy", question: tri(`Imp ${uniq()}`), answers: [tri("1"), tri("2"), tri("3"), tri("4")], correct: 0 };
    const r = await api("POST", "/admin/quiz/import", { token: admin.token, body: { items: [one, one, { ...one, question: tri(`Bad ${uniq()}`), category: "nope_cat" }, { ...one, question: tri(`Bad2 ${uniq()}`), answers: [tri("1"), tri("1"), tri("3"), tri("4")] }] } });
    expect(r.body).toEqual({ inserted: 1, duplicates: 1, invalid: [{ index: 2, error: "invalid_category" }, { index: 3, error: "quiz_duplicate_answers" }] });
    const again = await api("POST", "/admin/quiz/import", { token: admin.token, body: { items: [one] } });
    expect(again.body).toMatchObject({ inserted: 0, duplicates: 1 });
  });

  it("الإحصاءات تجمع الحالات والأنواع واللغات والتصنيفات", async () => {
    const s = (await api("GET", "/admin/quiz/stats", { token: admin.token })).body;
    expect(s.totals.approved).toBeGreaterThanOrEqual(3000);
    expect(s.totals.tf).toBeGreaterThan(900);
    expect(s.totals.riddle).toBeGreaterThan(20);
    expect(s.byCategory.length).toBeGreaterThanOrEqual(26);
  });
});

describe("بلاغات واقتراحات اللاعبين", () => {
  it("لا بلاغ إلا عن سؤال ظهر للاعب؛ البلاغ المكرر لا يُحتسب؛ معالجة الإدارة تصفّر العداد", async () => {
    const { slug, id } = await category(10);
    const u = await makeUser();
    const [q] = await db.select({ id: Q.id }).from(Q).where(eq(Q.categoryId, id)).limit(1);
    expect((await api("POST", `/quiz/questions/${q.id}/report`, { token: u.token, body: { reason: "wrong_answer" } })).status).toBe(403);
    await solo(u, { category: slug });
    for (let i = 0; i < 40; i++) { const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.quizSeen).where(eq(schema.quizSeen.userId, u.id)); if (c.n >= 10) break; await sleep(50); }
    const rep = await api("POST", `/quiz/questions/${q.id}/report`, { token: u.token, body: { reason: "wrong_answer", note: "الإجابة الصحيحة هي الثانية" } });
    expect(rep.body).toEqual({ ok: true, duplicate: false });
    expect((await api("POST", `/quiz/questions/${q.id}/report`, { token: u.token, body: { reason: "typo" } })).body.duplicate).toBe(true);
    expect((await db.select({ n: Q.openReports }).from(Q).where(eq(Q.id, q.id)))[0].n).toBe(1);
    const list = await api("GET", "/admin/quiz/reports", { token: admin.token, query: { questionId: q.id } });
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].question.correct).toBeTypeOf("number");
    expect((await api("POST", `/admin/quiz/questions/${q.id}/reports/resolve`, { token: admin.token, body: { action: "dismissed" } })).body.resolved).toBe(1);
    expect((await db.select({ n: Q.openReports }).from(Q).where(eq(Q.id, q.id)))[0].n).toBe(0);
  });

  it("اقتراح سؤال من مستخدم يبقى قيد المراجعة ولا يظهر في اللعب قبل اعتماده", async () => {
    const { slug, id } = await category(0);
    const u = await makeUser();
    const s = await api("POST", "/quiz/suggestions", { token: u.token, body: { category: slug, type: "tf", difficulty: "easy", question: tri(`Sugg ${uniq()}`), answers: [tri("t"), tri("f")], correct: 1 } });
    expect(s.body.status).toBe("pending");
    expect((await pickQuestions([u.id], 10, { category: slug })).length).toBe(0);
    expect((await api("GET", "/quiz/suggestions/mine", { token: u.token })).body.items[0]).toMatchObject({ id: s.body.id, status: "pending" });
    await api("POST", "/admin/quiz/questions/review", { token: admin.token, body: { ids: [s.body.id], decision: "approve" } });
    const picked = await pickQuestions([u.id], 10, { category: slug });
    expect(picked.map((q) => q.id)).toEqual([s.body.id]);
    // التصنيفات العامة لا تعرض تصنيفاً فارغاً، وتعرض هذا الآن
    const cats = (await api("GET", "/quiz/categories", { token: u.token })).body.items.map((c: { slug: string }) => c.slug);
    expect(cats).toContain(slug);
    await db.delete(Q).where(inArray(Q.categoryId, [id]));
  });
});
