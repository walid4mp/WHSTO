import { describe, expect, it } from "vitest";
import { api, makeUser, pngBuffer, readyMedia } from "./helpers.js";

/** منشور صورة جاهز لصاحبه */
async function photoPost(token: string, extra: Record<string, unknown> = {}) {
  const m = await readyMedia(token, await pngBuffer(), "p.png");
  const r = await api("POST", "/posts", { token, body: { type: "photo", body: "صورة للمشاركة #share", mediaIds: [m.id], ...extra } });
  expect(r.status).toBe(200);
  return r.body.post as { id: string };
}
const messagesOf = async (token: string, conversationId: string) => (await api("GET", `/conversations/${conversationId}/messages`, { token })).body.items as Array<Record<string, any>>;
const postRow = async (token: string, id: string) => (await api("GET", `/posts/${id}`, { token })).body.post as Record<string, any>;

describe("مشاركة المنشورات في المحادثات", () => {
  it("إرسال منشور لصديق كمعاينة، مع تعليق، دون تكرار عند إعادة المحاولة", async () => {
    const a = await makeUser(), b = await makeUser();
    const p = await photoPost(a.token);
    const before = (await postRow(a.token, p.id)).counts.shares;
    const r = await api("POST", `/posts/${p.id}/send`, { token: a.token, body: { userIds: [b.id], body: "شاهد هذا", clientKey: "share-key-01" } });
    expect(r.status).toBe(200);
    expect(r.body.sent).toBe(1);
    const conv = r.body.results[0].conversationId as string;
    const items = await messagesOf(b.token, conv);
    const m = items.find((x) => x.kind === "post_share")!;
    expect(m.body).toBe("شاهد هذا");
    expect(m.post.id).toBe(p.id);
    expect(m.post.unavailable).toBe(false);
    expect(m.post.author.id).toBe(a.id);
    expect(m.post.media[0].urls).toBeTruthy();
    expect((await postRow(a.token, p.id)).counts.shares).toBe(before + 1);
    // إعادة المحاولة بالمفتاح نفسه: لا رسالة ثانية ولا مشاركة إضافية
    const again = await api("POST", `/posts/${p.id}/send`, { token: a.token, body: { userIds: [b.id], body: "شاهد هذا", clientKey: "share-key-01" } });
    expect(again.body.sent).toBe(1);
    expect((await messagesOf(b.token, conv)).filter((x) => x.kind === "post_share")).toHaveLength(1);
    expect((await postRow(a.token, p.id)).counts.shares).toBe(before + 1);
  });

  it("إلى مجموعة وأكثر من شخص، ونتيجة مستقلة لكل مستلم (الحظر يُحترم)", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser(), d = await makeUser();
    // إضافة شخص إلى مجموعة تتطلب أن يتابع المنشئ (قاعدة المجموعات الحالية)
    for (const u of [b, c]) expect((await api("POST", `/users/${a.id}/follow`, { token: u.token })).status).toBe(200);
    const g = await api("POST", "/conversations", { token: a.token, body: { type: "group", title: "مجموعة", userIds: [b.id, c.id] } });
    expect(g.status).toBe(200);
    const gid = g.body.conversation.id as string;
    expect((await api("POST", `/users/${a.id}/block`, { token: d.token })).status).toBe(200);
    const p = await photoPost(a.token);
    const r = await api("POST", `/posts/${p.id}/send`, { token: a.token, body: { userIds: [b.id, d.id], conversationIds: [gid] } });
    expect(r.status).toBe(200);
    expect(r.body.sent).toBe(2);
    expect(r.body.results.find((x: any) => x.userId === d.id).ok).toBe(false);
    const inGroup = await messagesOf(c.token, gid);
    expect(inGroup.find((x) => x.kind === "post_share")?.post.id).toBe(p.id);
  });

  it("الخصوصية: من لا يحق له رؤية المنشور يرى «غير متاح» فقط", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    expect((await api("POST", `/users/${a.id}/follow`, { token: b.token })).status).toBe(200);
    const p = await photoPost(a.token, { visibility: "followers", body: "للمتابعين فقط" });
    // غير المتابع لا يستطيع مشاركة ما لا يراه
    expect((await api("POST", `/posts/${p.id}/send`, { token: c.token, body: { userIds: [b.id] } })).status).toBe(404);
    // المتابع يشاركه مع غير متابع: تصل الرسالة لكن دون محتوى المنشور
    const r = await api("POST", `/posts/${p.id}/send`, { token: b.token, body: { userIds: [c.id] } });
    expect(r.body.sent).toBe(1);
    const conv = r.body.results[0].conversationId;
    const seenByC = (await messagesOf(c.token, conv)).find((x) => x.kind === "post_share")!;
    expect(seenByC.post).toEqual({ id: p.id, unavailable: true });
    const seenByB = (await messagesOf(b.token, conv)).find((x) => x.kind === "post_share")!;
    expect(seenByB.post.body).toBe("للمتابعين فقط");
    // بعد حذف المنشور يصبح غير متاح للجميع
    expect((await api("DELETE", `/posts/${p.id}`, { token: a.token })).status).toBe(200);
    expect((await messagesOf(b.token, conv)).find((x) => x.kind === "post_share")!.post.unavailable).toBe(true);
  });

  it("مشاركة إعادة نشر ترسل الأصل، وإعادة التوجيه تحتفظ بالمنشور", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const p = await photoPost(a.token);
    const rp = await api("POST", `/posts/${p.id}/repost`, { token: b.token });
    expect(rp.status).toBe(200);
    const r = await api("POST", `/posts/${rp.body.id}/send`, { token: b.token, body: { userIds: [c.id] } });
    const conv = r.body.results[0].conversationId;
    const msg = (await messagesOf(c.token, conv)).find((x) => x.kind === "post_share")!;
    expect(msg.post.id).toBe(p.id);
    const other = await api("POST", "/conversations", { token: c.token, body: { type: "direct", userIds: [a.id] } });
    expect(other.status).toBe(200);
    const otherId = other.body.conversation.id as string;
    const fw = await api("POST", `/messages/${msg.id}/forward`, { token: c.token, body: { conversationIds: [otherId] } });
    expect(fw.status).toBe(200);
    const fwd = (await messagesOf(a.token, otherId)).find((x) => x.kind === "post_share")!;
    expect(fwd.forwarded).toBe(true);
    expect(fwd.post.id).toBe(p.id);
  });
});

