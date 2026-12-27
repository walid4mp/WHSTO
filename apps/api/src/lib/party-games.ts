/**
 * ألعاب يلعبها الجميع في الوقت نفسه (لا أدوار): الاختبار السريع وسباق ردّة الفعل.
 * الوقت يقيسه الخادم، والإجابة الصحيحة لا تُكشف قبل انتهاء السؤال، والنقاط تُحسب على الخادم فقط.
 */
import { randomInt } from "node:crypto";
import { QUIZ_BANK } from "./quiz-bank.js";
import type { QuizItem } from "./quiz.js";

export const QUIZ_QUESTIONS = 10;
export const QUIZ_TIME_MS = 15_000;
const envMs = (k: string, d: number) => { const v = Number(process.env[k]); return Number.isFinite(v) && v >= 0 ? v : d; };
export const QUIZ_REVEAL_MS = envMs("GAME_QUIZ_REVEAL_MS", 4_000);
const QUIZ_LEAD_MS = envMs("GAME_QUIZ_LEAD_MS", 3_000);

interface Common {
  players: number;
  out: number[];
  turn: number; // -1: الجميع يلعبون معاً
  moves: number;
  winnerSeat: number | null;
  winners: number[] | null;
  draw: boolean;
}

/** الفائزون: أعلى مجموع بين غير المنسحبين. لاعب واحد (فردي) لا فائز ولا خاسر. تساوي الجميع = تعادل */
function decide<T extends Common>(s: T, scores: number[]): T {
  const active = [...Array(s.players).keys()].filter((x) => !s.out.includes(x));
  if (s.players === 1) return { ...s, winners: [], winnerSeat: null, draw: false };
  if (active.length === 0) return { ...s, winners: [], winnerSeat: null, draw: true };
  const best = Math.max(...active.map((x) => scores[x] ?? 0));
  const top = active.filter((x) => (scores[x] ?? 0) === best);
  if (top.length === active.length && active.length > 1) return { ...s, winners: [], winnerSeat: null, draw: true };
  return { ...s, winners: top, winnerSeat: top[0], draw: false };
}

// ───────────────────────── الاختبار السريع ─────────────────────────
export interface QuizState extends Common {
  kind: "quiz";
  /** مباريات قديمة: أرقام في البنك المدمج */
  qids: number[];
  /** نسخة ثابتة من أسئلة المباراة (من بنك قاعدة البيانات) */
  qs?: QuizItem[];
  idx: number;
  phase: "question" | "reveal" | "done";
  qStart: number;
  deadline: number;
  revealUntil: number | null;
  /** لكل سؤال: إجابة كل مقعد (الاختيار، الزمن، النقاط) */
  answers: Array<Record<string, { c: number; ms: number; pts: number }>>;
  /** المجموع المكشوف (يُحدَّث عند كشف كل سؤال فقط حتى لا تُكشف صحة الإجابة مبكراً) */
  scores: number[];
  reason: "finished" | "forfeit" | null;
}

const activeSeats = (s: Common) => [...Array(s.players).keys()].filter((x) => !s.out.includes(x));
/** السؤال رقم i: من النسخة المحفوظة، أو من البنك المدمج للمباريات القديمة */
export function quizItem(s: QuizState, i: number): QuizItem {
  if (s.qs?.length) return s.qs[i];
  const b = QUIZ_BANK[s.qids[i]];
  return { type: "mcq", q: b.q, a: [...b.a], c: b.c };
}
const quizTotal = (s: QuizState) => (s.qs?.length ? s.qs.length : s.qids.length);

function quizReveal(s: QuizState, now: number): QuizState {
  const scores = [...s.scores];
  for (const [seat, a] of Object.entries(s.answers[s.idx] ?? {})) scores[Number(seat)] += a.pts;
  return { ...s, phase: "reveal", revealUntil: now + QUIZ_REVEAL_MS, scores };
}

