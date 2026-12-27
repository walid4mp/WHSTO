import { describe, it, expect } from "vitest";
import Stripe from "stripe";
import { eq } from "drizzle-orm";
import { api, makeUser, getApp, readyMedia, pngBuffer, lastCode } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

async function mutual(a: any, b: any) {
  await api("POST", `/users/${b.id}/follow`, { token: a.token });
  await api("POST", `/users/${a.id}/follow`, { token: b.token });
}

describe("الرسائل الخاصة", () => {
  it("محادثة مباشرة: إرسال، رد، تعديل، تفاعل، قراءة، بحث، حذف للجميع", async () => {
    const a = await makeUser(), b = await makeUser();
    await mutual(a, b);
    const c = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
    const cid = c.body.conversation.id;
    const m1 = await api("POST", `/conversations/${cid}/messages`, { token: a.token, body: { body: "مرحبا", clientId: "c1" } });
    expect(m1.status).toBe(200);
    const dup = await api("POST", `/conversations/${cid}/messages`, { token: a.token, body: { body: "مرحبا", clientId: "c1" } });
    expect(dup.body.message.id).toBe(m1.body.message.id); // عدم التكرار
    const m2 = await api("POST", `/conversations/${cid}/messages`, { token: b.token, body: { body: "أهلاً بك", replyToId: m1.body.message.id } });
    expect(m2.body.message.replyTo.id).toBe(m1.body.message.id);
    let list = await api("GET", "/conversations", { token: a.token });
    expect(list.body.items[0].unread).toBe(1);
    await api("POST", `/conversations/${cid}/read`, { token: a.token });
    list = await api("GET", "/conversations", { token: a.token });
    expect(list.body.items[0].unread).toBe(0);
    expect((await api("PATCH", `/messages/${m1.body.message.id}`, { token: a.token, body: { body: "مرحبا!" } })).body.message.editedAt).toBeTruthy();
    expect((await api("PATCH", `/messages/${m1.body.message.id}`, { token: b.token, body: { body: "x" } })).status).toBe(403);
    await api("POST", `/messages/${m2.body.message.id}/react`, { token: a.token, body: { emoji: "❤️" } });
    const msgs = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(msgs.body.items[0].reactions[0].type).toBe("❤️");
    expect((await api("GET", "/messages/search?q=أهلاً", { token: a.token })).body.items).toHaveLength(1);
    await api("DELETE", `/messages/${m1.body.message.id}?for=everyone`, { token: a.token });
    const after = await api("GET", `/conversations/${cid}/messages`, { token: b.token });
    expect(after.body.items.find((x: any) => x.id === m1.body.message.id).body).toBeNull();
    const outsider = await makeUser();
    expect((await api("GET", `/conversations/${cid}/messages`, { token: outsider.token })).status).toBe(404);
  });

  it("طلبات المراسلة من غير المتابَعين وإعدادات الخصوصية", async () => {
    const a = await makeUser(), b = await makeUser();
    const c = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
    await api("POST", `/conversations/${c.body.conversation.id}/messages`, { token: a.token, body: { body: "hi" } });
    expect((await api("GET", "/conversations?filter=requests", { token: b.token })).body.items).toHaveLength(1);
    expect((await api("GET", "/conversations", { token: b.token })).body.items).toHaveLength(0);
    const d = await makeUser();
    await api("PATCH", "/me/settings", { token: d.token, body: { messagesFrom: "none" } });
    expect((await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [d.id] } })).status).toBe(403);
  });

  it("مجموعة: إضافة أعضاء والرسائل المختفية", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await mutual(a, b); await mutual(a, c);
    const g = await api("POST", "/conversations", { token: a.token, body: { type: "group", userIds: [b.id], title: "فريق WHSTO" } });
    const gid = g.body.conversation.id;
    await api("POST", `/conversations/${gid}/members`, { token: a.token, body: { userIds: [c.id] } });
    expect((await api("GET", `/conversations/${gid}`, { token: c.token })).body.conversation.members).toHaveLength(3);
    await api("PATCH", `/conversations/${gid}`, { token: a.token, body: { disappearingSeconds: 30 } });
    const m = await api("POST", `/conversations/${gid}/messages`, { token: b.token, body: { body: "سيختفي" } });
    expect(m.body.message.expiresAt).toBeTruthy();
    expect((await api("POST", `/conversations/${gid}/members`, { token: b.token, body: { userIds: [c.id] } })).status).toBe(403);
  });
});

