import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { ludo, ludoStep, ludoLegal, ludoAbs, LUDO_HOME, type LudoState } from "../src/lib/ludo.js";
import { aiDecide, AI_LEVELS } from "../src/lib/game-ai.js";
import { forfeitState, resultOf } from "../src/lib/game-engines.js";
import { api, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

/** نرد ثابت للاختبار: يعيد القيم بالترتيب */
const dice = (...xs: number[]) => () => { const v = xs.shift(); if (v === undefined) throw new Error("no_more_dice"); return v; };
const roll = (s: LudoState, seat: number, d: number) => ludoStep(s, seat, { action: "roll" }, dice(d));
const mv = (s: LudoState, seat: number, token: number) => ludoStep(s, seat, { action: "move", token }, dice());
const withTokens = (s: LudoState, tokens: number[][], turn = 0): LudoState => ({ ...s, tokens, turn });

describe("محرك اللودو", () => {
  it("البداية: 4 قطع في القاعدة لكل لاعب، ولونان متقابلان للاعبين", () => {
    const s = ludo.init({ players: 2 });
    expect(s.tokens).toEqual([[-1, -1, -1, -1], [-1, -1, -1, -1]]);
    expect(s.colors).toEqual([0, 2]);
    expect(ludo.init({ players: 4, mode: "2v2" }).teams).toBe(true);
    expect(ludo.init({ players: 4, mode: "ffa" }).teams).toBe(false);
  });

  it("الدور والنرد على الخادم: لا رمي خارج الدور ولا حركة قبل الرمي ولا رمي مرتين", () => {
    const s = ludo.init({ players: 2 });
    expect(() => roll(s, 1, 6)).toThrow("not_your_turn");
    expect(() => mv(s, 0, 0)).toThrow("illegal_move");
    const r = roll(s, 0, 6);
    expect(r.phase).toBe("move");
    expect(() => roll(r, 0, 3)).toThrow("illegal_move");
    // الخادم يتجاهل أي رقم يرسله العميل: المحرك الحقيقي يرمي بنفسه
    const real = ludo.move(s, 0, { action: "roll", ...({ dice: 6 } as object) });
    expect(real.dice).toBeGreaterThanOrEqual(1);
    expect(real.dice).toBeLessThanOrEqual(6);
  });

  it("الخروج من القاعدة بستة فقط، وبدون حركة ممكنة ينتقل الدور", () => {
    const s = ludo.init({ players: 2 });
    const r3 = roll(s, 0, 3);
    expect(r3.turn).toBe(1);
    expect(r3.phase).toBe("roll");
    expect(r3.lastAction).toMatchObject({ action: "roll", noMove: true });
    const r6 = roll(s, 0, 6);
    expect(ludoLegal(r6, 0, 6)).toEqual([0, 1, 2, 3]);
    const out = mv(r6, 0, 2);
    expect(out.tokens[0]).toEqual([-1, -1, 0, -1]);
    expect(out.turn).toBe(0); // الستة تعطي رمية إضافية
  });

  it("الأكل يعيد قطعة الخصم إلى القاعدة ويعطي رمية إضافية، ولا أكل على الخانات الآمنة", () => {
    const s = ludo.init({ players: 2 }); // اللون 0 يبدأ من 0، اللون 2 من 26
    // قطعة الخصم على الخانة المطلقة 30 (تقدّمه 4)، وقطعتنا على 27 (تقدّم 27) ترمي 3
    let t = withTokens(s, [[27, -1, -1, -1], [4, -1, -1, -1]]);
    t = mv(roll(t, 0, 3), 0, 0);
    expect(t.tokens[1][0]).toBe(-1);
    expect(t.lastAction).toMatchObject({ action: "move", captured: [{ seat: 1, token: 0 }] });
    expect(t.turn).toBe(0);
    // خانة البداية 26 آمنة: لا أكل
    let u = withTokens(s, [[23, -1, -1, -1], [0, -1, -1, -1]]);
    expect(ludoAbs(2, 0)).toBe(26);
    u = mv(roll(u, 0, 3), 0, 0);
    expect(u.tokens[1][0]).toBe(0);
    expect(u.turn).toBe(1);
  });

  it("الشريك لا يُؤكل في 2 ضد 2", () => {
    const s = ludo.init({ players: 4, mode: "2v2" }); // المقعد 2 لونه 2 (يبدأ من 26)
    let t = withTokens(s, [[27, -1, -1, -1], [-1, -1, -1, -1], [4, -1, -1, -1], [-1, -1, -1, -1]]);
    t = mv(roll(t, 0, 3), 0, 0);
    expect(t.tokens[2][0]).toBe(4);
  });

  it("البيت برمية مطابقة فقط، ورمية إضافية عند الدخول", () => {
    const s = ludo.init({ players: 2 });
    const t = withTokens(s, [[54, LUDO_HOME, LUDO_HOME, LUDO_HOME], [10, -1, -1, -1]]);
    const over = roll(t, 0, 3);
    expect(over.turn).toBe(1); // 54+3 > 56: لا حركة
    const exact = mv(roll(t, 0, 2), 0, 0);
    expect(exact.tokens[0]).toEqual([LUDO_HOME, LUDO_HOME, LUDO_HOME, LUDO_HOME]);
    expect(exact.winnerSeat).toBe(0);
    expect(exact.winners).toEqual([0]);
    expect(resultOf("ludo", "ffa", exact)).toEqual({ done: true, winners: [0], draw: false });
    expect(() => roll(exact, 0, 1)).toThrow("game_over");
  });

  it("ثلاث ستات متتالية تُسقط الدور", () => {
    let s = withTokens(ludo.init({ players: 2 }), [[5, -1, -1, -1], [-1, -1, -1, -1]]);
    s = mv(roll(s, 0, 6), 0, 0);
    s = mv(roll(s, 0, 6), 0, 0);
    expect(s.sixes).toBe(2);
    const third = roll(s, 0, 6);
    expect(third.turn).toBe(1);
    expect(third.lastAction).toMatchObject({ lostTurn: true });
    expect(third.tokens[0][0]).toBe(17);
  });

  it("الفريق يفوز عندما يُنهي لاعباه كل القطع، ومن أنهى يُتخطى دوره", () => {
    const H = LUDO_HOME;
    const s = withTokens(ludo.init({ players: 4, mode: "2v2" }), [[H, H, H, 55], [3, -1, -1, -1], [H, H, H, H], [-1, -1, -1, -1]]);
    const t = { ...s, finished: [2] };
    const w = mv(roll(t, 0, 1), 0, 3);
    expect(w.winners).toEqual([0, 2]);
    expect(resultOf("ludo", "2v2", w).winners).toEqual([0, 2]);
    // في الفريقين: لاعب أنهى قطعه وشريكه لم يُنهِ بعد، لا يأتي دوره
    const u = { ...withTokens(ludo.init({ players: 4, mode: "2v2" }), [[1, -1, -1, -1], [H, H, H, H], [1, -1, -1, -1], [1, -1, -1, -1]]), finished: [1] };
    expect(roll(u, 0, 2).turn).toBe(0); // 2 ليست ستة لكنها حركة: ننتظر اختيار القطعة
    expect(mv(roll(u, 0, 2), 0, 0).turn).toBe(2);
  });

  it("الانسحاب: في الفردي يخرج اللاعب وتستمر اللعبة، وفي الفريقين يفوز الفريق الآخر", () => {
    const s = ludo.init({ players: 3 });
    const f = forfeitState("ludo", "ffa", 3, s, 0);
    expect((f as LudoState).out).toEqual([0]);
    expect(f.winnerSeat).toBeNull();
    expect(f.turn).toBe(1);
    const f2 = forfeitState("ludo", "ffa", 3, f, 2);
    expect(f2.winners).toEqual([1]);
    const t = forfeitState("ludo", "2v2", 4, ludo.init({ players: 4, mode: "2v2" }), 1);
    expect(t.winners).toEqual([0, 2]);
  });

  it("الذكاء الاصطناعي: يأكل عندما يستطيع، ومباريات كاملة بحركات قانونية لكل المستويات", () => {
    const s = { ...withTokens(ludo.init({ players: 2 }), [[27, 10, -1, -1], [4, -1, -1, -1]]), phase: "move" as const, dice: 3 };
    expect(aiDecide("ludo", s, 0, "medium", "x")?.move).toEqual({ action: "move", token: 0 });
    for (const level of AI_LEVELS) for (const players of [2, 4]) {
      let st = ludo.init({ players, mode: players === 4 && level === "hard" ? "2v2" : "ffa" });
      let n = 0;
      while (st.winnerSeat === null && n < 4000) {
        const d = aiDecide("ludo", st, st.turn, level, `g:${level}:${n}`);
        expect(d).not.toBeNull();
        st = ludo.move(st, st.turn, d!.move); // أي حركة غير قانونية ترمي استثناءً
        n++;
      }
      expect(st.winnerSeat).not.toBeNull();
      expect(ludo.redact(st, 0).legal).toEqual([]);
    }
  });
});

describe("اللودو عبر الواجهة", () => {
  it("مباراة ضد 3 لاعبين AI: اللاعب يرمي ويختار، والخادم يتحقق ويلعب عن الآخرين", async () => {
    await db.insert(schema.games).values({ slug: "ludo", name: { ar: "لودو", en: "Ludo", fr: "Ludo" }, minPlayers: 2, maxPlayers: 4 }).onConflictDoNothing();
    const u = await makeUser();
    const g = (await api("POST", "/games/ludo/ai", { token: u.token, body: { level: "easy", mode: "ffa", aiCount: 3 } })).body.session;
    expect(g.status).toBe("playing");
    expect(g.state.n).toBe(4);
    expect(g.state.turn).toBe(0);
    // رقم النرد من العميل مرفوض في المخطط، والحركة قبل الرمي مرفوضة
    expect((await api("POST", `/game-sessions/${g.id}/move`, { token: u.token, body: { action: "move", token: 0 } })).body.error.code).toBe("illegal_move");
    expect((await api("POST", `/game-sessions/${g.id}/move`, { token: u.token, body: { action: "move", token: 9 } })).status).toBe(400);
    const r = await api("POST", `/game-sessions/${g.id}/move`, { token: u.token, body: { action: "roll" } });
    expect(r.status).toBe(200);
    let st = r.body.session.state;
    expect(st.dice).toBeGreaterThanOrEqual(1);
    // الستة تعطي رمية إضافية ويبقى الدور لنا: نكمل دورنا حتى ينتقل
    while (st.turn === 0) {
      if (st.phase === "move") expect(st.legal.length).toBeGreaterThan(0);
      const m = await api("POST", `/game-sessions/${g.id}/move`, { token: u.token, body: st.phase === "move" ? { action: "move", token: st.legal[0] } : { action: "roll" } });
      expect(m.status).toBe(200);
      st = m.body.session.state;
    }
    // الذكاء الاصطناعي يلعب أدواره بنفسه حتى يعود الدور إلينا
    const deadline = Date.now() + 15000;
    let cur = (await api("GET", `/game-sessions/${g.id}`, { token: u.token })).body;
    while (Date.now() < deadline && cur.state.turn !== 0) { await new Promise((x) => setTimeout(x, 300)); cur = (await api("GET", `/game-sessions/${g.id}`, { token: u.token })).body; }
    expect(cur.state.turn).toBe(0);
    const moves = await db.select().from(schema.gameMoves).where(eq(schema.gameMoves.sessionId, g.id));
    expect(moves.some((m) => m.seat !== 0)).toBe(true);
    expect(moves.every((m) => m.seat !== 0 || m.actorId === u.id)).toBe(true);
  });
});
