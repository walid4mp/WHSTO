/**
 * دومينو لشخصين (نظام السحب): 7 قطع لكل لاعب، والباقي في المخزون.
 * أو لأربعة لاعبين بفريقين (المقعدان 0 و2 ضد 1 و3، الشريكان متقابلان): 7 قطع لكل لاعب ولا مخزون.
 * الخادم يخلط القطع ويحتفظ بيد كل لاعب سراً؛ يرى كل لاعب يده وعدد قطع الآخرين فقط (ولا يرى يد شريكه).
 * الفوز بإنهاء القطع (يفوز الفريق كله في الرباعي)، أو عند الإغلاق بأقل مجموع نقاط (مجموع الفريق في الرباعي).
 */
import { randomInt } from "node:crypto";

export type Tile = [number, number];
export interface DominoState {
  hands: Tile[][];
  boneyard: Tile[];
  line: Tile[];
  turn: number;
  moves: number;
  winnerSeat: number | null;
  draw: boolean;
  passes: number;
  reason: "domino" | "blocked" | "forfeit" | null;
  /** المقاعد الفائزة (الفريق كاملاً في الرباعي) */
  winners?: number[] | null;
  lastAction: { seat: number; action: "play" | "draw" | "pass"; tile?: Tile; side?: "left" | "right" } | null;
  pips: number[] | null;
}
export interface DominoMove { action?: "play" | "draw" | "pass"; tile?: number[]; side?: "left" | "right" }

const sum = (h: Tile[]) => h.reduce((a, [x, y]) => a + x + y, 0);
const ends = (s: DominoState) => (s.line.length ? [s.line[0][0], s.line[s.line.length - 1][1]] : null);
const fits = (s: DominoState, [a, b]: Tile) => {
  const e = ends(s);
  return !e || a === e[0] || b === e[0] || a === e[1] || b === e[1];
};
const canPlay = (s: DominoState, seat: number) => s.hands[seat].some((t) => fits(s, t));

/** الفريق في الرباعي: المقاعد الزوجية ضد الفردية */
const teamOf = (seat: number) => seat % 2;
const teamSeats = (n: number, team: number) => [...Array(n).keys()].filter((x) => n === 4 && teamOf(x) === team);
const winnersFor = (n: number, seat: number) => (n === 4 ? teamSeats(n, teamOf(seat)) : [seat]);

export const domino = {
  init(o: { players?: number } = {}): DominoState {
    const n = o.players === 4 ? 4 : 2;
    const all: Tile[] = [];
    for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) all.push([a, b]);
    for (let i = all.length - 1; i > 0; i--) { const j = randomInt(i + 1); [all[i], all[j]] = [all[j], all[i]]; }
    const hands = [...Array(n).keys()].map((i) => all.slice(i * 7, i * 7 + 7));
    // يبدأ صاحب أعلى دبل؛ إن لم يوجد يبدأ المضيف
    let turn = 0, best = -1;
    hands.forEach((h, seat) => h.forEach(([a, b]) => { if (a === b && a > best) { best = a; turn = seat; } }));
    return { hands, boneyard: all.slice(n * 7), line: [], turn, moves: 0, winnerSeat: null, winners: null, draw: false, passes: 0, reason: null, lastAction: null, pips: null };
  },
  move(s: DominoState, seat: number, m: DominoMove): DominoState {
    if (s.winnerSeat !== null || s.draw) throw new Error("game_over");
    if (seat !== s.turn) throw new Error("not_your_turn");
    const hand = s.hands[seat];
    if (m.action === "draw") {
      if (canPlay(s, seat) || s.boneyard.length === 0) throw new Error("illegal_move");
      const hands = s.hands.map((h) => [...h]);
      hands[seat].push(s.boneyard[0]);
      return { ...s, hands, boneyard: s.boneyard.slice(1), moves: s.moves + 1, lastAction: { seat, action: "draw" } };
    }
    if (m.action === "pass") {
      if (canPlay(s, seat) || s.boneyard.length > 0) throw new Error("illegal_move");
      const passes = s.passes + 1;
      const n = s.hands.length;
      const next: DominoState = { ...s, turn: (seat + 1) % n, passes, moves: s.moves + 1, lastAction: { seat, action: "pass" } };
      if (passes >= n) {
        // انغلقت اللعبة: لا أحد يستطيع اللعب
        const pips = s.hands.map(sum);
        next.pips = pips;
        next.reason = "blocked";
        const a = n === 4 ? pips[0] + pips[2] : pips[0], b = n === 4 ? pips[1] + pips[3] : pips[1];
        if (a === b) next.draw = true;
        else { next.winnerSeat = a < b ? 0 : 1; next.winners = winnersFor(n, next.winnerSeat); }
      }
      return next;
    }
    if (m.action !== "play" || !Array.isArray(m.tile) || m.tile.length !== 2) throw new Error("illegal_move");
    const [a, b] = m.tile;
    const idx = hand.findIndex(([x, y]) => (x === a && y === b) || (x === b && y === a));
    if (idx < 0) throw new Error("illegal_move");
    const tile = hand[idx];
    const e = ends(s);
    let line: Tile[];
    let side: "left" | "right";
    if (!e) { line = [tile]; side = "right"; }
    else {
      const okLeft = tile[0] === e[0] || tile[1] === e[0];
      const okRight = tile[0] === e[1] || tile[1] === e[1];
      if (m.side === "left" ? !okLeft : m.side === "right" ? !okRight : !okLeft && !okRight) throw new Error("illegal_move");
      side = m.side ?? (okRight ? "right" : "left");
      if (side === "left") line = [tile[1] === e[0] ? tile : [tile[1], tile[0]], ...s.line];
      else line = [...s.line, tile[0] === e[1] ? tile : [tile[1], tile[0]]];
    }
    const hands = s.hands.map((h, i) => (i === seat ? h.filter((_, j) => j !== idx) : [...h]));
    const next: DominoState = { ...s, hands, line, turn: (seat + 1) % s.hands.length, passes: 0, moves: s.moves + 1, lastAction: { seat, action: "play", tile, side } };
    if (hands[seat].length === 0) { next.winnerSeat = seat; next.winners = winnersFor(s.hands.length, seat); next.reason = "domino"; next.pips = hands.map(sum); }
    return next;
  },
  /** ما يراه لاعب معيّن: يده كاملة، وعدد قطع خصمه والمخزون فقط (تُكشف الأيدي بعد انتهاء اللعبة) */
  redact(s: DominoState, seat: number | null) {
    const over = s.winnerSeat !== null || s.draw;
    const { hands, boneyard, ...rest } = s;
    return {
      ...rest,
      hand: seat === null ? [] : hands[seat],
      handCounts: hands.map((h) => h.length),
      boneyardCount: boneyard.length,
      revealed: over ? hands : null,
      canPlay: seat !== null && seat === s.turn && !over ? canPlay(s, seat) : false,
    };
  },
};