describe("القصص", () => {
  it("قصة للأصدقاء المقربين، مشاهدة، استطلاع، ورد يصل كرسالة", async () => {
    const a = await makeUser(), b = await makeUser(), c = await makeUser();
    await mutual(a, b); await mutual(a, c);
    await api("PUT", `/me/close-friends/${b.id}`, { token: a.token });
    const s = await api("POST", "/stories", { token: a.token, body: { type: "text", text: "للمقربين", audience: "close_friends", stickers: [{ type: "poll", question: "؟", options: ["نعم", "لا"], x: 0.5, y: 0.5 }] } });
    expect(s.status).toBe(200);
    const fb = await api("GET", "/stories/feed", { token: b.token });
    expect(fb.body.items.some((g: any) => g.author.id === a.id)).toBe(true);
    const fc = await api("GET", "/stories/feed", { token: c.token });
    expect(fc.body.items.some((g: any) => g.author.id === a.id)).toBe(false);
    await api("POST", `/stories/${s.body.story.id}/view`, { token: b.token });
    const v = await api("POST", `/stories/${s.body.story.id}/interact`, { token: b.token, body: { stickerIndex: 0, value: "نعم" } });
    expect(v.body.results[0].n).toBe(1);
    await api("POST", `/stories/${s.body.story.id}/reply`, { token: b.token, body: { body: "جميل" } });
    const ins = await api("GET", `/stories/${s.body.story.id}/insights`, { token: a.token });
    expect(ins.body.viewCount).toBe(1);
    expect(ins.body.replies).toBe(1);
    const h = await api("POST", "/highlights", { token: a.token, body: { title: "مميز", storyIds: [s.body.story.id] } });
    expect(h.status).toBe(200);
  });
});

describe("WHSTO Love", () => {
  it("يتطلب البلوغ ومعرفة متبادلة وموافقة الطرفين للعرض العام", async () => {
    const a = await makeUser(), b = await makeUser(), minor = await makeUser({ birthDate: "2011-01-01" });
    expect((await api("POST", "/love/requests", { token: a.token, body: { userId: b.id } })).body.error.code).toBe("requires_mutual_connection");
    await mutual(a, minor);
    expect((await api("POST", "/love/requests", { token: a.token, body: { userId: minor.id } })).body.error.code).toBe("adults_only");
    await mutual(a, b);
    const r = await api("POST", "/love/requests", { token: a.token, body: { userId: b.id } });
    const id = r.body.relationship.id;
    expect((await api("POST", `/love/${id}/accept`, { token: a.token })).status).toBe(400); // لا يقبل طلبه بنفسه
    expect((await api("POST", `/love/${id}/accept`, { token: b.token })).status).toBe(200);
    await api("PATCH", `/love/${id}`, { token: a.token, body: { showPublicly: true } });
    expect((await api("GET", `/users/${a.id}`)).body.profile.relationship).toBeNull(); // موافقة طرف واحد لا تكفي
    await api("PATCH", `/love/${id}`, { token: b.token, body: { showPublicly: true } });
    expect((await api("GET", `/users/${a.id}`)).body.profile.relationship.partner.id).toBe(b.id);
    const mem = await api("POST", `/love/${id}/memories`, { token: a.token, body: { title: "أول لقاء", happenedOn: "2026-01-01" } });
    expect(mem.status).toBe(200);
    const love = await api("GET", "/love", { token: b.token });
    expect(love.body.items[0].memoriesCount).toBe(1);
    expect(love.body.items[0].conversationId).toBeTruthy();
    await api("POST", `/love/${id}/end`, { token: b.token });
    expect((await api("GET", `/users/${a.id}`)).body.profile.relationship).toBeNull();
  });
});

describe("المكالمات (إشارات + رموز LiveKit)", () => {
  it("بدء مكالمة فيديو، الانضمام، المغادرة، السجل", async () => {
    const a = await makeUser(), b = await makeUser();
    await mutual(a, b);
    const c = await api("POST", "/conversations", { token: a.token, body: { type: "direct", userIds: [b.id] } });
    const call = await api("POST", "/calls", { token: a.token, body: { conversationId: c.body.conversation.id, media: "video" } });
    expect(call.status).toBe(200);
    expect(call.body.rtc.token.split(".")).toHaveLength(3);
    expect((await api("POST", "/calls", { token: b.token, body: { conversationId: c.body.conversation.id, media: "voice" } })).status).toBe(409);
    const j = await api("POST", `/calls/${call.body.call.id}/join`, { token: b.token });
    expect(j.body.call.status).toBe("active");
    await api("POST", `/calls/${call.body.call.id}/leave`, { token: b.token });
    const h = await api("GET", "/calls/history", { token: a.token });
    expect(h.body.items[0].status).toBe("ended");
    expect(h.body.items[0].direction).toBe("outgoing");
  });
});

