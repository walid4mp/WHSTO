/**
 * محرك شطرنج كامل على الخادم: يولّد الحركات القانونية فقط (كش، تبييت، أخذ بالمرور، ترقية)
 * ويحدد الكش مات والتعادل (جمود، 50 نقلة، تكرار ثلاثي، عدم كفاية القطع).
 * الرقعة: 64 خانة، الفهرس 0 = a8 و 63 = h1. الأحرف الكبيرة للأبيض (المقعد 0).
 */
export type Sq = string | null;
export interface ChessState {
  board: Sq[];
  turn: number;
  moves: number;
  winnerSeat: number | null;
  draw: boolean;
  castling: string;
  ep: number | null;
  halfmove: number;
  check: boolean;
  reason: "checkmate" | "stalemate" | "fifty_moves" | "repetition" | "insufficient" | "timeout" | "timeout_insufficient" | null;
  /** ساعة الشطرنج (اختيارية): الوقت الأساسي والزيادة بالمللي ثانية، والمتبقي لكل لون، وبداية الدور الحالي */
  clock?: { base: number; inc: number } | null;
  left?: [number, number] | null;
  clockStart?: number | null;
  lastMove: { from: number; to: number } | null;
  history: Record<string, number>;
}
export interface Mv { from: number; to: number; promo?: string; ep?: boolean; castle?: "K" | "Q" }

const START = "rnbqkbnrpppppppp" + " ".repeat(32) + "PPPPPPPPRNBQKBNR";
const N_OFF = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const K_OFF = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const on = (r: number, f: number) => r >= 0 && r < 8 && f >= 0 && f < 8;
const colorOf = (p: string) => (p === p.toUpperCase() ? 0 : 1);
const pc = (t: string, color: number) => (color === 0 ? t.toUpperCase() : t.toLowerCase());

export const sqIndex = (s: string): number => {
  if (!/^[a-h][1-8]$/.test(s)) return -1;
  return (8 - Number(s[1])) * 8 + (s.charCodeAt(0) - 97);
};

export function attacked(b: Sq[], sq: number, by: number): boolean {
  const r = sq >> 3, f = sq & 7;
  const pr = by === 0 ? r + 1 : r - 1;
  for (const df of [-1, 1]) if (on(pr, f + df) && b[pr * 8 + f + df] === pc("p", by)) return true;
  for (const [dr, df] of N_OFF) if (on(r + dr, f + df) && b[(r + dr) * 8 + f + df] === pc("n", by)) return true;
  for (const [dr, df] of K_OFF) if (on(r + dr, f + df) && b[(r + dr) * 8 + f + df] === pc("k", by)) return true;
  const slide = (dirs: number[][], kinds: string[]) => dirs.some(([dr, df]) => {
    for (let k = 1; on(r + dr * k, f + df * k); k++) {
      const p = b[(r + dr * k) * 8 + f + df * k];
      if (p) return colorOf(p) === by && kinds.includes(p.toLowerCase());
    }
    return false;
  });
  return slide(DIAG, ["b", "q"]) || slide(ORTH, ["r", "q"]);
}

export const kingSq = (b: Sq[], color: number) => b.indexOf(pc("k", color));

function pseudo(s: ChessState, color: number): Mv[] {
  const b = s.board, out: Mv[] = [], enemy = 1 - color;
  const lastRank = color === 0 ? 0 : 7;
  const pushPawn = (from: number, to: number, ep = false) => {
    if (to >> 3 === lastRank) for (const promo of ["q", "r", "b", "n"]) out.push({ from, to, promo });
    else out.push({ from, to, ep });
  };
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq];
    if (!p || colorOf(p) !== color) continue;
    const r = sq >> 3, f = sq & 7, kind = p.toLowerCase();
    const free = (t: number) => !b[t];
    const takeable = (t: number) => !!b[t] && colorOf(b[t]!) === enemy;
    if (kind === "p") {
      const dir = color === 0 ? -1 : 1, start = color === 0 ? 6 : 1;
      const one = (r + dir) * 8 + f;
      if (on(r + dir, f) && free(one)) {
        pushPawn(sq, one);
        const two = (r + 2 * dir) * 8 + f;
        if (r === start && free(two)) out.push({ from: sq, to: two });
      }
      for (const df of [-1, 1]) {
        if (!on(r + dir, f + df)) continue;
        const t = (r + dir) * 8 + f + df;
        if (takeable(t)) pushPawn(sq, t);
        else if (t === s.ep) out.push({ from: sq, to: t, ep: true });
      }
    } else if (kind === "n" || kind === "k") {
      for (const [dr, df] of kind === "n" ? N_OFF : K_OFF) {
        if (!on(r + dr, f + df)) continue;
        const t = (r + dr) * 8 + f + df;
        if (free(t) || takeable(t)) out.push({ from: sq, to: t });
      }
      if (kind === "k") {
        const home = color === 0 ? 60 : 4;
        if (sq === home && !attacked(b, home, enemy)) {
          const [K, Q] = color === 0 ? ["K", "Q"] : ["k", "q"];
          if (s.castling.includes(K) && b[home + 3] === pc("r", color) && free(home + 1) && free(home + 2)
            && !attacked(b, home + 1, enemy) && !attacked(b, home + 2, enemy)) out.push({ from: sq, to: home + 2, castle: "K" });
          if (s.castling.includes(Q) && b[home - 4] === pc("r", color) && free(home - 1) && free(home - 2) && free(home - 3)
            && !attacked(b, home - 1, enemy) && !attacked(b, home - 2, enemy)) out.push({ from: sq, to: home - 2, castle: "Q" });
        }
      }
    } else {
      const dirs = kind === "b" ? DIAG : kind === "r" ? ORTH : [...DIAG, ...ORTH];
      for (const [dr, df] of dirs) {
        for (let k = 1; on(r + dr * k, f + df * k); k++) {
          const t = (r + dr * k) * 8 + f + df * k;
          if (free(t)) { out.push({ from: sq, to: t }); continue; }
          if (takeable(t)) out.push({ from: sq, to: t });
          break;
        }
      }
    }
  }
  return out;
}

