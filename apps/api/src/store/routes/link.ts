import type { FastifyInstance } from "fastify";
import { and, asc, eq } from "drizzle-orm";
import { endpoints as E } from "@whsto/store-api";
import { db, schema } from "../../db/index.js";
import { authenticateToken, createSession, me, signAccess, signPurpose, verifyPurpose } from "../../lib/auth.js";
import { securityEvent } from "../../lib/audit.js";
import { badRequest } from "../../lib/errors.js";
import { withPublic, withSystem } from "../context.js";
import { imageUrl, route } from "../lib.js";
import { once } from "../notify.js";
import * as T from "../schema.js";

const S = T.stores, U = schema.users, PURPOSE = "store-handoff", TTL = 600, MAX_ON_PROFILE = 3;

/** الوصل بين WHSTO SOCIAL والمتجر */
export default async function linkRoutes(app: FastifyInstance) {
  /** متاجر المستخدم التي تظهر في ملفه. سياسات القاعدة تخفي غير المنشور والموقوف وما انتهى اشتراكه */
  route(app, E.ownerStores, async ({ params }) => withPublic(async ({ tx }) => ({
    items: (await tx.select().from(S).where(and(eq(S.ownerId, params.userId), eq(S.showOnProfile, true), eq(S.status, "active"))).orderBy(asc(S.createdAt)).limit(MAX_ON_PROFILE))
      .map((s) => ({ id: s.id, slug: s.slug, name: s.name, logoUrl: imageUrl(s.logoMediaId) })),
  })));

  /** رمز قصير العمر لمرة واحدة، مرتبط بالجلسة التي أصدرته: إن أُنهيت بطل */
  route(app, E.handoff, async ({ req }) => { const u = me(req); return { code: await signPurpose(`${u.id}|${u.sid}|${crypto.randomUUID()}`, PURPOSE, TTL) }; }, { perHour: 300 });

  /** بلا confirm: من صاحب الرمز فقط، ليؤكد الزائر أنه هو قبل فتح الجلسة. فلا يُدخله رابطٌ من غيره إلى حساب لا يعرفه */
  route(app, E.openHandoff, async ({ req, body }) => {
    const expired = () => badRequest("handoff_expired");
    const [userId, sid, id] = (await verifyPurpose(body.code, PURPOSE).catch(() => { throw expired(); })).split("|");
    await authenticateToken(await signAccess(userId, sid)).catch(() => { throw expired(); }); // الجلسة قائمة والحساب غير موقوف
    const [user] = await db.select({ id: U.id, username: U.username, displayName: U.displayName }).from(U).where(eq(U.id, userId));
    if (!body.confirm) return { user, session: null };
    if (!await withSystem((s) => once(s, `handoff:${id}`))) throw expired();
    const { accessToken, refreshToken } = await createSession(userId, req, "WHSTO STORE (web)");
    await securityEvent(userId, "login", req.ip, req.headers["user-agent"], { via: "store_handoff" });
    return { user, session: { accessToken, refreshToken } };
  }, { perHour: 300 });
}