// ── الاقتصاد ──
const stripe = new Stripe("sk_test_dummy_for_signature_tests");
async function stripeWebhook(event: object, secret = "whsec_test_secret") {
  const payload = JSON.stringify(event);
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  const app = await getApp();
  return app.inject({ method: "POST", url: "/v1/webhooks/stripe", headers: { "content-type": "application/json", "stripe-signature": header }, payload });
}
let pkgId: string | null = null;
async function pkg() {
  if (pkgId) return pkgId;
  const [p] = await db.insert(schema.rechargePackages).values({ sku: `t_${Date.now()}`, coins: 100, bonusCoins: 10, priceCents: 199 }).returning();
  return (pkgId = p.id);
}
async function fund(userId: string) {
  const sessionId = `cs_test_${Math.random().toString(36).slice(2)}`;
  const [p] = await db.insert(schema.payments).values({ userId, packageId: await pkg(), provider: "stripe", providerRef: sessionId, amountCents: 199, currency: "USD" }).returning();
  const ev = { id: `evt_${Math.random().toString(36).slice(2)}`, object: "event", type: "checkout.session.completed", data: { object: { id: sessionId, payment_status: "paid", metadata: { paymentId: p.id }, amount_total: 199, currency: "usd", payment_intent: `pi_${sessionId}` } } };
  return { res: await stripeWebhook(ev), ev, paymentId: p.id };
}
async function gift(price: number) {
  const [g] = await db.insert(schema.gifts).values({ slug: `rose_${Math.random().toString(36).slice(2, 8)}`, name: { ar: "وردة", en: "Rose", fr: "Rose" }, category: "roses", priceCoins: price, diamondsValue: Math.floor(price / 2), iconUrl: "/gifts/rose.webp" }).returning();
  return g;
}

describe("المحفظة والهدايا والمدفوعات", () => {
  it("webhook من Stripe بتوقيع صالح يضيف العملات مرة واحدة فقط", async () => {
    const a = await makeUser();
    const { res, ev } = await fund(a.id);
    expect(res.statusCode).toBe(200);
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(110);
    const replay = await stripeWebhook(ev);
    expect(replay.json().duplicate).toBe(true);
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(110);
  });

  it("webhook بتوقيع مزوّر يُرفض ولا يضيف شيئاً", async () => {
    const a = await makeUser();
    const sessionId = "cs_test_forged";
    const [p] = await db.insert(schema.payments).values({ userId: a.id, packageId: await pkg(), provider: "stripe", providerRef: sessionId, amountCents: 199, currency: "USD" }).returning();
    const r = await stripeWebhook({ id: "evt_forged", type: "checkout.session.completed", data: { object: { id: sessionId, payment_status: "paid", metadata: { paymentId: p.id }, amount_total: 199, currency: "usd" } } }, "whsec_wrong");
    expect(r.statusCode).toBe(400);
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(0);
  });

  it("مبلغ لا يطابق السعر لا يُضاف", async () => {
    const a = await makeUser();
    const [p] = await db.insert(schema.payments).values({ userId: a.id, packageId: await pkg(), provider: "stripe", providerRef: "cs_test_amt", amountCents: 199, currency: "USD" }).returning();
    await stripeWebhook({ id: "evt_amt", type: "checkout.session.completed", data: { object: { id: "cs_test_amt", payment_status: "paid", metadata: { paymentId: p.id }, amount_total: 1, currency: "usd" } } });
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(0);
  });

  it("إرسال هدية: خصم المرسل، ماسات للمستلم، وعدم تكرار بنفس المفتاح", async () => {
    const a = await makeUser(), b = await makeUser();
    await fund(a.id);
    const g = await gift(10);
    const s1 = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, quantity: 3, idempotencyKey: "key-00000001" } });
    expect(s1.status).toBe(200);
    expect(s1.body.balance).toBe(80);
    const s2 = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, quantity: 3, idempotencyKey: "key-00000001" } });
    expect(s2.body.replay).toBe(true);
    expect(s2.body.balance).toBe(80);
    const wb = await api("GET", "/wallet", { token: b.token });
    expect(wb.body.wallet.diamonds).toBe(15); // 50%
    expect((await api("GET", "/gifts/history?direction=received", { token: b.token })).body.items).toHaveLength(1);
  });

  it("لا رصيد سالب: رصيد غير كافٍ يُرفض", async () => {
    const a = await makeUser(), b = await makeUser();
    const g = await gift(10);
    const r = await api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, idempotencyKey: "key-nofunds" } });
    expect(r.body.error.code).toBe("insufficient_funds");
  });

  it("سباق متزامن: 10 طلبات برصيد يكفي 2 فقط ← تنجح 2 بالضبط", async () => {
    const a = await makeUser(), b = await makeUser();
    await fund(a.id); // 110
    const g = await gift(50);
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => api("POST", "/gifts/send", { token: a.token, body: { giftId: g.id, receiverId: b.id, idempotencyKey: `race-key-${i}` } })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(10);
    const txs = await api("GET", "/wallet/transactions", { token: a.token });
    expect(txs.body.items.filter((t: any) => t.type === "gift_sent")).toHaveLength(2);
  });

  it("سجل المعاملات غير قابل للتعديل على مستوى قاعدة البيانات", async () => {
    const a = await makeUser();
    await fund(a.id);
    await expect(db.update(schema.walletTransactions).set({ amount: 999999 }).where(eq(schema.walletTransactions.userId, a.id))).rejects.toThrow();
  });

  it("استرداد Stripe يخصم العملات", async () => {
    const a = await makeUser();
    const { ev } = await fund(a.id);
    const pi = (ev as any).data.object.payment_intent;
    await stripeWebhook({ id: `evt_ref_${Date.now()}`, type: "charge.refunded", data: { object: { payment_intent: pi } } });
    expect((await api("GET", "/wallet", { token: a.token })).body.wallet.coins).toBe(0);
    expect((await api("GET", "/wallet/payments", { token: a.token })).body.items[0].status).toBe("refunded");
  });

  it("السحب يتطلب أهلية الصانع والتحقق من الهوية", async () => {
    const a = await makeUser();
    const r = await api("POST", "/creator/payouts", { token: a.token, body: { diamonds: 20000, method: { type: "paypal", details: { email: "x@y.z" } } } });
    expect(r.body.error.code).toBe("payout_not_eligible");
  });
});

