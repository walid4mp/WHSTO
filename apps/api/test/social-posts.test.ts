import { describe, it, expect } from "vitest";
import { api, makeUser, pngBuffer, readyMedia, fixture, upload, getApp, uniq } from "./helpers.js";

describe("الرسم الاجتماعي", () => {
  it("متابعة حساب عام وخاص مع طلبات المتابعة", async () => {
    const a = await makeUser(), b = await makeUser();
    expect((await api("POST", `/users/${b.id}/follow`, { token: a.token })).body.status).toBe("accepted");
    let pb = await api("GET", `/users/${b.username}`, { token: a.token });
    expect(pb.body.profile.following).toBe(true);
    expect(pb.body.profile.followerCount).toBe(1);
    await api("PATCH", "/me/profile", { token: b.token, body: { isPrivate: true } });
    const c = await makeUser();
    expect((await api("POST", `/users/${b.id}/follow`, { token: c.token })).body.status).toBe("pending");
    const reqs = await api("GET", "/me/follow-requests", { token: b.token });
    expect(reqs.body.items.map((x: any) => x.id)).toContain(c.id);
    await api("POST", `/me/follow-requests/${c.id}/accept`, { token: b.token });
    pb = await api("GET", `/users/${b.id}`, { token: c.token });
    expect(pb.body.profile.following).toBe(true);
    expect(pb.body.profile.followerCount).toBe(2);
  });

  it("طلبات الصداقة والقبول والحظر يزيل العلاقات", async () => {
    const a = await makeUser(), b = await makeUser();
    expect((await api("POST", `/friends/${b.id}/request`, { token: a.token })).body.status).toBe("request_sent");
    expect((await api("GET", "/friends/requests", { token: b.token })).body.incoming[0].id).toBe(a.id);
    expect((await api("POST", `/friends/${a.id}/accept`, { token: b.token })).body.status).toBe("friends");
    expect((await api("GET", "/friends", { token: a.token })).body.items.map((x: any) => x.id)).toContain(b.id);
    await api("POST", `/users/${a.id}/block`, { token: b.token });
    expect((await api("GET", "/friends", { token: a.token })).body.items).toHaveLength(0);
    expect((await api("GET", `/users/${b.id}`, { token: a.token })).status).toBe(404);
    expect((await api("POST", `/users/${b.id}/follow`, { token: a.token })).status).toBe(403);
  });

  it("البحث عن المستخدمين", async () => {
    const a = await makeUser();
    const r = await api("GET", `/search/users?q=${a.username}`);
    expect(r.body.items[0].id).toBe(a.id);
    // الشرطة السفلية تُبحث حرفياً (كانت تُحذف فلا يُعثر على qa_peer مثلاً)، و % لا يطابق الجميع
    const u = await makeUser({ username: `qa_${uniq()}` });
    const part = u.username.slice(0, 6);
    const r2 = await api("GET", `/search/users?q=${encodeURIComponent(part)}`);
    expect(r2.body.items.some((x: { id: string }) => x.id === u.id)).toBe(true);
    const r3 = await api("GET", `/search/users?q=${encodeURIComponent("%")}`);
    expect(r3.body.items).toHaveLength(0);
  });
});

describe("الوسائط", () => {
  it("رفع صورة يُنشئ نسخاً بصيغة webp", async () => {
    const a = await makeUser();
    const m = await readyMedia(a.token, await pngBuffer(800, 600), "x.png");
    expect(m.status).toBe("ready");
    expect(Object.keys(m.urls).sort()).toEqual(["lg", "md", "sm"]);
    expect(m.width).toBe(800);
    const app = await getApp();
    const f = await app.inject({ method: "GET", url: `/v1/media/${m.id}/sm` });
    expect(f.statusCode).toBe(200);
    expect(f.headers["content-type"]).toBe("image/webp");
  });

  it("رفع فيديو يُحوَّل إلى H.264 مع صورة مصغرة ويدعم Range", async () => {
    const a = await makeUser();
    const m = await readyMedia(a.token, fixture("clip.mp4"), "clip.mp4");
    expect(m.status).toBe("ready");
    expect(m.durationMs).toBeGreaterThan(1500);
    expect(m.urls.mp4).toBeDefined();
    expect(m.urls.poster).toBeDefined();
    const app = await getApp();
    const r = await app.inject({ method: "GET", url: `/v1/media/${m.id}/mp4`, headers: { range: "bytes=0-99" } });
    expect(r.statusCode).toBe(206);
    expect(r.rawPayload.length).toBe(100);
  });

  it("يرفض الملفات المتنكرة (نص بامتداد صورة)", async () => {
    const a = await makeUser();
    const r = await upload(a.token, Buffer.from("<script>alert(1)</script>".repeat(5)), "evil.png");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("unsupported_file_type");
  });

  it("الوسائط الخاصة تتطلب توقيعاً صالحاً", async () => {
    const a = await makeUser();
    const m = await readyMedia(a.token, await pngBuffer(), "p.png", "?purpose=verification");
    const app = await getApp();
    expect((await app.inject({ method: "GET", url: `/v1/media/${m.id}/sm` })).statusCode).toBe(403);
    const signed = new URL(m.urls.sm);
    expect((await app.inject({ method: "GET", url: signed.pathname + signed.search })).statusCode).toBe(200);
  });
});

