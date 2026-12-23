/**
 * لودو: من 2 إلى 4 لاعبين كلٌّ لنفسه، أو 2 ضد 2 (المقعدان 0 و2 ضد 1 و3، الشريكان متقابلان).
 * - النرد يُرمى على الخادم فقط (crypto.randomInt)؛ العميل يطلب «ارمِ» ثم يختار القطعة، ولا يرسل رقماً أبداً.
 * - لكل لاعب 4 قطع. تقدّم القطعة: ‎-1 في القاعدة، 0..50 على المسار المشترك (51 خانة)، 51..55 ممر البيت، 56 البيت.
 * - الخروج من القاعدة بستة فقط، والوصول إلى البيت برمية مطابقة تماماً.
 * - النزول على خانة خصم (خارج الخانات الآمنة) يعيد قطعته إلى القاعدة. الشريك لا يُؤكل.
 * - رمية إضافية عند الستة أو الأكل أو إدخال قطعة البيت؛ ثلاث ستات متتالية تُسقط الدور.
 * - الفوز: أول من يُدخل قطعه الأربع (أو أول فريق يُدخل لاعباه كل قطعهما).
 */
import { randomInt } from "node:crypto";

export const LUDO_TRACK = 52;
export const LUDO_LAST_MAIN = 50;
export const LUDO_HOME = 56;
/** خانات البداية الأربع ونجوم منتصف كل ضلع: لا أكل عليها */
export const LUDO_SAFE = [0, 8, 13, 21, 26, 34, 39, 47];

export type LudoCapture = { seat: number; token: number };
export interface LudoState {
  kind: "ludo";
  n: number;
  teams: boolean;
  /** لون كل مقعد (0..3)، ويحدد خانة بدايته على المسار */
  colors: number[];
  /** تقدّم كل قطعة لكل مقعد */
  tokens: number[][];
  turn: number;
  phase: "roll" | "move";
  dice: number | null;
  /** عدد الستات المتتالية في الدور الحالي */
  sixes: number;
  moves: number;
  winnerSeat: number | null;
  winners: number[] | null;
  draw: boolean;
  reason: "finished" | "forfeit" | null;
  /** المقاعد المنسحبة */
  out: number[];
  /** المقاعد التي أدخلت كل قطعها بالترتيب */
  finished: number[];
  lastAction:
    | { seat: number; action: "roll"; dice: number; noMove: boolean; lostTurn: boolean }
    | { seat: number; action: "move"; dice: number; token: number; from: number; to: number; captured: LudoCapture[]; home: boolean }
    | null;
}
export interface LudoMove { action?: string; token?: number }

/** الخانة المطلقة على المسار المشترك (أو null داخل القاعدة/الممر/البيت) */
export const ludoAbs = (color: number, p: number): number | null => (p >= 0 && p <= LUDO_LAST_MAIN ? (color * 13 + p) % LUDO_TRACK : null);
const safe = (abs: number) => LUDO_SAFE.includes(abs);
const mates = (s: LudoState, a: number, b: number) => a === b || (s.teams && a % 2 === b % 2);
const allHome = (t: number[]) => t.every((p) => p === LUDO_HOME);

/** القطع التي يمكن تحريكها بهذه الرمية */
export function ludoLegal(s: LudoState, seat: number, die: number): number[] {
  return s.tokens[seat].flatMap((p, i) => ((p === -1 ? die === 6 : p !== LUDO_HOME && p + die <= LUDO_HOME) ? [i] : []));
}

/** الدور التالي: يتخطى المنسحبين ومن أنهى قطعه */
function nextTurn(s: LudoState, from: number): number {
  for (let k = 1; k <= s.n; k++) {
    const x = (from + k) % s.n;
    if (!s.out.includes(x) && !s.finished.includes(x)) return x;
  }
  return from;
}

function checkWin(s: LudoState): LudoState {
  if (s.teams) {
    for (const team of [0, 1]) {
      const seats = [team, team + 2];
      if (seats.every((x) => s.finished.includes(x))) return { ...s, winnerSeat: team, winners: seats, reason: "finished" };
    }
    return s;
  }
  const w = s.finished[0];
  return w === undefined ? s : { ...s, winnerSeat: w, winners: [w], reason: "finished" };
}

