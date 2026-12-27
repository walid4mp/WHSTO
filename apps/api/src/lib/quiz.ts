/**
 * بنك أسئلة لعبة الاختبار: التحقق من صحة السؤال قبل حفظه، ومنع تكراره في البنك (hash)،
 * واختيار أسئلة المباراة من المعتمَد فقط مع تجنّب ما رآه أي لاعب فيها من قبل، وإحصاءات الإجابة.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { QUIZ_BANK } from "./quiz-bank.js";

export type QLoc = { ar?: string; en?: string; fr?: string };
export const QUIZ_LANGS = ["ar", "en", "fr"] as const;
export type QuizLang = (typeof QUIZ_LANGS)[number];
export const QUIZ_TYPES = ["mcq", "tf", "riddle"] as const;
export type QuizType = (typeof QUIZ_TYPES)[number];
export const QUIZ_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type QuizDifficulty = (typeof QUIZ_DIFFICULTIES)[number];
export const QUIZ_STATUSES = ["pending", "approved", "rejected", "archived"] as const;
export const QUIZ_REPORT_REASONS = ["wrong_answer", "typo", "translation", "outdated", "offensive", "duplicate", "other"] as const;

/** السؤال كما يُحفظ في حالة المباراة: نسخة ثابتة حتى لو عُدّل السؤال في البنك أثناء اللعب */
export interface QuizItem { id?: string; type: QuizType; q: QLoc; a: QLoc[]; c: number; d?: QuizDifficulty; cat?: string }
export interface QuizOptions { category?: string | null; difficulty?: QuizDifficulty | null; lang?: QuizLang | null }

export const answerCount = (type: QuizType) => (type === "tf" ? 2 : 4);
const clean = (s?: string) => (s ?? "").replace(/\s+/g, " ").trim();
const norm = (s?: string) => clean(s).toLowerCase().replace(/(^|\s)-(?=\d)/g, "$1minus").replace(/[؟?!.,،:;"'«»()\-ـ]/g, "").replace(/[إأآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");

/** بصمة السؤال: النص الأول المتاح (ar ثم en ثم fr) مع الإجابة الصحيحة؛ يمنع إدخال السؤال نفسه مرتين */
export function questionHash(q: QLoc, a: QLoc[], c: number): string {
  const lang = QUIZ_LANGS.find((l) => clean(q[l])) ?? "ar";
  return createHash("sha256").update(`${lang}|${norm(q[lang])}|${norm(a[c]?.[lang])}`).digest("hex");
}

export type QuestionInput = { type: QuizType; question: QLoc; answers: QLoc[]; correct: number; explanation?: QLoc | null };
export type Checked = { question: QLoc; answers: QLoc[]; correct: number; explanation: QLoc | null; langs: string; hash: string };

/**
 * التحقق: عدد الخيارات حسب النوع، الإجابة الصحيحة ضمن المدى، لغة واحدة مكتملة على الأقل (السؤال وكل الخيارات)،
 * لا خيارات مكررة في اللغة نفسها، وأطوال معقولة. يعيد رمز الخطأ الأول أو السؤال منظّفاً.
 */
export function checkQuestion(i: QuestionInput): { ok: true; v: Checked } | { ok: false; error: string } {
  const n = answerCount(i.type);
  if (!Array.isArray(i.answers) || i.answers.length !== n) return { ok: false, error: "quiz_answer_count" };
  if (!Number.isInteger(i.correct) || i.correct < 0 || i.correct >= n) return { ok: false, error: "quiz_correct_range" };
  const pick = (x?: QLoc | null): QLoc => { const o: QLoc = {}; for (const l of QUIZ_LANGS) { const v = clean(x?.[l]); if (v) o[l] = v; } return o; };
  const question = pick(i.question), answers = i.answers.map(pick), explanation = i.explanation ? pick(i.explanation) : null;
  for (const l of QUIZ_LANGS) {
    if ((question[l]?.length ?? 0) > 300) return { ok: false, error: "quiz_too_long" };
    if (answers.some((a) => (a[l]?.length ?? 0) > 120)) return { ok: false, error: "quiz_too_long" };
    if ((explanation?.[l]?.length ?? 0) > 400) return { ok: false, error: "quiz_too_long" };
  }
  const complete = QUIZ_LANGS.filter((l) => question[l] && answers.every((a) => a[l]));
  if (!complete.length) return { ok: false, error: "quiz_incomplete" };
  for (const l of complete) if (new Set(answers.map((a) => norm(a[l]))).size !== n) return { ok: false, error: "quiz_duplicate_answers" };
  return { ok: true, v: { question, answers, correct: i.correct, explanation: explanation && Object.keys(explanation).length ? explanation : null, langs: complete.join(","), hash: questionHash(question, answers, i.correct) } };
}

/** البنك الاحتياطي المدمج في الكود (يُستعمل فقط إن لم يكن في قاعدة البيانات أسئلة معتمدة مناسبة) */
function fallback(count: number): QuizItem[] {
  const pool = QUIZ_BANK.map((x) => ({ type: "mcq" as const, q: x.q, a: [...x.a], c: x.c }));
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, count);
}