describe("البث المباشر", () => {
  it("بدء بث، انضمام مشاهد، تعليق، هدية خلال البث، ترتيب الداعمين، حظر", async () => {
    const host = await makeUser(), viewer = await makeUser();
    const l = await api("POST", "/live", { token: host.token, body: { title: "أول بث على WHSTO" } });
    const id = l.body.live.id;
    const st = await api("POST", `/live/${id}/start`, { token: host.token });
    expect(st.body.rtc.token).toBeTruthy();
    expect((await api("GET", "/live")).body.items.some((x: any) => x.id === id)).toBe(true);
    const j = await api("POST", `/live/${id}/join`, { token: viewer.token });
    expect(j.body.role).toBe("viewer");
    expect((await api("POST", `/live/${id}/comments`, { token: viewer.token, body: { body: "تحية!" } })).status).toBe(200);
    await fund(viewer.id);
    const g = await gift(5);
    expect((await api("POST", "/gifts/send", { token: viewer.token, body: { giftId: g.id, receiverId: host.id, liveId: id, quantity: 2, idempotencyKey: "live-gift-1" } })).status).toBe(200);
    expect((await api("GET", `/live/${id}/ranking`)).status).toBe(401);
    expect((await api("GET", `/live/${id}/ranking`, { token: viewer.token })).body.items[0].coins).toBe(10);
    await api("POST", `/live/${id}/members/${viewer.id}/ban`, { token: host.token });
    expect((await api("POST", `/live/${id}/comments`, { token: viewer.token, body: { body: "x" } })).status).toBe(403);
    await api("POST", `/live/${id}/end`, { token: host.token });
    const an = await api("GET", `/live/${id}/analytics`, { token: host.token });
    expect(an.body.analytics.coins).toBe(10);
    expect(an.body.analytics.totalViewers).toBe(1);
  });
});

describe("التوثيق", () => {
  it("طلب توثيق بمستندات خاصة فقط", async () => {
    const a = await makeUser();
    const pub = await readyMedia(a.token, await pngBuffer(), "pub.png");
    expect((await api("POST", "/verification", { token: a.token, body: { category: "creator", legalName: "Test Creator", country: "DZ", documents: [{ mediaId: pub.id, kind: "id_card" }] } })).body.error.code).toBe("documents_must_be_private_uploads");
    const doc = await readyMedia(a.token, await pngBuffer(), "id.png", "?purpose=verification");
    const r = await api("POST", "/verification", { token: a.token, body: { category: "creator", legalName: "Test Creator", country: "DZ", documents: [{ mediaId: doc.id, kind: "id_card" }] } });
    expect(r.status).toBe(200);
    expect((await api("POST", "/verification", { token: a.token, body: { category: "creator", legalName: "Second Try", country: "DZ", documents: [{ mediaId: doc.id, kind: "id_card" }] } })).status).toBe(409);
  });
});
