import { describe, it, expect } from "vitest";
import { api, makeUser, uniq } from "./helpers.js";

describe("المجتمعات والغرف", () => {
  it("أسماء الأدوار والقنوات الافتراضية بلغة منشئ المجتمع", async () => {
    const u = await makeUser();
    expect((await api("PATCH", "/me/profile", { token: u.token, body: { locale: "fr" } })).status).toBe(200);
    const slug = `f-${uniq()}`.toLowerCase().slice(0, 40);
    expect((await api("POST", "/communities", { token: u.token, body: { name: "Club", slug, template: "study" } })).status).toBe(200);
    const v = await api("GET", `/communities/${slug}`, { token: u.token });
    expect(v.body.channels.map((x: any) => x.name)).toEqual(["annonces", "général", "Salon", "Salle d'étude"]);
    expect(v.body.channels.map((x: any) => x.category)).toEqual(["Infos", "Texte", "Vocal", "Vocal"]);
    expect(v.body.roles.map((r: any) => r.name)).toEqual(["Modérateur", "Membre"]);
  });
  it("إنشاء مجتمع بقوالب، انضمام، رسائل قناة، صلاحيات، دعوات، حظر", async () => {
    const owner = await makeUser(), a = await makeUser(), b = await makeUser();
    const slug = `c-${uniq()}`.toLowerCase().slice(0, 40);
    const c = await api("POST", "/communities", { token: owner.token, body: { name: "مجتمع الألعاب", slug, template: "gaming" } });
    expect(c.status).toBe(200);
    const cid = c.body.community.id;
    expect((await api("POST", "/communities", { token: a.token, body: { name: "x2", slug } })).status).toBe(409);
    const view = await api("GET", `/communities/${slug}`, { token: owner.token });
    expect(view.body.channels.map((x: any) => x.type)).toEqual(expect.arrayContaining(["announcement", "text", "voice", "video"]));
    const general = view.body.channels.find((x: any) => x.type === "text");
    // الأسماء الافتراضية بلغة المنشئ (العربية افتراضياً)
    expect(view.body.channels.map((x: any) => x.name)).toEqual(["الإعلانات", "عام", "الاستراحة", "غرفة الألعاب"]);
    expect(view.body.roles.map((r: any) => r.name)).toEqual(["مشرف", "عضو"]);
    const ann = view.body.channels.find((x: any) => x.type === "announcement");
    // غير العضو لا يرى الرسائل
    expect((await api("GET", `/channels/${general.id}/messages`, { token: a.token })).status).toBe(403);
    expect((await api("POST", `/communities/${cid}/join`, { token: a.token })).body.status).toBe("member");
    const m = await api("POST", `/channels/${general.id}/messages`, { token: a.token, body: { body: "السلام عليكم" } });
    expect(m.status).toBe(200);
    expect((await api("GET", `/channels/${general.id}/messages`, { token: owner.token })).body.items[0].body).toBe("السلام عليكم");
    // العضو العادي لا ينشر في قناة الإعلانات ولا يدير القنوات
    expect((await api("POST", `/channels/${ann.id}/messages`, { token: a.token, body: { body: "x" } })).status).toBe(403);
    expect((await api("POST", `/communities/${cid}/channels`, { token: a.token, body: { name: "x", type: "text" } })).status).toBe(403);
    // العضو لا يحذف رسالة غيره؛ المالك يستطيع
    const om = await api("POST", `/channels/${general.id}/messages`, { token: owner.token, body: { body: "رسالة المالك" } });
    expect((await api("DELETE", `/channel-messages/${om.body.message.id}`, { token: a.token })).status).toBe(403);
    expect((await api("DELETE", `/channel-messages/${m.body.message.id}`, { token: owner.token })).status).toBe(200);
    // دعوة لمجتمع خاص
    await api("PATCH", `/communities/${cid}`, { token: owner.token, body: { isPrivate: true } });
    expect((await api("POST", `/communities/${cid}/join`, { token: b.token })).body.status).toBe("pending");
    const inv = await api("POST", `/communities/${cid}/invites`, { token: owner.token, body: { maxUses: 1 } });
    expect((await api("POST", `/invites/${inv.body.invite.code}/accept`, { token: b.token })).status).toBe(200);
    expect((await api("GET", `/communities/${cid}`, { token: owner.token })).body.community.memberCount).toBe(3);
    // الدعوة استُهلكت
    const c2 = await makeUser();
    expect((await api("POST", `/invites/${inv.body.invite.code}/accept`, { token: c2.token })).status).toBe(404);
    // حظر ثم منع الانضمام
    expect((await api("POST", `/communities/${cid}/members/${a.id}/ban`, { token: b.token })).status).toBe(403);
    expect((await api("POST", `/communities/${cid}/members/${a.id}/ban`, { token: owner.token })).status).toBe(200);
    expect((await api("POST", `/communities/${cid}/join`, { token: a.token })).status).toBe(403);
    expect((await api("GET", `/communities/${cid}`, { token: owner.token })).body.community.memberCount).toBe(2);
    // دور مخصص يمنح إدارة القنوات
    const role = await api("POST", `/communities/${cid}/roles`, { token: owner.token, body: { name: "Builders", permissions: ["manage_channels", "send_messages"] } });
    await api("POST", `/communities/${cid}/members/${b.id}/set_role`, { token: owner.token, body: { roleId: role.body.role.id } });
    expect((await api("POST", `/communities/${cid}/channels`, { token: b.token, body: { name: "study", type: "video", purpose: "study" } })).status).toBe(200);
    // المالك لا يمكن استهدافه
    expect((await api("POST", `/communities/${cid}/members/${owner.id}/kick`, { token: owner.token })).status).toBe(403);
  });

  it("الغرف الصوتية تتطلب LiveKit مهيأ وتحترم العضوية", async () => {
    const owner = await makeUser(), out = await makeUser();
    const c = await api("POST", "/communities", { token: owner.token, body: { name: "Study", slug: `s-${uniq()}`.toLowerCase().slice(0, 40), template: "study" } });
    const view = await api("GET", `/communities/${c.body.community.id}`, { token: owner.token });
    const voice = view.body.channels.find((x: any) => x.type === "voice");
    expect((await api("POST", `/channels/${voice.id}/voice/join`, { token: out.token })).status).toBe(403);
    const j = await api("POST", `/channels/${voice.id}/voice/join`, { token: owner.token });
    expect(j.status).toBe(200);
    expect(j.body.rtc.token).toBeTruthy();
    expect(j.body.canScreenShare).toBe(true);
    expect((await api("POST", `/channels/${voice.id}/voice/state`, { token: owner.token, body: { screen: true } })).status).toBe(200);
    expect((await api("POST", `/channels/${voice.id}/voice/leave`, { token: owner.token })).status).toBe(200);
  });

  it("الفعاليات و RSVP", async () => {
    const owner = await makeUser(), a = await makeUser();
    const c = await api("POST", "/communities", { token: owner.token, body: { name: "Ev", slug: `e-${uniq()}`.toLowerCase().slice(0, 40) } });
    const cid = c.body.community.id;
    await api("POST", `/communities/${cid}/join`, { token: a.token });
    const e = await api("POST", "/events", { token: owner.token, body: { communityId: cid, title: "لقاء أسبوعي", startsAt: new Date(Date.now() + 86400_000).toISOString() } });
    expect(e.status).toBe(200);
    expect((await api("POST", "/events", { token: a.token, body: { communityId: cid, title: "xx", startsAt: new Date(Date.now() + 86400_000).toISOString() } })).status).toBe(403);
    expect((await api("POST", `/events/${e.body.event.id}/rsvp`, { token: a.token, body: { status: "going" } })).status).toBe(200);
    const list = await api("GET", "/events", { token: a.token });
    expect(list.body.items.find((x: any) => x.id === e.body.event.id).going).toBe(1);
  });
});

describe("الذكاء الاصطناعي", () => {
  it("يعرض الحالة بصدق ويرفض الطلب دون مفتاح مزود", async () => {
    const u = await makeUser();
    const s = await api("GET", "/ai/status", { token: u.token });
    expect(s.status).toBe(200);
    expect(s.body.configured).toBe(false);
    expect(s.body.unavailable.imageGeneration).toBe("requires_image_provider");
    const r = await api("POST", "/ai/caption", { token: u.token, body: { description: "صورة غروب على البحر" } });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("ai_not_configured");
  });
});
