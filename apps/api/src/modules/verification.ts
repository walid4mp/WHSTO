import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireVerified, requireAuth, me } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, notFound, forbidden } from "../lib/errors.js";
import { publicType, verificationType, verificationTypes } from "../lib/verification.js";

const VR = schema.verificationRequests, VD = schema.verificationDocuments;
const docSchema = z.array(z.object({ mediaId: z.string().uuid(), kind: z.enum(["id_card", "passport", "driver_license", "business_registration", "tax_document", "official_letter", "other"]) })).min(1).max(6);

async function checkDocs(uid: string, docs: z.infer<typeof docSchema>) {
  const ms = await db.select().from(schema.media).where(and(inArray(schema.media.id, docs.map((d) => d.mediaId)), eq(schema.media.ownerId, uid)));
  if (ms.length !== docs.length || ms.some((m) => !m.isPrivate)) throw badRequest("documents_must_be_private_uploads");
}
async function attachDocs(requestId: string, uid: string, docs: z.infer<typeof docSchema>) {
  await checkDocs(uid, docs);
  await db.insert(VD).values(docs.map((d) => ({ requestId, mediaId: d.mediaId, kind: d.kind })));
}

/**
 * التوثيق مستقل تماماً عن الدفع: لا يوجد أي مسار يمنح الشارة مقابل مال.
 * القرار حصرياً لمراجع بشري بصلاحية verification.decide (انظر admin).
 */
export default async function verificationRoutes(app: FastifyInstance) {
  app.post("/verification", { preHandler: requireVerified, config: { rateLimit: { max: 5, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({
      category: z.string().max(32),
      legalName: z.string().trim().min(2).max(140), country: z.string().regex(/^[A-Z]{2}$/),
      links: z.array(z.string().url().max(300)).max(10).default([]), notes: z.string().max(2000).default(""), documents: docSchema,
    }), req.body);
    const uid = me(req).id;
    // النوع يجب أن يكون مفعّلاً ومتاحاً للطلب (بعض الأنواع تمنحها الإدارة فقط)
    const t = await verificationType(b.category);
    if (!t || !t.active || !t.requestable) throw badRequest("invalid_verification_type");
    const [open] = await db.select().from(VR).where(and(eq(VR.userId, uid), inArray(VR.status, ["pending", "needs_info"])));
    if (open) throw conflict("request_already_open");
    const [u] = await db.select({ v: schema.users.verifiedType, created: schema.users.createdAt, totp: schema.users.totpEnabled }).from(schema.users).where(eq(schema.users.id, uid));
    if (u.v) throw conflict("already_verified");
    // شروط أهلية لمكافحة الاحتيال
    if (Date.now() - u.created.getTime() < 7 * 86400_000 && process.env.NODE_ENV === "production") throw forbidden("account_too_new");
    await checkDocs(uid, b.documents);
    const r = await db.transaction(async (tx) => {
      const [r] = await tx.insert(VR).values({ userId: uid, category: b.category, legalName: b.legalName, country: b.country, links: b.links, notes: b.notes }).returning();
      await tx.insert(VD).values(b.documents.map((d) => ({ requestId: r.id, mediaId: d.mediaId, kind: d.kind })));
      return r;
    });
    return { request: r };
  });
  // أنواع التوثيق كما تعرضها الواجهات: الاسم واللون والرمز والوصف والشروط والمزايا
  app.get("/verification/types", async (_req, reply) => {
    reply.header("cache-control", "public, max-age=60");
    return { items: (await verificationTypes()).filter((t) => t.active).map(publicType) };
  });
  app.get("/verification/me", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const [rows, [u]] = await Promise.all([
      db.select().from(VR).where(eq(VR.userId, uid)).orderBy(desc(VR.createdAt)),
      db.select({ type: schema.users.verifiedType, since: schema.users.verifiedAt, until: schema.users.verifiedUntil }).from(schema.users).where(eq(schema.users.id, uid)),
    ]);
    // قرار الرفض يظهر لصاحبه؛ اسم المراجع لا يظهر
    return { items: rows.map(({ reviewerId: _r, ...r }) => r), current: u?.type ? u : null };
  });
  app.post("/verification/:id/respond", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ notes: z.string().max(2000), documents: docSchema.optional() }), req.body);
    const [r] = await db.select().from(VR).where(and(eq(VR.id, id), eq(VR.userId, me(req).id)));
    if (!r) throw notFound();
    if (r.status !== "needs_info") throw badRequest("not_awaiting_info");
    if (b.documents) await attachDocs(id, me(req).id, b.documents);
    await db.update(VR).set({ status: "pending", notes: `${r.notes}\n---\n${b.notes}`.slice(0, 2000) }).where(eq(VR.id, id));
    return { ok: true };
  });
}