export const quiz = {
  init(o: { players?: number; questions?: QuizItem[] } = {}): QuizState {
    const players = Math.max(1, Math.min(8, o.players ?? 1));
    let qids: number[] = [], qs: QuizItem[] | undefined;
    if (o.questions?.length) qs = o.questions.slice(0, QUIZ_QUESTIONS);
    else {
      const pool = [...QUIZ_BANK.keys()];
      for (let i = pool.length - 1; i > 0; i--) { const j = randomInt(i + 1); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      qids = pool.slice(0, QUIZ_QUESTIONS);
    }
    const now = Date.now();
    const qStart = now + QUIZ_LEAD_MS;
    return {
      kind: "quiz", players, qids, ...(qs ? { qs } : {}), idx: 0, phase: "question", qStart, deadline: qStart + QUIZ_TIME_MS, revealUntil: null,
      answers: [{}], scores: Array(players).fill(0), out: [], turn: -1, moves: 0, winnerSeat: null, winners: null, draw: false, reason: null,
    };
  },
  move(s: QuizState, seat: number, m: { action?: string; choice?: number }): QuizState {
    if (s.phase === "done" || s.winners) throw new Error("game_over");
    if (m.action !== "answer" || !Number.isInteger(m.choice) || m.choice! < 0 || m.choice! >= (quizItem(s, s.idx)?.a.length ?? 4)) throw new Error("illegal_move");
    if (seat < 0 || seat >= s.players || s.out.includes(seat)) throw new Error("not_your_turn");
    if (s.phase !== "question") throw new Error("question_closed");
    const now = Date.now();
    if (now < s.qStart) throw new Error("too_early");
    if (now > s.deadline) throw new Error("time_up");
    const cur = s.answers[s.idx] ?? {};
    if (cur[seat]) throw new Error("already_answered");
    const ms = now - s.qStart;
    const right = m.choice === quizItem(s, s.idx).c;
    const pts = right ? 100 + Math.round(50 * Math.max(0, 1 - ms / QUIZ_TIME_MS)) : 0;
    const answers = s.answers.map((a, i) => (i === s.idx ? { ...a, [seat]: { c: m.choice!, ms, pts } } : a));
    let next: QuizState = { ...s, answers, moves: s.moves + 1 };
    if (activeSeats(next).every((x) => answers[s.idx][x])) next = quizReveal(next, now);
    return next;
  },
  /** تقدّم الزمن: انتهاء وقت السؤال يكشف الإجابة، وانتهاء الكشف ينقل للسؤال التالي أو ينهي الاختبار */
  tick(s: QuizState, now: number): QuizState | null {
    if (s.phase === "question" && now >= s.deadline) return quizReveal(s, now);
    if (s.phase === "reveal" && s.revealUntil !== null && now >= s.revealUntil) {
      if (s.idx + 1 >= quizTotal(s)) return decide<QuizState>({ ...s, phase: "done", revealUntil: null, reason: "finished" }, s.scores);
      const qStart = now + Math.min(800, QUIZ_LEAD_MS);
      return { ...s, idx: s.idx + 1, phase: "question", qStart, deadline: qStart + QUIZ_TIME_MS, revealUntil: null, answers: [...s.answers, {}] };
    }
    return null;
  },
  nextAt(s: QuizState): number | null {
    return s.phase === "question" ? s.deadline : s.phase === "reveal" ? s.revealUntil : null;
  },
  forfeit(s: QuizState, seat: number): QuizState {
    const next = { ...s, out: [...new Set([...s.out, seat])] };
    if (s.phase === "question" && activeSeats(next).length && activeSeats(next).every((x) => next.answers[s.idx][x])) return quizReveal(next, Date.now());
    return next;
  },
  redact(s: QuizState, seat: number | null) {
    const done = s.phase === "done";
    const q = quizItem(s, Math.min(s.idx, quizTotal(s) - 1));
    const open = s.phase === "question";
    const cur = s.answers[s.idx] ?? {};
    return {
      kind: s.kind, players: s.players, idx: s.idx, total: quizTotal(s), phase: s.phase, qStart: s.qStart, deadline: s.deadline, revealUntil: s.revealUntil,
      scores: s.scores, out: s.out, turn: s.turn, moves: s.moves, winnerSeat: s.winnerSeat, winners: s.winners, draw: s.draw, reason: s.reason,
      timeMs: QUIZ_TIME_MS, now: Date.now(),
      question: done ? null : { id: q.id ?? null, type: q.type, difficulty: q.d ?? null, category: q.cat ?? null, q: q.q, a: q.a, c: open ? null : q.c },
      answered: Object.keys(cur).map(Number),
      // أثناء السؤال يرى اللاعب اختياره فقط (بلا نقاط حتى لا تُكشف صحته)
      mine: seat !== null && cur[seat] ? { c: cur[seat].c, pts: open ? null : cur[seat].pts } : null,
      reveal: open ? null : cur,
    };
  },
};

// ───────────────────────── سباق ردّة الفعل ─────────────────────────
export const REFLEX_ROUNDS = 5;
const REFLEX_LEAD_MS = envMs("GAME_REFLEX_LEAD_MS", 3_000);
const REFLEX_WINDOW_MS = 120_000;
/** أقل انتظار قبل كل إشارة في واجهة اللعبة (1.5–4 ثوانٍ) */
export const REFLEX_MIN_WAIT_MS = envMs("GAME_REFLEX_MIN_WAIT_MS", 1_500);
/** أسرع ردّة فعل بشرية ممكنة؛ ما دونها مستحيل ويُرفض */
const HUMAN_MIN_MS = 100;

export interface ReflexState extends Common {
  kind: "reflex";
  phase: "playing" | "done";
  startAt: number;
  deadline: number;
  results: Record<string, { score: number; rounds: number[]; at: number }>;
  reason: "finished" | "forfeit" | null;
}
export const reflexPoints = (ms: number) => (ms <= 0 ? 0 : Math.max(0, 100 - Math.floor(ms / 5)));

function reflexDone(s: ReflexState): ReflexState {
  const scores = [...Array(s.players).keys()].map((x) => s.results[x]?.score ?? 0);
  return decide<ReflexState>({ ...s, phase: "done", reason: "finished" }, scores);
}

export const reflex = {
  init(o: { players?: number } = {}): ReflexState {
    const players = Math.max(1, Math.min(8, o.players ?? 1));
    const startAt = Date.now() + REFLEX_LEAD_MS;
    return { kind: "reflex", players, phase: "playing", startAt, deadline: startAt + REFLEX_WINDOW_MS, results: {}, out: [], turn: -1, moves: 0, winnerSeat: null, winners: null, draw: false, reason: null };
  },
  /** يرسل اللاعب أزمنة جولاته الخمس (0 = ضغط مبكر). الخادم يرفض المستحيل ويتحقق من الزمن المنقضي */
  move(s: ReflexState, seat: number, m: { action?: string; rounds?: number[] }): ReflexState {
    if (s.phase === "done") throw new Error("game_over");
    if (m.action !== "submit" || !Array.isArray(m.rounds) || m.rounds.length !== REFLEX_ROUNDS) throw new Error("illegal_move");
    if (seat < 0 || seat >= s.players || s.out.includes(seat)) throw new Error("not_your_turn");
    if (s.results[seat]) throw new Error("already_submitted");
    const rounds = m.rounds.map((x) => Math.round(Number(x)));
    if (rounds.some((x) => !Number.isFinite(x) || x < 0 || x > 5000 || (x > 0 && x < HUMAN_MIN_MS))) throw new Error("impossible_reaction");
    const now = Date.now();
    if (now < s.startAt) throw new Error("too_early");
    // لا يمكن إنهاء خمس جولات أسرع من مجموع أزمنتها مع أقل انتظار لكل إشارة
    if (now - s.startAt < rounds.reduce((a, b) => a + b, 0) + REFLEX_ROUNDS * REFLEX_MIN_WAIT_MS * 0.9) throw new Error("too_fast");
    const score = rounds.reduce((a, r) => a + reflexPoints(r), 0);
    const next: ReflexState = { ...s, results: { ...s.results, [seat]: { score, rounds, at: now } }, moves: s.moves + 1 };
    return activeSeats(next).every((x) => next.results[x]) ? reflexDone(next) : next;
  },
  tick(s: ReflexState, now: number): ReflexState | null {
    return s.phase === "playing" && now >= s.deadline ? reflexDone(s) : null;
  },
  nextAt(s: ReflexState): number | null { return s.phase === "playing" ? s.deadline : null; },
  forfeit(s: ReflexState, seat: number): ReflexState {
    const next = { ...s, out: [...new Set([...s.out, seat])] };
    return activeSeats(next).length && activeSeats(next).every((x) => next.results[x]) ? reflexDone(next) : next;
  },
  redact(s: ReflexState, seat: number | null) {
    const done = s.phase === "done";
    return {
      kind: s.kind, players: s.players, phase: s.phase, startAt: s.startAt, deadline: s.deadline, rounds: REFLEX_ROUNDS,
      out: s.out, turn: s.turn, moves: s.moves, winnerSeat: s.winnerSeat, winners: s.winners, draw: s.draw, reason: s.reason, now: Date.now(),
      submitted: Object.keys(s.results).map(Number),
      mine: seat !== null ? s.results[seat] ?? null : null,
      results: done ? s.results : null,
    };
  },
};
