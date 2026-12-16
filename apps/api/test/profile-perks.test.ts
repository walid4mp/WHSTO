import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { api, fixture, makeUser, readyMedia, upload } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { runJobsOnce } from "../src/jobs.js";

async function withRole(role: string) {
  const u = await makeUser();
  await db.update(schema.users).set({ adminRole: role as "admin" }).where(eq(schema.users.id, u.id));
  return u;
}

/** GIF متحرك صغير (6 إطارات 80×60) */
async function animatedGif(frames = 6, w = 80, h = 60) {
  const raw = Buffer.alloc(w * h * frames * 4);
  for (let f = 0; f < frames; f++) for (let i = 0; i < w * h; i++) { const o = (f * w * h + i) * 4; raw[o] = f * 40; raw[o + 1] = 255 - f * 40; raw[o + 2] = (i % w) * 3; raw[o + 3] = 255; }
  return sharp(raw, { raw: { width: w, height: h * frames, channels: 4, pageHeight: h } }).gif({ loop: 0, delay: Array(frames).fill(120) }).toBuffer();
}

const grant = (admin: { token: string }, userId: string, body: Record<string, unknown>) => api("POST", `/admin/users/${userId}/perks`, { token: admin.token, body });
const profile = async (token: string, username: string) => (await api("GET", `/users/${username}`, { token })).body.profile;

