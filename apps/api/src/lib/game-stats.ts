/**
 * تقدم اللاعبين بعد كل مباراة (مرة واحدة فقط لكل مباراة — statsAt):
 * المباريات والفوز والخسارة والتعادل، النقاط، سلاسل الفوز والخسارة، وقت اللعب، تصنيف Elo،
 * نقاط الخبرة والمستوى، الشارات، والإشعارات. كل شيء على الخادم ولا يقبل أرقاماً من العميل.
 * مباريات الذكاء الاصطناعي تُحفظ منفصلة (aiMatches/aiWins) ولا تمس التصنيف ولا سلاسل الفوز.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { addXp } from "./social.js";
import { notify } from "./notify.js";
import { awardAchievement } from "./achievements.js";

const GS = schema.gameSessions, GP = schema.gamePlayers, ST = schema.gameStats;

/** نقاط الترتيب لكل نتيجة */
export const POINTS = { win: 3, draw: 1, loss: 0 } as const;
const STREAK_MILESTONES = new Set([3, 5, 10, 20, 50]);

function elo(mine: number, opp: number, score: number, games: number) {
  const k = games < 30 ? 32 : 20;
  const expected = 1 / (1 + 10 ** ((opp - mine) / 400));
  return Math.round(k * (score - expected));
}