describe("المنشورات والخلاصة", () => {
  it("منشور نصي مع وسوم وإشارات، وإعجاب وتعليق ورد", async () => {
    const a = await makeUser(), b = await makeUser();
    const p = await api("POST", "/posts", { token: a.token, body: { type: "text", body: `مرحباً #WHSTO_Launch @${b.username}` } });
    expect(p.status).toBe(200);
    const id = p.body.post.id;
    const notifs = await api("GET", "/notifications", { token: b.token });
    expect(notifs.body.items.some((n: any) => n.type === "mention")).toBe(true);
    await api("POST", `/posts/${id}/react`, { token: b.token, body: { type: "love" } });
    await api("POST", `/posts/${id}/react`, { token: b.token, body: { type: "fire" } }); // تغيير التفاعل لا يكرر العد
    const c = await api("POST", `/posts/${id}/comments`, { token: b.token, body: { body: "رائع!" } });
    await api("POST", `/posts/${id}/comments`, { token: a.token, body: { body: "شكراً", parentId: c.body.comment.id } });
    const got = await api("GET", `/posts/${id}`, { token: b.token });
    expect(got.body.post.counts.likes).toBe(1);
    expect(got.body.post.counts.comments).toBe(2);
    expect(got.body.post.viewer.reaction).toBe("fire");
    const top = await api("GET", `/posts/${id}/comments`);
    expect(top.body.items).toHaveLength(1);
    expect(top.body.items[0].replyCount).toBe(1);
    const tag = await api("GET", "/hashtags/whsto_launch/posts");
    expect(tag.body.items.map((x: any) => x.id)).toContain(id);
  });

  it("الخصوصية: منشورات المتابعين فقط لا تظهر لغير المتابعين", async () => {
    const a = await makeUser(), b = await makeUser();
    const p = await api("POST", "/posts", { token: a.token, body: { type: "text", body: "للمتابعين", visibility: "followers" } });
    expect((await api("GET", `/posts/${p.body.post.id}`, { token: b.token })).status).toBe(404);
    await api("POST", `/users/${a.id}/follow`, { token: b.token });
    expect((await api("GET", `/posts/${p.body.post.id}`, { token: b.token })).status).toBe(200);
    const feed = await api("GET", "/feed/following", { token: b.token });
    expect(feed.body.items.map((x: any) => x.id)).toContain(p.body.post.id);
  });

  it("استطلاع: تصويت واحد فقط", async () => {
    const a = await makeUser(), b = await makeUser();
    const p = await api("POST", "/posts", { token: a.token, body: { type: "poll", body: "", poll: { question: "أي لون؟", options: ["بنفسجي", "أزرق"] } } });
    const opt = p.body.post.poll.options[0].id;
    const v = await api("POST", `/posts/${p.body.post.id}/poll/vote`, { token: b.token, body: { optionIds: [opt] } });
    expect(v.body.poll.options[0].votes).toBe(1);
    expect((await api("POST", `/posts/${p.body.post.id}/poll/vote`, { token: b.token, body: { optionIds: [opt] } })).status).toBe(400);
  });

  it("Reel: نشر فيديو، مشاهدات فريدة، تحليلات حقيقية، وخلاصة Reels", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const m = await readyMedia(a.token, fixture("clip.mp4"), "r.mp4");
    const p = await api("POST", "/posts", { token: a.token, body: { type: "reel", body: "أول Reel #test", mediaIds: [m.id] } });
    expect(p.status).toBe(200);
    const id = p.body.post.id;
    await api("POST", `/posts/${id}/view`, { token: b.token, body: { watchMs: 2000, completed: true } });
    await api("POST", `/posts/${id}/view`, { token: b.token, body: { watchMs: 1000 } }); // نفس المستخدم: لا مشاهدة جديدة
    await api("POST", `/posts/${id}/view`, { token: c.token, body: { watchMs: 600 } });
    const an = await api("GET", `/posts/${id}/analytics`, { token: a.token });
    expect(an.body.counts.views).toBe(2);
    expect(an.body.uniqueViewers).toBe(2);
    expect(an.body.completionRate).toBe(0.5);
    expect((await api("GET", `/posts/${id}/analytics`, { token: b.token })).status).toBe(404);
    const reels = await api("GET", "/feed/reels");
    expect(reels.body.items.some((x: any) => x.id === id)).toBe(true);
  });

  it("الحفظ في مجموعات وإعادة النشر والجدولة", async () => {
    const a = await makeUser(), b = await makeUser();
    const p = await api("POST", "/posts", { token: a.token, body: { type: "text", body: "احفظني" } });
    const col = await api("POST", "/me/collections", { token: b.token, body: { name: "مفضلة" } });
    await api("POST", `/posts/${p.body.post.id}/bookmark`, { token: b.token, body: { collectionId: col.body.collection.id } });
    const bm = await api("GET", `/me/bookmarks?collectionId=${col.body.collection.id}`, { token: b.token });
    expect(bm.body.items[0].id).toBe(p.body.post.id);
    const rp = await api("POST", `/posts/${p.body.post.id}/repost`, { token: b.token });
    expect(rp.status).toBe(200);
    expect((await api("GET", `/posts/${p.body.post.id}`)).body.post.counts.reposts).toBe(1);
    const sch = await api("POST", "/posts", { token: a.token, body: { type: "text", body: "لاحقاً", status: "scheduled", scheduledAt: new Date(Date.now() + 3600_000).toISOString() } });
    expect(sch.body.post.status).toBe("scheduled");
    expect((await api("GET", `/posts/${sch.body.post.id}`, { token: b.token })).status).toBe(404);
    expect((await api("GET", "/me/drafts", { token: a.token })).body.items).toHaveLength(1);
  });

  it("غير المؤكَّد لا يستطيع النشر", async () => {
    const r = await api("POST", "/auth/register", { body: { email: `nv${Date.now()}@whsto.test`, password: "Passw0rd!x", username: `nv${Date.now()}`.slice(0, 30), displayName: "NV", birthDate: "1990-01-01", acceptTerms: true } });
    const p = await api("POST", "/posts", { token: r.body.accessToken, body: { type: "text", body: "x" } });
    expect(p.status).toBe(403);
    expect(p.body.error.code).toBe("contact_not_verified");
  });
});

describe("خلاصة الاستكشاف", () => {
  it("تعمل بدون اهتمامات ومع اهتمامات وتشرح سبب الظهور", async () => {
    const author = await makeUser();
    const tag = `tag${Date.now().toString(36)}`;
    const p = await api("POST", "/posts", { token: author.token, body: { type: "text", body: `منشور عن #${tag}` } });
    expect(p.status).toBe(200);
    const viewer = await makeUser();
    // بدون اهتمامات (مصفوفة فارغة)
    const a = await api("GET", "/feed/discover", { token: viewer.token });
    expect(a.status).toBe(200);
    // مع عدة اهتمامات — كانت تفشل سابقاً بسبب تفكيك المصفوفة إلى معاملات متعددة
    const s = await api("PATCH", "/me/settings", { token: viewer.token, body: { interests: [tag, "other"] } });
    expect(s.status).toBe(200);
    const b = await api("GET", "/feed/discover", { token: viewer.token });
    expect(b.status).toBe(200);
    const mine = b.body.items.find((x: { id: string }) => x.id === p.body.post.id);
    expect(mine?.reason).toBe("matches_your_interests");
    // زائر غير مسجل
    expect((await api("GET", "/feed/discover")).status).toBe(200);
  });
});