export function apply(s: ChessState, m: Mv): Pick<ChessState, "board" | "castling" | "ep" | "halfmove"> {
  const b = [...s.board];
  const p = b[m.from]!, color = colorOf(p);
  let captured = b[m.to];
  b[m.to] = m.promo ? pc(m.promo, color) : p;
  b[m.from] = null;
  if (m.ep) { const victim = m.to + (color === 0 ? 8 : -8); captured = b[victim]; b[victim] = null; }
  if (m.castle) {
    const home = color === 0 ? 60 : 4;
    const [rf, rt] = m.castle === "K" ? [home + 3, home + 1] : [home - 4, home - 1];
    b[rt] = b[rf]; b[rf] = null;
  }
  let castling = s.castling;
  const strip = (chars: string) => { for (const c of chars) castling = castling.replace(c, ""); };
  if (p === "K") strip("KQ");
  if (p === "k") strip("kq");
  for (const sq of [m.from, m.to]) {
    if (sq === 63) strip("K");
    if (sq === 56) strip("Q");
    if (sq === 7) strip("k");
    if (sq === 0) strip("q");
  }
  const pawn = p.toLowerCase() === "p";
  return {
    board: b,
    castling,
    ep: pawn && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : null,
    halfmove: pawn || captured ? 0 : s.halfmove + 1,
  };
}

export function legalMoves(s: ChessState, color: number): Mv[] {
  return pseudo(s, color).filter((m) => {
    const b = apply(s, m).board;
    return !attacked(b, kingSq(b, color), 1 - color);
  });
}

function insufficient(b: Sq[]): boolean {
  const rest: { p: string; sq: number }[] = [];
  b.forEach((p, sq) => { if (p && p.toLowerCase() !== "k") rest.push({ p: p.toLowerCase(), sq }); });
  if (rest.length === 0) return true;
  if (rest.length === 1 && (rest[0].p === "b" || rest[0].p === "n")) return true;
  if (rest.every((x) => x.p === "b")) {
    const shade = (sq: number) => ((sq >> 3) + (sq & 7)) % 2;
    return rest.every((x) => shade(x.sq) === shade(rest[0].sq));
  }
  return false;
}

const posKey = (s: Pick<ChessState, "board" | "turn" | "castling" | "ep">) =>
  s.board.map((p) => p ?? ".").join("") + s.turn + s.castling + (s.ep ?? "-");

/** أنظمة الوقت المتاحة: «دقائق+زيادة بالثواني» */
export const TIME_CONTROLS = ["none", "1+0", "3+2", "5+0", "10+0", "15+10", "30+0"] as const;
export type TimeControl = (typeof TIME_CONTROLS)[number];
/** للبحث عن خصم وللغرف الجديدة */
export const DEFAULT_TIME_CONTROL: TimeControl = "10+0";
export function parseTimeControl(tc?: string | null): { base: number; inc: number } | null {
  if (!tc || tc === "none" || !(TIME_CONTROLS as readonly string[]).includes(tc)) return null;
  const [m, i] = tc.split("+").map(Number);
  return { base: m * 60_000, inc: i * 1000 };
}
/** هل يملك اللون مادة تكفي نظرياً للكش مات؟ (عند نفاد وقت الخصم: بلا مادة كافية = تعادل) */
function canMate(b: Sq[], color: number): boolean {
  const mine = b.filter((p): p is string => !!p && colorOf(p) === color && p.toLowerCase() !== "k").map((p) => p.toLowerCase());
  if (mine.some((p) => p === "q" || p === "r" || p === "p")) return true;
  return mine.length >= 2;
}