export async function recordResults(sessionId: string) {
  const [s] = await db.update(GS).set({ statsAt: new Date() }).where(and(eq(GS.id, sessionId), eq(GS.status, "finished"), isNull(GS.statsAt))).returning();
  if (!s) return null;
  const [g] = await db.select().from(schema.games).where(eq(schema.games.id, s.gameId));
  const players = await db.select().from(GP).where(eq(GP.sessionId, sessionId));
  if (!players.length) return null;
  const vsAi = Object.keys(s.aiSeats ?? {}).length > 0;
  const solo = players.length === 1 && !vsAi;
  const secs = s.startedAt && s.finishedAt ? Math.max(0, Math.round((s.finishedAt.getTime() - s.startedAt.getTime()) / 1000)) : 0;
  const ids = players.map((p) => p.userId);
  const levelsBefore = new Map((await db.select({ id: schema.users.id, level: schema.users.level }).from(schema.users).where(inArray(schema.users.id, ids))).map((u) => [u.id, u.level]));
  const notes: Array<Parameters<typeof notify>[0]> = [];
  const badges: Array<[string, string]> = [];

  await db.transaction(async (tx) => {
    await tx.insert(ST).values(ids.map((userId) => ({ userId, gameId: s.gameId }))).onConflictDoNothing();
    const rows = await tx.select().from(ST).where(and(eq(ST.gameId, s.gameId), inArray(ST.userId, ids))).for("update");
    const byUser = new Map(rows.map((r) => [r.userId, r]));
    // تصنيف الخصوم قبل المباراة (متوسط الفريق في الثنائي، ومتوسط الآخرين في الجماعي)
    const ratingOf = (u: string) => byUser.get(u)?.rating ?? 1000;
    for (const p of players) {
      const cur = byUser.get(p.userId)!;
      const now = new Date();
      if (solo) {
        await tx.update(ST).set({ playSeconds: cur.playSeconds + secs, lastPlayedAt: now }).where(and(eq(ST.userId, p.userId), eq(ST.gameId, s.gameId)));
        // الأرقام الفردية المحسوبة على الخادم تدخل لوحة الصدارة الحالية للعبة
        await tx.insert(schema.gameScores).values({ gameId: s.gameId, userId: p.userId, score: p.score, durationMs: secs * 1000, flagged: false });
        await addXp(p.userId, Math.min(50, 5 + Math.floor(p.score / 100)), "game", s.id, tx);
        continue;
      }
      const res = (p.result ?? "loss") as "win" | "loss" | "draw";
      if (vsAi || !s.rated) {
        await tx.update(ST).set({ aiMatches: cur.aiMatches + 1, aiWins: cur.aiWins + (res === "win" ? 1 : 0), playSeconds: cur.playSeconds + secs, lastPlayedAt: now })
          .where(and(eq(ST.userId, p.userId), eq(ST.gameId, s.gameId)));
        await addXp(p.userId, res === "win" ? 10 : 3, res === "win" ? "game_ai_win" : "game", s.id, tx);
        if (res === "win") badges.push([p.userId, "first_win"]);
        notes.push({ userId: p.userId, type: "game_result", entityType: "game_session", entityId: s.id, data: { game: g.slug, result: res, vsAi: true } });
        continue;
      }
      const mates = s.mode === "2v2" ? players.filter((o) => o.userId !== p.userId && o.team === p.team) : [];
      const opps = players.filter((o) => o.userId !== p.userId && !mates.includes(o));
      const avg = (xs: string[]) => (xs.length ? xs.reduce((a, u) => a + ratingOf(u), 0) / xs.length : 1000);
      const mine = s.mode === "2v2" ? avg([p.userId, ...mates.map((m) => m.userId)]) : ratingOf(p.userId);
      const delta = opps.length ? elo(mine, avg(opps.map((o) => o.userId)), res === "win" ? 1 : res === "draw" ? 0.5 : 0, cur.matches) : 0;
      const streak = res === "win" ? cur.streak + 1 : 0;
      const lossStreak = res === "loss" ? cur.lossStreak + 1 : 0;
      await tx.update(ST).set({
        matches: cur.matches + 1, wins: cur.wins + (res === "win" ? 1 : 0), losses: cur.losses + (res === "loss" ? 1 : 0), draws: cur.draws + (res === "draw" ? 1 : 0),
        points: cur.points + POINTS[res], streak, lossStreak, bestStreak: Math.max(cur.bestStreak, streak), playSeconds: cur.playSeconds + secs,
        rating: Math.max(100, cur.rating + delta), lastPlayedAt: now,
      }).where(and(eq(ST.userId, p.userId), eq(ST.gameId, s.gameId)));
      await addXp(p.userId, res === "win" ? 20 : res === "draw" ? 8 : 4, res === "win" ? "game_win" : res === "draw" ? "game_draw" : "game", s.id, tx);
      notes.push({ userId: p.userId, type: "game_result", entityType: "game_session", entityId: s.id, data: { game: g.slug, result: res, rating: Math.max(100, cur.rating + delta), delta, streak } });
      if (res === "win" && STREAK_MILESTONES.has(streak)) notes.push({ userId: p.userId, type: "game_streak", entityType: "game_session", entityId: s.id, data: { game: g.slug, streak } });
      if (res === "win" && cur.lossStreak >= 3) notes.push({ userId: p.userId, type: "game_comeback", entityType: "game_session", entityId: s.id, data: { game: g.slug, ended: cur.lossStreak } });
      if (res === "win") badges.push([p.userId, "first_win"]);
      if (streak >= 5) badges.push([p.userId, "streak_5"]);
      if (cur.wins + (res === "win" ? 1 : 0) >= 25) badges.push([p.userId, "game_pro"]);
    }
  });

  for (const n of notes) await notify(n);
  for (const uid of ids) {
    badges.push([uid, "first_game"]);
    const [t] = (await db.execute(sql`SELECT coalesce(sum(matches), 0)::int AS rated, coalesce(sum(matches + ai_matches), 0)::int AS total FROM game_stats WHERE user_id = ${uid}`)).rows as Array<{ rated: number; total: number }>;
    if (t.rated >= 10) badges.push([uid, "matches_10"]);
    if (t.total >= 30) badges.push([uid, "active_player"]);
  }
  for (const [uid, slug] of badges) await awardAchievement(uid, slug);
  // مستوى جديد (نقاط الخبرة من المباراة والشارات)
  const after = await db.select({ id: schema.users.id, level: schema.users.level }).from(schema.users).where(inArray(schema.users.id, ids));
  for (const u of after) if (u.level > (levelsBefore.get(u.id) ?? u.level)) await notify({ userId: u.id, type: "level_up", entityType: "user", entityId: u.id, data: { level: u.level } });
  return { players: ids.length };
}

/** إحصائيات لاعب: لكل لعبة وإجمالية */
export async function statsFor(userId: string) {
  const rows = await db.select({ st: ST, slug: schema.games.slug, name: schema.games.name }).from(ST).innerJoin(schema.games, eq(schema.games.id, ST.gameId)).where(eq(ST.userId, userId));
  const games = rows.map((r) => ({ game: r.slug, name: r.name, ...r.st }));
  const sum = (k: "matches" | "wins" | "losses" | "draws" | "points" | "playSeconds" | "aiMatches" | "aiWins") => games.reduce((a, x) => a + x[k], 0);
  return {
    total: { matches: sum("matches"), wins: sum("wins"), losses: sum("losses"), draws: sum("draws"), points: sum("points"), playSeconds: sum("playSeconds"), aiMatches: sum("aiMatches"), aiWins: sum("aiWins"),
      bestStreak: Math.max(0, ...games.map((x) => x.bestStreak)), streak: Math.max(0, ...games.map((x) => x.streak)) },
    games,
  };
}
