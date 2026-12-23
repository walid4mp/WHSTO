/**
 * لاعب الذكاء الاصطناعي: محركات بحث حتمية لكل لعبة (لا نموذج لغوي).
 * - كل حركة يقترحها تمر بعد ذلك عبر محرك اللعبة نفسه على الخادم، فلا يمكنه لعب حركة مخالفة للقواعد.
 * - في الدومينو لا يرى إلا ما يراه أي لاعب في مقعده (يده والخط وعدد القطع) — لا غش.
 * - العشوائية مشتقة من بذرة ثابتة (الجلسة + رقم الحركة + المقعد): الموقف نفسه يعطي القرار نفسه.
 */
import { createHash } from "node:crypto";
import { apply as chessApply, attacked, kingSq, legalMoves, type ChessState, type Mv } from "./chess.js";
import { domino, type DominoState, type Tile } from "./domino.js";
import { LUDO_HOME, LUDO_LAST_MAIN, LUDO_SAFE, LUDO_TRACK, ludoAbs, ludoLegal, type LudoState } from "./ludo.js";
import { QUIZ_BANK } from "./quiz-bank.js";
import { QUIZ_TIME_MS, REFLEX_MIN_WAIT_MS, REFLEX_ROUNDS, type QuizState, type ReflexState } from "./party-games.js";
import type { MoveInput } from "./game-engines.js";

export const AI_LEVELS = ["easy", "medium", "hard", "expert"] as const;
export type AiLevel = (typeof AI_LEVELS)[number];
export const isAiLevel = (x: unknown): x is AiLevel => typeof x === "string" && (AI_LEVELS as readonly string[]).includes(x);

/** مولّد أرقام شبه عشوائية حتمي (mulberry32) من بذرة نصية */
export function rng(seed: string) {
  let a = createHash("sha256").update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: T[]): T => xs[Math.floor(r() * xs.length)];

// ───────────────────────── إكس-أو: Minimax كامل ─────────────────────────
const L3 = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const tttWinner = (b: (number | null)[]) => {
  for (const [x, y, z] of L3) if (b[x] !== null && b[x] === b[y] && b[x] === b[z]) return b[x];
  return null;
};
function tttSearch(b: (number | null)[], me: number, toMove: number, alpha: number, beta: number, depth: number): number {
  const w = tttWinner(b);
  if (w !== null) return w === me ? 10 - depth : depth - 10;
  if (b.every((c) => c !== null)) return 0;
  const maxi = toMove === me;
  let best = maxi ? -Infinity : Infinity;
  for (let i = 0; i < 9; i++) {
    if (b[i] !== null) continue;
    b[i] = toMove;
    const v = tttSearch(b, me, 1 - toMove, alpha, beta, depth + 1);
    b[i] = null;
    if (maxi) { best = Math.max(best, v); alpha = Math.max(alpha, v); } else { best = Math.min(best, v); beta = Math.min(beta, v); }
    if (beta <= alpha) break;
  }
  return best;
}
function tttMove(board: (number | null)[], seat: number, level: AiLevel, r: () => number): number {
  const empty = board.flatMap((c, i) => (c === null ? [i] : []));
  const winIn1 = (who: number) => empty.find((i) => { const b = [...board]; b[i] = who; return tttWinner(b) === who; });
  if (level === "easy") return r() < 0.5 && winIn1(seat) !== undefined ? winIn1(seat)! : pick(r, empty);
  if (level === "medium") return winIn1(seat) ?? winIn1(1 - seat) ?? pick(r, empty);
  if (level === "hard" && r() < 0.12) return winIn1(seat) ?? winIn1(1 - seat) ?? pick(r, empty);
  let best = -Infinity, moves: number[] = [];
  for (const i of empty) {
    const b = [...board]; b[i] = seat;
    const v = tttSearch(b, seat, 1 - seat, -Infinity, Infinity, 1);
    if (v > best) { best = v; moves = [i]; } else if (v === best) moves.push(i);
  }
  return pick(r, moves);
}

