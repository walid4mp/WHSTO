import { eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { api, getApp, makeUser } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { seedMusic } from "../src/db/catalog.js";

describe("مكتبة الموسيقى المدمجة بتراخيص موثّقة", () => {
  it("تُضاف مرة واحدة، وكل مقطع يحمل نص النسب ويُشغَّل من الخادم", async () => {
    await seedMusic();
    expect(await seedMusic()).toBe(0); // لا تكرار عند كل تشغيل
    const rows = await db.select().from(schema.musicTracks).where(isNotNull(schema.musicTracks.srcPath));
    expect(rows.length).toBe(20);
    expect(rows.every((r) => r.license === "cc_by" && r.licenseNote?.includes("Kevin MacLeod") && r.licenseNote.includes("by/4.0"))).toBe(true);
    const u = await makeUser();
    const items = (await api("GET", "/music?q=desert", { token: u.token })).body.items;
    expect(items[0]).toMatchObject({ title: "Desert City", artist: "Kevin MacLeod", license: "cc_by" });
    const path = new URL(items[0].url).pathname;
    expect(path).toBe("/static/music/desert-city.m4a");
    const f = await (await getApp()).inject({ method: "GET", url: path, headers: { range: "bytes=0-99" } });
    expect(f.statusCode).toBe(206);
  });

  it("حذف مقطع مدمج من الإدارة يعطّله فقط ولا يعود مفعّلاً", async () => {
    await seedMusic();
    const admin = await makeUser();
    await db.update(schema.users).set({ adminRole: "super_admin" }).where(eq(schema.users.id, admin.id));
    const [t] = await db.select().from(schema.musicTracks).where(eq(schema.musicTracks.srcPath, "music/carefree.m4a"));
    expect((await api("DELETE", `/admin/music/${t.id}`, { token: admin.token })).body).toMatchObject({ disabled: true });
    await seedMusic();
    const [after] = await db.select().from(schema.musicTracks).where(eq(schema.musicTracks.srcPath, "music/carefree.m4a"));
    expect(after.active).toBe(false);
    await db.update(schema.musicTracks).set({ active: true }).where(eq(schema.musicTracks.id, t.id));
  });
});
