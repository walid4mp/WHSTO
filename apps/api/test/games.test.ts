import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { api, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { finalizeCompetition } from "../src/modules/games.js";

async function seedGames() {
  await db.insert(schema.games).values([
    { slug: "tictactoe", name: { ar: "إكس أو", en: "Tic-Tac-Toe", fr: "Morpion" }, minPlayers: 2, maxPlayers: 2 },
    { slug: "connect4", name: { ar: "أربعة", en: "Connect Four", fr: "Puissance 4" }, minPlayers: 2, maxPlayers: 2 },
    { slug: "reflex", name: { ar: "ردة فعل", en: "Reflex", fr: "Réflexe" }, minPlayers: 1, maxPlayers: 1, maxScorePerSecond: 50 },
  ]).onConflictDoNothing();
  await db.insert(schema.achievements).values([
    { slug: "first_win", name: { ar: "أول فوز", en: "First win", fr: "Première victoire" }, description: { ar: "-", en: "-", fr: "-" }, icon: "trophy", xp: 50 },
    { slug: "competition_winner", name: { ar: "بطل", en: "Champion", fr: "Champion" }, description: { ar: "-", en: "-", fr: "-" }, icon: "crown", xp: 200 },
  ]).onConflictDoNothing();
}

describe("الألعاب والمسابقات والملصقات", () => {
  it("إكس أو: الخادم يفرض الأدوار والقواعد ويحدد الفائز", async () => {
    await seedGames();
    const a = await makeUser(), b = await makeUser(), x = await makeUser();
    const s = await api("POST", "/games/tictactoe/sessions", { token: a.token, body: { opponentId: b.id } });
    const sid = s.body.session.id;
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: a.token, body: { cell: 0 } })).status).toBe(409); // لم يبدأ
    expect((await api("GET", `/game-sessions/${sid}`, { token: x.token })).status).toBe(403);
    await api("POST", `/game-sessions/${sid}/accept`, { token: b.token });
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: b.token, body: { cell: 0 } })).body.error.code).toBe("not_your_turn");
    for (const [t, cell] of [[a, 0], [b, 3], [a, 1], [b, 4]] as const) expect((await api("POST", `/game-sessions/${sid}/move`, { token: t.token, body: { cell } })).status).toBe(200);
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: a.token, body: { cell: 3 } })).body.error.code).toBe("illegal_move");
    const win = await api("POST", `/game-sessions/${sid}/move`, { token: a.token, body: { cell: 2 } });
    expect(win.body.session.status).toBe("finished");
    expect(win.body.session.winnerId).toBe(a.id);
    const ach = await api("GET", "/achievements", { token: a.token });
    expect(ach.body.items.find((i: any) => i.slug === "first_win").earnedAt).toBeTruthy();
    expect((await api("GET", "/me/xp", { token: a.token })).body.xp).toBeGreaterThanOrEqual(70);
  });

  it("مكافحة الغش: نتيجة مستحيلة تُعلَّم ولا تدخل لوحة الصدارة، وإعادة الإرسال مرفوضة", async () => {
    await seedGames();
    const u = await makeUser();
    const p = await api("POST", "/games/reflex/play", { token: u.token });
    const f = await api("POST", `/game-sessions/${p.body.sessionId}/finish`, { token: u.token, body: { score: 999999 } });
    expect(f.body.accepted).toBe(false);
    expect((await api("POST", `/game-sessions/${p.body.sessionId}/finish`, { token: u.token, body: { score: 1 } })).status).toBe(409);
    const lb = await api("GET", "/leaderboards?type=game&game=reflex&period=all");
    expect(lb.body.items.find((i: any) => i.user.id === u.id)).toBeUndefined();
    const [r] = await db.select().from(schema.reports).where(eq(schema.reports.targetId, u.id));
    expect(r.reason).toBe("cheating");
  });

  it("مسابقة هاشتاق: نتائج حقيقية ومكافآت بعملات ترويجية مرة واحدة", async () => {
    const admin = await makeUser({ email: `super-${uniq()}@whsto.test` });
    await db.update(schema.users).set({ adminRole: "content_manager" }).where(eq(schema.users.id, admin.id));
    const u1 = await makeUser(), u2 = await makeUser(), plain = await makeUser();
    const tag = `whstochallenge${uniq()}`.toLowerCase();
    const start = new Date(Date.now() - 1000).toISOString();
    expect((await api("POST", "/admin/competitions", { token: plain.token, body: {} })).status).toBe(403);
    const c = await api("POST", "/admin/competitions", { token: admin.token, body: {
      title: { ar: "تحدي", en: "Challenge", fr: "Défi" }, description: { ar: "وصف", en: "desc", fr: "desc" }, period: "custom", metric: "hashtag_posts", hashtag: tag,
      rules: "انشر بالهاشتاق خلال المدة", prize: "عملات ترويجية", rewardXp: 100, rewardCoins: 40, startsAt: start, endsAt: new Date(Date.now() + 4000).toISOString() } });
    expect(c.status).toBe(200);
    const cid = c.body.competition.id;
    await api("POST", `/competitions/${cid}/join`, { token: u1.token });
    await api("POST", `/competitions/${cid}/join`, { token: u2.token });
    for (let i = 0; i < 2; i++) await api("POST", "/posts", { token: u1.token, body: { type: "text", body: `مشاركة ${i} #${tag}` } });
    await api("POST", "/posts", { token: u2.token, body: { type: "text", body: `مشاركة #${tag}` } });
    const live = await api("GET", `/competitions/${cid}`);
    expect(live.body.leaderboard[0].user.id).toBe(u1.id);
    expect(live.body.leaderboard[0].score).toBe(2);
    expect(await finalizeCompetition(cid)).toBeNull(); // لم تنته بعد
    await db.update(schema.competitions).set({ endsAt: new Date() }).where(eq(schema.competitions.id, cid));
    await finalizeCompetition(cid);
    await finalizeCompetition(cid); // تكرار آمن
    const w1 = await api("GET", "/wallet", { token: u1.token });
    expect(w1.body.wallet.promoCoins).toBe(40);
    expect(w1.body.wallet.coins).toBe(0);
    expect((await api("GET", "/wallet", { token: u2.token })).body.wallet.promoCoins).toBe(20);
  });

  it("الملصقات: المجانية متاحة، المدفوعة تتطلب رصيداً ولا تُستخدم قبل الشراء", async () => {
    const u = await makeUser();
    const [free] = await db.insert(schema.stickerPacks).values({ slug: `free-${uniq()}`, name: { ar: "أساسي", en: "Basic", fr: "Basique" } }).returning();
    const [paid] = await db.insert(schema.stickerPacks).values({ slug: `paid-${uniq()}`, name: { ar: "مميز", en: "Premium", fr: "Premium" }, isPremium: true, priceCoins: 50 }).returning();
    const [s1] = await db.insert(schema.stickers).values({ packId: free.id, url: "/s/1.webp" }).returning();
    const [s2] = await db.insert(schema.stickers).values({ packId: paid.id, url: "/s/2.webp" }).returning();
    expect((await api("POST", `/stickers/${s1.id}/use`, { token: u.token })).status).toBe(200);
    expect((await api("POST", `/stickers/${s2.id}/use`, { token: u.token })).status).toBe(403);
    expect((await api("POST", `/sticker-packs/${paid.id}/acquire`, { token: u.token, body: { idempotencyKey: `k-${uniq()}` } })).body.error.code).toBe("insufficient_funds");
    const mine = await api("GET", "/me/stickers", { token: u.token });
    expect(mine.body.recent[0].id).toBe(s1.id);
  });
});