const sqName = (i: number) => String.fromCharCode(97 + (i & 7)) + (8 - (i >> 3));

export const chess = {
  init(o: { timeControl?: string | null; start?: boolean } = {}): ChessState {
    const board = [...START].map((c) => (c === " " ? null : c));
    const clock = parseTimeControl(o.timeControl);
    const s: ChessState = { board, turn: 0, moves: 0, winnerSeat: null, draw: false, castling: "KQkq", ep: null, halfmove: 0, check: false, reason: null, lastMove: null, history: {},
      clock, left: clock ? [clock.base, clock.base] : null, clockStart: clock && o.start !== false ? Date.now() : null };
    s.history[posKey(s)] = 1;
    return s;
  },
  move(s: ChessState, seat: number, m: { from?: string; to?: string; promotion?: string }): ChessState {
    if (s.winnerSeat !== null || s.draw) throw new Error("game_over");
    if (seat !== s.turn) throw new Error("not_your_turn");
    const now = Date.now();
    // نفد الوقت قبل وصول الحركة: تُحسم بالوقت (المؤقت الدوري يلتقطها عادةً قبل ذلك)
    const flagged = chess.tick(s, now);
    if (flagged) return flagged;
    const from = sqIndex(m.from ?? ""), to = sqIndex(m.to ?? "");
    if (from < 0 || to < 0) throw new Error("illegal_move");
    const cands = legalMoves(s, seat).filter((x) => x.from === from && x.to === to);
    if (cands.length === 0) throw new Error("illegal_move");
    let mv = cands[0];
    if (cands.length > 1) {
      const promo = (m.promotion ?? "q").toLowerCase();
      const found = cands.find((x) => x.promo === promo);
      if (!found) throw new Error("illegal_move");
      mv = found;
    }
    const next: ChessState = { ...s, ...apply(s, mv), turn: 1 - seat, moves: s.moves + 1, lastMove: { from, to }, history: { ...s.history } };
    if (s.clock && s.left) {
      const left: [number, number] = [...s.left];
      left[seat] = Math.max(0, left[seat] - (s.clockStart != null ? now - s.clockStart : 0)) + s.clock.inc;
      next.left = left; next.clockStart = now;
    }
    const key = posKey(next);
    next.history[key] = (next.history[key] ?? 0) + 1;
    const opp = 1 - seat;
    next.check = attacked(next.board, kingSq(next.board, opp), seat);
    const replies = legalMoves(next, opp).length;
    if (replies === 0) {
      if (next.check) { next.winnerSeat = seat; next.reason = "checkmate"; }
      else { next.draw = true; next.reason = "stalemate"; }
    } else if (next.halfmove >= 100) { next.draw = true; next.reason = "fifty_moves"; }
    else if (next.history[key] >= 3) { next.draw = true; next.reason = "repetition"; }
    else if (insufficient(next.board)) { next.draw = true; next.reason = "insufficient"; }
    if (next.winnerSeat !== null || next.draw) next.clockStart = null;
    return next;
  },
  /** موعد نفاد وقت صاحب الدور (للمؤقت الدوري على الخادم) */
  nextAt(s: ChessState): number | null {
    if (!s.clock || !s.left || s.clockStart == null || s.winnerSeat !== null || s.draw) return null;
    return s.clockStart + s.left[s.turn];
  },
  /** نفاد الوقت: يخسر صاحب الدور، إلا إن لم يملك خصمه مادة تكفي للكش مات فتعادل */
  tick(s: ChessState, now: number): ChessState | null {
    const due = chess.nextAt(s);
    if (due === null || now < due) return null;
    const left: [number, number] = [...s.left!]; left[s.turn] = 0;
    const opp = 1 - s.turn;
    return canMate(s.board, opp)
      ? { ...s, left, clockStart: null, winnerSeat: opp, reason: "timeout" }
      : { ...s, left, clockStart: null, draw: true, reason: "timeout_insufficient" };
  },
  /** يُرسل للعميل الحركات القانونية لصاحب الدور (للتلميح فقط؛ الخادم يتحقق دائماً) ويحذف سجل المواقع */
  redact(s: ChessState, seat: number | null) {
    const { history: _h, ...rest } = s;
    const over = s.winnerSeat !== null || s.draw;
    const legal = !over && seat === s.turn ? legalMoves(s, seat).map((m) => ({ from: sqName(m.from), to: sqName(m.to), promo: m.promo ?? null })) : [];
    return { ...rest, legal, clockNow: s.clock ? Date.now() : undefined };
  },
};
