import type { QuizItem } from "./quiz.js";
/** محركات ألعاب يتحكم بها الخادم بالكامل (مضادة للغش: العميل يرسل الحركة فقط) */
import { chess } from "./chess.js";
import { domino } from "./domino.js";
import { ludo } from "./ludo.js";
import { quiz, reflex } from "./party-games.js";

export type Board = (number | null)[];
export interface TurnState { board: Board; turn: number; moves: number; winnerSeat: number | null; draw: boolean }

const lines3 = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

export const engines = {
  tictactoe: {
    init: (): TurnState => ({ board: Array(9).fill(null), turn: 0, moves: 0, winnerSeat: null, draw: false }),
    move(s: TurnState, seat: number, m: { cell?: number }): TurnState {
      if (s.winnerSeat !== null || s.draw) throw new Error("game_over");
      if (seat !== s.turn) throw new Error("not_your_turn");
      const c = m.cell;
      if (!Number.isInteger(c) || c! < 0 || c! > 8 || s.board[c!] !== null) throw new Error("illegal_move");
      const board = [...s.board]; board[c!] = seat;
      const won = lines3.some((l) => l.every((i) => board[i] === seat));
      const moves = s.moves + 1;
      return { board, turn: 1 - seat, moves, winnerSeat: won ? seat : null, draw: !won && moves === 9 };
    },
  },
  connect4: {
    init: (): TurnState => ({ board: Array(42).fill(null), turn: 0, moves: 0, winnerSeat: null, draw: false }),
    move(s: TurnState, seat: number, m: { column?: number }): TurnState {
      if (s.winnerSeat !== null || s.draw) throw new Error("game_over");
      if (seat !== s.turn) throw new Error("not_your_turn");
      const col = m.column;
      if (!Number.isInteger(col) || col! < 0 || col! > 6) throw new Error("illegal_move");
      const board = [...s.board];
      let row = -1;
      for (let r = 5; r >= 0; r--) if (board[r * 7 + col!] === null) { row = r; break; }
      if (row < 0) throw new Error("illegal_move");
      board[row * 7 + col!] = seat;
      const at = (r: number, c: number) => (r >= 0 && r < 6 && c >= 0 && c < 7 ? board[r * 7 + c] : undefined);
      const won = [[0, 1], [1, 0], [1, 1], [1, -1]].some(([dr, dc]) => {
        let n = 1;
        for (const sgn of [1, -1]) for (let k = 1; k < 4 && at(row + dr * k * sgn, col! + dc * k * sgn) === seat; k++) n++;
        return n >= 4;
      });
      const moves = s.moves + 1;
      return { board, turn: 1 - seat, moves, winnerSeat: won ? seat : null, draw: !won && moves === 42 };
    },
  },
  chess,
  domino,
  ludo,
  quiz,
  reflex,
};

export type GameMode = "1v1" | "2v2" | "ffa";
/** وصف كل لعبة: الأنماط وعدد المقاعد، وهل يلعب الجميع معاً (بلا أدوار)، وهل يدعمها الذكاء الاصطناعي */
export interface EngineMeta { modes: GameMode[]; seats: Partial<Record<GameMode, [number, number]>>; simultaneous: boolean; teams: boolean; ai: boolean; solo: boolean }
const duel: EngineMeta = { modes: ["1v1"], seats: { "1v1": [2, 2] }, simultaneous: false, teams: false, ai: true, solo: false };
const party: EngineMeta = { modes: ["ffa"], seats: { ffa: [1, 8] }, simultaneous: true, teams: false, ai: true, solo: true };
export const ENGINE_META: Record<keyof typeof engines, EngineMeta> = {
  tictactoe: duel,
  connect4: duel,
  chess: duel,
  domino: { modes: ["1v1", "2v2"], seats: { "1v1": [2, 2], "2v2": [4, 4] }, simultaneous: false, teams: true, ai: true, solo: false },
  ludo: { modes: ["ffa", "2v2"], seats: { ffa: [2, 4], "2v2": [4, 4] }, simultaneous: false, teams: true, ai: true, solo: false },
  quiz: party,
  reflex: party,
};

/** الحد الأدنى المشترك بين حالات كل المحركات */
export interface BaseState { turn: number; winnerSeat: number | null; draw: boolean; winners?: number[] | null; reason?: string | null; out?: number[] }
export interface MoveInput {
  cell?: number; column?: number; from?: string; to?: string; promotion?: string;
  action?: "play" | "draw" | "pass" | "answer" | "submit" | "roll" | "move"; token?: number; tile?: number[]; side?: "left" | "right"; choice?: number; rounds?: number[];
}
interface Engine {
  init(o?: { players?: number; mode?: string; timeControl?: string | null; start?: boolean; questions?: QuizItem[] }): BaseState;
  move(s: BaseState, seat: number, m: MoveInput): BaseState;
  redact?(s: BaseState, seat: number | null): unknown;
  tick?(s: BaseState, now: number): BaseState | null;
  nextAt?(s: BaseState): number | null;
  forfeit?(s: BaseState, seat: number): BaseState;
}

