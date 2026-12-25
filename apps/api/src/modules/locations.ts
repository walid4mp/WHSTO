/**
 * مشاركة الموقع داخل المحادثات.
 * - الموقع الثابت: نقطة واحدة في meta الرسالة (يرسلها المستخدم بنفسه وتعيش بعمر الرسالة).
 * - الموقع المباشر: آخر نقطة فقط في live_locations لمدة يختارها المشارك (15 دقيقة حتى 24 ساعة)،
 *   تُمسح الإحداثيات فور الإيقاف أو انتهاء المدة. لا يُحفظ أي مسار.
 * - التطبيق يرسل التحديثات وهو في المقدمة فقط (لا تتبّع في الخلفية)؛ وتظهر «آخر تحديث» لكل نقطة.
 * - تنبيهات الوصول والمغادرة: وجهة اختيارية يحددها المشارك نفسه، ويحسبها الخادم من التحديثات.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { emitToUser } from "../lib/realtime.js";
import { isBlockedEither, userCard } from "../lib/social.js";
import { activeMemberIds, hydrateMessages, requireMember, sendMessage } from "./messages.js";

const LL = schema.liveLocations;
const MS = schema.messages;

export const LIVE_MIN_SEC = 60;
export const LIVE_MAX_SEC = 24 * 3600;
/** أقل فاصل بين تحديثين يقبله الخادم (ما يأتي أسرع يُتجاهل دون خطأ) */
export const MIN_UPDATE_MS = 2000;

const point = { lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000).optional() };

/** المسافة بالأمتار (هافرساين) */
export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function broadcast(conversationId: string, event: string, payload: unknown) {
  for (const u of await activeMemberIds(conversationId)) emitToUser(u, event, payload);
}

/** إيقاف مشاركة: مسح الإحداثيات فوراً (لا يبقى إلا أنها انتهت) */
async function stopShare(where: ReturnType<typeof and>, reason: "stopped" | "expired") {
  const rows = await db.update(LL).set({ stoppedAt: new Date(), lat: null, lng: null, accuracy: null, heading: null, destLat: null, destLng: null, destLabel: null, destRadius: null, atDest: null })
    .where(and(isNull(LL.stoppedAt), where)).returning({ messageId: LL.messageId, conversationId: LL.conversationId, userId: LL.userId });
  for (const r of rows) await broadcast(r.conversationId, "location:stopped", { ...r, reason });
  return rows;
}

/** يُستدعى من المهام الدورية: إنهاء المشاركات المنتهية أو التي حُذفت رسالتها أو غادر صاحبها */
export async function expireLiveLocations() {
  const now = new Date();
  const expired = await stopShare(sql`${LL.expiresAt} <= ${now}`, "expired");
  const orphan = await stopShare(sql`(EXISTS (SELECT 1 FROM messages m WHERE m.id = ${LL.messageId} AND m.deleted_at IS NOT NULL)
    OR NOT EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = ${LL.conversationId} AND cm.user_id = ${LL.userId} AND cm.left_at IS NULL))`, "stopped");
  return expired.length + orphan.length;
}

async function systemNote(conversationId: string, senderId: string, body: string, meta: Record<string, unknown>) {
  const [note] = await db.insert(MS).values({ conversationId, senderId, kind: "system", body, meta }).returning();
  for (const u of await activeMemberIds(conversationId)) emitToUser(u, "message:new", (await hydrateMessages([note], u))[0]);
}

