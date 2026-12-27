import { describe, expect, it } from "vitest";
import { api, makeUser } from "./helpers.js";
import { withPreview } from "../src/lib/push.js";

type Item = { id: string; type: string; readAt: string | null; actor: { id: string } | null; target: { text?: string | null; gone?: boolean } | null; data: Record<string, unknown> };

describe("الإشعارات: التبويبات، العدادات، المعاينة، القراءة", () => {
  it("كل تبويب يعرض أنواعه فقط، والعدادات لكل تبويب، ومعاينة المنشور، وقراءة إشعار واحد ثم الكل", async () => {
    const owner = await makeUser(), fan = await makeUser();
    const post = await api("POST", "/posts", { token: owner.token, body: { type: "text", body: "منشور للتجربة مع نص طويل نسبياً" } });
    const pid = post.body.post.id;
    await api("POST", `/users/${owner.id}/follow`, { token: fan.token });
    await api("POST", `/posts/${pid}/react`, { token: fan.token, body: { type: "like" } });
    await api("POST", `/posts/${pid}/react`, { token: fan.token, body: { type: "love" } }); // تغيير التفاعل لا يكرر الإشعار
    await api("POST", `/posts/${pid}/comments`, { token: fan.token, body: { body: "تعليق جميل" } });

    const all = (await api("GET", "/notifications", { token: owner.token })).body.items as Item[];
    expect(all.map((n) => n.type).sort()).toEqual(["comment", "follow", "like"]);
    const like = all.find((n) => n.type === "like")!;
    expect(like.actor?.id).toBe(fan.id);
    expect(like.target?.text).toContain("منشور للتجربة");
    expect(all.find((n) => n.type === "comment")!.data.preview).toBe("تعليق جميل");

    const follows = (await api("GET", "/notifications?tab=follows", { token: owner.token })).body.items as Item[];
    expect(follows.map((n) => n.type)).toEqual(["follow"]);
    const inter = (await api("GET", "/notifications?tab=interactions", { token: owner.token })).body.items as Item[];
    expect(inter.map((n) => n.type).sort()).toEqual(["comment", "like"]);
    expect((await api("GET", "/notifications?tab=messages", { token: owner.token })).body.items).toHaveLength(0);
    expect((await api("GET", "/notifications?tab=bogus", { token: owner.token })).status).toBe(400);

    const s = (await api("GET", "/notifications/summary", { token: owner.token })).body;
    expect(s).toEqual({ total: 3, tabs: { follows: 1, interactions: 2, messages: 0, suggestions: 0 } });

    const r1 = await api("POST", "/notifications/read", { token: owner.token, body: { ids: [like.id] } });
    expect(r1.body.count).toBe(2);
    // لا يمكن تعليم إشعار مستخدم آخر كمقروء
    await api("POST", "/notifications/read", { token: fan.token, body: { ids: [all[0].id] } });
    expect((await api("GET", "/notifications/summary", { token: owner.token })).body.total).toBe(2);
    await api("POST", "/notifications/read", { token: owner.token, body: {} });
    expect((await api("GET", "/notifications/summary", { token: owner.token })).body.total).toBe(0);

    // حذف المنشور: الإشعار يبقى لكن بلا محتوى المنشور
    await api("DELETE", `/posts/${pid}`, { token: owner.token });
    const after = (await api("GET", "/notifications?tab=interactions", { token: owner.token })).body.items as Item[];
    expect(after.every((n) => n.target?.gone === true || n.target?.text === undefined)).toBe(true);
  });

  it("رسالة جديدة تظهر في تبويب الرسائل مع المعاينة، والمحادثة المقفلة لا تكشف النص", async () => {
    const a = await makeUser(), b = await makeUser();
    await api("POST", `/users/${b.id}/follow`, { token: a.token });
    await api("POST", `/users/${a.id}/follow`, { token: b.token });
    const conv = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
    const m = await api("POST", `/conversations/${conv.body.conversation.id}/messages`, { token: a.token, body: { body: "مرحبا يا صديقي", clientId: crypto.randomUUID() } });
    expect(m.status).toBe(200);
    const msgs = (await api("GET", "/notifications?tab=messages", { token: b.token })).body.items as Item[];
    // قد لا يُنشأ إشعار إن كان المستلم يشاهد التطبيق؛ في الاختبار لا اتصال له، فيُنشأ
    expect(msgs).toHaveLength(1);
    expect(msgs[0].data).toMatchObject({ preview: "مرحبا يا صديقي", textPreview: true });
  });

  it("معاينة إشعار الهاتف: نص الرسالة العادية فقط وحين يسمح المستخدم", () => {
    const base = { title: "WHSTO", body: "سارة أرسل لك رسالة" };
    expect(withPreview(base, "message", { preview: "أهلاً", textPreview: true }, "سارة", true)).toEqual({ title: "سارة", body: "أهلاً" });
    expect(withPreview(base, "message", { preview: "أهلاً", textPreview: true }, "سارة", false)).toEqual(base);
    expect(withPreview(base, "message", { preview: "locked" }, "سارة", true)).toEqual(base);
    expect(withPreview(base, "message", { preview: "image" }, "سارة", true)).toEqual(base);
    expect(withPreview({ title: "WHSTO", body: "سارة علّق" }, "comment", { preview: "رائع", commentId: "x" }, "سارة", true).body).toBe("سارة علّق: رائع");
  });
});
