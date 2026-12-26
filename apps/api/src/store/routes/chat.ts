import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { can, endpoints as E, type Chat, type ChatMessage } from "@whsto/store-api";
import { schema, type Tx } from "../../db/index.js";
import { conflict, forbidden, notFound } from "../../lib/errors.js";
import { emitToUser } from "../../lib/realtime.js";
import { enterStore, leaveStore, log, notifyStoreUser, withStore, withUser, type Scope } from "../context.js";
import { assertClean, before, imageUrl, paged, route } from "../lib.js";
import * as T from "../schema.js";

const C = T.chats, X = T.chatMessages, S = T.stores, P = T.products, M = T.members, U = schema.users;
type ChatRow = typeof C.$inferSelect; type By = "customer" | "seller"; type StoreRow = typeof S.$inferSelect;
/** من قرأ قبل قليل فهو في المحادثة أو تركها للتو: تكفيه شارة الرسائل بلا إشعار جديد */
const QUIET_MS = 5 * 60_000;

const readAt = (c: ChatRow, by: By) => (by === "customer" ? c.customerReadAt : c.sellerReadAt);
const unread = (c: ChatRow, me: By) => c.lastBy !== me && (readAt(c, me)?.getTime() ?? 0) < c.lastAt.getTime();
const unreadSql = (me: By) => { const r = me === "customer" ? C.customerReadAt : C.sellerReadAt; return and(eq(C.lastBy, me === "customer" ? "seller" : "customer"), or(isNull(r), sql`${r} < ${C.lastAt}`)); };
const storeHead = (s: StoreRow) => ({ id: s.id, slug: s.slug, name: s.name, logoUrl: imageUrl(s.logoMediaId) });
type Who = { displayName: string; avatarUrl: string | null };
const view = (c: ChatRow, me: By, s: StoreRow, u: Who): Chat => ({
  id: c.id, store: storeHead(s), customer: { displayName: u.displayName, avatarUrl: u.avatarUrl }, last: { by: c.lastBy, text: c.lastText, at: c.lastAt.toISOString() },
  unread: unread(c, me), blocked: c.blocked, seenAt: readAt(c, me === "customer" ? "seller" : "customer")?.toISOString() ?? null,
});
const who = async (tx: Tx, id: string): Promise<Who> => (await tx.select({ displayName: U.displayName, avatarUrl: U.avatarUrl }).from(U).where(eq(U.id, id)))[0];

/** داخل سياق المتجر، فيبقى المنتج معروفاً بعد إخفائه */
async function messages(tx: Tx, rows: Array<typeof X.$inferSelect>): Promise<ChatMessage[]> {
  const ids = [...new Set(rows.map((r) => r.productId).filter((x): x is string => !!x))];
  const products = ids.length ? await tx.select({ id: P.id, title: P.title }).from(P).where(inArray(P.id, ids)) : [];
  const media = ids.length ? await tx.select().from(T.productMedia).where(inArray(T.productMedia.productId, ids)).orderBy(T.productMedia.position) : [];
  return rows.map((r) => {
    const p = products.find((x) => x.id === r.productId);
    return { id: r.id, by: r.by, body: r.body, product: p ? { id: p.id, title: p.title, image: imageUrl(media.find((m) => m.productId === p.id)?.mediaId ?? null) } : null, createdAt: r.createdAt.toISOString() };
  });
}
const pageOf = async (tx: Tx, chatId: string, q: { cursor?: string; limit: number }) => {
  const rows = await tx.select().from(X).where(and(eq(X.chatId, chatId), before(q.cursor, X.createdAt, X.id))).orderBy(desc(X.createdAt), desc(X.id)).limit(q.limit + 1);
  return paged(rows, q.limit, await messages(tx, rows));
};