/** خطوة واحدة بقواعد اللعبة. die: مصدر النرد (الخادم: crypto؛ الاختبارات: قيم ثابتة) */
export function ludoStep(s: LudoState, seat: number, m: LudoMove, die: () => number): LudoState {
  if (s.winnerSeat !== null || s.draw) throw new Error("game_over");
  if (seat !== s.turn) throw new Error("not_your_turn");
  if (m.action === "roll") {
    if (s.phase !== "roll") throw new Error("illegal_move");
    const d = die();
    if (!Number.isInteger(d) || d < 1 || d > 6) throw new Error("bad_die");
    const sixes = d === 6 ? s.sixes + 1 : 0;
    if (sixes >= 3) {
      // ثلاث ستات متتالية: يسقط الدور بلا حركة
      return { ...s, phase: "roll", dice: d, sixes: 0, turn: nextTurn(s, seat), moves: s.moves + 1, lastAction: { seat, action: "roll", dice: d, noMove: true, lostTurn: true } };
    }
    if (!ludoLegal(s, seat, d).length) {
      // لا حركة ممكنة: ينتقل الدور (الستة بلا حركة لا تعطي رمية إضافية)
      return { ...s, phase: "roll", dice: d, sixes: 0, turn: nextTurn(s, seat), moves: s.moves + 1, lastAction: { seat, action: "roll", dice: d, noMove: true, lostTurn: false } };
    }
    return { ...s, phase: "move", dice: d, sixes, moves: s.moves + 1, lastAction: { seat, action: "roll", dice: d, noMove: false, lostTurn: false } };
  }
  if (m.action !== "move" || s.phase !== "move" || s.dice === null) throw new Error("illegal_move");
  const t = m.token;
  if (!Number.isInteger(t) || !ludoLegal(s, seat, s.dice).includes(t!)) throw new Error("illegal_move");
  const d = s.dice;
  const from = s.tokens[seat][t!];
  const to = from === -1 ? 0 : from + d;
  const tokens = s.tokens.map((x) => [...x]);
  tokens[seat][t!] = to;
  const captured: LudoCapture[] = [];
  const abs = ludoAbs(s.colors[seat], to);
  if (abs !== null && !safe(abs)) {
    for (let o = 0; o < s.n; o++) {
      if (mates(s, o, seat) || s.out.includes(o)) continue;
      tokens[o].forEach((p, i) => { if (ludoAbs(s.colors[o], p) === abs) { tokens[o][i] = -1; captured.push({ seat: o, token: i }); } });
    }
  }
  const home = to === LUDO_HOME;
  const finished = !s.finished.includes(seat) && allHome(tokens[seat]) ? [...s.finished, seat] : s.finished;
  let next: LudoState = { ...s, tokens, finished, phase: "roll", dice: d, moves: s.moves + 1, lastAction: { seat, action: "move", dice: d, token: t!, from, to, captured, home } };
  next = checkWin(next);
  if (next.winnerSeat !== null) return next;
  const again = (d === 6 || captured.length > 0 || home) && !finished.includes(seat);
  return again ? { ...next, turn: seat } : { ...next, sixes: 0, turn: nextTurn(next, seat) };
}

export const ludo = {
  init(o: { players?: number; mode?: string } = {}): LudoState {
    const n = Math.min(4, Math.max(2, o.players ?? 2));
    const teams = o.mode === "2v2" && n === 4;
    // لاعبان: لونان متقابلان؛ وإلا بالترتيب
    const colors = n === 2 ? [0, 2] : [...Array(n).keys()];
    return {
      kind: "ludo", n, teams, colors, tokens: colors.map(() => [-1, -1, -1, -1]), turn: 0, phase: "roll", dice: null, sixes: 0, moves: 0,
      winnerSeat: null, winners: null, draw: false, reason: null, out: [], finished: [], lastAction: null,
    };
  },
  move(s: LudoState, seat: number, m: LudoMove): LudoState {
    return ludoStep(s, seat, m, () => randomInt(1, 7));
  },
  /** لا معلومات سرية في اللودو؛ نضيف القطع المسموحة لصاحب الدور لراحة الواجهة */
  redact(s: LudoState, _seat: number | null) {
    const over = s.winnerSeat !== null || s.draw;
    return { ...s, legal: !over && s.phase === "move" && s.dice !== null ? ludoLegal(s, s.turn, s.dice) : [] };
  },
  /** انسحاب لاعب: في الفردي يخرج وتستمر اللعبة إن بقي اثنان؛ في الفريقين يفوز الفريق الآخر */
  forfeit(s: LudoState, seat: number): LudoState {
    if (s.winnerSeat !== null || s.draw || s.out.includes(seat)) return s;
    if (s.teams) {
      const team = 1 - (seat % 2);
      return { ...s, out: [...s.out, seat], winnerSeat: team, winners: [team, team + 2], reason: "forfeit" };
    }
    const out = [...s.out, seat];
    const tokens = s.tokens.map((x, i) => (i === seat ? x.map(() => -1) : x));
    const alive = [...Array(s.n).keys()].filter((x) => !out.includes(x));
    if (alive.length <= 1) return { ...s, out, tokens, winnerSeat: alive[0] ?? null, winners: alive, reason: "forfeit" };
    const base: LudoState = { ...s, out, tokens };
    return s.turn === seat ? { ...base, phase: "roll", dice: null, sixes: 0, turn: nextTurn(base, seat) } : base;
  },
};