describe("الملف الشخصي: صلاحيات الزينة المتحركة (الإدارة فقط)", () => {
  it("بلا صلاحية: يُرفض الرفع والحفظ على الخادم، والغلاف الثابت يبقى متاحاً", async () => {
    const u = await makeUser();
    const gif = await animatedGif();
    expect((await upload(u.token, gif, "a.gif", "?purpose=avatar_anim")).body.error.code).toBe("perk_required");
    expect((await upload(u.token, gif, "a.gif", "?purpose=profile_bg")).status).toBe(403);
    const r = await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "gradient", preset: "aurora" } });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("perk_required");
    expect((await api("PUT", "/me/animated-avatar", { token: u.token, body: { mediaId: crypto.randomUUID() } })).status).toBe(403);
    // الغلاف الثابت لا يحتاج صلاحية
    const cover = await readyMedia(u.token, await sharp({ create: { width: 300, height: 120, channels: 3, background: "#5b21b6" } }).png().toBuffer(), "c.png");
    expect((await api("PATCH", "/me/profile", { token: u.token, body: { coverMediaId: cover.id } })).status).toBe(200);
    const me = (await api("GET", "/me/perks", { token: u.token })).body;
    expect(me.perks.animatedAvatar).toBe(false);
    expect(me.perks.backgroundKinds).toEqual([]);
  });

  it("الصلاحية لمن يملك users.perks فقط، والمنح يُسجَّل في سجل التدقيق", async () => {
    const plain = await makeUser(), mod = await withRole("moderator"), admin = await withRole("admin"), u = await makeUser();
    expect((await grant(plain, u.id, { perk: "animated_avatar" })).status).toBe(403);
    expect((await grant(mod, u.id, { perk: "animated_avatar" })).status).toBe(403);
    expect((await grant(admin, u.id, { perk: "animated_background" })).body.error.code).toBe("kinds_required");
    const g = await grant(admin, u.id, { perk: "animated_background", kinds: ["gradient", "light"], days: 7, note: "QA" });
    expect(g.status).toBe(200);
    expect(new Date(g.body.perk.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 86400_000);
    const logs = await db.select().from(schema.auditLogs).where(eq(schema.auditLogs.targetId, u.id));
    expect(logs.some((l) => l.action === "user.perk_grant")).toBe(true);
    const list = await api("GET", `/admin/users/${u.id}/perks`, { token: admin.token });
    expect(list.body.items[0]).toMatchObject({ perk: "animated_background", kinds: ["gradient", "light"], active: true });
  });

  it("الأنواع الممنوحة فقط: تدرج مسموح، فيديو وموسمي غير مسموحين، وخلفية نوع الحساب تحتاج الحساب المناسب", async () => {
    const admin = await withRole("admin"), u = await makeUser();
    await grant(admin, u.id, { perk: "animated_background", kinds: ["gradient", "tier"] });
    expect((await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "gradient", preset: "nope" } })).body.error.code).toBe("invalid_preset");
    expect((await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "seasonal", preset: "eid" } })).status).toBe(403);
    expect((await upload(u.token, fixture("clip.mp4"), "c.mp4", "?purpose=profile_bg")).status).toBe(403);
    const vip = await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "tier", preset: "vip_gold" } });
    expect(vip.body.error.code).toBe("account_type_required");
    const ok = await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "gradient", preset: "aurora" } });
    expect(ok.status).toBe(200);
    expect(ok.body.profile.profileBg).toEqual({ kind: "gradient", preset: "aurora" });
    const other = await makeUser();
    expect((await profile(other.token, u.username)).profileBg).toEqual({ kind: "gradient", preset: "aurora" });
  });

  it("صورة شخصية متحركة: قص على الخادم إلى webp متحرك صغير مع نسخة ثابتة", async () => {
    const admin = await withRole("super_admin"), u = await makeUser();
    await grant(admin, u.id, { perk: "animated_avatar", days: 30 });
    // صورة ثابتة مرفوضة لهذا الغرض
    const png = await sharp({ create: { width: 60, height: 60, channels: 3, background: "#000" } }).png().toBuffer();
    expect((await upload(u.token, png, "a.png", "?purpose=avatar_anim")).body.error.code).toBe("animated_media_required");
    const m = await readyMedia(u.token, await animatedGif(), "a.gif", "?purpose=avatar_anim&cx=0.3&cy=0.5&cs=0.8");
    expect(m.status).toBe("ready");
    expect(Object.keys(m.urls).sort()).toEqual(["anim", "still"]);
    const [row] = await db.select().from(schema.media).where(eq(schema.media.id, m.id));
    expect(row.processOpts).toEqual({ cx: 0.3, cy: 0.5, cs: 0.8 });
    const meta = await sharp(await (await fetchFile(m.urls.anim)), { animated: true }).metadata();
    expect(meta.pages).toBe(6);
    expect(meta.width).toBe(320);
    expect(meta.pageHeight).toBe(320);
    const set = await api("PUT", "/me/animated-avatar", { token: u.token, body: { mediaId: m.id } });
    expect(set.status).toBe(200);
    expect(set.body.profile.avatarAnimUrl).toContain(`/media/${m.id}/anim`);
    expect(set.body.profile.avatarUrl).toContain(`/media/${m.id}/still`);
    // وسيط غيره أو لغرض آخر مرفوض
    const other = await makeUser();
    expect((await api("PUT", "/me/animated-avatar", { token: other.token, body: { mediaId: m.id } })).status).toBe(403);
  });

  it("صورة شخصية متحركة من فيديو قصير، والفيديو الأطول من 6 ثوانٍ يُرفض", async () => {
    const admin = await withRole("admin"), u = await makeUser();
    await grant(admin, u.id, { perk: "animated_avatar" });
    const m = await readyMedia(u.token, fixture("clip.mp4"), "c.mp4", "?purpose=avatar_anim");
    expect(m.status).toBe("ready");
    const meta = await sharp(await fetchFile(m.urls.anim), { animated: true }).metadata();
    expect(meta.format).toBe("webp");
    expect((meta.pages ?? 1)).toBeGreaterThan(5);
    expect(meta.width).toBe(320);
  });

  it("السحب فوري: تختفي الخلفية والصورة المتحركة من الملف الشخصي، والانتهاء يُطبَّق بالمهمة الدورية", async () => {
    const admin = await withRole("admin"), u = await makeUser(), viewer = await makeUser();
    const g1 = await grant(admin, u.id, { perk: "animated_background", kinds: ["light"] });
    await grant(admin, u.id, { perk: "animated_avatar" });
    const m = await readyMedia(u.token, await animatedGif(), "a.gif", "?purpose=avatar_anim");
    await api("PUT", "/me/animated-avatar", { token: u.token, body: { mediaId: m.id } });
    await api("PUT", "/me/profile-background", { token: u.token, body: { kind: "light", preset: "sparkles" } });
    expect((await profile(viewer.token, u.username)).profileBg?.preset).toBe("sparkles");
    const rv = await api("DELETE", `/admin/perks/${g1.body.perk.id}`, { token: admin.token });
    expect(rv.status).toBe(200);
    expect((await profile(viewer.token, u.username)).profileBg).toBeNull();
    const [row] = await db.select({ bg: schema.users.profileBg }).from(schema.users).where(eq(schema.users.id, u.id));
    expect(row.bg).toBeNull();
    expect((await api("DELETE", `/admin/perks/${g1.body.perk.id}`, { token: admin.token })).status).toBe(404);
    // انتهاء صلاحية الصورة المتحركة: لا تُعرض فوراً، وتُزال بالمهمة الدورية
    await db.update(schema.profilePerks).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(schema.profilePerks.userId, u.id));
    expect((await profile(viewer.token, u.username)).avatarAnimUrl).toBeNull();
    await runJobsOnce(undefined, { force: true });
    const [after] = await db.select({ a: schema.users.avatarAnimUrl }).from(schema.users).where(eq(schema.users.id, u.id));
    expect(after.a).toBeNull();
    expect((await api("GET", "/me/perks", { token: u.token })).body.perks.animatedAvatar).toBe(false);
  });

  it("الموقع ومشاهدات الملف الشخصي: زائر واحد في اليوم، والعدد يظهر للغير فقط عند السماح", async () => {
    const u = await makeUser(), v1 = await makeUser(), v2 = await makeUser();
    await api("PATCH", "/me/profile", { token: u.token, body: { location: "الجزائر" } });
    await profile(v1.token, u.username); await profile(v1.token, u.username); await profile(v2.token, u.username);
    await profile(u.token, u.username);
    const own = await profile(u.token, u.username);
    expect(own.profileViews).toBe(2);
    expect(own.location).toBe("الجزائر");
    expect((await profile(v1.token, u.username)).profileViews).toBeNull();
    await api("PATCH", "/me/profile", { token: u.token, body: { showProfileViews: true } });
    expect((await profile(v1.token, u.username)).profileViews).toBe(2);
    expect((await profile(v1.token, u.username)).perks).toBeUndefined();
  });
});

async function fetchFile(url: string) {
  const path = url.replace(/^https?:\/\/[^/]+/, "");
  const { getApp } = await import("./helpers.js");
  const a = await getApp();
  const r = await a.inject({ method: "GET", url: path });
  return r.rawPayload;
}