async function post(s: Scope, chat: ChatRow, by: By, body: string, productId?: string) {
  // الوقت لا يعود إلى الوراء داخل المحادثة، فيبقى ترتيبها كما أُرسلت
  const at = new Date(Math.max(Date.now(), chat.lastAt.getTime() + 1));
  const [m] = await s.tx.insert(X).values({ storeId: chat.storeId, chatId: chat.id, by, actorId: s.userId, body, productId, createdAt: at }).returning();
  await s.tx.update(C).set({ lastAt: at, lastBy: by, lastText: [...body.replace(/\s+/g, " ")].slice(0, 120).join(""), ...(by === "customer" ? { customerReadAt: at } : { sellerReadAt: at }) }).where(eq(C.id, chat.id));
  return m;
}
/** إشعار واحد لكل دفعة رسائل، ورسالة لحظية لكل واحدة */
const quiet = (c: ChatRow, to: By) => unread(c, to) || Date.now() - (readAt(c, to)?.getTime() ?? 0) < QUIET_MS;
const team = async (tx: Tx, storeId: string) => (await tx.select().from(M).where(and(eq(M.storeId, storeId), eq(M.status, "active")))).filter((m) => can(m.role, "orders.read")).map((m) => m.userId);
/** بلا نص: مستمع مُسحت صلاحيته أثناء الإرسال لا يصله شيء، والتطبيق يقرأ الرسالة من الخادم */
const live = (s: Scope, ids: string[], c: ChatRow) => s.after.push(() => { for (const id of new Set(ids)) emitToUser(id, "store:chat", { storeId: c.storeId, chatId: c.id }); });

