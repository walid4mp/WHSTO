import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { api, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { runJobsOnce } from "../src/jobs.js";
import { applyTx } from "../src/lib/wallet.js";

describe("المهام الدورية", () => {
  it("تنشر المجدول، وتنهي الحملات المنتهية مع الاسترداد، وترفع التعليق المنتهي", async () => {
    const u = await makeUser(), s = await makeUser();
    const [p] = await db.insert(schema.posts).values({ authorId: u.id, type: "text", body: "مجدول", status: "scheduled", scheduledAt: new Date(Date.now() - 1000) }).returning();
    await db.transaction((tx) => applyTx(tx, { userId: u.id, currency: "coins", amount: 300, type: "admin_adjust", idempotencyKey: `t-${uniq()}` }));
    const pub = await db.insert(schema.posts).values({ authorId: u.id, type: "text", body: "للترويج", status: "published", publishedAt: new Date() }).returning();
    const c = await api("POST", "/campaigns", { token: u.token, body: { kind: "boost", name: "boost job", objective: "reach", postId: pub[0].id, budget: 300, durationDays: 1, idempotencyKey: `k-${uniq()}` } });
    expect(c.body.error).toBeUndefined();
    await db.update(schema.campaigns).set({ status: "active", endsAt: new Date(Date.now() - 1000), startsAt: new Date(Date.now() - 86400_000) }).where(eq(schema.campaigns.id, c.body.campaign.id));
    await db.update(schema.users).set({ status: "suspended", suspendedUntil: new Date(Date.now() - 1000) }).where(eq(schema.users.id, s.id));
    const r = await runJobsOnce();
    expect(r.scheduledPosts).toBeGreaterThanOrEqual(1);
    const [after] = await db.select().from(schema.posts).where(eq(schema.posts.id, p.id));
    expect(after.status).toBe("published");
    const [camp] = await db.select().from(schema.campaigns).where(eq(schema.campaigns.id, c.body.campaign.id));
    expect(camp.status).toBe("completed");
    expect((await api("GET", "/wallet", { token: u.token })).body.wallet.coins).toBe(300);
    const [su] = await db.select().from(schema.users).where(eq(schema.users.id, s.id));
    expect(su.status).toBe("active");
    await runJobsOnce(); // تكرار آمن: لا استرداد مزدوج
    expect((await api("GET", "/wallet", { token: u.token })).body.wallet.coins).toBe(300);
    expect(Object.values(r).every((v) => v !== -1)).toBe(true);
  });
});
