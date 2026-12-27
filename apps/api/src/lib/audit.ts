import { db, schema, type DBOrTx } from "../db/index.js";

/** السبب يُمرَّر عادة داخل after.reason أو after.note: يُنسخ إلى عمود مستقل ليُبحث ويُعرض */
function reasonOf(after: unknown): string | null {
  if (!after || typeof after !== "object") return null;
  const a = after as Record<string, unknown>;
  const r = a.reason ?? a.note ?? a.statusReason;
  return typeof r === "string" && r.trim() ? r : null;
}

export async function audit(
  entry: { actorId?: string | null; actorRole?: string | null; action: string; targetType?: string; targetId?: string; before?: unknown; after?: unknown; ip?: string; reason?: string | null; result?: "ok" | "denied" | "failed" },
  tx: DBOrTx = db,
) {
  await tx.insert(schema.auditLogs).values({
    actorId: entry.actorId ?? null, actorRole: entry.actorRole ?? null, action: entry.action,
    targetType: entry.targetType, targetId: entry.targetId,
    before: entry.before ?? null, after: entry.after ?? null, ip: entry.ip,
    reason: (entry.reason ?? reasonOf(entry.after))?.slice(0, 2000) ?? null, result: entry.result ?? "ok",
  });
}

export async function securityEvent(userId: string | null, type: string, ip?: string, userAgent?: string, meta: Record<string, unknown> = {}) {
  await db.insert(schema.securityEvents).values({ userId, type, ip, userAgent, meta });
}

/** سجل تدقيق لإجراء إداري من داخل طلب HTTP (الفاعل + دوره + IP) */
export async function adminAudit(req: import("fastify").FastifyRequest, action: string, targetType?: string, targetId?: string, after?: unknown, before?: unknown, tx: DBOrTx = db) {
  await audit({ actorId: req.user?.id ?? null, actorRole: req.user?.adminRole ?? null, action, targetType, targetId, before, after, ip: req.ip }, tx);
}