/** هل للعبة محرك على الخادم (بالأدوار أو متزامنة)؟ */
export const hasEngine = (slug: string): boolean => Object.prototype.hasOwnProperty.call(engines, slug);
/** ألعاب بالأدوار فقط (إكس-أو، أربعة في صف، شطرنج، دومينو). الاختبار وردّة الفعل متزامنة ولها مسار فردي قديم يبقى كما هو */
export const isTurnBased = (slug: string): boolean => hasEngine(slug) && !ENGINE_META[slug as keyof typeof engines].simultaneous;
export const metaFor = (slug: string): EngineMeta | null => (hasEngine(slug) ? ENGINE_META[slug as keyof typeof engines] : null);
export const engineFor = (slug: string): Engine => engines[slug as keyof typeof engines] as unknown as Engine;

/** عدد المقاعد المسموح للنمط، أو null إن كان النمط غير مدعوم */
export function seatRange(slug: string, mode: GameMode): [number, number] | null {
  const m = metaFor(slug);
  return m && m.modes.includes(mode) ? m.seats[mode] ?? null : null;
}
export const defaultMode = (slug: string): GameMode => metaFor(slug)?.modes[0] ?? "1v1";
/** الفريق في النمط الثنائي: المقاعد الزوجية ضد الفردية (الشريكان متقابلان) */
export const teamOf = (mode: string, seat: number): number | null => (mode === "2v2" ? seat % 2 : null);

export function initState(slug: string, players: number, mode?: string, opts: { timeControl?: string | null; start?: boolean; questions?: QuizItem[] } = {}): BaseState {
  return engineFor(slug).init({ players, mode, ...opts });
}

/** هل الحالة من نوع محرك هذه اللعبة؟ (جلسات ردّة الفعل الفردية القديمة تخزن { score } فقط) */
const isEngineState = (slug: string, state: unknown): boolean => {
  if (!state || typeof state !== "object") return false;
  const m = metaFor(slug);
  return !!m && (!m.simultaneous || (state as { kind?: string }).kind === slug);
};

/** حالة اللعبة كما يجب أن يراها لاعب بعينه (يُخفي الأيدي السرية في الدومينو وإجابات الاختبار قبل كشفها) */
export const stateFor = (slug: string, state: unknown, seat: number | null): unknown => {
  const e = isEngineState(slug, state) ? engineFor(slug) : null;
  return e?.redact ? e.redact(state as BaseState, seat) : state;
};

/** نتيجة المباراة من حالة المحرك: انتهت؟ ومن الفائزون (الفريق كاملاً في الثنائي)؟ */
export function resultOf(slug: string, mode: string, state: BaseState): { done: boolean; winners: number[]; draw: boolean } {
  if (Array.isArray(state.winners)) return { done: true, winners: state.winners, draw: !!state.draw };
  if (state.winnerSeat !== null && state.winnerSeat !== undefined) {
    const w = state.winnerSeat;
    return { done: true, winners: mode === "2v2" ? [w, (w + 2) % 4] : [w], draw: false };
  }
  if (state.draw) return { done: true, winners: [], draw: true };
  return { done: false, winners: [], draw: false };
}

/** انسحاب مقعد (أو انتهاء مهلة غيابه): المتزامنة واللودو تُخرجه فقط (محركها يقرر)؛ بالأدوار يفوز الخصم (الفريق الآخر في الثنائي) */
export function forfeitState(slug: string, mode: string, players: number, state: BaseState, seat: number): BaseState {
  const e = engineFor(slug);
  if (e.forfeit) return e.forfeit(state, seat);
  if (resultOf(slug, mode, state).done) return state;
  const winners = mode === "2v2" ? [...Array(players).keys()].filter((x) => x % 2 !== seat % 2) : [...Array(players).keys()].filter((x) => x !== seat);
  return { ...state, winnerSeat: winners[0] ?? null, winners, reason: "forfeit" };
}

/** تقدّم الزمن للألعاب المؤقتة (الاختبار وردّة الفعل). null = لا تغيير */
export function tickState(slug: string, state: BaseState, now: number): BaseState | null {
  const e = engineFor(slug);
  return e.tick && isEngineState(slug, state) ? e.tick(state, now) : null;
}
export function nextTickAt(slug: string, state: BaseState): number | null {
  const e = engineFor(slug);
  return e.nextAt && isEngineState(slug, state) ? e.nextAt(state) : null;
}