describe("التنزيل وإعادة النشر والتثبيت", () => {
  it("التنزيل يحترم إعداد صاحب المحتوى ولا يُحتسب مشاهدة", async () => {
    const a = await makeUser(), b = await makeUser();
    const locked = await photoPost(a.token, { allowDownload: false });
    const denied = await api("POST", `/posts/${locked.id}/download`, { token: b.token });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("download_not_allowed");
    expect((await api("POST", `/posts/${locked.id}/download`, { token: a.token })).status).toBe(200);
    const open = await photoPost(a.token);
    const views = (await postRow(a.token, open.id)).counts.views;
    const d = await api("POST", `/posts/${open.id}/download`, { token: b.token });
    expect(d.status).toBe(200);
    expect(d.body.items[0].url).toMatch(/\/media\//);
    expect(d.body.items[0].filename).toMatch(/^whsto-.+\.(webp|jpg|png)$/);
    expect((await postRow(a.token, open.id)).counts.views).toBe(views);
    // بعد منع التنزيل بالتعديل يُرفض
    await api("PATCH", `/posts/${open.id}`, { token: a.token, body: { allowDownload: false } });
    expect((await api("POST", `/posts/${open.id}/download`, { token: b.token })).status).toBe(403);
  });

  it("إعادة النشر في تبويب خاص، والأصل يُخفى عمّن فقد صلاحية رؤيته", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const p = await photoPost(a.token);
    expect((await api("POST", `/posts/${p.id}/repost`, { token: b.token })).status).toBe(200);
    const reposts = (await api("GET", `/users/${b.id}/posts?type=reposts`, { token: c.token })).body.items;
    expect(reposts).toHaveLength(1);
    expect(reposts[0].repostOf.id).toBe(p.id);
    expect((await api("GET", `/users/${b.id}/posts?type=text`, { token: c.token })).body.items).toHaveLength(0);
    // صاحب الأصل يحظر C: لم يعد يرى الأصل داخل إعادة نشر B
    expect((await api("POST", `/users/${c.id}/block`, { token: a.token })).status).toBe(200);
    const after = (await api("GET", `/users/${b.id}/posts?type=reposts`, { token: c.token })).body.items;
    expect(after[0].repostOf).toEqual({ unavailable: true });
    // والأصل يصبح للمتابعين فقط: غير المتابعين لا يرونه عبر إعادة النشر
    const d = await makeUser();
    await api("PATCH", `/posts/${p.id}`, { token: a.token, body: { visibility: "followers" } });
    expect((await api("GET", `/users/${b.id}/posts?type=reposts`, { token: d.token })).body.items[0].repostOf).toEqual({ unavailable: true });
  });

  it("تثبيت حتى 3 منشورات أعلى الملف الشخصي، لصاحبها فقط", async () => {
    const a = await makeUser(), b = await makeUser();
    const posts = [];
    for (let i = 0; i < 4; i++) posts.push((await api("POST", "/posts", { token: a.token, body: { type: "text", body: `منشور ${i}` } })).body.post);
    expect((await api("POST", `/posts/${posts[0].id}/pin`, { token: b.token })).status).toBe(404);
    for (const p of posts.slice(0, 3)) expect((await api("POST", `/posts/${p.id}/pin`, { token: a.token })).status).toBe(200);
    const over = await api("POST", `/posts/${posts[3].id}/pin`, { token: a.token });
    expect(over.status).toBe(400);
    expect(over.body.error.code).toBe("pin_limit");
    const prof = (await api("GET", `/users/${a.id}/posts`, { token: b.token })).body;
    expect(prof.pinned.map((x: any) => x.id).sort()).toEqual(posts.slice(0, 3).map((x: any) => x.id).sort());
    expect(prof.pinned.every((x: any) => x.pinned === true)).toBe(true);
    expect(prof.items.map((x: any) => x.id)).toEqual([posts[3].id]);
    expect((await api("DELETE", `/posts/${posts[0].id}/pin`, { token: a.token })).status).toBe(200);
    expect((await api("POST", `/posts/${posts[3].id}/pin`, { token: a.token })).status).toBe(200);
    const again = (await api("GET", `/users/${a.id}/posts`, { token: b.token })).body;
    expect(again.pinned).toHaveLength(3);
    expect(again.items.map((x: any) => x.id)).toEqual([posts[0].id]);
    // الصفحات التالية لا تعيد المثبتة
    expect((await api("GET", `/users/${a.id}/posts?type=reel`, { token: b.token })).body.pinned).toBeUndefined();
  });
});

describe("حالة المتابعة في المنشورات", () => {
  it("كل منشور يحمل حالة متابعة المشاهد لمؤلفه (للزر في الريلز)", async () => {
    const a = await makeUser(), b = await makeUser();
    const p = await photoPost(a.token);
    expect((await postRow(b.token, p.id)).viewer.follow).toBeNull();
    expect((await api("POST", `/users/${a.id}/follow`, { token: b.token })).body.status).toBe("accepted");
    expect((await postRow(b.token, p.id)).viewer.follow).toBe("accepted");
    // تظهر في الخلاصات أيضاً (لا في صفحة المنشور وحدها)
    const feed = await api("GET", `/users/${a.id}/posts`, { token: b.token });
    expect(feed.body.items.find((x: any) => x.id === p.id).viewer.follow).toBe("accepted");
    // المؤلف نفسه لا يتابع نفسه
    expect((await postRow(a.token, p.id)).viewer.follow).toBeNull();
    // إلغاء المتابعة يعيدها إلى لا شيء
    expect((await api("DELETE", `/users/${a.id}/follow`, { token: b.token })).status).toBe(200);
    expect((await postRow(b.token, p.id)).viewer.follow).toBeNull();
  });
});