/**
 * أسئلة المباراة: المعتمدة فقط وبالتصنيف/الصعوبة/اللغة المطلوبة، ويُقدَّم ما لم يره أيٌّ من اللاعبين.
 * إن نفد ما لم يُرَ تُكمل بأقدم ما شوهد. إن لم يكفِ البنك يُكمل من البنك المدمج حتى لا تتعطل اللعبة.
 */
export async function pickQuestions(userIds: string[], count: number, o: QuizOptions = {}): Promise<QuizItem[]> {
  const Q = schema.quizQuestions, C = schema.quizCategories;
  const where = [eq(Q.status, "approved"), eq(C.active, true)];
  if (o.category) where.push(eq(C.slug, o.category));
  if (o.difficulty) where.push(eq(Q.difficulty, o.difficulty));
  if (o.lang) where.push(sql`(',' || ${Q.langs} || ',') like ${`%,${o.lang},%`}`);
  const ids = userIds.length ? userIds : ["00000000-0000-0000-0000-000000000000"];
  const seenExpr = sql<string | null>`(select max(${schema.quizSeen.seenAt}) from ${schema.quizSeen} where ${schema.quizSeen.questionId} = ${Q.id} and ${inArray(schema.quizSeen.userId, ids)})`;
  const rows = await db.select({ id: Q.id, type: Q.type, q: Q.question, a: Q.answers, c: Q.correct, d: Q.difficulty, cat: C.slug, seen: seenExpr })
    .from(Q).innerJoin(C, eq(C.id, Q.categoryId)).where(and(...where))
    .orderBy(sql`${seenExpr} asc nulls first`, sql`random()`).limit(count);
  const items: QuizItem[] = rows.map((r) => ({ id: r.id, type: r.type as QuizType, q: r.q, a: r.a, c: r.c, d: r.d as QuizDifficulty, cat: r.cat }));
  if (items.length < count && !o.category && !o.difficulty) items.push(...fallback(count - items.length));
  return items;
}

/** يسجل أن اللاعبين رأوا هذه الأسئلة (لمنع التكرار) ويزيد عدد مرات الظهور */
export async function markSeen(userIds: string[], items: QuizItem[]) {
  const qids = items.map((x) => x.id).filter((x): x is string => !!x);
  if (!qids.length || !userIds.length) return;
  await db.insert(schema.quizSeen).values(userIds.flatMap((u) => qids.map((q) => ({ userId: u, questionId: q }))))
    .onConflictDoUpdate({ target: [schema.quizSeen.userId, schema.quizSeen.questionId], set: { seenAt: sql`now()` } });
  await db.update(schema.quizQuestions).set({ shownCount: sql`${schema.quizQuestions.shownCount} + 1` }).where(inArray(schema.quizQuestions.id, qids));
}

/** بعد انتهاء المباراة: إجابات البشر فقط تدخل في نسبة الإجابة الصحيحة لكل سؤال (تكشف الأسئلة الصعبة أو الخاطئة) */
export async function recordAnswerStats(state: { qs?: QuizItem[]; answers?: Array<Record<string, { c: number }>> }, humanSeats: number[]) {
  const qs = state.qs ?? [];
  for (let i = 0; i < qs.length; i++) {
    const id = qs[i].id; if (!id) continue;
    const ans = state.answers?.[i] ?? {};
    const mine = humanSeats.map((s) => ans[String(s)]).filter(Boolean);
    if (!mine.length) continue;
    const right = mine.filter((a) => a.c === qs[i].c).length;
    await db.update(schema.quizQuestions).set({
      answeredCount: sql`${schema.quizQuestions.answeredCount} + ${mine.length}`,
      correctCount: sql`${schema.quizQuestions.correctCount} + ${right}`,
    }).where(eq(schema.quizQuestions.id, id));
  }
}