export default async function locationRoutes(app: FastifyInstance) {
  /** إرسال موقع ثابت أو بدء مشاركة مباشرة */
  app.post("/conversations/:id/location", { preHandler: requireVerified, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({
      ...point,
      label: z.string().trim().max(80).optional(),
      clientId: z.string().max(64).optional(),
      replyToId: z.string().uuid().optional(),
      live: z.object({
        durationSec: z.number().int().min(LIVE_MIN_SEC).max(LIVE_MAX_SEC),
        heading: z.number().min(0).max(360).optional(),
        dest: z.object({ lat: point.lat, lng: point.lng, radius: z.number().int().min(50).max(5000).default(150), label: z.string().trim().max(80).optional() }).optional(),
      }).optional(),
    }), req.body);
    const uid = me(req).id;
    await requireMember(id, uid);
    if (!b.live) {
      return { message: await sendMessage(id, uid, { kind: "location", clientId: b.clientId, replyToId: b.replyToId, meta: { lat: b.lat, lng: b.lng, accuracy: b.accuracy ?? null, label: b.label ?? null } }) };
    }
    const live = b.live;
    // مشاركة مباشرة واحدة لكل مستخدم في المحادثة: الجديدة توقف السابقة
    await stopShare(and(eq(LL.conversationId, id), eq(LL.userId, uid)), "stopped");
    const now = new Date();
    const atDest = live.dest ? distanceM(b.lat, b.lng, live.dest.lat, live.dest.lng) <= live.dest.radius : null;
    const message = await sendMessage(id, uid, {
      kind: "location", clientId: b.clientId, replyToId: b.replyToId, meta: { live: true, durationSec: live.durationSec },
      afterInsert: async (msg) => {
        await db.insert(LL).values({
          messageId: msg.id, conversationId: id, userId: uid, lat: b.lat, lng: b.lng, accuracy: b.accuracy ?? null, heading: live.heading ?? null,
          updatedAt: now, expiresAt: new Date(now.getTime() + live.durationSec * 1000),
          ...(live.dest ? { destLat: live.dest.lat, destLng: live.dest.lng, destRadius: live.dest.radius, destLabel: live.dest.label ?? null, atDest } : {}),
        });
      },
    });
    return { message };
  });

  /** تحديث نقطة المشاركة المباشرة (من صاحبها فقط) */
  app.post("/locations/:id/update", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ ...point, heading: z.number().min(0).max(360).optional() }), req.body);
    const uid = me(req).id;
    const [s] = await db.select().from(LL).where(eq(LL.messageId, id));
    if (!s) throw notFound();
    if (s.userId !== uid) throw forbidden();
    if (s.stoppedAt || s.expiresAt <= new Date()) throw new AppError(410, "location_ended", "location_ended");
    const [m] = await db.select({ deletedAt: MS.deletedAt }).from(MS).where(eq(MS.id, id));
    const member = await requireMember(s.conversationId, uid).catch(() => null);
    const [conv] = await db.select({ type: schema.conversations.type }).from(schema.conversations).where(eq(schema.conversations.id, s.conversationId));
    let blocked = false;
    if (conv?.type !== "group") {
      const other = (await activeMemberIds(s.conversationId)).find((x) => x !== uid);
      blocked = !!other && (await isBlockedEither(uid, other));
    }
    if (!m || m.deletedAt || !member || blocked) {
      await stopShare(eq(LL.messageId, id), "stopped");
      throw new AppError(410, "location_ended", "location_ended");
    }
    const now = new Date();
    if (now.getTime() - s.updatedAt.getTime() < MIN_UPDATE_MS) return { ok: true, throttled: true };
    let atDest = s.atDest;
    let transition: "loc_arrived" | "loc_left" | null = null;
    if (s.destLat != null && s.destLng != null && s.destRadius != null) {
      const d = distanceM(b.lat, b.lng, s.destLat, s.destLng);
      // هامش 20% عند المغادرة حتى لا تتذبذب التنبيهات عند حافة النطاق
      const inside = s.atDest ? d <= s.destRadius * 1.2 : d <= s.destRadius;
      if (s.atDest === false && inside) transition = "loc_arrived";
      if (s.atDest === true && !inside) transition = "loc_left";
      atDest = inside;
    }
    // التحديث مشروط بعدم الإيقاف في اللحظة نفسها
    const [u] = await db.update(LL).set({ lat: b.lat, lng: b.lng, accuracy: b.accuracy ?? null, heading: b.heading ?? null, updatedAt: now, atDest })
      .where(and(eq(LL.messageId, id), isNull(LL.stoppedAt), gt(LL.expiresAt, now))).returning({ messageId: LL.messageId });
    if (!u) throw new AppError(410, "location_ended", "location_ended");
    await broadcast(s.conversationId, "location:update", { messageId: id, conversationId: s.conversationId, userId: uid, lat: b.lat, lng: b.lng, accuracy: b.accuracy ?? null, heading: b.heading ?? null, updatedAt: now, atDest });
    if (transition) await systemNote(s.conversationId, uid, transition, { userId: uid, messageId: id, label: s.destLabel });
    return { ok: true };
  });

  /** إيقاف المشاركة المباشرة (صاحبها فقط) */
  app.post("/locations/:id/stop", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const [s] = await db.select({ userId: LL.userId }).from(LL).where(eq(LL.messageId, id));
    if (!s) throw notFound();
    if (s.userId !== uid) throw forbidden();
    await stopShare(eq(LL.messageId, id), "stopped");
    return { ok: true };
  });

  /** خريطة المجموعة: المشاركات المباشرة النشطة في المحادثة الآن */
  app.get("/conversations/:id/locations", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    await requireMember(id, uid);
    const members = await activeMemberIds(id);
    const rows = await db.select().from(LL).where(and(eq(LL.conversationId, id), isNull(LL.stoppedAt), gt(LL.expiresAt, new Date()), isNotNull(LL.lat)));
    const live = rows.filter((r) => members.includes(r.userId));
    const users = live.length ? await db.select(userCard).from(schema.users).where(inArray(schema.users.id, live.map((r) => r.userId))) : [];
    return {
      items: live.map((r) => ({
        messageId: r.messageId, user: users.find((u) => u.id === r.userId), lat: r.lat, lng: r.lng, accuracy: r.accuracy, heading: r.heading,
        updatedAt: r.updatedAt, expiresAt: r.expiresAt, mine: r.userId === uid,
        dest: r.destLat != null ? { lat: r.destLat, lng: r.destLng, radius: r.destRadius, label: r.destLabel, atDest: r.atDest } : null,
      })),
    };
  });
}
