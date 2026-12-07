import { describe, it, expect } from "vitest";
import { chess, sqIndex, legalMoves, type ChessState } from "../src/lib/chess.js";
import { domino, type DominoState, type Tile } from "../src/lib/domino.js";
import { api, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

const play = (s: ChessState, ...moves: string[]) => moves.reduce((st, mv) => chess.move(st, st.turn, { from: mv.slice(0, 2), to: mv.slice(2, 4), promotion: mv[4] }), s);
/** يبني حالة من وصف مختصر: {"e1":"K", ...} */
const fromPieces = (pieces: Record<string, string>, turn = 0, castling = ""): ChessState => {
  const s = chess.init();
  const board = Array(64).fill(null);
  for (const [sq, p] of Object.entries(pieces)) board[sqIndex(sq)] = p;
  return { ...s, board, turn, castling, history: {} };
};

describe("محرك الشطرنج", () => {
  it("20 حركة قانونية في البداية ورفض حركة غير قانونية ودور الخصم", () => {
    const s = chess.init();
    expect(legalMoves(s, 0)).toHaveLength(20);
    expect(() => chess.move(s, 0, { from: "e2", to: "e5" })).toThrow("illegal_move");
    expect(() => chess.move(s, 1, { from: "e7", to: "e5" })).toThrow("not_your_turn");
    expect(() => chess.move(s, 0, { from: "e7", to: "e5" })).toThrow("illegal_move"); // قطعة الخصم
  });
  it("كش مات الأحمق ينهي اللعبة بفوز الأسود", () => {
    const s = play(chess.init(), "f2f3", "e7e5", "g2g4", "d8h4");
    expect(s.winnerSeat).toBe(1);
    expect(s.reason).toBe("checkmate");
    expect(() => play(s, "a2a3")).toThrow("game_over");
  });
  it("لا يُسمح بحركة تترك الملك في كش", () => {
    const s = fromPieces({ e1: "K", e2: "R", e8: "r", a8: "k" });
    expect(() => chess.move(s, 0, { from: "e2", to: "d2" })).toThrow("illegal_move"); // القلعة مثبّتة
    expect(chess.move(s, 0, { from: "e2", to: "e5" }).board[sqIndex("e5")]).toBe("R");
  });
  it("التبييت: مسموح عندما يكون الطريق آمناً، وممنوع عبر خانة مهددة", () => {
    const ok = chess.move(fromPieces({ e1: "K", h1: "R", a8: "k" }, 0, "K"), 0, { from: "e1", to: "g1" });
    expect(ok.board[sqIndex("g1")]).toBe("K");
    expect(ok.board[sqIndex("f1")]).toBe("R");
    expect(ok.castling).toBe("");
    expect(() => chess.move(fromPieces({ e1: "K", h1: "R", a8: "k", f8: "r" }, 0, "K"), 0, { from: "e1", to: "g1" })).toThrow("illegal_move");
  });
  it("الأخذ بالمرور والترقية", () => {
    const s = play(chess.init(), "e2e4", "a7a6", "e4e5", "d7d5", "e5d6");
    expect(s.board[sqIndex("d5")]).toBeNull();
    expect(s.board[sqIndex("d6")]).toBe("P");
    const p = fromPieces({ a7: "P", e1: "K", h8: "k" });
    expect(chess.move(p, 0, { from: "a7", to: "a8", promotion: "n" }).board[sqIndex("a8")]).toBe("N");
    expect(chess.move(p, 0, { from: "a7", to: "a8" }).board[sqIndex("a8")]).toBe("Q");
  });
  it("الجمود تعادل، وملكان فقط تعادل", () => {
    const st = chess.move(fromPieces({ a8: "k", c7: "Q", c1: "K" }, 0), 0, { from: "c1", to: "b2" });
    expect(st.winnerSeat).toBeNull();
    // الأسود (a8) لا يملك حركة: b8/b7 مهددتان من الوزير c7 وa7 كذلك
    expect(st.draw).toBe(true);
    expect(st.reason).toBe("stalemate");
    const k = chess.move(fromPieces({ a8: "k", b7: "n", c1: "K", c2: "R" }, 0), 0, { from: "c2", to: "b2" });
    expect(k.draw).toBe(false);
    const ins = chess.move(fromPieces({ a8: "k", b6: "q", b1: "K" }, 1), 1, { from: "a8", to: "a7" });
    expect(ins.draw).toBe(false);
    const take = chess.move(fromPieces({ a8: "k", b7: "Q", h1: "K" }, 1), 1, { from: "a8", to: "b7" });
    expect(take.draw).toBe(true);
    expect(take.reason).toBe("insufficient");
  });
  it("التكرار الثلاثي تعادل", () => {
    const s = play(chess.init(), "g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8");
    expect(s.draw).toBe(true);
    expect(s.reason).toBe("repetition");
  });
});

const T = (a: number, b: number): Tile => [a, b];
const base = (hands: Tile[][], boneyard: Tile[] = [], line: Tile[] = [], turn = 0): DominoState =>
  ({ hands, boneyard, line, turn, moves: 0, winnerSeat: null, draw: false, passes: 0, reason: null, lastAction: null, pips: null });

describe("محرك الدومينو", () => {
  it("التوزيع: 7+7 و14 في المخزون و28 قطعة مختلفة", () => {
    const s = domino.init();
    expect(s.hands[0]).toHaveLength(7);
    expect(s.hands[1]).toHaveLength(7);
    expect(s.boneyard).toHaveLength(14);
    expect(new Set([...s.hands.flat(), ...s.boneyard].map(([a, b]) => `${a}${b}`)).size).toBe(28);
  });
  it("اللعب على الطرفين وتوجيه القطعة، ورفض قطعة ليست في اليد أو لا تطابق", () => {
    let s = base([[T(6, 6), T(6, 2), T(3, 1)], [T(6, 4), T(0, 0)]], [T(5, 5)]);
    s = domino.move(s, 0, { action: "play", tile: [6, 6] });
    expect(() => domino.move(s, 1, { action: "play", tile: [6, 2] })).toThrow("illegal_move"); // ليست في يده
    expect(() => domino.move(s, 1, { action: "play", tile: [0, 0] })).toThrow("illegal_move"); // لا تطابق
    s = domino.move(s, 1, { action: "play", tile: [6, 4], side: "left" });
    expect(s.line).toEqual([[4, 6], [6, 6]]);
    s = domino.move(s, 0, { action: "play", tile: [2, 6], side: "right" });
    expect(s.line).toEqual([[4, 6], [6, 6], [6, 2]]);
  });
  it("السحب فقط عند العجز، والتمرير فقط عند فراغ المخزون، والإغلاق بأقل نقاط", () => {
    let s = base([[T(1, 1)], [T(5, 5), T(4, 3)]], [T(2, 2)], [T(6, 6)], 0);
    expect(() => domino.move(s, 0, { action: "pass" })).toThrow("illegal_move");
    s = domino.move(s, 0, { action: "draw" });
    expect(s.hands[0]).toHaveLength(2);
    expect(s.turn).toBe(0);
    expect(() => domino.move(s, 0, { action: "draw" })).toThrow("illegal_move");
    s = domino.move(s, 0, { action: "pass" });
    s = domino.move(s, 1, { action: "pass" });
    expect(s.reason).toBe("blocked");
    expect(s.winnerSeat).toBe(0); // 6 نقاط مقابل 17
  });
  it("إنهاء القطع يعني الفوز", () => {
    const s = domino.move(base([[T(6, 1)], [T(0, 0)]], [], [T(6, 6)]), 0, { action: "play", tile: [1, 6] });
    expect(s.winnerSeat).toBe(0);
    expect(s.reason).toBe("domino");
  });
  it("الإخفاء: اللاعب يرى يده وعدد قطع الخصم فقط", () => {
    const s = domino.init();
    const v = domino.redact(s, 1) as Record<string, unknown>;
    expect(v.hand).toEqual(s.hands[1]);
    expect(v.handCounts).toEqual([7, 7]);
    expect(v.boneyardCount).toBe(14);
    expect(v).not.toHaveProperty("hands");
    expect(v).not.toHaveProperty("boneyard");
    expect(v.revealed).toBeNull();
  });
});

describe("جلسات الشطرنج والدومينو عبر الواجهة", () => {
  const seed = () => db.insert(schema.games).values([
    { slug: "chess", name: { ar: "شطرنج", en: "Chess", fr: "Échecs" }, minPlayers: 2, maxPlayers: 2 },
    { slug: "domino", name: { ar: "دومينو", en: "Dominoes", fr: "Dominos" }, minPlayers: 2, maxPlayers: 2 },
  ]).onConflictDoNothing();

  it("شطرنج: الخادم يرفض الحركة غير القانونية ويعلن الكش مات", async () => {
    await seed();
    const a = await makeUser(), b = await makeUser();
    const sid = (await api("POST", "/games/chess/sessions", { token: a.token, body: { opponentId: b.id } })).body.session.id;
    await api("POST", `/game-sessions/${sid}/accept`, { token: b.token });
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: a.token, body: { from: "e2", to: "e5" } })).body.error.code).toBe("illegal_move");
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: a.token, body: { from: "z9", to: "e4" } })).status).toBe(400);
    for (const [t, from, to] of [[a, "f2", "f3"], [b, "e7", "e5"], [a, "g2", "g4"]] as const)
      expect((await api("POST", `/game-sessions/${sid}/move`, { token: t.token, body: { from, to } })).status).toBe(200);
    const end = await api("POST", `/game-sessions/${sid}/move`, { token: b.token, body: { from: "d8", to: "h4" } });
    expect(end.body.session.status).toBe("finished");
    expect(end.body.session.winnerId).toBe(b.id);
    expect(end.body.session.state.reason).toBe("checkmate");
  });

  it("دومينو: كل لاعب لا يرى إلا يده، والحركة تُتحقق في الخادم", async () => {
    await seed();
    const a = await makeUser(), b = await makeUser();
    const sid = (await api("POST", "/games/domino/sessions", { token: a.token, body: { opponentId: b.id } })).body.session.id;
    const acc = await api("POST", `/game-sessions/${sid}/accept`, { token: b.token });
    const sb = acc.body.session.state;
    expect(sb.hand).toHaveLength(7);
    expect(sb.hands).toBeUndefined();
    expect(sb.boneyard).toBeUndefined();
    const sa = (await api("GET", `/game-sessions/${sid}`, { token: a.token })).body.state;
    expect(sa.hand).toHaveLength(7);
    expect(sa.hand).not.toEqual(sb.hand);
    const list = await api("GET", "/game-sessions", { token: a.token });
    expect(list.body.items.find((i: any) => i.id === sid).state.hands).toBeUndefined();
    const starter = sa.turn === 0 ? { tok: a.token, hand: sa.hand } : { tok: b.token, hand: sb.hand };
    const other = sa.turn === 0 ? { tok: b.token, hand: sb.hand } : { tok: a.token, hand: sa.hand };
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: starter.tok, body: { action: "play", tile: other.hand[0] } })).body.error.code).toBe("illegal_move");
    const r = await api("POST", `/game-sessions/${sid}/move`, { token: starter.tok, body: { action: "play", tile: starter.hand[0] } });
    expect(r.status).toBe(200);
    expect(r.body.session.state.line).toHaveLength(1);
    expect(r.body.session.state.hand).toHaveLength(6);
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: starter.tok, body: { action: "play", tile: starter.hand[1] } })).body.error.code).toBe("not_your_turn");
  });
});
