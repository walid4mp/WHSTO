import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import { AccessToken } from "livekit-server-sdk";
import { api, makeUser, getApp } from "./helpers.js";
import { db, schema } from "../src/db/index.js";
import { applyTx } from "../src/lib/wallet.js";
import { eq } from "drizzle-orm";

/** صلاحيات LiveKit المكتوبة داخل الرمز (JWT) */
const grants = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).video as { room: string; canPublish: boolean; canPublishSources?: string[]; canPublishData: boolean; canSubscribe: boolean };
const room = (token: string, body: Record<string, unknown> = {}) => api("POST", "/rooms", { token, body: { title: "غرفة اختبار", ...body } });

async function signedWebhook(body: unknown) {
  const raw = JSON.stringify(body);
  const at = new AccessToken("testkey", "testsecret-testsecret-testsecret-01");
  at.sha256 = crypto.createHash("sha256").update(raw).digest("base64");
  const a = await getApp();
  return a.inject({ method: "POST", url: "/v1/rtc/webhook", headers: { "content-type": "application/webhook+json", authorization: await at.toJwt() }, payload: raw });
}

describe("الغرف الصوتية", () => {
  it("المضيف على المقعد 0 بميكروفون فقط، والمستمع بلا نشر، وغرفة مفتوحة واحدة لكل مضيف", async () => {
    const a = await makeUser(), b = await makeUser();
    const c = await room(a.token, { topic: "نقاش", seatCount: 6 });
    expect(c.status).toBe(200);
    const id = c.body.room.id;
    expect(c.body.room.roomName).toBeUndefined();
    expect((await room(a.token)).body.error.code).toBe("room_already_open");

    const ja = await api("POST", `/rooms/${id}/join`, { token: a.token });
    expect(ja.status).toBe(200);
    expect(ja.body.me).toMatchObject({ role: "host", seat: 0, present: true, canModerate: true });
    const ga = grants(ja.body.rtc.token);
    expect(ga.canPublish).toBe(true);
    expect(ga.canPublishSources).toEqual(["microphone"]);
    expect(ga.canPublishData).toBe(false);

    const jb = await api("POST", `/rooms/${id}/join`, { token: b.token });
    expect(jb.body.me).toMatchObject({ role: "member", seat: null, present: true, canModerate: false });
    expect(grants(jb.body.rtc.token).canPublish).toBe(false);
    expect(jb.body.room.present).toBe(2);

    const list = await api("GET", "/rooms", { token: b.token });
    const item = list.body.items.find((x: { id: string }) => x.id === id);
    expect(item.present).toBe(2);
    expect(item.speakers.map((s: { id: string }) => s.id)).toEqual([a.id]);
  });

  it("رفع اليد ثم دعوة المشرف إلى المنصة، والكتم الإجباري يسحب صلاحية النشر", async () => {
    const a = await makeUser(), b = await makeUser();
    const id = (await room(a.token)).body.room.id;
    await api("POST", `/rooms/${id}/join`, { token: a.token });
    await api("POST", `/rooms/${id}/join`, { token: b.token });

    expect((await api("POST", `/rooms/${id}/seat`, { token: b.token, body: { action: "take" } })).body.error.code).toBe("seat_requires_approval");
    expect((await api("POST", `/rooms/${id}/hand`, { token: b.token, body: { raised: true } })).status).toBe(200);
    let d = await api("GET", `/rooms/${id}`, { token: a.token });
    expect(d.body.members.find((m: { id: string }) => m.id === b.id).handRaisedAt).toBeTruthy();

    expect((await api("POST", `/rooms/${id}/stage`, { token: b.token, body: { userId: a.id, action: "invite" } })).body.error.code).toBe("not_moderator");
    expect((await api("POST", `/rooms/${id}/stage`, { token: a.token, body: { userId: b.id, action: "invite" } })).status).toBe(200);
    d = await api("GET", `/rooms/${id}`, { token: b.token });
    expect(d.body.me).toMatchObject({ seat: 1, handRaised: false });
    let g = grants((await api("POST", `/rooms/${id}/join`, { token: b.token })).body.rtc.token);
    expect(g.canPublish).toBe(true);
    expect(g.canPublishSources).toEqual(["microphone"]);

    expect((await api("POST", `/rooms/${id}/mute`, { token: b.token, body: { userId: a.id, muted: true } })).body.error.code).toBe("not_moderator");
    expect((await api("POST", `/rooms/${id}/mute`, { token: a.token, body: { userId: b.id, muted: true } })).status).toBe(200);
    g = grants((await api("POST", `/rooms/${id}/join`, { token: b.token })).body.rtc.token);
    expect(g.canPublish).toBe(false);
    expect((await api("GET", `/rooms/${id}`, { token: b.token })).body.me.mutedByMod).toBe(true);
    await api("POST", `/rooms/${id}/mute`, { token: a.token, body: { userId: b.id, muted: false } });
    expect(grants((await api("POST", `/rooms/${id}/join`, { token: b.token })).body.rtc.token).canPublish).toBe(true);

    await api("POST", `/rooms/${id}/stage`, { token: a.token, body: { userId: b.id, action: "remove" } });
    expect((await api("GET", `/rooms/${id}`, { token: b.token })).body.me.seat).toBeNull();
  });

  it("الرتب: المشرف يكتم العضو ولا يكتم المضيف، وتعيين المشرفين للمضيف فقط", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const id = (await room(a.token)).body.room.id;
    for (const u of [a, b, c]) await api("POST", `/rooms/${id}/join`, { token: u.token });
    expect((await api("POST", `/rooms/${id}/role`, { token: b.token, body: { userId: c.id, role: "moderator" } })).body.error.code).toBe("host_only");
    expect((await api("POST", `/rooms/${id}/role`, { token: a.token, body: { userId: c.id, role: "moderator" } })).status).toBe(200);
    expect((await api("POST", `/rooms/${id}/mute`, { token: c.token, body: { userId: b.id, muted: true } })).status).toBe(200);
    expect((await api("POST", `/rooms/${id}/mute`, { token: c.token, body: { userId: a.id, muted: true } })).body.error.code).toBe("insufficient_rank");
    expect((await api("POST", `/rooms/${id}/kick`, { token: c.token, body: { userId: a.id } })).body.error.code).toBe("insufficient_rank");
    expect((await api("POST", `/rooms/${id}/close`, { token: c.token })).body.error.code).toBe("host_only");
    // المشرف يستطيع الجلوس على المنصة حتى في وضع الطلب، لكن ليس على مقعد المضيف
    expect((await api("POST", `/rooms/${id}/seat`, { token: c.token, body: { action: "take", seat: 0 } })).body.error.code).toBe("host_seat");
    expect((await api("POST", `/rooms/${id}/seat`, { token: c.token, body: { action: "take" } })).body.seat).toBe(1);
  });

  it("وضع المقاعد الحرة: الجلوس المباشر ومنع جلوس شخصين على المقعد نفسه", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const id = (await room(a.token, { seatMode: "free", seatCount: 3 })).body.room.id;
    for (const u of [a, b, c]) await api("POST", `/rooms/${id}/join`, { token: u.token });
    expect((await api("POST", `/rooms/${id}/seat`, { token: b.token, body: { action: "take", seat: 2 } })).body.seat).toBe(2);
    expect((await api("POST", `/rooms/${id}/seat`, { token: c.token, body: { action: "take", seat: 2 } })).body.error.code).toBe("seat_taken");
    expect((await api("POST", `/rooms/${id}/seat`, { token: c.token, body: { action: "take" } })).body.seat).toBe(1);
    const d = await makeUser();
    await api("POST", `/rooms/${id}/join`, { token: d.token });
    expect((await api("POST", `/rooms/${id}/seat`, { token: d.token, body: { action: "take" } })).body.error.code).toBe("room_full");
    // لا يمكن تقليص المقاعد تحت مقعد مشغول
    expect((await api("PATCH", `/rooms/${id}`, { token: a.token, body: { seatCount: 2 } })).body.error.code).toBe("seats_occupied");
    expect((await api("PATCH", `/rooms/${id}`, { token: b.token, body: { title: "x" } })).body.error.code).toBe("not_moderator");
  });

  it("الغرفة الخاصة: مخفية وممنوعة إلا بدعوة، والدعوة تصل كإشعار", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const id = (await room(a.token, { isPrivate: true })).body.room.id;
    await api("POST", `/rooms/${id}/join`, { token: a.token });
    expect((await api("GET", `/rooms/${id}`, { token: b.token })).status).toBe(404);
    expect((await api("GET", `/rooms/${id}`)).status).toBe(404);
    expect((await api("POST", `/rooms/${id}/join`, { token: b.token })).body.error.code).toBe("private_room");
    expect((await api("GET", "/rooms")).body.items.some((x: { id: string }) => x.id === id)).toBe(false);

    expect((await api("POST", `/rooms/${id}/invite`, { token: a.token, body: { userId: b.id } })).status).toBe(200);
    const n = await api("GET", "/notifications", { token: b.token });
    expect(n.body.items.some((x: { type: string; entityId: string }) => x.type === "room_invite" && x.entityId === id)).toBe(true);
    expect((await api("GET", "/rooms?scope=mine", { token: b.token })).body.items.some((x: { id: string }) => x.id === id)).toBe(true);
    expect((await api("POST", `/rooms/${id}/join`, { token: b.token })).status).toBe(200);
    // العضو العادي لا يدعو في الغرفة الخاصة
    expect((await api("POST", `/rooms/${id}/invite`, { token: b.token, body: { userId: c.id } })).body.error.code).toBe("not_moderator");
  });

  it("الطرد والحظر ورفع الحظر", async () => {
    const a = await makeUser(), b = await makeUser();
    const id = (await room(a.token)).body.room.id;
    await api("POST", `/rooms/${id}/join`, { token: a.token });
    await api("POST", `/rooms/${id}/join`, { token: b.token });
    expect((await api("POST", `/rooms/${id}/kick`, { token: a.token, body: { userId: b.id } })).status).toBe(200);
    expect((await api("GET", `/rooms/${id}`, { token: b.token })).body.me.present).toBe(false);
    expect((await api("POST", `/rooms/${id}/join`, { token: b.token })).status).toBe(200); // الطرد مؤقت
    await api("POST", `/rooms/${id}/kick`, { token: a.token, body: { userId: b.id, ban: true } });
    expect((await api("POST", `/rooms/${id}/join`, { token: b.token })).body.error.code).toBe("banned_from_room");
    expect((await api("GET", `/rooms/${id}`, { token: b.token })).body.error.code).toBe("banned_from_room");
    expect((await api("GET", "/rooms", { token: b.token })).body.items.some((x: { id: string }) => x.id === id)).toBe(false);
    expect((await api("GET", `/rooms/${id}/banned`, { token: a.token })).body.items.map((u: { id: string }) => u.id)).toEqual([b.id]);
    await api("POST", `/rooms/${id}/unban`, { token: a.token, body: { userId: b.id } });
    expect((await api("POST", `/rooms/${id}/join`, { token: b.token })).status).toBe(200);
  });

  it("تُغلق الغرفة عند خروج آخر شخص، وإغلاق المضيف يمنع الدخول", async () => {
    const a = await makeUser(), b = await makeUser();
    const id = (await room(a.token)).body.room.id;
    await api("POST", `/rooms/${id}/join`, { token: a.token });
    await api("POST", `/rooms/${id}/join`, { token: b.token });
    await api("POST", `/rooms/${id}/leave`, { token: a.token });
    expect((await api("GET", `/rooms/${id}`)).body.room.status).toBe("open");
    await api("POST", `/rooms/${id}/leave`, { token: b.token });
    const d = await api("GET", `/rooms/${id}`);
    expect(d.body.room).toMatchObject({ status: "closed", closedReason: "empty", peakListeners: 2, totalJoins: 2 });

    const id2 = (await room(a.token)).body.room.id;
    await api("POST", `/rooms/${id2}/join`, { token: a.token });
    expect((await api("POST", `/rooms/${id2}/close`, { token: a.token })).status).toBe(200);
    expect((await api("POST", `/rooms/${id2}/join`, { token: b.token })).body.error.code).toBe("room_closed");
  });

  it("لعبة داخل الغرفة: يتابعها الحاضرون كمشاهدين دون رؤية الأيدي المخفية", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser(), outsider = await makeUser();
    const id = (await room(a.token)).body.room.id;
    for (const u of [a, b, c]) await api("POST", `/rooms/${id}/join`, { token: u.token });
    expect((await api("POST", `/rooms/${id}/games`, { token: a.token, body: { slug: "domino", opponentId: outsider.id } })).body.error.code).toBe("opponent_not_in_room");
    const s = await api("POST", `/rooms/${id}/games`, { token: a.token, body: { slug: "domino", opponentId: b.id } });
    expect(s.status).toBe(200);
    const sid = s.body.session.id;
    expect(s.body.session.voiceRoomId).toBe(id);
    expect((await api("POST", `/game-sessions/${sid}/accept`, { token: b.token })).status).toBe(200);

    const mine = await api("GET", `/game-sessions/${sid}`, { token: a.token });
    expect(mine.body.mySeat).toBe(0);
    expect(mine.body.state.hand.length).toBe(7);
    const watch = await api("GET", `/game-sessions/${sid}`, { token: c.token });
    expect(watch.status).toBe(200);
    expect(watch.body.mySeat).toBeNull();
    expect(watch.body.state.hand).toEqual([]);
    expect(watch.body.state.handCounts).toEqual([7, 7]);
    expect((await api("GET", `/game-sessions/${sid}`, { token: outsider.token })).status).toBe(403);
    // المشاهد لا يلعب
    expect((await api("POST", `/game-sessions/${sid}/move`, { token: c.token, body: { action: "draw" } })).status).toBe(403);
    const d = await api("GET", `/rooms/${id}`, { token: c.token });
    expect(d.body.games[0]).toMatchObject({ id: sid, game: "domino", status: "playing" });
    // بعد مغادرة الغرفة تنتهي المشاهدة
    await api("POST", `/rooms/${id}/leave`, { token: c.token });
    expect((await api("GET", `/game-sessions/${sid}`, { token: c.token })).status).toBe(403);
  });

  it("هدية لمتحدث على المنصة تُسجَّل على الغرفة، ولا تُقبل لمستمع", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    const id = (await room(a.token)).body.room.id;
    for (const u of [a, b, c]) await api("POST", `/rooms/${id}/join`, { token: u.token });
    await db.transaction((tx) => applyTx(tx, { userId: c.id, currency: "coins", amount: 50, type: "admin_adjust", note: "test" }));
    const [g] = await db.insert(schema.gifts).values({ slug: `rose_${Math.random().toString(36).slice(2, 8)}`, name: { ar: "وردة", en: "Rose", fr: "Rose" }, category: "roses", priceCoins: 10, diamondsValue: 5, iconUrl: "/gifts/rose.webp" }).returning();
    const send = (receiverId: string) => api("POST", "/gifts/send", { token: c.token, body: { giftId: g.id, receiverId, voiceRoomId: id, idempotencyKey: crypto.randomUUID() } });
    expect((await send(b.id)).body.error.code).toBe("receiver_not_on_stage");
    expect((await send(a.id)).status).toBe(200);
    const [r] = await db.select().from(schema.voiceRooms).where(eq(schema.voiceRooms.id, id));
    expect(r.giftCoins).toBe(10);
    const [t] = await db.select().from(schema.giftTransactions).where(eq(schema.giftTransactions.voiceRoomId, id));
    expect(t.receiverId).toBe(a.id);
  });

  it("Webhook من LiveKit: توقيع صالح يحدّث الحضور، وتوقيع مزوّر يُرفض", async () => {
    const a = await makeUser(), b = await makeUser();
    const id = (await room(a.token)).body.room.id;
    await api("POST", `/rooms/${id}/join`, { token: a.token });
    await api("POST", `/rooms/${id}/join`, { token: b.token });
    const [r] = await db.select().from(schema.voiceRooms).where(eq(schema.voiceRooms.id, id));
    const ev = { event: "participant_left", id: "EV_1", createdAt: "1", room: { name: r.roomName }, participant: { identity: b.id } };

    const app = await getApp();
    const forged = await app.inject({ method: "POST", url: "/v1/rtc/webhook", headers: { "content-type": "application/webhook+json", authorization: "bad.token.here" }, payload: JSON.stringify(ev) });
    expect(forged.statusCode).toBe(403);
    expect((await api("GET", `/rooms/${id}`, { token: b.token })).body.me.present).toBe(true);

    expect((await signedWebhook(ev)).statusCode).toBe(200);
    expect((await api("GET", `/rooms/${id}`, { token: b.token })).body.me.present).toBe(false);
    expect((await signedWebhook({ ...ev, event: "participant_joined", id: "EV_2" })).statusCode).toBe(200);
    expect((await api("GET", `/rooms/${id}`, { token: b.token })).body.me.present).toBe(true);
  });

  it("مشرف المنصة يرى الغرف ويغلقها مع سجل تدقيق", async () => {
    const a = await makeUser();
    const id = (await room(a.token, { isPrivate: true })).body.room.id;
    await api("POST", `/rooms/${id}/join`, { token: a.token });
    expect((await api("GET", "/admin/voice-rooms", { token: a.token })).status).toBe(403);
    const mod = await makeUser();
    await db.update(schema.users).set({ adminRole: "moderator" }).where(eq(schema.users.id, mod.id));
    const list = await api("GET", "/admin/voice-rooms", { token: mod.token });
    expect(list.body.items.some((x: { id: string; isPrivate: boolean }) => x.id === id && x.isPrivate)).toBe(true);
    expect((await api("GET", `/rooms/${id}`, { token: mod.token })).status).toBe(200);
    expect((await api("POST", `/admin/voice-rooms/${id}/close`, { token: mod.token, body: { reason: "مخالفة الإرشادات" } })).status).toBe(200);
    expect((await api("GET", `/rooms/${id}`, { token: a.token })).body.room).toMatchObject({ status: "closed", closedReason: "moderation" });
  });
});