// ───────────────────────── أربعة في صف: Negamax مع تقليم ألفا-بيتا ─────────────────────────
const C4_ORDER = [3, 2, 4, 1, 5, 0, 6];
function c4Drop(b: (number | null)[], col: number): number {
  for (let r = 5; r >= 0; r--) if (b[r * 7 + col] === null) return r * 7 + col;
  return -1;
}
function c4WinAt(b: (number | null)[], idx: number, who: number): boolean {
  const row = Math.floor(idx / 7), col = idx % 7;
  const at = (r: number, c: number) => (r >= 0 && r < 6 && c >= 0 && c < 7 ? b[r * 7 + c] : undefined);
  return [[0, 1], [1, 0], [1, 1], [1, -1]].some(([dr, dc]) => {
    let n = 1;
    for (const s of [1, -1]) for (let k = 1; k < 4 && at(row + dr * k * s, col + dc * k * s) === who; k++) n++;
    return n >= 4;
  });
}
function c4Eval(b: (number | null)[], me: number): number {
  let score = 0;
  for (let r = 0; r < 6; r++) if (b[r * 7 + 3] === me) score += 3; else if (b[r * 7 + 3] === 1 - me) score -= 3;
  const win = (cells: number[]) => {
    let mine = 0, theirs = 0;
    for (const i of cells) { if (b[i] === me) mine++; else if (b[i] === 1 - me) theirs++; }
    if (mine && theirs) return 0;
    if (mine === 3) return 5; if (mine === 2) return 2;
    if (theirs === 3) return -4; if (theirs === 2) return -2;
    return 0;
  };
  for (let r = 0; r < 6; r++) for (let c = 0; c < 7; c++) for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const er = r + dr * 3, ec = c + dc * 3;
    if (er < 0 || er > 5 || ec < 0 || ec > 6) continue;
    score += win([0, 1, 2, 3].map((k) => (r + dr * k) * 7 + c + dc * k));
  }
  return score;
}
function c4Negamax(b: (number | null)[], toMove: number, depth: number, alpha: number, beta: number, budget: { n: number; deadline: number }): number {
  if (--budget.n < 0 || ((budget.n & 1023) === 0 && Date.now() > budget.deadline)) { budget.n = -1; return c4Eval(b, toMove); }
  if (b.every((c) => c !== null)) return 0;
  if (depth === 0) return c4Eval(b, toMove);
  let best = -Infinity;
  for (const col of C4_ORDER) {
    const i = c4Drop(b, col);
    if (i < 0) continue;
    b[i] = toMove;
    const v = c4WinAt(b, i, toMove) ? 100_000 + depth : -c4Negamax(b, 1 - toMove, depth - 1, -beta, -alpha, budget);
    b[i] = null;
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}
function c4Move(board: (number | null)[], seat: number, level: AiLevel, r: () => number): number {
  const cols = C4_ORDER.filter((c) => c4Drop(board, c) >= 0);
  if (level === "easy" && r() < 0.6) return pick(r, cols);
  // فوز فوري متاح يُلعب دائماً
  for (const col of cols) { const b = [...board]; const i = c4Drop(b, col); b[i] = seat; if (c4WinAt(b, i, seat)) return col; }
  const maxDepth = { easy: 1, medium: 3, hard: 5, expert: 8 }[level];
  const budget = { n: { easy: 2_000, medium: 20_000, hard: 100_000, expert: 300_000 }[level], deadline: Date.now() + { easy: 200, medium: 500, hard: 1_000, expert: 1_500 }[level] };
  // تعميق تدريجي: نعتمد نتيجة آخر عمق اكتمل بحثه فقط، فلا تُقارن حركة بُحثت بعمق بأخرى قُيّمت سطحياً بعد نفاد الميزانية
  let moves = cols;
  for (let depth = 1; depth <= maxDepth; depth++) {
    let best = -Infinity, cur: number[] = [];
    for (const col of cols) {
      const b = [...board];
      const i = c4Drop(b, col);
      b[i] = seat;
      const v = -c4Negamax(b, 1 - seat, depth - 1, -Infinity, Infinity, budget);
      if (budget.n < 0) break;
      if (v > best) { best = v; cur = [col]; } else if (v === best) cur.push(col);
    }
    if (budget.n < 0) break;
    moves = cur;
    if (best >= 100_000 || best <= -100_000) break; // النتيجة محسومة
  }
  return level === "medium" && r() < 0.15 ? pick(r, cols) : pick(r, moves);
}

// ───────────────────────── شطرنج: Negamax ألفا-بيتا بتقييم المادة والمواقع ─────────────────────────
const VAL: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
/** مكافأة التمركز: القطع الخفيفة والبيادق نحو المركز، والبيادق كلما تقدمت */
function posBonus(p: string, sq: number): number {
  const r = sq >> 3, f = sq & 7;
  const center = 3.5 - Math.max(Math.abs(3.5 - r), Math.abs(3.5 - f));
  const t = p.toLowerCase();
  const white = p === p.toUpperCase();
  if (t === "p") return (white ? 6 - r : r - 1) * 8 + (f >= 2 && f <= 5 ? center * 4 : 0);
  if (t === "n" || t === "b") return center * 8;
  if (t === "q") return center * 2;
  return 0;
}
function chessEval(b: (string | null)[], color: number): number {
  let s = 0;
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (!p) continue;
    const v = VAL[p.toLowerCase()] + posBonus(p, i);
    s += (p === p.toUpperCase() ? 0 : 1) === color ? v : -v;
  }
  return s;
}
type Lite = Pick<ChessState, "board" | "turn" | "castling" | "ep" | "halfmove"> & Partial<ChessState>;
const MATE = 1_000_000;
function ordered(s: Lite, color: number): Mv[] {
  const ms = legalMoves(s as ChessState, color);
  const score = (m: Mv) => {
    const victim = s.board[m.to];
    return (victim ? 10 * VAL[victim.toLowerCase()] - VAL[(s.board[m.from] ?? "p").toLowerCase()] : 0) + (m.promo === "q" ? 800 : 0);
  };
  return ms.sort((a, b) => score(b) - score(a));
}
function chessSearch(s: Lite, color: number, depth: number, alpha: number, beta: number, ply: number, ctl: { nodes: number; deadline: number; stop: boolean }): number {
  if (ctl.stop || --ctl.nodes < 0 || ((ctl.nodes & 255) === 0 && Date.now() > ctl.deadline)) { ctl.stop = true; return chessEval(s.board, color); }
  const moves = ordered(s, color);
  if (moves.length === 0) return attacked(s.board, kingSq(s.board, color), 1 - color) ? -MATE + ply : 0;
  if (depth === 0) return chessEval(s.board, color);
  let best = -Infinity;
  for (const m of moves) {
    const next: Lite = { ...s, ...chessApply(s as ChessState, m), turn: 1 - color };
    const v = -chessSearch(next, 1 - color, depth - 1, -beta, -alpha, ply + 1, ctl);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}
const sqName = (i: number) => String.fromCharCode(97 + (i & 7)) + (8 - (i >> 3));
function chessMove(s: ChessState, seat: number, level: AiLevel, r: () => number): MoveInput | null {
  const root = ordered(s, seat);
  if (!root.length) return null;
  const maxDepth = { easy: 1, medium: 2, hard: 3, expert: 4 }[level];
  const ctl = { nodes: { easy: 3_000, medium: 12_000, hard: 30_000, expert: 70_000 }[level], deadline: Date.now() + { easy: 400, medium: 900, hard: 1_600, expert: 2_600 }[level], stop: false };
  let bestMoves: Mv[] = [root[0]], scores: number[] = [];
  // تعميق تدريجي: نحتفظ بأفضل نتيجة من آخر عمق اكتمل
  for (let d = 1; d <= maxDepth; d++) {
    const cur: number[] = [];
    for (const m of root) {
      const next: Lite = { ...s, ...chessApply(s, m), turn: 1 - seat };
      cur.push(-chessSearch(next, 1 - seat, d - 1, -Infinity, Infinity, 1, ctl));
      if (ctl.stop) break;
    }
    if (ctl.stop && d > 1) break;
    scores = cur;
    const best = Math.max(...cur);
    // المستوى السهل يختار عشوائياً بين الحركات القريبة من الأفضل
    const slack = { easy: 250, medium: 40, hard: 8, expert: 0 }[level];
    bestMoves = root.filter((_, i) => cur[i] !== undefined && cur[i] >= best - slack);
    if (ctl.stop) break;
  }
  void scores;
  const m = pick(r, bestMoves);
  return { from: sqName(m.from), to: sqName(m.to), ...(m.promo ? { promotion: m.promo } : {}) };
}

// ───────────────────────── دومينو: قواعد تقديرية من رؤية المقعد فقط ─────────────────────────
function dominoMove(full: DominoState, seat: number, level: AiLevel, r: () => number): MoveInput | null {
  const v = domino.redact(full, seat); // نفس ما يراه لاعب بشري في هذا المقعد
  const hand = v.hand as Tile[];
  const line = v.line as Tile[];
  const ends = line.length ? [line[0][0], line[line.length - 1][1]] : null;
  const plays: Array<{ tile: Tile; side: "left" | "right" }> = [];
  for (const t of hand) {
    if (!ends) { plays.push({ tile: t, side: "right" }); continue; }
    if (t[0] === ends[0] || t[1] === ends[0]) plays.push({ tile: t, side: "left" });
    if (t[0] === ends[1] || t[1] === ends[1]) plays.push({ tile: t, side: "right" });
  }
  if (!plays.length) return v.boneyardCount > 0 ? { action: "draw" } : { action: "pass" };
  if (level === "easy") { const p = pick(r, plays); return { action: "play", tile: p.tile, side: p.side }; }
  // ما هو مكشوف لهذا المقعد: الخط ويده. كل رقم يظهر على 7 قطع؛ إن ظهرت كلها فلا أحد غيره يملكه
  const seen = Array(7).fill(0);
  for (const [a, b] of [...line, ...hand]) { seen[a]++; if (b !== a) seen[b]++; }
  const scoreOf = (p: { tile: Tile; side: "left" | "right" }) => {
    const [a, b] = p.tile;
    let sc = a + b + (a === b ? 6 : 0);
    if (level === "medium") return sc;
    const rest = hand.filter((t) => t !== p.tile);
    const newEnd = !ends ? b : p.side === "left" ? (a === ends[0] ? b : a) : (a === ends[1] ? b : a);
    const otherEnd = !ends ? a : p.side === "left" ? ends[1] : ends[0];
    // نُبقي أطرافاً نستطيع اللعب عليها لاحقاً
    sc += 3 * rest.filter((t) => t.includes(newEnd) || t.includes(otherEnd)).length;
    if (level === "expert") {
      // رقم لم يبقَ منه شيء خارج يدنا والخط = الخصم لا يستطيع اللعب عليه
      const seenAfter = [...seen];
      if (newEnd === otherEnd && seenAfter[newEnd] >= 7 && rest.every((t) => !t.includes(newEnd))) sc += 8;
      else if (seenAfter[newEnd] >= 7) sc += 4;
    }
    return sc;
  };
  const best = Math.max(...plays.map(scoreOf));
  const p = pick(r, plays.filter((x) => scoreOf(x) === best));
  return { action: "play", tile: p.tile, side: p.side };
}

// ───────────────────────── لودو: تقييم كل قطعة ممكنة (النرد نفسه من الخادم) ─────────────────────────
function ludoMove(s: LudoState, seat: number, level: AiLevel, r: () => number): MoveInput | null {
  if (s.phase === "roll") return { action: "roll" };
  if (s.dice === null) return null;
  const d = s.dice;
  const legal = ludoLegal(s, seat, d);
  if (!legal.length) return null;
  const color = s.colors[seat];
  const foes = [...Array(s.n).keys()].filter((o) => o !== seat && !(s.teams && o % 2 === seat % 2) && !s.out.includes(o));
  // عدد قطع الخصوم التي تبعد 1..6 خانات خلف خانة مطلقة (يمكنها أكلها في الدور القادم)
  const threat = (abs: number) => {
    if (LUDO_SAFE.includes(abs)) return 0;
    let n = 0;
    for (const o of foes) for (const p of s.tokens[o]) {
      const a = ludoAbs(s.colors[o], p);
      if (a === null) continue;
      const gap = (abs - a + LUDO_TRACK) % LUDO_TRACK;
      if (gap >= 1 && gap <= 6 && p + gap <= LUDO_LAST_MAIN) n++;
    }
    return n;
  };
  const score = (t: number) => {
    const from = s.tokens[seat][t], to = from === -1 ? 0 : from + d;
    const abs = ludoAbs(color, to);
    const caps = abs === null || LUDO_SAFE.includes(abs) ? 0 : foes.reduce((n, o) => n + s.tokens[o].filter((p) => ludoAbs(s.colors[o], p) === abs).length, 0);
    let sc = caps * 100 + (to === LUDO_HOME ? 80 : 0) + (from === -1 ? 60 : 0) + (to > LUDO_LAST_MAIN && from <= LUDO_LAST_MAIN ? 40 : 0) + to * 0.5;
    if (level === "medium") return sc + (abs !== null && LUDO_SAFE.includes(abs) ? 15 : 0);
    // الأصعب: يتجنب الخانات المهددة ويهرب بالقطع المهددة
    const fromAbs = ludoAbs(color, from);
    const before = fromAbs === null ? 0 : threat(fromAbs);
    const after = abs === null ? 0 : threat(abs);
    sc += (abs !== null && LUDO_SAFE.includes(abs) ? 25 : 0) - after * (level === "expert" ? 45 : 30) + before * (level === "expert" ? 35 : 20);
    if (level === "expert" && s.tokens[seat].filter((p) => p === -1).length >= 3 && from === -1) sc += 30; // لا نترك القاعدة ممتلئة
    return sc;
  };
  if (level === "easy") {
    const caps = legal.filter((t) => score(t) >= 100);
    return { action: "move", token: caps.length && r() < 0.5 ? pick(r, caps) : pick(r, legal) };
  }
  const scored = legal.map((t) => ({ t, v: score(t) }));
  const best = Math.max(...scored.map((x) => x.v));
  // "صعب" يخطئ أحياناً حتى لا يكون آلياً تماماً
  if (level === "hard" && r() < 0.1) return { action: "move", token: pick(r, legal) };
  return { action: "move", token: pick(r, scored.filter((x) => x.v === best)).t };
}

// ───────────────────────── الاختبار وردّة الفعل ─────────────────────────
const QUIZ_ACC: Record<AiLevel, number> = { easy: 0.45, medium: 0.65, hard: 0.82, expert: 0.93 };
const QUIZ_DELAY: Record<AiLevel, [number, number]> = { easy: [6_000, 11_000], medium: [4_000, 9_000], hard: [3_000, 7_000], expert: [2_000, 5_000] };
const REFLEX_MS: Record<AiLevel, [number, number]> = { easy: [380, 520], medium: [300, 400], hard: [250, 320], expert: [205, 260] };

export interface AiAction { move: MoveInput; at: number }

/**
 * قرار الذكاء الاصطناعي لمقعده: الحركة والوقت الذي ينفذها فيه.
 * يعيد null إن لم يكن له ما يفعله الآن (ليس دوره، أو أجاب بالفعل).
 */
export function aiDecide(slug: string, state: unknown, seat: number, level: AiLevel, seed: string, now = Date.now()): AiAction | null {
  const r = rng(`${seed}:${seat}:${level}`);
  const think = (min = 600, max = 1_400) => now + min + Math.floor(r() * (max - min));
  switch (slug) {
    case "tictactoe": {
      const s = state as { board: (number | null)[]; turn: number; winnerSeat: number | null; draw: boolean };
      if (s.turn !== seat || s.winnerSeat !== null || s.draw) return null;
      return { move: { cell: tttMove(s.board, seat, level, r) }, at: think() };
    }
    case "connect4": {
      const s = state as { board: (number | null)[]; turn: number; winnerSeat: number | null; draw: boolean };
      if (s.turn !== seat || s.winnerSeat !== null || s.draw) return null;
      return { move: { column: c4Move(s.board, seat, level, r) }, at: think() };
    }
    case "chess": {
      const s = state as ChessState;
      if (s.turn !== seat || s.winnerSeat !== null || s.draw) return null;
      const m = chessMove(s, seat, level, r);
      return m ? { move: m, at: think(400, 900) } : null;
    }
    case "domino": {
      const s = state as DominoState;
      if (s.turn !== seat || s.winnerSeat !== null || s.draw) return null;
      const m = dominoMove(s, seat, level, r);
      return m ? { move: m, at: think(700, 1_500) } : null;
    }
    case "ludo": {
      const s = state as LudoState;
      if (s.turn !== seat || s.winnerSeat !== null || s.draw) return null;
      const m = ludoMove(s, seat, level, r);
      return m ? { move: m, at: m.action === "roll" ? think(500, 1_000) : think(600, 1_200) } : null;
    }
    case "quiz": {
      const s = state as QuizState;
      if (s.phase !== "question" || s.out.includes(seat) || s.answers[s.idx]?.[seat]) return null;
      const correct = QUIZ_BANK[s.qids[s.idx]].c;
      const right = r() < QUIZ_ACC[level];
      const wrong = [0, 1, 2, 3].filter((x) => x !== correct);
      const [a, b] = QUIZ_DELAY[level];
      const at = Math.min(s.qStart + a + Math.floor(r() * (b - a)), s.qStart + QUIZ_TIME_MS - 300);
      return { move: { action: "answer", choice: right ? correct : pick(r, wrong) }, at: Math.max(at, s.qStart + 200) };
    }
    case "reflex": {
      const s = state as ReflexState;
      if (s.phase !== "playing" || s.out.includes(seat) || s.results[seat]) return null;
      const [a, b] = REFLEX_MS[level];
      const rounds = [...Array(REFLEX_ROUNDS)].map(() => a + Math.floor(r() * (b - a)));
      // نفس الزمن الذي يحتاجه إنسان: الانتظار قبل كل إشارة (1.5–4 ثوانٍ) + ردّة الفعل
      const at = s.startAt + rounds.reduce((x, y) => x + y, 0) + Math.round(REFLEX_ROUNDS * REFLEX_MIN_WAIT_MS * 1.8);
      return { move: { action: "submit", rounds }, at: Math.min(at, s.deadline - 500) };
    }
    default: return null;
  }
}
