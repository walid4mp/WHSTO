import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { api, getApp, fixture, makeUser, readyMedia } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { drainWatermarks, watermarkFilter } from "../src/lib/watermark.js";
import { invalidatePlans, seedPlans } from "../src/lib/plans.js";
import { abs, ffprobe } from "../src/lib/storage.js";

const sub = async (id: string) => {
  await seedPlans(); invalidatePlans();
  await db.update(schema.users).set({ planKey: "premium", planUntil: new Date(Date.now() + 86400_000) }).where(eq(schema.users.id, id));
};

describe("تنزيل الفيديو بعلامة WHSTO المائية", () => {
  it("غير المشترك لا يحصل على الأصل: ينتظر النسخة ذات العلامة ثم يأخذها، والمشترك وصاحب المنشور يأخذان الأصل", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const vid = await readyMedia(a.token, fixture("clip.mp4"), "c.mp4");
    const post = (await api("POST", "/posts", { token: a.token, body: { type: "reel", body: "wm", mediaIds: [vid.id], allowDownload: true } })).body.post;

    const first = await api("POST", `/posts/${post.id}/download`, { token: b.token });
    expect(first.status).toBe(200);
    expect(first.body.mix).toBe("preparing");
    expect(first.body.watermark).toBe(true);
    expect(first.body.items).toHaveLength(0); // لا رابط للأصل أثناء التجهيز
    await drainWatermarks();

    const second = await api("POST", `/posts/${post.id}/download`, { token: b.token });
    expect(second.body.mix).toBeUndefined();
    expect(second.body.items).toHaveLength(1);
    const url = new URL(second.body.items[0].url);
    expect(url.pathname).toMatch(/\/v1\/media\/[0-9a-f-]+\/wm1$/);
    expect((await (await getApp()).inject({ method: "GET", url: url.pathname + url.search, headers: { range: "bytes=0-99" } })).statusCode).toBeLessThan(400);

    // الملف: H.264 بدقة حتى 720 مع الصوت، والمدة نفسها تقريباً
    const [m] = await db.select().from(schema.media).where(eq(schema.media.id, vid.id));
    const pr = await ffprobe(abs(m.variants!.wm1));
    const st = pr.streams as Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>;
    const v = st.find((s) => s.codec_type === "video")!;
    expect(v.codec_name).toBe("h264");
    expect(Math.min(v.width!, v.height!)).toBeLessThanOrEqual(720);
    const src = await ffprobe(abs(m.variants!.mp4 ?? m.storageKey));
    expect(st.some((s) => s.codec_type === "audio")).toBe((src.streams as Array<{ codec_type: string }>).some((s) => s.codec_type === "audio"));
    expect(Math.abs(Number(pr.format.duration) - Number(src.format.duration))).toBeLessThan(0.5);

    // روابط العرض لا تكشف نسخة العلامة
    const view = (await api("GET", `/posts/${post.id}`, { token: b.token })).body.post;
    expect(Object.keys(view.media[0].urls)).not.toContain("wm1");

    // صاحب المنشور: الأصل بلا علامة
    const own = await api("POST", `/posts/${post.id}/download`, { token: a.token });
    expect(own.body.watermark).toBe(false);
    expect(new URL(own.body.items[0].url).pathname).not.toMatch(/wm1$/);

    // مشترك في باقة فيها «التنزيل بلا علامة»: الأصل فوراً
    await sub(c.id);
    const perks = await api("GET", "/me/video-perks", { token: c.token });
    expect(perks.body).toEqual({ video4k: true, noWatermark: true });
    const clean = await api("POST", `/posts/${post.id}/download`, { token: c.token });
    expect(clean.body.watermark).toBe(false);
    expect(new URL(clean.body.items[0].url).pathname).not.toMatch(/wm1$/);
  }, 120_000);

  it("المدير العام يملك كل مزايا الاشتراك دون باقة، وغيره لا", async () => {
    const o = await makeUser(), u = await makeUser();
    await db.update(schema.users).set({ adminRole: "super_admin" }).where(eq(schema.users.id, o.id));
    expect((await api("GET", "/me/video-perks", { token: o.token })).body).toEqual({ video4k: true, noWatermark: true });
    expect((await api("GET", "/me/video-perks", { token: u.token })).body).toEqual({ video4k: false, noWatermark: false });
    // الإحصائيات المتقدمة (ميزة باقة) متاحة للمالك
    expect((await api("GET", "/me/analytics", { token: o.token })).status).toBe(200);
    expect((await api("GET", "/me/analytics", { token: u.token })).status).toBe(403);
  });

  it("الباقات المدفوعة الموجودة تحصل على الميزتين مرة واحدة، وقرار المدير بعدها يبقى", async () => {
    await seedPlans();
    const [plus] = await db.select().from(schema.subscriptionPlans).where(eq(schema.subscriptionPlans.key, "plus"));
    expect(plus.benefits).toMatchObject({ video4k: true, noWatermark: true });
    await db.update(schema.subscriptionPlans).set({ benefits: { ...plus.benefits, noWatermark: false } }).where(eq(schema.subscriptionPlans.key, "plus"));
    await seedPlans();
    const [again] = await db.select().from(schema.subscriptionPlans).where(eq(schema.subscriptionPlans.key, "plus"));
    expect(again.benefits?.noWatermark).toBe(false);
    const [free] = await db.select().from(schema.subscriptionPlans).where(eq(schema.subscriptionPlans.key, "free"));
    expect(free.benefits?.noWatermark).toBeUndefined();
    await db.update(schema.subscriptionPlans).set({ benefits: plus.benefits }).where(eq(schema.subscriptionPlans.key, "plus"));
    invalidatePlans();
  });

  it("مرشّح العلامة: موضع واحد للمقطع القصير، وانتقال بتلاشٍ في منتصف المقطع الأطول", () => {
    expect(watermarkFilter(720, 1280, 3)).not.toContain("split");
    const f = watermarkFilter(720, 1280, 20);
    expect(f).toContain("fade=t=out:st=9.50");
    expect(f).toContain("fade=t=in:st=10.00");
    expect(f).toContain("scale=216:-1");
  });
});