export default async function chatRoutes(app: FastifyInstance) {
  // ───── الزبون ─────
  const mine = async (tx: Tx, userId: string, storeId: string, lock = false) => { const w = tx.select().from(C).where(and(eq(C.storeId, storeId), eq(C.userId, userId))); return (lock ? await w.for("update") : await w)[0] as ChatRow | undefined; };
  /** متجر أُخفي بعد بدء المحادثة يبقى معروفاً لصاحبها */
  const storeFor = async (tx: Tx, storeId: string, chat?: ChatRow) => {
    if (chat) await enterStore(tx, storeId);
    const [s] = await tx.select().from(S).where(eq(S.id, storeId));
    if (!s) throw notFound("store_not_found");
    return s;
  };
  route(app, E.chats, async ({ userId, query: q }) => withUser(userId, async ({ tx }) => {
    const rows = await tx.select().from(C).where(and(eq(C.userId, userId), before(q.cursor, C.lastAt, C.id))).orderBy(desc(C.lastAt), desc(C.id)).limit(q.limit + 1), me = await who(tx, userId), items: Chat[] = [];
    for (const c of rows) items.push(view(c, "customer", await storeFor(tx, c.storeId, c), me));
    return paged(rows.map((c) => ({ id: c.id, createdAt: c.lastAt })), q.limit, items);
  }));
  route(app, E.chatUnread, async ({ userId }) => withUser(userId, async ({ tx }) => ({ count: (await tx.select({ n: count() }).from(C).where(and(eq(C.userId, userId), unreadSql("customer"))))[0].n })));
  route(app, E.chat, async ({ userId, params, query: q }) => withUser(userId, async ({ tx }) => {
    const c = await mine(tx, userId, params.storeId), s = await storeFor(tx, params.storeId, c);
    return { store: storeHead(s), chat: c ? view(c, "customer", s, await who(tx, userId)) : null, ...(c ? await pageOf(tx, c.id, q) : { items: [], nextCursor: null }) };
  }));
  route(app, E.sendChat, async ({ userId, params, body }) => {
    await assertClean(body.body);
    return withUser(userId, async (s) => {
      const { tx } = s, { storeId } = params;
      let c = await mine(tx, userId, storeId, true);
      if (!c) {
        await storeFor(tx, storeId);
        if ((await tx.select({ r: M.role }).from(M).where(and(eq(M.storeId, storeId), eq(M.userId, userId), eq(M.status, "active")))).length) throw forbidden("own_store");
        await tx.insert(C).values({ storeId, userId, lastAt: new Date(0) }).onConflictDoNothing();
        c = (await mine(tx, userId, storeId, true))!;
      }
      if (c.blocked) throw forbidden("chat_blocked");
      if (body.productId && !(await tx.select({ id: P.id }).from(P).where(and(eq(P.id, body.productId), eq(P.storeId, storeId)))).length) throw notFound("product_not_found");
      const m = await post(s, c, "customer", body.body, body.productId);
      await enterStore(tx, storeId);
      const to = await team(tx, storeId);
      if (!quiet(c, "seller")) { const { displayName } = await who(tx, userId); for (const id of to) await notifyStoreUser(s, { userId: id, storeId, type: "chat_new", data: { chatId: c.id, name: displayName } }); }
      live(s, [...to, userId], c);
      return { message: (await messages(tx, [m]))[0] };
    });
  }, { perHour: 300 });
  route(app, E.readChat, async ({ userId, params }) => withUser(userId, async (s) => {
    const [c] = await s.tx.update(C).set({ customerReadAt: sql`greatest(${C.lastAt}, store.now_ms())` }).where(and(eq(C.userId, userId), eq(C.storeId, params.storeId))).returning();
    if (!c) throw notFound("chat_not_found");
    await enterStore(s.tx, c.storeId); live(s, await team(s.tx, c.storeId), c); await leaveStore(s.tx);
    return { ok: true as const };
  }));

  // ───── البائع: من يتابع الطلبات يتابع الرسائل ─────
  const theirs = async (tx: Tx, storeId: string, id: string, lock = false) => {
    const w = tx.select().from(C).where(and(eq(C.id, id), eq(C.storeId, storeId))), [c] = lock ? await w.for("update") : await w;
    if (!c) throw notFound("chat_not_found");
    return c;
  };
  route(app, E.merchantChats, async ({ userId, params, query: q }) => withStore(userId, params.storeId, "orders.read", async ({ tx, store }) => {
    const rows = await tx.select({ c: C, u: { displayName: U.displayName, avatarUrl: U.avatarUrl } }).from(C).innerJoin(U, eq(U.id, C.userId)).where(and(eq(C.storeId, store.id), before(q.cursor, C.lastAt, C.id))).orderBy(desc(C.lastAt), desc(C.id)).limit(q.limit + 1);
    const [{ n }] = await tx.select({ n: count() }).from(C).where(and(eq(C.storeId, store.id), unreadSql("seller")));
    return { ...paged(rows.map((r) => ({ id: r.c.id, createdAt: r.c.lastAt })), q.limit, rows.map((r) => view(r.c, "seller", store, r.u))), unread: n };
  }));
  route(app, E.merchantChat, async ({ userId, params, query: q }) => withStore(userId, params.storeId, "orders.read", async ({ tx, store }) => {
    const c = await theirs(tx, store.id, params.chatId);
    return { chat: view(c, "seller", store, await who(tx, c.userId)), ...(await pageOf(tx, c.id, q)) };
  }));
  route(app, E.replyChat, async ({ userId, params, body }) => {
    await assertClean(body.body);
    return withStore(userId, params.storeId, "orders.write", async (s) => {
      const c = await theirs(s.tx, s.store.id, params.chatId, true);
      if (c.blocked) throw conflict("chat_blocked");
      if (body.productId && !(await s.tx.select({ id: P.id }).from(P).where(and(eq(P.id, body.productId), eq(P.storeId, s.store.id)))).length) throw notFound("product_not_found");
      const m = await post(s, c, "seller", body.body, body.productId);
      if (!quiet(c, "customer")) await notifyStoreUser(s, { userId: c.userId, storeId: s.store.id, type: "chat_reply", data: { storeName: s.store.name } });
      live(s, [...(await team(s.tx, s.store.id)), c.userId], c);
      return { message: (await messages(s.tx, [m]))[0] };
    });
  }, { perHour: 1200 });
  route(app, E.readMerchantChat, async ({ userId, params }) => withStore(userId, params.storeId, "orders.read", async (s) => {
    const c = await theirs(s.tx, s.store.id, params.chatId);
    await s.tx.update(C).set({ sellerReadAt: sql`greatest(${C.lastAt}, store.now_ms())` }).where(eq(C.id, c.id));
    live(s, [c.userId], c);
    return { ok: true as const };
  }));
  route(app, E.blockChat, async ({ userId, params, body }) => withStore(userId, params.storeId, "orders.write", async (s) => {
    const c = await theirs(s.tx, s.store.id, params.chatId, true);
    const [row] = await s.tx.update(C).set({ blocked: body.blocked }).where(eq(C.id, c.id)).returning();
    if (c.blocked !== body.blocked) await log(s, s.store.id, body.blocked ? "chat.blocked" : "chat.unblocked", c.id);
    return { chat: view(row, "seller", s.store, await who(s.tx, c.userId)) };
  }));
}
